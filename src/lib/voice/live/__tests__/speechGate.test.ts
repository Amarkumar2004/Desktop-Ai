import { describe, expect, it } from 'vitest';
import { fromBase64, loudness, toBase64 } from '../pcm';
import { FRAME_MS, SpeechGate } from '../speechGate';

/** One piece of microphone sound with about this loudness. */
function frame(level: number, size = 640): Int16Array {
  return Int16Array.from({ length: size }, (_, at) => Math.round((at % 2 ? 1 : -1) * level * 0x8000));
}

function feed(gate: SpeechGate, level: number, ms: number, speaking = false) {
  const results = Array.from({ length: Math.round(ms / FRAME_MS) }, () => gate.push(frame(level), speaking));
  return { sent: results.flatMap((result) => result.send), closed: results.some((result) => result.closed) };
}

describe('pcm', () => {
  it('keeps every sample on the way through base64', () => {
    const samples = Int16Array.from([0, 1, -1, 32767, -32768, 1234]);
    expect([...fromBase64(toBase64(samples))]).toEqual([...samples]);
    const long = Int16Array.from({ length: 50_000 }, (_, at) => (at * 37) % 30_000);
    expect([...fromBase64(toBase64(long))]).toEqual([...long]);
  });

  it('measures how loud a sound is', () => {
    expect(loudness(new Int16Array(100))).toBe(0);
    expect(loudness(new Int16Array(0))).toBe(0);
    expect(loudness(frame(0.25))).toBeCloseTo(0.25, 2);
  });
});

describe('SpeechGate', () => {
  it('sends nothing from a quiet room', () => {
    const gate = new SpeechGate();
    expect(feed(gate, 0.0005, 10_000).sent).toHaveLength(0);
    expect(gate.quietMs).toBe(10_000);
  });

  it('sends speech with the half second before it, and the pause after it', () => {
    const gate = new SpeechGate();
    feed(gate, 0.0005, 3_000);
    const speech = feed(gate, 0.05, 1_000);
    // 12 pieces from before the second loud one, then everything.
    expect(speech.sent).toHaveLength(12 + 25 - 2);
    expect(gate.quietMs).toBe(0);
    const pause = feed(gate, 0.0005, 2_000);
    expect(pause.sent).toHaveLength(50);
    expect(pause.closed).toBe(false);
  });

  it('stops sending after a long silence and says so once', () => {
    const gate = new SpeechGate();
    feed(gate, 0.05, 1_000);
    const silence = feed(gate, 0.0005, 30_000);
    expect(silence.closed).toBe(true);
    expect(silence.sent).toHaveLength(20_000 / FRAME_MS);
    expect(feed(gate, 0.0005, 5_000)).toEqual({ sent: [], closed: false });
  });

  it('takes a single click for no speech', () => {
    const gate = new SpeechGate();
    feed(gate, 0.0005, 1_000);
    expect(gate.push(frame(0.4), false).send).toHaveLength(0);
    expect(feed(gate, 0.0005, 1_000).sent).toHaveLength(0);
  });

  it('gets used to a fan but still hears a voice above it', () => {
    const gate = new SpeechGate();
    feed(gate, 0.004, 60_000);
    expect(feed(gate, 0.004, 10_000).sent).toHaveLength(0);
    expect(feed(gate, 0.05, 400).sent.length).toBeGreaterThan(0);
  });

  it('replaces what is left of the own voice by silence, but lets an interruption through', () => {
    const gate = new SpeechGate();
    feed(gate, 0.05, 400);
    const echo = feed(gate, 0.008, 1_000, true).sent;
    expect(echo).toHaveLength(25);
    expect(echo.every((piece) => loudness(piece) === 0)).toBe(true);
    const interruption = feed(gate, 0.06, 400, true).sent;
    expect(interruption.some((piece) => loudness(piece) > 0.05)).toBe(true);
  });
});
