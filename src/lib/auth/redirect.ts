const authPaths = new Set(['/login', '/signup', '/forgot-password', '/reset-password']);
const internalOrigin = 'https://susi.invalid';

export function safeAuthRedirect(value: string | null | undefined): string {
  if (!value?.startsWith('/') || value.startsWith('//') || /[\\\x00-\x20\x7f]/.test(value)) return '/';
  try {
    const url = new URL(value, internalOrigin);
    const path = decodeURIComponent(url.pathname);
    if (
      url.origin !== internalOrigin || path.startsWith('//') || /[\\\x00-\x1f\x7f]/.test(path) ||
      authPaths.has(path.toLowerCase().replace(/\/$/, '')) ||
      /^\/(?:auth|api)(?:\/|$)/i.test(path)
    ) return '/';
    return url.pathname + url.search + url.hash;
  } catch {
    return '/';
  }
}

export function mfaChallengePath(next: string): string {
  return '/auth/mfa?' + new URLSearchParams({ next: next === '/reset-password' ? next : safeAuthRedirect(next) });
}
