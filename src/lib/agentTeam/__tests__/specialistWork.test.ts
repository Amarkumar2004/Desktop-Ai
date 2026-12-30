import { describe, expect, it } from 'vitest';
import { agentsAtWork } from '../specialistWork';
import { TEAM_AGENT_IDS, type TeamAgentId, type TeamHelper, type TeamRunSummary, type TeamWorkStatus } from '../types';

const AT = '2026-12-30T10:00:00.000Z';
const helper = (name: string, agent: TeamAgentId, status: TeamWorkStatus = 'working'): TeamHelper => ({
  id: name, agent, name, job: '', status, progress: 0, activity: '', sources: [], specialist: `person-${name}`, role: 'Expert',
});

/** A running task. The named agents work, each at what is said. */
function run(working: Partial<Record<TeamAgentId, string>>, more: Partial<TeamRunSummary> = {}): TeamRunSummary {
  return {
    taskId: 't', runId: 'r', title: 'Flower shop', assignedAgent: 'SUSI', deliverable: 'website', status: 'running', progress: 10, phases: [],
    agents: Object.fromEntries(TEAM_AGENT_IDS.map((id) => [id, {
      id, status: working[id] === undefined ? 'idle' : 'working', progress: 0, activity: working[id] ?? '', place: 'desk', updatedAt: AT,
    }])) as TeamRunSummary['agents'],
    helpers: [], verdict: null, handoff: null, browserJob: null, fileVersion: 0, aiCalls: 0, error: null, createdAt: AT, startedAt: AT, updatedAt: AT, finishedAt: null, ...more,
  };
}
const names = (people: TeamHelper[] = []) => people.map(({ name }) => name);

describe('which agents are at work', () => {
  it('tells what each working agent does and who works for it at this moment', () => {
    const work = agentsAtWork([run({ SPY: 'Reading bbc.com' }, {
      helpers: [helper('Farah', 'SPY'), helper('Neha', 'SPY', 'done'), helper('Priya', 'EURO', 'waiting')],
    })]);
    expect(Object.keys(work)).toEqual(['SPY']);
    expect(work.SPY).toMatchObject({ title: 'Flower shop', activity: 'Reading bbc.com' });
    expect(names(work.SPY?.people)).toEqual(['Farah']);
  });

  it('counts an agent whose specialists work while it waits for them', () => {
    const work = agentsAtWork([run({}, { helpers: [helper('Kavya', 'LEX')] })]);
    expect(Object.keys(work)).toEqual(['LEX']);
    expect(names(work.LEX?.people)).toEqual(['Kavya']);
  });

  it('shows nobody any more when a task has ended', () => {
    for (const status of ['completed', 'failed', 'cancelled'] as const) {
      expect(agentsAtWork([run({ LEX: 'Writing index.html' }, { status, helpers: [helper('Kavya', 'LEX')] })])).toEqual({});
    }
  });

  it('takes the words of the newest task and shows nobody twice', () => {
    const work = agentsAtWork([
      run({ SPY: 'Reading bbc.com' }, { taskId: 'new', title: 'News', helpers: [helper('Farah', 'SPY')] }),
      run({ SPY: 'Reading dw.com' }, { taskId: 'old', helpers: [helper('Farah', 'SPY'), helper('Neha', 'SPY')] }),
    ]);
    expect(work.SPY).toMatchObject({ title: 'News', activity: 'Reading bbc.com' });
    expect(names(work.SPY?.people)).toEqual(['Farah', 'Neha']);
  });
});
