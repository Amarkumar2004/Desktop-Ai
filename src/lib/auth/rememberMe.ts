/**
 * "Remember me" on the sign-in page. Without it the sign-in ends when the browser or the SUSI
 * window closes. Its cookies are then written without an age, which Supabase would always give them.
 */
const SIGN_OUT_ON_CLOSE = 'susi_sign_out_on_close';

interface Cookie { name: string; value: string }

export function endsOnClose(cookies: Cookie[]): boolean {
  return cookies.some(({ name, value }) => name === SIGN_OUT_ON_CLOSE && value === '1');
}

/** An age of 0 deletes a cookie, so that one always stays. */
export function withSignInLength<Options extends { maxAge?: number; expires?: Date }, Item extends Cookie & { options?: Options }>(
  toSet: Item[], present: Cookie[],
): Item[] {
  if (!endsOnClose(present)) return toSet;
  return toSet.map((cookie) => (cookie.options?.maxAge
    ? { ...cookie, options: { ...cookie.options, maxAge: undefined, expires: undefined } }
    : cookie));
}

/** Call it before signing in, because signing in writes the cookies. */
export function rememberSignIn(remember: boolean): void {
  document.cookie = `${SIGN_OUT_ON_CLOSE}=${remember ? '; Max-Age=0' : '1'}; Path=/; SameSite=Lax`;
}
