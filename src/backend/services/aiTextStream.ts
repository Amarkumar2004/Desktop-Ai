/**
 * Reads one text reply from an AI provider while it is being written.
 * Streaming makes real progress visible and shows early when a model is stuck.
 */
import { aiProvider } from '@/data/aiProviders';
import { isLoopback } from './providerAddress';
import { explainFailure, failureDetail, withoutKey, type FailureReason } from './providerFailure';

export interface AiTextProvider {
  id: string;
  name: string;
  apiKey: string;
  baseUrl: string;
}

export interface AiTextRequest {
  model: string;
  system?: string;
  prompt: string;
  /** What was said before, oldest first. */
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  /** A picture that belongs to the prompt, as base64. */
  image?: { type: string; data: string };
  /** Ask for JSON where the provider has a switch for it. */
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  /** How long the model may think before the first word. */
  firstTextMs?: number;
  /** Somebody waits for the spoken answer, so slow services get no extra time. */
  hurry?: boolean;
  totalMs?: number;
  onText?: (textSoFar: string) => void;
}

export interface AiTextReply {
  text: string;
  /** True when the reply stopped at the output limit. */
  truncated: boolean;
}

export class AiProviderError extends Error {
  constructor(
    message: string,
    /** busy: worth trying again later. refused: this model or key will not work now. */
    readonly kind: 'busy' | 'refused',
    readonly retryAfterMs?: number,
    readonly reason: FailureReason = 'busy',
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

const IDLE_MS = 45_000;
const JSON_SWITCH = new Set(['openai', 'groq', 'deepseek', 'mistral', 'xai', 'cerebras', 'together', 'fireworks', 'ollama', 'ollama_cloud']);
/** A local model may first have to be loaded into memory, and FreeLLMAPI may try several services. */
const SLOW_START: Record<string, number> = { ollama: 180_000, custom_openai: 180_000, freellmapi: 90_000 };
/** Models that refused a setting such as the temperature. They are asked without settings from then on. */
const withoutSettings = new Set<string>();

interface Chunk { text?: string; truncated?: boolean; error?: string }

type Turn = NonNullable<AiTextRequest['history']>[number];

/** Some services insist that the user begins and that the two take turns. */
function takingTurns(said: Turn[]): Turn[] {
  const turns: Turn[] = [];
  for (const { role, content } of said) {
    const last = turns.at(-1);
    if (last?.role === role) last.content += `\n\n${content}`;
    else if (last || role === 'user') turns.push({ role, content });
  }
  return turns;
}

/** A program that is running for free may take its time, as long as it goes on writing. */
const LOCAL_TOTAL_MS = 900_000;
const CONTEXT_SIZES = [8_192, 16_384, 32_768];

/**
 * How much text Ollama has to keep in mind. By default that is so little that it silently forgets the
 * beginning of a long request. A larger size costs memory, so it grows only when it is needed.
 */
export function contextFor(request: Pick<AiTextRequest, 'system' | 'prompt' | 'history' | 'maxTokens'>): number {
  const text = [request.system ?? '', request.prompt, ...(request.history ?? []).map(({ content }) => content)].join('');
  // Hindi and other scripts take about one token for each letter, English one for three or four.
  const foreign = (text.match(/[^\x00-\x7f]/g) ?? []).length;
  const needed = foreign * 1.2 + (text.length - foreign) / 3.3 + (request.maxTokens ?? 4_096);
  return CONTEXT_SIZES.find((size) => size >= needed) ?? CONTEXT_SIZES.at(-1)!;
}

function buildRequest(provider: AiTextProvider, request: AiTextRequest, plain: boolean): { url: string; headers: Record<string, string>; body: unknown } {
  const temperature = plain ? undefined : request.temperature;
  const dialect = aiProvider(provider.id)?.dialect;
  const turns = takingTurns([...(request.history ?? []), { role: 'user', content: request.prompt }]);
  const { image } = request;
  /** The turns, the last one in the form that the service wants for a text with a picture. */
  const withPicture = (form: (text: string, picture: NonNullable<AiTextRequest['image']>) => unknown[]) =>
    turns.map((turn, index) => image && index === turns.length - 1 ? { ...turn, content: form(turn.content, image) } : turn);
  if (dialect === 'gemini') {
    const models = provider.id === 'vertex_ai' ? provider.baseUrl : `${provider.baseUrl}/models`;
    return {
      url: `${models}/${encodeURIComponent(request.model.replace(/^models\//, ''))}:streamGenerateContent?alt=sse`,
      headers: { 'x-goog-api-key': provider.apiKey },
      body: {
        contents: turns.map(({ role, content }, index) => ({
          role: role === 'assistant' ? 'model' : 'user',
          parts: [...(image && index === turns.length - 1 ? [{ inlineData: { mimeType: image.type, data: image.data } }] : []), { text: content }],
        })),
        ...(request.system ? { systemInstruction: { parts: [{ text: request.system }] } } : {}),
        generationConfig: {
          ...(temperature === undefined ? {} : { temperature }),
          ...(request.maxTokens ? { maxOutputTokens: request.maxTokens } : {}),
          ...(request.json && !plain ? { responseMimeType: 'application/json' } : {}),
        },
      },
    };
  }
  if (dialect === 'anthropic') {
    // The Claude 3 family accepts at most 8192 output tokens.
    const limit = /claude-3-(?:5|opus|sonnet|haiku)/.test(request.model) ? 8_192 : 32_000;
    return {
      url: `${provider.baseUrl}/messages`,
      headers: { 'x-api-key': provider.apiKey, 'anthropic-version': '2023-06-01' },
      body: {
        model: request.model,
        max_tokens: Math.min(request.maxTokens ?? limit, limit),
        stream: true,
        ...(temperature === undefined ? {} : { temperature }),
        ...(request.system ? { system: request.system } : {}),
        messages: withPicture((text, { type, data }) => [
          { type: 'image', source: { type: 'base64', media_type: type, data } },
          { type: 'text', text },
        ]),
      },
    };
  }
  if (provider.id === 'ollama') {
    // Its own address, because the one that is like OpenAI's cannot set the size and lets some models think for minutes.
    return {
      url: `${provider.baseUrl.replace(/\/v1\/?$/, '')}/api/chat`,
      headers: {},
      body: {
        model: request.model,
        stream: true,
        think: false,
        ...(request.json && !plain ? { format: 'json' } : {}),
        options: {
          num_ctx: contextFor(request),
          ...(temperature === undefined ? {} : { temperature }),
          ...(request.maxTokens ? { num_predict: request.maxTokens } : {}),
        },
        messages: [
          ...(request.system ? [{ role: 'system', content: request.system }] : []),
          ...turns.map((turn, index) => image && index === turns.length - 1 ? { ...turn, images: [image.data] } : turn),
        ],
      },
    };
  }
  return {
    url: `${provider.baseUrl}/chat/completions`,
    headers: provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {},
    body: {
      model: request.model,
      stream: true,
      ...(temperature === undefined ? {} : { temperature }),
      ...(request.maxTokens ? { [provider.id === 'openai' ? 'max_completion_tokens' : 'max_tokens']: request.maxTokens } : {}),
      ...(request.json && !plain && JSON_SWITCH.has(provider.id) ? { response_format: { type: 'json_object' } } : {}),
      messages: [
        ...(request.system ? [{ role: 'system', content: request.system }] : []),
        ...withPicture((text, { type, data }) => [
          { type: 'text', text },
          { type: 'image_url', image_url: { url: `data:${type};base64,${data}` } },
        ]),
      ],
    },
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any -- provider payloads are checked field by field */
function readChunk(providerId: string, payload: any): Chunk {
  if (payload?.error) return { error: String(payload.error.message || payload.error.type || (typeof payload.error === 'string' && payload.error) || 'The provider reported an error.') };
  const dialect = aiProvider(providerId)?.dialect;
  if (dialect === 'gemini') {
    const candidate = payload?.candidates?.[0];
    const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
    const text = parts.map((part: any) => (!part?.thought && typeof part?.text === 'string' ? part.text : '')).join('');
    const reason = candidate?.finishReason ?? payload?.promptFeedback?.blockReason;
    if (!text && reason && !['STOP', 'MAX_TOKENS'].includes(reason)) return { error: `The model stopped without an answer (${reason}).` };
    return { text, truncated: reason === 'MAX_TOKENS' };
  }
  if (dialect === 'anthropic') {
    if (payload?.type === 'content_block_delta') return { text: typeof payload.delta?.text === 'string' ? payload.delta.text : '' };
    if (payload?.type === 'message_delta') return { truncated: payload.delta?.stop_reason === 'max_tokens' };
    if (Array.isArray(payload?.content)) return { text: payload.content.map((part: any) => part?.text ?? '').join(''), truncated: payload.stop_reason === 'max_tokens' };
    return {};
  }
  if (payload?.message && !payload.choices) return { text: typeof payload.message.content === 'string' ? payload.message.content : '', truncated: payload.done_reason === 'length' };
  const choice = payload?.choices?.[0];
  const text = choice?.delta?.content ?? choice?.message?.content;
  return { text: typeof text === 'string' ? text : '', truncated: choice?.finish_reason === 'length' };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Some open models write their thoughts into the answer first. */
const withoutThoughts = (text: string): string => text.replace(/^\s*<think(?:ing)?>[\s\S]*?(?:<\/think(?:ing)?>\s*|$)/i, '');
const mayBecomeThoughts = (text: string): boolean => '<thinking>'.startsWith(text.trimStart().toLowerCase());

const safeMessage = (provider: AiTextProvider, message: string): string => withoutKey(message, provider.apiKey).slice(0, 220);

async function describeFailure(provider: AiTextProvider, response: Response): Promise<AiProviderError & { raw: string }> {
  const raw = await response.text().catch(() => '');
  let body: unknown = raw;
  let wait = Number(response.headers.get('retry-after')) * 1_000 || undefined;
  try {
    body = JSON.parse(raw);
    const details = JSON.stringify((Array.isArray(body) ? body[0] : body as { error?: { details?: unknown } })?.error?.details ?? '');
    const delay = details.match(/"retryDelay":"([\d.]+)s"/)?.[1];
    if (delay) wait = Number(delay) * 1_000;
    // A daily limit does not come back within minutes.
    if (/PerDay/i.test(details)) wait = 3_600_000;
  } catch {
    // The reply was plain text.
  }
  const { reason, message } = explainFailure(provider.name, response.status, body);
  const detail = safeMessage(provider, failureDetail(body));
  const busy = reason === 'busy' || [408, 409, 425].includes(response.status);
  const error = new AiProviderError(`${message}${detail ? ` (${detail})` : ''}`, busy ? 'busy' : 'refused', wait, reason);
  return Object.assign(error, { raw });
}

export async function streamAiText(provider: AiTextProvider, request: AiTextRequest): Promise<AiTextReply> {
  const controller = new AbortController();
  let expired = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expire = (ms: number, message: string) => {
    clearTimeout(timer);
    timer = setTimeout(() => { expired = message; controller.abort(); }, ms);
  };
  const cancel = () => controller.abort();
  if (request.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  request.signal?.addEventListener('abort', cancel, { once: true });
  const totalMs = Math.max(request.totalMs ?? 240_000, provider.id === 'ollama' && !request.hurry ? LOCAL_TOTAL_MS : 0);
  const total = setTimeout(() => { expired = 'took too long to finish'; controller.abort(); }, totalMs);
  const first = Math.max(request.hurry ? 0 : SLOW_START[provider.id] ?? 0, request.firstTextMs ?? 45_000);
  const settingsKey = `${provider.id}:${request.model}`;

  const send = async (plain: boolean) => {
    const { url, headers, body } = buildRequest(provider, request, plain);
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      // A redirect would hand the key to another host.
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
    });
  };

  try {
    expire(first, 'did not start answering in time');
    const plain = withoutSettings.has(settingsKey);
    let response = await send(plain);
    if (!response.ok) {
      let failure = await describeFailure(provider, response);
      if (!plain && [400, 422].includes(response.status) && /temperature|response_format|responseMimeType|response mime|json mode/i.test(failure.raw)) {
        response = await send(true);
        if (response.ok) withoutSettings.add(settingsKey);
        else failure = await describeFailure(provider, response);
      }
      if (!response.ok) throw failure;
    }

    let text = '';
    let truncated = false;
    const take = (payload: unknown) => {
      const chunk = readChunk(provider.id, payload);
      if (chunk.error) throw new AiProviderError(`${provider.name}: ${safeMessage(provider, chunk.error)}`, 'busy');
      truncated ||= Boolean(chunk.truncated);
      if (chunk.text) {
        text += chunk.text;
        const visible = withoutThoughts(text);
        if (visible && !mayBecomeThoughts(text)) request.onText?.(visible);
      }
    };

    if (/application\/json/i.test(response.headers.get('content-type') ?? '')) {
      take(await response.json());
    } else {
      if (!response.body) throw new AiProviderError(`${provider.name} sent an empty reply.`, 'busy');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const readLine = (line: string) => {
        const data = line.trim();
        // Ollama sends plain JSON, one object in each line.
        const value = data.startsWith('{') ? data : data.startsWith('data:') ? data.slice(5).trim() : '';
        if (!value || value === '[DONE]') return;
        let payload: unknown;
        try { payload = JSON.parse(value); } catch { return; }
        take(payload);
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        lines.forEach(readLine);
        if (text) expire(IDLE_MS, 'stopped in the middle of its answer');
      }
      readLine(buffer + decoder.decode());
    }
    const answer = withoutThoughts(text);
    if (!answer.trim()) throw new AiProviderError(`${provider.name} sent an empty reply.`, 'busy');
    return { text: answer, truncated };
  } catch (error) {
    if (request.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (error instanceof AiProviderError) throw error;
    if (expired) throw new AiProviderError(`${provider.name} (${request.model}) ${expired}.`, 'busy');
    throw new AiProviderError(isLoopback(provider.baseUrl)
      ? `${provider.name} is not running on this computer. Start it and try again.`
      : `${provider.name} could not be reached.`, 'busy', undefined, 'unreachable');
  } finally {
    clearTimeout(timer);
    clearTimeout(total);
    request.signal?.removeEventListener('abort', cancel);
    controller.abort();
  }
}
