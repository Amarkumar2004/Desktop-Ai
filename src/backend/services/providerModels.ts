/** Reads which models a key can use, from the service the key belongs to. */
import { aiProvider } from '@/data/aiProviders';
import type { ProviderModel } from '@/types/aiProviders';
import { explainFailure } from './providerFailure';
import { checkedAddress, failedCheck, keyHeaders, noAnswer, verifyProvider, type FailedCheck, type ProviderKey } from './providerVerification';

export interface ModelList {
  ok: true;
  models: ProviderModel[];
  /** The best model to start with. */
  recommended: string;
  /** Where the program on this computer answered, when SUSI had to look for it. */
  address?: string;
}

/** Models for pictures, sound, search or safety checks, which cannot hold a conversation. */
const NOT_FOR_CHAT = new RegExp([
  'embed', 'whisper', 'transcri', 'tts', 'speech', 'audio', 'voice', 'image', 'video', 'vision-exp', 'moderation', 'guard', 'safety', 'rerank',
  'realtime', '(?:^|[/-])live(?:-|$)', 'translat', 'dall-?e', 'sora', 'ocr', 'parse', 'reward', 'batch', 'imagen', 'imagine', 'veo-', 'lyria', 'banana',
  'robotics', 'computer-use', 'deep-research', 'antigravity', 'gemini-omni', '(?:^|-)aqa$', 'orpheus', 'gliner', '-pii', 'detector', 'nvclip',
  'decision', 'decider', 'calibration', 'starcoder', 'babbage', 'davinci', '-instruct-0914', 'turbo-instruct', 'cyber', 'customtools', 'flux', 'stable-diffusion',
].join('|'), 'i');

/** Only reachable through OpenAI's other interface, which SUSI does not speak. */
const OPENAI_OTHER_INTERFACE = /-pro(?:-\d|$)|-codex|search-(?:preview|api)|rosalind/i;

/** Google lists these with every key, but they need a paid account. */
const GOOGLE_PAID = /-pro\b|carbon|neon|argon/i;

/** Names that Google only redirects to a newer model. */
const GOOGLE_REDIRECTS = /^gemini-(?:2\.|3-|3\.1-|3\.5-flash$|3\.7-|4-argon|4-helium)|preview/i;

/** Known good open models, for services without their own defaults. */
const GOOD_OPEN_MODELS = [/glm-5[.p]\d(?!.*flash)/i, /kimi-k3/i, /deepseek-v4/i, /gpt-oss-120b/i, /qwen[\d.p-]*3[.p]8/i, /llama-[45]/i];

/* eslint-disable @typescript-eslint/no-explicit-any -- every service has its own list format; each field is checked */
function readEntry(provider: ProviderKey['provider'], entry: any): (ProviderModel & { created: number }) | null {
  const raw = typeof entry === 'string' ? entry : entry?.id ?? entry?.name;
  if (typeof raw !== 'string') return null;
  const id = raw.replace(/^models\//, '').trim();
  if (!id || id.length > 150 || NOT_FOR_CHAT.test(id)) return null;

  const outputs = entry?.architecture?.output_modalities;
  if (Array.isArray(outputs) && !(outputs.length && outputs.every((kind) => kind === 'text'))) return null;
  if (entry?.active === false || entry?.supports_chat === false || entry?.capabilities?.completion_chat === false) return null;
  if (entry?.lifecycle && entry.lifecycle !== 'active') return null;
  if (entry?.execution_status === 'needsKey') return null;
  if (typeof entry?.deprecation === 'string' && Date.parse(entry.deprecation) < Date.now()) return null;

  if (provider === 'google_gemini') {
    if (!entry?.supportedGenerationMethods?.includes('generateContent') || GOOGLE_REDIRECTS.test(id)) return null;
  }
  if (provider === 'openai' && OPENAI_OTHER_INTERFACE.test(id)) return null;
  if (provider === 'together' && entry?.type && !['chat', 'language', 'code'].includes(entry.type)) return null;
  if (provider === 'huggingface' && Array.isArray(entry?.providers) && !entry.providers.some((host: any) => host?.status === 'live')) return null;

  const price = entry?.pricing;
  const free = provider === 'google_gemini' ? !GOOGLE_PAID.test(id)
    : provider === 'openrouter' ? Number(price?.prompt) === 0 && Number(price?.completion) === 0
      : Boolean(aiProvider(provider)?.allFree) || /[:/]free$/.test(id);
  // FreeLLMAPI's own choice among its services, with a profile behind the colon.
  const profile = provider === 'freellmapi' ? /^auto(?::(\w+))?$/.exec(id) : null;
  const name = profile ? `FreeLLMAPI picks the model${profile[1] ? ` (${profile[1]})` : ''}`
    : entry?.display_name ?? entry?.displayName ?? (entry?.id ? entry?.name : undefined);
  const created = typeof entry?.created === 'number' ? entry.created : Date.parse(entry?.created_at ?? '') / 1_000 || 0;
  return { id, created, ...(typeof name === 'string' && name.trim() && name !== id ? { name: name.trim().slice(0, 120) } : {}), ...(free ? { free } : {}) };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** `model-2026-01-31` is the same as `model`, and `mistral-large-2512` the same as `mistral-large-latest`. */
function withoutDatedCopies<T extends { id: string }>(models: T[]): T[] {
  const ids = new Set(models.map(({ id }) => id));
  return models.filter(({ id }) => {
    const base = id.replace(/-(?:\d{4}-\d{2}-\d{2}|\d{8}|\d{4})$/, '');
    return base === id || !(ids.has(base) || ids.has(`${base}-latest`));
  });
}

export function readModelList(provider: ProviderKey['provider'], payload: unknown): ProviderModel[] {
  const from = payload as { data?: unknown; models?: unknown } | unknown[] | null;
  let list: unknown[] = Array.isArray(from) ? from : Array.isArray(from?.data) ? from.data : Array.isArray(from?.models) ? from.models : [];
  const seen = new Set<string>();
  if (provider === 'freellmapi') {
    // It always lists its own choices, also while it has no free key that could answer.
    if (list.every((entry) => (entry as { owned_by?: unknown } | null)?.owned_by === 'freellmapi')) return [];
    // And it understands these two without listing them.
    if (list.some((entry) => (entry as { id?: unknown } | null)?.id === 'auto')) list = [...list, 'auto:fast', 'auto:smart'];
  }
  const models = list.flatMap((entry) => {
    const model = readEntry(provider, entry);
    if (!model || seen.has(model.id)) return [];
    seen.add(model.id);
    return [model];
  });
  const good = preferred(provider, models.map(({ id }) => id));
  const place = (id: string) => good.includes(id) ? good.indexOf(id) : good.length;
  // The good ones first, then what is free, then the newest.
  return withoutDatedCopies(models)
    .sort((a, b) => place(a.id) - place(b.id) || Number(b.free ?? false) - Number(a.free ?? false) || b.created - a.created)
    .map(({ id, name, free }) => ({ id, ...(name ? { name } : {}), ...(free ? { free } : {}) }));
}

/** The models to start with, best first, as far as this key can use them. */
export function preferred(provider: ProviderKey['provider'], ids: string[]): string[] {
  const config = aiProvider(provider);
  // Where everything is free or a free model is wanted, the fast one leaves the most room under the limit.
  const wanted = config?.free ? [...config.quick, ...config.careful] : [...(config?.careful ?? []), ...(config?.quick ?? [])];
  const known = wanted.filter((id) => ids.includes(id));
  if (known.length) return [...new Set(known)];
  return GOOD_OPEN_MODELS.flatMap((form) => ids.find((id) => form.test(id)) ?? []);
}

const LIST_ADDRESS: Partial<Record<ProviderKey['provider'], string>> = {
  google_gemini: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',
  anthropic: 'https://api.anthropic.com/v1/models?limit=1000',
  cohere: 'https://api.cohere.com/v1/models?endpoint=chat&page_size=1000',
};

async function read(url: string, input: ProviderKey, signal: AbortSignal): Promise<unknown | FailedCheck> {
  const response = await fetch(url, { headers: keyHeaders(input.provider, input.apiKey), redirect: 'error', cache: 'no-store', signal });
  const payload = await response.json().catch(() => null);
  if (response.ok) return payload ?? failedCheck('unreachable', 'This address has no model list. Check the address.');
  const { reason, message } = explainFailure(aiProvider(input.provider)?.name ?? 'The service', response.status, payload);
  // A missing list says nothing about the models.
  return failedCheck(reason === 'model' ? 'unreachable' : reason, reason === 'model' ? 'This address has no model list. Check the address.' : message);
}

const isFailure = (value: unknown): value is FailedCheck => (value as { ok?: unknown } | null)?.ok === false && 'reason' in (value as object);

/** Reads the models at the given address. Without one, SUSI looks for the program at its usual places. */
export async function listProviderModels(input: ProviderKey, signal: AbortSignal): Promise<ModelList | FailedCheck> {
  const { baseUrl, otherAddresses } = aiProvider(input.provider) ?? {};
  if (input.baseUrl || !baseUrl || !otherAddresses) return listModelsAt(input, signal);
  let missing: FailedCheck | undefined;
  for (const address of [baseUrl, ...otherAddresses]) {
    const result = await listModelsAt({ ...input, baseUrl: address }, signal);
    if (result.ok) return { ...result, address };
    // Something else than silence is the answer of the program itself.
    if (result.reason !== 'unreachable') return result;
    missing ??= result;
  }
  return missing!;
}

async function listModelsAt(input: ProviderKey, signal: AbortSignal): Promise<ModelList | FailedCheck> {
  const { provider } = input;
  const config = aiProvider(provider);
  const address = checkedAddress(input);
  if (typeof address !== 'string') return address;

  if (provider === 'vertex_ai') {
    // Google Cloud has no list for this kind of key.
    const ids = [...new Set([...(config?.quick ?? []), ...(config?.careful ?? [])])];
    return { ok: true, models: ids.map((id) => ({ id })), recommended: ids[0] };
  }

  try {
    // OpenRouter shows its list to everyone, so the key is checked at its own place.
    const [payload, key] = await Promise.all([
      read(LIST_ADDRESS[provider] ?? `${address}/models${provider === 'freellmapi' ? '?available=true' : ''}`, input, signal),
      provider === 'openrouter' ? read(`${address}/key`, input, signal) : null,
    ]);
    if (isFailure(key)) return key;
    if (isFailure(payload)) return payload;
    const models = readModelList(provider, payload);
    if (!models.length) {
      return provider === 'freellmapi'
        ? failedCheck('model', 'FreeLLMAPI is running, but it has no free keys yet. Open it, add a key on its Keys page and try again.')
        : failedCheck('model', `${config?.name ?? 'The service'} returned no model that can chat with this key.`);
    }
    return { ok: true, models, recommended: preferred(provider, models.map(({ id }) => id))[0] ?? models[0].id };
  } catch (error) {
    return noAnswer(provider, address, error);
  }
}

export interface CheckedModels extends ModelList {
  /** The model that gave a real answer, if one did. */
  tested?: string;
  /** Why the key is fine but could not be tried out right now. */
  note?: string;
}

/** Reads the models and lets one of them answer, so that a key without credit is noticed before it is saved. */
export async function checkKeyAndModels(input: ProviderKey, signals: { list: AbortSignal; test: () => AbortSignal }): Promise<CheckedModels | FailedCheck> {
  const list = await listProviderModels(input, signals.list);
  if (!list.ok) return list;
  const ids = list.models.map(({ id }) => id);
  const candidates = [...new Set([list.recommended, ...preferred(input.provider, ids), ...ids])].slice(0, 3);
  let last: FailedCheck | undefined;
  for (const model of candidates) {
    const result = await verifyProvider({ ...input, baseUrl: list.address ?? input.baseUrl, model }, signals.test());
    if (result.ok) return { ...list, recommended: model, tested: model };
    last = result;
    // Another model helps only when this one was the problem.
    if (result.reason !== 'model' && result.reason !== 'busy') return result;
  }
  return last?.reason === 'busy' ? { ...list, note: last.error } : last ?? list;
}
