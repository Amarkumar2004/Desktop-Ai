/**
 * After a few wrong passwords the next try has to wait, and longer each time. The server limits the tries
 * as well. This one is for a PC at which somebody else sits and guesses.
 */
const KEY = 'susi-wrong-passwords';
const FREE_TRIES = 5;
const FIRST_PAUSE_MS = 30_000;
const LONGEST_PAUSE_MS = 15 * 60_000;
const FORGOTTEN_AFTER_MS = 60 * 60_000;

function read(now: number): { count: number; last: number } {
  try {
    const { count, last } = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (Number.isInteger(count) && Number.isFinite(last) && Math.abs(now - last) < FORGOTTEN_AFTER_MS) return { count, last };
  } catch {
    // Not written by this file. Counting starts anew.
  }
  return { count: 0, last: 0 };
}

/** How long nobody may try, in milliseconds. */
export function signInPause(now = Date.now()): number {
  const { count, last } = read(now);
  if (count < FREE_TRIES) return 0;
  const pause = Math.min(LONGEST_PAUSE_MS, FIRST_PAUSE_MS * 2 ** (count - FREE_TRIES));
  return Math.max(0, Math.min(pause, last + pause - now));
}

export function pauseMessage(pause: number): string {
  const seconds = Math.ceil(pause / 1000);
  const time = seconds < 90 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`;
  return `Too many wrong passwords. Try again in ${time}, or choose a new one with "Forgot password".`;
}

export function countWrongPassword(now = Date.now()): void {
  localStorage.setItem(KEY, JSON.stringify({ count: read(now).count + 1, last: now }));
}

export const forgetWrongPasswords = () => localStorage.removeItem(KEY);
