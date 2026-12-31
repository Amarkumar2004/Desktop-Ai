import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { POST } from '@/app/api/voice/stt/route';
import { NextRequest } from 'next/server';
import { forgetRefusals } from '@/backend/services/hearing';

vi.mock('@/lib/security/agentApiAuth', () => ({
  resolveApiCaller: vi.fn(async () => ({ type: 'desktop_session', id: 'test-session', supabaseCtx: null })),
}));

describe('/api/voice/stt Route Handler', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('returns status 400 when no audio payload is provided', async () => {
    const formData = new FormData();
    const req = new NextRequest('http://localhost:3000/api/voice/stt', {
      method: 'POST',
      body: formData,
    });

    const res = await POST(req);
    expect(res.status).toBe(400);

    const body = await res.json();
    expect(body.error).toContain('Audio file payload is required');
  });

  it('returns status 200 with fallback indicator when audio blob is provided', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Connection refused')));
    const formData = new FormData();
    const audioBlob = new Blob(['sample audio stream'], { type: 'audio/webm' });
    formData.append('audio', audioBlob, 'speech.webm');
    formData.append('language', 'hi-IN');
    formData.append('offline', 'true');

    const req = new NextRequest('http://localhost:3000/api/voice/stt', {
      method: 'POST',
      body: formData,
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.fallback).toBe(true);
    expect(body.text).toBe('');
    expect(body.desktopGuidance).toContain('In the mode Offline SUSI cannot understand speech');
  });

  it.each([
    [' Open YouTube. ', 'Open YouTube.', 'en-IN', 'en'],
    ['   ', '', 'en-IN', 'en'],
    ['[BLANK_AUDIO]', '', 'en-IN', 'en'],
    ['YouTube खोलो', 'YouTube खोलो', 'hi-IN', 'auto'],
  ])('handles local Whisper output %j', async (whisperText, expectedText, voiceLanguage, whisperLanguage) => {
    const fetchLocal = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ text: whisperText }));
    vi.stubGlobal('fetch', fetchLocal);
    const formData = new FormData();
    formData.set('audio', new Blob(['audio'], { type: 'audio/wav' }), 'speech.wav');
    formData.set('language', voiceLanguage);
    formData.set('offline', 'true');
    const response = await POST(new NextRequest('http://localhost:3000/api/voice/stt', {
      method: 'POST',
      body: formData,
    }));
    const body = await response.json();
    expect(body.text).toBe(expectedText);
    expect(body.desktopGuidance).toBeUndefined();
    expect(fetchLocal).toHaveBeenCalledTimes(1);
    expect(fetchLocal.mock.calls[0][0]).toMatch(/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])/);
    const whisperRequest = fetchLocal.mock.calls[0][1]?.body as FormData;
    expect(whisperRequest.get('language')).toBe(whisperLanguage);
    expect(whisperRequest.has('audio_ctx')).toBe(false);
  });

  it('rejects an unrelated-script transcript in Hindi/Hinglish mode before it becomes a command', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ text: '跟蹤' })));
    const form = new FormData();
    form.set('audio', new Blob(['audio'], { type: 'audio/wav' }), 'speech.wav');
    form.set('language', 'hi-IN');
    form.set('offline', 'true');
    const response = await POST(new NextRequest('http://localhost:3000/api/voice/stt', {
      method: 'POST', body: form,
    }));
    expect(await response.json()).toMatchObject({
      fallback: true,
      text: '',
      desktopGuidance: expect.stringContaining('Hindi or English'),
    });
  });
});

describe('hearing with a key', () => {
  beforeEach(() => {
    forgetRefusals();
    for (const name of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GROQ_API_KEY', 'OPENAI_API_KEY', 'WHISPER_BASE_URL']) vi.stubEnv(name, '');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const google = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-transcribe-1:generateContent';
  const groq = 'https://api.groq.com/openai/v1/audio/transcriptions';

  /** Answers for each service. A program on this computer is never there. */
  function services(answers: Record<string, () => Response>) {
    const upstream = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const answer = answers[String(url)];
      if (!answer) throw new Error(`nothing at ${url} ${init?.method}`);
      return answer();
    });
    vi.stubGlobal('fetch', upstream);
    return upstream;
  }

  async function hear(keys: Record<string, string>, fields: Record<string, string> = {}) {
    const form = new FormData();
    form.set('audio', new Blob(['audio'], { type: 'audio/wav' }), 'speech.wav');
    form.set('language', 'hi-IN');
    form.set('keys', JSON.stringify(keys));
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    const response = await POST(new NextRequest('http://localhost:3000/api/voice/stt', { method: 'POST', body: form }));
    return response.json();
  }

  const words = (text?: string) => () => Response.json({ candidates: [{ content: text ? { parts: [{ text }] } : {} }] });

  it('writes down mixed Hindi and English with the user\'s Gemini key', async () => {
    const upstream = services({ [google]: words('LEX को टास्क दो।') });
    const body = await hear({ google_gemini: 'own-google-key' });
    expect(body).toEqual({ text: 'LEX को टास्क दो।', source: 'google_gemini' });
    const [, init] = upstream.mock.calls[0];
    expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('own-google-key');
    const sent = JSON.parse(String(init?.body));
    expect(sent.contents[0].parts[0].inlineData).toEqual({ mimeType: 'audio/wav', data: Buffer.from('audio').toString('base64') });
    expect(sent.generationConfig.audioTranscriptionConfig).toMatchObject({ languageCodes: ['hi-IN', 'en-IN'], customVocabulary: expect.arrayContaining(['LEX']) });
  });

  it('goes on to Groq when Google is at its limit, and does not make the next sentence wait for Google', async () => {
    const upstream = services({ [google]: () => new Response('limit', { status: 429 }), [groq]: () => Response.json({ text: ' क्रोम खोलो ' }) });
    const keys = { google_gemini: 'own-google-key', groq: 'own-groq-key' };
    expect(await hear(keys)).toEqual({ text: 'क्रोम खोलो', source: 'groq' });
    const sent = upstream.mock.calls[1][1]?.body as FormData;
    expect(sent.get('language')).toBe('hi');
    expect(sent.get('model')).toBe('whisper-large-v3-turbo');
    await hear(keys);
    expect(upstream.mock.calls.map(([url]) => url)).toEqual([google, groq, groq]);
  });

  it('hears with nothing but the user\'s FreeLLMAPI', async () => {
    vi.stubEnv('SUSI_MANAGED_DESKTOP', '1');
    const own = 'http://127.0.0.1:31415/v1/audio/transcriptions';
    const upstream = services({ [own]: () => Response.json({ text: 'मौसम कैसा है' }) });
    const body = await hear({ freellmapi: 'own-free-key', freellmapiAddress: 'http://127.0.0.1:31415/v1' });
    expect(body).toEqual({ text: 'मौसम कैसा है', source: 'freellmapi' });
    const [, init] = upstream.mock.calls[0];
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer own-free-key');
    expect((init?.body as FormData).get('model')).toBe('auto');
  });

  it('believes a service that heard nobody', async () => {
    const upstream = services({ [google]: words() });
    expect(await hear({ google_gemini: 'own-google-key', groq: 'own-groq-key' })).toMatchObject({ text: '', fallback: true });
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('sends nothing to the internet when offline is chosen', async () => {
    const upstream = services({ [google]: words('hello') });
    expect((await hear({ google_gemini: 'own-google-key' }, { offline: 'true' })).text).toBe('');
    expect(upstream.mock.calls.every(([url]) => String(url).startsWith('http://127.0.0.1'))).toBe(true);
  });

  it('says what helps when nothing can hear', async () => {
    services({});
    expect((await hear({})).desktopGuidance).toContain('All of them are free');
    services({ [google]: () => new Response('busy', { status: 503 }) });
    expect((await hear({ google_gemini: 'own-google-key' })).desktopGuidance).toContain('did not answer');
  });
});
