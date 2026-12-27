import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/auth/desktop-confirmation/route';
import { GET } from '@/app/auth/desktop-confirmation/route';

const { signUp, exchange, signOut } = vi.hoisted(() => ({ signUp: vi.fn(), exchange: vi.fn(), signOut: vi.fn() }));
vi.mock('@/backend/supabase/server', () => ({
  createServerClient: async () => ({ auth: { signUp, exchangeCodeForSession: exchange, signOut } }),
}));
vi.mock('@/lib/security/desktopAuth', () => ({
  DESKTOP_AUTH_HEADER: 'x-susi-desktop-auth',
  validateDesktopAuth: (request: NextRequest) => {
    const id = request.headers.get('x-susi-desktop-auth');
    return { authorized: !!id, sessionId: id };
  },
}));

const origin = 'http://127.0.0.1:32149';
const email = 'tester@example.test';

function desktop(body: object, owner: string | null = 'test-owner', sender = origin) {
  const headers = new Headers({ host: new URL(origin).host, origin: sender });
  if (owner) headers.set('x-susi-desktop-auth', owner);
  return POST(new NextRequest(origin + '/api/auth/desktop-confirmation', {
    method: 'POST', headers, body: JSON.stringify(body),
  }));
}
const details = { action: 'begin', email, password: 'TestPassword21', fullName: 'Tester', workspaceName: 'Test' };

async function begin() {
  const result = await desktop(details);
  expect(result.status).toBe(200);
  const { id } = await result.json();
  const redirectTo = signUp.mock.calls.at(-1)?.[0].options.emailRedirectTo;
  expect(redirectTo).toBe(origin + '/auth/desktop-confirmation?flow=' + id);
  return id;
}

function browser(id: string) {
  return GET(new NextRequest(origin + '/auth/desktop-confirmation?flow=' + id + '&code=test-code',
    { headers: { host: new URL(origin).host } }));
}

describe('desktop email confirmation', () => {
  beforeEach(() => {
    signUp.mockReset().mockResolvedValue({ data: { session: null }, error: null });
    exchange.mockReset().mockResolvedValue({ data: { session: { user: { email } } }, error: null });
    signOut.mockReset().mockResolvedValue({ error: null });
  });

  it('finishes confirmation in the original desktop session from an external browser only once', async () => {
    const id = await begin();
    expect(await (await desktop({ action: 'finish', id })).json()).toEqual({ status: 'pending' });
    expect(browser(id).status).toBe(200);
    expect(exchange).not.toHaveBeenCalled();
    expect((await desktop({ action: 'finish', id }, 'different-owner')).status).toBe(410);
    expect(await (await desktop({ action: 'finish', id })).json()).toEqual({ status: 'signed-in' });
    expect(exchange).toHaveBeenCalledExactlyOnceWith('test-code');
    expect(browser(id).status).toBe(400);
  });

  it('distinguishes email delivery throttling and rejects non-desktop requests', async () => {
    expect((await desktop(details, null)).status).toBe(401);
    expect((await desktop(details, 'test-owner', 'https://example.test')).status).toBe(403);
    signUp.mockResolvedValue({ data: { session: null }, error: { code: 'over_email_send_rate_limit', status: 429 } });
    const rateLimited = await desktop(details);
    expect(rateLimited.status).toBe(429);
    expect((await rateLimited.json()).error).toMatch(/Confirmation emails are temporarily limited/);
  });

  it('drops a session returned for a different email address', async () => {
    const id = await begin();
    exchange.mockResolvedValue({ data: { session: { user: { email: 'other@example.test' } } }, error: null });
    expect(browser(id).status).toBe(200);
    expect((await desktop({ action: 'finish', id })).status).toBe(401);
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });
});
