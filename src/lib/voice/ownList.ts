/** A small list on this PC. Every account has its own, so nobody sees the notes of somebody else. */
import { useSyncExternalStore } from 'react';
import { providerOwner } from '@/lib/ai/providerVault';

const NOTHING: never[] = [];

export interface OwnList<T> {
  read(): T[];
  write(items: T[]): void;
  use(): T[];
}

export function ownList<T>(name: string, isItem: (item: unknown) => item is T): OwnList<T> {
  const changed = `${name}-changed`;
  /** The same text gives the same list, so React does not draw again without a reason. */
  let last: { key: string; saved: string | null; items: T[] } | null = null;

  const read = () => {
    if (typeof localStorage === 'undefined') return NOTHING;
    const key = `${name}:${providerOwner() ?? 'guest'}`;
    const saved = localStorage.getItem(key);
    if (last?.key === key && last.saved === saved) return last.items;
    let items: T[] = [];
    try {
      const found: unknown = JSON.parse(saved ?? '[]');
      if (Array.isArray(found)) items = found.filter(isItem);
    } catch {
      // Somebody else wrote it. An empty list is better than no voice.
    }
    last = { key, saved, items };
    return items;
  };

  const follow = (listener: () => void) => {
    const events = [changed, 'storage', 'susi-providers-updated'];
    for (const event of events) window.addEventListener(event, listener);
    return () => { for (const event of events) window.removeEventListener(event, listener); };
  };

  return {
    read,
    write(items) {
      localStorage.setItem(`${name}:${providerOwner() ?? 'guest'}`, JSON.stringify(items));
      window.dispatchEvent(new CustomEvent(changed));
    },
    use: () => useSyncExternalStore(follow, read, () => NOTHING),
  };
}
