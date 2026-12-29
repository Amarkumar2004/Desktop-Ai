import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OWN_VOICE_PROBLEMS, type OwnVoice } from '../ownVoice';
import { OwnSpeech } from '../ownSpeech';

const net = vi.hoisted(() => ({ ask: vi.fn<(path: string, init: RequestInit) => Promise<Response>>() }));
vi.mock('@/lib/security/desktopAuthClient', () => ({ fetchWithDesktopAuth: net.ask }));

const voice: OwnVoice = { key: 'made-up-key', id: 'agent_1', voiceId: 'voice1', name: 'Meera', agent: 'Support', female: true, model: 'eleven_v4_turbo', settings: { speed: 1.1 } };
const sound = (...pieces: number[][]) => new Response(new ReadableStream<Uint8Array>({
  start(controller) {
    for (const piece of pieces) controller.enqueue(new Uint8Array(piece));
    controller.close();
  },
}), { headers: { 'content-type': 'audio/pcm;rate=24000' } });
const refused = (problem: string) => Response.json({ fallback: true }, { headers: { 'X-Own-Voice': problem } });

const onProblem = vi.fn();
let own: OwnSpeech;
const listen = async (signal = new AbortController().signal) => {
  const heard: number[] = [];
  for await (const samples of own.speak('नमस्ते', signal)) heard.push(...samples);
  return heard;
};

beforeEach(() => {
  vi.useFakeTimers();
  net.ask.mockReset();
  onProblem.mockReset();
  own = new OwnSpeech(onProblem);
  own.use(voice);
});
afterEach(() => vi.useRealTimers());

describe('OwnSpeech', () => {
  it('sends only what is needed to speak, and puts samples together that were split on the way', async () => {
    net.ask.mockResolvedValue(sound([1], [0, 2, 0, 255], [], [255, 9]));
    expect(await listen()).toEqual([1, 2, -1]);
    const [path, init] = net.ask.mock.calls[0];
    expect(path).toBe('/api/voice/tts');
    expect(JSON.parse(String(init.body))).toEqual({ text: 'नमस्ते', own: { key: 'made-up-key', voiceId: 'voice1', model: 'eleven_v4_turbo', settings: { speed: 1.1 } }, live: true });
  });

  it('hands on long sound before all of it has come', async () => {
    let send: ReadableStreamDefaultController<Uint8Array>;
    net.ask.mockResolvedValue(new Response(new ReadableStream<Uint8Array>({ start(controller) { send = controller; } }), { headers: { 'content-type': 'audio/pcm;rate=24000' } }));
    const pieces = own.speak('नमस्ते', new AbortController().signal);
    const first = pieces.next();
    await vi.advanceTimersByTimeAsync(0);
    send!.enqueue(new Uint8Array(3_001));
    expect((await first).value).toHaveLength(1_500);
    send!.enqueue(new Uint8Array([7]));
    send!.close();
    expect((await pieces.next()).value).toEqual(Int16Array.of(7 * 256));
    expect((await pieces.next()).done).toBe(true);
  });

  it('rests after a failure and says once why', async () => {
    net.ask.mockImplementation(async () => refused('credits'));
    await expect(listen()).rejects.toThrow();
    expect(own.ready).toBeNull();
    expect(onProblem).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(OWN_VOICE_PROBLEMS.credits));
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(own.ready).toBeNull();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(own.ready).toBe(voice);
    await expect(listen()).rejects.toThrow();
    expect(onProblem).toHaveBeenCalledTimes(1);
  });

  it('is soon asked again when ElevenLabs was only busy', async () => {
    net.ask.mockImplementation(async () => refused('busy'));
    await expect(listen()).rejects.toThrow();
    expect(own.ready).toBeNull();
    await vi.advanceTimersByTimeAsync(30_000);
    net.ask.mockImplementation(async () => sound([1, 0]));
    expect(await listen()).toEqual([1]);
    // It worked in between, so the next failure is news again.
    net.ask.mockImplementation(async () => refused('busy'));
    await expect(listen()).rejects.toThrow();
    expect(onProblem).toHaveBeenCalledTimes(2);
  });

  it('counts an answer without sound, a lost connection and a long silence as busy', async () => {
    for (const answer of [
      async () => sound(),
      async () => new Response('no', { status: 502 }),
      async () => { throw new TypeError('fetch failed'); },
      (_path: string, { signal }: RequestInit) => new Promise<Response>((_resolve, reject) => { signal!.addEventListener('abort', () => reject(new Error('aborted'))); }),
    ]) {
      own = new OwnSpeech(onProblem);
      own.use(voice);
      net.ask.mockImplementation(answer);
      const heard = expect(listen()).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(6_000);
      await heard;
      expect(own.ready).toBeNull();
      expect(onProblem).toHaveBeenLastCalledWith(expect.stringContaining(OWN_VOICE_PROBLEMS.busy));
    }
  });

  it('does not count it as a failure when the user interrupts', async () => {
    const user = new AbortController();
    net.ask.mockImplementation((_path, { signal }) => new Promise((_resolve, reject) => { signal!.addEventListener('abort', () => reject(new Error('aborted'))); }));
    const heard = expect(listen(user.signal)).rejects.toThrow();
    user.abort();
    await heard;
    expect(own.ready).toBe(voice);
    expect(onProblem).not.toHaveBeenCalled();
  });

  it('uses a new voice at once, and none after it was removed', async () => {
    net.ask.mockImplementation(async () => refused('key'));
    await expect(listen()).rejects.toThrow();
    own.use(voice);
    expect(own.ready).toBeNull();
    const other = { ...voice, key: 'another-key' };
    own.use(other);
    expect(own.ready).toBe(other);
    own.use(null);
    expect(own.ready).toBeNull();
  });
});
