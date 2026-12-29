import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { busyModels } from '@/backend/services/refusals';
import { POST as streamChat } from '@/app/api/ai/stream/route';
import { POST as streamVoice } from '@/app/api/voice/stream/route';
import { POST as readModels } from '@/app/api/providers/models/route';

vi.mock('@/lib/security/agentApiAuth', () => ({
  resolveApiCaller: async () => ({ id: 'ollama-routing-test' }),
  withCallerContext: async (_caller: unknown, callback: () => Promise<Response>) => callback(),
}));
vi.mock('@/lib/security/voiceApiAuth', () => ({
  authorizeVoiceRequest: async () => null,
}));

const cloudKey = 'fixture-ollama-key';
const cloudModel = 'gemma4:31b';

it('uses the saved Gemini model and reads all answer parts in text and voice replies', async () => {
  const model = 'gemini-3.5-flash-lite';
  const result = { candidates: [{ content: { parts: [
    { thought: true, text: 'Private thought' },
    { text: 'Four' },
    { text: ' legs.' },
  ] } }] };
  const upstream = vi.fn(async (url: string, options?: RequestInit) => {
    expect(new Headers(options?.headers).get('x-goog-api-key')).toBe('fixture-gemini-key');
    expect(new URL(url).pathname).toContain(`${model}:streamGenerateContent`);
    return new Response('data: ' + JSON.stringify(result) + '\n\n', { headers: { 'content-type': 'text/event-stream' } });
  });
  vi.stubGlobal('fetch', upstream);
  try {
    const userProviders = { google_gemini: { apiKey: 'fixture-gemini-key', selectedModel: model } };
    const text = await streamChat(request('/api/ai/stream', { mode: 'chat', userProviders }));
    expect(await text.text()).toContain('"token":"Four legs."');
    const voice = await streamVoice(request('/api/voice/stream', {
      mode: 'online', userProviders, selectedModel: 'google_gemini:' + model,
    }));
    const reply = await voice.text();
    expect(reply).toContain('"fullReply":"Four legs."');
    expect(reply).not.toContain('Private thought');
    expect(upstream).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('puts a model that was just busy last, in the chat and in the voice', async () => {
  busyModels.forget();
  const asked: string[] = [];
  const reply = 'data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Four legs.' }] } }] }) + '\n\n';
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const model = /models\/([^:]+):/.exec(url)?.[1] ?? url;
    asked.push(model);
    return model === 'gemini-3.5-flash-lite'
      ? Response.json({ error: { message: 'overloaded' } }, { status: 503 })
      : new Response(reply, { headers: { 'content-type': 'text/event-stream' } });
  }));
  try {
    const userProviders = { google_gemini: { apiKey: 'fixture-busy-key' } };
    const first = await streamChat(request('/api/ai/stream', { mode: 'chat', userProviders }));
    expect(await first.text()).toContain('Trying Google Gemini (gemini-3.6-flash)');
    expect(asked.splice(0)).toEqual(['gemini-3.5-flash-lite', 'gemini-3.6-flash']);
    await (await streamChat(request('/api/ai/stream', { mode: 'chat', userProviders }))).text();
    await (await streamVoice(request('/api/voice/stream', { mode: 'online', userProviders }))).text();
    expect(asked).toEqual(['gemini-3.6-flash', 'gemini-3.6-flash']);
  } finally {
    vi.unstubAllGlobals();
    busyModels.forget();
  }
});

function request(route: string, body: Record<string, unknown>) {
  return new NextRequest('http://localhost' + route, {
    method: 'POST',
    body: JSON.stringify({ prompt: 'How many legs does a dog have?', ...body }),
    headers: { 'Content-Type': 'application/json' },
  });
}

function useOllamaFixture() {
  const upstream = vi.fn(async (url: string, options?: RequestInit) => {
    const { hostname, pathname } = new URL(url);
    if (pathname === '/api/tags') {
      return Response.json({ models: [{ name: 'qwen2.5:3b' }] });
    }
    const authorization = new Headers(options?.headers).get('authorization');
    if (hostname === 'ollama.com') {
      expect(authorization).toBe('Bearer ' + cloudKey);
      expect(options?.redirect).toBe('error');
      const { model, messages } = JSON.parse(String(options?.body));
      expect(model).toBe(cloudModel);
      if (messages.at(-1).content.startsWith('SUSI,')) {
        expect(messages[0]).toMatchObject({ role: 'system', content: expect.stringContaining('Hindi in Devanagari') });
      }
    } else {
      expect(hostname).toBe('127.0.0.1');
      expect(authorization).toBeNull();
      expect(JSON.parse(String(options?.body)).model).toBe('qwen2.5:3b');
    }
    return pathname === '/api/chat'
      ? new Response('{"message":{"content":"Four legs."},"done":true}\n')
      : new Response('data: {"choices":[{"delta":{"content":"Four legs."}}]}\n\n');
  });
  vi.stubGlobal('fetch', upstream);
  vi.stubEnv('OLLAMA_BASE_URL', 'http://127.0.0.1:11434');
  return upstream;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Ollama provider routing', () => {
  it('loads and suggests a live cloud model only after testing the submitted key', async () => {
    const fixture = vi.fn()
      .mockResolvedValueOnce(Response.json({ data: [{ id: 'another-model' }, { id: cloudModel }, { id: cloudModel }] }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'OK' } }] }));
    vi.stubGlobal('fetch', fixture);

    const response = await readModels(request('/api/providers/models', { provider: 'ollama_cloud', apiKey: cloudKey }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ models: [{ id: cloudModel }, { id: 'another-model' }], recommended: cloudModel, tested: cloudModel });
    expect(fixture.mock.calls.map(([url]) => url)).toEqual([
      'https://ollama.com/v1/models',
      'https://ollama.com/v1/chat/completions',
    ]);
    expect(new Headers(fixture.mock.calls[1][1].headers).get('authorization')).toBe('Bearer ' + cloudKey);
    expect(JSON.parse(fixture.mock.calls[1][1].body).model).toBe(cloudModel);
  });

  it('does not reveal the model picker data when inference rejects the key', async () => {
    const fixture = vi.fn()
      .mockResolvedValueOnce(Response.json({ data: [{ id: cloudModel }] }))
      .mockResolvedValueOnce(Response.json({ error: 'Upstream error' }, { status: 401 }));
    vi.stubGlobal('fetch', fixture);

    const response = await readModels(request('/api/providers/models', { provider: 'ollama_cloud', apiKey: cloudKey }));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Ollama Cloud refused this key. Check that it was copied completely and still exists.', reason: 'key' });
  });

  it('uses the fixed cloud endpoint for an explicitly selected model', async () => {
    const fixture = useOllamaFixture();
    const response = await streamChat(request('/api/ai/stream', {
      selectedModel: 'ollama_cloud:' + cloudModel,
      userProviders: { ollama_cloud: { apiKey: cloudKey, baseUrl: 'https://example.test/v1' } },
    }));
    expect(await response.text()).toContain('Four legs.');
    expect(fixture.mock.calls.map(([url]) => url)).toEqual(['https://ollama.com/v1/chat/completions']);
  });

  it('rejects cloud requests without a key before contacting the provider', async () => {
    const fixture = useOllamaFixture();
    const response = await streamChat(request('/api/ai/stream', { selectedModel: 'ollama_cloud:' + cloudModel }));
    expect(await response.text()).toContain('Add an Ollama Cloud API key');
    expect(fixture).not.toHaveBeenCalled();
  });

  it('uses the configured cloud key for online responses and keeps offline voice local', async () => {
    const fixture = useOllamaFixture();
    const userProviders = { ollama_cloud: { apiKey: cloudKey, selectedModel: cloudModel } };
    const online = await streamVoice(request('/api/voice/stream', {
      mode: 'online', userProviders, language: 'hi-IN', prompt: 'SUSI, ek dost ki tarah short reply do.',
    }));
    expect(await online.text()).toContain('"sourceProvider":"cloud_api"');
    expect(fixture.mock.calls.map(([url]) => url)).toEqual(['https://ollama.com/v1/chat/completions']);

    fixture.mockClear();
    const offline = await streamVoice(request('/api/voice/stream', { mode: 'offline', userProviders }));
    expect(await offline.text()).toContain('"sourceProvider":"ollama"');
    expect(fixture.mock.calls.map(([url]) => url)).toEqual([
      'http://127.0.0.1:11434/api/tags',
      'http://127.0.0.1:11434/api/chat',
    ]);
  });
});
