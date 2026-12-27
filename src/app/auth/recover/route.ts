import { authRequestOrigin } from '@/lib/auth/requestOrigin';
import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/backend/supabase/server';
import { recoveryIntentCookie, setRecoveryGrant } from '@/lib/auth/recovery';

export async function GET(request: NextRequest) {
  const failure = () => NextResponse.redirect(new URL('/forgot-password?recoveryError=1', authRequestOrigin(request)));
  const code = request.nextUrl.searchParams.get('code');
  if (!code || !request.cookies.has(recoveryIntentCookie)) return failure();

  const supabase = await createClient();
  if (!supabase) return failure();
  const result = await supabase.auth.exchangeCodeForSession(code);
  const session = result.data.session;
  if (result.error || !session) return failure();

  const claims = await supabase.auth.getClaims(session.access_token);
  const id = claims.data?.claims.session_id;
  if (claims.error || !id) return failure();

  const response = NextResponse.redirect(new URL('/reset-password', authRequestOrigin(request)));
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.cookies.set(recoveryIntentCookie, '', { path: '/auth/recover', maxAge: 0 });
  setRecoveryGrant(response, id, request.nextUrl.protocol === 'https:');
  return response;
}
