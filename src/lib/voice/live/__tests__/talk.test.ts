import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toBase64 } from '../pcm';
import type { LiveAnswer } from '../shared';
import { LiveTalk, type TalkEvents } from '../talk';

class FakeSocket {
  readyState = 1;
  sent: Array<Record<string, unknown>> = [];
  closed = false;
  binaryType = '';
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string | ArrayBuffer }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;

  send(text: string) { this.sent.push(JSON.parse(text)); }
  close() { this.closed = true; this.readyState = 3; }
  get(message: object, asBytes = false) {
    const text = JSON.stringify(message);
    this.onmessage?.({ data: asBytes ? new TextEncoder().encode(text).buffer as ArrayBuffer : text });
  }
}

const TICKET: LiveAnswer = { ticket: { url: 'wss://example.test/live', model: 'gemini-test' } };

function setUp(answers: LiveAnswer[] = []) {
  const sockets: FakeSocket[] = [];
  const events: { [Name in keyof TalkEvents]: ReturnType<typeof vi.fn> } = {
    onSound: vi.fn(), onHeard: vi.fn(), onSaid: vi.fn(), onInterrupted: vi.fn(), onTurnEnd: vi.fn(),
    onCalls: vi.fn(), onCancelled: vi.fn(), onDropped: vi.fn(), onFailed: vi.fn(),
  };
  const ask = vi.fn<(handle?: string) => Promise<LiveAnswer>>(async () => answers.shift() ?? TICKET);
  const talk = new LiveTalk(ask, events as unknown as TalkEvents, () => {
    const socket = new FakeSocket();
    sockets.push(socket);
    queueMicrotask(() => socket.onopen?.());
    return socket as unknown as WebSocket;
  });
  const connect = async () => {
    await vi.advanceTimersByTimeAsync(0);
    sockets.at(-1)?.get({ setupComplete: {} }, true);
  };
  return { talk, sockets, events, ask, connect };
}

const piece = Int16Array.from([1, 2, 3]);
const audio = { realtimeInput: { audio: { data: toBase64(piece), mimeType: 'audio/pcm;rate=16000' } } };

describe('LiveTalk', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps what is said while the line is being opened', async () => {
    const { talk, sockets, connect } = setUp();
    talk.open();
    talk.hear(piece);
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets[0].sent).toEqual([{ setup: { model: 'models/gemini-test' } }]);
    await connect();
    expect(sockets[0].sent[1]).toEqual(audio);
    talk.hear(piece);
    expect(sockets[0].sent).toHaveLength(3);
  });

  it('hands over sound, words and calls', async () => {
    const { talk, sockets, events, connect } = setUp();
    talk.open();
    await connect();
    sockets[0].get({ serverContent: { interimInputTranscription: { text: 'नोट' } } });
    sockets[0].get({ serverContent: { inputTranscription: { text: 'नोटपैड खोलो' } } });
    sockets[0].get({ toolCall: { functionCalls: [{ id: 'a', name: 'use_pc', args: { steps: ['open app "Notepad"'] } }] } });
    const [call] = events.onCalls.mock.calls[0][0];
    expect(call).toMatchObject({ id: 'a', name: 'use_pc', args: { steps: ['open app "Notepad"'] } });
    expect(talk.answer(call, 'Done.', 'WHEN_IDLE')).toBe(true);
    expect(sockets[0].sent.at(-1)).toEqual({
      toolResponse: { functionResponses: [{ id: 'a', name: 'use_pc', response: { result: 'Done.' }, scheduling: 'WHEN_IDLE' }] },
    });
    sockets[0].get({
      serverContent: {
        modelTurn: { parts: [{ inlineData: { data: toBase64(piece), mimeType: 'audio/pcm;rate=24000' } }] },
        outputTranscription: { text: 'खोल दिया।' },
      },
    });
    sockets[0].get({ serverContent: { turnComplete: true } });
    expect(events.onHeard.mock.calls).toEqual([['नोट', false], ['नोटपैड खोलो', true]]);
    expect([...events.onSound.mock.calls[0][0]]).toEqual([1, 2, 3]);
    expect(events.onSaid).toHaveBeenCalledWith('खोल दिया।');
    expect(events.onTurnEnd).toHaveBeenCalledTimes(1);
  });

  it('continues the same talk after the connection broke', async () => {
    const { talk, sockets, events, ask, connect } = setUp();
    talk.open();
    await connect();
    sockets[0].get({ sessionResumptionUpdate: { newHandle: 'talk-1', resumable: true } });
    sockets[0].get({ toolCall: { functionCalls: [{ id: 'a', name: 'pc_status' }] } });
    const [oldCall] = events.onCalls.mock.calls[0][0];
    sockets[0].onclose?.({ code: 1006, reason: '' });
    expect(events.onDropped).toHaveBeenCalledTimes(1);
    talk.hear(piece);
    await vi.advanceTimersByTimeAsync(300);
    expect(ask).toHaveBeenLastCalledWith('talk-1');
    await connect();
    expect(sockets[1].sent[1]).toEqual(audio);
    // The new connection does not know the call of the old one.
    expect(talk.answer(oldCall, 'late', 'WHEN_IDLE')).toBe(false);
    expect(events.onFailed).not.toHaveBeenCalled();
  });

  it('starts anew when Google has forgotten the old talk', async () => {
    const { talk, sockets, ask, connect } = setUp();
    talk.open();
    await connect();
    sockets[0].get({ sessionResumptionUpdate: { newHandle: 'talk-1', resumable: true } });
    sockets[0].onclose?.({ code: 1008, reason: 'BidiGenerateContent session not found' });
    await vi.advanceTimersByTimeAsync(300);
    expect(ask).toHaveBeenLastCalledWith(undefined);
  });

  it('changes to a new connection between two turns when the old one is about to end', async () => {
    const { talk, sockets, ask, connect } = setUp();
    talk.open();
    await connect();
    sockets[0].get({ goAway: { timeLeft: '50s' } });
    expect(ask).toHaveBeenCalledTimes(1);
    sockets[0].get({ serverContent: { turnComplete: true } });
    expect(ask).toHaveBeenCalledTimes(2);
    expect(sockets[0].closed).toBe(true);
  });

  it('changes in time even when nobody talks', async () => {
    const { talk, sockets, ask, connect } = setUp();
    talk.open();
    await connect();
    sockets[0].get({ goAway: { timeLeft: '30s' } });
    await vi.advanceTimersByTimeAsync(26_000);
    expect(ask).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('keeps a silent line open', async () => {
    const { talk, sockets, connect } = setUp();
    talk.open();
    await connect();
    talk.hear(piece);
    const before = sockets[0].sent.length;
    await vi.advanceTimersByTimeAsync(155_000);
    expect(sockets[0].sent.length - before).toBe(3);
    talk.close();
    await vi.advanceTimersByTimeAsync(155_000);
    expect(sockets[0].sent.length - before).toBe(3);
  });

  it('gives up soon when no line can be opened at all', async () => {
    const busy: LiveAnswer = { problem: 'busy', message: 'busy' };
    const { talk, events, ask } = setUp([busy, busy, busy]);
    talk.open();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(events.onFailed).toHaveBeenCalledExactlyOnceWith('busy', 'busy');
  });

  it.each([
    [1011, 'You exceeded your current quota, please check your plan', 'quota'],
    [1008, 'API key not valid. Please pass a valid API key.', 'key'],
  ])('does not try again after %i %s', async (code, reason, problem) => {
    const { talk, sockets, events, ask, connect } = setUp();
    talk.open();
    await connect();
    sockets[0].onclose?.({ code, reason });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(events.onFailed).toHaveBeenCalledExactlyOnceWith(problem, expect.any(String));
  });

  it('says nothing more once it is closed', async () => {
    const { talk, sockets, events, ask, connect } = setUp();
    talk.open();
    await connect();
    talk.close();
    expect(sockets[0].closed).toBe(true);
    talk.hear(piece);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(events.onFailed).not.toHaveBeenCalled();
  });
});
