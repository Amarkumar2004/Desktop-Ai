import { authRequestOrigin } from '@/lib/auth/requestOrigin';
import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/backend/supabase/server';
import { requiresMfa } from '@/lib/auth/assurance';
import { hasRecoveryGrant, recoveryCookie, recoveryIntentCookie, setRecoveryGrant } from '@/lib/auth/recovery';

function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: NextRequest) {
  if (request.headers.get('origin') !== authRequestOrigin(request)) {
    return json({ error: 'Cross-origin request rejected' }, 403);
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ error: 'Invalid request' }, 400);
  const supabase = await createClient();
  if (!supabase) return json({ error: 'Account service unavailable' }, 503);

  if (body.email !== undefined && body.code === undefined) {
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return json({ error: 'Enter a valid email address.' }, 400);
    }
    const redirectTo = new URL('/auth/recover', authRequestOrigin(request)).href;
    const result = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    if (result.error?.status === 429) {
      return json({ error: 'Too many recovery requests. Try again later.' }, 429);
    }
    if (result.error && (result.error.status ?? 500) >= 500) {
      return json({ error: 'The recovery email service is unavailable. Try again later.' }, 503);
    }
    const response = json({ success: true });
    response.cookies.set(recoveryIntentCookie, '1', {
      httpOnly: true, sameSite: 'lax', secure: request.nextUrl.protocol === 'https:',
      path: '/auth/recover', maxAge: 3600,
    });
    return response;
  }

  if (body.code !== undefined && body.factorId === undefined) {
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    if (!email || email.length > 254 || typeof body.code !== 'string' || !/^[0-9]{6,10}$/.test(body.code)) {
      return json({ error: 'Enter your email and the recovery code from your inbox.' }, 400);
    }
    const verification = await supabase.auth.verifyOtp({ email, token: body.code, type: 'recovery' });
    if (verification.error || !verification.data.session) {
      return json({ error: 'The recovery code is invalid or has expired.' }, 401);
    }
    const claims = await supabase.auth.getClaims(verification.data.session.access_token);
    const sessionId = claims.data?.claims.session_id;
    if (!sessionId || claims.error) return json({ error: 'Could not verify the recovery session.' }, 401);
    const response = json({ success: true });
    setRecoveryGrant(response, sessionId, request.nextUrl.protocol === 'https:');
    return response;
  }

  const grant = request.cookies.get(recoveryCookie)?.value;
  if (!grant) return json({ error: 'Verify a new password recovery code from your email.' }, 401);
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return json({ error: 'The recovery session has expired.' }, 401);
  const claims = await supabase.auth.getClaims();
  const sessionId = claims.data?.claims.session_id;
  if (!sessionId || claims.error || !hasRecoveryGrant(grant, sessionId)) {
    return json({ error: 'The recovery session has expired. Request a new code.' }, 401);
  }
  if (body.factorId !== undefined) {
    if (typeof body.factorId !== 'string' || typeof body.code !== 'string' ||
        !/^[0-9]{6}$/.test(body.code) ||
        !data.user.factors?.some((factor) => factor.id === body.factorId && factor.status === 'verified')) {
      return json({ error: 'Enter a valid authenticator code.' }, 400);
    }
    const verification = await supabase.auth.mfa.challengeAndVerify({ factorId: body.factorId, code: body.code });
    if (verification.error) return json({ error: 'The authenticator code could not be verified.' }, 403);
    const nextClaims = await supabase.auth.getClaims(verification.data.access_token);
    const nextSessionId = nextClaims.data?.claims.session_id;
    if (!nextSessionId || nextClaims.error || nextClaims.data?.claims.sub !== data.user.id ||
        nextClaims.data?.claims.aal !== 'aal2') {
      return json({ error: 'Could not verify the updated recovery session.' }, 401);
    }
    const response = json({ success: true });
    setRecoveryGrant(response, nextSessionId, request.nextUrl.protocol === 'https:');
    return response;
  }

  const password = body.password;
  if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password, 'utf8') > 72 ||
      !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return json({ error: 'Use at least 8 characters, with an uppercase letter and a number, up to 72 bytes.' }, 400);
  }
  if (await requiresMfa(supabase.auth, data.user)) {
    return json({ error: 'Verify your authenticator code before resetting your password.' }, 403);
  }
  const updated = await supabase.auth.updateUser({ password });
  if (updated.error) return json({ error: updated.error.message }, 400);

  const signOut = await supabase.auth.signOut({ scope: 'global' });
  const response = json({ success: true, sessionsRevoked: !signOut.error });
  response.cookies.set(recoveryCookie, '', { path: '/', maxAge: 0 });
  return response;
}
