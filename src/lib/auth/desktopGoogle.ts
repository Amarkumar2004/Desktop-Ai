import { randomBytes } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { authRequestOrigin } from './requestOrigin';
import { desktopGoogleWaitMs } from './desktopGoogleTiming';

type Attempt = {
  owner: string;
  expiresAt: number;
  status:
    | { type: 'ready'; authorizeUrl: string }
    | { type: 'browser'; browserKey: string }
    | { type: 'returned'; code: string | null };
};

const runtime = globalThis as typeof globalThis & { susiGoogleSignIns?: Map<string, Attempt> };
const attempts = runtime.susiGoogleSignIns ??= new Map<string, Attempt>();
export const desktopGoogleCallbackPath = '/auth/desktop-google/callback';
export const desktopGoogleBrowserCookie = 'susi_google_callback';

export const desktopGoogleHeaders = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
};

export function desktopGoogleOrigin(request: NextRequest): string | null {
  const origin = authRequestOrigin(request);
  return origin === 'http://127.0.0.1:32149' || origin === 'http://localhost:3000' ? origin : null;
}

export function googleFlowId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function currentAttempt(id: string, owner?: string) {
  const attempt = attempts.get(id);
  if (!attempt) return;
  if (attempt.expiresAt <= Date.now()) {
    attempts.delete(id);
    return;
  }
  if (!owner || attempt.owner === owner) return attempt;
}

export function newGoogleFlowId() {
  return randomBytes(32).toString('hex');
}

export function beginDesktopGoogle(id: string, owner: string, authorizeUrl: string) {
  const now = Date.now();
  for (const [key, attempt] of attempts) {
    if (attempt.expiresAt <= now || attempt.owner === owner) attempts.delete(key);
  }
  if (attempts.size >= 32) return false;
  attempts.set(id, { owner, expiresAt: now + desktopGoogleWaitMs, status: { type: 'ready', authorizeUrl } });
  return true;
}

export function openDesktopGoogle(id: string) {
  const attempt = currentAttempt(id);
  if (attempt?.status.type !== 'ready') return;
  const { authorizeUrl } = attempt.status;
  const browserKey = newGoogleFlowId();
  attempt.status = { type: 'browser', browserKey };
  return { authorizeUrl, browserKey, maxAge: Math.max(1, Math.ceil((attempt.expiresAt - Date.now()) / 1000)) };
}

export function decodeDesktopGoogleCookie(value?: string) {
  if (!value) return null;
  const parts = value.split('.');
  if (parts.length !== 2 || !googleFlowId(parts[0]) || !googleFlowId(parts[1])) return null;
  return { id: parts[0], browserKey: parts[1] };
}

export function returnDesktopGoogle(id: string, browserKey: string | undefined, code: string | null) {
  const attempt = currentAttempt(id);
  if (attempt?.status.type !== 'browser' || attempt.status.browserKey !== browserKey) return false;
  attempt.status = { type: 'returned', code };
  return true;
}

export function pollDesktopGoogle(id: string, owner: string) {
  const attempt = currentAttempt(id, owner);
  if (!attempt) return { type: 'expired' } as const;
  if (attempt.status.type !== 'returned') return { type: 'pending' } as const;
  attempts.delete(id);
  return attempt.status;
}

export function cancelDesktopGoogle(id: string, owner: string) {
  if (currentAttempt(id, owner)) attempts.delete(id);
}
