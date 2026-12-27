import { authRequestOrigin } from '@/lib/auth/requestOrigin';
import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/backend/supabase/server';
import { safeAuthRedirect } from '@/lib/auth/redirect';

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');
  function redirect(path: string) {
    const response = NextResponse.redirect(new URL(path, authRequestOrigin(request)));
    response.cookies.set('susi_oauth_next', '', { path: '/auth/callback', maxAge: 0 });
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('Referrer-Policy', 'no-referrer');
    return response;
  }

  if (!code) return redirect('/login?authError=1');
  const supabase = await createClient();
  if (!supabase) return redirect('/login?authError=1');
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.session) return redirect('/login?authError=1');

  return redirect(safeAuthRedirect(request.cookies.get('susi_oauth_next')?.value));
}
