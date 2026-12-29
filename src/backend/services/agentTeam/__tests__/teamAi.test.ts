import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { aiProvider } from '@/data/aiProviders';
import { AiProviderError, streamAiText } from '@/backend/services/aiTextStream';
import { providersForRequest } from '@/backend/services/providerCredentials';
import { busyModels } from '@/backend/services/refusals';
import { createTeamAi, readJson } from '../teamAi';

vi.mock('@/backend/services/localOllama', () => ({ getLocalOllamaModels: async () => null, localOllamaUrl: () => 'http://127.0.0.1:11434' }));

const KEY = 'AIzaTestKeyThatMustStaySecret123456789';
const access = { selectedModel: 'auto', userProviders: { google_gemini: { apiKey: KEY } } };
const signal = new AbortController().signal;
const ask = { system: 's', prompt: 'p', signal };

const gemini = (text: string, finishReason?: string) => ({ candidates: [{ content: { parts: [{ text }] }, finishReason }] });
/** Sends the events in odd pieces, as a network does. */
function sse(events: unknown[], size = 7): Response {
  const bytes = new TextEncoder().encode(events.map((event) => `data: ${JSON.stringify(event)}\r\n\r\n`).join(''));
  return new Response(new ReadableStream({
    start(controller) {
      for (let index = 0; index < bytes.length; index += size) controller.enqueue(bytes.slice(index, index + size));
      controller.close();
    },
  }), { headers: { 'content-type': 'text/event-stream' } });
}
const failure = (status: number, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { message } }), { status, headers });

let calls: string[] = [];
function answers(...replies: Array<(model: string) => Response>) {
  const mock = vi.fn(async (url: string | URL | Request) => {
    const model = /models\/([^:]+):/.exec(String(url))?.[1] ?? String(url);
    calls.push(model);
    return (replies.shift() ?? (() => failure(503, 'busy')))(model);
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

beforeEach(() => {
  calls = [];
  busyModels.forget();
  for (const name of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY', 'GROQ_API_KEY', 'OPENAI_API_KEY', 'OPENROUTER_API_KEY', 'GEMINI_MODEL']) vi.stubEnv(name, '');
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('reading an answer while it is written', () => {
  const provider = { id: 'google_gemini', name: 'Google Gemini', apiKey: KEY, baseUrl: 'https://ai.example.org' };

  it('joins pieces that were cut in the middle of a character', async () => {
    answers(() => sse([gemini('नम'), gemini('स्ते 👋'), gemini('', 'STOP')], 5));
    const seen: string[] = [];
    expect(await streamAiText(provider, { model: 'm', prompt: 'p', onText: (text) => seen.push(text) })).toEqual({ text: 'नमस्ते 👋', truncated: false });
    expect(seen.at(-1)).toBe('नमस्ते 👋');
  });

  it('says when the answer was cut off at the limit', async () => {
    answers(() => sse([gemini('half', 'MAX_TOKENS')]));
    expect((await streamAiText(provider, { model: 'm', prompt: 'p' })).truncated).toBe(true);
  });

  it('reads the other two formats', async () => {
    answers(
      () => sse([{ type: 'message_start' }, { type: 'content_block_delta', delta: { text: 'Hi' } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' } }]),
      () => sse([{ choices: [{ delta: { content: 'He' } }] }, { choices: [{ delta: { content: 'y' }, finish_reason: 'length' }] }]),
    );
    expect(await streamAiText({ ...provider, id: 'anthropic' }, { model: 'm', prompt: 'p' })).toEqual({ text: 'Hi', truncated: false });
    expect(await streamAiText({ ...provider, id: 'openai' }, { model: 'm', prompt: 'p' })).toEqual({ text: 'Hey', truncated: true });
  });

  it('asks again without settings that the model does not know, and remembers it', async () => {
    const mock = answers(
      () => failure(400, "Unsupported value: 'temperature' does not support 0.3 with this model."),
      () => sse([{ choices: [{ delta: { content: 'ok' } }] }]),
      () => sse([{ choices: [{ delta: { content: 'ok' } }] }]),
    );
    const openai = { ...provider, id: 'openai' };
    const request = { model: 'picky', prompt: 'p', temperature: 0.3, maxTokens: 50 };
    expect((await streamAiText(openai, request)).text).toBe('ok');
    expect((await streamAiText(openai, request)).text).toBe('ok');
    const bodies = mock.mock.calls.map((call) => JSON.parse(String((call as unknown as [string, RequestInit])[1].body)));
    expect(bodies.map(({ temperature }) => temperature)).toEqual([0.3, undefined, undefined]);
    expect(bodies[0]).toMatchObject({ max_completion_tokens: 50 });
    expect(bodies[0].max_tokens).toBeUndefined();
  });

  it('sends what was said before in the form of each service', async () => {
    const mock = answers(() => sse([gemini('ok', 'STOP')]), () => sse([{ choices: [{ delta: { content: 'ok' } }] }]));
    const history = [
      { role: 'assistant' as const, content: 'Welcome!' }, { role: 'user' as const, content: 'Hi' }, { role: 'assistant' as const, content: 'Hello' }];
    await streamAiText(provider, { model: 'm', prompt: 'And now?', history });
    await streamAiText({ ...provider, id: 'groq' }, { model: 'm', prompt: 'And now?', system: 's', history });
    const [first, second] = mock.mock.calls.map((call) => JSON.parse(String((call as unknown as [string, RequestInit])[1].body)));
    expect(first.contents.map(({ role }: { role: string }) => role)).toEqual(['user', 'model', 'user']);
    expect(second.messages.map(({ role, content }: { role: string; content: string }) => `${role}: ${content}`)).toEqual(['system: s', 'user: Hi', 'assistant: Hello', 'user: And now?']);
  });

  it('leaves out thoughts that a model writes into its answer', async () => {
    answers(() => sse(['<th', 'ink>The user ', 'wants OK</think>\n\n', 'OK', '.'].map((content) => ({ choices: [{ delta: { content } }] }))));
    const seen: string[] = [];
    expect((await streamAiText({ ...provider, id: 'groq' }, { model: 'm', prompt: 'p', onText: (text) => seen.push(text) })).text).toBe('OK.');
    expect(seen).toEqual(['OK', 'OK.']);
  });

  it('gives up on a model that never starts, and never shows the key', async () => {
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))));
    await expect(streamAiText(provider, { model: 'slow', prompt: 'p', firstTextMs: 20 })).rejects.toMatchObject({ kind: 'busy', message: 'Google Gemini (slow) did not start answering in time.' });
    answers(() => failure(400, `API key ${KEY} is not valid`));
    const error = await streamAiText(provider, { model: 'm', prompt: 'p' }).catch((reason: AiProviderError) => reason);
    expect(error).toMatchObject({ kind: 'refused' });
    expect((error as Error).message).not.toContain(KEY);
  });
});

describe('choosing a model', () => {
  const quickModels = aiProvider('google_gemini')?.quick ?? [];

  it('moves on to the next model when one is busy, and does not ask it again soon', async () => {
    answers(() => failure(503, 'overloaded'), () => sse([gemini('ok', 'STOP')]), () => sse([gemini('ok', 'STOP')]));
    const ai = createTeamAi(access);
    expect((await ai.text({ ...ask, careful: true })).text).toBe('ok');
    await createTeamAi(access).text({ ...ask, careful: true });
    expect(calls).toEqual(['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.6-flash']);
  });

  it('waits with a readable reason when every model is busy', async () => {
    vi.useFakeTimers();
    const limit = () => failure(429, 'quota', { 'retry-after': '3' });
    answers(...quickModels.map(() => limit), () => sse([gemini('later', 'STOP')]));
    const reasons: string[] = [];
    const reply = createTeamAi(access).text({ ...ask, onWait: (reason) => reasons.push(reason) });
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await reply).text).toBe('later');
    expect(reasons[0]).toMatch(/busy\. Trying again in \d s/);
  });

  it('says to every task which program must be started, and goes on when it runs', async () => {
    vi.useFakeTimers();
    vi.stubEnv('SUSI_MANAGED_DESKTOP', '1');
    let running = false;
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (!running) throw new TypeError('fetch failed');
      return Response.json({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] });
    }));
    const reasons: string[] = [];
    const app = { userProviders: { freellmapi: { apiKey: 'k', baseUrl: 'http://localhost:31415/v1', selectedModel: 'auto:fast' } }, onlineOnly: true };
    const task = () => createTeamAi(app).text({ ...ask, onWait: (reason) => reasons.push(reason) });
    const first = task();
    await vi.advanceTimersByTimeAsync(1_000);
    // This one finds the models resting and never tried them itself.
    const second = task();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(reasons).toHaveLength(2);
    for (const reason of reasons) expect(reason).toMatch(/^FreeLLMAPI is not running\. Start it and the work goes on\. Trying again in \d+ s$/);
    running = true;
    await vi.advanceTimersByTimeAsync(120_000);
    expect((await Promise.all([first, second])).map(({ text }) => text)).toEqual(['ok', 'ok']);
  });

  it('stops at once when the key is refused by every model', async () => {
    answers(...quickModels.map(() => () => failure(403, 'key disabled')));
    await expect(createTeamAi(access).text(ask)).rejects.toThrow('key disabled');
    expect(calls).toEqual(quickModels);
  });

  it('says what to do when no provider is connected', async () => {
    await expect(createTeamAi({}).text(ask)).rejects.toThrow('Add a key in Settings');
  });

  it('never replaces the model the user picked with another provider', async () => {
    const providers = await providersForRequest({ selectedModel: 'groq:my-model', userProviders: { groq: { apiKey: 'g' }, google_gemini: { apiKey: KEY } } });
    expect(providers.map((provider) => [provider.id, provider.carefulModels])).toEqual([['groq', ['my-model']]]);
    expect(await providersForRequest({ selectedModel: 'openai:gpt', userProviders: { google_gemini: { apiKey: KEY } } })).toEqual([]);
    expect(await providersForRequest({ localOnly: true, userProviders: { google_gemini: { apiKey: KEY } } })).toEqual([]);
  });
});

describe('the order of the keys', () => {
  const names = (providers: Awaited<ReturnType<typeof providersForRequest>>) => providers.map(({ id }) => id);

  it('tries the user\'s keys from top to bottom, and the keys of the server last', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-key');
    vi.stubEnv('GROQ_API_KEY', 'server-groq');
    const providers = await providersForRequest({ userProviders: { groq: { apiKey: 'own-groq' }, nvidia: { apiKey: 'own-nvidia' } } });
    expect(names(providers)).toEqual(['groq', 'nvidia', 'google_gemini']);
    expect(providers.map(({ apiKey }) => apiKey)).toEqual(['own-groq', 'own-nvidia', 'server-key']);
  });

  it('costs nothing more than the model the user chose', async () => {
    const paid = await providersForRequest({ userProviders: { openai: { apiKey: 'o', selectedModel: 'gpt-mini' }, openrouter: { apiKey: 'r', selectedModel: 'openai/gpt-mini' } } });
    expect(paid.map(({ carefulModels, quickModels }) => [carefulModels, quickModels])).toEqual([[['gpt-mini'], ['gpt-mini']], [['openai/gpt-mini'], ['openai/gpt-mini']]]);
    const free = await providersForRequest({ userProviders: { openrouter: { apiKey: 'r', selectedModel: 'some/model:free' } } });
    expect(free[0].carefulModels[0]).toBe('some/model:free');
    expect(free[0].carefulModels.every((model) => /[:/]free$/.test(model))).toBe(true);
  });

  it('uses strong models for hard work when the user kept the recommended one', async () => {
    const [recommended] = await providersForRequest({ userProviders: { google_gemini: { apiKey: KEY, selectedModel: 'gemini-3.5-flash-lite' } } });
    expect([recommended.carefulModels[0], recommended.quickModels[0]]).toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
    const [chosen] = await providersForRequest({ userProviders: { google_gemini: { apiKey: KEY, selectedModel: 'gemini-4-hydrogen' } } });
    expect([chosen.carefulModels[0], chosen.quickModels[0]]).toEqual(['gemini-4-hydrogen', 'gemini-4-hydrogen']);
    vi.stubEnv('SUSI_MANAGED_DESKTOP', '1');
    const [app] = await providersForRequest({ userProviders: { freellmapi: { apiKey: 'k', baseUrl: 'http://localhost:31415/v1', selectedModel: 'auto:fast' } }, onlineOnly: true });
    expect(app).toMatchObject({ baseUrl: 'http://localhost:31415/v1', carefulModels: ['auto:smart', 'auto', 'auto:fast'], quickModels: ['auto:fast', 'auto'] });
  });

  it('leaves out services it does not know and addresses it must not use', async () => {
    vi.stubEnv('SUSI_MANAGED_DESKTOP', '');
    expect(await providersForRequest({ userProviders: { freellm: { apiKey: 'x' }, custom_openai: { apiKey: 'x', baseUrl: 'http://localhost:1/v1', selectedModel: 'm' } } })).toEqual([]);
    vi.stubEnv('SUSI_MANAGED_DESKTOP', '1');
    const [local] = await providersForRequest({ userProviders: { custom_openai: { apiKey: 'x', baseUrl: 'http://localhost:1234/v1/', selectedModel: 'm' } } });
    expect(local).toMatchObject({ baseUrl: 'http://localhost:1234/v1', carefulModels: ['m'] });
  });
});

describe('answers with a fixed shape', () => {
  const shape = z.object({ name: z.string() });

  it('asks once more and explains what was wrong', async () => {
    const mock = answers(() => sse([gemini('{"title": 1}', 'STOP')]), () => sse([gemini('```json\n{"name": "ok"}\n```', 'STOP')]));
    expect(await createTeamAi(access).json(ask, shape)).toEqual({ name: 'ok' });
    const second = JSON.parse(String((mock.mock.calls[1] as unknown as [string, RequestInit])[1].body));
    expect(second.contents[0].parts[0].text).toContain('COULD NOT BE USED: name:');
  });

  it('gives a clear message when it still does not fit', async () => {
    answers(() => sse([gemini('no', 'STOP')]), () => sse([gemini('still no', 'STOP')]));
    await expect(createTeamAi(access).json(ask, shape)).rejects.toThrow('could not be used');
  });

  it('finds JSON inside a sentence', () => {
    expect(readJson('Here you go: {"a": {"b": 1}} Bye')).toEqual({ a: { b: 1 } });
    expect(() => readJson('nothing')).toThrow('not JSON');
  });
});
