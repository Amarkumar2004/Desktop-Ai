import { expect, it, vi } from 'vitest';
import { chromeSongCommand, chromeSongRequest, executeNativePcAction, normalizePcCommand, parseNativePcAction } from '../consolePcActions';

it.each([
  ['Open the Chrome and play the song.', ''],
  ['Chrome kholo aur gaana chala do', ''],
  ['Chrome kholo aur YouTube pe Tum Hi Ho chala do', 'Tum Hi Ho'],
  ['गूगल क्रोम खोलो और यूट्यूब पर Believer by Imagine Dragons चला दो', 'Believer by Imagine Dragons'],
  ['Open Chrome & play, Believer on YouTube', 'Believer'],
  ['I mean open Chrome and play run song.', 'run song'],
  ['Open Chrome and play Rock and Roll on YouTube', 'Rock and Roll'],
  ['“Open Chrome and play Believer by Imagine Dragons on YouTube', 'Believer by Imagine Dragons'],
  ['“Open Chrome and play “Rock and Roll” on YouTube”', 'Rock and Roll'],
])('recognizes combined Chrome playback request %s', (text, query) => {
  expect(chromeSongRequest(text)).toEqual({ query });
});

it('preserves internal quotes and literal text in a wrapped command', () => {
  const action = 'type “turn into text and then stop” into “Search Box” in Chrome';
  expect(normalizePcCommand(`“${action}`)).toBe(action);
  expect(parseNativePcAction(`“${action}”`)).toEqual({
    kind: 'type', text: 'turn into text and then stop', control: 'Search Box', window: 'Chrome',
  });
});

it('runs the clarified song as two native steps without splitting its title', () => {
  expect(parseNativePcAction('open the Chrome')).toEqual({ kind: 'launch', app: 'Chrome' });
  const [, playback] = chromeSongCommand('Rock and Roll').split(' then ');
  expect(parseNativePcAction(playback)).toEqual({ kind: 'youtube_play', query: 'Rock and Roll' });
});
import { isPcCommand, PcControlQueue } from '../pcControlQueue';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/tauri', () => ({ invoke }));

it('maps spoken app launch and Chrome search to typed native requests', () => {
  expect(parseNativePcAction('Chrome kholo')).toEqual({ kind: 'launch', app: 'Chrome' });
  expect(parseNativePcAction('search for Microsoft Windows in Chrome')).toEqual({
    kind: 'open_url', url: 'https://www.google.com/search?q=Microsoft%20Windows', chrome: true,
  });
});

it.each(['song ki volume ko 5% kr do', 'gaane ki volume ko 5 percent kar do'])(
  'routes and parses the standalone Hinglish command "%s"',
  (text) => {
    expect(isPcCommand(text)).toBe(true);
    expect(parseNativePcAction(text)).toEqual({ kind: 'chrome_volume', operation: 'set', percent: 5 });
  },
);

it('requires an exact window and control to issue native input', () => {
  expect(() => parseNativePcAction('click Save')).toThrow('Unsupported command');
  expect(parseNativePcAction('type Hello into Text Editor in Untitled - Notepad')).toEqual({
    kind: 'type', text: 'Hello', control: 'Text Editor', window: 'Untitled - Notepad',
  });
  expect(parseNativePcAction('scroll down Document in Chrome')).toEqual({
    kind: 'scroll', down: true, control: 'Document', window: 'Chrome',
  });
});

it('parses Chrome playback adjustments and repeated Explorer actions', () => {
  expect(parseNativePcAction('play Tum Hi Ho on yt')).toEqual({ kind: 'youtube_play', query: 'Tum Hi Ho' });
  expect(parseNativePcAction('gaane ka volume kam karo')).toEqual({ kind: 'chrome_volume', operation: 'down' });
  expect(parseNativePcAction('song volume 5% kr do')).toEqual({ kind: 'chrome_volume', operation: 'set', percent: 5 });
  expect(parseNativePcAction('10 seconds peeche karo')).toEqual({ kind: 'seek', seconds: -10 });
  expect(parseNativePcAction('seek forward ten seconds')).toEqual({ kind: 'seek', seconds: 10 });
  expect(parseNativePcAction('दस सेकंड पीछे करो')).toEqual({ kind: 'seek', seconds: -10 });
  expect(parseNativePcAction('open folder "Folder One"')).toEqual({ kind: 'open_folder', path: 'Folder One' });
  expect(parseNativePcAction('keep scrolling down in "Folder One - File Explorer"')).toEqual({
    kind: 'scroll', window: 'Folder One - File Explorer', down: true, continuous: true,
  });
  expect(parseNativePcAction('scroll up 4 times in Explorer')).toEqual({
    kind: 'scroll', window: 'Explorer', down: false, repeat: 4,
  });
  expect(parseNativePcAction('keep scrolling up')).toEqual({ kind: 'scroll', down: false, continuous: true });
});

it('blocks YouTube playback when media is off, even with Apps permission on', async () => {
  const execute = vi.fn();
  const queue = new PcControlQueue({
    execute,
    readPermissions: async () => ({
      enabled: true, apps: true, media: false, screen: true, input: true,
      sensitive: true, fileAccess: true, clipboard: true,
    }),
  });
  const failure = new Promise((resolve) => queue.subscribe((event) => {
    if (event.state === 'Failed') resolve(event.message);
  }));
  queue.submit({ source: 'typed', text: 'play Tum Hi Ho on yt then song volume down' });
  expect(await failure).toContain('Volume and media playback');
  expect(execute).not.toHaveBeenCalled();
});

it('reports native results and errors for the Live Console', async () => {
  invoke.mockResolvedValueOnce('Screenshot saved');
  await expect(executeNativePcAction('take a screenshot', new AbortController().signal))
    .resolves.toBe('Screenshot saved');
  expect(invoke).toHaveBeenLastCalledWith('run_console_pc_action', {
    action: { kind: 'screenshot' }, requestId: expect.any(String),
  });
  invoke.mockRejectedValueOnce('Permissions changed');
  await expect(executeNativePcAction('open Chrome', new AbortController().signal)).rejects.toThrow('Permissions changed');
});

it('does not dispatch a cancelled command', async () => {
  const controller = new AbortController();
  controller.abort();
  invoke.mockClear();
  await expect(executeNativePcAction('open Chrome', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(invoke).not.toHaveBeenCalled();
});

it('checks every step is supported before running a native chain', async () => {
  const execute = vi.fn();
  const queue = new PcControlQueue({
    execute,
    validateStep: ({ label }) => { parseNativePcAction(label); },
    readPermissions: vi.fn(),
  });
  const failure = new Promise((resolve) => {
    queue.subscribe((event) => { if (event.state === 'Failed') resolve(event.message); });
  });
  queue.submit({ source: 'typed', text: 'open Chrome then send a message' });
  expect(await failure).toContain('Unsupported command');
  expect(execute).not.toHaveBeenCalled();
});

it.each([
  ['play Tum Hi Ho on YouTube then song ki volume ko 5% kr do', [
    { kind: 'youtube_play', query: 'Tum Hi Ho' }, { kind: 'chrome_volume', operation: 'set', percent: 5 },
  ]],
  ['open Chrome and take a screenshot', [
    { kind: 'launch', app: 'Chrome' }, { kind: 'screenshot' },
  ]],
  ['Chrome kholo, phir Chrome mein Arijit Singh search karo', [
    { kind: 'launch', app: 'Chrome' },
    { kind: 'open_url', url: 'https://www.google.com/search?q=Arijit%20Singh', chrome: true },
  ]],
  ['type "Wait then paste; put this into notes" into "A in B" in "Untitled - Notepad" then take a screenshot', [
    { kind: 'type', text: 'Wait then paste; put this into notes', control: 'A in B', window: 'Untitled - Notepad' },
    { kind: 'screenshot' },
  ]],
  ['open https://example.com/search;a=b then take a screenshot', [
    { kind: 'open_url', url: 'https://example.com/search;a=b', chrome: false },
    { kind: 'screenshot' },
  ]],
  ['search for Simon and Garfunkel in Chrome', [
    { kind: 'open_url', url: 'https://www.google.com/search?q=Simon%20and%20Garfunkel', chrome: true },
  ]],
])('preserves command arguments in %s', async (text, expected) => {
  const execute = vi.fn(async ({ label }: { label: string }) => {
    expect(parseNativePcAction(label)).toEqual(expected[execute.mock.calls.length - 1]);
  });
  const queue = new PcControlQueue({
    execute,
    validateStep: ({ label }) => { parseNativePcAction(label); },
    readPermissions: async () => ({
      enabled: true, apps: true, screen: true, input: true, sensitive: true,
      fileAccess: true, clipboard: true, media: true,
    }),
  });
  const result = new Promise((resolve) => queue.subscribe((event) => {
    if (event.state === 'WaitingApproval' && event.approvalId !== undefined) {
      queue.decide(event.taskId, event.approvalId, true);
    }
    if (event.state === 'Finished' || event.state === 'Failed') resolve(event.state);
  }));
  queue.submit({ source: 'voice', text: String(text) });
  expect(await result).toBe('Finished');
  expect(execute).toHaveBeenCalledTimes(expected.length);
});
