import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as check } from '@/app/api/voice/elevenlabs/route';
import { POST as speak } from '@/app/api/voice/tts/route';
import { forgetVoiceRefusals } from '@/backend/services/elevenLabs';
import { forgetRefusals } from '@/backend/services/speech';
import { OWN_VOICE_PROBLEMS } from '../ownVoice';

const access = vi.hoisted(() => ({ denied: null as Response | null }));
vi.mock('@/lib/security/voiceApiAuth', () => ({ authorizeVoiceRequest: async () => access.denied }));

const key = `sk_${'0a1b2c3d'.repeat(6)}`;
const woman = '21m00Tcm4TlvDq8ikWAM';
const man = 'pNInz6obpgDQGcFmaJgB';
const agent = 'agent_01jx4n5p6q7r8s9t0v1w2x3y4z';

/** A small ElevenLabs. Each test can answer single requests differently. */
type Answer = Response | undefined;
let special: (path: string, body: Record<string, unknown>) => Answer | Promise<Answer>;
const refuse = (status: number, code?: string, older = false) => Response.json(code ? { detail: { [older ? 'status' : 'code']: code, message: 'No.' } } : 'no', { status });
const net = vi.fn<typeof fetch>(async (url, init) => {
  const { origin, pathname } = new URL(String(url));
  if (origin !== 'https://api.elevenlabs.io') return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/l16; rate=24000', data: 'AQACAA==' } }] } }] });
  const path = pathname.replace('/v1/', '');
  const answer = await special(path, init?.body ? JSON.parse(String(init.body)) : {});
  if (answer) return answer;
  if (path === `voices/${woman}`) return Response.json({ voice_id: woman, name: 'Meera', labels: { gender: 'female' } });
  if (path === `voices/${man}`) return Response.json({ voice_id: man, name: 'Arjun', labels: { gender: 'Male' } });
  if (path === `convai/agents/${agent}`) {
    return Response.json({ name: 'Support', conversation_config: { agent: { language: 'hi' }, tts: { voice_id: man, model_id: 'eleven_v3_conversational', stability: 0.4, similarity_boost: 7, speed: 1.1 } } });
  }
  if (path.startsWith('text-to-speech/')) return new Response(new Uint8Array([1, 2, 3, 4]), { headers: { 'content-type': 'audio/mpeg' } });
  return refuse(404, path.startsWith('voices') ? 'voice_not_found' : 'agent_not_found');
});
const asked = () => net.mock.calls.map(([url]) => new URL(String(url)).pathname.replace('/v1/', ''));
const spoken = () => net.mock.calls.filter(([url]) => String(url).includes('/text-to-speech/')).map(([, init]) => JSON.parse(String(init?.body)));

const post = (route: typeof check, body: unknown) => route(new NextRequest('http://localhost:3000/api/voice', { method: 'POST', body: JSON.stringify(body) }));
const find = async (id: string, more = {}) => (await post(check, { key, id, ...more })).json();

beforeEach(() => {
  access.denied = null;
  special = () => undefined;
  forgetVoiceRefusals();
  forgetRefusals();
  net.mockClear();
  vi.stubGlobal('fetch', net);
  for (const name of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ELEVENLABS_API_KEY', 'ELEVENLABS_VOICE_ID']) vi.stubEnv(name, '');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('/api/voice/elevenlabs', () => {
  it('finds a voice by its ID and has it say a sentence in the language of the user', async () => {
    expect(await find(woman)).toEqual({ voice: { id: woman, voiceId: woman, name: 'Meera', female: true, model: 'eleven_v4_turbo' }, sample: 'AQIDBA==' });
    expect(asked()).toEqual([`voices/${woman}`, `text-to-speech/${woman}/stream`]);
    for (const [url, init] of net.mock.calls) {
      expect(new Headers(init?.headers).get('xi-api-key')).toBe(key);
      expect(String(url)).not.toContain(key);
    }
    expect(spoken()[0]).toEqual({ text: expect.stringContaining('मैं सूसी हूँ'), model_id: 'eleven_v4_turbo', language_code: 'hi' });
    expect(await find(man, { language: 'en-IN' })).toMatchObject({ voice: { name: 'Arjun', female: false } });
    expect(spoken()[1]).toEqual({ text: expect.stringContaining('I am Susi'), model_id: 'eleven_v4_turbo' });
  });

  it('takes the voice of an agent as it is set there', async () => {
    expect(await find(agent)).toMatchObject({
      voice: { id: agent, voiceId: man, name: 'Arjun', female: false, agent: 'Support', model: 'eleven_v3_conversational', settings: { stability: 0.4, speed: 1.1 } },
    });
    expect(asked()).toEqual([`convai/agents/${agent}`, `voices/${man}`, `text-to-speech/${man}/stream`]);
    // A value that ElevenLabs would refuse is left out.
    expect(spoken()[0].voice_settings).toEqual({ stability: 0.4, speed: 1.1 });
  });

  it('does not take over a model that speaks only English, and finds agents with an older ID', async () => {
    const older = 'aB3dE6gH9jK2mN5pQ8sT';
    special = (path) => path === `convai/agents/${older}` ? Response.json({ name: 'Old', conversation_config: { tts: { voice_id: woman, model_id: 'eleven_flash_v2' } } }) : undefined;
    expect(await find(older)).toMatchObject({ voice: { voiceId: woman, agent: 'Old', model: 'eleven_v4_turbo' } });
    expect(asked().slice(0, 2)).toEqual([`voices/${older}`, `convai/agents/${older}`]);
  });

  it('is content with a key that may only speak', async () => {
    special = (path) => path.startsWith('voices/') ? refuse(403, 'insufficient_permissions') : undefined;
    expect(await find(woman)).toMatchObject({ voice: { voiceId: woman, name: 'Your ElevenLabs voice' } });
  });

  it('keeps the first model that can speak with the voice', async () => {
    special = (_path, { model_id, voice_settings }) => model_id === 'eleven_flash_v2_5' || !model_id ? undefined : refuse(voice_settings ? 400 : 403, voice_settings ? 'invalid_voice_settings' : 'model_access_denied');
    const { voice } = await find(agent);
    expect(voice).toMatchObject({ voiceId: man, model: 'eleven_flash_v2_5' });
    expect(voice).not.toHaveProperty('settings');
    expect(spoken().map(({ model_id, voice_settings }) => [model_id, Boolean(voice_settings)])).toEqual([
      ['eleven_v3_conversational', true], ['eleven_v3_conversational', false], ['eleven_v4_turbo', false], ['eleven_flash_v2_5', false],
    ]);
  });

  it('does not name the language where ElevenLabs refuses that', async () => {
    special = (_path, { model_id }) => model_id && model_id !== 'eleven_multilingual_v2' ? refuse(400, 'unsupported_model') : undefined;
    expect(await find(woman)).toMatchObject({ voice: { model: 'eleven_multilingual_v2' } });
    expect(spoken().at(-1)).toEqual({ text: expect.any(String), model_id: 'eleven_multilingual_v2' });
  });

  it.each([
    ['key', 401, 'invalid_api_key', false], ['key', 401, undefined, false],
    ['credits', 402, 'insufficient_credits', false], ['credits', 401, 'quota_exceeded', true],
    ['permission', 403, 'insufficient_permissions', false], ['permission', 401, 'missing_permissions', true],
    ['plan', 402, 'paid_plan_required', true], ['plan', 403, 'voice_access_denied', false], ['plan', 403, 'subscription_required', false],
    ['voice', 404, 'voice_not_found', false], ['voice', 400, 'invalid_voice_id', false],
    ['blocked', 401, 'detected_unusual_activity', true],
  ] as const)('says that it is the %s when speaking is refused with %i %s', async (problem, status, code, older) => {
    special = (path) => path.startsWith('text-to-speech/') ? refuse(status, code, older) : undefined;
    expect(await find(woman)).toEqual({ problem, message: OWN_VOICE_PROBLEMS[problem] });
    expect(spoken()).toHaveLength(1);
  });

  it('tries once more when ElevenLabs is busy, and says when it cannot be reached', async () => {
    let times = 0;
    special = (path) => path.startsWith('text-to-speech/') && !times++ ? refuse(429, 'concurrent_limit_exceeded') : undefined;
    expect(await find(woman)).toHaveProperty('voice');
    special = (path) => path.startsWith('text-to-speech/') ? refuse(503) : undefined;
    expect(await find(woman)).toMatchObject({ problem: 'busy' });
    special = () => { throw new TypeError('fetch failed'); };
    expect(await find(woman)).toMatchObject({ problem: 'offline' });
    special = (path) => path.startsWith('voices/') ? refuse(401, 'invalid_api_key') : undefined;
    expect(await find(woman)).toMatchObject({ problem: 'key' });
  });

  it('does not wait forever', async () => {
    vi.useFakeTimers();
    net.mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => { init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))); }));
    const answer = find(woman);
    await vi.advanceTimersByTimeAsync(8_100);
    expect(await answer).toMatchObject({ problem: 'busy' });
  });

  it('refuses strangers and everything that is no key or no ID', async () => {
    for (const body of [{}, { key, id: '../user' }, { key: 'short', id: woman }, { key: `${key}\r\nx: y`, id: woman }, { key, id: `${woman}/x` }]) expect((await post(check, body)).status, JSON.stringify(body)).toBe(400);
    access.denied = new Response(null, { status: 401 });
    expect((await post(check, { key, id: woman })).status).toBe(401);
    expect(net).not.toHaveBeenCalled();
  });
});

describe('/api/voice/tts with the voice of the user', () => {
  const own = { key, voiceId: woman, model: 'eleven_v4_turbo' };

  it('speaks with it before all others', async () => {
    const response = await post(speak, { text: 'नमस्ते', own, apiKey: 'gemini-key', voice: 'Leda' });
    expect(response.headers.get('content-type')).toBe('audio/mpeg');
    expect(response.headers.has('X-Own-Voice')).toBe(false);
    expect((await response.arrayBuffer()).byteLength).toBe(4);
    expect(asked()).toEqual([`text-to-speech/${woman}/stream`]);
    expect(String(net.mock.calls[0][0])).toContain('output_format=mp3_44100_128');
  });

  it('lets another voice speak when it cannot, and says why', async () => {
    special = () => refuse(402, 'insufficient_credits');
    const response = await post(speak, { text: 'नमस्ते', own, apiKey: 'gemini-key', voice: 'Leda' });
    expect([response.headers.get('content-type'), response.headers.get('X-Own-Voice')]).toEqual(['audio/wav', 'credits']);
    const silent = await post(speak, { text: 'नमस्ते', own });
    expect(silent.headers.get('X-Own-Voice')).toBe('credits');
    expect(await silent.json()).toMatchObject({ fallback: true });
  });

  it('lets another voice speak a sentence whose sound breaks off or does not end', async () => {
    vi.useFakeTimers();
    const wish = { text: 'नमस्ते', own, apiKey: 'gemini-key', voice: 'Leda' };
    special = () => new Response(new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array([1, 2])); controller.error(new Error('gone')); } }));
    const broken = await post(speak, wish);
    expect([broken.headers.get('content-type'), broken.headers.get('X-Own-Voice')]).toEqual(['audio/wav', 'busy']);
    special = () => new Response(new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array([1, 2])); } }));
    const endless = post(speak, wish);
    await vi.advanceTimersByTimeAsync(5_000);
    expect([(await endless).headers.get('content-type'), (await endless).headers.get('X-Own-Voice')]).toEqual(['audio/wav', 'busy']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not ask again for a model that was refused', async () => {
    special = (_path, { model_id }) => model_id === 'eleven_v4_turbo' ? refuse(403, 'model_access_denied') : undefined;
    for (let times = 0; times < 2; times++) expect((await post(speak, { text: 'Hello', own })).headers.get('content-type')).toBe('audio/mpeg');
    expect(spoken().map(({ model_id }) => model_id)).toEqual(['eleven_v4_turbo', 'eleven_flash_v2_5', 'eleven_flash_v2_5']);
  });

  it('hands on bare sound for the live talk while it is still being made', async () => {
    let more: ReadableStreamDefaultController<Uint8Array>;
    special = () => new Response(new ReadableStream<Uint8Array>({ start(controller) { more = controller; controller.enqueue(new Uint8Array([1, 0])); } }));
    const response = await post(speak, { text: 'नमस्ते', own, live: true });
    expect(response.headers.get('content-type')).toBe('audio/pcm;rate=24000');
    expect(String(net.mock.calls[0][0])).toContain('output_format=pcm_24000');
    const reader = response.body!.getReader();
    expect((await reader.read()).value).toEqual(new Uint8Array([1, 0]));
    more!.enqueue(new Uint8Array([2, 0]));
    more!.close();
    expect((await reader.read()).value).toEqual(new Uint8Array([2, 0]));
    expect((await reader.read()).done).toBe(true);
  });

  it('has no other voice speak in the live talk', async () => {
    special = () => refuse(401, 'invalid_api_key');
    const response = await post(speak, { text: 'नमस्ते', own, live: true, apiKey: 'gemini-key' });
    expect(response.headers.get('X-Own-Voice')).toBe('key');
    expect(await response.json()).toEqual({ fallback: true, message: OWN_VOICE_PROBLEMS.key });
    expect(net).toHaveBeenCalledTimes(1);
  });

  it('refuses a voice that is none', async () => {
    for (const wrong of [{ ...own, voiceId: '../user' }, { ...own, model: 'gpt' }, { ...own, key: '' }, { ...own, settings: { speed: 9 } }]) {
      expect((await post(speak, { text: 'x', own: wrong })).status).toBe(400);
    }
    expect(net).not.toHaveBeenCalled();
  });
});
