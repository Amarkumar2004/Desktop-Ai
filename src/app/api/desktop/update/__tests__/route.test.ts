import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isNewer, RELEASE_ADDRESS } from '@/lib/desktop/update';

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** A new server that has not asked GitHub yet. */
async function server() {
  const { GET } = await import('../route');
  return async (query = '') => (await GET(new Request(`http://127.0.0.1/api/desktop/update${query}`))).json();
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubEnv('SUSI_MANAGED_DESKTOP', '1');
  vi.stubEnv('NEXT_PUBLIC_APP_VERSION', '0.1.24');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('news about a newer desktop app', () => {
  it('compares versions by their numbers', () => {
    expect(isNewer('0.1.10', '0.1.9')).toBe(true);
    expect(isNewer('1.0.0', '0.9.9')).toBe(true);
    expect(isNewer('0.1.9', '0.1.10')).toBe(false);
    expect(isNewer('0.1.9', '0.1.9')).toBe(false);
    expect(isNewer('newest', '0.1.9')).toBe(false);
    expect(isNewer('0.2.0', '')).toBe(false);
  });

  it('tells about a newer version and asks GitHub only once in a while', async () => {
    const fetching = vi.fn(async () => answer({ version: '0.1.25', notes: ['A house for the agents'] }));
    vi.stubGlobal('fetch', fetching);
    const ask = await server();
    expect(await ask()).toEqual({ update: { version: '0.1.25', notes: ['A house for the agents'] }, reached: true });
    await ask();
    expect(fetching).toHaveBeenCalledTimes(1);
    expect(fetching).toHaveBeenCalledWith(RELEASE_ADDRESS, expect.anything());
    vi.advanceTimersByTime(7 * 3_600_000);
    await ask();
    expect(fetching).toHaveBeenCalledTimes(2);
  });

  it('asks at once when the user wants to know, but not at every click', async () => {
    const fetching = vi.fn(async () => answer({ version: '0.1.24', notes: [] }));
    vi.stubGlobal('fetch', fetching);
    const ask = await server();
    await ask();
    vi.advanceTimersByTime(60_000);
    expect(await ask('?now=1')).toEqual({ update: null, reached: true });
    await ask('?now=1');
    expect(fetching).toHaveBeenCalledTimes(2);
  });

  it('keeps what it knows when the internet is gone later', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer({ version: '0.1.25', notes: [] })));
    const ask = await server();
    await ask();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    vi.advanceTimersByTime(60_000);
    expect(await ask('?now=1')).toEqual({ update: { version: '0.1.25', notes: [] }, reached: false });
  });

  it('says nothing about the same version, a broken answer or without internet', async () => {
    for (const [reply, reached] of [
      [() => answer({ version: '0.1.24', notes: [] }), true],
      [() => answer({ version: '<b>9</b>', notes: [] }), false],
      [() => answer('gone', 404), false],
      [() => { throw new TypeError('fetch failed'); }, false],
    ] as const) {
      vi.resetModules();
      vi.stubGlobal('fetch', vi.fn(async () => reply()));
      expect(await (await server())()).toEqual({ update: null, reached });
    }
  });

  it('never asks GitHub from the website', async () => {
    vi.stubEnv('SUSI_MANAGED_DESKTOP', '');
    const fetching = vi.fn();
    vi.stubGlobal('fetch', fetching);
    expect(await (await server())()).toEqual({ update: null, reached: true });
    expect(fetching).not.toHaveBeenCalled();
  });
});
