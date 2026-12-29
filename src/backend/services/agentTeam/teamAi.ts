/**
 * Asks the AI on behalf of one agent. It picks a model, moves on when one is busy, waits when all
 * of them are, and checks that JSON replies have the expected shape.
 */
import type { z } from 'zod';
import { AiProviderError, streamAiText } from '@/backend/services/aiTextStream';
import { isLoopback } from '@/backend/services/providerAddress';
import { providersForRequest, type AiAccess } from '@/backend/services/providerCredentials';
import { busyModels } from '@/backend/services/refusals';
import { aiProvider } from '@/data/aiProviders';
import { withoutFence } from './projectFiles';

export interface TeamAsk {
  system: string;
  prompt: string;
  signal: AbortSignal;
  /** Prefer the strongest model over the fastest one. */
  careful?: boolean;
  temperature?: number;
  onText?: (textSoFar: string) => void;
  /** Called with a readable reason when the answer has to wait. */
  onWait?: (reason: string) => void;
}

export interface TeamReply {
  text: string;
  truncated: boolean;
  /** Who answered. */
  provider?: string;
  model?: string;
}

export interface TeamAi {
  text(ask: TeamAsk): Promise<TeamReply>;
  json<T>(ask: TeamAsk, schema: z.ZodType<T>): Promise<T>;
  /** Whether the connected keys allow a large crew without a thought about limits or costs. */
  manyAnswers?(): Promise<boolean>;
}

/** Free AI services are often overloaded for some minutes. The user sees the waiting and can stop it. */
const MAX_WAIT_MS = 600_000;
const MAX_PARALLEL_CALLS = 4;
/** Programs on this computer that did not answer last time, by address. Every helper and task knows about them. */
const notRunning = new Set<string>();

let openCalls = 0;
const callQueue: Array<() => void> = [];

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (openCalls < MAX_PARALLEL_CALLS) openCalls++;
  else await new Promise<void>((resolve) => callQueue.push(resolve));
  try {
    return await work();
  } finally {
    // Pass the place on directly, so that a newcomer cannot slip in between.
    const next = callQueue.shift();
    if (next) next();
    else openCalls--;
  }
}

export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cancel = () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); };
    if (signal.aborted) return reject(new DOMException('Cancelled', 'AbortError'));
    const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, ms);
    signal.addEventListener('abort', cancel, { once: true });
  });
}

/** Reads JSON even when the model wrapped it in a code fence or a sentence. */
export function readJson(text: string): unknown {
  const plain = withoutFence(text);
  try {
    return JSON.parse(plain);
  } catch {
    const start = plain.indexOf('{');
    const end = plain.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('it is not JSON.');
    try {
      return JSON.parse(plain.slice(start, end + 1));
    } catch (error) {
      throw new Error(`it is not valid JSON (${error instanceof Error ? error.message.slice(0, 120) : 'syntax error'}).`);
    }
  }
}

/** How long a model is left alone after it was busy. */
export function restFor(error: AiProviderError, failures = 1): number {
  if (error.retryAfterMs) return error.retryAfterMs + 500;
  // A model that did not even start answering stays slow for a while.
  if (/start answering/.test(error.message)) return 600_000;
  return [8_000, 25_000, 60_000][Math.min(failures, 3) - 1] ?? 60_000;
}

export function createTeamAi(access: AiAccess, onCall: () => void = () => {}): TeamAi {
  const providers = providersForRequest(access);
  const refused = new Set<string>();
  const failures = new Map<string, number>();

  const ask = async (input: TeamAsk & { json?: boolean }): Promise<TeamReply> => {
    const candidates = (await providers).flatMap((provider) =>
      (input.careful ? provider.carefulModels : provider.quickModels).map((model) => ({ provider, model, key: `${provider.id}:${model}` })));
    if (!candidates.length) {
      throw new Error('No AI provider is connected. Add a key in Settings > AI Providers, or start Ollama on this computer.');
    }

    const restsUntil = ({ key, provider }: (typeof candidates)[number]) => busyModels.until(key, provider.apiKey);
    const deadline = Date.now() + MAX_WAIT_MS;
    let last: Error | null = null;
    while (true) {
      const open = candidates.filter((candidate) => !refused.has(candidate.key));
      if (!open.length) throw last ?? new Error('The connected AI provider refused this request.');
      const next = open.find((candidate) => restsUntil(candidate) <= Date.now());
      if (!next) {
        // A model that was only slow is still better than giving up.
        const at = Math.min(...open.map(restsUntil));
        if (at > deadline) {
          const slow = open.find((candidate) => !failures.has(candidate.key));
          if (!slow) throw last ?? new Error('The AI provider has reached its limit. Try again later.');
          busyModels.allow(slow.key, slow.provider.apiKey);
          continue;
        }
        // The user cannot hurry a busy service, but can start a program on this computer.
        const closed = open.find(({ provider }) => notRunning.has(provider.baseUrl))?.provider.name;
        const why = closed ? `${closed} is not running. Start it and the work goes on.` : 'The AI service is busy.';
        input.onWait?.(`${why} Trying again in ${Math.max(1, Math.ceil((at - Date.now()) / 1_000))} s`);
        await pause(Math.max(50, at - Date.now()), input.signal);
        continue;
      }

      try {
        onCall();
        const reply = await inTurn(() => streamAiText(next.provider, {
          model: next.model,
          system: input.system,
          prompt: input.prompt,
          json: input.json,
          temperature: input.temperature ?? 0.3,
          signal: input.signal,
          firstTextMs: open.length === 1 ? 120_000 : input.careful ? 45_000 : 25_000,
          totalMs: input.careful ? 300_000 : 120_000,
          onText: input.onText,
        }));
        failures.delete(next.key);
        notRunning.delete(next.provider.baseUrl);
        return { ...reply, provider: next.provider.id, model: next.model };
      } catch (error) {
        if (input.signal.aborted || !(error instanceof AiProviderError)) throw error;
        last = error;
        if (error.reason === 'unreachable' && isLoopback(next.provider.baseUrl)) notRunning.add(next.provider.baseUrl);
        else notRunning.delete(next.provider.baseUrl);
        if (error.kind === 'refused') {
          refused.add(next.key);
        } else {
          const count = (failures.get(next.key) ?? 0) + 1;
          failures.set(next.key, count);
          busyModels.remember(next.key, next.provider.apiKey, restFor(error, count));
        }
      }
    }
  };

  return {
    text: ask,
    // One free key often gives some 20 answers a day, and a paid one costs money for each. FreeLLMAPI joins many free keys.
    async manyAnswers() {
      const free = (await providers).filter(({ id }) => aiProvider(id)?.allFree);
      return free.length > 1 || free.some(({ id }) => id === 'freellmapi');
    },
    async json(input, schema) {
      const first = await ask({ ...input, json: true });
      let problem: string;
      try {
        const checked = schema.safeParse(readJson(first.text));
        if (checked.success) return checked.data;
        problem = checked.error.issues.slice(0, 6).map((issue) => `${issue.path.join('.') || 'reply'}: ${issue.message}`).join('; ');
      } catch (error) {
        problem = error instanceof Error ? error.message : 'it is not JSON.';
      }
      const second = await ask({
        ...input,
        json: true,
        temperature: 0.1,
        prompt: `${input.prompt}\n\nYOUR LAST REPLY COULD NOT BE USED: ${problem}\nReply again with the corrected JSON only${first.truncated ? ', and keep it shorter' : ''}.`,
      });
      try {
        return schema.parse(readJson(second.text));
      } catch {
        throw new Error('The AI model gave an answer that could not be used. Try again, or pick a stronger model.');
      }
    },
  };
}
