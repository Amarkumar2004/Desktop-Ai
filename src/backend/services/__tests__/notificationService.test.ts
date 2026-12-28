import { beforeEach, describe, expect, it, vi } from 'vitest';

const saved = new Map<string, string>();
vi.stubGlobal('window', new EventTarget());
vi.stubGlobal('localStorage', {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => { saved.set(key, value); },
});
const query = vi.hoisted(() => ({ row: null as Record<string, unknown> | null, upserts: [] as Record<string, unknown>[] }));
vi.mock('@/backend/supabase/client', () => ({
  isSupabaseConfigured: () => true,
  createClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: query.row, error: null }) }) }),
      upsert: (row: Record<string, unknown>) => {
        query.upserts.push(row);
        return { select: () => ({ single: async () => ({ data: { ...row, updated_at: '' }, error: null }) }) };
      },
    }),
  }),
}));

const { addNotification, clearNotifications, followNotifications, getNotifications, markAllAsRead, muteNotifications, mutedNotifications } =
  await import('../notificationService');

const news = (title: string) => ({ title, message: 'Budget tracker', type: 'task' as const, taskId: 't1' });

describe('the bell', () => {
  beforeEach(() => {
    saved.clear();
    query.row = null;
    query.upserts = [];
  });

  it('keeps a list per account, the newest first, and tells who listens', () => {
    const heard = vi.fn();
    const stop = followNotifications(heard);
    addNotification('a', news('Finished'));
    addNotification('a', news('Pick a design'));
    stop();
    addNotification('b', news('Other account'));
    expect(getNotifications('a').map((item) => item.title)).toEqual(['Pick a design', 'Finished']);
    expect(getNotifications('a').every((item) => item.unread && item.taskId === 't1')).toBe(true);
    expect(getNotifications('b')).toHaveLength(1);
    expect(heard).toHaveBeenCalledTimes(2);
    expect(getNotifications('a')).toBe(getNotifications('a'));
  });

  it('marks as read, clears, keeps 50 and survives a damaged list', () => {
    for (let i = 0; i < 55; i++) addNotification('a', news(`News ${i}`));
    expect(getNotifications('a')).toHaveLength(50);
    markAllAsRead('a');
    expect(getNotifications('a').some((item) => item.unread)).toBe(false);
    clearNotifications('a');
    expect(getNotifications('a')).toEqual([]);
    saved.set('susi_ai_notifications_v4:a', '{broken');
    expect(getNotifications('a')).toEqual([]);
  });

  it('saves what somebody does not want to hear with the account, not with the browser', async () => {
    query.row = { user_id: 'a', theme: 'light', preferences: { other: 1 } };
    await muteNotifications('a', ['finished']);
    expect(query.upserts[0]).toMatchObject({ user_id: 'a', theme: 'light', preferences: { other: 1, mutedNotifications: ['finished'] } });
    expect(mutedNotifications('a')).toEqual(['finished']);
    expect(mutedNotifications('b')).toEqual([]);

    // Account b signs in on the same computer: nothing of account a may move over.
    query.row = { user_id: 'b', theme: 'system', preferences: {} };
    await muteNotifications('b', ['decision']);
    expect(query.upserts[1]).toMatchObject({ user_id: 'b', theme: 'system' });
    expect(query.upserts[1].preferences).toEqual({ mutedNotifications: ['decision'] });
  });
});
