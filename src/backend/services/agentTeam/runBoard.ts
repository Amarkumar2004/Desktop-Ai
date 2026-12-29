/** The live state of one team task. Every progress number on screen comes from here. */
import { randomUUID } from 'node:crypto';
import {
  TEAM_AGENT_IDS, TEAM_PHASES, overallProgress, titleFromPrompt,
  type BrowserTest, type CrewSize, type CrewTask, type TeamAgentId, type TeamAgentState, type TeamHelper, type TeamPhaseId,
  type TeamPlace, type TeamRunSnapshot,
} from '@/lib/agentTeam/types';
import type { SpecialistSection } from '@/data/specialists';
import type { Blueprint, TeamPlan } from './teamPrompts';

const MAX_LOG = 150;

/** What the team remembers between phases but does not show. */
export interface TeamRunNotes {
  goal: string;
  language: string;
  research: TeamPlan['research'];
  blueprint: Blueprint | null;
  tests: BrowserTest[];
  /** A change the user asked for after the project was finished. */
  change: string | null;
  /** Stop after the analysis and let the user pick the design. */
  chooseDesign: boolean;
  /** The title was cut from the request, so the plan may replace it. */
  autoTitle: boolean;
  /** The department that knows the subject, as the plan says. */
  department?: SpecialistSection | null;
  /** How many specialists come. Without a choice of the user the connected keys decide. */
  crew?: CrewSize | null;
  /** The specialists have read the finished code. That happens once, not after every later change. */
  reviewed?: boolean;
}

const FIRST_PHASES: Record<TeamAgentId, TeamPhaseId[]> = {
  SUSI: ['plan', 'research', 'analysis', 'build', 'test'],
  SPY: ['research'],
  EURO: ['analysis'],
  LEX: ['build', 'test'],
};

export function newRun(input: { taskId: string; title?: string; prompt: string; agent: TeamAgentId; chooseDesign?: boolean; crew?: CrewSize; specialist?: string }): { state: TeamRunSnapshot; notes: TeamRunNotes } {
  const at = new Date().toISOString();
  const agents = Object.fromEntries(TEAM_AGENT_IDS.map((id) => [id, {
    id, status: 'idle', progress: 0, activity: '', place: 'desk', updatedAt: at,
  } satisfies TeamAgentState])) as Record<TeamAgentId, TeamAgentState>;
  const state: TeamRunSnapshot = {
    kind: 'team-run',
    version: 1,
    taskId: input.taskId,
    runId: null,
    title: input.title?.trim() || titleFromPrompt(input.prompt),
    prompt: input.prompt,
    assignedAgent: input.specialist ? 'SUSI' : input.agent,
    specialist: input.specialist ?? null,
    deliverable: null,
    status: 'queued',
    progress: 0,
    phases: [],
    agents,
    helpers: [],
    requirements: [],
    findings: [],
    researchNote: null,
    options: [],
    chosenOptionId: null,
    borrowedIdeas: [],
    files: [],
    fileVersion: 0,
    testRounds: [],
    browserJob: null,
    verdict: null,
    answer: null,
    handoff: null,
    log: [],
    aiCalls: 0,
    error: null,
    createdAt: at,
    startedAt: at,
    updatedAt: at,
    finishedAt: null,
  };
  const notes: TeamRunNotes = {
    goal: '', language: 'English', research: [], blueprint: null, tests: [], change: null,
    chooseDesign: Boolean(input.chooseDesign), autoTitle: !input.title?.trim(), crew: input.crew ?? null,
  };
  const board = new RunBoard(state, notes);
  board.setPhases(input.specialist ? ['plan', 'research', 'report'] : FIRST_PHASES[input.agent]);
  return { state, notes };
}

export class RunBoard {
  /** The last handover that was stored as a message. */
  savedHandoff: string | null = null;

  constructor(
    readonly state: TeamRunSnapshot,
    readonly notes: TeamRunNotes,
    /** Called after every change. `important` changes are saved at once. */
    private readonly onChange: (important: boolean) => void = () => {},
  ) {}

  changed(important = false): void {
    this.state.updatedAt = new Date().toISOString();
    this.state.progress = this.state.status === 'completed' ? 100 : Math.min(99, overallProgress(this.state.phases));
    this.onChange(important);
  }

  /** Sets the phases of this task. Phases that are already there keep their progress. */
  setPhases(ids: TeamPhaseId[]): void {
    this.state.phases = ids.map((id) => this.state.phases.find((phase) => phase.id === id)
      ?? { id, agent: TEAM_PHASES[id].agent, status: 'waiting', progress: 0 });
    for (const agent of TEAM_AGENT_IDS) {
      const own = this.state.phases.filter((phase) => phase.agent === agent);
      if (own.some((phase) => phase.status !== 'done')) this.setAgent(agent, { status: 'waiting', activity: '', progress: this.agentProgress(agent) });
      else if (!own.length) this.setAgent(agent, { status: 'idle', activity: '' });
    }
    this.changed(true);
  }

  phase(id: TeamPhaseId) {
    return this.state.phases.find((phase) => phase.id === id);
  }

  setAgent(id: TeamAgentId, patch: Partial<Omit<TeamAgentState, 'id'>>): void {
    Object.assign(this.state.agents[id], patch, { updatedAt: new Date().toISOString() });
  }

  private agentProgress(id: TeamAgentId): number {
    const own = this.state.phases.filter((phase) => phase.agent === id);
    return own.length ? overallProgress(own) : 0;
  }

  /** An agent works on its phase. Progress never moves backwards. */
  work(id: TeamPhaseId, progress: number, activity: string, place: TeamPlace = 'desk'): void {
    const phase = this.phase(id);
    if (!phase) return;
    const started = phase.status !== 'working';
    phase.status = 'working';
    phase.progress = Math.max(phase.progress, Math.min(99, Math.round(progress)));
    this.setAgent(phase.agent, { status: 'working', activity, place, progress: this.agentProgress(phase.agent) });
    if (started) this.log(phase.agent, activity);
    this.changed(started);
  }

  finish(id: TeamPhaseId, activity: string): void {
    const phase = this.phase(id);
    if (!phase) return;
    phase.status = 'done';
    phase.progress = 100;
    const more = this.state.phases.some((other) => other.agent === phase.agent && other.status !== 'done');
    this.setAgent(phase.agent, { status: more ? 'waiting' : 'done', activity, place: 'desk', progress: this.agentProgress(phase.agent) });
    this.log(phase.agent, activity);
    this.changed(true);
  }

  /** Everybody has a card from the start, so that all parts of the work can be seen. */
  addHelpers(helpers: TeamHelper[]): void {
    this.state.helpers = [...this.state.helpers.filter((old) => !helpers.some((helper) => helper.id === old.id)), ...helpers];
    this.changed(true);
  }

  /** The specialists for one part of the work. */
  crew(task: CrewTask): TeamHelper[] {
    return this.state.helpers.filter((helper) => helper.task === task);
  }

  /** The same specialists at the beginning of their work, also when they were interrupted before. */
  freshCrew(task: CrewTask): TeamHelper[] {
    const crew = this.crew(task);
    for (const helper of crew) Object.assign(helper, { status: 'waiting', progress: 0, activity: '', sources: [], result: undefined });
    return crew;
  }

  helper(id: string, patch: Partial<Omit<TeamHelper, 'id' | 'agent'>>): void {
    const helper = this.state.helpers.find((item) => item.id === id);
    if (helper) Object.assign(helper, patch);
  }

  /** Average progress of the specialists for one part of the work, 0-100. */
  crewProgress(task: CrewTask): number {
    const own = this.crew(task);
    return own.length ? own.reduce((sum, helper) => sum + helper.progress, 0) / own.length : 0;
  }

  log(agent: TeamAgentId, text: string, helper?: string): void {
    this.state.log.push({ at: new Date().toISOString(), agent, ...(helper ? { helper } : {}), text: text.slice(0, 400) });
    if (this.state.log.length > MAX_LOG) this.state.log.splice(0, this.state.log.length - MAX_LOG);
  }

  handoff(from: TeamAgentId, to: TeamAgentId, text: string): void {
    this.state.handoff = { id: randomUUID(), from, to, text: text.slice(0, 300), at: new Date().toISOString() };
    this.log(from, `Handed over to ${to}: ${text}`);
    this.changed(true);
  }
}
