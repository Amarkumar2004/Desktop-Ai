import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/auth/desktop-google/route';
import { GET } from '@/app/auth/desktop-google/[step]/route';

const { exchange } = vi.hoisted(() => ({ exchange: vi.fn() }));
vi.mock('@/lib/security/desktopAuth', () => ({
  DESKTOP_AUTH_HEADER: 'x-susi-desktop-auth',
  validateDesktopAuth: (request: NextRequest) => {
    const id = request.headers.get('x-susi-desktop-auth');
    return { authorized: !!id, sessionId: id };
  },
}));
vi.mock('@/backend/supabase/client', () => ({ getSupabaseUrl: () => 'https://susi.example' }));
vi.mock('@/backend/supabase/server', () => ({
  createServerClient: async () => ({
    auth: {
      signInWithOAuth: async ({ options }: { options: { redirectTo: string } }) => {
        const url = new URL('https://susi.example/auth/v1/authorize');
        url.search = new URLSearchParams({
          provider: 'google', code_challenge_method: 's256', redirect_to: options.redirectTo,
        }).toString();
        return { data: { url: url.href } };
      },
      exchangeCodeForSession: exchange,
    },
  }),
}));

const base = 'http://127.0.0.1:32149';

function desktop(action: string, id?: string, owner: string | null = 'desktop-a', origin = base) {
  const headers = new Headers({ origin, host: '127.0.0.1:32149', 'Content-Type': 'application/json' });
  if (owner) headers.set('x-susi-desktop-auth', owner);
  return POST(new NextRequest(base + '/api/auth/desktop-google', {
    method: 'POST', headers, body: JSON.stringify({ action, id }),
  }));
}

function browser(step: string, query: string, cookie?: string) {
  return GET(new NextRequest(base + '/auth/desktop-google/' + step + '?' + query, {
    headers: cookie ? { host: '127.0.0.1:32149', cookie } : { host: '127.0.0.1:32149' },
  }), { params: Promise.resolve({ step }) });
}

async function start() {
  const launch = await desktop('begin');
  expect(launch.status).toBe(200);
  const { id } = await launch.json();
  const opened = await browser('start', 'flow=' + id);
  expect(opened.status).toBe(307);
  const cookie = opened.headers.get('set-cookie')?.split(';')[0];
  return { id, opened, cookie };
}

describe('desktop Google sign-in', () => {
  beforeEach(() => exchange.mockReset());

  it('keeps the browser callback bound to the desktop flow and exchanges once in the app', async () => {
    const { id, opened, cookie } = await start();
    const upstream = new URL(opened.headers.get('location')!);
    expect(upstream.searchParams.get('redirect_to')).toBe(base + '/auth/desktop-google/callback');
    expect(opened.headers.get('set-cookie')).toContain('HttpOnly');
    expect(await (await desktop('finish', id)).json()).toEqual({ status: 'pending' });
    expect((await browser('callback', 'code=test-code')).status).toBe(400);
    expect((await browser('callback', 'code=test-code', cookie)).status).toBe(200);
    expect(exchange).not.toHaveBeenCalled();
    expect((await desktop('finish', id, 'another-desktop')).status).toBe(410);
    exchange.mockResolvedValue({ data: { session: {} } });

    expect(await (await desktop('finish', id)).json()).toEqual({ status: 'signed-in' });
    expect(exchange).toHaveBeenCalledWith('test-code');
    expect((await desktop('finish', id)).status).toBe(410);
    expect((await browser('callback', 'code=test-code', cookie)).status).toBe(400);
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it('rejects requests without the native session or with a different origin', async () => {
    expect((await desktop('begin', undefined, null)).status).toBe(401);
    expect((await desktop('begin', undefined, 'desktop-a', 'https://example.com')).status).toBe(403);
  });

  it('revokes a cancelled attempt and reports provider cancellation', async () => {
    const cancelled = await start();
    expect(await (await desktop('cancel', cancelled.id)).json()).toEqual({ status: 'cancelled' });
    expect((await browser('callback', 'code=test-code', cancelled.cookie)).status).toBe(400);

    const providerDenied = await start();
    await browser('callback', 'error=access_denied', providerDenied.cookie);
    expect((await desktop('finish', providerDenied.id)).status).toBe(400);
    expect(exchange).not.toHaveBeenCalled();
  });

  it('keeps a browser attempt alive beyond five minutes and expires it after fifteen', async () => {
    vi.useFakeTimers();
    try {
      const attempt = await start();
      vi.setSystemTime(Date.now() + 6 * 60_000);
      expect(await (await desktop('finish', attempt.id)).json()).toEqual({ status: 'pending' });
      vi.setSystemTime(Date.now() + 10 * 60_000);
      expect((await browser('callback', 'code=test-code', attempt.cookie)).status).toBe(400);
      expect((await desktop('finish', attempt.id)).status).toBe(410);
    } finally {
      vi.useRealTimers();
    }
  });
});
