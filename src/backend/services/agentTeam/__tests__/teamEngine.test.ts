import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { specialist } from '@/data/specialists';
import type { z } from 'zod';
import type { ApiCallerIdentity } from '@/lib/security/agentApiAuth';
import type { ProjectFile, TeamCheck, TeamRunSnapshot } from '@/lib/agentTeam/types';
import type { TeamAi, TeamAsk } from '../teamAi';
import { TeamEngine } from '../teamEngine';
import type { ResearchTools } from '../teamResearch';
import { officeOf, type StoredRun, type TeamStore } from '../teamStore';

const guest: ApiCallerIdentity = { type: 'desktop_session', id: 'desktop:one', supabaseCtx: null };
const guestAfterReload: ApiCallerIdentity = { type: 'desktop_session', id: 'desktop:two', supabaseCtx: null };
const stranger: ApiCallerIdentity = { type: 'supabase_user', id: 'user-9', supabaseCtx: null };

const HTML = '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Tasks</title><link rel="stylesheet" href="styles.css"><script src="script.js" defer></script></head><body><label for="task">Task</label><input id="task"><button id="add">Add</button><ul id="list"></ul></body></html>';
const JS = 'document.getElementById("add").addEventListener("click", () => { document.getElementById("list").textContent = document.getElementById("task").value; });';
const CSS = 'body { color: #111111; }';

type Replies = Partial<Record<'plan' | 'crew' | 'advice' | 'inspect' | 'scout' | 'analyst' | 'judge' | 'blueprint' | 'file' | 'fix' | 'tests' | 'answer' | 'review' | 'screens', (ask: TeamAsk) => unknown>>;

function kindOf(ask: TeamAsk): keyof Replies {
  if (/manager of a team/.test(ask.system)) return 'plan';
  if (/call the specialists/.test(ask.system)) return 'crew';
  if (/advise LEX/.test(ask.system)) return 'advice';
  if (/check a finished project for SUSI/.test(ask.system)) return 'inspect';
  if (/research helper of SPY/.test(ask.system)) return 'scout';
  if (/analysis helper of EURO/.test(ask.system)) return 'analyst';
  if (/careful analyst/.test(ask.system)) return 'judge';
  if (/decide the files/.test(ask.system)) return 'blueprint';
  if (/change only what is needed/.test(ask.system)) return 'fix';
  if (/eye for design/.test(ask.system)) return 'file';
  if (/cannot run in a browser/.test(ask.system)) return 'review';
  if (/read the screens/.test(ask.system)) return 'screens';
  if (/You are SUSI, the tester/.test(ask.system)) return 'tests';
  if (/final answer/.test(ask.system)) return 'answer';
  throw new Error(`Unknown request: ${ask.system}`);
}

const planReply = (deliverable = 'web_tool') => ({
  title: 'Task List', goal: 'A person keeps a list of tasks.', deliverable, language: 'English',
  requirements: [{ text: 'A task can be added.', must: true }, { text: 'The list shows the task.', must: true }],
  research: ['Similar websites', 'Design and layout', 'Features people expect'].map((job, index) => ({ job, question: `Question ${index}`, query: 'task list', sites: [`https://site${index}a.com`, `https://site${index}b.com`] })),
});

const defaults: Required<Replies> = {
  plan: () => planReply(),
  crew: () => ({ research: [], design: [], advice: [], build: [], review: [], answer: [] }),
  advice: () => ({ points: ['Give the task field the label "Task".'] }),
  inspect: () => ({ problems: [] }),
  scout: () => ({ findings: [{ text: 'Adding a task takes one step.', source: 1 }, { text: 'People like empty states.', source: 99 }], avoid: ['Too many menus'] }),
  analyst: (ask) => ({ name: /Bold/.test(ask.prompt) ? 'Big Paper' : /Simple/.test(ask.prompt) ? 'One Line' : 'Full Desk', idea: 'An idea', layout: ['Form: add a task'], features: ['Add'], strengths: ['Clear'], risks: ['None'], palette: { background: '#ffffff', surface: '#eeeeee', text: '#111111', accent: '#aa3300', muted: '#666666' }, fonts: { heading: 'Lora', body: 'Inter' } }),
  judge: () => ({ scores: [{ option: 'A', fit: 7, clarity: 7, simplicity: 9, originality: 4, reason: 'Plain' }, { option: 'B', fit: 9, clarity: 8, simplicity: 6, originality: 9, reason: 'Strong idea' }, { option: 'C', fit: 8, clarity: 6, simplicity: 4, originality: 5, reason: 'Heavy' }], borrow: ['Keyboard shortcut'] }),
  blueprint: () => ({ files: [{ path: 'index.html', purpose: 'Page' }, { path: 'css/main.css', purpose: 'Design' }, { path: 'app.js', purpose: 'Logic' }], ids: [{ id: 'add', use: 'Button' }], behaviour: ['Adds a task'], samples: [] }),
  file: (ask) => { const path = /NOW WRITE (\S+)/.exec(ask.prompt)?.[1] ?? ''; return `=== FILE: ${path} ===\n${path.endsWith('html') ? HTML : path.endsWith('js') ? JS : path.endsWith('css') ? CSS : '# Read me'}\n=== END FILE ===`; },
  fix: () => `=== FILE: script.js ===\n${JS}\n// corrected\n=== END FILE ===`,
  tests: (ask) => ({ tests: [...ask.prompt.split('THE PROJECT')[0].matchAll(/^(R\d+)/gm)].map(([, requirement]) => ({ requirement, name: `Proves ${requirement}`, page: 'index.html', steps: [{ do: 'click', target: '#add' }, { expect: 'text', target: '#list', value: 'Milk' }] })) }),
  answer: () => 'The answer is **yes**.',
  screens: () => ({ problems: [] }),
  review: () => ({ reviews: [{ requirement: 'R1', met: true, reason: 'main.py adds it' }, { requirement: 'R2', met: true, reason: 'main.py prints it' }] }),
};

function fakeAi(replies: Replies, seen: string[], manyAnswers = false) {
  return (_access: unknown, onCall: () => void): TeamAi => {
    const reply = async (ask: TeamAsk) => {
      if (ask.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      onCall();
      const kind = kindOf(ask);
      seen.push(kind);
      return (replies[kind] ?? defaults[kind])(ask);
    };
    return {
      manyAnswers: async () => manyAnswers,
      text: async (ask) => { const text = String(await reply(ask)); ask.onText?.(text); return { text, truncated: false }; },
      json: async <T,>(ask: TeamAsk, schema: z.ZodType<T>) => schema.parse(await reply(ask)),
    };
  };
}

function memoryStore() {
  const saved = new Map<string, StoredRun & { files: ProjectFile[] }>();
  const handoffs: string[] = [];
  const store: TeamStore = {
    claimTask: async (state, caller) => { const known = saved.get(state.taskId); return !known || officeOf(known.ownerId) === officeOf(caller.id); },
    open: async (state, notes, ownerId) => { saved.set(state.taskId, structuredClone({ state, notes, ownerId, updatedAt: new Date().toISOString(), files: [] })); return `run-${saved.size}`; },
    save: async (state, notes) => { const run = saved.get(state.taskId); if (run) Object.assign(run, structuredClone({ state, notes }), { updatedAt: new Date().toISOString() }); },
    saveFiles: async (taskId, files) => { const run = saved.get(taskId); if (run) run.files = structuredClone(files); },
    recordHandoff: async (_state, handoff) => { handoffs.push(`${handoff.from}>${handoff.to}`); },
    load: async (taskId, caller) => { const run = saved.get(taskId); return run && officeOf(run.ownerId) === officeOf(caller.id) ? structuredClone(run) : null; },
    list: async (caller) => [...saved.values()].filter((run) => officeOf(run.ownerId) === officeOf(caller.id)).map((run) => structuredClone(run)),
    remove: async (state) => { saved.delete(state.taskId); },
  };
  return { store, saved, handoffs };
}

const tools: ResearchTools = {
  readPage: async (url) => {
    if (url.includes('b.com')) throw new Error('HTTP 404');
    return { outline: { url, title: `Page of ${new URL(url).hostname}`, description: '', headings: ['Tasks'], navigation: [], buttons: [], colors: [], text: 'Tasks', wordCount: 40 }, fullText: 'plain page text' };
  },
  search: async () => [{ title: 'Found', url: 'https://found.org/', snippet: 'A search result' }],
};

const wait = async (check: () => boolean | undefined, ms = 3_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('Waited too long');
    await new Promise((resolve) => setTimeout(resolve, 4));
  }
};

function setup(replies: Replies = {}, extra: Partial<ConstructorParameters<typeof TeamEngine>[0]> = {}) {
  const seen: string[] = [];
  const memory = memoryStore();
  const engine = new TeamEngine({ createAi: fakeAi(replies, seen), tools, store: memory.store, claimMs: 60, leaseMs: 60, saveMs: 5, ...extra });
  return { engine, seen, ...memory };
}

/** Plays the SUSI window: claims every browser test and reports what `judge` says. */
function testerWindow(engine: TeamEngine, taskId: string, judge: (round: number, tests: Array<{ requirementId: string }>) => TeamCheck[]) {
  const rounds: number[] = [];
  const timer = setInterval(() => void (async () => {
    const state = await engine.get(taskId, guest).catch(() => null);
    const job = state?.browserJob;
    if (!job || job.claimed) return;
    const claimed = await engine.claimTest({ taskId, jobId: job.id, windowId: 'window-1', caller: guest });
    if (!claimed) return;
    rounds.push(job.round);
    engine.testing({ taskId, jobId: job.id, windowId: 'window-1', caller: guest, share: 0.5, label: 'Testing R1' });
    engine.finishTest({ taskId, jobId: job.id, windowId: 'window-1', caller: guest, checks: judge(job.round, claimed.tests), screens: [{ name: 'R1 after its test', text: 'Milk' }] });
  })(), 3);
  return { rounds, stop: () => clearInterval(timer) };
}

const HOUR = 3_600_000;
const workingTime = (state: TeamRunSnapshot) => Date.parse(state.finishedAt ?? '') - Date.parse(state.startedAt);

const passed = (tests: Array<{ requirementId: string }>): TeamCheck[] => tests.map(({ requirementId }) => ({ id: requirementId, title: `Test ${requirementId}`, source: 'requirement', status: 'passed', severity: 'error', requirementId }));

const stops: Array<() => void> = [];
beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { stops.splice(0).forEach((stop) => stop()); vi.restoreAllMocks(); vi.useRealTimers(); });

const start = (engine: TeamEngine, more: Partial<Parameters<TeamEngine['start']>[0]> = {}) =>
  engine.start({ taskId: 'task-1', prompt: 'Make a task list', agent: 'SUSI', access: {}, caller: guest, ...more });

describe('team engine', () => {
  it('takes one request through research, designs, code and a passed browser test', async () => {
    const { engine, saved, handoffs, seen } = setup();
    const state = await start(engine);
    const tester = testerWindow(engine, 'task-1', (_round, tests) => passed(tests));
    stops.push(tester.stop);
    const progress: number[] = [];
    await wait(() => { progress.push(state.progress); return state.status === 'completed' || state.status === 'failed'; });

    expect(state.error).toBeNull();
    expect(state).toMatchObject({ status: 'completed', progress: 100, verdict: 'passed', title: 'Task List', deliverable: 'web_tool' });
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(state.phases.every((phase) => phase.status === 'done' && phase.progress === 100)).toBe(true);
    // Three specialists research, three compare and three write a file each. A task list calls somebody who knows habits.
    expect(state.helpers.map((helper) => [helper.agent, helper.role, helper.job, helper.status])).toEqual([
      ['SPY', 'Trend Researcher', 'Similar websites', 'done'], ['SPY', 'UX Researcher', 'Design and layout', 'done'], ['SPY', 'Behavioral Nudge Engine', 'Features people expect', 'done'],
      ['EURO', 'UX Architect', 'Simple and fast', 'done'], ['EURO', 'Whimsy Injector', 'Bold and memorable', 'done'], ['EURO', 'Product Manager', 'Complete and helpful', 'done'],
      ['LEX', 'Frontend Developer', 'Writes the pages', 'done'], ['LEX', 'Senior Developer', 'Writes what the pages do', 'done'], ['LEX', 'UI Designer', 'Writes the look', 'done'],
    ]);
    expect(state.files.map((file) => file.helperId)).toEqual(['builder-1', 'builder-2', 'builder-3']);
    // With one free key, nobody costs an answer of its own.
    expect(seen).toEqual(['plan', 'scout', 'scout', 'scout', 'analyst', 'analyst', 'analyst', 'judge', 'blueprint', 'file', 'file', 'file', 'tests', 'screens']);
    // Only pages that were really opened count as sources.
    expect(state.helpers[0].sources[0]).toEqual({ title: 'Page of site0a.com', url: 'https://site0a.com/' });
    expect(state.findings.find((item) => item.text === 'People like empty states.')?.source).toBeNull();
    // B: 9*0.4 + 8*0.25 + 9*0.2 + 6*0.15 = 8.3, C: 8*0.4 + 6*0.25 + 5*0.2 + 4*0.15 = 6.3
    expect(state.options.map((option) => option.total)).toEqual([67, 83, 63]);
    expect(state.chosenOptionId).toBe('B');
    expect(state.files.map((file) => [file.path, file.status])).toEqual([['index.html', 'done'], ['script.js', 'done'], ['styles.css', 'done']]);
    expect((await engine.files('task-1', guest)).files.find((file) => file.path === 'script.js')?.content).toContain('addEventListener');
    expect(tester.rounds).toEqual([1]);
    expect(state.aiCalls).toBe(seen.length);
    await wait(() => saved.get('task-1')?.state.status === 'completed');
    expect(saved.get('task-1')?.files).toHaveLength(3);
    expect(handoffs.at(-1)).toBe('LEX>SUSI');
  });

  it('calls more specialists when the keys allow many answers, and uses what each one knows', async () => {
    const asked = new Map<string, TeamAsk[]>();
    const listen = (kind: 'scout' | 'advice' | 'file' | 'inspect' | 'blueprint', reply?: (ask: TeamAsk) => unknown) => ({ [kind]: (ask: TeamAsk) => { asked.set(kind, [...(asked.get(kind) ?? []), ask]); return (reply ?? defaults[kind])(ask); } });
    const choices: number[] = [];
    const line = 'document.getElementById("list").textContent = document.getElementById("task").value;';
    const replies: Replies = {
      crew: (ask) => {
        // The choice is made from people who fit the request, not from all 284.
        choices.push(ask.prompt.split('SPECIALISTS\n')[1].split('\n\n')[0].split('\n').length);
        return {
          research: [{ who: 'trend-researcher' }, { who: 'UX Researcher' }, { who: 'nobody-known' }, { who: 'psychologist', job: 'Why lists are abandoned', question: 'What makes people stop?', query: 'why people abandon lists' }],
          advice: [{ who: 'privacy-engineer', job: 'Where the tasks are kept' }, { who: 'privacy-engineer' }],
          build: [{ who: 'frontend-developer' }, { who: 'hospitality-guest-services' }, { who: 'ui-designer' }],
          review: [{ who: 'code-reviewer', job: 'Mistakes in the code' }],
        };
      },
      ...listen('scout'), ...listen('advice'), ...listen('blueprint'), ...listen('file'),
      ...listen('inspect', (ask) => ({
        problems: /Dhruv, Code Reviewer/.test(ask.system) ? [
          { file: 'script.js', code: `  ${line}`, problem: 'An empty task is added when the field is empty.', fix: 'Check the value first.' },
          { file: 'script.js', code: 'eval(userInput);', problem: 'Runs what the user types.', fix: 'Remove it.' },
        ] : [],
      })),
      fix: () => `=== FILE: script.js ===\n${JS.replace(line, `const task = document.getElementById("task").value.trim(); if (task) ${line.replace('document.getElementById("task").value', 'task')}`)}\n=== END FILE ===`,
    };
    const seen: string[] = [];
    const memory = memoryStore();
    const engine = new TeamEngine({ createAi: fakeAi(replies, seen, true), tools, store: memory.store, claimMs: 60, leaseMs: 60, saveMs: 5 });
    const state = await start(engine);
    const tester = testerWindow(engine, 'task-1', (_round, tests) => passed(tests));
    stops.push(tester.stop);
    await wait(() => state.status === 'completed' || state.status === 'failed');
    expect(state.error).toBeNull();

    expect(choices).toHaveLength(1);
    expect(choices[0]).toBeGreaterThan(20);
    expect(choices[0]).toBeLessThanOrEqual(48);
    const people = (task: string) => state.helpers.filter((helper) => helper.task === task);
    expect(['research', 'design', 'advice', 'build', 'review'].map((task) => people(task).length)).toEqual([5, 3, 4, 3, 3]);
    expect(new Set(state.helpers.map((helper) => helper.specialist)).size).toBe(18);
    expect(state.helpers.every((helper) => helper.status === 'done')).toBe(true);
    // The wishes of the AI count where they can be used. Whoever cannot write code writes no file.
    expect(people('research').map((helper) => helper.specialist)).toEqual(['trend-researcher', 'ux-researcher', 'feedback-synthesizer', 'psychologist', 'behavioral-nudge-engine']);
    expect(people('research')[3].job).toBe('Why lists are abandoned');
    expect(people('advice')[0]).toMatchObject({ specialist: 'privacy-engineer', job: 'Where the tasks are kept', result: ['Give the task field the label "Task".'] });
    expect(people('build').map((helper) => helper.specialist)).toEqual(['frontend-developer', 'senior-developer', 'ui-designer']);

    // Everybody works by the rules of the own profession, and LEX gets the advice.
    expect(asked.get('scout')?.every((ask) => ask.system.includes('HOW YOU WORK: '))).toBe(true);
    expect(asked.get('scout')?.some((ask) => ask.prompt.includes('What makes people stop?'))).toBe(true);
    expect(asked.get('blueprint')?.[0].prompt).toContain('- Privacy Engineer: Give the task field the label "Task".');
    expect(asked.get('file')?.map((ask) => /^You are (.+?), and write/.exec(ask.system)?.[1])).toEqual(['Kavya, Frontend Developer', 'Aditya, Senior Developer', 'Priya, UI Designer']);

    // A mistake with a line that is really there is corrected. One that was made up is left out.
    const first = state.testRounds[0].checks.filter((check) => check.id.startsWith('inspection-'));
    expect(first.map((check) => [check.status, check.title])).toEqual([
      ['failed', 'An empty task is added when the field is empty.'],
      ['passed', expect.stringContaining('found nothing to correct')], ['passed', expect.stringContaining('found nothing to correct')],
    ]);
    expect(tester.rounds).toEqual([1, 2]);
    expect(state.testRounds[1].checks.filter((check) => check.id.startsWith('inspection-')).every((check) => check.status === 'passed')).toBe(true);
    expect(state.verdict).toBe('passed');
    expect(seen.filter((kind) => kind === 'inspect')).toHaveLength(3);
    expect(state.aiCalls).toBe(seen.length);
  });

  it('keeps what a reviewer says as a hint when LEX sees no mistake there', async () => {
    const seen: string[] = [];
    const engine = new TeamEngine({
      createAi: fakeAi({
        inspect: (ask) => ({ problems: /Code Reviewer/.test(ask.system) ? [{ file: 'styles.css', code: CSS, problem: 'The text is too dark.', fix: '' }] : [] }),
        fix: () => 'Nothing has to change.',
      }, seen, true), tools, store: memoryStore().store, claimMs: 60, leaseMs: 60, saveMs: 5,
    });
    const state = await start(engine);
    const tester = testerWindow(engine, 'task-1', (_round, tests) => passed(tests));
    stops.push(tester.stop);
    await wait(() => state.status === 'completed');
    expect(state.testRounds.at(-1)?.checks.find((check) => check.title === 'The text is too dark.')).toMatchObject({ status: 'failed', severity: 'warning' });
    expect(state.verdict).toBe('passed');
    // A later change is tested by SUSI alone, because the reviewers have read the project already.
    seen.length = 0;
    await engine.retest({ taskId: 'task-1', access: {}, caller: guest });
    await wait(() => state.status === 'completed');
    expect(seen).not.toContain('inspect');
  });

  it('gives a task to one specialist, who writes the answer or the files', async () => {
    const systems: string[] = [];
    const { engine, seen } = setup({
      plan: (ask) => { systems.push(ask.prompt); return planReply(/website/.test(ask.prompt.split('Return this JSON')[0]) ? 'website' : 'answer'); },
      answer: (ask) => { systems.push(ask.system); return 'Use these words.'; },
      file: (ask) => { systems.push(ask.system); return defaults.file(ask); },
    });
    await expect(start(engine, { specialist: 'nobody' })).rejects.toThrow('does not exist');

    const answer = await start(engine, { taskId: 'task-asha', specialist: 'seo-specialist', prompt: 'Which words should my bakery use?' });
    expect(answer.phases.map((phase) => phase.id)).toEqual(['plan', 'research', 'report']);
    await wait(() => answer.status === 'completed');
    expect(systems[0]).toContain('The user asks Asha, SEO Specialist directly');
    expect(systems[1]).toMatch(/^You are Asha, SEO Specialist\. You write the final answer/);
    expect(answer).toMatchObject({ answer: 'Use these words.', specialist: 'seo-specialist', assignedAgent: 'SUSI' });
    expect(answer.helpers.map((helper) => [helper.task, helper.status])).toEqual([['research', 'done'], ['research', 'done'], ['research', 'done'], ['answer', 'done']]);
    expect(answer.helpers.at(-1)?.name).toBe('Asha');
    expect(seen).not.toContain('analyst');

    systems.length = 0;
    const site = await start(engine, { taskId: 'task-kavya', specialist: 'frontend-developer', prompt: 'Make a website for my bakery' });
    await wait(() => site.status === 'completed');
    expect(site.phases.map((phase) => phase.id)).toEqual(['plan', 'build', 'test']);
    expect(site.helpers.map((helper) => [helper.name, helper.job])).toEqual([['Kavya', 'Writes all files']]);
    expect(systems.slice(1).every((system) => system.startsWith('You are Kavya, Frontend Developer, and write this file for LEX'))).toBe(true);

    // Somebody who writes no code decides what must be in it.
    const advised = await start(engine, { taskId: 'task-advice', specialist: 'seo-specialist', prompt: 'Make a website for my bakery' });
    await wait(() => advised.status === 'completed');
    expect(advised.helpers.map((helper) => [helper.task, helper.name])).toEqual([['advice', 'Asha'], ['build', 'Kavya'], ['build', 'Aditya'], ['build', 'Priya']]);
    expect(seen).toContain('advice');
  });

  it('lets LEX fix what the test finds and tests again', async () => {
    const { engine, seen } = setup();
    const state = await start(engine);
    const tester = testerWindow(engine, 'task-1', (round, tests) => round === 1
      ? [{ id: 'dead', title: 'Button "Add" does nothing', source: 'page', status: 'failed', severity: 'error', detail: 'Nothing changed after the click.' }, ...passed(tests)]
      : passed(tests));
    stops.push(tester.stop);
    await wait(() => state.status === 'completed');
    expect(tester.rounds).toEqual([1, 2]);
    expect(seen.filter((kind) => kind === 'fix')).toHaveLength(1);
    expect(state.verdict).toBe('passed');
    expect((await engine.files('task-1', guest)).files.find((file) => file.path === 'script.js')?.content).toContain('// corrected');
  });

  it('takes over changed lines, and asks LEX again when they do not fit', async () => {
    const asked: string[] = [];
    const line = JS.split('\n')[0];
    const { engine } = setup({
      fix: (ask) => {
        asked.push(ask.prompt);
        const change = (path: string, before: string, after: string) => `=== CHANGE: ${path} ===\n<<<<<<< SEARCH\n${before}\n=======\n${after}\n>>>>>>> REPLACE\n=== END CHANGE ===\n`;
        return asked.length === 1 ? change('script.js', 'const nowhere = 1;', line)
          : change('script.js', line, `${line}\n// corrected`) + change('styles.css', CSS, `${CSS} /* not asked for */`);
      },
    });
    const state = await start(engine);
    const tester = testerWindow(engine, 'task-1', (round, tests) => (round === 1 ? passed(tests).map((check) => ({ ...check, status: 'failed' as const })) : passed(tests)));
    stops.push(tester.stop);
    await wait(() => state.status === 'completed');
    expect(asked).toHaveLength(2);
    expect(asked[0]).not.toContain('YOUR LAST ANSWER');
    expect(asked[1]).toContain('- script.js: these lines are not in the file: const nowhere = 1;');
    const { files } = await engine.files('task-1', guest);
    expect(files.find((file) => file.path === 'script.js')?.content.startsWith(`${line}\n// corrected\n`)).toBe(true);
    // Only the part that was missing: the rest of the project was fine already.
    expect(files.some((file) => file.content.includes('not asked for'))).toBe(false);
    expect(tester.rounds).toEqual([1, 2]);
    expect(state.verdict).toBe('passed');
  });

  it('corrects its own test when LEX shows that the test is wrong', async () => {
    const asked: { fix: string[]; tests: string[] } = { fix: [], tests: [] };
    const { engine } = setup({
      fix: (ask) => { asked.fix.push(ask.prompt); return 'WRONG TEST R2: It looks for samples after a reset, but nobody asked for that.'; },
      tests: (ask) => { asked.tests.push(ask.prompt); return defaults.tests(ask); },
    });
    const state = await start(engine);
    const tester = testerWindow(engine, 'task-1', (round, tests) => passed(tests).map((check) => (round === 1 && check.requirementId === 'R2' ? { ...check, status: 'failed', detail: 'It shows nothing.' } : check)));
    stops.push(tester.stop);
    await wait(() => state.status === 'completed');
    // LEX sees what the test did, and what must not break.
    expect(asked.fix).toHaveLength(1);
    expect(asked.fix[0]).toContain('THE TESTS THAT FAILED. Each starts on a freshly opened page with nothing saved.\nR2: click #add; expect text #list "Milk"');
    expect(asked.fix[0]).toContain('THESE TESTS PASS AND MUST KEEP PASSING\nR1: click #add');
    // SUSI writes only the disputed test again, knowing the reason and the tests that pass.
    expect(asked.tests).toHaveLength(2);
    expect(asked.tests[1].split('THE PROJECT')[0]).not.toContain('R1');
    expect(asked.tests[1]).toContain('LEX says that this test is wrong: It looks for samples after a reset');
    expect(asked.tests[1]).toContain('YOUR NEW ONES MUST NOT CONTRADICT THEM\nR1: click #add');
    expect((await engine.files('task-1', guest)).files.find((file) => file.path === 'script.js')?.content).not.toContain('// corrected');
    expect(tester.rounds).toEqual([1, 2]);
    expect(state.testRounds[0].checks.find((check) => check.requirementId === 'R2')?.detail).toBe('It shows nothing.');
    expect(state.verdict).toBe('passed');
  });

  it('does not say that all checks passed while a hint is left', async () => {
    const { engine } = setup();
    const state = await start(engine);
    const tester = testerWindow(engine, 'task-1', (_round, tests) => [{ id: 'contrast', title: 'Text has good contrast', source: 'page', status: 'failed', severity: 'warning' }, ...passed(tests)]);
    stops.push(tester.stop);
    await wait(() => state.status === 'completed');
    expect(state.verdict).toBe('passed');
    expect(state.agents.SUSI.activity).toMatch(/^\d+ checks passed, 1 hint left$/);
  });

  it('fixes a mistake that only shows when the screen is read', async () => {
    const asked: string[] = [];
    const { engine } = setup({ screens: (ask) => { asked.push(ask.prompt); return { problems: asked.length === 1 ? [{ screen: 'R1 after its test', problem: 'It says "nothing here yet" above the entry.', expected: 'Only the entry' }] : [] }; } });
    const state = await start(engine);
    const tester = testerWindow(engine, 'task-1', (_round, tests) => passed(tests));
    stops.push(tester.stop);
    await wait(() => state.status === 'completed');
    expect(tester.rounds).toEqual([1, 2]);
    expect(state.testRounds[0].checks.find((check) => check.id === 'screen-1')).toMatchObject({ status: 'failed', severity: 'error' });
    expect(asked[0]).toContain('The visitor did: click #add');
    expect(asked[1]).toContain('Report only those of them that can still be seen');
    expect(state.verdict).toBe('passed');
  });

  it('gives details that the plan leaves out to the designers, the developer and the tester', async () => {
    const asked = new Map<string, string[]>();
    const listen = (kind: 'analyst' | 'blueprint' | 'file' | 'fix' | 'screens') => ({ [kind]: (ask: TeamAsk) => { asked.set(kind, [...(asked.get(kind) ?? []), ask.prompt]); return defaults[kind](ask); } });
    const { engine } = setup({ ...listen('analyst'), ...listen('blueprint'), ...listen('file'), ...listen('fix'), ...listen('screens') });
    const state = await start(engine, { prompt: 'Make a task list for Mehta Sweets in marigold yellow' });
    const tester = testerWindow(engine, 'task-1', (round, tests) => round === 1 ? [{ id: 'dead', title: 'Dead button', source: 'page', status: 'failed', severity: 'error' }, ...passed(tests)] : passed(tests));
    stops.push(tester.stop);
    await wait(() => state.status === 'completed');
    expect([...asked].map(([kind, prompts]) => [kind, prompts.length])).toEqual([['analyst', 3], ['blueprint', 1], ['file', 3], ['screens', 1], ['fix', 1]]);
    for (const prompt of [...asked.values()].flat()) expect(prompt).toContain('Mehta Sweets in marigold yellow');
  });

  it('tests a finished project later, when a window is open', async () => {
    const { engine, seen } = setup();
    const state = await start(engine);
    await wait(() => state.status === 'completed');
    expect(state.verdict).toBe('untested');
    const files = structuredClone((await engine.files('task-1', guest)).files);
    const written = seen.filter((kind) => kind === 'file').length;

    const tester = testerWindow(engine, 'task-1', (_round, tests) => passed(tests));
    stops.push(tester.stop);
    await engine.retest({ taskId: 'task-1', access: {}, caller: guestAfterReload });
    expect(state).toMatchObject({ status: 'running', verdict: null });
    expect(state.phases.find((phase) => phase.id === 'build')).toMatchObject({ status: 'done', progress: 100 });
    await wait(() => state.status === 'completed');
    expect(state.verdict).toBe('passed');
    expect((await engine.files('task-1', guest)).files).toEqual(files);
    expect(seen.filter((kind) => kind === 'file')).toHaveLength(written);
    await expect(engine.retest({ taskId: 'task-1', access: {}, caller: stranger })).rejects.toMatchObject({ status: 404 });
  });

  it('forgets a removed task, also while it is being worked on', async () => {
    const { engine, saved } = setup({ analyst: () => new Promise((resolve) => setTimeout(() => resolve(defaults.analyst({ system: '', prompt: '', signal: new AbortController().signal })), 40)) });
    const state = await start(engine);
    await wait(() => state.phases.find((phase) => phase.id === 'analysis')?.status === 'working');
    await expect(engine.remove('task-1', stranger)).rejects.toMatchObject({ status: 404 });
    await engine.remove('task-1', guest);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(saved.has('task-1')).toBe(false);
    expect(await engine.list(guest)).toEqual([]);
    await expect(engine.get('task-1', guest)).rejects.toMatchObject({ status: 404 });
  });

  it('never calls a project tested when no window could open it', async () => {
    const { engine } = setup();
    const state = await start(engine);
    await wait(() => state.status === 'completed');
    expect(state.verdict).toBe('untested');
    expect(state.testRounds[0].usedInBrowser).toBe(false);
    expect(state.testRounds[0].checks.filter((check) => check.source === 'requirement').every((check) => check.status === 'skipped')).toBe(true);
  });

  it('keeps the better version and reports open problems when fixing does not help', async () => {
    const { engine } = setup();
    const state = await start(engine);
    const problem = (id: string): TeamCheck => ({ id, title: `Problem ${id}`, source: 'page', status: 'failed', severity: 'error', detail: 'Broken' });
    const tester = testerWindow(engine, 'task-1', (round) => (round === 1 ? [problem('a')] : [problem('a'), problem('b')]));
    stops.push(tester.stop);
    await wait(() => state.status === 'completed');
    expect(state.verdict).toBe('issues');
    expect(state.testRounds.at(-1)?.checks.filter((check) => check.status === 'failed')).toHaveLength(1);
    expect((await engine.files('task-1', guest)).files.find((file) => file.path === 'script.js')?.content).not.toContain('// corrected');
  });

  it('sends research to SPY, a comparison to EURO and a short text straight to the department', async () => {
    const plan = { title: 'Tea', goal: 'Know it', deliverable: 'answer', language: 'English', department: 'Marketing', requirements: [{ text: 'The reasons' }], research: [] };
    const cases = [
      ['Do some research on tea shops', undefined, ['plan', 'research', 'report'], ['SUSI>SPY', 'SPY>SUSI']],
      ['Compare two tea shops', ['research'], ['plan', 'analysis', 'report'], ['SUSI>EURO', 'EURO>SUSI']],
      ['Write a message for my guests', [], ['plan', 'report'], []],
    ] as const;
    for (const [index, [prompt, steps, phases, handovers]] of cases.entries()) {
      const { engine, handoffs } = setup({ plan: () => ({ ...plan, steps }) });
      const state = await start(engine, { taskId: `task-${index}`, prompt });
      await wait(() => state.status === 'completed' && handoffs.length === handovers.length);
      expect(state.phases.map((phase) => phase.id), prompt).toEqual(phases);
      expect(handoffs, prompt).toEqual(handovers);
      expect(state.answer).toBe('The answer is **yes**.');
      const writer = state.helpers.find((helper) => helper.task === 'answer');
      expect(specialist(writer?.specialist)?.section, prompt).toBe('marketing');
      expect(state.helpers.filter((helper) => helper.status !== 'done'), prompt).toEqual([]);
    }
  });

  it('gives a task to one agent only', async () => {
    const { engine } = setup();
    const spy = await start(engine, { taskId: 'task-spy', agent: 'SPY', prompt: 'Which database fits?' });
    await wait(() => spy.status === 'completed');
    expect(spy.phases.map((phase) => phase.id)).toEqual(['research']);
    expect(spy).toMatchObject({ deliverable: 'answer', answer: 'The answer is **yes**.', files: [] });
    expect(spy.agents.SPY).toMatchObject({ status: 'done', progress: 100 });
    expect(spy.agents.LEX.status).toBe('idle');

    const euro = await start(engine, { taskId: 'task-euro', agent: 'EURO', prompt: 'Compare two plans' });
    await wait(() => euro.status === 'completed');
    expect(euro.phases.map((phase) => phase.id)).toEqual(['analysis']);
    expect(euro.options).toHaveLength(3);
    expect(euro.options[0]).not.toHaveProperty('facts');

    const lex = await start(engine, { taskId: 'task-lex', agent: 'LEX', prompt: 'Build a timer' });
    await wait(() => lex.status === 'completed');
    expect(lex.phases.map((phase) => phase.id)).toEqual(['build', 'test']);
    expect(lex.files).toHaveLength(3);
  });

  it('lets the helpers of EURO read different websites before they compare', async () => {
    const asked: Record<string, string> = {};
    const { engine } = setup({
      analyst: (ask) => {
        asked.analyst = ask.prompt;
        return { name: 'Plan A', idea: 'Take plan A', features: ['Cheap'], strengths: ['Price'], risks: ['Slow'], facts: [{ text: 'Plan A costs 5 a month.', source: 1 }, { text: 'Most people know plan B.', source: null }] };
      },
      judge: (ask) => { asked.judge = ask.prompt; return defaults.judge(ask); },
      answer: (ask) => { asked.answer = ask.prompt; return 'Plan A'; },
    }, { tools: { ...tools, readPage: (url, signal) => tools.readPage(url.replace('b.com', 'c.com'), signal) } });
    const euro = await start(engine, { taskId: 'task-euro', agent: 'EURO', prompt: 'Compare two plans' });
    await wait(() => euro.status === 'completed');

    const read = euro.helpers.flatMap((helper) => helper.sources.map((source) => new URL(source.url).hostname));
    // Three compare and one writes the answer, all at the desk of EURO.
    expect(euro.helpers.map((helper) => [helper.agent, helper.task])).toEqual([['EURO', 'design'], ['EURO', 'design'], ['EURO', 'design'], ['EURO', 'answer']]);
    expect(read).toHaveLength(6);
    expect(new Set(read).size).toBe(6);
    expect(euro.researchNote).toBe('6 websites opened and read.');
    expect(euro.findings.filter((finding) => finding.source?.opened)).toHaveLength(3);
    expect(asked.analyst).toContain('<pages>');
    expect(asked.answer).toContain(euro.findings[0].source?.url);
    // The numbers of the requirements are for the team only.
    for (const prompt of Object.values(asked)) expect(prompt).not.toMatch(/\bR1\b/);
  });

  it('answers a question without building anything', async () => {
    const { engine, seen } = setup({ plan: () => planReply('answer') });
    const state = await start(engine);
    await wait(() => state.status === 'completed');
    expect(state.phases.map((phase) => phase.id)).toEqual(['plan', 'research', 'analysis', 'report']);
    expect(state.answer).toBe('The answer is **yes**.');
    expect(seen).not.toContain('file');
  });

  it('shows a second task waiting while the agent is busy', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let plans = 0;
    const { engine } = setup({ plan: async () => { if (++plans === 1) await gate; return planReply('answer'); } });
    const first = await start(engine);
    const second = await start(engine, { taskId: 'task-2', prompt: 'Another one' });
    await wait(() => second.agents.SUSI.status === 'waiting' && second.agents.SUSI.activity !== '');
    expect(second.agents.SUSI.activity).toBe('Still busy with "Make a task list"');
    expect(engine.agentWork(guest).SUSI).toMatchObject({ taskId: 'task-1', status: 'working' });
    release();
    await wait(() => first.status === 'completed' && second.status === 'completed');
  });

  it('waits for the user to choose a design', async () => {
    const { engine } = setup();
    const state = await start(engine, { chooseDesign: true });
    await wait(() => state.status === 'needs_choice');
    expect(state.files).toEqual([]);
    await expect(engine.choose({ taskId: 'task-1', optionId: 'Z', access: {}, caller: guest })).rejects.toThrow('does not exist');
    await engine.choose({ taskId: 'task-1', optionId: 'C', access: {}, caller: guest });
    await wait(() => state.status === 'completed');
    expect(state.chosenOptionId).toBe('C');
  });

  it('does not count the time in which the user thinks about the designs', async () => {
    const first = setup();
    const state = await start(first.engine, { chooseDesign: true });
    await wait(() => state.status === 'needs_choice' && first.saved.get('task-1')?.state.status === 'needs_choice');
    // The same task after a restart of the server.
    const second = new TeamEngine({ createAi: fakeAi({}, []), tools, store: { ...first.store, load: async () => structuredClone(asked) }, claimMs: 30, leaseMs: 30, saveMs: 5 });
    const asked = structuredClone(first.saved.get('task-1')!);
    asked.state.startedAt = new Date(Date.parse(asked.state.startedAt) - 60_000).toISOString();

    vi.setSystemTime(Date.now() + HOUR);
    await first.engine.choose({ taskId: 'task-1', optionId: 'C', access: {}, caller: guest });
    await wait(() => state.status === 'completed');
    expect(workingTime(state)).toBeLessThan(60_000);

    const again = await second.choose({ taskId: 'task-1', optionId: 'C', access: {}, caller: guest });
    await wait(() => again.status === 'completed');
    // The minute before the restart still counts.
    expect(workingTime(again)).toBeGreaterThanOrEqual(60_000);
    expect(workingTime(again)).toBeLessThan(120_000);
  });

  it('builds another design as a second task from the same research', async () => {
    const { engine, seen } = setup();
    const first = await start(engine);
    await wait(() => first.status === 'completed');
    seen.length = 0;
    const other = await engine.buildOption({ taskId: 'task-1', optionId: 'A', access: {}, caller: guest });
    await wait(() => other.status === 'completed');
    expect(other.taskId).not.toBe('task-1');
    expect(other.title).toBe('Task List (One Line)');
    expect(seen).not.toContain('scout');
    expect(first.chosenOptionId).toBe('B');
    // The research and the comparison were taken over, so they count as done.
    expect(other.agents.SPY).toMatchObject({ status: 'done', progress: 100, activity: '3 websites opened and read.' });
    expect(other.agents.EURO).toMatchObject({ status: 'done', progress: 100 });
  });

  it('changes a finished project on request and tests the change', async () => {
    const { engine, seen } = setup();
    const state = await start(engine);
    await wait(() => state.status === 'completed');
    seen.length = 0;
    // The user looks at the result for an hour before asking for a change.
    state.startedAt = new Date(Date.parse(state.startedAt) - HOUR).toISOString();
    state.finishedAt = new Date(Date.now() - HOUR).toISOString();
    await engine.revise({ taskId: 'task-1', request: 'Make the button green', access: {}, caller: guest });
    expect(state.status).toBe('running');
    // SUSI has planned, but its test is still to come.
    expect(state.agents.SUSI).toMatchObject({ status: 'waiting', progress: 20 });
    await wait(() => state.status === 'completed');
    expect(workingTime(state)).toBeLessThan(60_000);
    expect(state.requirements.at(-1)).toMatchObject({ id: 'R3', text: 'Change: Make the button green' });
    expect(seen).toEqual(['fix', 'tests']);
  });

  it('stops, and continues later without repeating finished work', async () => {
    let block = true;
    const { engine, seen } = setup({
      file: async (ask) => {
        if (block && /NOW WRITE styles\.css/.test(ask.prompt)) {
          await new Promise((_, reject) => ask.signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError'))));
        }
        return defaults.file(ask);
      },
    });
    const state = await start(engine);
    await wait(() => state.files.find((file) => file.path === 'styles.css')?.status === 'working');
    await engine.cancel('task-1', guest);
    await wait(() => state.status === 'cancelled');
    expect(engine.agentWork(guest).LEX).toBeNull();
    // Half a project cannot be changed, only continued.
    await expect(engine.revise({ taskId: 'task-1', request: 'Make it blue', access: {}, caller: guest })).rejects.toMatchObject({ status: 409 });
    block = false;
    seen.length = 0;
    await engine.resume({ taskId: 'task-1', access: {}, caller: guest });
    await wait(() => state.status === 'completed');
    expect(seen).toEqual(['file', 'tests']);
  });

  it('says what went wrong and can be tried again', async () => {
    let broken = true;
    const { engine } = setup({ judge: (ask) => { if (broken) throw new Error('The AI provider has reached its limit.'); return defaults.judge(ask); } });
    const state = await start(engine);
    await wait(() => state.status === 'failed');
    expect(state.error).toBe('The AI provider has reached its limit.');
    expect(state.agents.EURO.status).toBe('failed');
    broken = false;
    await engine.resume({ taskId: 'task-1', access: {}, caller: guest });
    await wait(() => state.status === 'completed');
  });

  it('keeps a task for the same computer after a page reload, but hides it from other accounts', async () => {
    const { engine } = setup();
    const state = await start(engine);
    await wait(() => state.status === 'completed');
    expect((await engine.get('task-1', guestAfterReload)).title).toBe('Task List');
    expect(await engine.list(guestAfterReload)).toHaveLength(1);
    await expect(engine.get('task-1', stranger)).rejects.toThrow('not found');
    expect(await engine.list(stranger)).toEqual([]);
    await expect(engine.cancel('task-1', stranger)).rejects.toThrow('not found');
  });

  it('offers to continue a task that a restart interrupted', async () => {
    const first = setup({ blueprint: () => new Promise(() => {}) });
    await start(first.engine);
    await wait(() => first.saved.get('task-1')?.state.phases[3].status === 'working');
    // The same data, opened by a new process.
    const second = new TeamEngine({ createAi: fakeAi({}, []), tools, store: first.store, claimMs: 30, leaseMs: 30, saveMs: 5 });
    expect((await second.list(guest))[0]).toMatchObject({ status: 'failed' });
    const state = await second.get('task-1', guest);
    expect(state.error).toMatch(/interrupted/);
    await second.resume({ taskId: 'task-1', access: {}, caller: guest });
    await wait(() => state.status === 'completed');
    expect(state.files).toHaveLength(3);
  });

  it('gives the test to another window when the first one goes away', async () => {
    const { engine } = setup();
    const state: TeamRunSnapshot = await start(engine);
    await wait(() => Boolean(state.browserJob));
    const jobId = state.browserJob?.id ?? '';
    expect(await engine.claimTest({ taskId: 'task-1', jobId, windowId: 'window-a', caller: guest })).toMatchObject({ title: 'Task List' });
    expect(await engine.claimTest({ taskId: 'task-1', jobId, windowId: 'window-b', caller: guest })).toBeNull();
    await wait(() => state.browserJob?.claimed === false);
    expect(await engine.claimTest({ taskId: 'task-1', jobId, windowId: 'window-b', caller: guest })).not.toBeNull();
    expect(engine.finishTest({ taskId: 'task-1', jobId, windowId: 'window-a', caller: guest, checks: [], screens: [] })).toBe(false);
    // A page that closes hands the test back, so nobody waits for it. Only its own.
    expect(engine.leaveTest({ taskId: 'task-1', jobId, windowId: 'window-a', caller: guest })).toBe(false);
    expect(await engine.claimTest({ taskId: 'task-1', jobId, windowId: 'window-c', caller: guest })).toBeNull();
    expect(engine.leaveTest({ taskId: 'task-1', jobId, windowId: 'window-b', caller: guest })).toBe(true);
    expect(await engine.claimTest({ taskId: 'task-1', jobId, windowId: 'window-b', caller: guest })).not.toBeNull();
    expect(engine.finishTest({ taskId: 'task-1', jobId, windowId: 'window-b', caller: guest, checks: passed([{ requirementId: 'R1' }, { requirementId: 'R2' }]), screens: [] })).toBe(true);
    await wait(() => state.status === 'completed');
    expect(state.verdict).toBe('passed');
  });
});
