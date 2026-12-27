/**
 * Keeps team tasks in the existing tables: the state in `agent_runs.plan`, the files in `task_steps`
 * and the progress in `tasks`. Signed-in users write to Supabase, guests to the desktop data folder.
 */
import {
  createAgentRun, getAgentRunsForTask, getRecentAgentRuns, recordAgentMessage, updateAgentRun,
} from '@/backend/services/agentRuntimeService';
import { createTask, createTaskStep, deleteTask, getTasks, getTaskSteps, updateTask, updateTaskStep } from '@/backend/services/taskService';
import type { AgentRun, Json } from '@/backend/types/database';
import type { ApiCallerIdentity } from '@/lib/security/agentApiAuth';
import { taskDescription, type ProjectFile, type TeamHandoff, type TeamRunSnapshot, type TeamRunStatus } from '@/lib/agentTeam/types';
import type { TeamRunNotes } from './runBoard';

export interface StoredRun {
  state: TeamRunSnapshot;
  notes: TeamRunNotes;
  ownerId: string;
  updatedAt: string;
}

/** How the task appears in the task list. */
export interface TaskListing {
  priority?: 'Critical' | 'High' | 'Medium' | 'Low';
  category?: string;
}

export interface TeamStore {
  /** Makes sure the task exists and belongs to the caller. Returns false when it belongs to someone else. */
  claimTask(state: TeamRunSnapshot, caller: ApiCallerIdentity, listing?: TaskListing): Promise<boolean>;
  open(state: TeamRunSnapshot, notes: TeamRunNotes, ownerId: string): Promise<string>;
  save(state: TeamRunSnapshot, notes: TeamRunNotes): Promise<void>;
  saveFiles(taskId: string, files: ProjectFile[]): Promise<void>;
  recordHandoff(state: TeamRunSnapshot, handoff: TeamHandoff): Promise<void>;
  load(taskId: string, caller: ApiCallerIdentity): Promise<(StoredRun & { files: ProjectFile[] }) | null>;
  list(caller: ApiCallerIdentity, limit: number): Promise<StoredRun[]>;
  /** Forgets the result and the files. */
  remove(state: TeamRunSnapshot, caller: ApiCallerIdentity): Promise<void>;
}

const FILES_STEP = 'team_files';
const RUN_STATUS: Record<TeamRunStatus, 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'> = {
  queued: 'queued', running: 'running', needs_choice: 'running', completed: 'completed', failed: 'failed', cancelled: 'cancelled',
};
const TASK_STATUS: Record<TeamRunStatus, string> = {
  queued: 'queued', running: 'in_progress', needs_choice: 'in_progress', completed: 'completed', failed: 'failed', cancelled: 'cancelled',
};

/**
 * Whose team works on a task. Every guest session has already proved that it belongs to this
 * installation, and a page reload starts a new one, so all guests on one computer share a team.
 */
export function officeOf(ownerId: string | null | undefined): string | null {
  if (!ownerId) return null;
  return ownerId.startsWith('desktop:') ? 'desktop' : ownerId;
}

const mayUse = (ownerId: string | null | undefined, caller: ApiCallerIdentity) =>
  officeOf(ownerId) !== null && officeOf(ownerId) === officeOf(caller.id);

/** Team tasks share `agent_runs` with the older pipeline, so each one is marked. */
export function isTeamPlan(plan: unknown): boolean {
  return typeof plan === 'object' && plan !== null && !Array.isArray(plan) && (plan as { kind?: unknown }).kind === 'team-run';
}

function readRun(run: AgentRun): StoredRun | null {
  if (!isTeamPlan(run.plan) || !run.user_id) return null;
  const { notes, ...state } = run.plan as unknown as TeamRunSnapshot & { notes?: TeamRunNotes };
  if (state.version !== 1 || !notes || !Array.isArray(state.phases)) return null;
  // Copies, because the desktop store hands out its own objects.
  return { state: structuredClone({ ...state, runId: run.id }), notes: structuredClone(notes), ownerId: run.user_id, updatedAt: run.updated_at };
}

const planOf = (state: TeamRunSnapshot, notes: TeamRunNotes) => structuredClone({ ...state, notes }) as unknown as Json;

export const teamStore: TeamStore = {
  async claimTask(state, caller, listing) {
    const known = (await getTasks()).find((task) => task.id === state.taskId);
    if (known) return mayUse(known.userId, caller);
    await createTask({
      id: state.taskId,
      title: state.title,
      description: taskDescription(state),
      assignedAgent: state.assignedAgent,
      priority: listing?.priority ?? 'High',
      category: listing?.category?.trim() || 'Agent team',
      userId: caller.id,
    });
    return true;
  },

  async open(state, notes, ownerId) {
    // Files of an earlier attempt at the same task must not be mistaken for this one.
    const old = (await getTaskSteps(state.taskId)).find((step) => step.action_type === FILES_STEP);
    if (old) await updateTaskStep(old.id, { result: { files: [] } });
    return createAgentRun(state.taskId, planOf(state, notes), ownerId);
  },

  async save(state, notes) {
    const finished = ['completed', 'failed', 'cancelled'].includes(state.status);
    if (state.runId) await updateAgentRun(state.runId, { status: RUN_STATUS[state.status], plan: planOf(state, notes), completed: finished });
    await updateTask(state.taskId, {
      title: state.title,
      description: taskDescription(state),
      progress: state.progress,
      status: TASK_STATUS[state.status],
      completed: state.status === 'completed',
    });
  },

  async saveFiles(taskId, files) {
    const existing = (await getTaskSteps(taskId)).find((step) => step.action_type === FILES_STEP);
    const patch = { status: 'completed' as const, result: { files } as unknown as Json, completed_at: new Date().toISOString() };
    if (existing) await updateTaskStep(existing.id, patch);
    else await createTaskStep({ task_id: taskId, step_index: 1, action_type: FILES_STEP, title: 'Project files', ...patch });
  },

  async recordHandoff(state, handoff) {
    if (!state.runId) return;
    await recordAgentMessage({
      runId: state.runId, taskId: state.taskId, fromAgent: handoff.from, toAgent: handoff.to, type: 'handoff', content: handoff.text,
    });
  },

  async load(taskId, caller) {
    const runs = await getAgentRunsForTask(taskId);
    const found = runs.map(readRun).find((run) => run && mayUse(run.ownerId, caller));
    if (!found) return null;
    const step = (await getTaskSteps(taskId)).find((item) => item.action_type === FILES_STEP);
    const files = (step?.result as { files?: ProjectFile[] } | null)?.files;
    return { ...found, files: Array.isArray(files) ? structuredClone(files) : [] };
  },

  async list(caller, limit) {
    const runs = await getRecentAgentRuns({
      userId: caller.id, limit, matchesOwner: (ownerId) => mayUse(ownerId, caller),
    });
    return runs.flatMap((run) => readRun(run) ?? []);
  },

  async remove(state, caller) {
    const step = (await getTaskSteps(state.taskId)).find((item) => item.action_type === FILES_STEP);
    if (step) await updateTaskStep(step.id, { result: { files: [] } });
    // Still marked as a team task, so that the older pipeline keeps ignoring it.
    if (state.runId) await updateAgentRun(state.runId, { status: state.status === 'completed' ? 'completed' : 'cancelled', plan: { kind: 'team-run', removed: true }, completed: true });
    // The task list of a signed-in user is one table. A guest's list is in the browser, with a copy here.
    if (officeOf(caller.id) === 'desktop') await deleteTask(state.taskId);
  },
};
