/**
 * What SUSI sounds like in the live talk. The speech model sends its own sound and also the words of
 * it. When the user has a voice at ElevenLabs, that one says the words, and the sound of the model is
 * only kept in case it fails.
 */
import type { OwnSpeech } from '../ownSpeech';
import { TextChunker } from '../TextChunker';
import { LivePlayer } from './player';

/** The pause for breath between two pieces that were made one after the other. */
const BREATH = new Int16Array(2_900);
/** So many letters are spoken in one go at most. */
const MOST_LETTERS = 400;

interface Sentence {
  text: string;
  /** How many pieces of the model's sound had come before it. */
  at: number;
}

export class LiveVoice {
  private readonly player: LivePlayer;
  private readonly chunker = new TextChunker();
  /** Who says the answer that is coming in. Null between two answers. */
  private speaker: 'own' | 'model' | null = null;
  private sentences: Sentence[] = [];
  private request: AbortController | null = null;
  private kept: Int16Array[] = [];
  /** Where in the kept sound this answer and its next sentence begin. */
  private answerAt = 0;
  private nextAt = 0;
  private worded = false;
  /** Sound of this answer has come, and its end has not. */
  private sounding = false;
  /** The user wants to hear no more of this answer, although more of it will come. */
  private hushed = false;
  /** The model was interrupted. Its last words may still arrive. */
  private cut = false;
  private was = false;

  constructor(private readonly own: OwnSpeech, private readonly onChange: () => void) {
    this.player = new LivePlayer(() => this.settle());
  }

  /** Something is heard, or will be in a moment. */
  get speaking(): boolean {
    return this.player.speaking || this.request !== null || this.sentences.length > 0;
  }

  /** Has to be called while a click is handled, or the browser may keep the sound back. */
  open(): void {
    this.player.open();
  }

  /** The next piece of the model's own sound. */
  sound(samples: Int16Array): void {
    if (this.hushed) return;
    this.cut = false;
    this.sounding = true;
    this.begin();
    if (this.speaker === 'own') this.kept.push(samples);
    else this.player.play(samples);
  }

  /** The next words of the answer. */
  words(text: string): void {
    if (this.hushed || this.cut) return;
    this.begin();
    if (this.speaker !== 'own') return;
    this.worded = true;
    this.line(this.chunker.push(text));
  }

  /** The answer is complete, but perhaps not yet spoken. */
  end(): void {
    if (this.speaker === 'own') {
      this.line(this.chunker.flush());
      // Sound without words is rare. Then the voice of the model is better than none.
      if (!this.worded) this.playKept(this.answerAt);
    }
    this.speaker = null;
    this.sounding = this.hushed = this.cut = false;
    void this.speakNext();
  }

  /** The user has begun to talk. The model stops by itself. */
  interrupt(): void {
    this.cut = this.sounding;
    this.hushed = false;
    this.silence();
  }

  /** The user has asked for quiet, but the model does not know that yet. */
  hush(): void {
    this.hushed = this.sounding;
    this.silence();
  }

  close(): void {
    this.speaker = null;
    this.sounding = this.hushed = this.cut = false;
    this.silence();
    this.player.close();
  }

  private begin(): void {
    if (this.speaker) return;
    this.speaker = this.own.ready ? 'own' : 'model';
    // The user has just gone back to a voice of the model. Two voices must not talk at the same time.
    if (this.speaker === 'model' && this.request) this.silence();
    this.answerAt = this.nextAt = this.kept.length;
    this.worded = false;
  }

  private line(chunks: Array<{ text: string }>): void {
    for (const { text } of chunks) {
      this.sentences.push({ text, at: this.nextAt });
      this.nextAt = this.kept.length;
    }
    if (chunks.length) void this.speakNext();
  }

  /** One request at a time: a free account allows only a few at once. */
  private async speakNext(): Promise<void> {
    if (this.request) return;
    if (!this.sentences.length) {
      if (!this.speaker) this.kept = [];
      return this.settle();
    }
    const request = new AbortController();
    this.request = request;
    // What has come in the meantime is said in one go. That sounds better than sentence after sentence.
    const { text: first, at } = this.sentences.shift()!;
    let text = first;
    while (this.sentences.length && text.length + this.sentences[0].text.length < MOST_LETTERS) text += ` ${this.sentences.shift()!.text}`;
    this.settle();

    let heard = false;
    try {
      for await (const samples of this.own.speak(text, request.signal)) {
        if (request.signal.aborted) return;
        if (!heard && this.player.speaking) this.player.play(BREATH);
        heard = true;
        this.player.play(samples);
      }
    } catch {
      if (request.signal.aborted) return;
      if (!heard) this.giveUp(at);
    }
    if (request.signal.aborted) return;
    this.request = null;
    void this.speakNext();
  }

  /** The model says the rest of this answer itself. */
  private giveUp(at: number): void {
    this.sentences = [];
    this.chunker.reset();
    if (this.speaker) this.speaker = 'model';
    this.playKept(at);
  }

  private playKept(from: number): void {
    const sound = this.kept.slice(from);
    this.kept = [];
    for (const samples of sound) this.player.play(samples);
  }

  /** Forgets everything that has not been heard yet. */
  private silence(): void {
    this.request?.abort();
    this.request = null;
    this.sentences = [];
    this.kept = [];
    this.answerAt = this.nextAt = 0;
    this.chunker.reset();
    this.player.stop();
    this.settle();
  }

  private settle(): void {
    if (this.was === this.speaking) return;
    this.was = this.speaking;
    this.onChange();
  }
}
