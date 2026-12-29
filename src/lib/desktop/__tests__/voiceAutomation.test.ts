import { describe, expect, it, vi } from 'vitest';
import { normalizeScrollCommand, parseNativePcAction, scrollSpeedChange } from '../consolePcActions';
import { voiceActionsToPlan } from '../voiceActionPlan';
import { isPcCommand, PcControlQueue, isTerminalPcState, type PcTaskEvent } from '../pcControlQueue';
import { VoiceEngine } from '@/lib/voice/VoiceEngine';

const allowed = { enabled: true, apps: true, media: true, clipboard: true, screen: true, input: true, fileAccess: true, sensitive: true };
function nextEvent(queue: PcControlQueue, predicate: (event: PcTaskEvent) => boolean) {
  return new Promise<PcTaskEvent>((resolve) => {
    const unsubscribe = queue.subscribe((event) => { if (predicate(event)) { unsubscribe(); resolve(event); } });
  });
}

describe('natural scrolling and validated PC plans', () => {
  it.each(['and Amazon website open', 'Amazon Website', 'open open Amazon website'])('executes the reported website phrase through the PC queue: %s', async (text) => {
    const execute = vi.fn().mockResolvedValue('Windows accepted the URL launch request.');
    const queue = new PcControlQueue({ readPermissions: async () => allowed, execute, validateStep: ({ label }) => { parseNativePcAction(label); } });
    let done = nextEvent(queue, (event) => isTerminalPcState(event.state));
    queue.submit({ source: 'voice', text: 'Open Chrome' });
    await done;
    const fetchAi = vi.fn();
    vi.stubGlobal('fetch', fetchAi);
    const engine = new VoiceEngine((command) => {
      if (!isPcCommand(command)) return false;
      queue.submit({ source: 'voice', text: command });
      return true;
    });
    const response = vi.fn();
    engine.onResponse(response);
    try {
      done = nextEvent(queue, (event) => isTerminalPcState(event.state));
      await engine.processCommandStreaming(text);
      expect(await done).toMatchObject({ state: 'Finished', message: 'Windows accepted the URL launch request.' });
      expect(parseNativePcAction(execute.mock.calls[1][0].label)).toEqual({ kind: 'open_url', url: 'https://www.amazon.in/', chrome: true });
      expect(fetchAi).not.toHaveBeenCalled();
      expect(response).not.toHaveBeenCalled(); // No provider-generated success claim.
    } finally { engine.cleanup(); vi.unstubAllGlobals(); }
  });

  it('resolves a chained website after Chrome and keeps app permissions enforced', async () => {
    const execute = vi.fn().mockResolvedValue(undefined);
    const queue = new PcControlQueue({ readPermissions: async () => allowed, execute });
    const done = nextEvent(queue, (event) => isTerminalPcState(event.state));
    queue.submit({ source: 'voice', text: 'open Chrome and Amazon website open' });
    expect(await done).toMatchObject({ state: 'Finished' });
    expect(parseNativePcAction(execute.mock.calls[1][0].label)).toMatchObject({ kind: 'open_url', chrome: true });
    execute.mockClear();
    const blocked = new PcControlQueue({ readPermissions: async () => ({ ...allowed, apps: false }), execute });
    const denied = nextEvent(blocked, (event) => isTerminalPcState(event.state));
    blocked.submit({ source: 'voice', text: 'Amazon website' });
    expect(await denied).toMatchObject({ state: 'Failed' });
    expect(execute).not.toHaveBeenCalled();
    expect(isPcCommand('Tell me about the Amazon website')).toBe(false);
    expect(parseNativePcAction('open example.org website')).toMatchObject({ kind: 'open_url', url: 'https://example.org/' });
  });
  it.each([
    ['like an open Chrome and search Amazon website', ['launch', 'open_url']],
    ['and search Amazon website', ['open_url']],
  ])('routes a spoken command prefix: %s', async (text, kinds) => {
    const execute = vi.fn().mockResolvedValue(undefined);
    const queue = new PcControlQueue({ readPermissions: async () => allowed, execute });
    const finished = nextEvent(queue, (event) => isTerminalPcState(event.state));
    expect(isPcCommand(text)).toBe(true);
    queue.submit({ source: 'voice', text });
    expect(await finished).toMatchObject({ state: 'Finished' });
    expect(execute.mock.calls.map(([step]) => parseNativePcAction(step.label).kind)).toEqual(kinds);
  });
  it('stops a pending speed replacement while the old scroll is cleaning up', async () => {
    let finish!: () => void;
    const execute = vi.fn(async () => new Promise<void>((resolve) => { finish = resolve; }));
    const queue = new PcControlQueue({ readPermissions: async () => allowed, execute });
    const running = nextEvent(queue, (event) => event.state === 'Running');
    const original = queue.submit({ source: 'typed', text: 'scroll this website slowly' });
    await running;
    queue.changeScrollSpeed('slower', 'voice');
    const replacementStopped = nextEvent(queue, (event) => event.state === 'Stopped' && event.taskId !== original);
    queue.stopCurrent();
    expect(await replacementStopped).toMatchObject({ state: 'Stopped' });
    const originalStopped = nextEvent(queue, (event) => event.state === 'Stopped' && event.taskId === original);
    finish();
    await originalStopped;
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it('coalesces rapid speed changes while native cancellation is still cleaning up', async () => {
    const labels: string[] = [];
    let finish!: () => void;
    const queue = new PcControlQueue({
      readPermissions: async () => allowed,
      execute: async (step, signal) => {
        labels.push(step.label);
        if (labels.length === 1) await new Promise<void>((resolve) => {
          finish = resolve;
          signal.addEventListener('abort', () => {}, { once: true });
        });
      },
    });
    const running = nextEvent(queue, (event) => event.state === 'Running');
    queue.submit({ source: 'voice', text: 'scroll this website slowly' });
    await running;
    expect(queue.changeScrollSpeed('slower', 'voice')).toBe(true);
    expect(queue.changeScrollSpeed('slower', 'voice')).toBe(true);
    const finished = nextEvent(queue, (event) => event.state === 'Finished');
    finish();
    await finished;
    expect(labels).toHaveLength(2);
    expect(parseNativePcAction(labels[1])).toMatchObject({ intervalMs: 2700, continuous: true });
  });
  it.each([
    ['scroll this website slowly', true, 1200],
    ['scroll up slowly in Chrome', false, 1200],
    ['is website ko dheere scroll karo', true, 1200],
    ['स्क्रॉल नीचे धीरे करो', true, 1200],
    ['scroll down fast', true, 250],
    ['scroll very slowly', true, 2000],
  ] as const)('recognizes %s', (text, down, intervalMs) => {
    expect(isPcCommand(text)).toBe(true);
    expect(parseNativePcAction(text)).toMatchObject({ kind: 'scroll', continuous: true, down, intervalMs });
  });

  it('does not rewrite arbitrary text or silently accept invalid intervals', () => {
    expect(normalizeScrollCommand('type scroll slowly into Editor in Notepad')).toBe('type scroll slowly into Editor in Notepad');
    expect(() => parseNativePcAction('keep scrolling down every 0 ms')).toThrow('interval');
    expect(() => parseNativePcAction('keep scrolling down every 99999 ms')).toThrow('interval');
    expect(scrollSpeedChange('aur dheere karo')).toBe('slower');
    expect(scrollSpeedChange('scroll faster')).toBe('faster');
  });

  it('uses the payload instead of reparsing the original natural sentence', async () => {
    const execute = vi.fn().mockResolvedValue('Windows accepted the launch request for Edge.');
    const queue = new PcControlQueue({ readPermissions: async () => allowed, execute, validateStep: (step) => { parseNativePcAction(step.label); } });
    const result = nextEvent(queue, (event) => isTerminalPcState(event.state));
    queue.submit({ source: 'voice', text: 'mere liye Edge browser chala dena', planText: voiceActionsToPlan([{ type: 'OPEN_APP', payload: { appName: 'Edge' } }]) });
    expect(await result).toMatchObject({ state: 'Finished', message: 'Windows accepted the launch request for Edge.' });
    expect(parseNativePcAction(execute.mock.calls[0][0].label)).toEqual({ kind: 'launch', app: 'Edge' });
  });

  it('rejects an entire unsupported plan before executing anything', () => {
    expect(() => voiceActionsToPlan([{ type: 'OPEN_APP', payload: { appName: 'Edge' } }, { type: 'EXECUTE_COMMAND', payload: { command: 'anything' } }])).toThrow('not supported');
    expect(() => voiceActionsToPlan([{ type: 'VOLUME_CONTROL', payload: { action: 'invalid' } }])).toThrow();
    expect(() => voiceActionsToPlan([{ type: 'OPEN_APP', payload: { appName: 'Chrome then take a screenshot' } }])).toThrow();
  });

  it('preserves permission checks for structured plans', async () => {
    const execute = vi.fn();
    const queue = new PcControlQueue({ readPermissions: async () => ({ ...allowed, apps: false }), execute });
    const result = nextEvent(queue, (event) => isTerminalPcState(event.state));
    queue.submit({ source: 'voice', text: 'browser chalao', planText: voiceActionsToPlan([{ type: 'OPEN_APP', payload: { appName: 'Edge' } }]) });
    expect(await result).toMatchObject({ state: 'Failed' });
    expect(execute).not.toHaveBeenCalled();
  });

  it('routes streamed structured actions once and suppresses an unverified success reply', async () => {
    const metadata = `event: metadata\ndata: ${JSON.stringify({ action: { type: 'OPEN_APP', payload: { appName: 'Edge' } } })}\n\n`;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(metadata + metadata + 'event: token\ndata: {"token":"Browser opened successfully."}\n\n')));
    const dispatch = vi.fn<(text: string, recognized?: boolean, plan?: string) => boolean>((_text, recognized) => recognized === true);
    const engine = new VoiceEngine(dispatch);
    const response = vi.fn();
    engine.onResponse(response);
    engine.setMode('offline');
    try {
      await engine.processCommandStreaming('mere liye browser chala dena');
      expect(dispatch).toHaveBeenCalledTimes(2); // Initial local check, then one structured plan.
      expect(dispatch.mock.calls[1]).toEqual(['mere liye browser chala dena', true, 'open app "Edge"']);
      expect(response).not.toHaveBeenCalled();
    } finally {
      engine.cleanup();
      vi.unstubAllGlobals();
    }
  });

  it('announces the real PC result through response listeners and speech', () => {
    const engine = new VoiceEngine();
    const speech = vi.spyOn(engine as unknown as { enqueueChunkToAudioQueue(text: string): void }, 'enqueueChunkToAudioQueue').mockImplementation(() => {});
    const response = vi.fn();
    engine.onResponse(response);
    try {
      engine.announcePcResult('PC action failed: target window unavailable.');
      expect(response).toHaveBeenCalledWith(expect.objectContaining({ replyText: 'PC action failed: target window unavailable.' }));
      expect(speech).toHaveBeenCalledWith('PC action failed: target window unavailable.');
    } finally { engine.cleanup(); }
  });

  it('changes a running scroll speed only after the previous native action settles', async () => {
    const labels: string[] = [];
    let released = false;
    const execute = vi.fn(async (step: { label: string }, signal: AbortSignal) => {
      labels.push(step.label);
      if (labels.length === 1) {
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => {
          setTimeout(() => { released = true; resolve(); }, 10);
        }, { once: true }));
      } else expect(released).toBe(true);
      return 'Verified scroll steps.';
    });
    const queue = new PcControlQueue({ readPermissions: async () => allowed, execute });
    expect(queue.changeScrollSpeed('slower', 'voice')).toBe(false);
    const running = nextEvent(queue, (event) => event.state === 'Running');
    queue.submit({ source: 'voice', text: 'scroll this website slowly' });
    await running;
    const finished = nextEvent(queue, (event) => event.state === 'Finished');
    expect(queue.changeScrollSpeed('slower', 'voice')).toBe(true);
    await finished;
    expect(parseNativePcAction(labels[1])).toMatchObject({ continuous: true, intervalMs: 1800 });
  });

  it('targets the newly launched app in a chained scroll, rather than stale context', async () => {
    const execute = vi.fn().mockResolvedValue('Action processed.');
    const queue = new PcControlQueue({ readPermissions: async () => allowed, execute });
    const first = nextEvent(queue, (event) => event.state === 'Finished');
    queue.submit({ source: 'voice', text: 'open Chrome' });
    await first;
    const second = nextEvent(queue, (event) => event.state === 'Finished');
    queue.submit({ source: 'voice', text: 'open Edge then scroll down' });
    await second;
    expect(parseNativePcAction(execute.mock.calls[2][0].label)).toMatchObject({ kind: 'scroll', window: 'Edge' });
  });
});
