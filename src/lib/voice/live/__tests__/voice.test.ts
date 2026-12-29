import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnSpeech } from '../../ownSpeech';
import { LiveVoice } from '../voice';

const fake = vi.hoisted(() => ({ player: null as unknown as { heard: number[]; speaking: boolean; finish(): void; stop: ReturnType<typeof vi.fn> } }));
vi.mock('../player', () => ({
  LivePlayer: class {
    /** The first sample of each piece. The pause for breath is a 0. */
    heard: number[] = [];
    speaking = false;
    open = vi.fn(); close = vi.fn();
    stop = vi.fn(() => { this.heard.push(-1); this.change(false); });
    constructor(private readonly onChange: (speaking: boolean) => void) { fake.player = this; }
    play(samples: Int16Array) { this.heard.push(samples[0]); this.change(true); }
    finish() { this.change(false); }
    private change(speaking: boolean) { if (this.speaking === speaking) return; this.speaking = speaking; this.onChange(speaking); }
  },
}));

/** The user's voice. The test decides when it says something, ends or fails. */
class PretendVoice {
  ready: object | null = {};
  said: Array<{ text: string; signal: AbortSignal; send(sample: number): void; end(): void; fail(): void }> = [];
  async *speak(text: string, signal: AbortSignal): AsyncGenerator<Int16Array> {
    const steps: Array<number | 'end' | 'fail'> = [];
    let wake = () => {};
    const push = (step: number | 'end' | 'fail') => { steps.push(step); wake(); };
    this.said.push({ text, signal, send: push, end: () => push('end'), fail: () => push('fail') });
    signal.addEventListener('abort', () => wake());
    for (;;) {
      while (!steps.length && !signal.aborted) await new Promise<void>((resolve) => { wake = resolve; });
      const step = steps.shift();
      if (signal.aborted || step === 'fail') { if (!signal.aborted) this.ready = null; throw new Error('stopped'); }
      if (step === 'end') return;
      yield Int16Array.of(step!);
    }
  }
}

const settled = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const model = (sample: number) => Int16Array.of(sample);
const onChange = vi.fn();
let own: PretendVoice;
let voice: LiveVoice;
const texts = () => own.said.map(({ text }) => text);

beforeEach(() => {
  onChange.mockReset();
  own = new PretendVoice();
  voice = new LiveVoice(own as unknown as OwnSpeech, onChange);
});

describe('LiveVoice', () => {
  it('plays the sound of the model when the user has no own voice', async () => {
    own.ready = null;
    voice.words('नमस्ते!');
    voice.sound(model(1));
    voice.sound(model(2));
    voice.end();
    await settled();
    expect(fake.player.heard).toEqual([1, 2]);
    expect(own.said).toEqual([]);
    expect(voice.speaking).toBe(true);
    fake.player.finish();
    expect(voice.speaking).toBe(false);
  });

  it('says the words with the own voice, one request after the other', async () => {
    voice.sound(model(1));
    voice.words('नमस्ते, मैं सूसी ');
    voice.words('हूँ। आज मौसम');
    expect(texts()).toEqual(['नमस्ते, मैं सूसी हूँ।']);
    expect(voice.speaking).toBe(true);
    voice.sound(model(2));
    voice.words(' अच्छा है। बाहर चलें? ');
    voice.words('या घर पर रहें');
    voice.end();
    own.said[0].send(11);
    own.said[0].send(12);
    await settled();
    expect(own.said).toHaveLength(1);
    own.said[0].end();
    await settled();
    // What came meanwhile is said in one go, after a breath.
    expect(texts().slice(1)).toEqual(['आज मौसम अच्छा है। बाहर चलें? या घर पर रहें']);
    own.said[1].send(21);
    own.said[1].end();
    await settled();
    expect(fake.player.heard).toEqual([11, 12, 0, 21]);
    expect(voice.speaking).toBe(true);
    fake.player.finish();
    expect(voice.speaking).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('counts as speaking while the next sentence is being made', async () => {
    voice.words('पहला वाक्य यह है। ');
    voice.words('दूसरा वाक्य यह है। ');
    voice.end();
    own.said[0].send(1);
    own.said[0].end();
    await settled();
    fake.player.finish();
    expect(voice.speaking).toBe(true);
    own.said[1].send(2);
    own.said[1].end();
    await settled();
    fake.player.finish();
    expect(voice.speaking).toBe(false);
  });

  it('lets the model say the rest itself when the own voice fails, without repeating what was heard', async () => {
    voice.sound(model(1));
    voice.words('पहला वाक्य यह है। ');
    voice.sound(model(2));
    voice.words('दूसरा वाक्य यह है। ');
    voice.sound(model(3));
    own.said[0].send(11);
    own.said[0].end();
    await settled();
    own.said[1].fail();
    await settled();
    expect(fake.player.heard).toEqual([11, 2, 3]);
    voice.sound(model(4));
    voice.words('तीसरा वाक्य यह है। ');
    voice.end();
    await settled();
    expect(fake.player.heard).toEqual([11, 2, 3, 4]);
    expect(own.said).toHaveLength(2);

    // The next answer has the own voice again as soon as that is well.
    own.ready = {};
    voice.sound(model(5));
    voice.words('चौथा वाक्य यह है। ');
    expect(texts().at(-1)).toBe('चौथा वाक्य यह है।');
  });

  it('plays the kept sound when the answer had ended before the own voice failed', async () => {
    voice.words('हाँ, ठीक है। ');
    voice.sound(model(1));
    voice.end();
    voice.sound(model(2));
    own.said[0].fail();
    await settled();
    expect(fake.player.heard).toEqual([1, 2]);
    voice.sound(model(3));
    expect(fake.player.heard).toEqual([1, 2, 3]);
  });

  it('goes on with the next sentence when the own voice breaks off in the middle', async () => {
    voice.sound(model(1));
    voice.words('पहला वाक्य यह है। ');
    voice.words('दूसरा वाक्य यह है। ');
    voice.end();
    own.said[0].send(11);
    await settled();
    own.said[0].fail();
    own.ready = {};
    await settled();
    expect(texts()).toEqual(['पहला वाक्य यह है।', 'दूसरा वाक्य यह है।']);
    expect(fake.player.heard).toEqual([11]);
  });

  it('plays the sound of the model when it came without words', async () => {
    voice.sound(model(1));
    voice.sound(model(2));
    expect(fake.player.heard).toEqual([]);
    voice.end();
    expect(fake.player.heard).toEqual([1, 2]);
  });

  it('is silent at once when the user talks, and leaves out the last words of that answer', async () => {
    voice.sound(model(1));
    voice.words('पहला वाक्य यह है। दूसरा वाक्य यह है। ');
    own.said[0].send(11);
    await settled();
    voice.interrupt();
    expect(own.said[0].signal.aborted).toBe(true);
    expect(voice.speaking).toBe(false);
    voice.words('तीसरा वाक्य यह है। ');
    voice.end();
    await settled();
    expect(fake.player.heard).toEqual([11, -1]);
    expect(own.said).toHaveLength(1);

    voice.words('नया जवाब यह है। ');
    voice.sound(model(2));
    expect(texts().at(-1)).toBe('नया जवाब यह है।');
  });

  it.each([true, false])('says nothing more of an answer after the user asked for quiet (own voice: %s)', async (mine) => {
    if (!mine) own.ready = null;
    voice.sound(model(1));
    voice.words('पहला वाक्य यह है। ');
    voice.hush();
    voice.sound(model(2));
    voice.words('दूसरा वाक्य यह है। ');
    voice.end();
    await settled();
    expect(voice.speaking).toBe(false);
    expect(fake.player.heard.filter((sample) => sample !== -1)).toEqual(mine ? [] : [1]);
    expect(own.said).toHaveLength(mine ? 1 : 0);

    voice.sound(model(3));
    voice.words('अगला जवाब यह है। ');
    voice.end();
    await settled();
    if (mine) expect(texts().at(-1)).toBe('अगला जवाब यह है।');
    else expect(fake.player.heard.at(-1)).toBe(3);
  });

  it('stops the own voice when the user has gone back to one of the model', async () => {
    voice.words('यह एक लंबा जवाब है। ');
    voice.end();
    own.ready = null;
    voice.sound(model(1));
    await settled();
    expect(own.said[0].signal.aborted).toBe(true);
    expect(fake.player.heard).toEqual([-1, 1]);
  });

  it('ends everything when the talk ends', async () => {
    voice.words('यह एक लंबा जवाब है। और यह भी। ');
    voice.close();
    await settled();
    expect(own.said[0].signal.aborted).toBe(true);
    expect(own.said).toHaveLength(1);
    expect(voice.speaking).toBe(false);
  });
});
