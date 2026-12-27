import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskItem } from '@/types/dashboard';
import * as context from '@/backend/supabase/requestContext';
import { createTask, getStoredTasks, getTasks, saveStoredTasks, setBrowserTaskOwner } from '../taskService';

const userA = '379c60d2-4b15-49f8-b85c-1a5eaef62d07';
const userB = '379c60d2-4b15-49f8-b85c-1a5eaef62d08';

describe('guest task isolation', () => {
  const input = { title: 'Test task', assignedAgent: 'SUSI', priority: 'Medium', category: 'Operations' } as const;

  beforeEach(() => {
    const values = new Map<string, string>();
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });
    setBrowserTaskOwner(null);
  });

  afterEach(() => {
    setBrowserTaskOwner(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps guest tasks local and excludes caches of signed-in accounts', async () => {
    vi.spyOn(context, 'getSignedInSupabaseContext').mockResolvedValue(null);
    const guest = await createTask(input);
    const aTask: TaskItem = { ...guest, id: 'account-a', userId: userA };
    const bTask: TaskItem = { ...guest, id: 'account-b', userId: userB };
    saveStoredTasks([aTask], userA);
    saveStoredTasks([bTask], userB);

    expect(await getTasks()).toEqual([guest]);
    setBrowserTaskOwner(userA);
    expect(getStoredTasks()).toEqual([aTask]);
    setBrowserTaskOwner(userB);
    expect(getStoredTasks()).toEqual([bTask]);
    setBrowserTaskOwner(null);
    expect(getStoredTasks()).toEqual([guest]);
  });

  it('preserves the desktop task store when refreshing one account from the server', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'susi-test-task-cache-'));
    vi.stubGlobal('window', undefined);
    vi.stubEnv('SUSI_DESKTOP_DATA_DIR', directory);
    try {
      const guest: TaskItem = { ...input, progress: 0, id: 'desktop-task', userId: 'desktop:owner' };
      const remote: TaskItem = { ...input, progress: 0, id: 'remote-task', userId: userA };
      saveStoredTasks([guest]);
      saveStoredTasks([remote], userA);
      expect(getStoredTasks()).toEqual([guest, remote]);
      saveStoredTasks([], userA);
      expect(getStoredTasks()).toEqual([guest]);
      saveStoredTasks([]);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
      vi.unstubAllEnvs();
      vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    }
  });

  it('assigns new cloud tasks to the signed-in account when the caller omits an owner', async () => {
    const insert = vi.fn().mockReturnValue({ select: () => ({ single: async () => ({ error: null }) }) });
    const supabase = { from: vi.fn().mockReturnValue({ insert }) } as unknown as context.ResolvedSupabaseContext['supabase'];
    vi.spyOn(context, 'getSignedInSupabaseContext').mockResolvedValue({ supabase, userId: userA });
    setBrowserTaskOwner(userA);

    const task = await createTask(input);
    expect(task.userId).toBe(userA);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ user_id: userA }));
  });
});
