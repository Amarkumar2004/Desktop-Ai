import { authRequestOrigin } from '@/lib/auth/requestOrigin';
import { NextResponse, type NextRequest } from 'next/server';
import { updateSession } from '@/backend/supabase/middleware';
import { mfaChallengePath, safeAuthRedirect } from '@/lib/auth/redirect';

const AUTH_PAGES = ['/login', '/signup', '/forgot-password'];

export async function middleware(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;
  if (pathname === '/auth/callback' || pathname === '/auth/recover' || pathname === '/api/auth/providers' ||
      pathname === '/api/auth/desktop-google' || pathname.startsWith('/auth/desktop-google/') ||
      pathname === '/api/auth/desktop-confirmation' || pathname === '/auth/desktop-confirmation') return NextResponse.next();

  const { response, user, mfaPending } = await updateSession(request);
  if (pathname.startsWith('/api/')) return response;

  function redirect(path: string) {
    const result = NextResponse.redirect(new URL(path, authRequestOrigin(request)));
    response.cookies.getAll().forEach((cookie) => result.cookies.set(cookie));
    result.headers.set('Cache-Control', 'private, no-store');
    return result;
  }

  const authPage = AUTH_PAGES.includes(pathname);
  const next = authPage ? safeAuthRedirect(searchParams.get('next')) : pathname + search;
  if (user && mfaPending && pathname !== '/auth/mfa') return redirect(mfaChallengePath(next));

  const protectedPage = pathname === '/account' || pathname.startsWith('/account/') || pathname === '/auth/mfa';
  if (!user && protectedPage) {
    const loginNext = pathname === '/auth/mfa' ? safeAuthRedirect(searchParams.get('next')) : next;
    return redirect('/login?' + new URLSearchParams({ next: loginNext }));
  }

  if (user && authPage && !(pathname === '/forgot-password' && searchParams.has('recoveryError'))) {
    return redirect(next);
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js)$).*)'],
};
