import { describe, expect, it } from 'vitest';
import { countParts, projectSteps } from '../parts';
import {
  TEAM_AGENT_IDS, TEAM_PHASES,
  type CrewTask, type DesignOption, type TeamAgentId, type TeamCheck, type TeamHelper, type TeamPhaseId, type TeamRunSnapshot, type TeamWorkStatus,
} from '../types';

const LEAD: Record<CrewTask, TeamAgentId> = { research: 'SPY', design: 'EURO', advice: 'LEX', build: 'LEX', review: 'SUSI', answer: 'SUSI' };
const helper = (task: CrewTask, number: number, status: TeamWorkStatus = 'waiting', more: Partial<TeamHelper> = {}): TeamHelper => ({
  id: `${task}-${number}`, agent: LEAD[task], name: `${task} ${number}`, job: `The ${task} job ${number}`, status, progress: status === 'done' ? 100 : 0,
  activity: '', sources: [], specialist: `person-${task}-${number}`, role: 'Expert', task, ...more,
});
const team = (sizes: Partial<Record<CrewTask, number>>, status: TeamWorkStatus = 'waiting') =>
  (Object.entries(sizes) as Array<[CrewTask, number]>).flatMap(([task, size]) => Array.from({ length: size }, (_, index) => helper(task, index + 1, status)));
const check = (status: TeamCheck['status'], severity: TeamCheck['severity'] = 'error'): TeamCheck => ({ id: 'c', title: 'A line is added', source: 'requirement', status, severity });

function run(phases: Partial<Record<TeamPhaseId, TeamWorkStatus>>, more: Partial<TeamRunSnapshot> = {}): TeamRunSnapshot {
  const at = '2026-12-28T10:00:00.000Z';
  return {
    kind: 'team-run', version: 1, taskId: 't', runId: null, title: 'Diary', prompt: 'A diary', assignedAgent: 'SUSI', deliverable: 'website', status: 'running', progress: 0,
    phases: (Object.entries(phases) as Array<[TeamPhaseId, TeamWorkStatus]>).map(([id, status]) => ({ id, agent: TEAM_PHASES[id].agent, status, progress: status === 'done' ? 100 : 0 })),
    agents: Object.fromEntries(TEAM_AGENT_IDS.map((id) => [id, { id, status: 'idle', progress: 0, activity: '', place: 'desk', updatedAt: at }])) as TeamRunSnapshot['agents'],
    helpers: [], requirements: [], findings: [], researchNote: null, options: [], chosenOptionId: null, borrowedIdeas: [], files: [], fileVersion: 0, testRounds: [],
    browserJob: null, verdict: null, answer: null, handoff: null, log: [], aiCalls: 0, error: null, createdAt: at, startedAt: at, updatedAt: at, finishedAt: null, ...more,
  };
}
const outline = (snapshot: TeamRunSnapshot) => projectSteps(snapshot).map((step) => step.groups.map((group) => group.map((part) => `${part.number} ${part.title} (${part.status})`)));
const goals = [{ id: 'R1', text: 'A line can be added', must: true }];
const waiting = { plan: 'waiting', research: 'waiting', analysis: 'waiting', build: 'waiting', test: 'waiting' } as const;

describe('the parts of a project', () => {
  it('shows the whole way before the first answer has come', () => {
    expect(outline(run({ ...waiting, plan: 'working' }))).toEqual([
      [['1.1 Read the request and set the goals (working)'], ['1.2 Call the right specialists (waiting)']],
      [],
      [['3.1 Compare them and choose the best (waiting)']],
      [['4.1 Plan the files and how they fit together (waiting)'], ['4.2 Check that all files fit together (waiting)']],
      [['5.1 Use the result like a visitor (waiting)']],
    ]);
  });

  it('gives every specialist a part, and puts together what is done at the same time', () => {
    const steps = projectSteps(run({ ...waiting, plan: 'done', research: 'working' }, {
      requirements: goals,
      helpers: team({ research: 5, design: 3, advice: 4, build: 3, review: 3 }),
    }));
    expect(steps.map((step) => step.groups.map((group) => group.length))).toEqual([[1, 1], [5], [3, 1], [4, 1, 1, 1, 1, 1], [4]]);
    expect(countParts(steps)).toEqual({ all: 24, done: 2, working: 0, failed: 0, open: 22 });
    expect(steps[0].groups[1][0]).toMatchObject({
      note: '18 specialists called',
      result: ['Research: research 1, research 2, research 3, research 4, research 5', 'Comparing: design 1, design 2, design 3', 'Advice: advice 1, advice 2, advice 3, advice 4', 'Writing: build 1, build 2, build 3', 'Checking: review 1, review 2, review 3'],
    });
    expect(steps[1].groups[0][4]).toMatchObject({ number: '2.5', title: 'The research job 5', agent: 'SPY', helper: { name: 'research 5' } });
  });

  it('says what came out of each part', () => {
    const option = (id: string, total: number): DesignOption => ({ id, name: `Design ${id}`, idea: '', layout: [], features: [], strengths: [], risks: [], palette: null, fonts: null, scores: null, total, reason: 'Clear.' });
    const steps = projectSteps(run({ plan: 'done', research: 'done', analysis: 'done', build: 'working', test: 'waiting' }, {
      requirements: goals,
      helpers: [helper('research', 1, 'done', { activity: '1 finding from 2 websites' }), helper('design', 1, 'done', { result: ['Ink on paper'] }), helper('advice', 1, 'done', { result: ['Show the date'] }), helper('build', 1, 'working', { progress: 40 })],
      findings: [{ helperId: 'research-1', text: 'One field is enough', source: null }, { helperId: 'research-2', text: 'From somebody else', source: null }],
      options: [option('A', 62), option('B', 81)], chosenOptionId: 'B',
      files: [{ path: 'index.html', purpose: 'The page', status: 'done', bytes: 2_048, helperId: 'build-1' }, { path: 'script.js', purpose: '', status: 'working', bytes: 512, helperId: 'build-1' }],
    }));
    const parts = new Map(steps.flatMap((step) => step.groups.flat()).map((part) => [part.number, part]));
    expect(parts.get('2.1')).toMatchObject({ note: '1 finding from 2 websites', result: ['One field is enough'] });
    expect(parts.get('3.2')).toMatchObject({ note: 'Design B, 81 of 100 points', result: ['Design A, 62 of 100 points: Clear.', 'Design B, 81 of 100 points: Clear.'] });
    expect(parts.get('4.1')?.result).toEqual(['Show the date']);
    expect(parts.get('4.2')).toMatchObject({ status: 'done', note: '2 files', result: ['index.html: The page', 'script.js'] });
    expect(parts.get('4.3')).toMatchObject({ title: 'index.html', status: 'done', note: '2.0 KB', helper: { name: 'build 1' } });
    expect(parts.get('4.4')).toMatchObject({ title: 'script.js', status: 'working', note: 'Writing, 0.5 KB' });
    expect(parts.get('4.5')?.status).toBe('waiting');
  });

  it('adds a part for the corrections only when something had to be corrected', () => {
    const tested = (...rounds: TeamCheck[][]) => projectSteps(run({ test: 'done' }, {
      requirements: goals, status: 'completed',
      testRounds: rounds.map((checks, index) => ({ round: index + 1, usedInBrowser: true, checks, at: '' })),
    }))[0].groups.flat().slice(2);
    expect(tested([check('passed'), check('failed', 'warning')])).toMatchObject([{ note: '1 of 2 checks passed' }]);
    expect(tested([check('failed'), check('passed')], [check('passed')])).toMatchObject([{ note: '1 of 2 checks passed' }, { agent: 'LEX', status: 'done', note: 'All correct after 1 correction', result: ['Test 1: 1 problem', 'Test 2: everything passed'] }]);
    expect(tested([check('failed')])[1]).toMatchObject({ note: '1 problem left' });
  });

  it('lets one agent alone plan, work and write the answer', () => {
    expect(outline(run({ research: 'working' }, { assignedAgent: 'SPY', deliverable: 'answer', requirements: goals, helpers: team({ research: 2, answer: 1 }) }))).toEqual([[
      ['1.1 Read the request and set the goals (done)'], ['1.2 Call the right specialists (done)'],
      ['1.3 The research job 1 (waiting)', '1.4 The research job 2 (waiting)'], ['1.5 The answer job 1 (waiting)'],
    ]]);
  });

  it('shows tasks from before the specialists, and nobody at work after the end', () => {
    const old = [{ ...helper('research', 1, 'working'), task: undefined, specialist: undefined, role: undefined }];
    expect(outline(run({ research: 'failed' }, { status: 'cancelled', requirements: goals, helpers: old }))[0][2]).toEqual(['1.3 The research job 1 (failed)']);
    // A stopped task can be continued, so what it has left out is still open.
    const helpers = team({ research: 2 }, 'skipped');
    expect(countParts(projectSteps(run({ research: 'failed' }, { status: 'cancelled', requirements: goals, helpers })))).toEqual({ all: 4, done: 2, working: 0, failed: 0, open: 2 });
    expect(countParts(projectSteps(run({ research: 'done' }, { status: 'completed', requirements: goals, helpers })))).toEqual({ all: 4, done: 2, working: 0, failed: 0, open: 0 });
  });
});
