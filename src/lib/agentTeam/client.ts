'use client';

/**
 * The browser side of the agent team: its commands, and one shared poller for every view that shows
 * team tasks (Code page, task list, Agents page, tester window and Agent Town).
 */
import { useEffect, useSyncExternalStore } from 'react';
import { getStoredTasks, saveStoredTasks } from '@/backend/services/taskService';
import {
  getStoredOllamaModel, getStoredProviderConnections, getStoredSelectedModel, hydrateSecureCredentials, packageActiveProvidersPayload,
} from '@/lib/ai/providerVault';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import type { TaskItem } from '@/types/dashboard';
import {
  isFinished, summarizeRun, taskDescription,
  type BrowserTest, type CrewSize, type ProjectFile, type TeamAgentId, type TeamCheck, type TeamRunSnapshot, type TeamRunSummary, type TestScreen,
} from './types';

export interface TeamState {
  /** Newest first. */
  runs: TeamRunSummary[];
  /** The full state of the tasks that were opened. */
  details: Readonly<Record<string, TeamRunSnapshot>>;
  files: Readonly<Record<string, { version: number; files: ProjectFile[] }>>;
  /** False until the first answer. */
  ready: boolean;
  /** Nobody is signed in, and this is not the desktop app. */
  locked: boolean;
  problem: string | null;
}

export class TeamRequestFailed extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'TeamRequestFailed';
  }
}

const ACTIVE_MS = 2_000;
const QUIET_MS = 20_000;
const RETRY_MS = 10_000;
const START: TeamState = { runs: [], details: {}, files: {}, ready: false, locked: false, problem: null };

let state = START;
/** Whose tasks these are. Undefined until the sign-in state is known, null for a guest. */
let owner: string | null | undefined;
const listeners = new Set<() => void>();
const removed = new Set<string>();
/** The version of each task that the task list already shows. */
const synced = new Map<string, string>();
const loading = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;
let pollId = 0;

function set(patch: Partial<TeamState>): void {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

// ── Requests ───────────────────────────────────────────

async function request<T>(query: string, body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetchWithDesktopAuth(`/api/agents/team${query}`, body ? { method: 'POST', body: JSON.stringify(body) } : { cache: 'no-store' });
  } catch {
    throw new TeamRequestFailed('SUSI could not be reached. Check that it is still running.', 0);
  }
  const data = await response.json().catch(() => null) as (T & { success?: boolean; error?: string }) | null;
  if (!response.ok || !data?.success) throw new TeamRequestFailed(data?.error || `The agent team did not answer (HTTP ${response.status}).`, response.status);
  return data;
}

/** Which AI the team may use. Keys go along with the request and are not stored by the server. */
export async function teamAccess() {
  let mode: string | null = null;
  try {
    mode = localStorage.getItem(`susi-ai-default-mode:${owner ?? 'guest'}`) ?? localStorage.getItem('susi-ai-default-mode');
  } catch { /* Auto is used. */ }
  const local = getStoredOllamaModel();
  if (mode === 'offline') return { localOnly: true, selectedModel: local ? `ollama:${local}` : 'auto' };

  try {
    await hydrateSecureCredentials();
  } catch (error) {
    if (mode === 'online') throw error;
  }
  const providers = packageActiveProvidersPayload(getStoredProviderConnections().filter((connection) => connection.capabilities.code));
  const selected = getStoredSelectedModel();
  const provider = selected.split(':', 1)[0];
  const usable = provider === 'ollama' ? mode !== 'online' : Boolean(providers[provider]?.apiKey);
  return {
    selectedModel: usable ? selected : 'auto',
    userProviders: { ...providers, ...(local && mode !== 'online' ? { ollama: { selectedModel: local } } : {}) },
  };
}

// ── Shared state ───────────────────────────────────────

const newestFirst = (a: TeamRunSummary, b: TeamRunSummary) => b.createdAt.localeCompare(a.createdAt);

/** Shows real progress in the task list. The server has already stored it. */
function syncTasks(runs: TeamRunSummary[]): void {
  const open = new Map(runs.map((run) => [run.taskId, run]));
  let changed = false;
  const tasks = getStoredTasks().map((task) => {
    const run = open.get(task.id);
    open.delete(task.id);
    if (!run || synced.get(run.taskId) === run.updatedAt) return task;
    synced.set(run.taskId, run.updatedAt);
    const done = run.status === 'completed';
    // A task that the user ticked off stays ticked off.
    if (task.completed && !done && isFinished(run.status)) return task;
    if (task.title === run.title && task.progress === run.progress && Boolean(task.completed) === done) return task;
    changed = true;
    // The title of a short request is the request itself. It moves down when SUSI finds a better title.
    const description = task.description || (task.title === run.title ? undefined : task.title);
    return { ...task, title: run.title, description, progress: run.progress, completed: done };
  });
  for (const run of open.values()) {
    synced.set(run.taskId, run.updatedAt);
    tasks.unshift({
      id: run.taskId, title: run.title, assignedAgent: run.assignedAgent, progress: run.progress, priority: 'High',
      category: 'Agent team', completed: run.status === 'completed', userId: owner ?? null,
    });
    changed = true;
  }
  if (changed) saveStoredTasks(tasks);
}

function schedule(ms: number): void {
  clearTimeout(timer);
  timer = listeners.size && owner !== undefined ? setTimeout(() => void poll(), ms) : undefined;
}

async function poll(): Promise<void> {
  const id = ++pollId;
  try {
    const answer = await request<{ account: string | null; runs: TeamRunSummary[] }>('');
    // A command or another account came in between, and has already planned the next request.
    if (id !== pollId) return;
    // The browser and the server do not agree yet about who is signed in.
    if (answer.account !== owner) return schedule(RETRY_MS);
    const runs = answer.runs.filter((run) => !removed.has(run.taskId));
    if (!state.ready || state.problem || state.locked || JSON.stringify(runs) !== JSON.stringify(state.runs)) set({ runs, ready: true, locked: false, problem: null });
    syncTasks(runs);
    schedule(runs.some((run) => !isFinished(run.status)) ? ACTIVE_MS : QUIET_MS);
  } catch (error) {
    if (id !== pollId) return;
    const locked = error instanceof TeamRequestFailed && error.status === 401;
    set({ ready: true, locked, problem: error instanceof Error ? error.message : 'The agent team did not answer.', ...(locked ? { runs: [], details: {}, files: {} } : {}) });
    // Without a sign-in, asking again changes nothing until the window is used again.
    if (!locked) schedule(RETRY_MS);
  }
}

function wake(): void {
  if (state.locked || !state.ready) schedule(0);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    window.addEventListener('focus', wake);
    schedule(0);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    window.removeEventListener('focus', wake);
    schedule(0);
  };
}

/** Called when the sign-in state is known or changes, so that nobody sees the tasks of another account. */
export function setTeamOwner(next: string | null): void {
  if (owner === next) return;
  owner = next;
  pollId++;
  synced.clear();
  removed.clear();
  set(START);
  schedule(0);
}

function putRun(run: TeamRunSnapshot): TeamRunSnapshot {
  // Answers that were asked for before this change are out of date.
  pollId++;
  const summary = summarizeRun(run);
  set({
    ready: true, locked: false, problem: null,
    runs: [summary, ...state.runs.filter((item) => item.taskId !== run.taskId)].sort(newestFirst),
    details: { ...state.details, [run.taskId]: run },
  });
  syncTasks([summary]);
  schedule(ACTIVE_MS / 2);
  return run;
}

async function load(key: string, work: () => Promise<Partial<TeamState>>): Promise<void> {
  if (loading.has(key)) return;
  loading.add(key);
  const account = owner;
  try {
    const patch = await work();
    if (account === owner) set(patch);
  } catch (error) {
    if (account === owner) set({ problem: error instanceof Error ? error.message : 'The task could not be loaded.' });
  } finally {
    loading.delete(key);
  }
}

const loadRun = (taskId: string) => load(`run:${taskId}`, async () => {
  const { run } = await request<{ run: TeamRunSnapshot }>(`?taskId=${encodeURIComponent(taskId)}`);
  return { details: { ...state.details, [taskId]: run } };
});

const loadFiles = (taskId: string) => load(`files:${taskId}`, async () => {
  const { fileVersion, files } = await request<{ fileVersion: number; files: ProjectFile[] }>(`?taskId=${encodeURIComponent(taskId)}&files=1`);
  return { files: { ...state.files, [taskId]: { version: fileVersion, files } } };
});

// ── Outside of React ───────────────────────────────────

/** Tells about every change. The first caller also starts the requests. */
export const followTeam = subscribe;
export const currentTeam = (): TeamState => state;

/** One task with everything about it, loaded anew. */
export async function readTeamRun(taskId: string): Promise<TeamRunSnapshot> {
  await loadRun(taskId);
  const run = state.details[taskId];
  if (!run) throw new TeamRequestFailed('This task could not be loaded.', 0);
  return run;
}

// ── Hooks ──────────────────────────────────────────────

export function useTeam(): TeamState {
  return useSyncExternalStore(subscribe, () => state, () => START);
}

/** One task with everything about it. The files are loaded again whenever they change. */
export function useTeamRun(taskId: string | null): { run: TeamRunSnapshot | null; files: ProjectFile[]; fileVersion: number; problem: string | null } {
  const team = useTeam();
  const run = taskId ? team.details[taskId] ?? null : null;
  const stored = taskId ? team.files[taskId] : undefined;
  const newest = team.runs.find((item) => item.taskId === taskId)?.updatedAt ?? '';
  const known = run?.updatedAt ?? '';
  useEffect(() => {
    if (taskId && (!known || newest > known)) void loadRun(taskId);
  }, [taskId, newest, known]);
  const wanted = run?.fileVersion ?? 0;
  const shown = stored?.version ?? 0;
  useEffect(() => {
    if (taskId && wanted > shown) void loadFiles(taskId);
  }, [taskId, wanted, shown]);
  return { run, files: stored?.files ?? NO_FILES, fileVersion: shown, problem: team.problem };
}

const NO_FILES: ProjectFile[] = [];

// ── Commands ───────────────────────────────────────────

export interface NewTeamTask {
  prompt: string;
  title?: string;
  /** SUSI gives the task to the whole team. The others work alone. */
  agent?: TeamAgentId;
  priority?: TaskItem['priority'];
  category?: string;
  /** Stop after the comparison and let the user pick the design. */
  chooseDesign?: boolean;
  /** How many specialists come. Without it the team decides. */
  crew?: CrewSize;
  /** The specialist who gets the task alone, instead of one of the four agents. */
  specialist?: string;
  /** A task that is already in the list but was not started. */
  taskId?: string;
}

export async function startTeamTask(input: NewTeamTask): Promise<TeamRunSnapshot> {
  const title = input.title?.trim();
  const { run } = await request<{ run: TeamRunSnapshot }>('', {
    action: 'start', ...input, prompt: input.prompt.trim(),
    // A whole request in the title field is no title. The team finds one.
    title: title && title.length <= 110 ? title : undefined,
    access: await teamAccess(),
  });
  const tasks = getStoredTasks();
  if (!tasks.some((task) => task.id === run.taskId)) {
    saveStoredTasks([{
      id: run.taskId, title: run.title, description: taskDescription(run), assignedAgent: run.assignedAgent, progress: run.progress,
      priority: input.priority ?? 'High', category: input.category || 'Agent team', completed: false, userId: owner ?? null,
    }, ...tasks]);
  }
  return putRun(run);
}

async function change(body: object, needsAi = true): Promise<TeamRunSnapshot> {
  const { run } = await request<{ run: TeamRunSnapshot }>('', needsAi ? { ...body, access: await teamAccess() } : body);
  return putRun(run);
}

export const stopTeamTask = (taskId: string) => change({ action: 'cancel', taskId }, false);
export const continueTeamTask = (taskId: string) => change({ action: 'resume', taskId });
export const chooseDesign = (taskId: string, optionId: string) => change({ action: 'choose', taskId, optionId });
/** Builds another of the compared designs as a new task. */
export const buildDesign = (taskId: string, optionId: string) => change({ action: 'build_option', taskId, optionId });
export const changeProject = (taskId: string, wish: string) => change({ action: 'revise', taskId, request: wish });
export const testProjectAgain = (taskId: string) => change({ action: 'retest', taskId });

/** Stops the work and deletes the result. Does nothing for a task the team never worked on. */
export async function removeTeamTask(taskId: string): Promise<void> {
  if (!state.runs.some((run) => run.taskId === taskId)) return;
  await request('', { action: 'remove', taskId });
  removed.add(taskId);
  pollId++;
  const others = <T,>(record: Readonly<Record<string, T>>) => Object.fromEntries(Object.entries(record).filter(([id]) => id !== taskId));
  set({ runs: state.runs.filter((run) => run.taskId !== taskId), details: others(state.details), files: others(state.files) });
  schedule(ACTIVE_MS);
}

// ── Browser test ───────────────────────────────────────

const windowId = `window-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;

export async function claimTest(taskId: string, jobId: string) {
  const { job } = await request<{ job: { files: ProjectFile[]; tests: BrowserTest[]; title: string } | null }>('', { action: 'claim_test', taskId, jobId, windowId });
  return job;
}

/** Hands the test back while this page closes, so that the next one does not have to wait for it. */
export function leaveTest(taskId: string, jobId: string): void {
  void fetchWithDesktopAuth('/api/agents/team', {
    method: 'POST', keepalive: true, body: JSON.stringify({ action: 'leave_test', taskId, jobId, windowId }),
  }).catch(() => { /* The server offers the test again after a while. */ });
}

/** Returns false when the test is no longer wanted. */
export async function reportTesting(taskId: string, jobId: string, share: number, label: string): Promise<boolean> {
  return (await request<{ accepted: boolean }>('', { action: 'testing', taskId, jobId, windowId, share, label: label.slice(0, 300) })).accepted;
}

export async function finishTest(taskId: string, jobId: string, report: { checks: TeamCheck[]; screens: TestScreen[] }): Promise<boolean> {
  return (await request<{ accepted: boolean }>('', { action: 'finish_test', taskId, jobId, windowId, checks: report.checks.slice(0, 80), screens: report.screens.slice(0, 16) })).accepted;
}

// ── Opening a task from anywhere ───────────────────────

const OPEN_EVENT = 'susi-open-team-task';

export function openTeamTask(taskId: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { taskId } }));
}

export function onOpenTeamTask(open: (taskId: string) => void): () => void {
  const receive = (event: Event) => open((event as CustomEvent<{ taskId: string }>).detail.taskId);
  window.addEventListener(OPEN_EVENT, receive);
  return () => window.removeEventListener(OPEN_EVENT, receive);
}
