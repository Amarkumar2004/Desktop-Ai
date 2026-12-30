import { describe, expect, it } from 'vitest';
import { PAGES, pageAddress, pageOf, type PageId } from '../pages';

describe('the pages of the app', () => {
  it('finds every page by its own address', () => {
    for (const page of Object.keys(PAGES) as PageId[]) {
      expect(pageOf(new URL(pageAddress(page), 'http://localhost').searchParams.get('tab')) ?? 'dashboard').toBe(page);
    }
  });

  it('knows the older names, in any case', () => {
    expect(pageOf('code-assistant')).toBe('code');
    expect(pageOf('Telemetry')).toBe('analysis');
    expect(pageOf('TASKS')).toBe('tasks');
  });

  it('knows no page for anything else', () => {
    for (const name of ['', 'nothing', 'constructor', 'toString', null, undefined]) expect(pageOf(name)).toBeNull();
  });
});
