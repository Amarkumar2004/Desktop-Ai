import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyProvider } from '../providerVerification';

const apiKey = 'fixture-submitted-key';
const model = 'fixture-model';
const reply = { choices: [{ message: { content: 'OK' } }] };
const googleReply = { candidates: [{ content: { parts: [{ text: 'OK' }] } }] };
const anthropicReply = { content: [{ type: 'text', text: 'OK' }] };
const signal = new AbortController().signal;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('provider key verification', () => {
  it.each([
    ['google_gemini', 'https://generativelanguage.googleapis.com/v1beta/models/fixture-model:generateContent', 'x-goog-api-key', googleReply],
    ['vertex_ai', 'https://aiplatform.googleapis.com/v1/publishers/google/models/fixture-model:generateContent', 'x-goog-api-key', googleReply],
    ['anthropic', 'https://api.anthropic.com/v1/messages', 'x-api-key', anthropicReply],
    ['openai', 'https://api.openai.com/v1/chat/completions', 'authorization', reply],
    ['ollama_cloud', 'https://ollama.com/v1/chat/completions', 'authorization', reply],
    ['groq', 'https://api.groq.com/openai/v1/chat/completions', 'authorization', reply],
    ['openrouter', 'https://openrouter.ai/api/v1/chat/completions', 'authorization', reply],
    ['huggingface', 'https://router.huggingface.co/v1/chat/completions', 'authorization', reply],
  ] as const)('tests %s using only the submitted key at its provider endpoint', async (provider, url, header, response) => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json(response));
    vi.stubGlobal('fetch', fetchMock);
    const result = await verifyProvider({ provider, apiKey, model, baseUrl: 'https://example.test/v1' }, signal);
    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [actualUrl, options] = fetchMock.mock.calls[0];
    expect(actualUrl).toBe(url);
    expect(options.redirect).toBe('error');
    expect(new Headers(options.headers).get(header)).toBe(header === 'authorization' ? 'Bearer ' + apiKey : apiKey);
  });

  it('rejects an invalid Gemini key without trying a configured server key or exposing upstream details', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'fixture-server-key');
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      error: { message: 'Rejected ' + apiKey, details: [{ reason: 'API_KEY_INVALID' }] },
    }, { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await verifyProvider({ provider: 'google_gemini', apiKey, model }, signal);
    expect(result).toMatchObject({ ok: false, status: 401, needsAttention: true });
    expect(JSON.stringify(result)).not.toContain(apiKey);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('x-goog-api-key')).toBe(apiKey);
  });

  it('treats quota and empty success responses as test failures without labelling the key as invalid', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({}, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '' } }] }));
    vi.stubGlobal('fetch', fetchMock);
    const input = { provider: 'ollama_cloud' as const, apiKey, model };
    expect(await verifyProvider(input, signal)).toMatchObject({ ok: false, status: 429, needsAttention: false });
    expect(await verifyProvider(input, signal)).toMatchObject({ ok: false, status: 502, needsAttention: false });
  });

  it('says that the account has no credit instead of blaming the key', async () => {
    const answers: Array<['openai' | 'anthropic' | 'deepseek', number, unknown]> = [
      ['openai', 429, { error: { message: 'You exceeded your current quota', type: 'insufficient_quota', code: 'insufficient_quota' } }],
      ['anthropic', 400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }],
      ['deepseek', 402, { error: { message: 'Insufficient Balance' } }],
    ];
    for (const [provider, status, body] of answers) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(body, { status })));
      const result = await verifyProvider({ provider, apiKey, model }, signal);
      expect(result).toMatchObject({ ok: false, status: 402, reason: 'credit', error: expect.stringContaining('no credit') });
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(answers[0][2], { status: 429 })));
    expect(await verifyProvider({ provider: 'openai', apiKey, model }, signal)).toMatchObject({ error: expect.stringContaining('ChatGPT subscription') });
  });

  it('tells a wrong model from a wrong key', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: { message: 'The model `x` does not exist' } }, { status: 404 })));
    expect(await verifyProvider({ provider: 'groq', apiKey, model }, signal)).toMatchObject({ ok: false, reason: 'model' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: { message: 'Invalid API Key' } }, { status: 401 })));
    expect(await verifyProvider({ provider: 'groq', apiKey, model }, signal)).toMatchObject({ ok: false, reason: 'key', status: 401 });
  });

  it('accepts a model that used up its room for thinking', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ choices: [{ message: { content: '' }, finish_reason: 'length' }] })));
    expect(await verifyProvider({ provider: 'nvidia', apiKey, model }, signal)).toEqual({ ok: true });
  });

  it('sends an own address nowhere on a shared server', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('SUSI_MANAGED_DESKTOP', '');
    for (const provider of ['custom_openai', 'freellmapi'] as const) {
      expect(await verifyProvider({ provider, apiKey, model, baseUrl: 'http://localhost:3001/v1' }, signal)).toMatchObject({ ok: false, reason: 'address' });
    }
    vi.stubEnv('SUSI_MANAGED_DESKTOP', '1');
    for (const baseUrl of ['http://example.test/v1', 'https://user:pass@example.test/v1', 'http://169.254.169.254/latest', 'https://metadata.google.internal/v1', 'file:///C:/x', 'ftp://example.test', 'nonsense']) {
      expect(await verifyProvider({ provider: 'custom_openai', apiKey, model, baseUrl }, signal)).toMatchObject({ ok: false, reason: 'address' });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a service on the internet that accepts any key', async () => {
    vi.stubEnv('SUSI_MANAGED_DESKTOP', '1');
    const fetchMock = vi.fn().mockResolvedValue(Response.json(reply));
    vi.stubGlobal('fetch', fetchMock);
    const result = await verifyProvider({ provider: 'custom_openai', apiKey, model, baseUrl: 'https://example.test/v1' }, signal);
    expect(result).toMatchObject({ ok: false, status: 400, needsAttention: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('authorization')).not.toBe('Bearer ' + apiKey);
  });

  it('sends the key to an unknown service only after it refused a wrong one', async () => {
    vi.stubEnv('SUSI_MANAGED_DESKTOP', '1');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(Response.json(reply));
    vi.stubGlobal('fetch', fetchMock);
    expect(await verifyProvider({ provider: 'custom_openai', apiKey, model, baseUrl: 'https://example.test/v1' }, signal)).toEqual({ ok: true });
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('authorization')).toMatch(/^Bearer susi-invalid-/);
    expect(new Headers(fetchMock.mock.calls[1][1].headers).get('authorization')).toBe('Bearer ' + apiKey);
  });

  it('works with programs on this computer, on any port', async () => {
    vi.stubEnv('SUSI_MANAGED_DESKTOP', '1');
    const fetchMock = vi.fn(async (...call: [string, RequestInit]) => { void call; return Response.json(reply); });
    vi.stubGlobal('fetch', fetchMock);
    expect(await verifyProvider({ provider: 'freellmapi', apiKey, model: 'auto' }, signal)).toEqual({ ok: true });
    expect(await verifyProvider({ provider: 'freellmapi', apiKey, model: 'auto', baseUrl: 'http://127.0.0.1:4100/v1/' }, signal)).toEqual({ ok: true });
    expect(await verifyProvider({ provider: 'custom_openai', apiKey, model, baseUrl: 'http://localhost:1234/v1' }, signal)).toEqual({ ok: true });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://localhost:31415/v1/chat/completions',
      'http://127.0.0.1:4100/v1/chat/completions',
      'http://localhost:1234/v1/chat/completions',
    ]);
  });

  it('says that FreeLLMAPI has to be started', async () => {
    vi.stubEnv('SUSI_MANAGED_DESKTOP', '1');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    expect(await verifyProvider({ provider: 'freellmapi', apiKey, model: 'auto' }, signal))
      .toMatchObject({ ok: false, reason: 'unreachable', error: 'FreeLLMAPI is not running on this computer. Start it and try again.' });
    expect(await verifyProvider({ provider: 'groq', apiKey, model }, signal))
      .toMatchObject({ ok: false, reason: 'unreachable', error: expect.stringContaining('internet connection') });
  });
});
