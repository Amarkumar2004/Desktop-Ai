import type { NotificationItem } from '@/types/dashboard';
import { getStoredUserSettings, getUserSettings, updateUserSettings } from './userSettingsService';

/** The bell. Every account has its own list in this browser, the newest first. */
const LIST = 'susi_ai_notifications_v4:';
const CHANGED = 'susi-notifications-changed';
const KEEP = 50;
const NONE: NotificationItem[] = [];

export const NOTIFICATION_KINDS = {
  finished: { label: 'A task is finished', description: 'With the result of the tests, or a note that some of them still fail.' },
  decision: { label: 'The team needs you', description: 'For example to pick one of the three designs.' },
  interrupted: { label: 'A task was interrupted', description: 'For example because the limit of your AI key is used up.' },
} as const;
export type NotificationKind = keyof typeof NOTIFICATION_KINDS;

const known = new Map<string, { raw: string | null; items: NotificationItem[] }>();

/** The same array until something changes, as React wants it. */
export function getNotifications(owner: string): NotificationItem[] {
  if (typeof window === 'undefined') return NONE;
  const raw = localStorage.getItem(LIST + owner);
  const before = known.get(owner);
  if (before && before.raw === raw) return before.items;
  let items = NONE;
  try {
    const saved: unknown = JSON.parse(raw ?? '[]');
    if (Array.isArray(saved)) items = saved;
  } catch { /* A damaged list starts anew. */ }
  known.set(owner, { raw, items });
  return items;
}

function save(owner: string, items: NotificationItem[]): void {
  try {
    localStorage.setItem(LIST + owner, JSON.stringify(items.slice(0, KEEP)));
  } catch (error) {
    console.error('Failed to save notifications', error);
  }
  window.dispatchEvent(new Event(CHANGED));
}

export function followNotifications(listener: () => void): () => void {
  window.addEventListener(CHANGED, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(CHANGED, listener);
    window.removeEventListener('storage', listener);
  };
}

export function addNotification(owner: string, item: Pick<NotificationItem, 'title' | 'message' | 'type' | 'taskId'>): void {
  const added = { ...item, id: crypto.randomUUID(), time: new Date().toISOString(), unread: true };
  save(owner, [added, ...getNotifications(owner)]);
}

export function markAllAsRead(owner: string): void {
  save(owner, getNotifications(owner).map((item) => ({ ...item, unread: false })));
}

export function clearNotifications(owner: string): void {
  save(owner, []);
}

/** What the person does not want to be told. It is saved with their account. */
export function mutedNotifications(owner: string): NotificationKind[] {
  const settings = getStoredUserSettings();
  const { preferences } = settings;
  if (settings.user_id !== owner || !preferences || typeof preferences !== 'object' || Array.isArray(preferences)) return [];
  const muted = preferences.mutedNotifications;
  return Array.isArray(muted) ? muted.filter((kind): kind is NotificationKind => typeof kind === 'string' && Object.hasOwn(NOTIFICATION_KINDS, kind)) : [];
}

export async function muteNotifications(owner: string, muted: NotificationKind[]): Promise<void> {
  const stored = getStoredUserSettings();
  const { preferences } = stored.user_id === owner ? stored : await getUserSettings(owner);
  const others = preferences && typeof preferences === 'object' && !Array.isArray(preferences) ? preferences : {};
  await updateUserSettings(owner, { preferences: { ...others, mutedNotifications: muted } });
}
