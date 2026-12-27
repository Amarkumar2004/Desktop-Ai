import type { TaskItem } from '@/types/dashboard';
import type { Task, TaskStep, Json } from '@/backend/types/database';
import { getSignedInSupabaseContext } from '@/backend/supabase/requestContext';

const STORAGE_KEY_TASKS = 'susi_ai_tasks_v3';

const DEFAULT_TASKS: TaskItem[] = [];

let memoryTasks: TaskItem[] | null = null;
let browserTaskOwner: string | null = null;

export function setBrowserTaskOwner(owner: string | null): void {
  if (typeof window === 'undefined' || browserTaskOwner === owner) return;
  browserTaskOwner = owner;
  memoryTaskSteps.clear();
  window.dispatchEvent(new CustomEvent('susi-tasks-updated', { detail: { tasks: getStoredTasks() } }));
}
/** The account this browser's task list belongs to, or null for a guest. */
export function getBrowserTaskOwner(): string | null {
  return browserTaskOwner;
}
const memoryTaskSteps = new Map<string, TaskStep[]>();

function readTaskCache(): TaskItem[] {
  if (typeof window === 'undefined') {
    return memoryTasks || [...DEFAULT_TASKS];
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY_TASKS);
    if (!raw) {
      localStorage.setItem(STORAGE_KEY_TASKS, JSON.stringify(DEFAULT_TASKS));
      return [...DEFAULT_TASKS];
    }
    const data: unknown = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch {
    return memoryTasks || [...DEFAULT_TASKS];
  }
}

export function getStoredTasks(): TaskItem[] {
  const tasks = readTaskCache();
  if (typeof window === 'undefined') return tasks;
  return tasks.filter((task) => (task.userId ?? null) === browserTaskOwner);
}

export function saveStoredTasks(tasks: TaskItem[], owner?: string | null): void {
  const server = typeof window === 'undefined';
  const scope = owner === undefined ? browserTaskOwner : owner;
  const scoped = server && owner === undefined ? tasks : [
    ...readTaskCache().filter((task) => (task.userId ?? null) !== scope),
    ...tasks.filter((task) => (task.userId ?? null) === scope),
  ];
  if (server) {
    memoryTasks = scoped;
    persistTasksDiskStore();
    return;
  }
  try {
    localStorage.setItem(STORAGE_KEY_TASKS, JSON.stringify(scoped));
    window.dispatchEvent(new CustomEvent('susi-tasks-updated', { detail: { tasks: getStoredTasks() } }));
  } catch (err) {
    console.error('[taskService] Failed to cache tasks locally:', err);
  }
}

function getSusiDir(): string {
  if (typeof window !== 'undefined') return '';
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const os = require('os');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('path');
    return process.env.SUSI_DESKTOP_DATA_DIR || path.join(process.env.LOCALAPPDATA || os.homedir(), '.susi');
  } catch {
    return '';
  }
}

function loadTasksDiskStore(): void {
  if (typeof window !== 'undefined') return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('fs');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('path');
    const dir = getSusiDir();
    if (!dir) return;
    const storePath = path.join(dir, 'tasks_store.json');
    if (!fs.existsSync(storePath)) return;
    const raw = fs.readFileSync(storePath, 'utf8');
    if (!raw.trim()) return;
    const data = JSON.parse(raw);
    if (Array.isArray(data.tasks)) {
      memoryTasks = data.tasks;
    }
    if (data.taskSteps && typeof data.taskSteps === 'object') {
      Object.entries(data.taskSteps).forEach(([taskId, steps]) => {
        memoryTaskSteps.set(taskId, steps as TaskStep[]);
      });
    }
  } catch (err) {
    console.warn('[taskService] Could not load disk store:', err);
  }
}

function persistTasksDiskStore(): void {
  if (typeof window !== 'undefined') return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('fs');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('path');
    const dir = getSusiDir();
    if (!dir) return;
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    const storePath = path.join(dir, 'tasks_store.json');
    const taskStepsObj: Record<string, TaskStep[]> = {};
    memoryTaskSteps.forEach((steps, taskId) => {
      taskStepsObj[taskId] = steps;
    });
    const payload = JSON.stringify({
      tasks: memoryTasks || [],
      taskSteps: taskStepsObj,
    }, null, 2);
    try {
      const tempPath = `${storePath}.tmp.${Date.now()}`;
      fs.writeFileSync(tempPath, payload, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tempPath, storePath);
    } catch {
      fs.writeFileSync(storePath, payload, { encoding: 'utf8', mode: 0o600 });
    }
  } catch (err) {
    console.warn('[taskService] Failed to persist disk store:', err);
  }
}

loadTasksDiskStore();

export interface TaskFilterOptions {
  userId?: string;
  workspaceId?: string;
}

/**
 * Retrieves tasks with real Supabase persistence when configured, falling back to local cache when offline.
 */
export async function getTasks(filter?: TaskFilterOptions): Promise<TaskItem[]> {
  const context = await getSignedInSupabaseContext();
  if (context && (!filter?.userId || isValidUuid(filter.userId))) {
    const { supabase } = context;
    let query = supabase.from('tasks').select('*').order('created_at', { ascending: false });

    if (filter?.userId) {
      query = query.eq('user_id', filter.userId);
    }
    if (filter?.workspaceId) {
      query = query.eq('workspace_id', filter.workspaceId);
    }

    const { data, error } = await query;

    if (error) {
      console.error('[taskService] Supabase fetch error:', error.message);
      throw new Error(`Failed to fetch tasks from database: ${error.message} (${error.code})`);
    }

    if (data) {
      const previousLocal = getStoredTasks();

      const mapped: TaskItem[] = data.map((t: Record<string, unknown>) => {
        const id = String(t.id);
        const prog = typeof t.progress === 'number' ? t.progress : 0;
        return {
          id,
          title: String(t.title || ''),
          description: typeof t.description === 'string' ? t.description : undefined,
          assignedAgent: (t.assigned_agent as TaskItem['assignedAgent']) || 'SUSI',
          progress: prog,
          priority:
            t.priority === 'urgent' || t.priority === 'Critical' || t.priority === 'critical'
              ? 'Critical'
              : t.priority === 'high' || t.priority === 'High'
              ? 'High'
              : t.priority === 'low' || t.priority === 'Low'
              ? 'Low'
              : 'Medium',
          category: typeof t.category === 'string' ? t.category : 'Operations',
          completed: Boolean(t.completed) || prog >= 100 || t.status === 'completed',
          userId: typeof t.user_id === 'string' ? t.user_id : null,
        };
      });

      // Preserve any local tasks belonging to other sessions/callers when filtered
      if (filter?.userId || filter?.workspaceId) {
        const mappedById = new Map(mapped.map((m) => [m.id, m]));
        const merged = [
          ...mapped,
          ...previousLocal.filter((localItem) => !mappedById.has(localItem.id)),
        ];
        saveStoredTasks(merged, context.userId);
        return filter?.userId
          ? mapped.filter((t) => t.userId === filter.userId)
          : mapped;
      }

      saveStoredTasks(mapped, context.userId);
      return mapped;
    }
  }

  const stored = getStoredTasks();
  if (filter?.userId) {
    return stored.filter((t) => t.userId === filter.userId);
  }
  return stored;
}

/**
 * Creates a task, persisting to Supabase when configured and updating local cache.
 */
export async function createTask(
  data: Omit<TaskItem, 'id' | 'progress'> & {
    id?: string;
    progress?: number;
    userId?: string | null;
    workspaceId?: string;
    description?: string;
  }
): Promise<TaskItem> {
  const context = await getSignedInSupabaseContext();
  if (typeof window !== 'undefined' && !context && (browserTaskOwner || data.userId)) {
    throw new Error('The signed-in session could not be verified. Retry before saving the task.');
  }
  if (context && data.userId && data.userId !== context.userId) {
    throw new Error('Cannot create a task for another account.');
  }
  const taskId = data.id || `task-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const progress = data.progress ?? 0;
  const isCompleted = progress >= 100;

  const newTask: TaskItem = {
    id: taskId,
    title: data.title,
    description: data.description,
    assignedAgent: data.assignedAgent || 'SUSI',
    priority: data.priority || 'Medium',
    category: data.category || 'Operations',
    progress,
    completed: isCompleted,
    userId: context?.userId || data.userId || null,
  };

  // Real Supabase persistence
  if (context) {
    const supabase = context.supabase;
    const { error } = await supabase
      .from('tasks')
      .insert({
        id: newTask.id,
        user_id: context.userId,
        workspace_id: data.workspaceId || null,
        title: newTask.title,
        description: data.description || null,
        assigned_agent: newTask.assignedAgent,
        priority: newTask.priority,
        status: isCompleted ? 'completed' : progress > 0 ? 'in_progress' : 'queued',
        category: newTask.category,
        progress: newTask.progress,
        completed: isCompleted,
      })
      .select()
      .single();

    if (error) {
      console.error('[taskService] Failed to persist new task to Supabase:', error.message);
      throw new Error(`Failed to persist task to database: ${error.message} (${error.code})`);
    }
  }

  const owner = newTask.userId ?? null;
  const tasks = typeof window === 'undefined' ? getStoredTasks()
    : readTaskCache().filter((task) => (task.userId ?? null) === owner);
  const updated = [newTask, ...tasks.filter((t) => t.id !== newTask.id)];
  saveStoredTasks(updated, owner);

  return newTask;
}

/**
 * Updates a task in Supabase and syncs to local cache.
 */
export async function updateTask(
  taskId: string,
  patch: Partial<TaskItem> & { status?: string; description?: string }
): Promise<TaskItem | null> {
  const tasks = getStoredTasks();
  const existing = tasks.find((t) => t.id === taskId);

  const updatedTask: TaskItem = existing
    ? {
        ...existing,
        ...patch,
        completed:
          patch.completed !== undefined
            ? patch.completed
            : patch.progress !== undefined
            ? patch.progress >= 100
            : existing.completed,
      }
    : {
        id: taskId,
        title: patch.title || 'Updated Task',
        assignedAgent: patch.assignedAgent || 'SUSI',
        priority: patch.priority || 'Medium',
        category: patch.category || 'Operations',
        progress: patch.progress ?? 0,
        completed: (patch.progress ?? 0) >= 100,
      };

  const context = await getSignedInSupabaseContext();
  if (typeof window !== 'undefined' && browserTaskOwner && !context) throw new Error('Sign in again before updating this task.');
  if (context) {
    const { supabase } = context;
    const dbPatch: Partial<Task> = {};
    if (patch.title !== undefined) dbPatch.title = patch.title;
    if (patch.assignedAgent !== undefined) dbPatch.assigned_agent = patch.assignedAgent;
    if (patch.priority !== undefined) dbPatch.priority = patch.priority;
    if (patch.category !== undefined) dbPatch.category = patch.category;
    if (patch.description !== undefined) dbPatch.description = patch.description;
    if (patch.progress !== undefined) {
      dbPatch.progress = patch.progress;
      if (patch.completed === undefined) {
        dbPatch.completed = patch.progress >= 100;
      }
    }
    if (patch.completed !== undefined) {
      dbPatch.completed = patch.completed;
    }
    if (patch.status !== undefined) {
      dbPatch.status = patch.status as Task['status'];
    } else if (patch.completed === true || (patch.progress !== undefined && patch.progress >= 100)) {
      dbPatch.status = 'completed';
      dbPatch.completed_at = new Date().toISOString();
    } else if (patch.completed === false) {
      dbPatch.status = 'in_progress';
    }

    const { data, error } = await supabase.from('tasks').update(dbPatch)
      .eq('id', taskId).eq('user_id', context.userId).select('id').maybeSingle();

    if (error) {
      console.error('[taskService] Failed to update task in Supabase:', error.message);
      throw new Error(`Failed to update task in database: ${error.message} (${error.code})`);
    }
    if (!data) return null;
    updatedTask.userId = context.userId;
  }

  const updatedList = tasks.map((t) => (t.id === taskId ? updatedTask : t));
  if (!tasks.some((t) => t.id === taskId)) {
    updatedList.unshift(updatedTask);
  }
  saveStoredTasks(updatedList, context?.userId);

  return updatedTask;
}

/**
 * Toggles a task between completed (100%) and active.
 */
export async function toggleTaskCompleted(taskId: string): Promise<TaskItem | null> {
  const tasks = getStoredTasks();
  const current = tasks.find((t) => t.id === taskId);
  if (!current) return null;

  const isNowCompleted = !(current.completed || current.progress >= 100);
  return updateTask(taskId, {
    completed: isNowCompleted,
    progress: isNowCompleted ? 100 : Math.min(current.progress, 90),
  });
}

/**
 * Deletes a task from Supabase and removes it from local cache.
 */
export async function deleteTask(taskId: string): Promise<boolean> {
  const context = await getSignedInSupabaseContext();
  if (typeof window !== 'undefined' && browserTaskOwner && !context) throw new Error('Sign in again before removing this task.');
  if (context) {
    const { supabase } = context;
    const { data, error } = await supabase.from('tasks').delete()
      .eq('id', taskId).eq('user_id', context.userId).select('id').maybeSingle();
    if (error) {
      console.error('[taskService] Failed to delete task in Supabase:', error.message);
      throw new Error(`Failed to delete task from database: ${error.message} (${error.code})`);
    }
    if (!data) return false;
  }

  const tasks = context ? readTaskCache().filter((task) => task.userId === context.userId) : getStoredTasks();
  const filtered = tasks.filter((t) => t.id !== taskId);
  const existed = filtered.length !== tasks.length;
  if (existed) {
    saveStoredTasks(filtered, context?.userId);
  }
  return Boolean(context) || existed;
}

// ------------------------------------------------------------------------------
// Task Steps (Subtask / Multi-Agent Step Tracking)
// ------------------------------------------------------------------------------

export async function getTaskSteps(taskId: string): Promise<TaskStep[]> {
  const context = await getSignedInSupabaseContext();
  if (context) {
    const { supabase } = context;
    try {
      const { data, error } = await supabase
        .from('task_steps')
        .select('*')
        .eq('task_id', taskId)
        .order('step_index', { ascending: true });
      if (error) throw new Error(`Failed to fetch task steps: ${error.message} (${error.code})`);
      if (data) {
        memoryTaskSteps.set(taskId, data);
        return data;
      }
    } catch (error) {
      console.error('[taskService] Task-step retrieval failed:', error);
      throw error;
    }
  }
  return memoryTaskSteps.get(taskId) || [];
}

export interface CreateTaskStepInput {
  id?: string;
  task_id: string;
  step_index: number;
  action_type: string;
  title?: string | null;
  payload?: Json;
  status?: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  result?: Json | null;
  error?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
}

function isValidUuid(id?: string | null): boolean {
  if (!id) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export async function createTaskStep(
  data: CreateTaskStepInput
): Promise<TaskStep> {
  const stepId = data.id || generateUuid();
  const newStep: TaskStep = {
    id: stepId,
    task_id: data.task_id,
    step_index: data.step_index,
    action_type: data.action_type,
    title: data.title ?? null,
    payload: data.payload ?? {},
    status: data.status || 'pending',
    result: data.result ?? null,
    error: data.error ?? null,
    started_at: data.started_at ?? null,
    completed_at: data.completed_at ?? null,
  };

  const context = await getSignedInSupabaseContext();
  if (context) {
    const { supabase } = context;
    const { error } = await supabase.from('task_steps').insert(newStep);
    if (error) {
      throw new Error(`Failed to persist task step: ${error.message} (${error.code})`);
    }
  }

  const existing = memoryTaskSteps.get(data.task_id) || [];
  existing.push(newStep);
  memoryTaskSteps.set(data.task_id, existing);
  persistTasksDiskStore();

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('susi-task-step-updated', { detail: { step: newStep } }));
  }

  return newStep;
}

export async function updateTaskStep(
  stepId: string,
  patch: Partial<TaskStep>
): Promise<TaskStep | null> {
  let foundStep: TaskStep | null = null;

  for (const [, steps] of memoryTaskSteps.entries()) {
    const idx = steps.findIndex((s) => s.id === stepId);
    if (idx !== -1) {
      steps[idx] = { ...steps[idx], ...patch };
      foundStep = steps[idx];
      break;
    }
  }

  const context = await getSignedInSupabaseContext();
  if (context) {
    const { supabase } = context;
    const { data, error } = await supabase
      .from('task_steps')
      .update(patch)
      .eq('id', stepId)
      .select()
      .single();
    if (error) {
      throw new Error(`Failed to update task step: ${error.message} (${error.code})`);
    }
    if (data) foundStep = data;
  }

  if (foundStep && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('susi-task-step-updated', { detail: { step: foundStep } }));
  }

  persistTasksDiskStore();
  return foundStep;
}
