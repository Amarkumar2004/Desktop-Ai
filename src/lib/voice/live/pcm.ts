/** Sound as the speech model wants it: 16-bit samples in base64. */

const CHUNK = 0x8000;

/** 40 ms of nothing. */
export const SILENCE = new Int16Array(640);

export function toBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let binary = '';
  for (let at = 0; at < bytes.length; at += CHUNK) binary += String.fromCharCode(...bytes.subarray(at, at + CHUNK));
  return btoa(binary);
}

export function fromBase64(data: string): Int16Array<ArrayBuffer> {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length & ~1);
  for (let at = 0; at < bytes.length; at++) bytes[at] = binary.charCodeAt(at);
  return new Int16Array(bytes.buffer);
}

/** How loud a piece of sound is, from 0 to 1. */
export function loudness(samples: Int16Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length) / 0x8000;
}

/** A twentieth of a second at 24,000 Hz. Smaller pieces only make work. */
const LEAST_BYTES = 2_400;

/** Reads sound while it is still being sent. A sample may be split between two pieces of the way. */
export async function* readSamples(body: ReadableStream<Uint8Array>): AsyncGenerator<Int16Array> {
  const reader = body.getReader();
  let rest = new Uint8Array(0);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (value) {
        const joined = new Uint8Array(rest.length + value.length);
        joined.set(rest);
        joined.set(value, rest.length);
        rest = joined;
      }
      if (rest.length > 1 && (done || rest.length >= LEAST_BYTES)) {
        const whole = rest.length & ~1;
        yield new Int16Array(rest.slice(0, whole).buffer);
        rest = rest.slice(whole);
      }
      if (done) return;
    }
  } finally {
    void reader.cancel().catch(() => { /* It has already ended. */ });
  }
}
