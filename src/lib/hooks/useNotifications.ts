import { useSyncExternalStore } from 'react';
import { followNotifications, getNotifications } from '@/backend/services/notificationService';
import { useAuth } from '@/lib/auth/AuthContext';
import type { NotificationItem } from '@/types/dashboard';

const NONE: NotificationItem[] = [];

/** The bell of whoever is signed in. */
export function useNotifications(): { owner: string; items: NotificationItem[]; unread: number } {
  const owner = useAuth().user?.id ?? 'guest';
  const items = useSyncExternalStore(followNotifications, () => getNotifications(owner), () => NONE);
  return { owner, items, unread: items.filter((item) => item.unread).length };
}
