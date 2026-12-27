import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import { waitForPoll } from './googleSignIn';

const endpoint = '/api/auth/desktop-confirmation';

async function send(body: object, signal?: AbortSignal) {
  const response = await fetchWithDesktopAuth(endpoint, {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Could not verify your email.');
  return result;
}

export async function beginDesktopSignup(input: { email: string; password: string; fullName: string; workspaceName: string }) {
  const result = await send({ action: 'begin', ...input }, AbortSignal.timeout(20_000));
  if (result.status === 'signed-in') return { signedIn: true } as const;
  if (result.status !== 'pending' || typeof result.id !== 'string' || !/^[a-f0-9]{64}$/.test(result.id)) {
    throw new Error('Could not start email verification.');
  }
  return { signedIn: false, id: result.id } as const;
}

export async function waitForDesktopConfirmation(id: string, signal: AbortSignal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(15 * 60_000)]);
  try {
    for (;;) {
      await waitForPoll(deadline, 2000);
      const result = await send({ action: 'finish', id }, deadline);
      if (result.status === 'signed-in') {
        const { invoke } = await import('@tauri-apps/api/tauri');
        void invoke('focus_auth_window').catch(() => {});
        return;
      }
      if (result.status !== 'pending') throw new Error('Could not verify your email.');
    }
  } catch (error) {
    void send({ action: 'cancel', id }, AbortSignal.timeout(3000)).catch(() => {});
    if (deadline.aborted && !signal.aborted) {
      throw new Error('Automatic sign-in expired. Confirm your email, then sign in with your password.');
    }
    throw error;
  }
}
