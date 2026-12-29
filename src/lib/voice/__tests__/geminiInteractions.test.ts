import { describe, it, expect, vi } from 'vitest';
import { POST } from '@/app/api/voice/stream/route';
import { NextRequest } from 'next/server';

vi.mock('@/lib/security/agentApiAuth', () => ({
  resolveApiCaller: vi.fn(async () => ({ type: 'desktop_session', id: 'test-session', supabaseCtx: null })),
}));

describe('Gemini Interactions API Route & Ollama Fallback', () => {
  const answer = (text: string) => new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
  const online = (userProviders: object, selectedModel = 'auto') => new NextRequest('http://localhost:3000/api/voice/stream', {
    method: 'POST',
    body: JSON.stringify({ prompt: 'Namaste', mode: 'online', userProviders, selectedModel }),
  });

  it('takes the fast model for speech and moves on when it is overloaded', async () => {
    const key = 'test-voice-gemini-key';
    const models: string[] = [];
    const fetchGemini = vi.fn(async (url: string, options: RequestInit) => {
      expect(url).not.toContain(key);
      expect(new Headers(options.headers).get('x-goog-api-key')).toBe(key);
      models.push(/models\/([^:]+):/.exec(url)?.[1] ?? '');
      return models.length === 1 ? new Response(null, { status: 503 }) : answer('Online voice reply');
    });
    vi.stubEnv('GEMINI_MODEL', '');
    vi.stubGlobal('fetch', fetchGemini);
    try {
      const stream = await (await POST(online({ google_gemini: { apiKey: key } }))).text();
      expect(stream).toContain('"sourceProvider":"gemini"');
      expect(stream).toContain('Online voice reply');
      expect(models).toEqual(['gemini-3.5-flash-lite', 'gemini-3.6-flash']);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it('asks the next model when an answer cannot be understood, and never reads code aloud', async () => {
    const answers = ['{"mood": "good"}', '{"name": "look_up", "arguments": {"kind": "news"}}'];
    vi.stubGlobal('fetch', vi.fn(async () => answer(answers.shift() ?? '')));
    try {
      const request = new NextRequest('http://localhost:3000/api/voice/stream', {
        method: 'POST', body: JSON.stringify({ prompt: 'Aaj ki khabar', mode: 'online', functions: true, userProviders: { google_gemini: { apiKey: 'test-unclear-answers' } } }),
      });
      const stream = await (await POST(request)).text();
      expect(answers).toEqual([]);
      expect(stream).not.toContain('event: token');
      expect(stream).toContain('event: calls\ndata: {"said":"","calls":[{"name":"look_up","args":{"kind":"news"}}]}');
      expect(stream).not.toContain('event: error');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('answers with any other connected service too', async () => {
    const fetchGroq = vi.fn(async (...call: [string, RequestInit]) => {
      void call;
      return new Response('data: {"choices":[{"delta":{"content":"Namaste ji"}}]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    });
    vi.stubGlobal('fetch', fetchGroq);
    try {
      const stream = await (await POST(online({ groq: { apiKey: 'test-groq-key', selectedModel: 'my-model' } }, 'groq:my-model'))).text();
      expect(stream).toContain('"fullReply":"Namaste ji"');
      expect(stream).toContain('Groq (my-model)');
      expect(fetchGroq.mock.calls.map(([url]) => url)).toEqual(['https://api.groq.com/openai/v1/chat/completions']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('never contacts local Ollama in online mode and says why there is no answer', async () => {
    const hosts: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      hosts.push(new URL(url).hostname);
      return new Response(null, { status: 429 });
    }));
    try {
      const stream = await (await POST(online({ google_gemini: { apiKey: 'test-voice-gemini-key' } }, 'google_gemini:gemini-4-hydrogen'))).text();
      expect(stream).toContain('The online provider is unavailable. The limit at Google Gemini is reached for now.');
      expect(new Set(hosts)).toEqual(new Set(['generativelanguage.googleapis.com']));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps offline conversation on loopback and streams a real Ollama reply', async () => {
    const fetchLocal = vi.fn(async (url: string) => {
      if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: 'qwen2.5:3b' }] });
      if (url.endsWith('/api/chat')) {
        return new Response('{"message":{"content":"Namaste"},"done":true}\n');
      }
      throw new Error('Unexpected network request');
    });
    vi.stubGlobal('fetch', fetchLocal);
    try {
      const req = new NextRequest('http://localhost:3000/api/voice/stream', {
        method: 'POST',
        body: JSON.stringify({ prompt: 'Namaste', mode: 'offline', apiKey: 'unused-test-key' }),
      });
      const res = await POST(req);
      const stream = await res.text();
      expect(res.status).toBe(200);
      expect(stream).toContain('event: metadata');
      expect(stream).toContain('event: done');
      expect(stream).toContain('"sourceProvider":"ollama"');
      expect(stream).toContain('Namaste');
      expect(fetchLocal).toHaveBeenCalledTimes(2);
      expect(fetchLocal.mock.calls.every(([url]) => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows a provider error when Ollama is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Ollama stopped')));
    try {
      const req = new NextRequest('http://localhost:3000/api/voice/stream', {
        method: 'POST',
        body: JSON.stringify({ prompt: 'Namaste', mode: 'offline' }),
      });
      const res = await POST(req);
      const stream = await res.text();
      expect(stream).toContain('event: error');
      expect(stream).toContain('Ollama is unavailable');
      expect(stream).not.toContain('event: token');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('correctly detects OPEN_APP action for "open chrome"', async () => {
    const req = new NextRequest('http://localhost:3000/api/voice/stream', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'open chrome' }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const reader = res.body?.getReader();
    expect(reader).toBeDefined();

    if (reader) {
      const decoder = new TextDecoder();
      let streamData = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        streamData += decoder.decode(value);
      }

      expect(streamData).toContain('OPEN_APP');
      expect(streamData).toContain('chrome');
    }
  });

  it('correctly detects OPEN_APP action for "open application"', async () => {
    const req = new NextRequest('http://localhost:3000/api/voice/stream', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'open application' }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const reader = res.body?.getReader();
    expect(reader).toBeDefined();

    if (reader) {
      const decoder = new TextDecoder();
      let streamData = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        streamData += decoder.decode(value);
      }

      expect(streamData).toContain('OPEN_APP');
      expect(streamData).toContain('chrome');
    }
  });

  it('correctly detects OPEN_APP action for "kholo notepad"', async () => {
    const req = new NextRequest('http://localhost:3000/api/voice/stream', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'kholo notepad' }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const reader = res.body?.getReader();
    expect(reader).toBeDefined();

    if (reader) {
      const decoder = new TextDecoder();
      let streamData = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        streamData += decoder.decode(value);
      }

      expect(streamData).toContain('OPEN_APP');
      expect(streamData).toContain('notepad');
    }
  });

  it('correctly detects multiple actions for "open chrome and notepad"', async () => {
    const req = new NextRequest('http://localhost:3000/api/voice/stream', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'open chrome and notepad' }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const reader = res.body?.getReader();
    expect(reader).toBeDefined();

    if (reader) {
      const decoder = new TextDecoder();
      let streamData = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        streamData += decoder.decode(value);
      }

      expect(streamData).toContain('OPEN_APP');
      expect(streamData).toContain('chrome');
      expect(streamData).toContain('notepad');
      expect(streamData).toContain('"actions":[');
    }
  });

  it('correctly detects multiple actions for "screenshot lo aur desktop dikhao"', async () => {
    const req = new NextRequest('http://localhost:3000/api/voice/stream', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'screenshot lo aur desktop dikhao' }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const reader = res.body?.getReader();
    expect(reader).toBeDefined();

    if (reader) {
      const decoder = new TextDecoder();
      let streamData = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        streamData += decoder.decode(value);
      }

      expect(streamData).toContain('TAKE_SCREENSHOT');
      expect(streamData).toContain('WINDOW_CONTROL');
    }
  });
});
