/**
 * The parts into which the team divides a project, read from the state of the task. Every part has
 * one person who does it, so the user sees who does what, in which order, and what came out of it.
 */
import {
  isFinished, TEAM_PHASES,
  type CrewTask, type TeamAgentId, type TeamHelper, type TeamPhaseId, type TeamPhaseState, type TeamRunSnapshot, type TeamWorkStatus,
} from './types';

export interface ProjectPart {
  /** 2.3 is the third part of the second step. */
  number: string;
  title: string;
  agent: TeamAgentId;
  /** The specialist who does this part. Without one, the agent does it. */
  helper: TeamHelper | null;
  status: TeamWorkStatus;
  /** 0-100, or 0 when nobody can tell how far it is. */
  progress: number;
  /** What happens now or what came out, in a few words. */
  note: string;
  /** What this part delivered. */
  result: string[];
}

export interface ProjectStep {
  id: TeamPhaseId;
  number: number;
  label: string;
  agent: TeamAgentId;
  status: TeamWorkStatus;
  progress: number;
  /** The groups follow each other. The parts of one group are done at the same time. */
  groups: ProjectPart[][];
}

type Part = Omit<ProjectPart, 'number'>;

const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
const isDone = (part: { status: TeamWorkStatus }) => part.status === 'done' || part.status === 'failed' || part.status === 'skipped';

/** Tasks from before the specialists came do not say what their helpers did. */
const OLD_TASK: Partial<Record<TeamAgentId, CrewTask>> = { SPY: 'research', EURO: 'design' };
const crew = (run: TeamRunSnapshot, task: CrewTask) => run.helpers.filter((helper) => (helper.task ?? OLD_TASK[helper.agent]) === task);

/** A part that a specialist does. */
function byPerson(helper: TeamHelper, result = helper.result ?? []): Part {
  const { job, agent, status, progress, activity } = helper;
  return { title: job, agent, helper, status, progress: status === 'done' ? 100 : progress, note: activity === job ? '' : activity, result };
}

/** A part that an agent does alone. It begins when everything before it is `ready`. */
function byAgent(phase: TeamPhaseState, title: string, facts: { agent?: TeamAgentId; ready: boolean; done?: boolean; note?: string; result?: string[] }): Part {
  const status = phase.status === 'done' || facts.done ? 'done' : facts.ready ? phase.status : 'waiting';
  return { title, agent: facts.agent ?? phase.agent, helper: null, status, progress: status === 'done' ? 100 : 0, note: facts.note ?? '', result: facts.result ?? [] };
}

const CALLED: Array<[CrewTask, string]> = [
  ['research', 'Research'], ['design', 'Comparing'], ['advice', 'Advice'], ['build', 'Writing'], ['review', 'Checking'], ['answer', 'Answer'],
];

function planParts(run: TeamRunSnapshot, phase: TeamPhaseState): Part[][] {
  const goals = run.requirements.map((item) => item.text);
  return [
    [byAgent(phase, 'Read the request and set the goals', { ready: true, done: goals.length > 0, note: goals.length ? counted(goals.length, 'goal') : '', result: goals })],
    [byAgent(phase, 'Call the right specialists', {
      ready: goals.length > 0,
      done: run.helpers.length > 0,
      note: run.helpers.length ? `${counted(run.helpers.length, 'specialist')} called` : '',
      result: CALLED.flatMap(([task, label]) => {
        const people = crew(run, task);
        return people.length ? [`${label}: ${people.map(({ name }) => name).join(', ')}`] : [];
      }),
    })],
  ];
}

function researchParts(run: TeamRunSnapshot): Part[][] {
  return [crew(run, 'research').map((helper) => byPerson(helper, run.findings.filter((item) => item.helperId === helper.id).map((item) => item.text)))];
}

function analysisParts(run: TeamRunSnapshot, phase: TeamPhaseState): Part[][] {
  const chosen = run.options.find((option) => option.id === run.chosenOptionId);
  const asking = run.status === 'needs_choice';
  const points = (total: number | null) => (total === null ? '' : `, ${total} of 100 points`);
  return [
    crew(run, 'design').map((helper) => byPerson(helper)),
    [byAgent(phase, 'Compare them and choose the best', {
      ready: run.options.length > 0,
      done: Boolean(chosen) && !asking,
      note: asking ? 'Waiting for your choice' : chosen ? `${chosen.name}${points(chosen.total)}` : '',
      result: run.options.map((option) => `${option.name}${points(option.total)}${option.reason ? `: ${option.reason}` : ''}`),
    })],
  ];
}

function buildParts(run: TeamRunSnapshot, phase: TeamPhaseState): Part[][] {
  const advice = crew(run, 'advice').map((helper) => byPerson(helper));
  const writing = run.files.map(({ path, purpose, status, bytes, helperId }): Part => {
    const helper = run.helpers.find((item) => item.id === helperId) ?? null;
    const size = bytes ? `${(bytes / 1024).toFixed(1)} KB` : '';
    return { title: path, agent: 'LEX', helper, status, progress: status === 'done' ? 100 : 0, note: status === 'working' ? `Writing${size ? `, ${size}` : ''}` : size, result: purpose ? [purpose] : [] };
  });
  return [
    advice,
    [byAgent(phase, 'Plan the files and how they fit together', {
      ready: advice.every(isDone), done: run.files.length > 0, note: run.files.length ? counted(run.files.length, 'file') : '',
      result: run.files.map(({ path, purpose }) => (purpose ? `${path}: ${purpose}` : path)),
    })],
    // One file after the other, because each has to fit the ones before it.
    ...(writing.length ? writing : crew(run, 'build').map((helper) => byPerson(helper))).map((part) => [part]),
    [byAgent(phase, 'Check that all files fit together', { ready: writing.length > 0 && writing.every(isDone) })],
  ];
}

function testParts(run: TeamRunSnapshot, phase: TeamPhaseState): Part[][] {
  const web = run.deliverable !== 'code';
  const problems = run.testRounds.map(({ checks }) => checks.filter((check) => check.status === 'failed' && check.severity === 'error').length);
  const [first] = run.testRounds;
  const last = problems.at(-1) ?? 0;
  const passed = first?.checks.filter((check) => check.status === 'passed').length ?? 0;
  const corrected = problems.length > 1 || last > 0;
  return [
    [
      byAgent(phase, web ? 'Use the result like a visitor' : 'Read the code against every goal', {
        ready: true, done: Boolean(first),
        note: first ? `${passed} of ${counted(first.checks.length, 'check')} passed` : '',
        result: first?.checks.filter((check) => check.source !== 'code' || check.status === 'failed').slice(0, 14)
          .map((check) => `${check.title}: ${check.status === 'passed' ? 'works' : check.status === 'failed' ? check.detail || 'did not work' : 'not tested'}`),
      }),
      ...crew(run, 'review').map((helper) => byPerson(helper)),
    ],
    corrected ? [byAgent(phase, 'Correct what was found and test again', {
      agent: 'LEX', ready: true, done: last === 0,
      note: last ? `${counted(last, 'problem')} left` : `All correct after ${counted(problems.length - 1, 'correction')}`,
      result: problems.map((open, index) => `Test ${index + 1}: ${open ? counted(open, 'problem') : 'everything passed'}`),
    })] : [],
  ];
}

function answerParts(run: TeamRunSnapshot, phase: TeamPhaseState): Part[][] {
  const [writer] = crew(run, 'answer');
  return [[writer ? byPerson(writer) : byAgent(phase, 'Write the answer', { ready: phase.id === 'report' })]];
}

/** Nobody works on a task that has ended. What a stopped task has left out is still to be done, because it can be continued. */
function statusNow(run: TeamRunSnapshot, status: TeamWorkStatus): TeamWorkStatus {
  if (status === 'working' && isFinished(run.status)) return 'failed';
  return status === 'skipped' && run.status !== 'completed' ? 'waiting' : status;
}

/** Every step of a project with its parts, in the order in which they are done. */
export function projectSteps(run: TeamRunSnapshot): ProjectStep[] {
  return run.phases.map((phase, index) => {
    const groups = {
      plan: () => planParts(run, phase),
      research: () => researchParts(run),
      analysis: () => analysisParts(run, phase),
      build: () => buildParts(run, phase),
      test: () => testParts(run, phase),
      report: () => answerParts(run, phase),
    }[phase.id]();
    // An agent who works alone also does the plan and writes the answer.
    if (index === 0 && phase.id !== 'plan') groups.unshift(...planParts(run, phase));
    if (run.deliverable === 'answer' && phase.id !== 'report' && index === run.phases.length - 1) groups.push(...answerParts(run, phase));
    let place = 0;
    return {
      id: phase.id, number: index + 1, label: TEAM_PHASES[phase.id].label, agent: phase.agent, status: phase.status, progress: phase.progress,
      groups: groups.filter((group) => group.length > 0).map((group) => group.map((part) => ({
        ...part,
        number: `${index + 1}.${++place}`,
        status: statusNow(run, part.status),
      }))),
    };
  });
}

export function countParts(steps: ProjectStep[]): Record<'all' | 'done' | 'working' | 'failed' | 'open', number> {
  const parts = steps.flatMap((step) => step.groups.flat());
  const having = (status: TeamWorkStatus) => parts.filter((part) => part.status === status).length;
  return { all: parts.length, done: having('done'), working: having('working'), failed: having('failed'), open: having('waiting') };
}
