import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setBrowserProviderOwner } from '@/lib/ai/providerVault';
import { forget, notes, remember } from '../notes';
import { planned, remind, reminders, takeDue } from '../reminders';

const NOW = new Date(2026, 11, 29, 16, 30).getTime();
const at = (hour: number, minute = 0, day = 29) => new Date(2026, 11, day, hour, minute).getTime();

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) });
  vi.stubGlobal('window', new EventTarget());
});
afterEach(() => {
  setBrowserProviderOwner(null);
  vi.unstubAllGlobals();
});

describe('reminders', () => {
  it('understands minutes, a time of day and a date', () => {
    expect(remind({ text: 'दवाई लेनी है', in_minutes: 10 }, NOW)).toMatch(/^Planned for Tuesday, 29 December.*4:40/);
    remind({ text: 'Call', at: '17:00' }, NOW);
    remind({ text: 'Milk', at: '8:15' }, NOW);
    remind({ text: 'Party', at: '2026-12-31 20:00' }, NOW);
    expect(reminders.read().map((item) => item.at)).toEqual([at(16, 40), at(17), at(8, 15, 30), at(20, 0, 31)]);
  });

  it('plans nothing that is not clear', () => {
    for (const wish of [{ in_minutes: 5 }, { text: 'x' }, { text: 'x', at: 'later' }, { text: 'x', at: '25:00' }, { text: 'x', at: '2026-12-01 10:00' },
      { text: 'x', in_minutes: 9e9 }, { text: 'x', in_minutes: 5, steps: ['format the disk'] }]) {
      expect(remind(wish, NOW)).toMatch(/^Nothing was planned/);
    }
    expect(reminders.read()).toEqual([]);
  });

  it('comes once, every day when that was asked for, and says when it is late', () => {
    remind({ text: 'Water', in_minutes: 1, daily: true }, NOW);
    remind({ text: 'Music', in_minutes: 1, steps: ['play "Kesariya" on YouTube'] }, NOW);
    remind({ text: 'Later', in_minutes: 90 }, NOW);
    expect(takeDue(NOW)).toEqual([]);
    expect(takeDue(NOW + 70_000)).toMatchObject([{ text: 'Water', late: false }, { text: 'Music', late: false, steps: ['play "Kesariya" on YouTube'] }]);
    expect(takeDue(NOW + 70_000)).toEqual([]);
    expect(reminders.read()).toMatchObject([{ text: 'Water', at: at(16, 31, 30) }, { text: 'Later' }]);
    expect(takeDue(NOW + 100 * 60_000)).toMatchObject([{ text: 'Later', late: true }]);
  });

  it('names and cancels what is planned', () => {
    expect(planned('')).toBe('Nothing is planned.');
    remind({ text: 'दवाई लेनी है', in_minutes: 10 }, NOW);
    remind({ text: 'Call Meera', in_minutes: 5, daily: true }, NOW);
    expect(planned('')).toMatch(/^Planned: "Call Meera" every day.*"दवाई लेनी है"/);
    expect(planned('दवाई')).toBe('Cancelled: "दवाई लेनी है".');
    expect(planned('unknown')).toMatch(/^Nothing was cancelled\. Planned are: "Call Meera"/);
    expect(planned('all')).toContain('Cancelled');
    expect(reminders.read()).toEqual([]);
  });
});

describe('notes', () => {
  it('keeps each note once and forgets it again', () => {
    expect(remember('The user has a shop in Delhi.')).toMatch(/^Kept/);
    expect(remember('the user has a shop in delhi')).toBe('This is known already.');
    remember('The user likes tea');
    expect(forget('coffee')).toMatch(/^Nothing was forgotten/);
    expect(forget('shop in Delhi')).toMatch(/^Forgotten: "The user has a shop/);
    expect(notes.read()).toEqual(['The user likes tea']);
  });

  it('belongs to one account, never to the next one on the same PC', () => {
    setBrowserProviderOwner('anna');
    remember('Anna is a doctor');
    setBrowserProviderOwner('ben');
    expect(notes.read()).toEqual([]);
    expect(forget('all')).toBe('There are no notes.');
    setBrowserProviderOwner('anna');
    expect(notes.read()).toEqual(['Anna is a doctor']);
  });
});
