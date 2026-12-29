import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/providers/models/route';
import { checkKeyAndModels, readModelList } from '../providerModels';

const caller = vi.hoisted(() => ({ current: { id: 'user-1' } as { id: string } | null }));
vi.mock('@/lib/security/agentApiAuth', () => ({ resolveApiCaller: async () => caller.current }));

const apiKey = 'fixture-submitted-key';
const ok = { choices: [{ message: { content: 'OK' } }] };
const list = (...ids: string[]) => ({ data: ids.map((id) => ({ id })) });
const signals = { list: new AbortController().signal, test: () => new AbortController().signal };
const ids = (models: Array<{ id: string }>) => models.map(({ id }) => id);

function answers(...replies: Array<[number, unknown]>) {
  const mock = vi.fn(async (...call: [string, RequestInit]) => {
    void call;
    const [status, body] = replies.shift() ?? [500, {}];
    return Response.json(body, { status });
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}
const urls = (mock: ReturnType<typeof answers>) => mock.mock.calls.map(([url]) => url);

beforeEach(() => { caller.current = { id: 'user-1' }; });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('reading a model list', () => {
  it('keeps only Gemini models that can chat, with their names', () => {
    const chat = ['generateContent', 'countTokens'];
    const models = readModelList('google_gemini', { models: [
      { name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: chat },
      { name: 'models/gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite', supportedGenerationMethods: chat },
      { name: 'models/gemini-4-carbon', displayName: 'Gemini 4 Carbon', supportedGenerationMethods: chat },
      { name: 'models/gemini-3.8-flash-tts', supportedGenerationMethods: chat },
      { name: 'models/gemini-nano-banana-3', supportedGenerationMethods: chat },
      { name: 'models/gemini-4-live', supportedGenerationMethods: ['bidiGenerateContent'] },
      { name: 'models/gemini-embedding-2', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-3.5-flash', supportedGenerationMethods: chat },
    ] });
    expect(models).toEqual([
      { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', free: true },
      { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', free: true },
      { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
    ]);
  });

  it('shows the free OpenRouter models first', () => {
    const model = (id: string, price: string, output = ['text']) => ({ id, name: id.toUpperCase(), created: 1, pricing: { prompt: price, completion: price }, architecture: { output_modalities: output } });
    const models = readModelList('openrouter', { data: [
      model('openai/gpt-6.2-sol', '0.000002'), model('some/new:free', '0'), model('z-ai/glm-5.3:free', '0'),
      model('some/painter', '0', ['image']), model('openai/gpt-6.2-sol:batch', '0.000001'),
    ] });
    expect(models.map(({ id, free }) => [id, Boolean(free)])).toEqual([['z-ai/glm-5.3:free', true], ['some/new:free', true], ['openai/gpt-6.2-sol', false]]);
  });

  it('leaves out sound, picture and safety models, dated copies and switched off models', () => {
    expect(ids(readModelList('openai', list('gpt-6.2-sol', 'gpt-6.2-sol-2026-11-12', 'gpt-6.2-sol-pro', 'gpt-image-3', 'whisper-1', 'tts-1', 'text-embedding-4', 'omni-moderation-latest', 'gpt-realtime-2', 'gpt-5.3-codex')))).toEqual(['gpt-6.2-sol']);
    expect(ids(readModelList('groq', { data: [{ id: 'openai/gpt-oss-120b', active: true }, { id: 'old', active: false }, { id: 'whisper-large-v3' }, { id: 'meta-llama/llama-guard-4-12b' }] }))).toEqual(['openai/gpt-oss-120b']);
    expect(ids(readModelList('mistral', { data: [{ id: 'mistral-large-latest', capabilities: { completion_chat: true } }, { id: 'mistral-large-2512', capabilities: { completion_chat: true } }, { id: 'mistral-x', capabilities: { completion_chat: false } }] }))).toEqual(['mistral-large-latest']);
    expect(ids(readModelList('cohere', { models: [{ name: 'command-a-plus-05-2026' }, { name: 'command-r7b-12-2024' }] }))).toEqual(['command-r7b-12-2024', 'command-a-plus-05-2026']);
    expect(ids(readModelList('together', [{ id: 'a/chat', type: 'chat' }, { id: 'a/picture', type: 'image' }]))).toEqual(['a/chat']);
  });

  it('survives lists in a form it does not know', () => {
    for (const payload of [null, 'text', 5, {}, { data: 'x' }, { data: [null, 5, {}, { id: 7 }, { id: '' }, { id: 'x'.repeat(200) }] }]) {
      expect(readModelList('groq', payload)).toEqual([]);
    }
  });
});

describe('checking a key', () => {
  it('tests the recommended model with the key before anything is saved', async () => {
    const mock = answers([200, list('llama-old', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b')], [200, ok]);
    expect(await checkKeyAndModels({ provider: 'groq', apiKey }, signals)).toMatchObject({ ok: true, recommended: 'qwen/qwen3.8-27b', tested: 'qwen/qwen3.8-27b' });
    expect(urls(mock)).toEqual(['https://api.groq.com/openai/v1/models', 'https://api.groq.com/openai/v1/chat/completions']);
    expect(mock.mock.calls.every(([, options]) => new Headers(options.headers).get('authorization') === `Bearer ${apiKey}`)).toBe(true);
  });

  it('stops at once when the key is wrong', async () => {
    const mock = answers([401, { error: { message: `Incorrect API key provided: ${apiKey}` } }]);
    const result = await checkKeyAndModels({ provider: 'openai', apiKey }, signals);
    expect(result).toMatchObject({ ok: false, reason: 'key', status: 401 });
    expect(JSON.stringify(result)).not.toContain(apiKey);
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it('asks OpenRouter about the key, because everyone may read its list', async () => {
    const mock = vi.fn(async (url: string) => url.endsWith('/key') ? Response.json({ error: { message: 'User not found.' } }, { status: 401 }) : Response.json(list('z-ai/glm-5.3:free')));
    vi.stubGlobal('fetch', mock);
    expect(await checkKeyAndModels({ provider: 'openrouter', apiKey }, signals)).toMatchObject({ ok: false, reason: 'key' });
    expect(mock.mock.calls.map(([url]) => url).sort()).toEqual(['https://openrouter.ai/api/v1/key', 'https://openrouter.ai/api/v1/models']);
  });

  it('tries another model when the first one is gone', async () => {
    answers([200, list('openai/gpt-oss-120b', 'qwen/qwen3.8-27b')], [404, { error: { message: 'model not found' } }], [200, ok]);
    expect(await checkKeyAndModels({ provider: 'groq', apiKey }, signals)).toMatchObject({ ok: true, recommended: 'openai/gpt-oss-120b', tested: 'openai/gpt-oss-120b' });
  });

  it('lets a right key be saved when its limit is used up for now', async () => {
    answers([200, list('openai/gpt-oss-120b')], [429, { error: { message: 'Rate limit reached' } }]);
    const result = await checkKeyAndModels({ provider: 'groq', apiKey }, signals);
    expect(result).toMatchObject({ ok: true, recommended: 'openai/gpt-oss-120b', note: expect.stringContaining('limit at Groq') });
    expect(result).not.toHaveProperty('tested');
  });

  it('says when the account has no credit', async () => {
    answers([200, list('gpt-6-luna', 'gpt-6-sol')], [429, { error: { code: 'insufficient_quota', message: 'You exceeded your current quota' } }]);
    expect(await checkKeyAndModels({ provider: 'openai', apiKey }, signals)).toMatchObject({ ok: false, reason: 'credit' });
  });

  describe('of FreeLLMAPI', () => {
    const app = (...models: string[]) => ({ data: [
      ...['auto', 'fusion'].map((id) => ({ id, owned_by: 'freellmapi' })),
      ...models.map((id) => ({ id, owned_by: 'groq' })),
    ] });
    const key = { provider: 'freellmapi', apiKey } as const;
    /** Programs by port. Nobody answers at the other ports. */
    const programs = (byPort: Record<string, (url: string) => Response>) => {
      const mock = vi.fn(async (url: string) => {
        const program = byPort[new URL(url).port];
        if (!program) throw new TypeError('fetch failed');
        return program(url);
      });
      vi.stubGlobal('fetch', mock);
      return { asked: () => mock.mock.calls.map(([url]) => url) };
    };
    const running = (url: string) => Response.json(url.includes('/models') ? app('openai/gpt-oss-120b') : ok);

    beforeEach(() => vi.stubEnv('SUSI_MANAGED_DESKTOP', '1'));

    it('finds the Windows app and lets it pick a fast or a strong model', async () => {
      const { asked } = programs({ 31415: running });
      const result = await checkKeyAndModels(key, signals);
      expect(result).toMatchObject({ ok: true, recommended: 'auto:fast', tested: 'auto:fast', address: 'http://localhost:31415/v1' });
      expect(result.ok && ids(result.models)).toEqual(expect.arrayContaining(['auto', 'auto:smart', 'openai/gpt-oss-120b']));
      expect(asked()).toEqual(['http://localhost:31415/v1/models?available=true', 'http://localhost:31415/v1/chat/completions']);
    });

    it('finds an installation with Docker', async () => {
      const { asked } = programs({ 3001: running });
      expect(await checkKeyAndModels(key, signals)).toMatchObject({ ok: true, address: 'http://localhost:3001/v1' });
      expect(asked().at(-1)).toBe('http://localhost:3001/v1/chat/completions');
    });

    it('looks nowhere else when the user gave an address', async () => {
      const { asked } = programs({ 3001: running });
      expect(await checkKeyAndModels({ ...key, baseUrl: 'http://localhost:4000/v1' }, signals)).toMatchObject({ ok: false, reason: 'unreachable' });
      expect(asked()).toEqual(['http://localhost:4000/v1/models?available=true']);
    });

    it('says that the app is not running, also when another program uses its port', async () => {
      const notRunning = { ok: false, reason: 'unreachable', error: 'FreeLLMAPI is not running on this computer. Start it and try again.' };
      programs({});
      expect(await checkKeyAndModels(key, signals)).toMatchObject(notRunning);
      programs({ 3001: () => new Response('<!doctype html><title>My website</title>', { headers: { 'content-type': 'text/html' } }) });
      expect(await checkKeyAndModels(key, signals)).toMatchObject(notRunning);
    });

    it('believes the app when it refuses the key or has no free key itself', async () => {
      const { asked } = programs({ 31415: () => Response.json({ error: { message: 'Invalid API key' } }, { status: 401 }), 3001: running });
      expect(await checkKeyAndModels(key, signals)).toMatchObject({ ok: false, reason: 'key' });
      expect(asked()).toHaveLength(1);
      programs({ 31415: () => Response.json(app()) });
      expect(await checkKeyAndModels(key, signals)).toMatchObject({ ok: false, error: expect.stringContaining('add a key on its Keys page') });
    });
  });

  it('sends the key of an unknown service nowhere before the service refused a wrong key', async () => {
    vi.stubEnv('SUSI_MANAGED_DESKTOP', '1');
    const mock = answers([200, list('m')], [401, {}], [200, ok]);
    expect(await checkKeyAndModels({ provider: 'custom_openai', apiKey, baseUrl: 'https://example.test/v1' }, signals)).toMatchObject({ ok: true, tested: 'm' });
    expect(urls(mock)).toEqual(['https://example.test/v1/models', 'https://example.test/v1/chat/completions', 'https://example.test/v1/chat/completions']);
  });
});

describe('the route', () => {
  const send = (body: unknown, headers: Record<string, string> = {}) => POST(new NextRequest('http://localhost/api/providers/models', { method: 'POST', body: JSON.stringify(body), headers }));

  it('answers only signed in people on this site', async () => {
    const mock = answers();
    expect((await send({ provider: 'groq', apiKey }, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    caller.current = null;
    expect((await send({ provider: 'groq', apiKey })).status).toBe(401);
    expect(mock).not.toHaveBeenCalled();
  });

  it('refuses unknown services and broken keys', async () => {
    const mock = answers();
    for (const body of [{ provider: 'freellm', apiKey }, { provider: 'groq' }, { provider: 'groq', apiKey: 'two words' }, { provider: 'groq', apiKey: 'line\nbreak' }, null]) {
      expect((await send(body)).status).toBe(400);
    }
    expect(mock).not.toHaveBeenCalled();
  });

  it('gives only the list for a key that is already saved', async () => {
    const mock = answers([200, list('openai/gpt-oss-120b')]);
    const response = await send({ provider: 'groq', apiKey, test: false });
    expect(await response.json()).toEqual({ models: [{ id: 'openai/gpt-oss-120b', free: true }], recommended: 'openai/gpt-oss-120b' });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(mock).toHaveBeenCalledTimes(1);
  });
});
