/**
 * Finds out whose API key was pasted, only by looking at it. Nothing is sent anywhere here:
 * a key must never be tried out at several companies.
 */
import { AI_PROVIDERS } from '@/data/aiProviders';
import type { AiProviderId } from '@/types/aiProviders';

export interface PastedKey {
  key: string;
  /** Whose key it can be, the most likely one first. Empty when nothing is known about its form. */
  providers: AiProviderId[];
  /** True when there is no reasonable doubt, so SUSI need not ask. */
  sure: boolean;
  /** An API address that was pasted together with the key. */
  address?: string;
  /** Set when the text is a secret that no AI service here can use. */
  problem?: string;
  /** The key belongs to ElevenLabs. It cannot answer, but it can give SUSI a voice. */
  voice?: true;
}

const MAX_LENGTH = 20_000;

/** Secrets that people mix up with AI keys. They must not be sent to an AI company. */
const NOT_AI_KEYS: Array<[RegExp, string]> = [
  [/sk-admin-[\w-]{20,}/, 'This is an OpenAI admin key. It manages the account and cannot answer questions. Create a normal API key there.'],
  [/sk-ant-admin[\w-]{10,}/, 'This is an Anthropic admin key. It manages the account and cannot answer questions. Create a normal API key there.'],
  [/sk-ant-(?:oat|ort)[\w-]{10,}/, "This belongs to a Claude subscription and works only in Anthropic's own apps. Create an API key there instead."],
  [/tgo_v1_[\w-]{10,}/, 'This is a Together AI organization key. It cannot answer questions. Create a project key there.'],
  [/github_pat_\w{20,}|gh[pousr]_\w{30,}/, 'This is a GitHub token, not an AI key. It gives access to your code, so do not share it.'],
  [/[sr]k_(?:live|test)_\w{10,}/, 'This is a payment key from Stripe, not an AI key. Do not share it.'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, 'This is an Amazon AWS key, not an AI key. Do not share it.'],
  [/\bxox[abeoprs]-[\w-]{10,}/, 'This is a Slack token, not an AI key.'],
  [/\bGOCSPX-[\w-]{10,}/, 'This is a Google sign-in secret, not a Gemini key. Create a key in Google AI Studio.'],
  [/\bya29\.[\w-]{20,}/, 'This is a short-lived Google login, not a Gemini key. Create a key in Google AI Studio.'],
  [/\bsb(?:p|_secret|_publishable)_[\w-]{10,}/, 'This is a Supabase key, not an AI key.'],
  [/\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/, 'This is a login token, not an AI key.'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'This is a private key, not an AI key. Do not share it.'],
];

const VOICE_KEY = /\bsk_[0-9a-f]{40,}/;
const VOICE_NAME = /ELEVEN(?:_?LABS)?\w*KEY|\bXI[-_]API[-_]KEY/i;
const VOICE_ONLY = 'This is an ElevenLabs key. It is for voices and cannot answer questions.';

/** Words in a variable name or an address that name the service. */
const NAMES: Array<[RegExp, AiProviderId]> = [
  [/FREE_?LLM_?API/i, 'freellmapi'],
  [/OPEN_?ROUTER/i, 'openrouter'],
  [/VERTEX|aiplatform\.googleapis/i, 'vertex_ai'],
  [/GEMINI|GOOGLE|GENERATIVELANGUAGE/i, 'google_gemini'],
  [/ANTHROPIC|CLAUDE/i, 'anthropic'],
  [/GROQ/i, 'groq'],
  [/DEEP_?SEEK/i, 'deepseek'],
  [/MISTRAL/i, 'mistral'],
  [/\bX_?AI\b|\bXAI_|api\.x\.ai|GROK/i, 'xai'],
  [/NVIDIA|\bNIM_/i, 'nvidia'],
  [/CEREBRAS/i, 'cerebras'],
  [/COHERE|\bCO_API_KEY/i, 'cohere'],
  [/TOGETHER/i, 'together'],
  [/FIREWORKS/i, 'fireworks'],
  [/HUGGING_?FACE|\bHF_/i, 'huggingface'],
  [/OLLAMA/i, 'ollama_cloud'],
  [/OPENAI|CHAT_?GPT/i, 'openai'],
];

/** Forms without a mark of their own. They are only a guess, so SUSI asks. */
const GUESSES: Array<[RegExp, AiProviderId]> = [
  [/^[0-9a-f]{32}\.[\w-]{16,}$/, 'ollama_cloud'],
  [/^[A-Za-z0-9]{32}$/, 'mistral'],
  [/^[A-Za-z0-9]{40}$/, 'cohere'],
  [/^[0-9a-f]{64}$/, 'together'],
];

/** Addresses of services that are known here. Any other address belongs to "another service". */
const knownHosts = new Map(AI_PROVIDERS.filter(({ baseUrl, ownAddress }) => baseUrl && !ownAddress).map(({ id, baseUrl }) => [new URL(baseUrl).hostname, id]));

function readAddress(text: string): { address?: string; host?: AiProviderId } {
  const found = /https?:\/\/[^\s"'`<>\\]+/i.exec(text)?.[0].replace(/[),;.\]}]+$/, '');
  if (!found) return {};
  try {
    const url = new URL(found);
    const host = knownHosts.get(url.hostname);
    if (host) return { host };
    // What was copied may be a single endpoint. SUSI needs the part before it.
    const path = url.pathname.replace(/\/(?:chat\/completions|completions|responses|messages|models)\/?$/i, '').replace(/\/+$/, '');
    return { address: `${url.origin}${path}` };
  } catch {
    return {};
  }
}

/** Takes the value out of `NAME=value`, a header, JSON or a line of code. */
function bareValue(text: string): string {
  const withoutAddress = text.replace(/https?:\/\/[^\s"'`<>\\]+/gi, ' ');
  const named = /(?:key|token|secret|bearer|authorization)["'`]?\s*[:=\s]\s*["'`]?(?:bearer\s+)?["'`]?([A-Za-z0-9][\w.\-/+]{7,})/i.exec(withoutAddress)?.[1];
  const assigned = /[=:]\s*["'`]?([A-Za-z0-9][\w.\-/+]{7,})/.exec(withoutAddress)?.[1];
  if (named || assigned) return named ?? assigned ?? '';
  const words = withoutAddress.split(/[\s"'`,;]+/).filter(Boolean);
  // A key that was broken over two lines or copied with spaces is put together again.
  return words.length > 1 && words.every((word) => /^[\w.\-]+$/.test(word)) && words.every((word) => /\d|[A-Z].*[a-z]|-/.test(word) || word.length > 14)
    ? words.join('')
    : words.sort((a, b) => b.length - a.length)[0] ?? '';
}

export function readPastedKey(pasted: string): PastedKey | null {
  // Zero-width characters come along when a key is copied from a web page or a chat.
  const text = pasted.slice(0, MAX_LENGTH).replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').trim();
  if (!text) return null;

  for (const [form, problem] of NOT_AI_KEYS) {
    const found = form.exec(text);
    if (found) return { key: found[0], providers: [], sure: false, problem };
  }

  const voiceKey = VOICE_KEY.exec(text)?.[0] ?? (VOICE_NAME.test(text) ? bareValue(text) : '');
  if (voiceKey.length >= 20) return { key: voiceKey, providers: [], sure: false, problem: VOICE_ONLY, voice: true };

  const { address, host } = readAddress(text);
  for (const { id, keyForm } of AI_PROVIDERS) {
    const found = keyForm?.exec(text);
    if (!found) continue;
    // The same Google key form is used by AI Studio and by Google Cloud.
    const providers: AiProviderId[] = id === 'google_gemini'
      ? host === 'vertex_ai' ? ['vertex_ai', 'google_gemini'] : ['google_gemini', 'vertex_ai']
      : [id];
    return { key: found[0], providers, sure: true, ...(id === 'freellmapi' && address ? { address } : {}) };
  }

  const key = bareValue(text);
  if (key.length < 8) return null;
  if (host) return { key, providers: [host], sure: true };
  if (address) return { key, providers: ['custom_openai'], sure: true, address };

  // The name before the key counts, a name inside the key does not.
  const before = text.slice(0, Math.max(0, text.indexOf(key)));
  const named = NAMES.find(([name]) => name.test(before))?.[1];
  if (named) return { key, providers: [named], sure: true };
  return { key, providers: GUESSES.filter(([form]) => form.test(key)).map(([, id]) => id), sure: false };
}
