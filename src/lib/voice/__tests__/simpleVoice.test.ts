import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as reply } from '@/app/api/voice/stream/route';
import { busyModels } from '@/backend/services/refusals';
import type { LiveHost } from '../live/functions';
import { VoiceEngine } from '../VoiceEngine';

vi.mock('@/lib/security/agentApiAuth', () => ({
  resolveApiCaller: vi.fn(async () => ({ type: 'desktop_session', id: 'test-session', supabaseCtx: null })),
}));
const { execute, team } = vi.hoisted(() => ({
  execute: vi.fn(),
  team: { currentTeam: () => ({ runs: [], ready: true, locked: false, problem: null }), followTeam: () => () => {} },
}));
vi.mock('../ToolExecutor', () => ({ ToolExecutor: class { execute = execute; } }));
vi.mock('@/lib/agentTeam/client', () => team);
vi.mock('@/lib/ai/providerVault', async (load) => ({
  ...await load<typeof import('@/lib/ai/providerVault')>(),
  hydrateSecureCredentials: async () => {},
  getStoredSelectedModel: () => 'auto',
  getStoredProviderConnections: () => [{ provider: 'groq', rawKey: 'own-key', capabilities: { voice: true } }],
  packageActiveProvidersPayload: () => ({ groq: { apiKey: 'own-key', selectedModel: 'test-model' } }),
}));

interface Asked { messages: Array<{ role: string; content: string }> }

/** An engine whose AI gives these answers, one after the other. The route of the app stands between both. */
function talk(answers: string[], host: LiveHost = {}, onPcCommand?: ConstructorParameters<typeof VoiceEngine>[0]) {
  const asked: Asked[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (String(url).includes('/api/voice/stream')) {
      return reply(new NextRequest('http://localhost:3000/api/voice/stream', { method: 'POST', body: String(init.body) }));
    }
    asked.push(JSON.parse(String(init.body)));
    const text = answers.shift();
    if (text === undefined) return new Response('', { status: 503 });
    const pieces = text.match(/[^]{1,7}/g)!.map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
    return new Response(pieces.join(''), { headers: { 'content-type': 'text/event-stream' } });
  }));
  const engine = new VoiceEngine(onPcCommand, host);
  const heard: string[] = [];
  vi.spyOn((engine as unknown as { audioQueue: { enqueue(item: { text: string }): void } }).audioQueue, 'enqueue')
    .mockImplementation(({ text }) => { heard.push(text); });
  const turns = vi.fn();
  const replies: string[] = [];
  const errors = vi.fn();
  engine.onUserTurn(turns);
  engine.onResponse(({ replyText }) => replies.push(replyText));
  engine.onError(errors);
  return { engine, asked, heard, turns, replies, errors };
}

beforeEach(() => {
  busyModels.forget();
  execute.mockReset();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the simple voice with an AI', () => {
  it('does what was meant, and tells in Hindi what came of it', async () => {
    const runPcSteps = vi.fn(async () => ({ done: true, message: 'Windows accepted the launch request for Chrome.' }));
    const { engine, asked, heard, turns, replies } = talk(['Chrome खोल रही हूँ।\n@use_pc {"steps": ["open app \\"Chrome\\""]}', 'Chrome खुल गया है।'], { runPcSteps });
    await engine.processCommandStreaming('ज़रा कूर्म खोल दीजिए ना');
    expect(runPcSteps).toHaveBeenCalledExactlyOnceWith('ज़रा कूर्म खोल दीजिए ना', ['open app "Chrome"'], expect.any(Function));
    expect(heard).toEqual(['Chrome खोल रही हूँ।', 'Chrome खुल गया है।']);
    expect(replies).toEqual(heard);
    expect(turns).toHaveBeenCalledExactlyOnceWith('ज़रा कूर्म खोल दीजिए ना');
    expect(asked[0].messages[0].content).toContain('@use_pc');
    expect(asked[1].messages.at(-1)).toEqual({ role: 'user', content: '[SUSI APP] Result of use_pc: Done. Windows accepted the launch request for Chrome.' });
    engine.cleanup();
  });

  it('gives a website to the whole team, as it was said', async () => {
    execute.mockResolvedValue({ success: true, message: 'The team started.', result: { taskId: 't1' } });
    const { engine, heard } = talk(['@give_task {"agent": "SUSI", "task": "मेरी दुकान की website बनाओ"}', 'Team ने काम शुरू कर दिया है।']);
    await engine.processCommandStreaming('मेरी दुकान की website बनाओ');
    expect(execute).toHaveBeenCalledExactlyOnceWith('CREATE_TASK', { title: 'मेरी दुकान की website बनाओ', agent: 'SUSI', priority: 'High' });
    expect(heard).toEqual(['Team ने काम शुरू कर दिया है।']);
    engine.cleanup();
  });

  it('says nothing to what was not meant for it, and does not write it down', async () => {
    const { engine, heard, turns, errors } = talk(['@ignore']);
    await engine.processCommandStreaming('अरे भाई खाना खा लिया क्या');
    expect([heard, turns.mock.calls, errors.mock.calls]).toEqual([[], [], []]);
    expect(engine.getState()).toBe('idle');
    engine.cleanup();
  });

  it('does a thing once, although the AI asks for it again', async () => {
    const runPcSteps = vi.fn(async () => ({ done: true, message: '' }));
    const again = '@use_pc {"steps": ["pause"]}';
    const { engine, asked } = talk([again, again, 'रोक दिया है।'], { runPcSteps });
    await engine.processCommandStreaming('यह गाना ज़रा रोकना तो सही');
    expect(runPcSteps).toHaveBeenCalledOnce();
    expect(asked[2].messages.at(-1)!.content).toContain('not done twice');
    engine.cleanup();
  });

  it('carries out a plain command at once, without the AI', async () => {
    const toPc = vi.fn(() => true);
    const { engine, asked } = talk([], {}, toPc);
    await engine.processCommandStreaming('क्रोम खोलो');
    expect(toPc).toHaveBeenCalledExactlyOnceWith('क्रोम खोलो');
    engine.announcePcResult('Windows accepted the launch request for Chrome.');
    expect(asked).toEqual([]);
    engine.cleanup();
  });

  it('tells news of the app through the AI, and reads the plain line when no AI answers', async () => {
    const { engine, asked, heard } = talk(['आपकी website तैयार है।']);
    engine.tell('The task "Shop" is finished.');
    await vi.waitFor(() => expect(heard).toEqual(['आपकी website तैयार है।']));
    expect(asked[0].messages.at(-1)!.content).toBe('[SUSI APP] The task "Shop" is finished.');
    await vi.waitFor(() => expect(engine.getState()).toBe('idle'));
    engine.tell('The task "Menu" is finished.');
    await vi.waitFor(() => expect(heard.at(-1)).toBe('The task "Menu" is finished.'));
    engine.cleanup();
  });

  it('still understands simple commands when no AI answers', async () => {
    const toPc = vi.fn((_text: string, recognized?: boolean) => recognized === true);
    const { engine } = talk([], {}, toPc);
    await engine.processCommandStreaming('task manager kholo');
    expect(toPc).toHaveBeenLastCalledWith('task manager kholo', true, 'open app "task manager"');
    engine.cleanup();
  });
});
