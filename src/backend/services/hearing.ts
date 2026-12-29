/**
 * Writes down what was said in a recording. Google comes first: it is free, quick, and writes mixed
 * Hindi and English the way people do. Groq and FreeLLMAPI are free as well. OpenAI costs money, so it comes last.
 */
import { providerAddress } from './providerAddress';
import { Refusals } from './refusals';

export type HearingKeys = Partial<Record<'google_gemini' | 'groq' | 'freellmapi' | 'openai', string>> & {
  /** Where the user's FreeLLMAPI runs. */
  freellmapiAddress?: string;
};

export interface Recording {
  audio: Blob;
  /** Tells the services the format, for example "speech.wav". */
  name: string;
  /** For example "hi-IN". */
  language: string;
}

/** Names that no service can know. */
const NAMES = ['SUSI', 'SPY', 'EURO', 'LEX', 'Agent Town'];
const TIME_LIMIT_MS = 12_000;
const refusals = new Refusals();

interface Service {
  id: Exclude<keyof HearingKeys, 'freellmapiAddress'>;
  name: string;
  /** Null when the service may not be reached from here. */
  request(key: string, recording: Recording, keys: HearingKeys): Promise<[url: string, init: RequestInit] | null>;
  words(answer: unknown): string;
}

function form({ audio, name }: Recording, fields: Array<[name: string, value: string]>): FormData {
  const body = new FormData();
  body.append('file', audio, name);
  for (const [field, value] of fields) body.append(field, value);
  return body;
}

const textOf = (answer: unknown) => String((answer as { text?: unknown } | null)?.text ?? '');

interface GeminiAnswer { candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> }

const SERVICES: Service[] = [
  {
    id: 'google_gemini',
    name: 'Google Gemini',
    request: async (key, { audio, language }) => ['https://generativelanguage.googleapis.com/v1beta/models/gemini-transcribe-1:generateContent', {
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ inlineData: { mimeType: audio.type || 'audio/wav', data: Buffer.from(await audio.arrayBuffer()).toString('base64') } }] }],
        generationConfig: {
          audioTranscriptionConfig: {
            // People in India mix both languages in one sentence, whichever one they chose.
            languageCodes: language === 'hi-IN' ? ['hi-IN', 'en-IN'] : language === 'en-IN' ? ['en-IN', 'hi-IN'] : [language],
            customVocabulary: NAMES,
          },
        },
      }),
    }],
    words: (answer) => ((answer as GeminiAnswer | null)?.candidates?.[0]?.content?.parts ?? []).map(({ text, thought }) => thought ? '' : text ?? '').join(''),
  },
  {
    id: 'groq',
    name: 'Groq',
    request: async (key, recording) => ['https://api.groq.com/openai/v1/audio/transcriptions', {
      headers: { Authorization: `Bearer ${key}` },
      body: form(recording, [['model', 'whisper-large-v3-turbo'], ['language', recording.language.slice(0, 2)]]),
    }],
    words: textOf,
  },
  {
    // The app hands the recording to one of the free services whose keys it holds.
    id: 'freellmapi',
    name: 'FreeLLMAPI',
    request: async (key, recording, { freellmapiAddress }) => {
      const address = providerAddress('freellmapi', freellmapiAddress);
      return address ? [`${address}/audio/transcriptions`, {
        headers: { Authorization: `Bearer ${key}` },
        body: form(recording, [['model', 'auto'], ['language', recording.language.slice(0, 2)]]),
      }] : null;
    },
    words: textOf,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    request: async (key, recording) => ['https://api.openai.com/v1/audio/transcriptions', {
      headers: { Authorization: `Bearer ${key}` },
      body: form(recording, [
        ['model', 'gpt-transcribe'],
        ...[...new Set([recording.language.slice(0, 2), 'en'])].map((language): [string, string] => ['languages[]', language]),
        ...NAMES.map((name): [string, string] => ['keywords[]', name]),
      ]),
    }],
    words: textOf,
  },
];

/**
 * The words of a recording, or null when no service could answer.
 * An empty text means that nobody spoke.
 */
export async function hearSpeech(recording: Recording, keys: HearingKeys, caller?: AbortSignal): Promise<{ text: string; source: string } | null> {
  const signal = AbortSignal.any([AbortSignal.timeout(TIME_LIMIT_MS), ...(caller ? [caller] : [])]);
  for (const { id, name, request, words } of SERVICES) {
    const key = keys[id];
    if (!key || refusals.rests(id, key)) continue;
    if (signal.aborted) break;
    try {
      const asked = await request(key, recording, keys);
      if (!asked) continue;
      const response = await fetch(asked[0], { ...asked[1], method: 'POST', signal, redirect: 'error', cache: 'no-store' });
      if (response.ok) return { text: words(await response.json()).trim(), source: id };
      const { status } = response;
      console.warn(`[Hearing] ${name} answered with HTTP ${status}.`);
      // Google answers a wrong key with 400, the same as a recording that it cannot read.
      if ([401, 403, 404].includes(status) || (status === 400 && /api.?key/i.test(await response.text()))) refusals.remember(id, key);
      // 503: FreeLLMAPI holds no key for a service that can hear.
      else if (status === 429 || status === 503) refusals.remember(id, key, (Number(response.headers.get('retry-after')) || 60) * 1_000);
    } catch (error) {
      if (!signal.aborted) console.warn(`[Hearing] No connection to ${name}:`, error instanceof Error ? error.message : error);
    }
  }
  return null;
}

/** Only for tests. */
export const forgetRefusals = () => refusals.forget();
