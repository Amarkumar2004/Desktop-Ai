import { describe, expect, it } from 'vitest';
import { hasMicrophoneSignal, trimSpeechEdges } from '../encodeSpeechWav';

describe('microphone setup signal check', () => {
  const sampleRate = 16_000;

  it('detects a sustained microphone signal without transcription', () => {
    const samples = Float32Array.from({ length: sampleRate }, (_, index) => 0.02 * Math.sin(index / 4));
    expect(hasMicrophoneSignal(samples, sampleRate)).toBe(true);
  });

  it('rejects silence and isolated clicks', () => {
    const samples = new Float32Array(sampleRate);
    expect(hasMicrophoneSignal(samples, sampleRate)).toBe(false);
    samples[125] = 1;
    expect(hasMicrophoneSignal(samples, sampleRate)).toBe(false);
  });

  it('preserves soft speech and a pause inside a trimmed recording', () => {
    const input = new Float32Array(sampleRate * 5);
    input.fill(0.004, sampleRate, sampleRate * 1.5);
    input.fill(0.008, sampleRate * 3, sampleRate * 3.5);
    const trimmed = trimSpeechEdges(input, sampleRate);
    expect(trimmed.length).toBeCloseTo(sampleRate * 3.2);
    expect(trimmed[sampleRate * 0.4]).toBeCloseTo(0.004);
    expect(trimmed[sampleRate]).toBe(0);
    expect(trimmed[sampleRate * 2.4]).toBeCloseTo(0.008);
  });
});
