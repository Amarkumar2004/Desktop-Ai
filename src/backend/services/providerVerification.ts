/** Checks a key by asking one model for one word. */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AI_PROVIDER_IDS, aiProvider } from '@/data/aiProviders';
import { isLoopback, providerAddress } from './providerAddress';
import { explainFailure, type FailureReason } from './providerFailure';

export const providerKeyInput = z.object({
  provider: z.enum(AI_PROVIDER_IDS),
  apiKey: z.string().trim().min(1).max(4096).regex(/^[!-~]+$/),
  baseUrl: z.string().trim().max(2048).optional(),
});
export const providerVerificationInput = providerKeyInput.extend({ model: z.string().trim().min(1).max(150) });

export type ProviderKey = z.infer<typeof providerKeyInput>;
export type FailedCheck = { ok: false; status: number; reason: FailureReason | 'address'; error: string; needsAttention: boolean };
type Verification = { ok: true } | FailedCheck;

const prompt = 'Reply with only the word OK.';
/** Models that think first need room for it before the first word. */
const ROOM = 1_024;

export function geminiReplyText(payload: {
  candidates?: Array<{ content?: { parts?: Array<{ text?: unknown; thought?: boolean }> } }>;
} | null | undefined): string {
  const parts = payload?.candidates?.[0]?.content?.parts;
  return Array.isArray(parts)
    ? parts.map((part) => !part?.thought && typeof part?.text === 'string' ? part.text : '').join('')
    : '';
}

const HTTP_STATUS: Record<FailedCheck['reason'], number> = { key: 401, credit: 402, busy: 502, model: 400, size: 400, address: 400, unreachable: 502 };

export function failedCheck(reason: FailedCheck['reason'], error: string, status = HTTP_STATUS[reason]): FailedCheck {
  return { ok: false, status, reason, error, needsAttention: reason === 'key' || reason === 'model' || reason === 'address' || reason === 'credit' };
}

export function keyHeaders(provider: ProviderKey['provider'], apiKey: string): Record<string, string> {
  const dialect = aiProvider(provider)?.dialect;
  if (dialect === 'gemini') return { 'x-goog-api-key': apiKey };
  if (dialect === 'anthropic') return { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' };
  return { Authorization: `Bearer ${apiKey}` };
}

export function noAnswer(provider: ProviderKey['provider'], address: string, error: unknown): FailedCheck {
  const name = aiProvider(provider)?.name ?? 'The service';
  if (error instanceof Error && error.name === 'TimeoutError') return failedCheck('busy', `${name} is very busy and did not answer in time.`);
  return failedCheck('unreachable', isLoopback(address)
    ? `${provider === 'freellmapi' ? 'FreeLLMAPI' : 'The program at this address'} is not running on this computer. Start it and try again.`
    : `${name} could not be reached. Check the internet connection.`);
}

/** The address, or the reason why it cannot be used. */
export function checkedAddress({ provider, baseUrl }: ProviderKey): string | FailedCheck {
  return providerAddress(provider, baseUrl) ?? failedCheck('address', baseUrl || provider === 'freellmapi'
    ? 'This address can only be used in the SUSI Windows app. It must start with https://, or be on this computer.'
    : 'Enter the address of the service.');
}

export async function verifyProvider(input: ProviderKey & { model: string }, signal: AbortSignal): Promise<Verification> {
  const { provider, apiKey, model } = input;
  const config = aiProvider(provider);
  const address = checkedAddress(input);
  if (typeof address !== 'string') return address;

  let endpoint: string;
  let body: object;
  if (config?.dialect === 'gemini') {
    const models = provider === 'vertex_ai' ? address : `${address}/models`;
    endpoint = `${models}/${encodeURIComponent(model.replace(/^models\//, ''))}:generateContent`;
    body = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: ROOM } };
  } else if (config?.dialect === 'anthropic') {
    endpoint = `${address}/messages`;
    body = { model, messages: [{ role: 'user', content: prompt }], max_tokens: ROOM };
  } else {
    endpoint = `${address}/chat/completions`;
    body = {
      model, messages: [{ role: 'user', content: prompt }], stream: false,
      ...(provider === 'openai' ? { max_completion_tokens: ROOM } : { max_tokens: ROOM }),
    };
  }
  const options = { method: 'POST', body: JSON.stringify(body), redirect: 'error', cache: 'no-store', signal } satisfies RequestInit;

  try {
    // An unknown service on the internet has to show that it looks at the key. Programs on this computer often need none.
    if (provider === 'custom_openai' && !isLoopback(address)) {
      const control = await fetch(endpoint, {
        ...options,
        headers: { Authorization: 'Bearer susi-invalid-' + randomUUID(), 'Content-Type': 'application/json' },
      });
      void control.body?.cancel().catch(() => {});
      if (control.status !== 401 && control.status !== 403) {
        return control.ok
          ? failedCheck('address', 'This address also accepts a wrong key, so SUSI cannot check yours.')
          : failedCheck('unreachable', 'This address did not ask for a key. Check the address.');
      }
    }

    const response = await fetch(endpoint, { ...options, headers: { ...keyHeaders(provider, apiKey), 'Content-Type': 'application/json' } });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const { reason, message } = explainFailure(config?.name ?? 'The service', response.status, payload);
      return failedCheck(reason, message, response.status === 429 && reason === 'busy' ? 429 : undefined);
    }
    // A model that used up the room for thinking has answered all the same.
    const choice = payload?.choices?.[0];
    const stoppedAtLimit = payload?.candidates?.[0]?.finishReason === 'MAX_TOKENS' || payload?.stop_reason === 'max_tokens' || choice?.finish_reason === 'length';
    const text = config?.dialect === 'gemini' ? geminiReplyText(payload)
      : config?.dialect === 'anthropic' ? (Array.isArray(payload?.content) ? payload.content : []).map((part: { text?: unknown }) => typeof part?.text === 'string' ? part.text : '').join('')
        : choice?.message?.content;
    return stoppedAtLimit || (typeof text === 'string' && text.trim())
      ? { ok: true }
      : failedCheck('busy', `${config?.name ?? 'The service'} sent an empty answer. Try again or choose another model.`);
  } catch (error) {
    return noAnswer(provider, address, error);
  }
}
