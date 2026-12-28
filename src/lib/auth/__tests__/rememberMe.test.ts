import { describe, expect, it } from 'vitest';
import { endsOnClose, withSignInLength } from '@/lib/auth/rememberMe';

const session = { name: 'sb-project-auth-token.0', value: 'part', options: { path: '/', maxAge: 34_560_000 } };
const oldPart = { name: 'sb-project-auth-token.1', value: '', options: { path: '/', maxAge: 0 } };
const notRemembered = [{ name: 'susi_sign_out_on_close', value: '1' }];

describe('Remember me', () => {
  it('keeps the long age by default', () => {
    expect(withSignInLength([session, oldPart], [{ name: 'theme', value: '1' }])).toEqual([session, oldPart]);
    expect(endsOnClose([{ name: 'susi_sign_out_on_close', value: '' }])).toBe(false);
  });

  it('writes a sign-in that ends with the window, and still deletes old parts', () => {
    const [kept, deleted] = withSignInLength([session, oldPart], notRemembered);
    expect(kept.options).toEqual({ path: '/', maxAge: undefined, expires: undefined });
    expect(kept.value).toBe('part');
    expect(deleted.options.maxAge).toBe(0);
    expect(session.options.maxAge).toBe(34_560_000);
  });
});
