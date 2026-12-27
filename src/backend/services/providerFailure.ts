/**
 * Says in plain words why an AI service did not answer. The same words are used when a key is
 * added, in the chat, in the voice and in the tasks of the agents.
 */
import { scrubSensitiveString } from './credentialScrubber';

/**
 * key: the key is wrong. credit: the account must be paid for first. busy: worth another try later.
 * model: another model may work. size: the request is too long. unreachable: no answer at all.
 */
export type FailureReason = 'key' | 'credit' | 'busy' | 'model' | 'size' | 'unreachable';

export interface ProviderFailure {
  reason: FailureReason;
  message: string;
}

/** Some services repeat the key in their error message, and not every key has a known form. */
export function withoutKey(text: string, apiKey: string): string {
  return scrubSensitiveString(apiKey ? text.replaceAll(apiKey, '[hidden key]') : text);
}

/** The service's own words, as far as it gave any. */
export function failureDetail(body: unknown): string {
  const first = Array.isArray(body) ? body[0] : body;
  const error = (first as { error?: unknown } | null)?.error;
  const message = (error as { message?: unknown } | null)?.message ?? error ?? (first as { message?: unknown } | null)?.message ?? (typeof first === 'string' ? first : '');
  return typeof message === 'string' ? message.replace(/\s+/g, ' ').trim() : '';
}

export function explainFailure(name: string, status: number, body: unknown): ProviderFailure {
  const all = (typeof body === 'string' ? body : JSON.stringify(body ?? '')).toLowerCase();
  if (status === 402 || /insufficient_quota|insufficient balance|credit balance is too low|billing_not_active|(?:no|any|enough|insufficient) credits?\b/.test(all)) {
    return {
      reason: 'credit',
      message: `The key is right, but the ${name} account has no credit. Add credit there or use a free service.${/openai/i.test(name) ? ' A ChatGPT subscription does not include it.' : ''}`,
    };
  }
  // Google answers 400 for a wrong key.
  if (status === 401 || /api_key_(?:invalid|expired|service_blocked)|unauthenticated|invalid[ _]api[ _]key|api key not valid/.test(all)) {
    return { reason: 'key', message: `${name} refused this key. Check that it was copied completely and still exists.` };
  }
  if (status === 403) {
    return /model/.test(all)
      ? { reason: 'model', message: `${name} does not allow this model for your key. Choose another model.` }
      : { reason: 'key', message: `${name} refused this key. Check that it was copied completely and still exists.` };
  }
  if (status === 413) return { reason: 'size', message: `This request is too long for the free limit of ${name}.` };
  if (status === 429) return { reason: 'busy', message: `The limit at ${name} is reached for now. Try again later or choose another model.` };
  if ([400, 404, 405, 410, 422].includes(status)) return { reason: 'model', message: `${name} cannot use this model with your key. Choose another model.` };
  return { reason: 'busy', message: `${name} is busy right now. Try again shortly.` };
}
