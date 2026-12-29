import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/voice/tts/route';
import { forgetRefusals, wavFile } from '@/backend/services/speech';
import { AudioQueue } from '../AudioQueue';

vi.mock('@/lib/security/voiceApiAuth', () => ({ authorizeVoiceRequest: async () => null }));

const net = vi.fn<typeof fetch>();
const samples = Buffer.from([1, 0, 2, 0, 3, 0]);
const google = () => Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/l16; rate=24000; channels=1', data: samples.toString('base64') } }] } }] });
const refuse = (status: number) => () => Promise.resolve(new Response('no', { status }));
const say = (body: unknown) => POST(new NextRequest('http://localhost:3000/api/voice/tts', { method: 'POST', body: JSON.stringify(body) }));
const asked = () => net.mock.calls.map(([url]) => String(url).split('/').at(-1)!.replace(/:.*/, ''));

beforeEach(() => {
  forgetRefusals();
  net.mockReset();
  vi.stubGlobal('fetch', net);
  for (const name of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ELEVENLABS_API_KEY', 'ELEVENLABS_VOICE_ID']) vi.stubEnv(name, '');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('/api/voice/tts', () => {
  it('speaks with the chosen Google voice and the key of the user', async () => {
    net.mockImplementation(async () => google());
    const response = await say({ text: ' नमस्ते ', voice: 'Achird', apiKey: 'own-key' });
    expect(response.headers.get('content-type')).toBe('audio/wav');
    const file = Buffer.from(await response.arrayBuffer());
    expect([file.toString('latin1', 0, 4), file.readUInt32LE(24), file.length]).toEqual(['RIFF', 24_000, 44 + samples.length]);

    const [, init] = net.mock.calls[0];
    expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('own-key');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      contents: [{ parts: [{ text: 'नमस्ते' }] }],
      generationConfig: { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Achird' } } } },
    });
  });

  it('goes on to the next service, and does not ask again where the limit is used up', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'gemini-key');
    vi.stubEnv('ELEVENLABS_API_KEY', 'eleven-key');
    vi.stubEnv('ELEVENLABS_VOICE_ID', 'libraryVoice1');
    net.mockImplementation((url) => {
      const to = String(url);
      if (to.includes('lite')) return refuse(429)();
      if (to.includes('flash-tts')) return refuse(503)();
      if (to.includes('libraryVoice1')) return refuse(402)();
      return Promise.resolve(new Response(new Uint8Array([1, 2]), { status: 200 }));
    });
    const first = await say({ text: 'One' });
    expect(first.headers.get('content-type')).toBe('audio/mpeg');
    expect(asked()).toEqual(['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts', 'libraryVoice1', 'EXAVITQu4vr4xnSDxMaL']);
    net.mockClear();
    await say({ text: 'Two' });
    // A server that was only busy gets another chance.
    expect(asked()).toEqual(['gemini-3.8-flash-tts', 'EXAVITQu4vr4xnSDxMaL']);
  });

  it('speaks through the user\'s FreeLLMAPI when there is no Google key', async () => {
    vi.stubEnv('SUSI_MANAGED_DESKTOP', '1');
    net.mockImplementation(async (_url, init) => JSON.parse(String(init?.body)).model.includes('lite')
      ? new Response('unknown model', { status: 400 })
      : new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/wav' } }));
    const response = await say({ text: 'नमस्ते', voice: 'Leda', freellmapi: 'own-free-key', freellmapiAddress: 'http://127.0.0.1:31415/v1' });
    expect(response.headers.get('content-type')).toBe('audio/wav');
    expect((await response.arrayBuffer()).byteLength).toBe(3);
    const [url, init] = net.mock.calls.at(-1)!;
    expect(String(url)).toBe('http://127.0.0.1:31415/v1/audio/speech');
    expect(JSON.parse(String(init?.body))).toMatchObject({ input: 'नमस्ते', voice: 'Leda' });
  });

  it('leaves the text to the browser when nobody can speak it', async () => {
    expect(await (await say({ text: 'Hello' })).json()).toMatchObject({ fallback: true });
    expect(net).not.toHaveBeenCalled();
    net.mockRejectedValue(new TypeError('fetch failed'));
    expect(await (await say({ text: 'Hello', apiKey: 'own-key' })).json()).toMatchObject({ fallback: true });
  });

  it('refuses a request without a text', async () => {
    for (const body of [{ text: '  ' }, {}, { text: 'x'.repeat(5_001) }, { text: 'x', voiceId: '../../v1/user' }]) expect((await say(body)).status).toBe(400);
    expect((await POST(new NextRequest('http://localhost:3000/api/voice/tts', { method: 'POST', body: '{' }))).status).toBe(400);
  });
});

it('writes a complete sound file', () => {
  const file = Buffer.from(wavFile(samples, 16_000));
  expect(file.readUInt32LE(4)).toBe(36 + samples.length);
  expect(file.readUInt32LE(28)).toBe(32_000);
  expect(file.subarray(44)).toEqual(samples);
});

it('makes the next phrase while this one is heard, but not all of them', async () => {
  let finish = () => {};
  vi.stubGlobal('window', { AudioContext: class {
    state = 'running';
    decodeAudioData(_buffer: ArrayBuffer, done: (sound: object) => void) { done({}); }
    createBufferSource() { const source = { connect() {}, start() {}, onended: () => {} }; finish = () => source.onended(); return source; }
  } });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const queue = new AudioQueue();
  const made: string[] = [];
  for (const id of ['one', 'two', 'three']) queue.enqueue({ id, text: id, synthesizer: async () => { made.push(id); return new ArrayBuffer(8); } });
  await vi.waitFor(() => expect(made).toEqual(['one', 'two']));
  finish();
  await vi.waitFor(() => expect(made).toEqual(['one', 'two', 'three']));
});
