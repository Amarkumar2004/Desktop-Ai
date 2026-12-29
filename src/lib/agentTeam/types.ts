/**
 * Shapes shared by the team engine, its API, the Code page, the task list and Agent Town.
 * Keep this file free of Node and React imports.
 */

export const TEAM_AGENT_IDS = ['SUSI', 'SPY', 'EURO', 'LEX'] as const;
export type TeamAgentId = (typeof TEAM_AGENT_IDS)[number];

export const TEAM_AGENTS: Record<TeamAgentId, { role: string; does: string }> = {
  SPY: { role: 'Research', does: 'Sends specialists to study different websites.' },
  EURO: { role: 'Analysis', does: 'Compares different ways it could be made.' },
  LEX: { role: 'Development', does: 'Writes every file of the project.' },
  SUSI: { role: 'Manager and tester', does: 'Plans the work, then uses the result like a visitor.' },
};

export type TeamPhaseId = 'plan' | 'research' | 'analysis' | 'build' | 'test' | 'report';

export const TEAM_PHASES: Record<TeamPhaseId, { agent: TeamAgentId; label: string; weight: number }> = {
  plan: { agent: 'SUSI', label: 'Plan', weight: 5 },
  research: { agent: 'SPY', label: 'Research', weight: 20 },
  analysis: { agent: 'EURO', label: 'Compare designs', weight: 20 },
  build: { agent: 'LEX', label: 'Build', weight: 35 },
  test: { agent: 'SUSI', label: 'Test', weight: 20 },
  report: { agent: 'SUSI', label: 'Answer', weight: 20 },
};

/** What a called specialist does for a task. */
export type CrewTask = 'research' | 'design' | 'advice' | 'build' | 'review' | 'answer';

export const CREW_TASKS: Record<CrewTask, { agent: TeamAgentId; phase: TeamPhaseId }> = {
  research: { agent: 'SPY', phase: 'research' },
  design: { agent: 'EURO', phase: 'analysis' },
  advice: { agent: 'LEX', phase: 'build' },
  build: { agent: 'LEX', phase: 'build' },
  review: { agent: 'SUSI', phase: 'test' },
  answer: { agent: 'SUSI', phase: 'report' },
};

/**
 * small: the specialists work inside the answers that every task needs.
 * large: more of them come, and each gives answers of its own.
 */
export type CrewSize = 'small' | 'large';

export type TeamWorkStatus = 'waiting' | 'working' | 'done' | 'failed' | 'skipped';
export type TeamRunStatus = 'queued' | 'running' | 'needs_choice' | 'completed' | 'failed' | 'cancelled';
export type TeamDeliverable = 'website' | 'web_tool' | 'code' | 'answer';

/** Where a character stands in Agent Town while it does this kind of work. */
export type TeamPlace = 'desk' | 'bookshelf' | 'whiteboard' | 'workbench';

export interface TeamPhaseState {
  id: TeamPhaseId;
  agent: TeamAgentId;
  status: TeamWorkStatus;
  progress: number;
}

export interface TeamAgentState {
  id: TeamAgentId;
  status: 'idle' | TeamWorkStatus;
  progress: number;
  activity: string;
  place: TeamPlace;
  updatedAt: string;
}

export interface TeamSource {
  title: string;
  url: string;
}

export interface TeamHelper {
  id: string;
  agent: TeamAgentId;
  name: string;
  job: string;
  status: TeamWorkStatus;
  progress: number;
  activity: string;
  /** Pages this helper really opened. */
  sources: TeamSource[];
  /** Who this is, see src/data/specialists.ts. Tasks from before the specialists came have none. */
  specialist?: string;
  role?: string;
  task?: CrewTask;
  /** What this person delivered, in short points. */
  result?: string[];
}

export interface TeamRequirement {
  id: string;
  text: string;
  must: boolean;
}

export interface TeamFinding {
  helperId: string;
  text: string;
  /** Null when the point is general knowledge. `opened` is false when only its search summary was read. */
  source: (TeamSource & { opened: boolean }) | null;
}

export interface DesignPalette {
  background: string;
  surface: string;
  text: string;
  accent: string;
  muted: string;
}

export interface DesignOption {
  id: string;
  name: string;
  idea: string;
  layout: string[];
  features: string[];
  strengths: string[];
  risks: string[];
  palette: DesignPalette | null;
  fonts: { heading: string; body: string } | null;
  scores: { fit: number; clarity: number; simplicity: number; originality: number } | null;
  /** 0-100, calculated from the scores. */
  total: number | null;
  reason: string;
}

export interface ProjectFile {
  path: string;
  content: string;
}

export interface ProjectFileInfo {
  path: string;
  purpose: string;
  status: TeamWorkStatus;
  bytes: number;
  /** The specialist who writes it. */
  helperId?: string;
}

export interface BrowserStep {
  do?: 'click' | 'type' | 'select' | 'check' | 'press' | 'wait' | 'open';
  expect?: 'visible' | 'hidden' | 'text' | 'value' | 'count';
  target?: string;
  value?: string;
}

export interface BrowserTest {
  id: string;
  requirementId: string;
  name: string;
  page: string;
  steps: BrowserStep[];
}

export interface TeamCheck {
  id: string;
  title: string;
  /** code: read from the files. page: seen in the running page. requirement: SUSI used the page to prove a requirement. */
  source: 'code' | 'page' | 'requirement';
  status: 'passed' | 'failed' | 'skipped';
  /** Only errors send the work back to LEX. */
  severity: 'error' | 'warning';
  detail?: string;
  requirementId?: string;
}

/** The readable text of a page at the end of a test. */
export interface TestScreen {
  name: string;
  text: string;
}

export interface TeamTestRound {
  round: number;
  /** False when no open SUSI window could run the page. */
  usedInBrowser: boolean;
  checks: TeamCheck[];
  at: string;
}

export interface BrowserJob {
  id: string;
  round: number;
  fileVersion: number;
  claimed: boolean;
  testCount: number;
}

export interface TeamLogEntry {
  at: string;
  agent: TeamAgentId;
  helper?: string;
  text: string;
}

export interface TeamHandoff {
  id: string;
  from: TeamAgentId;
  to: TeamAgentId;
  text: string;
  at: string;
}

export interface TeamRunSnapshot {
  kind: 'team-run';
  version: 1;
  taskId: string;
  runId: string | null;
  title: string;
  prompt: string;
  /** Who was given the task. SUSI runs the whole team; the others work alone. */
  assignedAgent: TeamAgentId;
  /** The specialist who was asked directly. SUSI plans the task and gets this person the help it needs. */
  specialist?: string | null;
  deliverable: TeamDeliverable | null;
  status: TeamRunStatus;
  progress: number;
  phases: TeamPhaseState[];
  agents: Record<TeamAgentId, TeamAgentState>;
  helpers: TeamHelper[];
  requirements: TeamRequirement[];
  findings: TeamFinding[];
  researchNote: string | null;
  options: DesignOption[];
  chosenOptionId: string | null;
  borrowedIdeas: string[];
  files: ProjectFileInfo[];
  /** Goes up whenever file contents change, so a viewer knows when to reload them. */
  fileVersion: number;
  testRounds: TeamTestRound[];
  browserJob: BrowserJob | null;
  /** passed: every check passed. issues: finished, but some checks still fail. untested: nothing could be run. */
  verdict: 'passed' | 'issues' | 'untested' | null;
  answer: string | null;
  handoff: TeamHandoff | null;
  log: TeamLogEntry[];
  aiCalls: number;
  error: string | null;
  createdAt: string;
  /** When the work began, moved forward by every pause between two rounds of work. */
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

/** What the task list, the Agents page and Agent Town need. */
export type TeamRunSummary = Pick<
  TeamRunSnapshot,
  | 'taskId' | 'runId' | 'title' | 'assignedAgent' | 'specialist' | 'deliverable' | 'status' | 'progress' | 'phases'
  | 'agents' | 'helpers' | 'verdict' | 'handoff' | 'browserJob' | 'fileVersion' | 'aiCalls' | 'error'
  | 'createdAt' | 'startedAt' | 'updatedAt' | 'finishedAt'
>;

/** One agent as Agent Town shows it. */
export interface AgentRuntimeState {
  id: TeamAgentId;
  status: 'idle' | 'queued' | 'working' | 'waiting' | 'reviewing' | 'completed' | 'failed' | 'interrupted';
  taskSnippet: string;
  /** This agent's own part of the task. */
  progress: number;
  updatedAt: string | null;
  runId: string | null;
  taskId?: string | null;
  title?: string;
  place?: TeamPlace;
  helpers?: Array<Pick<TeamHelper, 'id' | 'name' | 'job' | 'status' | 'activity' | 'specialist' | 'role'>>;
}

/** A short name for a request, cut at a word. */
export function titleFromPrompt(prompt: string): string {
  const line = prompt.replace(/\s+/g, ' ').trim();
  return line.length <= 60 ? line : `${line.slice(0, 57).replace(/\s+\S*$/, '').replace(/[\s.,;:!?-]+$/, '')}...`;
}

/** What the task list shows below the title. A request often starts with the title itself. */
export function taskDescription({ title, prompt }: { title: string; prompt: string }): string | undefined {
  return (prompt.startsWith(title) ? prompt.slice(title.length) : prompt).trim().slice(0, 4_000) || undefined;
}

export function isTeamAgentId(value: unknown): value is TeamAgentId {
  return typeof value === 'string' && (TEAM_AGENT_IDS as readonly string[]).includes(value);
}

export function isFinished(status: TeamRunStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

/** Whole-task progress, weighted by how much of the work each phase is. */
export function overallProgress(phases: TeamPhaseState[]): number {
  const total = phases.reduce((sum, phase) => sum + TEAM_PHASES[phase.id].weight, 0);
  if (!total) return 0;
  const done = phases.reduce((sum, phase) => sum + TEAM_PHASES[phase.id].weight * phase.progress, 0);
  return Math.max(0, Math.min(100, Math.round(done / total)));
}

/** Weighted total, worked out here so the winner never depends on the AI's arithmetic. */
export function scoreTotal(scores: NonNullable<DesignOption['scores']>): number {
  const value = scores.fit * 0.4 + scores.clarity * 0.25 + scores.originality * 0.2 + scores.simplicity * 0.15;
  return Math.round(value * 10);
}

export function summarizeRun(run: TeamRunSnapshot): TeamRunSummary {
  return {
    taskId: run.taskId,
    runId: run.runId,
    title: run.title,
    assignedAgent: run.assignedAgent,
    specialist: run.specialist,
    deliverable: run.deliverable,
    status: run.status,
    progress: run.progress,
    phases: run.phases,
    agents: run.agents,
    // The long texts are only needed when the task is open.
    helpers: run.helpers.map((helper) => ({ ...helper, sources: [], result: undefined })),
    verdict: run.verdict,
    handoff: run.handoff,
    browserJob: run.browserJob,
    fileVersion: run.fileVersion,
    aiCalls: run.aiCalls,
    error: run.error,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    updatedAt: run.updatedAt,
    finishedAt: run.finishedAt,
  };
}
