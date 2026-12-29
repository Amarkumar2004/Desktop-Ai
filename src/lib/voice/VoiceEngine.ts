/**
 * The simple voice, step by step: microphone, recording, text, AI, speech.
 * It works with every AI service that can write text. The AI has the same functions as the live voice:
 * it asks for one, the page carries it out, and the AI tells the user what came of it.
 */

'use client';

import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import type {
  VoiceMode,
  VoiceState,
  VoiceLang,
  VoiceProcessResult,
} from '@/types/realtimeVoice';
import { VoiceActivityDetection } from './VoiceActivityDetection';
import type { OwnSpeech } from './ownSpeech';
import { SpeechToText } from './SpeechToText';
import { TextToSpeech } from './TextToSpeech';
import type { ThoughtRound, VoiceCall } from '@/backend/services/voiceBrain';
import { LiveFunctions, type LiveHost } from './live/functions';
import { APP_LINE, DEFAULT_LIVE_VOICE, type LiveVoiceName } from './live/shared';
import { notes } from './notes';
import { pcResultInHindi } from './pcResultInHindi';
import { serverEvents } from './serverEvents';
import { WakeWordDetector } from './WakeWordDetector';
import { ToolExecutor } from './ToolExecutor';
import { TextChunker } from './TextChunker';
import { AudioQueue } from './AudioQueue';
import { BargeInController } from './BargeInController';
import { ConversationManager } from './ConversationManager';
import { TaskOrchestrator } from './TaskOrchestrator';
import { permissionManager } from '@/lib/security/permissionManager';
import { getStoredOllamaModel, getStoredProviderConnections, getStoredSelectedModel, hydrateSecureCredentials, packageActiveProvidersPayload } from '@/lib/ai/providerVault';
import { ApprovalService } from '@/lib/security/approvalService';
import { voiceActionsToPlan } from '@/lib/desktop/voiceActionPlan';
import { isWholePcCommand } from '@/lib/desktop/pcControlQueue';
import { parseSpokenTask } from '@/lib/agentTeam/spokenTask';

const dashboardVoiceActions = new Set(['NAVIGATE_TAB', 'CREATE_TASK', 'RUN_DIAGNOSTICS', 'SYSTEM_INFO']);
/** Without any sign for so long, nobody works on the answer any more. */
const SILENCE_MS = 45_000;
/** The server accepts at most this many finished rounds. */
const MOST_ROUNDS = 5;
/** Functions that change something. Once is enough, however often the AI asks for it. */
const CHANGES = new Set(['use_pc', 'give_task', 'change_project', 'choose_design', 'remind_me', 'stop']);

/** What came back from one question to the AI. */
interface Thought {
  speech: string;
  calls: VoiceCall[];
  metadata: { assignedAgent?: VoiceProcessResult['assignedAgent']; action?: VoiceProcessResult['action']; actions?: VoiceProcessResult['actions'] } | null;
  /** A simple PC command that was recognized without an AI and is carried out now. */
  delegated: boolean;
  sourceProvider?: VoiceProcessResult['sourceProvider'];
  modelName?: string;
  mode?: 'offline' | 'online';
}

async function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let cancel!: () => void;
  const aborted = new Promise<never>((_resolve, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
  });
  try { return await Promise.race([work, aborted]); }
  finally { signal.removeEventListener('abort', cancel); }
}

export interface VoiceTimingMetrics {
  sttDurationMs: number;
  firstTokenMs: number;
  firstAudioPhraseMs: number;
  totalDurationMs: number;
}

export class VoiceEngine {
  private mode: VoiceMode = 'auto';
  private state: VoiceState = 'idle';
  private language: VoiceLang = 'hi-IN';
  private continuousMode = true;
  private micEnabled = false;
  private startingMic = false;
  private quiet = false;
  private sttFailure: string | null = null;
  private lastProcessedUtterance: { text: string; timestamp: number } | null = null;

  // Subsystem instances
  private vad: VoiceActivityDetection;
  private stt: SpeechToText;
  private tts: TextToSpeech;
  private wakeWord: WakeWordDetector;
  private tools: ToolExecutor;
  private chunker: TextChunker;
  private audioQueue: AudioQueue;
  private bargeIn: BargeInController;
  private micDenied = false;
  private conversation: ConversationManager;
  private taskOrchestrator: TaskOrchestrator;

  // Active state management
  private autoListenTimer: NodeJS.Timeout | null = null;
  private activeAbortController: AbortController | null = null;
  private unsubscribePermission: (() => void) | null = null;
  /** Null when nobody can carry out what the AI asks for. */
  private readonly functions: LiveFunctions | null;
  private voice: LiveVoiceName = DEFAULT_LIVE_VOICE;
  /** Lines from the app that the user has not heard yet. */
  private lines: string[] = [];
  private tellTimer: NodeJS.Timeout | null = null;
  /** The user has said goodbye. The microphone goes off after the last word. */
  private parting = false;
  private lastMetrics: VoiceTimingMetrics = {
    sttDurationMs: 0,
    firstTokenMs: 0,
    firstAudioPhraseMs: 0,
    totalDurationMs: 0,
  };

  // Listeners
  private stateChangeListeners: Set<(state: VoiceState) => void> = new Set();
  private transcriptListeners: Set<(text: string, isFinal: boolean) => void> = new Set();
  private userTurnListeners = new Set<(text: string) => void>();
  private responseListeners: Set<(res: VoiceProcessResult) => void> = new Set();
  private errorListeners: Set<(err: string) => void> = new Set();

  constructor(private readonly onPcCommand?: (text: string, recognized?: boolean, planText?: string) => boolean | string, host?: LiveHost, own?: OwnSpeech) {
    this.functions = host ? new LiveFunctions(host, (line, urgent) => urgent ? this.askForClick() : this.tell(line)) : null;
    this.vad = new VoiceActivityDetection({ energyThreshold: 0.008, silenceDelayMs: 1500, speechHoldMs: 100, maxSpeechMs: 15_000 });
    this.stt = new SpeechToText(this.language);
    this.tts = new TextToSpeech(this.language, own);
    this.wakeWord = new WakeWordDetector();
    this.tools = new ToolExecutor();
    this.chunker = new TextChunker();
    this.audioQueue = new AudioQueue();
    this.bargeIn = new BargeInController(this.audioQueue);
    this.conversation = new ConversationManager(12);
    this.taskOrchestrator = new TaskOrchestrator();

    this.setupSubsystemHooks();
  }

  public isMicEnabled(): boolean {
    return this.micEnabled;
  }

  private setupSubsystemHooks(): void {
    // 1. STT Stream hook -> Connect to VAD for continuous energy monitoring
    this.stt.setHandlers({
      onAudioStream: (stream) => {
        this.vad.attachStream(stream);
      },
      onTranscript: (text, isFinal) => {
        if (!text.trim()) return;

        // Check wake-word triggers ("Hey SUSI", "सूसी")
        this.wakeWord.processTranscript(text);

        this.transcriptListeners.forEach((cb) => cb(text, isFinal));
      },
      onSpeechEnd: () => {
        if (this.state === 'listening' && this.micEnabled) {
          console.log('[VoiceEngine] Speech end signal received. Processing command...');
          this.handleSpeechComplete().catch(() => {});
        }
      },
      onError: (err, code) => {
        console.warn(`[VoiceEngine] STT error (${code}):`, err?.message || err);
        if (code === 'STT_BACKEND_REQUIRED' || code === 'STT_CAPTURE_FAILED') this.sttFailure = err.message;
        if (code === 'MIC_PERMISSION_DENIED') {
          this.micEnabled = false;
          this.micDenied = true;
          this.setState('error');
          this.errorListeners.forEach((cb) => cb('Microphone permission denied. Please allow microphone access.'));
        }
      },
    });

    // 2. AudioQueue state hooks
    this.audioQueue.onPlaybackStateChange((isPlaying) => {
      this.bargeIn.setSpeakingState(isPlaying);
      if (isPlaying && this.state !== 'listening') {
        console.log('[VoiceEngine] TTS Audio playback started.');
        this.setState('speaking');
      }
    });

    this.audioQueue.onQueueEmpty(() => {
      if (this.state === 'speaking') {
        console.log('[VoiceEngine] TTS Audio playback completed.');
        this.setState(this.activeAbortController ? 'thinking' : 'idle');
        if (this.activeAbortController) return;
        if (this.parting) this.sayGoodbye();
        else if (this.continuousMode && this.micEnabled) this.scheduleAutoListen(400);
      }
    });

    // 3. Barge-in Interruption hook
    this.bargeIn.setOnInterrupt(() => {
      this.chunker.reset();
      if (this.micEnabled && this.stt.isMicEnabled()) {
        this.setState('listening');
      } else {
        this.setState('idle');
        this.scheduleAutoListen(400);
      }
    });

    // 4. Wake-Word trigger hook
    this.wakeWord.start(() => {
      if (this.state === 'speaking' || this.audioQueue.isBusy()) {
        this.bargeIn.triggerInterruption();
      }
    });

    // 5. Permission Gatekeeper hook (speaks permission prompt to user)
    this.unsubscribePermission = permissionManager.subscribe((req) => {
      if (req && req.status === 'PENDING' && !this.quiet) {
        const promptToSpeak =
          this.language === 'hi-IN'
            ? req.voicePromptHi || 'क्या आप इसकी इजाज़त देते हैं?'
            : req.voicePromptEn || 'Do you authorize this action?';

        console.log(`[VoiceEngine] Speaking permission request: "${promptToSpeak}"`);
        this.enqueueChunkToAudioQueue(promptToSpeak);
        this.setState('speaking');
      }
    });
  }

  public setMode(mode: VoiceMode): void {
    this.mode = mode;
    this.stt.setOffline(mode === 'offline');
  }

  /** The live voice asks for permissions itself while it is in use. */
  public setQuiet(quiet: boolean): void {
    this.quiet = quiet;
  }

  public getMode(): VoiceMode {
    return this.mode;
  }

  public async restoreConversation(history: Array<{ role: string; content: string }>): Promise<void> {
    await this.stopListening();
    this.activeAbortController?.abort();
    this.stopSpeaking();
    this.conversation.reset();
    this.lastProcessedUtterance = null;
    for (const turn of history.slice(-12)) {
      if (turn.role === 'user') this.conversation.addUserTurn(turn.content);
      if (turn.role === 'assistant') this.conversation.addAssistantTurn(turn.content);
    }
  }

  public setMicrophone(deviceId: string): void {
    this.stt.setMicrophone(deviceId);
  }

  public onMicrophoneLevel(callback: (level: number) => void): void {
    this.vad.onEnergyLevel(callback);
  }

  public setLanguage(lang: VoiceLang): void {
    this.language = lang;
    this.stt.setLanguage(lang);
    this.tts.setLanguage(lang);
  }

  public setVoice(voice: LiveVoiceName): void {
    this.voice = voice;
    this.tts.voice = voice;
  }

  public getLanguage(): VoiceLang {
    return this.language;
  }

  public setContinuousMode(enabled: boolean): void {
    this.continuousMode = enabled;
    if (!enabled && this.autoListenTimer) {
      clearTimeout(this.autoListenTimer);
      this.autoListenTimer = null;
    }
  }

  public isContinuousMode(): boolean {
    return this.continuousMode;
  }

  public getState(): VoiceState {
    return this.state;
  }

  public getTimingMetrics(): VoiceTimingMetrics {
    return { ...this.lastMetrics };
  }

  public getTaskOrchestrator(): TaskOrchestrator {
    return this.taskOrchestrator;
  }

  public onStateChange(cb: (state: VoiceState) => void): () => void {
    this.stateChangeListeners.add(cb);
    return () => this.stateChangeListeners.delete(cb);
  }

  public onTranscript(cb: (text: string, isFinal: boolean) => void): () => void {
    this.transcriptListeners.add(cb);
    return () => this.transcriptListeners.delete(cb);
  }

  public onUserTurn(callback: (text: string) => void): () => void {
    this.userTurnListeners.add(callback);
    return () => this.userTurnListeners.delete(callback);
  }

  public onResponse(cb: (res: VoiceProcessResult) => void): () => void {
    this.responseListeners.add(cb);
    return () => this.responseListeners.delete(cb);
  }

  public onError(cb: (err: string) => void): () => void {
    this.errorListeners.add(cb);
    return () => this.errorListeners.delete(cb);
  }

  /** The result of a PC command that was carried out without the AI. */
  public announcePcResult(text: string): void {
    const ready = this.language === 'hi-IN' ? pcResultInHindi(text) : null;
    if (ready || !this.functions || this.mode === 'offline' || this.language.startsWith('en')) this.say(ready ?? text);
    else this.tell(`The PC reports: ${text.slice(0, 600)}`, text);
  }

  /** Says a sentence as it is. While it is heard, the microphone does not listen. */
  public say(text: string): void {
    const replyText = text.slice(0, 350);
    this.responseListeners.forEach((cb) => cb({ replyText, assignedAgent: 'SUSI', modeUsed: this.mode === 'offline' ? 'offline' : 'online', sourceProvider: 'local_smart', action: { type: 'CHAT_REPLY' } }));
    this.pauseListening();
    this.enqueueChunkToAudioQueue(replyText);
  }

  /** Has the AI tell the user something, as soon as nobody is talking. Without an AI the line itself is read. */
  public tell(line: string, otherwise = line): void {
    if (this.mode === 'offline') return this.say(otherwise);
    this.lines.push(line);
    this.tellNext(otherwise);
  }

  private tellNext(otherwise: string): void {
    if (this.tellTimer) clearTimeout(this.tellTimer);
    this.tellTimer = null;
    if (!this.lines.length) return;
    if (['thinking', 'speaking'].includes(this.state) || this.startingMic || this.audioQueue.isBusy() || this.vad.isUserSpeaking()) {
      this.tellTimer = setTimeout(() => this.tellNext(otherwise), 700);
      return;
    }
    const lines = this.lines.splice(0).join(' ');
    this.pauseListening();
    this.setState('thinking');
    void this.converse(`${APP_LINE} ${lines}`, '', otherwise);
  }

  /** A function waits until the user has allowed a step on the screen. */
  private askForClick(): void {
    this.say(this.language === 'hi-IN' ? 'इसके लिए screen पर Allow दबाइए।' : 'Please press Allow on the screen.');
  }

  /** What was heard so far was not meant for SUSI, or she wants to say something first. */
  private pauseListening(): void {
    if (this.state !== 'listening') return;
    this.vad.stop();
    void this.stt.stopListening({ transcribe: false }).catch(() => {});
    this.setState('speaking');
  }

  private sayGoodbye(): void {
    this.parting = false;
    void this.stopListening();
  }

  private setState(state: VoiceState): void {
    this.state = state;
    this.stateChangeListeners.forEach((cb) => cb(state));
  }

  /**
   * Start listening pipeline
   */
  public async startListening(): Promise<void> {
    if (typeof window === 'undefined' || this.startingMic || this.state === 'thinking' || this.state === 'listening') return;

    if (this.autoListenTimer) {
      clearTimeout(this.autoListenTimer);
      this.autoListenTimer = null;
    }

    this.micEnabled = true;
    this.micDenied = false;
    this.startingMic = true;
    this.parting = false;

    // Stop speaking immediately on active listen start
    this.stopSpeaking();

    try {
      await this.stt.startListening();
      if (!this.micEnabled) return;
      this.functions?.start();
      console.log('[VoiceEngine] Microphone started listening.');
      this.setState('listening');

      // Continuous VAD listening loop
      this.vad.start(
        () => {
          // Speech Start detected
          if (this.state === 'speaking' || this.audioQueue.isBusy()) {
            console.log('[VoiceEngine] User spoke during assistant playback (barge-in triggered).');
            this.bargeIn.triggerInterruption();
            if (this.micEnabled) {
              this.setState('listening');
            }
          }
        },
        async () => {
          // Speech End detected (silence threshold passed)
          if (this.state === 'listening' && this.micEnabled) {
            await this.handleSpeechComplete();
          }
        }
      );
    } catch (err: unknown) {
      this.micEnabled = false;
      this.setState('error');
      const msg = err instanceof Error ? err.message : 'Microphone access failed';
      console.error('[VoiceEngine] Microphone start error:', msg);
      // The STT error hook has already explained a permission denial.
      if (!this.micDenied) this.errorListeners.forEach((cb) => cb(msg));
    } finally {
      this.startingMic = false;
    }
  }

  private async handleSpeechComplete(): Promise<void> {
    if (this.state !== 'listening' || !this.micEnabled) return;
    this.setState('thinking');

    this.sttFailure = null;
    const sttStartTime = performance.now();
    this.vad.stop();
    let rawSpokenText: string;
    try {
      rawSpokenText = await this.stt.stopListening();
    } catch (error) {
      this.setState('idle');
      this.errorListeners.forEach((cb) => cb(error instanceof Error ? error.message : 'Speech recognition failed.'));
      if (this.continuousMode && this.micEnabled) this.scheduleAutoListen(1200);
      return;
    }

    this.lastMetrics.sttDurationMs = Math.round(performance.now() - sttStartTime);
    const cleaned = this.wakeWord.stripWakeWord(rawSpokenText).trim();

    console.log('[VoiceEngine] Microphone stopped. Recognized transcript:', cleaned || '(empty)');

    if (!this.micEnabled) {
      console.log('[VoiceEngine] Microphone was disabled during STT stop. Ignoring command.');
      this.setState('idle');
      return;
    }

    if (cleaned) {
      await this.processCommandStreaming(cleaned);
      if (this.getState() === 'thinking') {
        this.setState('idle');
        if (this.continuousMode && this.micEnabled) this.scheduleAutoListen(1200);
      }
    } else if (this.wakeWord.processTranscript(rawSpokenText)) {
      // Only "Hey SUSI" was said. Answer, then hands-free mode listens for the request.
      this.enqueueChunkToAudioQueue(this.language === 'hi-IN' ? 'जी, बोलिए।' : 'Yes, I am listening.');
    } else {
      console.warn('[VoiceEngine] No speech detected in transcript.');
      this.setState('idle');
      this.errorListeners.forEach((cb) => cb(this.sttFailure ?? 'No speech recognized. Please speak clearly into the microphone.'));
      if (this.continuousMode && this.micEnabled) {
        this.scheduleAutoListen(1200);
      }
    }
  }

  public finishListening(): Promise<void> {
    return this.handleSpeechComplete();
  }

  public async stopListening(): Promise<void> {
    console.log('[VoiceEngine] stopListening called - turning microphone OFF completely.');
    this.micEnabled = false;
    this.functions?.stop();
    this.lines = [];
    if (this.autoListenTimer) {
      clearTimeout(this.autoListenTimer);
      this.autoListenTimer = null;
    }
    this.vad.stop();
    await this.stt.stopListening({ transcribe: false });
    if (this.state !== 'speaking') {
      this.setState('idle');
    }
  }

  /** Does what the user said: at once when it is a plain PC command, otherwise with the AI. */
  public async processCommandStreaming(text: string): Promise<VoiceProcessResult | null> {
    const trimmed = text.trim();
    if (!trimmed) return null;

    // Deduplicate repeated final speech-recognition results using transcript + timestamp guard
    const now = Date.now();
    if (
      this.lastProcessedUtterance &&
      this.lastProcessedUtterance.text === trimmed &&
      now - this.lastProcessedUtterance.timestamp < 3000
    ) {
      console.log('[VoiceEngine] Skipping duplicate utterance submission:', trimmed);
      return null;
    }
    this.lastProcessedUtterance = { text: trimmed, timestamp: now };

    const decision = this.decidePermission(trimmed);
    if (decision) return decision;

    this.stopSpeaking();
    this.setState('thinking');
    this.transcriptListeners.forEach((cb) => cb(trimmed, true));

    const dashboardNavigation = /^(?:please\s+)?(?:open|show)\s+(?:the\s+)?(?:code(?: assistant)?|tasks?|agents?)\s+(?:tab|board)[.!?]?$/i.test(trimmed);
    // An AI understands a sentence better than fixed patterns do, so with one only a plain command goes straight to the PC.
    // "A player with play and pause" in a task for the agents is not a command for this PC.
    const plain = this.functions && this.canThink() ? isWholePcCommand(trimmed) : !dashboardNavigation && !parseSpokenTask(trimmed);
    const pcResult = plain && this.onPcCommand?.(trimmed);
    if (!pcResult) return this.converse(trimmed, trimmed);

    this.userTurnListeners.forEach((callback) => callback(trimmed));
    this.conversation.addUserTurn(trimmed);
    if (typeof pcResult === 'string') {
      const result: VoiceProcessResult = {
        replyText: pcResult,
        assignedAgent: 'SUSI',
        modeUsed: this.mode === 'online' ? 'online' : 'offline',
        sourceProvider: 'local_smart',
        action: { type: 'CHAT_REPLY' },
      };
      this.responseListeners.forEach((cb) => cb(result));
      this.enqueueChunkToAudioQueue(pcResult);
      return result;
    }
    this.setState('idle');
    if (this.continuousMode && this.micEnabled) this.scheduleAutoListen(1200);
    return null;
  }

  /** An online AI service has a key that may be used for the voice. */
  private canThink(): boolean {
    return this.mode !== 'offline' && !getStoredSelectedModel().startsWith('ollama:')
      && getStoredProviderConnections().some((connection) => connection.capabilities.voice && connection.rawKey);
  }

  /** A clear yes or no, when SUSI has just asked for a permission. */
  private decidePermission(said: string): VoiceProcessResult | null {
    if (permissionManager.getActiveRequest()?.status !== 'PENDING') return null;
    const voiceDecision = ApprovalService.handleVoiceInput(said);
    if (!voiceDecision.handled) return null;
    const hindi = this.language === 'hi-IN';
    const reply = voiceDecision.decision === 'APPROVED'
      ? hindi ? 'ठीक है, इजाज़त मिल गई।' : 'Permission granted. Executing action.'
      : hindi ? 'ठीक है, यह नहीं होगा।' : 'Action has been cancelled.';

    this.userTurnListeners.forEach((callback) => callback(said));
    this.conversation.addUserTurn(said);
    this.conversation.addAssistantTurn(reply);
    this.transcriptListeners.forEach((cb) => cb(said, true));
    this.enqueueChunkToAudioQueue(reply);
    this.setState('speaking');

    const result: VoiceProcessResult = {
      replyText: reply,
      assignedAgent: 'SUSI',
      modeUsed: 'offline',
      sourceProvider: 'local_smart',
      modelName: 'Permission Gatekeeper',
      action: { type: 'CHAT_REPLY' },
    };
    this.responseListeners.forEach((cb) => cb(result));
    return result;
  }

  /**
   * Asks the AI, says what it answers and does what it asks for, until the wish is fulfilled.
   * `said` is empty when the line comes from the app. `otherwise` is said when no AI answers.
   */
  private async converse(prompt: string, said: string, otherwise = ''): Promise<VoiceProcessResult | null> {
    // The voice API adds the current prompt after the previous turns.
    const history = this.conversation.getHistory().slice(-8);
    const controller = new AbortController();
    this.activeAbortController = controller;
    this.bargeIn.setActiveAbortController(controller);
    const { signal } = controller;

    let heard = !said;
    /** Until the AI has shown that it was meant for SUSI, nothing is written into the conversation. */
    const meantForSusi = () => {
      if (heard) return;
      heard = true;
      this.userTurnListeners.forEach((callback) => callback(said));
      this.conversation.addUserTurn(said);
    };
    const rounds: ThoughtRound[] = [];
    const started = new Map<string, Promise<string>>();
    let result: VoiceProcessResult | null = null;

    try {
      for (;;) {
        const thought = await this.think({ prompt, history, rounds }, controller, meantForSusi);
        const ignored = thought.calls.length > 0 && thought.calls.every(({ name }) => name === 'ignore') && !thought.speech;
        if (ignored) {
          this.transcriptListeners.forEach((cb) => cb('', true));
          return null;
        }
        meantForSusi();
        if (thought.delegated) return null;
        if (thought.speech) {
          this.conversation.addAssistantTurn(thought.speech);
          result = {
            replyText: thought.speech,
            assignedAgent: thought.metadata?.assignedAgent || 'SUSI',
            modeUsed: thought.mode || (thought.sourceProvider === 'gemini' ? 'online' : 'offline'),
            sourceProvider: thought.sourceProvider,
            modelName: thought.modelName,
            action: thought.metadata?.action || { type: 'CHAT_REPLY' },
            actions: thought.metadata?.actions || (thought.metadata?.action ? [thought.metadata.action] : []),
          };
          const spoken = result;
          this.responseListeners.forEach((cb) => cb(spoken));
        }
        const calls = await this.carryOut(thought.calls, said, started, signal);
        if (!calls.length || rounds.length === MOST_ROUNDS - 1) return result;
        rounds.push({ said: thought.speech, calls });
      }
    } catch (error) {
      if (signal.aborted && !(signal.reason instanceof Error && signal.reason.name !== 'AbortError')) return null;
      const reason = error instanceof Error ? error.message : 'The AI could not answer.';
      console.error('[VoiceEngine] No answer:', reason);
      meantForSusi();
      if (otherwise) this.say(otherwise);
      else this.errorListeners.forEach((cb) => cb(`Voice processing failure: ${reason}`));
      return null;
    } finally {
      // A newer question has its own controller. Then this one no longer decides about the microphone.
      if (this.activeAbortController === controller || this.activeAbortController === null) {
        this.activeAbortController = null;
        this.bargeIn.setActiveAbortController(null);
        if (this.state !== 'listening' && !this.startingMic) {
          const busy = this.audioQueue.isBusy();
          this.setState(busy ? 'speaking' : 'idle');
          if (!busy && this.parting) this.sayGoodbye();
          else if (!busy) this.scheduleAutoListen(400);
        }
      }
    }
  }

  /** One question to the AI. What it says is spoken while it is still being written. */
  private async think(
    { prompt, history, rounds }: { prompt: string; history: unknown[]; rounds: ThoughtRound[] },
    controller: AbortController,
    onFirstSign: () => void,
  ): Promise<Thought> {
    const { signal } = controller;
    const askedAt = performance.now();
    this.chunker.reset();
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const stillThere = () => {
      clearTimeout(deadline);
      deadline = setTimeout(() => controller.abort(new Error('Voice response timed out. Please try again.')), SILENCE_MS);
    };
    stillThere();

    const thought: Thought = { speech: '', calls: [], metadata: null, delegated: false };
    let problem = '';
    try {
      if (this.mode !== 'offline') await abortable(hydrateSecureCredentials().catch(() => {}), signal);
      const providers = this.mode === 'offline' ? {} : packageActiveProvidersPayload(
        getStoredProviderConnections().filter((connection) => connection.capabilities.voice && connection.rawKey),
      );
      const selectedModel = getStoredSelectedModel();
      const selectedProvider = selectedModel.split(':', 1)[0];
      const response = await abortable(fetchWithDesktopAuth('/api/voice/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          history,
          rounds,
          functions: Boolean(this.functions),
          mode: this.mode,
          language: this.language,
          voice: this.voice,
          notes: notes.read(),
          now: new Date().toLocaleString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' }),
          localModel: getStoredOllamaModel(),
          userProviders: providers,
          // A model whose key may not be used for the voice falls back to Auto.
          selectedModel: selectedProvider === 'ollama' || providers[selectedProvider]?.apiKey ? selectedModel : 'auto',
        }),
        signal,
      }), signal);
      if (!response.ok || !response.body) throw new Error(`AI request failed (HTTP status ${response.status})`);

      const events = serverEvents(response.body, stillThere);
      for (;;) {
        const { done, value: event } = await abortable(events.next(), signal);
        if (done) break;
        const { type, data } = event;
        if (type === 'metadata' && !thought.delegated) {
          thought.metadata = data;
          thought.delegated = this.dispatchActions(prompt, thought);
        } else if (type === 'token' && data.token && !thought.delegated) {
          if (!thought.speech) this.lastMetrics.firstTokenMs = Math.round(performance.now() - askedAt);
          thought.speech += data.token;
          onFirstSign();
          this.speakChunks(this.chunker.push(data.token));
        } else if (type === 'calls' && Array.isArray(data.calls)) {
          thought.calls = data.calls;
        } else if (type === 'done') {
          thought.sourceProvider = data.sourceProvider ?? thought.sourceProvider;
          thought.modelName = data.modelName ?? thought.modelName;
          if (data.modeUsed === 'offline' || data.modeUsed === 'online') thought.mode = data.modeUsed;
        } else if (type === 'error' && data.error) {
          problem = data.error;
        }
      }
      this.speakChunks(this.chunker.flush());
      this.lastMetrics.totalDurationMs = Math.round(performance.now() - askedAt);
      thought.speech = thought.speech.trim();
      if (!thought.speech && !thought.calls.length && !thought.delegated && !rounds.length) throw new Error(problem || 'The AI provider returned no answer.');
      return thought;
    } catch (error) {
      throw signal.aborted && signal.reason instanceof Error ? signal.reason : error;
    } finally {
      clearTimeout(deadline);
    }
  }

  /** Starts what was recognized without an AI. True when it is a command for the PC, which reports its result itself. */
  private dispatchActions(prompt: string, thought: Thought): boolean {
    const { metadata } = thought;
    const actions = metadata?.actions?.length ? metadata.actions : metadata?.action ? [metadata.action] : [];
    const actionable = actions.filter((action) => action?.type && action.type !== 'CHAT_REPLY');
    if (!actionable.length) return false;
    if (!this.onPcCommand || actionable.every(({ type }) => dashboardVoiceActions.has(type))) {
      void this.taskOrchestrator.planAndDispatch(prompt, actionable);
      return false;
    }
    try {
      const accepted = this.onPcCommand(prompt, true, voiceActionsToPlan(actionable));
      if (typeof accepted === 'string') this.announcePcResult(accepted);
      else if (!accepted) this.announcePcResult('PC action could not be started.');
    } catch (error) {
      this.announcePcResult(error instanceof Error ? error.message : 'Unsupported PC action.');
    }
    thought.metadata = { ...metadata, action: { type: 'CHAT_REPLY' }, actions: [] };
    return true;
  }

  /** Carries out what the AI asked for, one after the other. Returns what it should hear about. */
  private async carryOut(calls: VoiceCall[], said: string, started: Map<string, Promise<string>>, signal: AbortSignal): Promise<ThoughtRound['calls']> {
    const results: ThoughtRound['calls'] = [];
    for (const { name, args, broken } of calls) {
      if (name === 'ignore') continue;
      if (name === 'hang_up') {
        this.parting = true;
        continue;
      }
      const key = `${name} ${JSON.stringify(args)}`;
      const earlier = CHANGES.has(name) && !broken ? started.get(key) : undefined;
      const work = earlier ?? (broken ? Promise.resolve('This line could not be read. Write it once more, in one line and with valid JSON.')
        : this.functions?.run(name, args, said) ?? Promise.resolve('This is not possible here.'))
        .catch((error: unknown) => `Failed. ${error instanceof Error ? error.message : 'It did not work.'}`);
      if (!broken) started.set(key, work);
      const result = await abortable(work, signal);
      // Whoever asked for silence does not want to hear about it.
      if (name === 'stop' && args.what === 'talking') continue;
      results.push({ name, args, result: `${earlier ? 'This was already done and is not done twice. ' : ''}${result}`.slice(0, 5_000) });
    }
    return results;
  }

  private speakChunks(chunks: Array<{ text: string }>): void {
    for (const { text } of chunks) this.enqueueChunkToAudioQueue(text);
  }

  public async processCommand(
    text: string,
    _history?: Array<{ role: 'user' | 'assistant'; content: string }>
  ): Promise<VoiceProcessResult | null> {
    return this.processCommandStreaming(text);
  }

  private enqueueChunkToAudioQueue(phrase: string): void {
    if (!phrase.trim()) return;

    const localVoiceOnly = this.mode === 'offline';
    this.audioQueue.enqueue({
      id: `aq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      text: phrase,
      language: this.language,
      localVoiceOnly,
      synthesizer: async () => {
        try {
          return localVoiceOnly ? null : await this.tts.synthesize(phrase);
        } catch {
          return null;
        }
      },
    });
  }

  /**
   * Speak arbitrary reply
   */
  public async speakReply(text: string): Promise<void> {
    this.stopSpeaking();
    this.enqueueChunkToAudioQueue(text);
  }

  /**
   * Immediately halt speaking (True Barge-in / User Interruption)
   */
  public stopSpeaking(): void {
    const thinking = this.state === 'thinking' && this.activeAbortController !== null;
    if (this.autoListenTimer) {
      clearTimeout(this.autoListenTimer);
      this.autoListenTimer = null;
    }
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
    this.bargeIn.triggerInterruption();
    this.chunker.reset();
    this.audioQueue.clear();
    this.tts.stop();
    if (this.state === 'speaking' || thinking) {
      this.setState('idle');
    }
  }

  private scheduleAutoListen(delayMs: number): void {
    if (this.autoListenTimer) {
      clearTimeout(this.autoListenTimer);
      this.autoListenTimer = null;
    }
    if (!this.micEnabled || !this.continuousMode) return;

    this.autoListenTimer = setTimeout(() => {
      if (this.micEnabled && this.continuousMode && this.state === 'idle') {
        this.startListening().catch(() => {});
      }
    }, delayMs);
  }

  public cleanup(): void {
    this.micEnabled = false;
    if (this.autoListenTimer) {
      clearTimeout(this.autoListenTimer);
      this.autoListenTimer = null;
    }
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
    if (this.unsubscribePermission) {
      this.unsubscribePermission();
      this.unsubscribePermission = null;
    }
    if (this.tellTimer) clearTimeout(this.tellTimer);
    this.lines = [];
    this.functions?.stop();
    this.vad.stop();
    this.stt.cleanup();
    this.tts.cleanup();
    this.audioQueue.clear();
    this.chunker.reset();
    this.wakeWord.stop();
    this.conversation.reset();
    this.stateChangeListeners.clear();
    this.transcriptListeners.clear();
    this.userTurnListeners.clear();
    this.responseListeners.clear();
    this.errorListeners.clear();
    this.state = 'idle';
  }
}
