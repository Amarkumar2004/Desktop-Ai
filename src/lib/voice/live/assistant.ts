/** The live voice: listens all the time, answers in its own voice and carries out what the user asks for. */
import { ApprovalService } from '@/lib/security/approvalService';
import { permissionManager } from '@/lib/security/permissionManager';
import type { VoiceState } from '@/types/realtimeVoice';
import { OwnSpeech } from '../ownSpeech';
import { LiveFunctions, type LiveHost } from './functions';
import { LiveMicrophone } from './microphone';
import { APP_LINE, type LiveAnswer, type LiveProblem } from './shared';
import { SpeechGate } from './speechGate';
import { LiveTalk, type LiveCall } from './talk';
import { LiveVoice } from './voice';

export interface LiveEvents {
  onState(state: VoiceState): void;
  onLevel(level: number): void;
  /** What the user is saying. An empty text takes it back, because it was not meant for SUSI. */
  onWords(words: string, final: boolean): void;
  /** What SUSI is saying, word for word as she says it. */
  onCaption(words: string): void;
  onUserTurn(words: string): void;
  onReply(words: string): void;
  onNotice(message: string): void;
  onFailed(problem: LiveProblem, message: string): void;
}

const HANG_UP_AFTER_MS = 15 * 60_000;
const GOODBYE_MS = 8_000;
/** So long nobody may have spoken before a line from the app is read out. */
const PAUSE_MS = 900;
/** A line that got no answer for so long will not get one any more. */
const ANSWER_WITHIN_MS = 20_000;
/** Words arrive at most so long after they were spoken. */
const WORDS_WITHIN_MS = 2_000;
/** Functions that change something. Once is enough, however often the model asks for it. */
const CHANGES = new Set(['use_pc', 'give_task', 'change_project', 'choose_design', 'stop']);

export class LiveAssistant {
  handsFree = true;
  private microphone: LiveMicrophone | null = null;
  private opening = false;
  private readonly voice: LiveVoice;
  private readonly talk: LiveTalk;
  private readonly functions: LiveFunctions;
  private gate = new SpeechGate();
  private state: VoiceState = 'idle';
  private heard = '';
  private reply = '';
  /** Whether what was heard is for SUSI. Unknown until she answers, calls a function or ignores it. */
  private forSusi: boolean | null = null;
  private answering = false;
  private running = 0;
  /** The user has said goodbye, but SUSI has not yet. */
  private parting = false;
  /** Everything is said. The microphone goes off as soon as it has been heard. */
  private leaving = false;
  private lastUse = 0;
  private lines: string[] = [];
  /** Lines that were sent and are not yet answered. */
  private telling: string[] = [];
  private toldAt = 0;
  /** What was started since the user last said something. The model sometimes asks for the same thing twice. */
  private readonly started = new Map<string, Promise<string>>();
  private goodbye: ReturnType<typeof setTimeout> | undefined;
  private unsubscribe: (() => void) | null = null;

  constructor(host: LiveHost, ask: (handle?: string) => Promise<LiveAnswer>, private readonly events: LiveEvents, own = new OwnSpeech()) {
    this.voice = new LiveVoice(own, () => this.settle());
    this.functions = new LiveFunctions(host, (line) => this.tell(line));
    this.talk = new LiveTalk(ask, {
      onSound: (samples) => {
        this.meantForSusi();
        this.answering = true;
        this.voice.sound(samples);
      },
      onHeard: (words, final) => this.hear(words, final),
      onSaid: (words) => {
        this.reply += words;
        this.voice.words(words);
        this.events.onCaption(this.reply.trim());
      },
      onInterrupted: () => this.voice.interrupt(),
      onTurnEnd: () => this.endTurn(),
      onCalls: (calls) => { for (const call of calls) void this.call(call); },
      onCancelled: () => { /* What was started goes on. The model only no longer waits for it. */ },
      onDropped: () => {
        this.lines.unshift(...this.telling);
        this.endTurn();
      },
      onFailed: (problem, message) => {
        this.stop();
        this.events.onFailed(problem, message);
      },
    });
  }

  get active(): boolean {
    return this.opening || this.microphone !== null;
  }

  /** Throws a MicrophoneProblem when there is no microphone. */
  async start(microphoneId: string): Promise<void> {
    if (this.active) return;
    this.opening = true;
    this.gate = new SpeechGate();
    this.lastUse = Date.now();
    this.voice.open();
    // Both take a moment. What is said meanwhile is kept and sent as soon as the line is open.
    this.talk.open();
    try {
      const microphone = await LiveMicrophone.open(microphoneId, (samples) => this.listen(samples), () => {
        this.stop();
        this.events.onNotice('The microphone was disconnected.');
      });
      // The user may have changed their mind while Windows asked for the permission.
      if (!this.opening) return microphone.close();
      this.microphone = microphone;
    } catch (error) {
      if (!this.opening) return;
      this.stop();
      throw error;
    } finally {
      this.opening = false;
    }
    this.functions.start();
    this.unsubscribe = permissionManager.subscribe((request) => {
      if (request?.status !== 'PENDING') return;
      this.tell(`A permission is needed: ${request.voicePromptEn || `${request.actionType} for ${request.target}`} Ask the user to say yes or no, or to use the buttons on the screen.`);
    });
    this.settle();
  }

  stop(): void {
    this.opening = false;
    this.microphone?.close();
    this.microphone = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.functions.stop();
    this.talk.close();
    this.voice.close();
    clearTimeout(this.goodbye);
    this.takeTurn();
    this.answering = false;
    this.parting = this.leaving = false;
    this.lines = [];
    this.telling = [];
    this.started.clear();
    this.settle();
  }

  /** Cuts SUSI short. She keeps listening. */
  stopTalking(): void {
    this.voice.hush();
  }

  /** Has SUSI tell the user something, as soon as nobody is talking. */
  tell(line: string): void {
    if (!this.active) return;
    this.lines.push(line);
    this.tellNext();
  }

  private tellNext(): void {
    if (!this.lines.length || !this.microphone || this.answering || this.voice.speaking || this.gate.quietMs < PAUSE_MS) return;
    this.answering = true;
    this.toldAt = this.lastUse = Date.now();
    this.telling = this.lines.splice(0);
    this.talk.tell(`${APP_LINE} ${this.telling.join(' ')}`);
  }

  private listen(samples: Int16Array): void {
    const { send, closed } = this.gate.push(samples, this.voice.speaking);
    this.events.onLevel(this.gate.level);
    for (const piece of send) this.talk.hear(piece);
    if (closed) this.talk.endOfSound();
    if (this.telling.length && !this.reply && Date.now() - this.toldAt > ANSWER_WITHIN_MS) this.endTurn();
    if (this.lines.length) this.tellNext();
    if (this.answering || this.running || Date.now() - this.lastUse < HANG_UP_AFTER_MS) return;
    this.stop();
    this.events.onNotice('Nobody has talked with SUSI for 15 minutes, so the microphone is off.');
  }

  private hear(words: string, final: boolean): void {
    // For Google the answer is over. That it is still being heard, and that the user talks into it, is only known here.
    if (!this.answering && this.voice.speaking && this.gate.quietMs < WORDS_WITHIN_MS) this.voice.interrupt();
    if (!final) return this.events.onWords(`${this.heard}${words}`.trim(), false);
    this.heard += words;
    this.started.clear();
    if (this.forSusi !== false) this.events.onWords(this.heard.trim(), false);
  }

  private meantForSusi(): void {
    this.forSusi = true;
    this.lastUse = Date.now();
  }

  /** Hands on what the user said in this turn. What was not meant for SUSI is forgotten. */
  private takeTurn(): string {
    const words = this.heard.trim();
    this.heard = '';
    if (!words) return '';
    if (this.forSusi === false) {
      this.events.onWords('', true);
      return '';
    }
    this.events.onWords(words, true);
    this.events.onUserTurn(words);
    // Permission is only given by the user's own clear yes, never by the model.
    ApprovalService.handleVoiceInput(words);
    return words;
  }

  private endTurn(): void {
    this.voice.end();
    this.answering = false;
    this.telling = [];
    this.takeTurn();
    const reply = this.reply.trim();
    this.reply = '';
    this.forSusi = null;
    if (reply) this.events.onReply(reply);
    if (reply && !this.running && (this.parting || !this.handsFree)) this.leaving = true;
    this.settle();
  }

  private async call(call: LiveCall): Promise<void> {
    if (call.name === 'ignore') {
      this.forSusi ??= false;
      this.talk.answer(call, 'ok', 'SILENT');
      return;
    }
    this.meantForSusi();
    const said = this.takeTurn();
    if (call.name === 'hang_up') {
      this.talk.answer(call, 'The microphone is turned off after your goodbye.', this.reply ? 'SILENT' : 'WHEN_IDLE');
      this.goodbye = setTimeout(() => this.stop(), GOODBYE_MS);
      this.parting = true;
      return;
    }
    const silent = call.name === 'stop' && call.args.what === 'talking';
    if (silent) this.voice.hush();
    this.running++;
    this.settle();
    const key = `${call.name} ${JSON.stringify(call.args)}`;
    const earlier = CHANGES.has(call.name) ? this.started.get(key) : undefined;
    const work = earlier ?? this.functions.run(call.name, call.args, said)
      .catch((error: unknown) => `Failed. ${error instanceof Error ? error.message : 'It did not work.'}`);
    this.started.set(key, work);
    const result = `${earlier ? 'This was already asked for and is not done twice. ' : ''}${await work}`;
    this.running--;
    if (this.active && !this.talk.answer(call, result, silent ? 'SILENT' : 'WHEN_IDLE') && !silent) this.tell(`Result of ${call.name}: ${result}`);
    this.settle();
  }

  /** Shows what is going on, and hangs up after the last word when that was agreed. */
  private settle(): void {
    if (this.leaving && !this.answering && !this.voice.speaking && !this.running && this.reply === '' && this.microphone) {
      this.leaving = false;
      this.stop();
      return;
    }
    const state: VoiceState = !this.active ? 'idle' : this.voice.speaking ? 'speaking' : this.running ? 'thinking' : 'listening';
    if (state === this.state) return;
    this.state = state;
    this.events.onState(state);
  }
}
