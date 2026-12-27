
import { describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { authRequestOrigin } from '@/lib/auth/requestOrigin';
import { safeAuthRedirect } from '@/lib/auth/redirect';
import { requiresMfa } from '@/lib/auth/assurance';
import { hasRecoveryGrant, recoveryCookie, setRecoveryGrant } from '@/lib/auth/recovery';
import { POST as reset } from '@/app/api/auth/recovery/route';
import { POST as stream } from '@/app/api/voice/stream/route';
import { POST as stt } from '@/app/api/voice/stt/route';
import { POST as tts } from '@/app/api/voice/tts/route';

describe('Authentication boundaries', () => {
  it('preserves the loopback host that owns the desktop browser cookies', () => {
    const builtInServer = new NextRequest('http://localhost:32149/auth/recover', {
      headers: { host: '127.0.0.1:32149' },
    });
    const untrustedHost = new NextRequest('http://localhost:32149/auth/recover', {
      headers: { host: 'example.com' },
    });
    expect(authRequestOrigin(builtInServer)).toBe('http://127.0.0.1:32149');
    expect(authRequestOrigin(untrustedHost)).toBe('http://localhost:32149');
  });

  it.each(['//example.com', '/\\example.com', 'https://example.com', '/%2fexample.com', '/%5cexample.com', '/login',
    '/auth/callback', '/api/voice/stream', '/account/..//example.com'])('rejects invalid login destination %s', (value) => {
    expect(safeAuthRedirect(value)).toBe('/');
  });

  it('preserves safe local destinations with a query and fragment', () => {
    expect(safeAuthRedirect('/account?tab=security#password')).toBe('/account?tab=security#password');
  });

  it('requires a matching verified AAL2 claim for a user with an enrolled factor', async () => {
    const user = { id: 'test-user', factors: [{ status: 'verified' }] } as User;
    const getClaims = vi.fn().mockResolvedValue({ data: { claims: { sub: user.id, aal: 'aal1' } } });
    const auth = { getClaims } as unknown as SupabaseClient['auth'];
    expect(await requiresMfa(auth, user)).toBe(true);
    getClaims.mockResolvedValue({ data: { claims: { sub: 'another-user', aal: 'aal2' } } });
    expect(await requiresMfa(auth, user)).toBe(true);
    getClaims.mockResolvedValue({ data: { claims: { sub: user.id, aal: 'aal2' } } });
    expect(await requiresMfa(auth, user)).toBe(false);
  });

  it('binds a short-lived recovery grant to its verified session', () => {
    const response = NextResponse.json({});
    setRecoveryGrant(response, 'recovery-session', true);
    const cookie = response.cookies.get(recoveryCookie);
    expect(cookie?.httpOnly).toBe(true);
    expect(hasRecoveryGrant(cookie?.value, 'recovery-session')).toBe(true);
    expect(hasRecoveryGrant(cookie?.value, 'another-session')).toBe(false);
  });

  it('rejects cross-origin password recovery before processing the body', async () => {
    const request = new NextRequest('http://localhost:3000/api/auth/recovery', { method: 'POST',
      headers: { origin: 'https://example.com' }, body: JSON.stringify({ password: 'NewPassword123' }) });
    expect((await reset(request)).status).toBe(403);
  });

  it.each([['stream', stream], ['stt', stt], ['tts', tts]])('requires authentication for voice %s', async (name, handler) => {
    const request = new NextRequest('http://localhost:3000/api/voice/' + name, { method: 'POST' });
    expect((await handler(request)).status).toBe(401);
  });
});
