/**
 * Speech for the simple voice. Google's voices come first, because they speak Hindi like a native,
 * then ElevenLabs. When neither has an answer, the browser reads the text with a Windows voice.
 */
import { Refusals } from './refusals';

export interface SpeechWish {
  text: string;
  /** One of Google's voices, for example "Sulafat". */
  voice: string;
  geminiKey?: string;
  elevenLabsKey?: string;
  /** In the order in which they are tried. */
  elevenLabsVoices: string[];
}

export type Speech = { audio: ArrayBuffer; type: 'audio/wav' | 'audio/mpeg'; maker: string } | { reason: string };

/** The small model answers sooner. Each one has a free limit of its own. */
const GEMINI_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];
const TIME_LIMIT_MS = 7_000;
const refusals = new Refusals();

/** Google sends bare samples. The browser needs to be told what they are. */
export function wavFile(samples: Buffer, rate: number): ArrayBuffer {
  const file = Buffer.alloc(44 + samples.length);
  file.write('RIFF', 0);
  file.writeUInt32LE(36 + samples.length, 4);
  file.write('WAVEfmt ', 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(rate, 24);
  file.writeUInt32LE(rate * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write('data', 36);
  file.writeUInt32LE(samples.length, 40);
  samples.copy(file, 44);
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
}

interface GeminiSpeech { candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> } }> }

async function gemini(model: string, key: string, { text, voice }: SpeechWish, signal: AbortSignal): Promise<Speech | null> {
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
    }),
    signal, redirect: 'error', cache: 'no-store',
  });
  if (!response.ok) {
    if ([400, 401, 403, 404, 429].includes(response.status)) refusals.remember(model, key);
    console.warn(`[Speech] ${model} answered with HTTP ${response.status}.`);
    return null;
  }
  const { candidates } = await response.json() as GeminiSpeech;
  const pieces = (candidates?.[0]?.content?.parts ?? []).flatMap(({ inlineData }) => inlineData?.data ? [inlineData] : []);
  const samples = Buffer.concat(pieces.map(({ data }) => Buffer.from(data!, 'base64')));
  if (!samples.length) return null;
  return { audio: wavFile(samples, Number(/rate=(\d+)/.exec(pieces[0].mimeType ?? '')?.[1] ?? 24_000)), type: 'audio/wav', maker: model };
}

async function elevenLabs(voice: string, key: string, { text }: SpeechWish, signal: AbortSignal): Promise<Speech | null> {
  const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'xi-api-key': key, Accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2', voice_settings: { stability: 0.5, similarity_boost: 0.75 } }),
    signal, redirect: 'error', cache: 'no-store',
  });
  if (!response.ok) {
    // 402: a voice of the library that needs a paid plan.
    if ([400, 401, 402, 403, 404, 429].includes(response.status)) refusals.remember(voice, key);
    console.warn(`[Speech] ElevenLabs answered with HTTP ${response.status}.`);
    return null;
  }
  const audio = await response.arrayBuffer();
  return audio.byteLength ? { audio, type: 'audio/mpeg', maker: 'ElevenLabs' } : null;
}

export async function makeSpeech(wish: SpeechWish, caller?: AbortSignal): Promise<Speech> {
  const { geminiKey, elevenLabsKey } = wish;
  const signal = AbortSignal.any([AbortSignal.timeout(TIME_LIMIT_MS), ...(caller ? [caller] : [])]);
  const tries = [
    ...(geminiKey ? GEMINI_MODELS.map((model) => ({ rests: refusals.rests(model, geminiKey), run: () => gemini(model, geminiKey, wish, signal) })) : []),
    ...(elevenLabsKey ? wish.elevenLabsVoices.map((voice) => ({ rests: refusals.rests(voice, elevenLabsKey), run: () => elevenLabs(voice, elevenLabsKey, wish, signal) })) : []),
  ];
  if (!tries.length) return { reason: 'There is no Gemini or ElevenLabs key.' };
  for (const { rests, run } of tries) {
    if (rests) continue;
    if (signal.aborted) break;
    try {
      const speech = await run();
      if (speech) return speech;
    } catch (error) {
      if (!signal.aborted) console.warn('[Speech] No connection:', error instanceof Error ? error.message : error);
    }
  }
  return { reason: signal.aborted ? 'The speech services took too long.' : 'The free limit of the speech services is used up for now.' };
}

/** Only for tests. */
export const forgetRefusals = () => refusals.forget();
