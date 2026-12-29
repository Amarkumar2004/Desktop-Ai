import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { countWrongPassword, forgetWrongPasswords, pauseMessage, signInPause } from '../wrongPasswords';

const NOW = Date.parse('2026-12-29T10:00:00Z');
let saved: Map<string, string>;

beforeEach(() => {
  saved = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

const guess = (times: number, at = NOW) => { for (let i = 0; i < times; i++) countWrongPassword(at); };

describe('wrong passwords', () => {
  it('lets a person mistype, then asks for a longer and longer pause', () => {
    guess(4);
    expect(signInPause(NOW)).toBe(0);
    guess(1);
    expect(signInPause(NOW)).toBe(30_000);
    expect(signInPause(NOW + 29_000)).toBe(1_000);
    expect(signInPause(NOW + 30_000)).toBe(0);
    guess(1, NOW + 30_000);
    expect(signInPause(NOW + 30_000)).toBe(60_000);
    guess(20, NOW + 90_000);
    expect(signInPause(NOW + 90_000)).toBe(15 * 60_000);
  });

  it('is over after the right password, after an hour, and when the clock was changed', () => {
    guess(6);
    expect(signInPause(NOW + 60 * 60_000)).toBe(0);
    expect(signInPause(NOW - 10 * 60_000)).toBe(60_000);
    forgetWrongPasswords();
    expect(signInPause(NOW)).toBe(0);
    saved.set('susi-wrong-passwords', 'not json');
    expect(signInPause(NOW)).toBe(0);
  });

  it('says how long it takes', () => {
    expect(pauseMessage(29_400)).toContain('30 seconds');
    expect(pauseMessage(15 * 60_000)).toContain('15 minutes');
  });
});
