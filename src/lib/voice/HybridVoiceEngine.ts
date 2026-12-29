/**
 * The voice of SUSI. It talks live with a speech model whenever a Gemini key is there: it hears Hindi
 * directly, answers at once in a natural voice and can be interrupted. With any other key, offline, or
 * when the free limit is used up, the simple engine (recording, text, AI, speech) takes over. Both can
 * do the same things for the user.
 */

'use client';

import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import { hydrateSecureCredentials, ownVoiceKey } from '@/lib/ai/providerVault';
import type { VoiceLang, VoiceMode, VoiceProcessResult, VoiceState } from '@/types/realtimeVoice';
import { LiveAssistant } from './live/assistant';
import type { LiveHost } from './live/functions';
import { MicrophoneProblem } from './live/microphone';
import { DEFAULT_LIVE_VOICE, type LiveAnswer, type LiveProblem, type LiveVoiceName } from './live/shared';
import { notes } from './notes';
import { OwnSpeech } from './ownSpeech';
import { fittingVoice, type OwnVoice } from './ownVoice';
import { VoiceEngine } from './VoiceEngine';

export type { VoiceMode, VoiceState, VoiceLang, VoiceProcessResult };

/** live: talks with the speech model. simple: works step by step. */
export type VoiceKind = 'live' | 'simple';

interface Turn { role: 'user' | 'assistant'; content: string }

const REMEMBERED_TURNS = 12;
/** After its limit was used up, the live voice is not tried again for this long. */
const QUOTA_REST_MS = 10 * 60_000;

type Listener<T> = (value: T) => void;
function listeners<T>() {
  const all = new Set<Listener<T>>();
  return {
    add: (listener: Listener<T>) => { all.add(listener); return () => { all.delete(listener); }; },
    tell: (value: T) => all.forEach((listener) => listener(value)),
    clear: () => all.clear(),
  };
}

export class HybridVoiceEngine {
  private readonly simple: VoiceEngine;
  private readonly live: LiveAssistant;
  private kind: VoiceKind = 'live';
  private mode: VoiceMode = 'auto';
  private language: VoiceLang = 'hi-IN';
  private voice: LiveVoiceName = DEFAULT_LIVE_VOICE;
  private microphoneId = '';
  private turns: Turn[] = [];
  private restUntil = 0;
  /** The live voice needs a Gemini key, and nobody has entered one. */
  private noKey = false;

  private readonly states = listeners<VoiceState>();
  private readonly kinds = listeners<VoiceKind>();
  private readonly captions = listeners<string>();
  private readonly notices = listeners<string>();
  private readonly errors = listeners<string>();
  private readonly levels = listeners<number>();
  private readonly userTurns = listeners<string>();
  private readonly responses = listeners<VoiceProcessResult>();
  private readonly transcripts = listeners<{ text: string; final: boolean }>();
  private readonly own = new OwnSpeech((message) => this.notices.tell(message));

  constructor(onPcCommand?: (text: string, recognized?: boolean, planText?: string) => boolean | string, host: LiveHost = {}) {
    this.simple = new VoiceEngine(onPcCommand, host, this.own);
    this.live = new LiveAssistant(host, (handle) => this.askForTalk(handle), {
      onState: (state) => this.states.tell(state),
      onLevel: (level) => this.levels.tell(level),
      onWords: (text, final) => this.transcripts.tell({ text, final }),
      onCaption: (words) => this.captions.tell(words),
      onUserTurn: (words) => { this.remember('user', words); this.userTurns.tell(words); },
      onReply: (words) => {
        this.remember('assistant', words);
        this.responses.tell({
          replyText: words, assignedAgent: 'SUSI', modeUsed: 'online', sourceProvider: 'gemini',
          modelName: 'Gemini Live', action: { type: 'CHAT_REPLY' },
        });
      },
      onNotice: (message) => this.notices.tell(message),
      onFailed: (problem, message) => void this.fallBack(problem, message),
    }, this.own);

    this.simple.onStateChange((state) => { if (this.kind === 'simple') this.states.tell(state); });
    this.simple.onMicrophoneLevel((level) => { if (this.kind === 'simple') this.levels.tell(level); });
    this.simple.onTranscript((text, final) => this.transcripts.tell({ text, final }));
    this.simple.onUserTurn((text) => { this.remember('user', text); this.userTurns.tell(text); });
    this.simple.onResponse((result) => {
      this.remember('assistant', result.replyText);
      this.responses.tell(result);
      if (this.kind === 'simple') this.captions.tell(result.replyText);
    });
    this.simple.onError((message) => this.errors.tell(message));
  }

  // ── Settings ─────────────────────────────────────────

  setMode(mode: VoiceMode): void {
    const changed = mode !== this.mode;
    this.mode = mode;
    this.simple.setMode(mode);
    // Offline means that nothing leaves this PC any more, not even the talk that is going on.
    if (changed && mode === 'offline' && this.live.active) this.live.stop();
  }

  setLanguage(language: VoiceLang): void {
    const changed = language !== this.language;
    this.language = language;
    this.simple.setLanguage(language);
    if (changed) this.startAnew();
  }

  /** One of Google's voices, or the user's own at ElevenLabs. Then a voice of Google only steps in for it. */
  setVoice(chosen: LiveVoiceName, own: OwnVoice | null = null): void {
    this.own.use(own);
    // It also tells the AI whether SUSI speaks as a woman or as a man, so it has to fit what is heard.
    const voice = fittingVoice(chosen, own);
    const changed = voice !== this.voice;
    this.voice = voice;
    this.simple.setVoice(voice);
    if (changed) this.startAnew();
  }

  setMicrophone(deviceId: string): void {
    this.microphoneId = deviceId;
    this.simple.setMicrophone(deviceId);
  }

  setContinuousMode(enabled: boolean): void {
    this.live.handsFree = enabled;
    this.simple.setContinuousMode(enabled);
  }

  // ── Talking ──────────────────────────────────────────

  async startListening(): Promise<void> {
    if (this.live.active) return;
    if (this.mode === 'offline' || Date.now() < this.restUntil || typeof AudioWorkletNode === 'undefined' || (this.noKey && !ownVoiceKey('google_gemini'))) {
      this.use('simple');
      return this.simple.startListening();
    }
    await this.simple.stopListening();
    this.use('live');
    this.states.tell('listening');
    try {
      await this.live.start(this.microphoneId);
    } catch (error) {
      this.states.tell('error');
      this.errors.tell(error instanceof MicrophoneProblem ? error.message : 'The microphone could not be opened.');
    }
  }

  /** Turns the microphone off. Whoever is still thinking about an answer stops as well. */
  stopListening(): void {
    if (this.live.active) return this.live.stop();
    if (this.simple.getState() === 'thinking') this.simple.stopSpeaking();
    void this.simple.stopListening();
  }

  stopSpeaking(): void {
    if (this.live.active) this.live.stopTalking();
    else this.simple.stopSpeaking();
  }

  /** Sends the recording now. The live voice needs no button for that. */
  finishListening(): Promise<void> {
    return this.kind === 'simple' ? this.simple.finishListening() : Promise.resolve();
  }

  /** The result of a PC command that nobody waits for. */
  announcePcResult(text: string): void {
    if (this.live.active) this.live.tell(`The PC reports: ${text.slice(0, 600)}`);
    else this.simple.announcePcResult(text);
  }

  /** A reminder is also spoken while the microphone is off. */
  remind(text: string, late: boolean): void {
    if (this.live.active) {
      this.live.tell(`${late ? 'This reminder was due while the app was closed' : 'A reminder that the user asked for is due now'}: "${text}"`);
    } else if (this.language === 'hi-IN') {
      this.simple.say(`${late ? 'यह याद दिलाना रह गया था' : 'याद दिला दूँ'}: ${text}`);
    } else {
      this.simple.say(`${late ? 'A reminder from before' : 'A reminder'}: ${text}`);
    }
  }

  async restoreConversation(history: Array<{ role: string; content: string }>): Promise<void> {
    this.turns = history.filter((turn): turn is Turn => turn.role === 'user' || turn.role === 'assistant').slice(-REMEMBERED_TURNS);
    if (this.live.active) this.live.stop();
    await this.simple.restoreConversation(this.turns);
  }

  cleanup(): void {
    for (const group of [this.states, this.kinds, this.captions, this.notices, this.errors, this.levels, this.userTurns, this.responses, this.transcripts]) group.clear();
    this.live.stop();
    this.simple.cleanup();
  }

  // ── Listeners ────────────────────────────────────────

  onStateChange(listener: (state: VoiceState) => void) { return this.states.add(listener); }
  onKindChange(listener: (kind: VoiceKind) => void) { return this.kinds.add(listener); }
  onCaption(listener: (words: string) => void) { return this.captions.add(listener); }
  onNotice(listener: (message: string) => void) { return this.notices.add(listener); }
  onError(listener: (message: string) => void) { return this.errors.add(listener); }
  onMicrophoneLevel(listener: (level: number) => void) { return this.levels.add(listener); }
  onUserTurn(listener: (words: string) => void) { return this.userTurns.add(listener); }
  onResponse(listener: (result: VoiceProcessResult) => void) { return this.responses.add(listener); }
  onTranscript(listener: (text: string, isFinal: boolean) => void) {
    return this.transcripts.add(({ text, final }) => listener(text, final));
  }

  // ── Inside ───────────────────────────────────────────

  private remember(role: Turn['role'], content: string): void {
    this.turns = [...this.turns, { role, content }].slice(-REMEMBERED_TURNS);
  }

  private use(kind: VoiceKind): void {
    // The simple engine reads permission questions out on its own. Two voices at once would be confusing.
    this.simple.setQuiet(kind === 'live');
    if (kind === this.kind) return;
    this.kind = kind;
    this.kinds.tell(kind);
  }

  /** A new language or voice needs a new talk. */
  private startAnew(): void {
    if (!this.live.active) return;
    this.live.stop();
    void this.startListening();
  }

  private async askForTalk(handle?: string): Promise<LiveAnswer> {
    await hydrateSecureCredentials().catch(() => { /* The key of this installation may still work. */ });
    const response = await fetchWithDesktopAuth('/api/voice/live', {
      method: 'POST',
      body: JSON.stringify({
        apiKey: ownVoiceKey('google_gemini'),
        language: this.language,
        voice: this.voice,
        handle,
        history: handle ? undefined : this.turns.map((turn) => ({ ...turn, content: turn.content.slice(0, 1_000) })),
        notes: notes.read(),
        now: new Date().toLocaleString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' }),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 401) return { problem: 'no_key', message: 'Sign in to use the live voice.' };
    if (!response.ok) return { problem: 'busy', message: `The live voice did not start (HTTP ${response.status}).` };
    return await response.json() as LiveAnswer;
  }

  /** The user pressed the button to talk, so the simple engine goes on listening. */
  private async fallBack(problem: LiveProblem, message: string): Promise<void> {
    if (problem === 'quota') this.restUntil = Date.now() + QUOTA_REST_MS;
    this.noKey = problem === 'no_key';
    this.notices.tell(message);
    this.use('simple');
    await this.simple.restoreConversation(this.turns);
    await this.simple.startListening();
  }
}

export default HybridVoiceEngine;
