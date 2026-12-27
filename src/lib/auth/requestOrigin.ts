import type { NextRequest } from 'next/server';

const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);

// Next standalone can normalize loopback URLs to localhost. Preserve the actual
// browser host so redirects keep the original session and PKCE cookies.
export function authRequestOrigin(request: NextRequest): string {
  const { origin, hostname, protocol } = request.nextUrl;
  const host = request.headers.get('host');
  if (protocol !== 'http:' || !loopback.has(hostname) || !host ||
      !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?$/i.test(host)) {
    return origin;
  }
  try {
    return new URL('http://' + host).origin;
  } catch {
    return origin;
  }
}
