import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextResponse } from 'next/server';

export const recoveryCookie = 'susi_password_recovery';
export const recoveryIntentCookie = 'susi_recovery_requested';
const ttlSeconds = 600;
const recoveryRuntime = globalThis as typeof globalThis & { susiRecoverySecret?: Buffer };
const secret = process.env.SUSI_RECOVERY_SECRET || (recoveryRuntime.susiRecoverySecret ??= randomBytes(32));

function signature(sessionId: string, deadline: number) {
  return createHmac('sha256', secret).update(sessionId + ':' + deadline).digest('hex');
}

export function setRecoveryGrant(response: NextResponse, sessionId: string, secure: boolean) {
  const deadline = Math.floor(Date.now() / 1000) + ttlSeconds;
  response.cookies.set(recoveryCookie, deadline + '.' + signature(sessionId, deadline), {
    httpOnly: true, sameSite: 'strict', secure, path: '/', maxAge: ttlSeconds,
  });
}

export function hasRecoveryGrant(grant: string | undefined, sessionId: string) {
  if (!grant || !/^[0-9]+\.[0-9a-f]{64}$/.test(grant)) return false;
  const [expiry, digest] = grant.split('.');
  const deadline = Number(expiry);
  if (!Number.isSafeInteger(deadline) || deadline <= Math.floor(Date.now() / 1000)) return false;
  return timingSafeEqual(Buffer.from(digest, 'hex'), Buffer.from(signature(sessionId, deadline), 'hex'));
}
