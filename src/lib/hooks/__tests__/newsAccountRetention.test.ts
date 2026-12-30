import { describe, expect, it } from 'vitest';
import { isNewsArticleActive, parseTimestampMs } from '../useNewsMonitoring';

const hour = 60 * 60_000;
const signup = Date.parse('2026-11-23T00:00:00Z');
const at = (timestamp: number) => ({ seendate: new Date(timestamp).toISOString() });

describe('account news retention', () => {
  it('does not inherit articles published before signup even when fetched after signup', () => {
    const beforeSignup = { ...at(signup - 1), ingestedAtMs: signup + hour };
    expect(isNewsArticleActive(beforeSignup, signup, signup + hour)).toBe(false);
    expect(isNewsArticleActive(at(signup), signup, signup + hour)).toBe(true);
  });

  it('expires a story after 24 hours without extending it on recache', () => {
    const story = { ...at(signup), ingestedAtMs: signup + 10 * hour };
    expect(isNewsArticleActive(story, signup, signup + 24 * hour - 1)).toBe(true);
    expect(isNewsArticleActive(story, signup, signup + 24 * hour)).toBe(false);
    expect(isNewsArticleActive(at(signup + 24 * hour), signup, signup + 24 * hour)).toBe(true);
  });

  it('supports compact source timestamps and discards undated articles', () => {
    expect(parseTimestampMs('20261123T000000Z')).toBe(signup);
    expect(isNewsArticleActive({ seendate: '' }, signup, signup + hour)).toBe(false);
    expect(isNewsArticleActive({ seendate: '', ingestedAtMs: signup }, signup, signup + hour)).toBe(true);
  });
});
