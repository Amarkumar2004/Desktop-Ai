import { newGoogleFlowId } from './desktopGoogle';

const lifetime = 15 * 60_000;
type Attempt = { owner: string; email: string; expires: number; code?: string };
const scope = globalThis as typeof globalThis & { susiDesktopConfirmations?: Map<string, Attempt> };
const attempts = scope.susiDesktopConfirmations ??= new Map<string, Attempt>();

export function createDesktopConfirmation(owner: string, email: string) {
  for (const [id, attempt] of attempts) {
    if (attempt.owner === owner || attempt.expires <= Date.now()) attempts.delete(id);
  }
  if (attempts.size >= 32) return null;
  const id = newGoogleFlowId();
  attempts.set(id, { owner, email, expires: Date.now() + lifetime });
  return id;
}

function find(id: string) {
  const attempt = attempts.get(id);
  if (!attempt) return;
  if (attempt.expires <= Date.now()) {
    attempts.delete(id);
    return;
  }
  return attempt;
}

export function deliverDesktopConfirmation(id: string, code: string) {
  const attempt = find(id);
  if (!attempt || attempt.code) return false;
  attempt.code = code;
  return true;
}

export function readDesktopConfirmation(id: string, owner: string) {
  const attempt = find(id);
  if (!attempt || attempt.owner !== owner) return { status: 'expired' } as const;
  if (!attempt.code) return { status: 'pending' } as const;
  attempts.delete(id);
  return { status: 'confirmed', code: attempt.code, email: attempt.email } as const;
}

export function cancelDesktopConfirmation(id: string, owner: string) {
  if (find(id)?.owner === owner) attempts.delete(id);
}
