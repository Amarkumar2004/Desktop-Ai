/**
 * Runs team tasks in the background and owns their live state.
 *
 * One agent works on one task at a time, like a person at a desk. Tasks keep going when the page is
 * closed, and a task that was interrupted continues from its last finished phase.
 */
import { randomUUID } from 'node:crypto';
import type { ApiCallerIdentity } from '@/lib/security/agentApiAuth';
import { specialist } from '@/data/specialists';
import {
  TEAM_AGENT_IDS, TEAM_PHASES, isFinished, summarizeRun,
  type BrowserTest, type CrewSize, type ProjectFile, type TeamAgentId, type TeamHelper, type TeamPhaseId,
  type TeamPlace, type TeamRunSnapshot, type TeamRunSummary,
} from '@/lib/agentTeam/types';
import type { AiAccess } from '@/backend/services/providerCredentials';
import { scrubSensitiveString } from '@/backend/services/credentialScrubber';
import { runsInBrowser } from './projectFiles';
import { RunBoard, newRun, type TeamRunNotes } from './runBoard';
import { createTeamAi, type TeamAi } from './teamAi';
import { analyse, build, fix, makePlan, research, test, testProgress, writeAnswer, type BrowserReport, type PhaseContext } from './teamPhases';
import { liveResearchTools, type ResearchTools } from './teamResearch';
import { officeOf, teamStore, type StoredRun, type TaskListing, type TeamStore } from './teamStore';

export interface TeamEngineDeps {
  createAi(access: AiAccess, onCall: () => void): TeamAi;
  tools: ResearchTools;
  store: TeamStore;
  /** How long to wait for a SUSI window to start the browser test. */
  claimMs: number;
  /** How long a window may stay silent during the test. */
  leaseMs: number;
  saveMs: number;
}

/** A problem the user can do something about. The API answers with this status. */
export class TeamRequestError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 | 429 = 400) {
    super(message);
    this.name = 'TeamRequestError';
  }
}

interface OpenJob {
  id: string;
  round: number;
  tests: BrowserTest[];
  windowId: string | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  finish: (report: BrowserReport | null) => void;
}

interface LiveRun {
  board: RunBoard;
  ownerId: string;
  /** The people who share this team, see officeOf. */
  office: string;
  files: Map<string, string>;
  studied: string[];
  access: AiAccess;
  controller: AbortController | null;
  job: OpenJob | null;
  choose: ((optionId: string) => void) | null;
  saving: Promise<void>;
  saveTimer: ReturnType<typeof setTimeout> | undefined;
  unsaved: boolean;
  removed: boolean;
}

interface DeskTicket { run: LiveRun; ready: () => void }

/** What Agent Town shows for one agent. */
export interface TeamAgentWork {
  taskId: string;
  runId: string | null;
  title: string;
  status: 'working' | 'waiting' | 'done' | 'failed';
  activity: string;
  progress: number;
  place: TeamPlace;
  helpers: TeamHelper[];
  updatedAt: string;
}

const MAX_ACTIVE_TASKS = 5;
const MAX_PROMPT = 24_000;
const HEARTBEAT_MS = 25_000;
const STALE_MS = 120_000;
const KEEP_FINISHED = 25;
/** How long a character keeps showing the result before it goes back to idle. */
const SHOW_RESULT_MS = 20_000;
const LIST_CACHE_MS = 20_000;
const INTERRUPTED = 'This was interrupted, because SUSI was closed or restarted. Press Continue to go on from the last finished step.';

const count = (amount: number, one: string) => `${amount} ${one}${amount === 1 ? '' : 's'}`;

export class TeamEngine {
  private readonly runs = new Map<string, LiveRun>();
  private readonly desks = new Map<string, DeskTicket[]>();
  private readonly lists = new Map<string, { until: number; runs: Promise<StoredRun[]> }>();
  private readonly deps: TeamEngineDeps;

  constructor(deps: Partial<TeamEngineDeps> = {}) {
    this.deps = {
      createAi: createTeamAi, tools: liveResearchTools, store: teamStore, claimMs: 150_000, leaseMs: 40_000, saveMs: 3_000, ...deps,
    };
  }

  // ── Commands ─────────────────────────────────────────

  async start(input: {
    taskId?: string; title?: string; prompt: string; agent: TeamAgentId; chooseDesign?: boolean;
    /** Without a choice the connected keys decide. */
    crew?: CrewSize;
    /** The specialist who is asked directly, instead of one of the four agents. */
    specialist?: string;
    access: AiAccess; caller: ApiCallerIdentity;
  } & TaskListing): Promise<TeamRunSnapshot> {
    const prompt = input.prompt.trim();
    if (prompt.length < 3) throw new TeamRequestError('Write what should be made first.');
    if (prompt.length > MAX_PROMPT) throw new TeamRequestError(`The request is too long. Use at most ${MAX_PROMPT.toLocaleString('en')} characters.`);
    if (input.specialist && !specialist(input.specialist)) throw new TeamRequestError('This specialist does not exist.');
    const taskId = input.taskId?.trim() || `task-${Date.now()}-${randomUUID().slice(0, 8)}`;
    if (!/^[\w-]{3,80}$/.test(taskId)) throw new TeamRequestError('This task has an invalid id.');
    const active = this.runs.get(taskId);
    if (active?.controller) {
      this.requireOwner(active, input.caller);
      return active.board.state;
    }
    this.requireRoom(input.caller);
    const { state, notes } = newRun({ taskId, title: input.title, prompt, agent: input.agent, chooseDesign: input.chooseDesign, crew: input.crew, specialist: input.specialist });
    return this.open(state, notes, input);
  }

  /** Builds another design from the same research as a new task, so both results stay. */
  async buildOption(input: { taskId: string; optionId: string; access: AiAccess; caller: ApiCallerIdentity }): Promise<TeamRunSnapshot> {
    const source = (await this.find(input.taskId, input.caller)).board;
    const option = source.state.options.find((item) => item.id === input.optionId);
    if (!option || !runsInBrowser(source.state.deliverable)) throw new TeamRequestError('This design does not exist.', 404);
    this.requireRoom(input.caller);
    const { state, notes } = newRun({
      taskId: `task-${Date.now()}-${randomUUID().slice(0, 8)}`,
      title: `${source.state.title.replace(/ \([^)]*\)$/, '')} (${option.name})`.slice(0, 110),
      prompt: source.state.prompt,
      agent: 'SUSI',
      crew: source.notes.crew ?? undefined,
    });
    const { deliverable, requirements, findings, researchNote, options, helpers, agents } = structuredClone(source.state);
    Object.assign(state, {
      deliverable, requirements: requirements.filter((item) => !/^Change:/.test(item.text)), findings, researchNote, options,
      // Those who did the research and the designs. Others are called for the new project.
      helpers: helpers.filter((helper) => !helper.task || helper.task === 'research' || helper.task === 'design'),
      agents: { ...state.agents, SPY: agents.SPY, EURO: agents.EURO }, chosenOptionId: option.id,
    });
    Object.assign(notes, { goal: source.notes.goal, language: source.notes.language, research: source.notes.research });
    for (const phase of state.phases) if (['plan', 'research', 'analysis'].includes(phase.id)) Object.assign(phase, { status: 'done', progress: 100 });
    new RunBoard(state, notes).setPhases(state.phases.map((phase) => phase.id));
    return this.open(state, notes, input);
  }

  /** Continues a task that failed, was stopped or was interrupted. */
  async resume(input: { taskId: string; access: AiAccess; caller: ApiCallerIdentity }): Promise<TeamRunSnapshot> {
    const run = await this.find(input.taskId, input.caller);
    const { status } = run.board.state;
    if (run.controller) return run.board.state;
    if (status === 'completed') throw new TeamRequestError('This task is already finished.', 409);
    if (status === 'running' || status === 'queued') throw new TeamRequestError('The team is still working on this task.', 409);
    this.requireRoom(input.caller);
    this.begin(run, input.access);
    return run.board.state;
  }

  /** The user picks a design after the analysis. */
  async choose(input: { taskId: string; optionId: string; access: AiAccess; caller: ApiCallerIdentity }): Promise<TeamRunSnapshot> {
    const run = await this.find(input.taskId, input.caller);
    const { state, notes } = run.board;
    if (state.status !== 'needs_choice') throw new TeamRequestError('This task is not waiting for a choice.', 409);
    if (!state.options.some((option) => option.id === input.optionId)) throw new TeamRequestError('This design does not exist.', 404);
    if (run.choose) {
      run.choose(input.optionId);
    } else {
      // The server was restarted while the task was waiting.
      state.chosenOptionId = input.optionId;
      notes.chooseDesign = false;
      this.begin(run, input.access);
    }
    return state;
  }

  /** LEX changes a finished project and SUSI tests it again. */
  async revise(input: { taskId: string; request: string; access: AiAccess; caller: ApiCallerIdentity }): Promise<TeamRunSnapshot> {
    const request = input.request.replace(/\s+/g, ' ').trim();
    if (request.length < 3) throw new TeamRequestError('Write what should change first.');
    if (request.length > 4_000) throw new TeamRequestError('The change request is too long. Use at most 4,000 characters.');
    const run = await this.find(input.taskId, input.caller);
    const { state, notes } = run.board;
    if (run.controller || !isFinished(state.status)) throw new TeamRequestError('Wait until the current work is finished.', 409);
    if (!run.files.size || state.files.some((file) => file.status !== 'done')) throw new TeamRequestError('There is no finished project to change yet.', 409);
    this.requireRoom(input.caller);
    const next = Math.max(0, ...state.requirements.map((item) => Number(item.id.slice(1)) || 0)) + 1;
    state.requirements.push({ id: `R${next}`, text: `Change: ${request.slice(0, 400)}`, must: true });
    // Tests written for the old version could undo the change.
    Object.assign(notes, { change: request, tests: [] });
    Object.assign(state, { verdict: null, testRounds: [], browserJob: null });
    for (const phase of state.phases) if (phase.id === 'build' || phase.id === 'test') Object.assign(phase, { status: 'waiting', progress: 0 });
    run.board.setPhases(state.phases.map((phase) => phase.id));
    this.begin(run, input.access);
    return state;
  }

  /** SUSI tests a finished project again, for example because no window was open the first time. */
  async retest(input: { taskId: string; access: AiAccess; caller: ApiCallerIdentity }): Promise<TeamRunSnapshot> {
    const run = await this.find(input.taskId, input.caller);
    const { state } = run.board;
    if (run.controller || !isFinished(state.status)) throw new TeamRequestError('Wait until the current work is finished.', 409);
    if (!run.files.size || !runsInBrowser(state.deliverable) || state.phases.some((phase) => phase.id !== 'test' && phase.status !== 'done')) {
      throw new TeamRequestError('There is no finished project to test yet.', 409);
    }
    this.requireRoom(input.caller);
    Object.assign(state, { verdict: null, testRounds: [], browserJob: null });
    for (const phase of state.phases) if (phase.id === 'test') Object.assign(phase, { status: 'waiting', progress: 0 });
    this.begin(run, input.access);
    return state;
  }

  async cancel(taskId: string, caller: ApiCallerIdentity): Promise<TeamRunSnapshot> {
    const run = await this.find(taskId, caller);
    if (run.controller) run.controller.abort();
    else if (!isFinished(run.board.state.status)) this.close(run, 'cancelled', null);
    return run.board.state;
  }

  /** Stops a task and forgets its result. */
  async remove(taskId: string, caller: ApiCallerIdentity): Promise<void> {
    const run = await this.find(taskId, caller);
    run.removed = true;
    run.controller?.abort();
    await run.saving;
    await this.deps.store.remove(run.board.state, caller);
    this.runs.delete(taskId);
    this.lists.delete(caller.id);
  }

  // ── Browser test ─────────────────────────────────────

  async claimTest(input: { taskId: string; jobId: string; windowId: string; caller: ApiCallerIdentity }): Promise<{ files: ProjectFile[]; tests: BrowserTest[]; title: string } | null> {
    const run = this.requireLive(input.taskId, input.caller);
    const job = run.job;
    if (!job || job.id !== input.jobId || (job.windowId && job.windowId !== input.windowId)) return null;
    job.windowId = input.windowId;
    if (run.board.state.browserJob) run.board.state.browserJob.claimed = true;
    this.renewLease(run, job);
    run.board.changed();
    return { files: filesOf(run), tests: job.tests, title: run.board.state.title };
  }

  testing(input: { taskId: string; jobId: string; windowId: string; caller: ApiCallerIdentity; share: number; label: string }): boolean {
    const run = this.requireLive(input.taskId, input.caller);
    const job = run.job;
    if (!job || job.id !== input.jobId || job.windowId !== input.windowId) return false;
    this.renewLease(run, job);
    run.board.work('test', testProgress(job.round, 0.35 + 0.6 * Math.max(0, Math.min(1, input.share))), input.label.slice(0, 160), 'workbench');
    return true;
  }

  finishTest(input: { taskId: string; jobId: string; windowId: string; caller: ApiCallerIdentity } & BrowserReport): boolean {
    const run = this.requireLive(input.taskId, input.caller);
    if (!run.job || run.job.id !== input.jobId || run.job.windowId !== input.windowId) return false;
    run.job.finish({ checks: input.checks, screens: input.screens });
    return true;
  }

  /** The page is closing or loads again. Any window can start the test anew at once. */
  leaveTest(input: { taskId: string; jobId: string; windowId: string; caller: ApiCallerIdentity }): boolean {
    const run = this.requireLive(input.taskId, input.caller);
    const job = run.job;
    if (!job || job.id !== input.jobId || job.windowId !== input.windowId) return false;
    this.offerTest(run, job);
    return true;
  }

  /** A window that is silent for too long was closed or went to sleep. */
  private renewLease(run: LiveRun, job: OpenJob): void {
    clearTimeout(job.timer);
    job.timer = setTimeout(() => this.offerTest(run, job), this.deps.leaseMs);
  }

  private offerTest(run: LiveRun, job: OpenJob): void {
    clearTimeout(job.timer);
    job.windowId = null;
    if (run.board.state.browserJob) run.board.state.browserJob.claimed = false;
    run.board.changed();
    job.timer = setTimeout(() => job.finish(null), this.deps.claimMs);
  }

  private runInBrowser(run: LiveRun, tests: BrowserTest[], round: number, signal: AbortSignal): Promise<BrowserReport | null> {
    const { board } = run;
    return new Promise((resolve, reject) => {
      const end = (settle: () => void) => {
        clearTimeout(job.timer);
        signal.removeEventListener('abort', cancel);
        run.job = null;
        board.state.browserJob = null;
        settle();
      };
      const cancel = () => end(() => reject(new DOMException('Cancelled', 'AbortError')));
      const job: OpenJob = {
        id: randomUUID(), round, tests, windowId: null,
        timer: setTimeout(() => job.finish(null), this.deps.claimMs),
        finish: (report) => end(() => resolve(report)),
      };
      if (signal.aborted) return cancel();
      signal.addEventListener('abort', cancel, { once: true });
      run.job = job;
      board.state.browserJob = { id: job.id, round, fileVersion: board.state.fileVersion, claimed: false, testCount: tests.length };
      board.changed(true);
    });
  }

  // ── Reading ──────────────────────────────────────────

  async get(taskId: string, caller: ApiCallerIdentity): Promise<TeamRunSnapshot> {
    return (await this.find(taskId, caller)).board.state;
  }

  async files(taskId: string, caller: ApiCallerIdentity): Promise<{ fileVersion: number; files: ProjectFile[] }> {
    const run = await this.find(taskId, caller);
    return { fileVersion: run.board.state.fileVersion, files: filesOf(run) };
  }

  /** Newest first. */
  async list(caller: ApiCallerIdentity): Promise<TeamRunSummary[]> {
    const found = new Map<string, TeamRunSnapshot>();
    for (const stored of await this.stored(caller)) {
      const { state, notes } = stored;
      if (found.has(state.taskId) || this.runs.get(state.taskId)?.removed) continue;
      const before = state.status;
      found.set(state.taskId, interruptedIfStale(stored, this.runs.has(state.taskId)).state);
      // Written back, so that the task list does not show it as running forever.
      if (state.status !== before) await this.deps.store.save(state, notes).catch(() => {});
    }
    for (const run of this.owned(caller)) if (!run.removed) found.set(run.board.state.taskId, run.board.state);
    return [...found.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, KEEP_FINISHED).map(summarizeRun);
  }

  /** What each agent is doing now. Null when an agent has no team task to show. */
  agentWork(caller: ApiCallerIdentity, now = Date.now()): Record<TeamAgentId, TeamAgentWork | null> {
    const runs = this.owned(caller);
    return Object.fromEntries(TEAM_AGENT_IDS.map((id) => {
      const rank = (run: LiveRun): number => {
        const agent = run.board.state.agents[id];
        const recent = now - Date.parse(agent.updatedAt) < SHOW_RESULT_MS;
        if (run.controller) return agent.status === 'working' ? 4 : agent.status === 'done' && recent ? 3 : agent.status === 'waiting' ? 2 : 0;
        return recent && (agent.status === 'failed' || agent.status === 'done') ? 1 : 0;
      };
      const best = runs.map((run) => ({ run, rank: rank(run) })).filter((item) => item.rank)
        .sort((a, b) => b.rank - a.rank || b.run.board.state.updatedAt.localeCompare(a.run.board.state.updatedAt))[0]?.run.board.state;
      if (!best) return [id, null];
      const agent = best.agents[id];
      return [id, {
        taskId: best.taskId, runId: best.runId, title: best.title, status: agent.status as TeamAgentWork['status'], activity: agent.activity,
        progress: agent.progress, place: agent.place, helpers: agent.status === 'working' ? best.helpers.filter((helper) => helper.agent === id) : [], updatedAt: agent.updatedAt,
      } satisfies TeamAgentWork];
    })) as Record<TeamAgentId, TeamAgentWork | null>;
  }

  latestHandoff(caller: ApiCallerIdentity): TeamRunSnapshot['handoff'] {
    return this.owned(caller).filter((run) => run.controller).map((run) => run.board.state.handoff)
      .filter((handoff) => handoff && Date.now() - Date.parse(handoff.at) < SHOW_RESULT_MS)
      .sort((a, b) => (b?.at ?? '').localeCompare(a?.at ?? ''))[0] ?? null;
  }

  isRunning(taskId: string): boolean {
    return Boolean(this.runs.get(taskId)?.controller);
  }

  // ── Internals ────────────────────────────────────────

  private owned(caller: ApiCallerIdentity): LiveRun[] {
    return [...this.runs.values()].filter((run) => run.office === officeOf(caller.id));
  }

  private requireOwner(run: LiveRun, caller: ApiCallerIdentity): void {
    if (run.office !== officeOf(caller.id)) throw new TeamRequestError('This task was not found.', 404);
  }

  private requireLive(taskId: string, caller: ApiCallerIdentity): LiveRun {
    const run = this.runs.get(taskId);
    if (!run) throw new TeamRequestError('This task was not found.', 404);
    this.requireOwner(run, caller);
    return run;
  }

  private requireRoom(caller: ApiCallerIdentity): void {
    if (this.owned(caller).filter((run) => run.controller).length >= MAX_ACTIVE_TASKS) {
      throw new TeamRequestError(`The team already has ${MAX_ACTIVE_TASKS} open tasks. Wait for one to finish or stop one.`, 429);
    }
  }

  private stored(caller: ApiCallerIdentity): Promise<StoredRun[]> {
    const cached = this.lists.get(caller.id);
    if (cached && cached.until > Date.now()) return cached.runs;
    const runs = this.deps.store.list(caller, KEEP_FINISHED);
    this.lists.set(caller.id, { until: Date.now() + LIST_CACHE_MS, runs });
    runs.catch(() => this.lists.delete(caller.id));
    return runs;
  }

  private async find(taskId: string, caller: ApiCallerIdentity): Promise<LiveRun> {
    const live = this.runs.get(taskId);
    if (live) {
      this.requireOwner(live, caller);
      return live;
    }
    const stored = await this.deps.store.load(taskId, caller);
    if (!stored) throw new TeamRequestError('This task was not found.', 404);
    // Another request may have loaded it in the meantime.
    const loaded = this.runs.get(taskId);
    if (loaded) return loaded;
    const { state, notes } = interruptedIfStale(stored, false);
    const run = this.newLive(state, notes, stored.ownerId, stored.files);
    // An open task that is not ours is being worked on by another server, so its state is only shown.
    if (state.status !== 'running' && state.status !== 'queued') this.keep(run);
    return run;
  }

  private newLive(state: TeamRunSnapshot, notes: TeamRunNotes, ownerId: string, files: ProjectFile[] = []): LiveRun {
    const run: LiveRun = {
      board: new RunBoard(state, notes, (important) => this.save(run, important)),
      ownerId,
      office: officeOf(ownerId) ?? '',
      files: new Map(files.map((file) => [file.path, file.content])),
      studied: [],
      access: {},
      controller: null,
      job: null,
      choose: null,
      saving: Promise.resolve(),
      saveTimer: undefined,
      unsaved: false,
      removed: false,
    };
    return run;
  }

  private keep(run: LiveRun): void {
    this.runs.set(run.board.state.taskId, run);
    const finished = [...this.runs].filter(([, item]) => !item.controller && !item.unsaved && item !== run);
    for (const [id] of finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED))) this.runs.delete(id);
  }

  private async open(state: TeamRunSnapshot, notes: TeamRunNotes, input: { access: AiAccess; caller: ApiCallerIdentity } & TaskListing): Promise<TeamRunSnapshot> {
    if (!await this.deps.store.claimTask(state, input.caller, input)) throw new TeamRequestError('This task was not found.', 404);
    // A second click while the task was being stored must not start it twice.
    const already = this.runs.get(state.taskId);
    if (already?.controller) return already.board.state;
    const run = this.newLive(state, notes, input.caller.id);
    this.keep(run);
    this.begin(run, input.access);
    return run.board.state;
  }

  private begin(run: LiveRun, access: AiAccess): void {
    run.access = access;
    run.controller = new AbortController();
    const { state } = run.board;
    // The time between two rounds of work does not count as working time.
    const worked = Date.parse(state.finishedAt ?? state.updatedAt) - Date.parse(state.startedAt);
    Object.assign(state, { status: 'running', error: null, startedAt: new Date(Date.now() - worked).toISOString(), finishedAt: null, browserJob: null });
    for (const phase of state.phases) if (phase.status !== 'done') phase.status = 'waiting';
    run.board.setPhases(state.phases.map((phase) => phase.id));
    void this.work(run, run.controller);
  }

  private async work(run: LiveRun, controller: AbortController): Promise<void> {
    const { board } = run;
    const { state, notes } = board;
    const { signal } = controller;
    const heartbeat = setInterval(() => this.save(run, true), HEARTBEAT_MS);
    const ctx: PhaseContext = {
      board,
      ai: this.deps.createAi(run.access, () => { state.aiCalls++; }),
      tools: this.deps.tools,
      signal,
      files: run.files,
      studied: run.studied,
      atDesk: (agent, job) => this.atDesk(run, agent, signal, job),
      runInBrowser: (tests, round) => this.runInBrowser(run, tests, round, signal),
      saveFiles: () => this.saveFiles(run),
    };
    try {
      state.runId ??= await this.deps.store.open(state, notes, run.ownerId);
      while (true) {
        const phase = state.phases.find((item) => item.status !== 'done');
        if (!phase) break;
        await this.runPhase(ctx, run, phase.id);
      }
      this.close(run, 'completed', null);
    } catch (error) {
      if (signal.aborted) this.close(run, 'cancelled', null);
      else {
        const message = scrubSensitiveString(error instanceof Error ? error.message : String(error)).slice(0, 500);
        console.error('[teamEngine] Task stopped:', message);
        this.close(run, 'failed', message);
      }
    } finally {
      clearInterval(heartbeat);
    }
  }

  private close(run: LiveRun, status: 'completed' | 'failed' | 'cancelled', error: string | null): void {
    const { board } = run;
    const { state } = board;
    run.controller = null;
    run.choose = null;
    // Keys are only needed while the team works.
    run.access = {};
    Object.assign(state, { status, error, browserJob: null, finishedAt: new Date().toISOString() });
    for (const phase of state.phases) if (phase.status === 'working') phase.status = status === 'failed' ? 'failed' : 'waiting';
    for (const helper of state.helpers) if (helper.status === 'working' || helper.status === 'waiting') helper.status = 'skipped';
    for (const file of state.files) if (file.status === 'working') Object.assign(file, { status: 'waiting', bytes: 0 });
    for (const id of TEAM_AGENT_IDS) {
      const agent = state.agents[id];
      if (status === 'completed') {
        if (agent.status !== 'idle') board.setAgent(id, { status: 'done', progress: 100, place: 'desk' });
        // The last correction is old news then.
        if (id === 'LEX' && run.files.size) board.setAgent(id, { activity: `${count(run.files.size, 'file')} ready` });
      } else if (agent.status === 'working') {
        board.setAgent(id, { status: status === 'failed' ? 'failed' : 'idle', activity: error ?? 'Stopped', place: 'desk' });
      } else if (agent.status === 'waiting') {
        board.setAgent(id, { status: 'idle', activity: '', place: 'desk' });
      }
    }
    board.log('SUSI', status === 'completed' ? 'The task is finished.' : status === 'cancelled' ? 'The task was stopped.' : `The task could not continue: ${error}`);
    board.changed(true);
  }

  private async runPhase(ctx: PhaseContext, run: LiveRun, id: TeamPhaseId): Promise<void> {
    const { board, atDesk } = ctx;
    const { state, notes } = board;
    const alone = state.assignedAgent !== 'SUSI';
    const desk = TEAM_PHASES[id].agent;

    if (id === 'plan') {
      await atDesk(desk, async () => {
        await makePlan(ctx, id);
        const specialists = state.helpers.length ? `, called ${count(state.helpers.length, 'specialist')}` : '';
        board.finish(id, `Planned ${count(state.requirements.length, 'requirement')}${specialists}`);
      });
      const next = state.phases.find((phase) => phase.status !== 'done')?.id;
      if (next === 'research') board.handoff('SUSI', 'SPY', state.deliverable === 'answer' ? `Find out the facts for "${state.title}"` : `Find out how "${state.title}" is done best`);
      else if (next === 'analysis') board.handoff('SUSI', 'EURO', `Compare the ways for "${state.title}"`);
      else if (next === 'build') board.handoff('SUSI', 'LEX', `Please build "${state.title}"`);
    } else if (id === 'research') {
      await atDesk(desk, async () => {
        await makePlan(ctx, id);
        if (!state.findings.length) await research(ctx, alone ? 70 : 95);
        if (alone) await writeAnswer(ctx, id, 'bookshelf');
        board.finish(id, state.researchNote ?? 'Research finished');
      });
      if (!alone) board.handoff('SPY', state.phases.some((phase) => phase.id === 'analysis') ? 'EURO' : 'SUSI', `${count(state.findings.length, 'finding')}. ${state.researchNote ?? ''}`);
    } else if (id === 'analysis') {
      await atDesk(desk, async () => {
        await makePlan(ctx, id);
        if (!state.chosenOptionId) await analyse(ctx, alone ? 80 : 95);
        if (alone) await writeAnswer(ctx, id, 'whiteboard');
        board.finish(id, state.options.length > 1 ? `Compared ${state.options.length} ways` : 'Analysis finished');
      });
      if (!alone) await this.handOverDesign(ctx, run);
    } else if (id === 'build') {
      await atDesk(desk, async () => {
        if (notes.change) {
          const { changed } = await fix(ctx, { request: notes.change }, id);
          if (!changed.length) throw new Error('The change could not be made. Describe it in other words and try again.');
          notes.change = null;
        } else {
          await makePlan(ctx, id);
          await build(ctx);
        }
        board.finish(id, `${count(run.files.size, 'file')} ready`);
      });
      board.handoff('LEX', 'SUSI', `${count(run.files.size, 'file')} ready to test`);
    } else if (id === 'test') {
      await test(ctx);
      const checks = state.testRounds.at(-1)?.checks ?? [];
      const passed = checks.filter((check) => check.status === 'passed').length;
      const hints = checks.length - passed;
      board.finish(id, state.verdict === 'passed' ? (hints ? `${count(passed, 'check')} passed, ${count(hints, 'hint')} left` : `All ${passed} checks passed`) : state.verdict === 'issues' ? 'Finished with open problems' : `${count(passed, 'check')} passed, not run in a browser`);
    } else {
      await atDesk(desk, async () => {
        await makePlan(ctx, id);
        await writeAnswer(ctx, id);
        board.finish(id, 'The answer is ready');
      });
    }
  }

  private async handOverDesign(ctx: PhaseContext, run: LiveRun): Promise<void> {
    const { board, signal } = ctx;
    const { state, notes } = board;
    if (notes.chooseDesign && state.deliverable !== 'answer' && state.options.length > 1) {
      state.status = 'needs_choice';
      board.log('SUSI', 'Waiting for you to choose a design.');
      board.changed(true);
      const asked = Date.now();
      try {
        state.chosenOptionId = await new Promise<string>((resolve, reject) => {
          const cancel = () => reject(new DOMException('Cancelled', 'AbortError'));
          signal.addEventListener('abort', cancel, { once: true });
          run.choose = (optionId) => { signal.removeEventListener('abort', cancel); resolve(optionId); };
        });
      } finally {
        run.choose = null;
        // Nobody works while the user decides.
        state.startedAt = new Date(Date.parse(state.startedAt) + Date.now() - asked).toISOString();
      }
      state.status = 'running';
    }
    notes.chooseDesign = false;
    const chosen = state.options.find((option) => option.id === state.chosenOptionId);
    board.handoff('EURO', state.deliverable === 'answer' ? 'SUSI' : 'LEX', `Use "${chosen?.name}": ${chosen?.idea}`);
  }

  private async atDesk<T>(run: LiveRun, agent: TeamAgentId, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    const key = `${run.office}:${agent}`;
    const queue = this.desks.get(key) ?? [];
    this.desks.set(key, queue);
    const ticket: DeskTicket = { run, ready: () => {} };
    queue.push(ticket);
    try {
      if (queue[0] !== ticket) {
        run.board.setAgent(agent, { status: 'waiting', activity: `Still busy with "${queue[0].run.board.state.title}"` });
        run.board.changed();
        await new Promise<void>((resolve, reject) => {
          const cancel = () => reject(new DOMException('Cancelled', 'AbortError'));
          if (signal.aborted) return cancel();
          signal.addEventListener('abort', cancel, { once: true });
          ticket.ready = () => { signal.removeEventListener('abort', cancel); resolve(); };
        });
      }
      return await work();
    } finally {
      const first = queue[0] === ticket;
      queue.splice(queue.indexOf(ticket), 1);
      if (first) queue[0]?.ready();
    }
  }

  private save(run: LiveRun, important: boolean): void {
    run.unsaved = true;
    if (!important) {
      run.saveTimer ??= setTimeout(() => this.save(run, true), this.deps.saveMs);
      return;
    }
    clearTimeout(run.saveTimer);
    run.saveTimer = undefined;
    run.saving = run.saving.then(async () => {
      const { state, notes } = run.board;
      // Several changes in a row need only one write.
      if (!run.unsaved || !state.runId || run.removed) return;
      run.unsaved = false;
      const handoff = state.handoff;
      await this.deps.store.save(state, notes);
      if (handoff && handoff.id !== run.board.savedHandoff) {
        run.board.savedHandoff = handoff.id;
        await this.deps.store.recordHandoff(state, handoff);
      }
    }).catch((error) => {
      run.unsaved = true;
      console.error('[teamEngine] Could not save the task:', error instanceof Error ? error.message : error);
    });
  }

  private async saveFiles(run: LiveRun): Promise<void> {
    if (run.removed) return;
    try {
      await this.deps.store.saveFiles(run.board.state.taskId, filesOf(run));
    } catch (error) {
      // The files are still in memory, and the next write tries again.
      console.error('[teamEngine] Could not save the project files:', error instanceof Error ? error.message : error);
    }
  }
}

function filesOf(run: LiveRun): ProjectFile[] {
  return [...run.files].map(([path, content]) => ({ path, content }));
}

/** A stored task that says it is running, but that nobody is working on any more. */
function interruptedIfStale<T extends StoredRun>(stored: T, live: boolean): T {
  const { state } = stored;
  const open = state.status === 'running' || state.status === 'queued';
  // The desktop app has one server, so nobody else can be working on it.
  const alone = process.env.SUSI_MANAGED_DESKTOP === '1' || officeOf(stored.ownerId) === 'desktop';
  if (live || !open || (!alone && Date.now() - Date.parse(stored.updatedAt) < STALE_MS)) return stored;
  Object.assign(state, { status: 'failed', error: INTERRUPTED, browserJob: null, finishedAt: state.updatedAt });
  for (const phase of state.phases) if (phase.status === 'working') phase.status = 'failed';
  for (const id of TEAM_AGENT_IDS) if (['working', 'waiting'].includes(state.agents[id].status)) Object.assign(state.agents[id], { status: 'idle', activity: '' });
  return stored;
}

// Next.js may load this module more than once, and all copies must see the same tasks.
const shared = globalThis as typeof globalThis & { __susiTeamEngine?: TeamEngine };

export function teamEngine(): TeamEngine {
  shared.__susiTeamEngine ??= new TeamEngine();
  return shared.__susiTeamEngine;
}
