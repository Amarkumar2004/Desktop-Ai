import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openLink, setRunningTasks, showNews } from '../shell';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/tauri', () => ({ invoke }));
// The gate itself needs the pages and the account, which play no part here.
vi.mock('../DesktopSetupGate', () => ({ isNativeDesktop: () => '__TAURI__' in window }));

const open = vi.fn();
const inside = (desktop: boolean) => vi.stubGlobal('window', { open, ...(desktop && { __TAURI__: {} }) });

beforeEach(() => {
  invoke.mockReset().mockResolvedValue(null);
  open.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe('the desktop program around the page', () => {
  it('opens websites in the normal browser', async () => {
    inside(true);
    await openLink('https://example.com/');
    expect(invoke).toHaveBeenCalledWith('open_link', { url: 'https://example.com/' });
    expect(open).not.toHaveBeenCalled();
  });

  it('opens a new tab in a browser, and a window in an older desktop program', async () => {
    inside(false);
    await openLink('https://example.com/');
    expect(invoke).not.toHaveBeenCalled();
    inside(true);
    invoke.mockRejectedValue('command open_link not found');
    await openLink('https://example.com/');
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('passes on news and the number of running tasks, only in the desktop app', async () => {
    inside(true);
    await showNews('Finished', 'Shop for shoes');
    await setRunningTasks(2);
    expect(invoke.mock.calls).toEqual([['show_news', { title: 'Finished', text: 'Shop for shoes' }], ['set_running_tasks', { count: 2 }]]);
    inside(false);
    await showNews('Finished', 'Shop for shoes');
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});
