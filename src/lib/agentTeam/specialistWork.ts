import { isFinished, TEAM_AGENT_IDS, type TeamAgentId, type TeamHelper, type TeamRunSummary } from './types';

export interface AgentAtWork {
  /** The task, and what the agent does for it right now. */
  title: string;
  activity: string;
  /** The specialists who work for this agent at this moment. */
  people: TeamHelper[];
}
export type AgentsAtWork = Partial<Record<TeamAgentId, AgentAtWork>>;

/** Which of the four agents work at this moment, and who works for them. The newest task gives the words. */
export function agentsAtWork(runs: TeamRunSummary[]): AgentsAtWork {
  const work: AgentsAtWork = {};
  for (const { title, status, agents, helpers } of runs) {
    if (isFinished(status)) continue;
    for (const id of TEAM_AGENT_IDS) {
      const people = helpers.filter((helper) => helper.agent === id && helper.status === 'working');
      if (agents[id].status !== 'working' && !people.length) continue;
      const known = work[id] ??= { title, activity: agents[id].activity, people: [] };
      // Somebody who works for two tasks is still one person.
      known.people.push(...people.filter(({ name }) => !known.people.some((person) => person.name === name)));
    }
  }
  return work;
}

export interface SpecialistWork {
  taskId: string;
  title: string;
  activity: string;
}

/** What each called specialist does at this moment. */
export function specialistWork(runs: TeamRunSummary[]): Map<string, SpecialistWork> {
  const work = new Map<string, SpecialistWork>();
  for (const { taskId, title, status, helpers } of runs) {
    if (isFinished(status)) continue;
    for (const { specialist, status: state, activity } of helpers) {
      if (specialist && state === 'working') work.set(specialist, { taskId, title, activity });
    }
  }
  return work;
}
