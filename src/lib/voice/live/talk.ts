/**
 * One talk with the speech model. It may need several connections, because Google ends each of them
 * after a while and networks fail. The talk goes on where it was, and sound that comes in between is kept.
 */
import { fromBase64, SILENCE, toBase64 } from './pcm';
import type { LiveAnswer, LiveProblem } from './shared';
import { FRAME_MS } from './speechGate';

export interface LiveCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** The connection it came from. Another one does not know the call any more. */
  connection: number;
}

/** WHEN_IDLE: speak about the result as soon as nobody talks. SILENT: only know it. */
export type Speak = 'WHEN_IDLE' | 'SILENT';

export interface TalkEvents {
  onSound(samples: Int16Array): void;
  /** The user's words. Those that are not final are replaced by the next ones. */
  onHeard(words: string, final: boolean): void;
  /** The next words of the answer. */
  onSaid(words: string): void;
  onInterrupted(): void;
  onTurnEnd(): void;
  onCalls(calls: LiveCall[]): void;
  onCancelled(ids: string[]): void;
  /** The connection was lost in the middle of something. It is being opened again. */
  onDropped(): void;
  /** The talk cannot go on. */
  onFailed(problem: LiveProblem, message: string): void;
}

interface Part { inlineData?: { data?: string; mimeType?: string } }
interface ServerMessage {
  setupComplete?: object;
  serverContent?: {
    modelTurn?: { parts?: Part[] };
    inputTranscription?: { text?: string };
    interimInputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    interrupted?: boolean;
    turnComplete?: boolean;
  };
  toolCall?: { functionCalls?: Array<{ id?: string; name?: string; args?: Record<string, unknown> }> };
  toolCallCancellation?: { ids?: string[] };
  goAway?: { timeLeft?: string };
  sessionResumptionUpdate?: { newHandle?: string; resumable?: boolean };
}

/** At the beginning the user waits for an answer, so the simple voice should not take long to step in. */
const FIRST_RETRIES_MS = [300, 1_500];
const RETRIES_MS = [300, 1_500, 4_000, 8_000];
const READY_WITHIN_MS = 12_000;
/** A connection that lived this long was a good one. */
const PROVEN_AFTER_MS = 20_000;
const MOST_WAITING = Math.round(30_000 / FRAME_MS);
const LAST_MOMENT_MS = 3_000;
/** Google hangs up after two minutes without a message. A blink of silence keeps the line open. */
const PULSE_MS = 50_000;

type Timer = 'retry' | 'ready' | 'proven' | 'renew' | 'pulse';

export class LiveTalk {
  private socket: WebSocket | null = null;
  private ready = false;
  private wanted = false;
  private everReady = false;
  private connection = 0;
  private handle: string | undefined;
  private waiting: object[] = [];
  private failures = 0;
  private answering = false;
  private renewSoon = false;
  private timers = new Map<Timer, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly ask: (handle?: string) => Promise<LiveAnswer>,
    private readonly events: TalkEvents,
    private readonly connect: (url: string) => WebSocket = (url) => new WebSocket(url),
  ) {}

  open(): void {
    this.wanted = true;
    this.everReady = false;
    this.failures = 0;
    void this.dial();
  }

  close(): void {
    this.wanted = false;
    this.waiting = [];
    this.handle = undefined;
    this.disconnect();
  }

  hear(samples: Int16Array): void {
    this.send({ realtimeInput: { audio: { data: toBase64(samples), mimeType: 'audio/pcm;rate=16000' } } });
  }

  /** No sound follows for now, so the model must not wait for the rest of a sentence. */
  endOfSound(): void {
    if (this.ready) this.send({ realtimeInput: { audioStreamEnd: true } });
  }

  /** The model answers a line like something the user has said. */
  tell(line: string): void {
    this.answering = this.ready;
    this.send({ realtimeInput: { text: line } });
  }

  answer(call: LiveCall, result: string, speak: Speak): boolean {
    if (call.connection !== this.connection || !this.ready) return false;
    this.send({ toolResponse: { functionResponses: [{ id: call.id, name: call.name, response: { result }, scheduling: speak }] } });
    return true;
  }

  private send(message: object): void {
    if (!this.wanted) return;
    if (this.ready && this.socket?.readyState === 1) {
      this.socket.send(JSON.stringify(message));
      this.later('pulse', PULSE_MS, () => this.hear(SILENCE));
      return;
    }
    this.waiting.push(message);
    if (this.waiting.length > MOST_WAITING) this.waiting.shift();
  }

  private later(name: Timer, ms: number, work: () => void): void {
    clearTimeout(this.timers.get(name));
    this.timers.set(name, setTimeout(work, ms));
  }

  private disconnect(): void {
    this.connection++;
    this.ready = false;
    this.answering = false;
    this.renewSoon = false;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    socket.close(1000);
  }

  private async dial(): Promise<void> {
    this.disconnect();
    const connection = this.connection;
    const here = () => this.wanted && connection === this.connection;
    const answer = await this.ask(this.handle).catch((): LiveAnswer => ({ problem: 'offline', message: 'SUSI could not be reached. Check that it is still running.' }));
    if (!here()) return;
    if ('problem' in answer) return this.lost(answer.problem, answer.message);

    let socket: WebSocket;
    try {
      socket = this.connect(answer.ticket.url);
    } catch {
      return this.lost('busy', 'The live voice could not be opened in this window.');
    }
    this.socket = socket;
    socket.binaryType = 'arraybuffer';
    // The ticket already holds the whole setup. Only the model has to be named again.
    socket.onopen = () => socket.send(JSON.stringify({ setup: { model: `models/${answer.ticket.model}` } }));
    socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      let message: ServerMessage;
      try {
        message = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data)) as ServerMessage;
      } catch {
        return;
      }
      this.receive(message, connection);
    };
    socket.onclose = ({ code, reason }) => {
      if (!here()) return;
      console.warn(`[LiveVoice] The connection ended (${code}). ${reason.slice(0, 160)}`);
      if (/quota|exhausted|rate limit/i.test(reason)) return this.lost('quota', 'The free limit of the Gemini key is used up for now.');
      if (/api key|permission|unauthenticated/i.test(reason)) return this.lost('key', 'Google did not accept the Gemini key. Check it in AI Providers.');
      // An old talk that Google has already forgotten starts anew.
      if (/session|handle|resum/i.test(reason)) this.handle = undefined;
      this.lost(navigator.onLine === false ? 'offline' : 'busy', 'The live voice was cut off.');
    };
    this.later('ready', READY_WITHIN_MS, () => this.lost('busy', 'Google\'s live voice did not answer.'));
  }

  private lost(problem: LiveProblem, message: string): void {
    const wasAnswering = this.answering;
    this.disconnect();
    if (wasAnswering) this.events.onDropped();
    const retries = this.everReady ? RETRIES_MS : FIRST_RETRIES_MS;
    const wait = problem === 'busy' || problem === 'offline' ? retries[this.failures++] : undefined;
    if (wait !== undefined) return this.later('retry', wait, () => void this.dial());
    this.close();
    this.events.onFailed(problem, message);
  }

  private receive(message: ServerMessage, connection: number): void {
    if (message.setupComplete) {
      this.ready = true;
      this.everReady = true;
      clearTimeout(this.timers.get('ready'));
      this.later('proven', PROVEN_AFTER_MS, () => { this.failures = 0; });
      for (const waiting of this.waiting.splice(0)) this.send(waiting);
    }
    const update = message.sessionResumptionUpdate;
    if (update?.resumable && update.newHandle) this.handle = update.newHandle;
    if (message.goAway) {
      // Google announces the end about a minute before. A new connection takes over between two turns if it can.
      this.renewSoon = true;
      const left = (Number.parseFloat(message.goAway.timeLeft ?? '') || 10) * 1_000;
      this.later('renew', Math.max(0, left - LAST_MOMENT_MS), () => void this.dial());
    }

    const content = message.serverContent;
    if (content) {
      if (content.interimInputTranscription?.text) this.events.onHeard(content.interimInputTranscription.text, false);
      if (content.inputTranscription?.text) this.events.onHeard(content.inputTranscription.text, true);
      if (content.outputTranscription?.text) this.events.onSaid(content.outputTranscription.text);
      for (const part of content.modelTurn?.parts ?? []) {
        if (!part.inlineData?.data || !part.inlineData.mimeType?.startsWith('audio/')) continue;
        this.answering = true;
        this.events.onSound(fromBase64(part.inlineData.data));
      }
      if (content.interrupted) this.events.onInterrupted();
    }
    const calls = message.toolCall?.functionCalls ?? [];
    if (calls.length) {
      this.answering = true;
      this.events.onCalls(calls.map((call) => ({ id: call.id ?? '', name: call.name ?? '', args: call.args ?? {}, connection })));
    }
    if (message.toolCallCancellation?.ids?.length) this.events.onCancelled(message.toolCallCancellation.ids);
    if (content?.turnComplete) {
      this.answering = false;
      this.failures = 0;
      this.events.onTurnEnd();
      if (this.renewSoon) void this.dial();
    }
  }
}
