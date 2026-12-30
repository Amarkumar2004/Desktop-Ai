import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import ChatCard from '@/components/cards/ChatCard';
import { withPcStep, type ChatItem } from '@/lib/chat/chat';
import { VoiceEngine } from '@/lib/voice/VoiceEngine';
import { parseNativePcAction } from '../consolePcActions';
import { isPcCommand, isTerminalPcState, PcControlQueue, type PcTaskEvent } from '../pcControlQueue';

const allowed = {
  enabled: true, apps: true, media: true, clipboard: true, screen: true,
  input: true, fileAccess: true, sensitive: true,
};

function setup(permissions = allowed, verify = vi.fn(async () => true)) {
  const execute = vi.fn<(step: { label: string }) => Promise<void>>().mockResolvedValue(undefined);
  const queue = new PcControlQueue({ readPermissions: async () => permissions, execute, verify });
  const events: PcTaskEvent[] = [];
  queue.subscribe((event) => events.push(event));
  return { queue, events, execute, verify };
}

function waitFor(queue: PcControlQueue, predicate: (event: PcTaskEvent) => boolean) {
  return new Promise<PcTaskEvent>((resolve) => {
    const unsubscribe = queue.subscribe((event) => {
      if (!predicate(event)) return;
      unsubscribe();
      resolve(event);
    });
  });
}

const terminal = (event: PcTaskEvent) => isTerminalPcState(event.state);

describe('Phase A PC Control', () => {
  it('handles punctuation and plural window in a speech transcript', async () => {
    const execute = vi.fn().mockResolvedValue(undefined);
    const queue = new PcControlQueue({
      readPermissions: async () => allowed,
      validateStep: ({ label }) => { parseNativePcAction(label); },
      execute,
    });
    const text = 'Open folder Samples.\nThen scroll down.\nThen inspect windows Samples.';
    const finished = waitFor(queue, terminal);
    queue.submit({ source: 'voice', text });
    expect(await finished).toMatchObject({ state: 'Finished', command: { text } });
    expect(execute.mock.calls.map(([step]) => parseNativePcAction(step.label))).toEqual([
      { kind: 'open_folder', path: 'Samples' },
      { kind: 'scroll', down: true, repeat: 1 },
      { kind: 'inspect_window', window: 'Samples' },
    ]);
  });

  it.each(['typed', 'voice'] as const)('plans a pasted command with a missing closing quote from %s', async (source) => {
    const execute = vi.fn().mockResolvedValue(undefined);
    const queue = new PcControlQueue({
      readPermissions: async () => allowed,
      validateStep: ({ label }) => { parseNativePcAction(label); },
      execute,
    });
    const command = { source, text: '“Open Chrome and play Believer by Imagine Dragons on YouTube' };
    expect(isPcCommand(command.text)).toBe(true);
    const finished = waitFor(queue, terminal);
    queue.submit(command);
    expect(await finished).toMatchObject({ state: 'Finished', command });
    expect(execute.mock.calls.map(([step]) => parseNativePcAction(step.label))).toEqual([
      { kind: 'launch', app: 'Chrome' },
      { kind: 'youtube_play', query: 'Believer by Imagine Dragons' },
    ]);
  });

  it('uses the same FIFO and event sequence for Live Console text and a final voice transcript', async () => {
    const { queue, events, execute } = setup();
    const text = 'open Chrome then take a screenshot';
    const engine = new VoiceEngine((transcript) => {
      if (!isPcCommand(transcript)) return false;
      queue.submit({ text: transcript, source: 'voice' });
      return true;
    });
    try {
      const finished = waitFor(queue, (event) => terminal(event) && event.command.source === 'voice');
      queue.submit({ text, source: 'typed' });
      await engine.processCommandStreaming(text);
      await finished;

      const sequence = (source: 'typed' | 'voice') => events
        .filter((event) => event.command.source === source)
        .map(({ state, message }) => ({ state, message }));
      expect(sequence('typed').map((event) => event.state))
        .toEqual(['Received', 'Planning', 'Running', 'Verifying', 'Running', 'Verifying', 'Finished']);
      expect(sequence('voice')).toEqual(sequence('typed'));
      expect(events.findIndex((event) => event.state === 'Finished' && event.command.source === 'typed'))
        .toBeLessThan(events.findIndex((event) => event.state === 'Planning' && event.command.source === 'voice'));
      expect(execute).toHaveBeenCalledTimes(4);
    } finally {
      engine.cleanup();
    }
  });

  it.each(['screen', 'input', 'fileAccess', 'sensitive'] as const)('emits a blocked event when %s is off', async (category) => {
    const { queue, events, execute } = setup({ ...allowed, [category]: false });
    const commands = { screen: 'screenshot', input: 'click Search', fileAccess: 'read file notes.txt', sensitive: 'send a message' };
    const blocked = waitFor(queue, terminal);
    queue.submit({ source: 'typed', text: commands[category] });
    expect(await blocked).toMatchObject({ state: 'Failed', message: expect.stringContaining('Blocked') });
    expect(events.map((event) => event.state)).toEqual(['Received', 'Planning', 'Failed']);
    expect(execute).not.toHaveBeenCalled();
  });

  it('shows the command and why it was blocked in the chat', async () => {
    const { queue, events } = setup({ ...allowed, screen: false });
    const blocked = waitFor(queue, terminal);
    queue.submit({ source: 'typed', text: 'screenshot' });
    await blocked;
    const items = events.reduce<ChatItem[]>(withPcStep, []);
    expect(items.map(({ from, state }) => [from, state])).toEqual([['you', undefined], ['pc', 'Failed']]);
    const html = renderToStaticMarkup(createElement(ChatCard, {
      items,
      thinking: false,
      activePcTask: null,
      onSend: vi.fn(),
      onNewChat: vi.fn(),
      onPastChats: vi.fn(),
      onStopPcTask: vi.fn(),
      onPcApproval: vi.fn(),
    }));
    expect(html).toContain('>screenshot</p>');
    expect(html).toContain('Not done: </b>Blocked. Enable Screen capture and window controls in Desktop Setup.');
  });

  it.each([true, false])('waits on sensitive steps until the user decides (%s)', async (approved) => {
    const { queue, events, execute } = setup();
    const waiting = waitFor(queue, (event) => event.state === 'WaitingApproval');
    const done = waitFor(queue, terminal);
    queue.submit({ source: 'typed', text: 'send a message' });
    const request = await waiting;
    queue.decide(request.taskId, request.approvalId! + 1, true);
    await Promise.resolve();
    expect(events.at(-1)?.state).toBe('WaitingApproval');
    expect(execute).not.toHaveBeenCalled();

    queue.decide(request.taskId, request.approvalId!, approved);
    expect((await done).state).toBe(approved ? 'Finished' : 'Stopped');
    expect(execute).toHaveBeenCalledTimes(approved ? 1 : 0);
  });

  it('rechecks the category after approval', async () => {
    const permissions = { ...allowed };
    const { queue, execute } = setup(permissions);
    const waiting = waitFor(queue, (event) => event.state === 'WaitingApproval');
    const done = waitFor(queue, terminal);
    queue.submit({ source: 'typed', text: 'overwrite notes.txt' });
    const request = await waiting;
    permissions.fileAccess = false;
    queue.decide(request.taskId, request.approvalId!, true);
    expect(await done).toMatchObject({ state: 'Failed', message: expect.stringContaining('Enable File access') });
    expect(execute).not.toHaveBeenCalled();
  });

  it('stops during verification before the next action starts', async () => {
    let finishVerification!: (value: boolean) => void;
    const verify = vi.fn(() => new Promise<boolean>((resolve) => { finishVerification = resolve; }));
    const { queue, execute } = setup(allowed, verify);
    const verifying = waitFor(queue, (event) => event.state === 'Verifying');
    const stopped = waitFor(queue, terminal);
    queue.submit({ source: 'typed', text: 'open Chrome then click Search' });
    queue.stop((await verifying).taskId);
    finishVerification(true);

    expect((await stopped).state).toBe('Stopped');
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('stops a task waiting on approval and releases the queue', async () => {
    const { queue, execute } = setup();
    const waiting = waitFor(queue, (event) => event.state === 'WaitingApproval');
    const stopped = waitFor(queue, (event) => event.state === 'Stopped');
    const finished = waitFor(queue, (event) => event.state === 'Finished');
    queue.submit({ source: 'voice', text: 'send a message' });
    queue.submit({ source: 'typed', text: 'open Chrome' });
    queue.stop((await waiting).taskId);
    await stopped;
    await finished;
    expect(execute.mock.calls.map(([step]) => step.label)).toEqual(['open Chrome']);
  });

  it('pauses for two retries, then fails with a reason', async () => {
    const { queue, events, execute, verify } = setup(allowed, vi.fn(async () => false));
    const done = waitFor(queue, terminal);
    queue.submit({ source: 'typed', text: 'open Chrome then click Search' });
    expect(await done).toMatchObject({ state: 'Failed', message: expect.stringContaining('2 retries') });
    expect(events.filter((event) => event.state === 'Paused')).toHaveLength(2);
    expect(verify).toHaveBeenCalledTimes(3);
    expect(execute.mock.calls.map(([step]) => step.label)).toEqual(['open Chrome', 'open Chrome', 'open Chrome']);
  });

  it('requires a new command if a sensitive action has an unexpected result', async () => {
    const { queue, execute } = setup(allowed, vi.fn(async () => false));
    const waiting = waitFor(queue, (event) => event.state === 'WaitingApproval');
    const done = waitFor(queue, terminal);
    queue.submit({ source: 'voice', text: 'overwrite notes.txt' });
    const request = await waiting;
    queue.decide(request.taskId, request.approvalId!, true);
    expect(await done).toMatchObject({ state: 'Failed', message: expect.stringContaining('require a new command') });
    expect(execute).toHaveBeenCalledTimes(1);
  });
});

describe('desktop queue recovery', () => {
  it('stops pending tasks as well as the active action', async () => {
    let started!: () => void;
    const active = new Promise<void>((resolve) => { started = resolve; });
    const execute = vi.fn(() => { started(); return new Promise<void>(() => {}); });
    const queue = new PcControlQueue({ readPermissions: async () => allowed, execute });
    const events: PcTaskEvent[] = [];
    queue.subscribe((event) => events.push(event));
    queue.submit({ source: 'voice', text: 'open Notepad' });
    queue.submit({ source: 'typed', text: 'open Calculator' });
    await active;
    const stopped = waitFor(queue, (event) => event.taskId === 1 && event.state === 'Stopped');
    queue.cancelAll();
    await stopped;
    expect(execute).toHaveBeenCalledTimes(1);
    expect(events).toContainEqual(expect.objectContaining({ taskId: 2, state: 'Stopped' }));
  });

  it('times out an unresponsive action without replaying it or blocking the next task', async () => {
    vi.useFakeTimers();
    try {
      const execute = vi.fn().mockImplementationOnce(() => new Promise(() => {})).mockResolvedValue(undefined);
      const queue = new PcControlQueue({ readPermissions: async () => allowed, execute, canRetry: () => false });
      const finished = waitFor(queue, (event) => event.taskId === 2 && event.state === 'Finished');
      const events: PcTaskEvent[] = [];
      queue.subscribe((event) => events.push(event));
      queue.submit({ source: 'typed', text: 'open Notepad' });
      queue.submit({ source: 'voice', text: 'open Calculator' });
      await vi.advanceTimersByTimeAsync(32_001);
      await finished;
      expect(events).toContainEqual(expect.objectContaining({ taskId: 1, state: 'Failed', message: expect.stringContaining('timed out') }));
      expect(execute).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('plans desktop app, folder and scrolling commands joined with Hinglish aur', async () => {
    const execute = vi.fn().mockResolvedValue(undefined);
    const queue = new PcControlQueue({
      readPermissions: async () => allowed,
      validateStep: ({ label }) => { parseNativePcAction(label); },
      execute,
    });
    const finished = waitFor(queue, terminal);
    queue.submit({ source: 'voice', text: 'open Notepad aur open Downloads then scroll neeche karo' });
    expect(await finished).toMatchObject({ state: 'Finished' });
    expect(execute.mock.calls.map(([step]) => parseNativePcAction(step.label))).toEqual([
      { kind: 'launch', app: 'Notepad' },
      { kind: 'open_folder', path: 'Downloads' },
      { kind: 'scroll', down: true, repeat: 1 },
    ]);
  });
});

it('fails a stalled permission read before running a desktop action', async () => {
  vi.useFakeTimers();
  try {
    const execute = vi.fn();
    const queue = new PcControlQueue({ readPermissions: () => new Promise(() => {}), execute });
    const failed = waitFor(queue, terminal);
    queue.submit({ source: 'voice', text: 'open Notepad' });
    await vi.advanceTimersByTimeAsync(12_001);
    expect(await failed).toMatchObject({ state: 'Failed', message: expect.stringContaining('permission check timed out') });
    expect(execute).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('remembers the opened desktop window for a later slow-scroll voice command', async () => {
  const execute = vi.fn().mockResolvedValue(undefined);
  const queue = new PcControlQueue({
    readPermissions: async () => allowed,
    validateStep: ({ label }) => { parseNativePcAction(label); },
    execute,
  });
  const first = waitFor(queue, terminal);
  queue.submit({ source: 'voice', text: 'open Edge' });
  await first;
  const followup = waitFor(queue, terminal);
  queue.submit({ source: 'voice', text: 'scroll this website slowly' });
  expect(await followup).toMatchObject({ state: 'Finished' });
  expect(parseNativePcAction(execute.mock.calls[1][0].label)).toEqual({
    kind: 'scroll', down: true, continuous: true, window: 'Edge', intervalMs: 1200,
  });
});
