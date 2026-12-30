'use client';

import { useEffect, useState } from 'react';
import { NOTIFICATION_KINDS, muteNotifications, mutedNotifications, type NotificationKind } from '@/backend/services/notificationService';
import { getUserSettings } from '@/backend/services/userSettingsService';
import { useAuth } from '@/lib/auth/AuthContext';
import { useToast } from '@/lib/toast/ToastContext';
import Toggle from './ui/Toggle';

/** What SUSI tells the person about. A change is saved at once. */
export default function NotificationChoices() {
  const { user } = useAuth();
  const { error } = useToast();
  const owner = user?.id;
  const [muted, setMuted] = useState<NotificationKind[] | null>(null);

  useEffect(() => {
    if (!owner) return;
    let active = true;
    void getUserSettings(owner).catch(() => null).then(() => {
      if (active) setMuted(mutedNotifications(owner));
    });
    return () => { active = false; };
  }, [owner]);

  if (!owner) return <p className="py-3 text-xs text-stone-600">Sign in to choose what SUSI tells you about.</p>;

  const change = async (kind: NotificationKind, on: boolean) => {
    const before = muted ?? [];
    const next = on ? before.filter((item) => item !== kind) : [...before, kind];
    setMuted(next);
    try {
      await muteNotifications(owner, next);
    } catch {
      setMuted(before);
      error('Not saved', 'Your choice could not be saved. Check your internet connection and try again.');
    }
  };

  return (
    <div className="flex flex-col divide-y divide-stone-100 *:grow">
      {(Object.keys(NOTIFICATION_KINDS) as NotificationKind[]).map((kind) => (
        <Toggle
          key={kind}
          checked={!muted?.includes(kind)}
          disabled={!muted}
          onChange={(on) => void change(kind, on)}
          label={NOTIFICATION_KINDS[kind].label}
          description={NOTIFICATION_KINDS[kind].description}
        />
      ))}
    </div>
  );
}
