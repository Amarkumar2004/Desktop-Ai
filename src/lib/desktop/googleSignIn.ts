import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import { desktopGoogleWaitMs } from '@/lib/auth/desktopGoogleTiming';
import { openAuthInBrowser } from './openAuthInBrowser';

const endpoint = '/api/auth/desktop-google';

async function send(action: 'begin' | 'finish' | 'cancel', id?: string, signal?: AbortSignal) {
  const response = await fetchWithDesktopAuth(endpoint, {
    method: 'POST',
    body: JSON.stringify({ action, id }),
    signal,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Google sign-in could not be completed.');
  return data;
}

export function waitForPoll(signal: AbortSignal, intervalMs = 1000) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, intervalMs);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

export async function signInWithGoogleOnDesktop(signal: AbortSignal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(desktopGoogleWaitMs)]);
  const start = await send('begin', undefined, deadline);
  if (typeof start.id !== 'string' || !/^[a-f0-9]{64}$/.test(start.id)) {
    throw new Error('Google sign-in could not be started.');
  }

  try {
    deadline.throwIfAborted();
    await openAuthInBrowser('google', start.id);
    while (!deadline.aborted) {
      await waitForPoll(deadline);
      const data = await send('finish', start.id, deadline);
      if (data.status === 'signed-in') {
        const { invoke } = await import('@tauri-apps/api/tauri');
        void invoke('focus_auth_window').catch(() => {});
        return;
      }
      if (data.status !== 'pending') break;
    }
    throw new Error('Google sign-in could not finish. Start again from SUSI AI.');
  } catch (error) {
    void send('cancel', start.id, AbortSignal.timeout(3000)).catch(() => {});
    if (deadline.aborted && !signal.aborted) {
      throw new Error('Google did not return a sign-in response. Start again and complete account selection in your browser.');
    }
    throw error;
  }
}
