'use client';

import React from 'react';
import { Bell, CheckCheck, Trash2 } from 'lucide-react';
import { formatTimeAgo } from '@/lib/countryDetection';
import type { NotificationItem } from '@/types/dashboard';
import WindowFrame from './WindowFrame';

interface NotificationsModalProps {
  isOpen: boolean;
  items: NotificationItem[];
  onClose: () => void;
  onReadAll: () => void;
  onClear: () => void;
  onOpenTask: (taskId: string) => void;
}

/** What the team told the user: finished tasks, questions and interruptions. */
export default function NotificationsModal({ isOpen, items, onClose, onReadAll, onClear, onOpenTask }: NotificationsModalProps) {
  if (!isOpen) return null;
  const unread = items.filter((item) => item.unread).length;
  return (
    <WindowFrame
      icon={Bell}
      title="Notifications"
      text={unread ? `${unread} unread` : 'Finished tasks, and when the team needs you'}
      onClose={onClose}
      footer={items.length > 0 && (
        <>
          <button type="button" onClick={onReadAll} disabled={!unread} className="btn btn-ghost"><CheckCheck className="h-4 w-4" aria-hidden /> Mark all as read</button>
          <button type="button" onClick={onClear} className="btn btn-ghost ml-auto"><Trash2 className="h-4 w-4" aria-hidden /> Clear the list</button>
        </>
      )}
    >
      {items.length ? (
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.id} className={`rounded-xl border p-3 text-xs ${item.unread ? 'border-amber-200 bg-amber-50/70' : 'border-stone-200 bg-white'}`}>
              <p className="flex items-baseline gap-2">
                {item.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-label="Unread" />}
                <span className="font-semibold text-stone-900">{item.title}</span>
                <span className="ml-auto shrink-0 text-2xs text-stone-600">{formatTimeAgo(item.time)}</span>
              </p>
              <p className="mt-1 text-stone-700 [overflow-wrap:anywhere]">{item.message}</p>
              {item.taskId && <button type="button" onClick={() => onOpenTask(item.taskId!)} className="btn btn-plain btn-small mt-2">Open the task</button>}
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-col items-center gap-2 py-10 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-amber-100 text-amber-600"><Bell className="h-6 w-6" aria-hidden /></span>
          <p className="text-sm font-semibold text-stone-900">Nothing new</p>
          <p className="max-w-xs text-pretty text-xs text-stone-600">SUSI tells you here when a task has ended or the team needs you.</p>
        </div>
      )}
    </WindowFrame>
  );
}
