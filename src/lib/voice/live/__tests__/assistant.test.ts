import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { permissionManager } from '@/lib/security/permissionManager';
import type { OwnSpeech } from '../../ownSpeech';
import { LiveAssistant, type LiveEvents } from '../assistant';
import type { TalkEvents } from '../talk';

const fake = vi.hoisted(() => ({
  talk: null as unknown as Record<string, ReturnType<typeof vi.fn>> & { events: TalkEvents },
  player: null as unknown as { speaking: boolean; change(speaking: boolean): void; stop: ReturnType<typeof vi.fn>; play: ReturnType<typeof vi.fn> },
  microphone: { close: vi.fn(), hear: (() => {}) as (samples: Int16Array) => void, lose: () => {}, open: vi.fn() },
  functions: { run: vi.fn(), start: vi.fn(), stop: vi.fn(), tell: (() => {}) as (line: string) => void },
}));

vi.mock('../talk', () => ({
  LiveTalk: class {
    open = vi.fn(); close = vi.fn(); hear = vi.fn(); endOfSound = vi.fn(); tell = vi.fn(); answer = vi.fn(() => true);
    constructor(_ask: unknown, readonly events: TalkEvents) { fake.talk = this as unknown as typeof fake.talk; }
  },
}));
vi.mock('../player', () => ({
  LivePlayer: class {
    speaking = false;
    open = vi.fn(); close = vi.fn();
    play = vi.fn(() => this.change(true));
    stop = vi.fn(() => this.change(false));
    constructor(private readonly onChange: (speaking: boolean) => void) { fake.player = this as unknown as typeof fake.player; }
    change(speaking: boolean) { if (this.speaking === speaking) return; this.speaking = speaking; this.onChange(speaking); }
  },
}));
vi.mock('../microphone', () => ({
  LiveMicrophone: {
    open: async (id: string, onSound: (samples: Int16Array) => void, onLost: () => void) => {
      fake.microphone.hear = onSound;
      fake.microphone.lose = onLost;
      await fake.microphone.open(id);
      return { close: fake.microphone.close };
    },
  },
}));
vi.mock('../functions', () => ({
  LiveFunctions: class {
    run = fake.functions.run; start = fake.functions.start; stop = fake.functions.stop;
    constructor(_host: unknown, tell: (line: string) => void) { fake.functions.tell = tell; }
  },
}));

const sound = Int16Array.from([1, 2, 3]);
const quiet = new Int16Array(640);
const loud = Int16Array.from({ length: 640 }, (_, at) => at % 2 ? 8_000 : -8_000);
const hear = (piece: Int16Array, ms: number) => { for (let at = 0; at < ms; at += 40) fake.microphone.hear(piece); };
const settled = () => vi.advanceTimersByTimeAsync(0);

async function setUp(own?: OwnSpeech) {
  const events: { [Name in keyof LiveEvents]: ReturnType<typeof vi.fn> } = {
    onState: vi.fn(), onLevel: vi.fn(), onWords: vi.fn(), onCaption: vi.fn(), onUserTurn: vi.fn(),
    onReply: vi.fn(), onNotice: vi.fn(), onFailed: vi.fn(),
  };
  const assistant = new LiveAssistant({}, vi.fn(), events as unknown as LiveEvents, own);
  await assistant.start('mic-1');
  return { assistant, events, talk: fake.talk, say: fake.talk.events };
}

describe('LiveAssistant', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    fake.microphone.open.mockResolvedValue(undefined);
    fake.functions.run.mockResolvedValue('Done.');
  });
  afterEach(() => vi.useRealTimers());

  it('shows what was said and answered, in this order', async () => {
    const { events, say } = await setUp();
    expect(events.onState).toHaveBeenLastCalledWith('listening');
    say.onHeard('नमस्ते ', true);
    say.onHeard('सूसी', false);
    expect(events.onWords.mock.calls).toEqual([['नमस्ते', false], ['नमस्ते सूसी', false]]);
    say.onHeard('सूसी', true);
    say.onSound(sound);
    expect(events.onState).toHaveBeenLastCalledWith('speaking');
    say.onSaid('नमस्ते! ');
    say.onSaid('कैसे हैं?');
    expect(events.onCaption).toHaveBeenLastCalledWith('नमस्ते! कैसे हैं?');
    say.onTurnEnd();
    fake.player.change(false);
    expect(events.onUserTurn).toHaveBeenCalledExactlyOnceWith('नमस्ते सूसी');
    expect(events.onReply).toHaveBeenCalledExactlyOnceWith('नमस्ते! कैसे हैं?');
    expect(events.onUserTurn.mock.invocationCallOrder[0]).toBeLessThan(events.onReply.mock.invocationCallOrder[0]);
    expect(events.onState).toHaveBeenLastCalledWith('listening');
  });

  it('forgets what was not meant for SUSI', async () => {
    const { events, say, talk } = await setUp();
    say.onHeard('मम्मी, खाना बन गया?', true);
    const call = { id: 'a', name: 'ignore', args: {}, connection: 1 };
    say.onCalls([call]);
    say.onTurnEnd();
    expect(talk.answer).toHaveBeenCalledWith(call, 'ok', 'SILENT');
    expect(events.onWords).toHaveBeenLastCalledWith('', true);
    expect(events.onUserTurn).not.toHaveBeenCalled();
    expect(events.onReply).not.toHaveBeenCalled();
  });

  it('carries out a call and hands back its result', async () => {
    const { events, say, talk } = await setUp();
    let finish: (result: string) => void = () => {};
    fake.functions.run.mockReturnValue(new Promise<string>((resolve) => { finish = resolve; }));
    say.onHeard('नोटपैड खोलो', true);
    const call = { id: 'a', name: 'use_pc', args: { steps: ['open app "Notepad"'] }, connection: 1 };
    say.onCalls([call]);
    say.onTurnEnd();
    expect(fake.functions.run).toHaveBeenCalledWith('use_pc', call.args, 'नोटपैड खोलो');
    expect(events.onUserTurn).toHaveBeenCalledExactlyOnceWith('नोटपैड खोलो');
    expect(events.onState).toHaveBeenLastCalledWith('thinking');
    finish('Done. Notepad is open.');
    await settled();
    expect(talk.answer).toHaveBeenCalledWith(call, 'Done. Notepad is open.', 'WHEN_IDLE');
    expect(events.onState).toHaveBeenLastCalledWith('listening');
  });

  it('does the same thing only once, until the user says something again', async () => {
    const { say, talk } = await setUp();
    const louder = { id: '1', name: 'use_pc', args: { steps: ['volume up'] }, connection: 1 };
    say.onHeard('आवाज़ बढ़ाओ', true);
    say.onCalls([louder]);
    say.onTurnEnd();
    await settled();
    say.onCalls([{ ...louder, id: '2' }]);
    await settled();
    expect(fake.functions.run).toHaveBeenCalledTimes(1);
    expect(talk.answer).toHaveBeenLastCalledWith({ ...louder, id: '2' }, 'This was already asked for and is not done twice. Done.', 'WHEN_IDLE');

    say.onHeard('और बढ़ाओ', true);
    say.onCalls([{ ...louder, id: '3' }]);
    await settled();
    expect(fake.functions.run).toHaveBeenCalledTimes(2);
    expect(talk.answer).toHaveBeenLastCalledWith({ ...louder, id: '3' }, 'Done.', 'WHEN_IDLE');
  });

  it('tells the result as a line when the connection changed meanwhile, and a failure as a failure', async () => {
    const { say, talk } = await setUp();
    talk.answer.mockReturnValue(false);
    fake.functions.run.mockRejectedValue(new Error('No AI key.'));
    say.onCalls([{ id: 'a', name: 'give_task', args: {}, connection: 0 }]);
    say.onTurnEnd();
    await settled();
    hear(quiet, 1_000);
    expect(talk.tell).toHaveBeenCalledExactlyOnceWith('[SUSI APP] Result of give_task: Failed. No AI key.');
  });

  it('tells news only when nobody is talking, and again when it got lost', async () => {
    const { say, talk } = await setUp();
    hear(loud, 400);
    fake.functions.tell('The task is finished.');
    expect(talk.tell).not.toHaveBeenCalled();
    hear(quiet, 1_000);
    expect(talk.tell).toHaveBeenCalledExactlyOnceWith('[SUSI APP] The task is finished.');
    fake.functions.tell('Another one, too.');
    hear(quiet, 1_000);
    expect(talk.tell).toHaveBeenCalledTimes(1);
    say.onDropped();
    hear(quiet, 40);
    expect(talk.tell).toHaveBeenLastCalledWith('[SUSI APP] The task is finished. Another one, too.');
    say.onSound(sound);
    say.onTurnEnd();
    fake.player.change(false);
    hear(quiet, 1_000);
    expect(talk.tell).toHaveBeenCalledTimes(2);
  });

  it('falls silent at once when the user interrupts or asks for quiet', async () => {
    const { say, talk } = await setUp();
    say.onSound(sound);
    say.onInterrupted();
    expect(fake.player.speaking).toBe(false);
    say.onSound(sound);
    const call = { id: 'a', name: 'stop', args: { what: 'talking' }, connection: 1 };
    say.onCalls([call]);
    expect(fake.player.speaking).toBe(false);
    await settled();
    expect(talk.answer).toHaveBeenCalledWith(call, 'Done.', 'SILENT');
  });

  it('hangs up after the goodbye was heard', async () => {
    const { assistant, events, say } = await setUp();
    say.onHeard('अब माइक बंद कर दो', true);
    say.onCalls([{ id: 'a', name: 'hang_up', args: {}, connection: 1 }]);
    // The goodbye comes in a turn of its own.
    say.onTurnEnd();
    expect(assistant.active).toBe(true);
    say.onSound(sound);
    say.onSaid('ठीक है, फिर मिलेंगे!');
    say.onTurnEnd();
    expect(assistant.active).toBe(true);
    fake.player.change(false);
    expect(assistant.active).toBe(false);
    expect(fake.microphone.close).toHaveBeenCalledTimes(1);
    expect(events.onState).toHaveBeenLastCalledWith('idle');
  });

  it('hangs up right away when the goodbye was said before', async () => {
    const { assistant, say, talk } = await setUp();
    say.onSound(sound);
    say.onSaid('फिर मिलेंगे!');
    const call = { id: 'a', name: 'hang_up', args: {}, connection: 1 };
    say.onCalls([call]);
    expect(talk.answer).toHaveBeenCalledWith(call, expect.any(String), 'SILENT');
    say.onTurnEnd();
    expect(assistant.active).toBe(true);
    fake.player.change(false);
    expect(assistant.active).toBe(false);
  });

  it('hangs up even when the goodbye never comes', async () => {
    const { assistant, say } = await setUp();
    say.onCalls([{ id: 'a', name: 'hang_up', args: {}, connection: 1 }]);
    say.onTurnEnd();
    expect(assistant.active).toBe(true);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(assistant.active).toBe(false);
  });

  it('listens only once without the hands-free mode, but waits for a result', async () => {
    const { assistant, say } = await setUp();
    assistant.handsFree = false;
    let finish: (result: string) => void = () => {};
    fake.functions.run.mockReturnValue(new Promise<string>((resolve) => { finish = resolve; }));
    say.onSound(sound);
    say.onSaid('देखती हूँ।');
    say.onCalls([{ id: 'a', name: 'task_status', args: {}, connection: 1 }]);
    say.onTurnEnd();
    fake.player.change(false);
    expect(assistant.active).toBe(true);
    finish('40 percent');
    await settled();
    expect(assistant.active).toBe(true);
    say.onSound(sound);
    say.onSaid('चालीस प्रतिशत।');
    say.onTurnEnd();
    fake.player.change(false);
    expect(assistant.active).toBe(false);
  });

  describe('with the voice of the user', () => {
    /** It begins at once and has finished when the test says so. */
    const slowVoice = () => {
      let finish = () => {};
      const own = { ready: {}, async *speak() { yield sound; await new Promise<void>((resolve) => { finish = resolve; }); } };
      return { own: own as unknown as OwnSpeech, finish: () => finish() };
    };

    it('hangs up only after it has said goodbye', async () => {
      const { own, finish } = slowVoice();
      const { assistant, events, say } = await setUp(own);
      say.onHeard('ठीक है, बाय', true);
      say.onCalls([{ id: 'a', name: 'hang_up', args: {}, connection: 1 }]);
      say.onSound(sound);
      say.onSaid('फिर मिलेंगे!');
      say.onTurnEnd();
      await settled();
      expect(events.onState).toHaveBeenLastCalledWith('speaking');
      finish();
      await settled();
      expect(assistant.active).toBe(true);
      fake.player.change(false);
      expect(assistant.active).toBe(false);
    });

    it('stops when the user talks into an answer that is over for Google, but not for a late word of the question', async () => {
      const { events, say } = await setUp(slowVoice().own);
      hear(quiet, 2_400);
      say.onSound(sound);
      say.onSaid('यह एक लंबा जवाब है। ');
      say.onTurnEnd();
      await settled();
      say.onHeard('क्या?', true);
      expect(events.onState).toHaveBeenLastCalledWith('speaking');
      hear(loud, 200);
      say.onHeard('रुको', true);
      expect(events.onState).toHaveBeenLastCalledWith('listening');
      expect(fake.player.stop).toHaveBeenCalled();
    });

    it('reads out a line from the app only after it has finished', async () => {
      const { own, finish } = slowVoice();
      const { assistant, say, talk } = await setUp(own);
      say.onSaid('यह एक लंबा जवाब है। ');
      say.onTurnEnd();
      await settled();
      assistant.tell('A reminder is due.');
      hear(quiet, 1_200);
      expect(talk.tell).not.toHaveBeenCalled();
      finish();
      await settled();
      fake.player.change(false);
      hear(quiet, 40);
      expect(talk.tell).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('A reminder is due.'));
    });
  });

  it('turns the microphone off when nobody has needed SUSI for a quarter of an hour', async () => {
    const { assistant, events, say } = await setUp();
    vi.setSystemTime(Date.now() + 14 * 60_000);
    say.onHeard('…', true);
    say.onCalls([{ id: 'a', name: 'ignore', args: {}, connection: 1 }]);
    say.onTurnEnd();
    hear(loud, 400);
    expect(assistant.active).toBe(true);
    vi.setSystemTime(Date.now() + 61_000);
    hear(quiet, 40);
    expect(assistant.active).toBe(false);
    expect(events.onNotice).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('15 minutes'));
  });

  it('gives a permission only for a clear yes that was meant for SUSI', async () => {
    const { say } = await setUp();
    const ask = () => permissionManager.requestPermission({ actionType: 'DELETE_FILE', target: 'notes.txt' } as never).catch(() => undefined);
    void ask();
    await settled();
    expect(permissionManager.getActiveRequest()?.status).toBe('PENDING');
    say.onHeard('हाँ, खाना बन गया', true);
    say.onCalls([{ id: 'a', name: 'ignore', args: {}, connection: 1 }]);
    say.onTurnEnd();
    expect(permissionManager.getActiveRequest()?.status).toBe('PENDING');
    say.onHeard('हाँ, कर दो', true);
    say.onSound(sound);
    say.onTurnEnd();
    expect(permissionManager.getActiveRequest()?.status ?? 'APPROVED').not.toBe('PENDING');
  });

  it('closes the microphone when the user changed their mind while it was being opened', async () => {
    let allow: () => void = () => {};
    fake.microphone.open.mockReturnValue(new Promise<void>((resolve) => { allow = resolve; }));
    const assistant = new LiveAssistant({}, vi.fn(), new Proxy({}, { get: () => () => {} }) as LiveEvents);
    const start = assistant.start('');
    expect(assistant.active).toBe(true);
    assistant.stop();
    allow();
    await start;
    expect(assistant.active).toBe(false);
    expect(fake.microphone.close).toHaveBeenCalledTimes(1);
    expect(fake.functions.start).not.toHaveBeenCalled();
  });

  it('reports a missing microphone and a lost one', async () => {
    const { assistant, events } = await setUp();
    fake.microphone.lose();
    expect(assistant.active).toBe(false);
    expect(events.onNotice).toHaveBeenCalledWith('The microphone was disconnected.');
    fake.microphone.open.mockRejectedValue(new Error('denied'));
    await expect(assistant.start('')).rejects.toThrow('denied');
    expect(assistant.active).toBe(false);
    expect(fake.talk.close).toHaveBeenCalled();
  });
});
