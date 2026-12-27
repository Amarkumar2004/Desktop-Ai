/** Plays the voice of the speech model without gaps, and falls silent at once when the user talks. */

const RATE = 24_000;
/** Enough to bridge a short delay on the way, too little to be noticed. */
const HEAD_START_S = 0.08;

export class LivePlayer {
  private context: AudioContext | null = null;
  private sources = new Set<AudioBufferSourceNode>();
  private playedUntil = 0;
  private on = false;

  constructor(private readonly onChange: (speaking: boolean) => void) {}

  get speaking(): boolean {
    return this.on;
  }

  /** Has to be called while a click is handled, or the browser may keep the sound back. */
  open(): void {
    this.context ??= new AudioContext({ sampleRate: RATE });
    if (this.context.state === 'suspended') void this.context.resume();
  }

  play(samples: Int16Array): void {
    if (!samples.length) return;
    this.open();
    const context = this.context!;
    const buffer = context.createBuffer(1, samples.length, RATE);
    const channel = buffer.getChannelData(0);
    for (let at = 0; at < samples.length; at++) channel[at] = samples[at] / 0x8000;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    const start = Math.max(this.playedUntil, context.currentTime + HEAD_START_S);
    source.start(start);
    this.playedUntil = start + buffer.duration;
    this.sources.add(source);
    source.onended = () => {
      this.sources.delete(source);
      if (!this.sources.size) this.change(false);
    };
    this.change(true);
  }

  /** Forgets everything that has not been heard yet. */
  stop(): void {
    for (const source of this.sources) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    this.sources.clear();
    this.playedUntil = 0;
    this.change(false);
  }

  close(): void {
    this.stop();
    void this.context?.close().catch(() => { /* It is already closed. */ });
    this.context = null;
  }

  private change(speaking: boolean): void {
    if (this.on === speaking) return;
    this.on = speaking;
    this.onChange(speaking);
  }
}
