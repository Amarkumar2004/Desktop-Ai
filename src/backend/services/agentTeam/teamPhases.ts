/** What each agent does in its phase. The engine decides when, this file decides how. */
import {
  scoreTotal, type BrowserTest, type DesignOption, type ProjectFile, type TeamAgentId, type TeamCheck,
  type TeamFinding, type TeamPhaseId, type TeamPlace, type TeamSource, type TestScreen,
} from '@/lib/agentTeam/types';
import { checkProjectFiles } from './projectChecks';
import {
  MAX_FILE_CHARS, cleanProjectPath, fileType, looksCutOff, parseSingleFile, readCorrection, runsInBrowser, type MissedChange,
} from './projectFiles';
import { readablePalette } from './readableColors';
import type { RunBoard } from './runBoard';
import type { TeamAi } from './teamAi';
import {
  ANSWER_ANGLES, DESIGN_ANGLES, analystPrompt, answerPrompt, blueprintPrompt, blueprintSchema, continuePrompt,
  filePrompt, findingsSchema, fixPrompt, judgePrompt, judgeSchema, optionSchema, planPrompt,
  planSchema, reviewPrompt, reviewSchema, scoutPrompt, screensPrompt, screensSchema, testsPrompt, testsSchema,
  wrongTests, type Blueprint, type BuildBrief, type FixJob,
} from './teamPrompts';
import { studyWebsites, tellingParts, type ResearchTools, type StudyResult } from './teamResearch';

export interface BrowserReport { checks: TeamCheck[]; screens: TestScreen[] }

export interface PhaseContext {
  board: RunBoard;
  ai: TeamAi;
  tools: ResearchTools;
  signal: AbortSignal;
  files: Map<string, string>;
  /** Text of the websites that were read, kept in memory only for the copy check. */
  studied: string[];
  /** Runs work at an agent's desk. Waits while that agent is busy with another task. */
  atDesk<T>(agent: TeamAgentId, work: () => Promise<T>): Promise<T>;
  /** Resolves with null when no SUSI window could run the page. */
  runInBrowser(tests: BrowserTest[], round: number): Promise<BrowserReport | null>;
  /** Stores the file contents. */
  saveFiles(): Promise<void>;
}

const SCOUTS = ['Nova', 'Iris', 'Kai'];
const ANALYSTS = ['Zara', 'Leo', 'Mira'];
const MAX_FIX_ROUNDS = 2;
const PAGES_PER_HELPER = 3;
const PAGES_PER_ANALYST = 2;
/** How much of a page a helper gets to read when it looks for facts. */
const FACTS_FROM_PAGE = 3_600;

const DEFAULT_RESEARCH = [
  { job: 'Similar websites', question: 'How do existing websites solve this, and what do they do well?', query: '', sites: [] },
  { job: 'Design and layout', question: 'Which layouts and visual ideas work best for this subject?', query: '', sites: [] },
  { job: 'Features people expect', question: 'Which features do people expect, and what usually annoys them?', query: '', sites: [] },
];

const count = (amount: number, one: string, many = `${one}s`) => `${amount} ${amount === 1 ? one : many}`;
const asFiles = (files: Map<string, string>): ProjectFile[] => [...files].map(([path, content]) => ({ path, content }));
const pageName = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

function waitNotice(ctx: PhaseContext, phase: TeamPhaseId, place: TeamPlace = 'desk') {
  return (reason: string) => ctx.board.work(phase, 0, reason, place);
}

function firstReason(results: PromiseSettledResult<unknown>[]): unknown {
  return results.find((result): result is PromiseRejectedResult => result.status === 'rejected')?.reason;
}

// ── Plan ───────────────────────────────────────────────

/** Every task starts with a plan. SUSI makes it for the team, or the agent makes it for its own task. */
export async function makePlan(ctx: PhaseContext, phase: TeamPhaseId): Promise<void> {
  const { board } = ctx;
  const { state, notes } = board;
  if (notes.goal) return;
  board.work(phase, phase === 'plan' ? 15 : 3, 'Reading the request and planning the work');
  const mustBuild = state.assignedAgent === 'LEX';
  const mustAnswer = state.assignedAgent === 'SPY' || state.assignedAgent === 'EURO';
  const plan = await ctx.ai.json({
    ...planPrompt(state.prompt, { mustBuild, mustAnswer }), signal: ctx.signal, onWait: waitNotice(ctx, phase),
  }, planSchema);

  if (notes.autoTitle) state.title = plan.title;
  state.deliverable = mustAnswer ? 'answer' : mustBuild && plan.deliverable === 'answer' ? 'web_tool' : plan.deliverable;
  state.requirements = plan.requirements.map((item, index) => ({ id: `R${index + 1}`, text: item.text, must: item.must }));
  notes.goal = plan.goal;
  notes.language = plan.language;
  notes.research = DEFAULT_RESEARCH.map((fallback, index) => plan.research[index] ?? { ...fallback, query: plan.title });
  board.log(TEAM_LEAD[phase], `${count(state.requirements.length, 'requirement')} set: ${state.requirements.map((item) => item.text).join(' / ')}`);
}

const TEAM_LEAD: Record<TeamPhaseId, TeamAgentId> = { plan: 'SUSI', research: 'SPY', analysis: 'EURO', build: 'LEX', test: 'SUSI', report: 'SUSI' };

// ── Websites ───────────────────────────────────────────

type HelperUpdate = Parameters<RunBoard['helper']>[1];

/** A helper opens the pages of one job. Its card and the log show each page as it is read. */
async function readWebsites(
  ctx: PhaseContext, agent: TeamAgentId, helper: { name: string }, index: number,
  options: { want: number; taken: Set<string>; upTo: number; update(patch: HelperUpdate): void },
): Promise<StudyResult> {
  const { board, signal } = ctx;
  const { state, notes } = board;
  const job = notes.research[index];
  const sources: TeamSource[] = [];
  options.update({ status: 'working', progress: 5, activity: 'Looking for websites' });
  const study = await studyWebsites({
    sites: job.sites, query: job.query || state.title, want: options.want, signal, taken: options.taken,
    onPage: (page, opened) => {
      sources.push(page);
      board.log(agent, `Read ${pageName(page.url)}`, helper.name);
      options.update({ progress: 5 + (opened / options.want) * (options.upTo - 5), activity: `Reading ${pageName(page.url)}`, sources: [...sources] });
    },
  }, ctx.tools);
  ctx.studied.push(...study.fullText);
  if (state.deliverable !== 'answer') return study;
  // A question is answered by what a page says, not by its first lines.
  const question = `${job.query} ${job.question} ${notes.goal}`;
  return { ...study, pages: study.pages.map((page, at) => ({ ...page, text: tellingParts(study.fullText[at], question, FACTS_FROM_PAGE) })) };
}

/** Turns the page numbers in a helper's reply into real sources. */
function withSources(helperId: string, items: Array<{ text: string; source: number | null }>, study: StudyResult): TeamFinding[] {
  const known = [
    ...study.pages.map((page) => ({ title: page.title || pageName(page.url), url: page.url, opened: true })),
    ...study.extra.map(({ title, url }) => ({ title, url, opened: false })),
  ];
  return items.map((item) => ({ helperId, text: item.text, source: item.source ? known[item.source - 1] ?? null : null }));
}

function noteSources(state: PhaseContext['board']['state']): void {
  const read = state.helpers.reduce((sum, helper) => sum + helper.sources.length, 0);
  state.researchNote = read
    ? `${count(read, 'website')} opened and read.`
    : `No website could be opened, so these points come from ${state.findings.some((item) => item.source) ? 'search summaries and ' : ''}the AI model's general knowledge.`;
}

// ── Research ───────────────────────────────────────────

/** `share` is how much of the phase belongs to the helpers. SPY needs the rest when it also writes the answer. */
export async function research(ctx: PhaseContext, share = 95): Promise<void> {
  const { board, signal } = ctx;
  const { state, notes } = board;
  const jobs = notes.research;
  const helpers = jobs.map((job, index) => ({ id: `scout-${index + 1}`, name: SCOUTS[index], job: job.job }));
  board.setHelpers('SPY', helpers);
  const start = board.phase('research')?.progress ?? 0;
  const show = () => {
    const opened = state.helpers.filter((helper) => helper.agent === 'SPY').reduce((sum, helper) => sum + helper.sources.length, 0);
    board.work('research', start + (board.helperProgress('SPY') / 100) * (share - start),
      opened ? `${count(helpers.length, 'helper')} at work, ${count(opened, 'website')} read so far` : `Sent ${count(helpers.length, 'helper')} to look at websites`, 'bookshelf');
  };
  show();

  const taken = new Set<string>();
  const results = await Promise.allSettled(jobs.map(async (job, index): Promise<TeamFinding[]> => {
    const { id, name } = helpers[index];
    const update = (patch: HelperUpdate) => { board.helper(id, patch); show(); };
    try {
      const study = await readWebsites(ctx, 'SPY', helpers[index], index, { want: PAGES_PER_HELPER, taken, upTo: 50, update });
      update({ progress: 60, activity: study.pages.length ? 'Comparing what was found' : 'No website could be opened, using general knowledge' });
      const reply = await ctx.ai.json({
        ...scoutPrompt({ name, job: job.job, question: job.question, goal: notes.goal, pages: study.pages, extra: study.extra, answer: state.deliverable === 'answer' }),
        signal, onWait: (reason) => update({ activity: reason }),
      }, findingsSchema);
      const findings = [
        ...withSources(id, reply.findings, study),
        ...reply.avoid.map((text) => ({ helperId: id, text: `Avoid: ${text}`, source: null })),
      ];
      update({ status: 'done', progress: 100, activity: `${count(findings.length, 'finding')} from ${count(study.pages.length, 'website')}` });
      return findings;
    } catch (error) {
      if (!signal.aborted) update({ status: 'failed', progress: 100, activity: error instanceof Error ? error.message : 'Could not finish' });
      throw error;
    }
  }));

  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  state.findings = results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
  if (!state.findings.length) throw firstReason(results) ?? new Error('The research brought no results.');
  noteSources(state);
}

// ── Analysis ───────────────────────────────────────────

export async function analyse(ctx: PhaseContext, share = 95): Promise<void> {
  const { board, signal } = ctx;
  const { state, notes } = board;
  const design = state.deliverable !== 'answer' && runsInBrowser(state.deliverable);
  const angles = design ? DESIGN_ANGLES : ANSWER_ANGLES;
  // Nobody has looked at websites when EURO got the task alone, so its helpers do that first.
  const alone = !design && !state.findings.length;
  const taken = new Set<string>();
  const helpers = angles.map((angle, index) => ({ id: `analyst-${index + 1}`, name: ANALYSTS[index], job: angle.title }));
  board.setHelpers('EURO', helpers);
  const start = board.phase('analysis')?.progress ?? 0;
  const show = () => board.work('analysis', start + (board.helperProgress('EURO') / 100) * (share * 0.75 - start),
    `${count(helpers.length, 'helper')} each work out a different ${design ? 'design' : 'answer'}`, 'whiteboard');
  show();

  const facts: TeamFinding[][] = angles.map(() => []);
  const results = await Promise.allSettled(angles.map(async (angle, index): Promise<DesignOption> => {
    const { id, name } = helpers[index];
    const update = (patch: HelperUpdate) => { board.helper(id, patch); show(); };
    try {
      const study = alone ? await readWebsites(ctx, 'EURO', helpers[index], index, { want: PAGES_PER_ANALYST, taken, upTo: 40, update }) : null;
      const from = study ? 45 : 15;
      update({ status: 'working', progress: from, activity: angle.brief });
      const { facts: found, ...draft } = await ctx.ai.json({
        ...analystPrompt({ name, angle, request: state.prompt, goal: notes.goal, language: notes.language, requirements: state.requirements, findings: state.findings, design, pages: study?.pages ?? [] }),
        signal, temperature: 0.9, onWait: (reason) => update({ activity: reason }),
        onText: (text) => { const progress = Math.min(90, from + text.length / 30); if (progress - (state.helpers.find((helper) => helper.id === id)?.progress ?? 0) >= 10) update({ progress }); },
      }, optionSchema);
      if (study) facts[index] = withSources(id, found, study);
      update({ status: 'done', progress: 100, activity: draft.name });
      return { ...draft, palette: draft.palette && readablePalette(draft.palette), id: 'ABC'[index], scores: null, total: null, reason: '' };
    } catch (error) {
      if (!signal.aborted) update({ status: 'failed', progress: 100, activity: error instanceof Error ? error.message : 'Could not finish' });
      throw error;
    }
  }));

  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  state.options = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
  if (!state.options.length) throw firstReason(results) ?? new Error('The analysis brought no results.');
  if (alone) {
    state.findings = facts.flat();
    noteSources(state);
  }

  if (state.options.length > 1) {
    board.work('analysis', share * 0.8, `Scoring ${count(state.options.length, design ? 'design' : 'answer')}`, 'whiteboard');
    const verdict = await ctx.ai.json({
      ...judgePrompt({ goal: notes.goal, requirements: state.requirements, options: state.options, design }),
      signal, temperature: 0.1, careful: true, onWait: waitNotice(ctx, 'analysis', 'whiteboard'),
    }, judgeSchema);
    for (const { option, reason, ...scores } of verdict.scores) {
      const target = state.options.find((item) => item.id === option.replace(/^option\s*/i, '').trim().toUpperCase());
      if (target) Object.assign(target, { scores, total: scoreTotal(scores), reason });
    }
    state.borrowedIdeas = verdict.borrow;
  }
  const best = [...state.options].sort((a, b) => (b.total ?? 0) - (a.total ?? 0) || (b.scores?.fit ?? 0) - (a.scores?.fit ?? 0))[0];
  state.chosenOptionId = best.id;
  board.log('EURO', state.options.length > 1
    ? `${best.name} is best with ${best.total ?? '-'}/100. ${best.reason}`
    : `Only one ${design ? 'design' : 'answer'} was finished: ${best.name}.`);
}

// ── Build ──────────────────────────────────────────────

function briefFor(ctx: PhaseContext): BuildBrief {
  const { state, notes } = ctx.board;
  return {
    title: state.title,
    request: state.prompt,
    goal: notes.goal,
    language: notes.language,
    deliverable: state.deliverable ?? 'web_tool',
    requirements: state.requirements,
    option: state.options.find((option) => option.id === state.chosenOptionId) ?? null,
    borrowed: state.borrowedIdeas,
    findings: state.findings,
  };
}

/** Keeps the plan inside what the preview and the tester can run, and puts the files in writing order. */
export function tidyBlueprint(blueprint: Blueprint, brief: Pick<BuildBrief, 'deliverable' | 'title'>): Blueprint {
  const files = blueprint.files.flatMap((file) => {
    const path = cleanProjectPath(file.path, brief.deliverable);
    return path ? [{ ...file, path }] : [];
  });
  if (!runsInBrowser(brief.deliverable)) {
    const unique = [...new Map(files.map((file) => [file.path, file])).values()].slice(0, 9);
    if (!unique.length) throw new Error('The AI model planned no usable files. Try again.');
    if (!unique.some((file) => /^readme\.md$/i.test(file.path))) unique.push({ path: 'README.md', purpose: 'What the project does and the exact commands to install and run it.' });
    return { ...blueprint, files: unique };
  }
  const purpose = (type: string) => files.filter((file) => fileType(file.path) === type).map((file) => file.purpose).join(' ');
  const pages = files.filter((file) => fileType(file.path) === 'html' && file.path !== 'index.html' && !file.path.includes('/'));
  return {
    ...blueprint,
    files: [
      { path: 'index.html', purpose: files.find((file) => file.path === 'index.html')?.purpose || `The main page of ${brief.title}.` },
      ...[...new Map(pages.map((file) => [file.path, file])).values()].slice(0, 4),
      { path: 'script.js', purpose: purpose('js') || 'Everything the pages do.' },
      { path: 'styles.css', purpose: purpose('css') || 'The complete design.' },
    ],
  };
}

const EXPECTED_CHARS: Record<string, number> = { html: 11_000, css: 13_000, js: 11_000, md: 2_500 };

/** Joins a file and its continuation, dropping words the model repeated at the seam. */
export function joinParts(first: string, rest: string): string {
  for (let size = Math.min(400, first.length, rest.length); size > 12; size--) {
    if (first.endsWith(rest.slice(0, size))) return first + rest.slice(size);
  }
  return first + rest;
}

async function writeFile(ctx: PhaseContext, brief: BuildBrief, blueprint: Blueprint, path: string, onProgress: (share: number, chars: number) => void): Promise<string> {
  const expected = EXPECTED_CHARS[fileType(path)] ?? 5_000;
  const ask = {
    signal: ctx.signal, careful: true, temperature: 0.5, onWait: waitNotice(ctx, 'build'),
  };
  const order = blueprint.files.map((file) => file.path);
  const done = asFiles(ctx.files).filter((file) => order.indexOf(file.path) < order.indexOf(path) || !order.includes(file.path));
  const reply = await ctx.ai.text({
    ...ask, ...filePrompt(brief, blueprint, path, done),
    onText: (text) => onProgress(Math.min(0.95, text.length / expected), text.length),
  });
  let content = parseSingleFile(reply.text, path, brief.deliverable);
  let open = reply.truncated || looksCutOff(path, content);
  for (let turn = 0; open && content && turn < 2; turn++) {
    const more = await ctx.ai.text({ ...ask, ...continuePrompt(path, content) });
    content = `${joinParts(content.trimEnd(), parseSingleFile(more.text, path, brief.deliverable).trimEnd())}\n`;
    open = more.truncated || looksCutOff(path, content);
  }
  if (!content.trim()) throw new Error(`${path} came back empty. Try again.`);
  return withHiddenRule(path, content.slice(0, MAX_FILE_CHARS));
}

/** Without this rule, "display: flex" on an element silently cancels its hidden attribute. */
export function withHiddenRule(path: string, content: string): string {
  if (fileType(path) !== 'css' || /\[hidden\][^{}]*\{[^}]*display\s*:\s*none/i.test(content)) return content;
  return `${content.trimEnd()}\n\n[hidden] {\n  display: none !important;\n}\n`;
}

function listFile(ctx: PhaseContext, path: string, content: string): void {
  const { state } = ctx.board;
  ctx.files.set(path, content);
  const info = state.files.find((file) => file.path === path);
  if (info) Object.assign(info, { status: 'done', bytes: Buffer.byteLength(content) });
  else state.files.push({ path, purpose: '', status: 'done', bytes: Buffer.byteLength(content) });
  state.fileVersion++;
}

export async function build(ctx: PhaseContext): Promise<void> {
  const { board } = ctx;
  const { state, notes } = board;
  const brief = briefFor(ctx);
  if (!notes.blueprint) {
    board.work('build', 5, 'Deciding the files and how they fit together');
    notes.blueprint = tidyBlueprint(await ctx.ai.json({
      ...blueprintPrompt(brief), signal: ctx.signal, careful: true, onWait: waitNotice(ctx, 'build'),
    }, blueprintSchema), brief);
  }
  const blueprint = notes.blueprint;
  // Files that were finished before an interruption are kept.
  state.files = blueprint.files.map(({ path, purpose }) => {
    const content = ctx.files.get(path);
    return { path, purpose, status: content ? 'done' : 'waiting', bytes: content ? Buffer.byteLength(content) : 0 };
  });

  const from = Math.max(12, board.phase('build')?.progress ?? 0);
  for (const [index, { path }] of blueprint.files.entries()) {
    if (ctx.files.has(path)) continue;
    const info = state.files.find((file) => file.path === path);
    if (info) info.status = 'working';
    const show = (share: number, chars: number) => {
      if (info) info.bytes = chars;
      board.work('build', from + ((index + share) / blueprint.files.length) * (92 - from), `Writing ${path}${chars ? ` (${(chars / 1024).toFixed(1)} KB)` : ''}`);
    };
    show(0, 0);
    const content = await writeFile(ctx, brief, blueprint, path, show);
    listFile(ctx, path, content);
    board.log('LEX', `Finished ${path} (${(Buffer.byteLength(content) / 1024).toFixed(1)} KB)`);
    board.changed(true);
    await ctx.saveFiles();
  }

  board.work('build', 93, 'Checking the code');
  const problems = checkProjectFiles(asFiles(ctx.files), { deliverable: state.deliverable, studiedText: ctx.studied })
    .filter((check) => check.status === 'failed' && check.severity === 'error');
  if (problems.length) await fix(ctx, { problems, tests: [] }, 'build');
}

/** LEX changes the finished files, or explains which test is wrong. */
export async function fix(ctx: PhaseContext, job: FixJob, phase: TeamPhaseId): Promise<{ changed: string[]; objections: Map<string, string> }> {
  const { board } = ctx;
  const brief = briefFor(ctx);
  const label = 'request' in job ? 'Making the change you asked for' : `Fixing ${count(job.problems.length, 'problem')}`;
  const startAt = phase === 'build' && !('request' in job) ? 94 : 10;
  const busy = (activity: string, progress: number) => {
    if (phase === 'build') board.work('build', progress, activity);
    else { board.setAgent('LEX', { status: 'working', activity, place: 'desk', progress }); board.changed(); }
  };
  busy(label, startAt);
  board.log('LEX', 'request' in job ? label : `${label}: ${job.problems.map((check) => `${check.title}: ${check.detail ?? 'did not work.'}`).join(' / ')}`);
  const changed = new Set<string>();
  const objections = new Map<string, string>();
  let missed: MissedChange[] | null = null;
  // An answer that does not fit the files gets a second chance.
  for (let attempt = 1; attempt <= 2; attempt++) {
    const reply = await ctx.ai.text({
      ...fixPrompt(brief, asFiles(ctx.files), job, missed), signal: ctx.signal, careful: true, temperature: 0.2,
      onWait: (wait) => busy(wait, 0),
      onText: (text) => busy(`${label} (${(text.length / 1024).toFixed(1)} KB)`, Math.min(90, startAt + text.length / 200)),
    });
    const correction = readCorrection(reply.text, ctx.files, brief.deliverable, reply.truncated);
    // The second answer only completes the first one. Small models like to rework the whole project here.
    const open: string[] | null = missed?.length && missed.every(({ path }) => ctx.files.has(path)) ? missed.map(({ path }) => path) : null;
    for (const { path, content } of correction.files) {
      if (open && !open.includes(path)) continue;
      listFile(ctx, path, runsInBrowser(brief.deliverable) ? withHiddenRule(path, content) : content);
      changed.add(path);
    }
    if (!('request' in job)) for (const [id, reason] of wrongTests(reply.text)) objections.set(id, reason);
    if (!correction.missed.length && (changed.size || objections.size)) break;
    missed = correction.missed;
  }
  const outcome = [
    changed.size ? `Changed ${[...changed].join(', ')}` : '',
    ...[...objections].map(([id, reason]) => `The test for ${id} is wrong: ${reason}`),
  ].filter(Boolean).join('. ') || 'Found nothing to change';
  board.log('LEX', outcome);
  if (phase !== 'build') board.setAgent('LEX', { status: 'done', activity: outcome, progress: 100 });
  board.changed(true);
  if (changed.size) await ctx.saveFiles();
  return { changed: [...changed], objections };
}

// ── Test ───────────────────────────────────────────────

/** Names in a test that do not exist anywhere in the code. */
export function unknownTargets(test: BrowserTest, files: Map<string, string>): string[] {
  const code = [...files.values()].join('\n');
  const names = test.steps.flatMap((step) => (step.target ?? '').replace(/\[[^\]]*\]|:[\w-]+\([^)]*\)/g, ' ').match(/[#.][A-Za-z_][\w-]*/g) ?? []);
  return [...new Set(names)].filter((name) => !code.includes(name.slice(1)));
}

async function writeTests(ctx: PhaseContext, failed: TeamCheck[]): Promise<{ tests: BrowserTest[]; missing: string[] }> {
  const { state, notes } = ctx.board;
  const broken = new Set(failed.flatMap((check) => check.requirementId ?? []));
  const requirements = notes.tests.length ? state.requirements.filter((item) => broken.has(item.id) || !notes.tests.some((test) => test.requirementId === item.id)) : state.requirements;
  if (!requirements.length) return { tests: notes.tests, missing: [] };
  const files = asFiles(ctx.files);
  const ask = async (note = '') => {
    const prompt = testsPrompt({ requirements, files, failed: failed.filter((check) => check.requirementId), previous: notes.tests });
    const reply = await ctx.ai.json({
      ...prompt, prompt: prompt.prompt + note, signal: ctx.signal, careful: true, temperature: 0.1, onWait: waitNotice(ctx, 'test', 'workbench'),
    }, testsSchema);
    return reply.tests.flatMap((test, index): BrowserTest[] => {
      const requirement = requirements.find((item) => item.id === test.requirement.toUpperCase()) ?? requirements[index];
      return requirement ? [{ id: `T-${requirement.id}`, requirementId: requirement.id, name: test.name, page: ctx.files.has(test.page) ? test.page : 'index.html', steps: test.steps }] : [];
    });
  };

  let written = await ask();
  const unknown = [...new Set(written.flatMap((test) => unknownTargets(test, ctx.files)))];
  if (unknown.length) {
    written = await ask(`\n\nThese names are not in the code: ${unknown.slice(0, 20).join(', ')}. Use only ids and classes that the code contains.`);
  }
  const usable = [...new Map(written.filter((test) => !unknownTargets(test, ctx.files).length && test.steps.some((step) => step.expect)).map((test) => [test.requirementId, test])).values()];
  const kept = notes.tests.filter((test) => !requirements.some((item) => item.id === test.requirementId));
  const tests = state.requirements.flatMap((item) => [...usable, ...kept].filter((test) => test.requirementId === item.id));
  return { tests, missing: requirements.filter((item) => !usable.some((test) => test.requirementId === item.id)).map((item) => item.id) };
}

/** Progress of the test phase, where `share` is how much of this round is done. */
export function testProgress(round: number, share: number): number {
  const [from, to] = [[5, 60], [65, 82], [85, 98]][round - 1] ?? [98, 99];
  return from + (to - from) * share;
}

const SCREENS_FINE = 'Every screen makes sense to a visitor';

/** SUSI reads what was on the screen after each test. Later rounds only ask whether a mistake is gone. */
async function readScreens(ctx: PhaseContext, tests: BrowserTest[], screens: TestScreen[], round: number): Promise<TeamCheck[]> {
  const { state, notes } = ctx.board;
  const earlier = state.testRounds.at(-1)?.checks.filter((check) => check.id.startsWith('screen-') && check.status === 'failed').map((check) => check.detail ?? check.title) ?? [];
  const fine: TeamCheck = { id: 'screen-0', title: SCREENS_FINE, source: 'page', status: 'passed', severity: 'error' };
  if (round > 1 && !earlier.length) return state.testRounds.some((item) => item.checks.some((check) => check.id.startsWith('screen-'))) ? [fine] : [];
  ctx.board.work('test', testProgress(round, 0.97), `Reading ${count(screens.length, 'screen')} like a visitor`, 'workbench');
  try {
    const { problems } = await ctx.ai.json({
      ...screensPrompt({ request: state.prompt, goal: notes.goal, requirements: state.requirements, tests, screens, earlier }),
      signal: ctx.signal, careful: true, temperature: 0.1, onWait: waitNotice(ctx, 'test', 'workbench'),
    }, screensSchema);
    return problems.length ? problems.map(({ screen, problem, expected }, index) => ({
      id: `screen-${index + 1}`, title: problem.length > 110 ? `${problem.slice(0, 107)}...` : problem, source: 'page', status: 'failed', severity: 'error',
      detail: `${problem} (${screen})${expected ? ` Expected: ${expected}` : ''}`,
    })) : [fine];
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    // The other results of this round still count.
    return [];
  }
}

async function testRound(ctx: PhaseContext, round: number, failed: TeamCheck[]): Promise<TeamCheck[]> {
  const { board } = ctx;
  const { state, notes } = board;
  board.work('test', testProgress(round, 0), failed.length ? 'Preparing to test again' : `Writing a test for each of the ${state.requirements.length} requirements`, 'workbench');
  const { tests, missing } = await writeTests(ctx, failed);
  notes.tests = tests;

  const checks = checkProjectFiles(asFiles(ctx.files), { deliverable: state.deliverable, studiedText: ctx.studied });
  board.work('test', testProgress(round, 0.3), 'Opening the project to use it like a visitor', 'workbench');
  const seen = await ctx.runInBrowser(tests, round);
  checks.push(...(seen?.checks ?? []));
  if (seen?.screens.length) checks.push(...await readScreens(ctx, tests, seen.screens, round));
  for (const requirement of state.requirements) {
    if (checks.some((check) => check.requirementId === requirement.id)) continue;
    checks.push({
      id: `requirement-${requirement.id}`, title: requirement.text, source: 'requirement', status: 'skipped', severity: 'warning', requirementId: requirement.id,
      detail: seen ? (missing.includes(requirement.id) ? 'SUSI could not write a working test for this. Please look at it yourself.' : 'This was not tested.')
        : 'Not tested, because no SUSI window was open to run the page.',
    });
  }
  state.testRounds.push({ round, usedInBrowser: Boolean(seen), checks, at: new Date().toISOString() });
  const problems = checks.filter((check) => check.status === 'failed' && check.severity === 'error');
  board.log('SUSI', problems.length
    ? `Test ${round}: ${count(problems.length, 'problem')} found: ${problems.map((check) => check.title).join(' / ')}`
    : `Test ${round}: ${checks.filter((check) => check.status === 'passed').length} checks passed${seen ? '' : ', but the page was not opened in a browser'}`);
  return checks;
}

/** Reads the code against the requirements when the project cannot run in a browser. */
async function reviewCode(ctx: PhaseContext): Promise<void> {
  const { board } = ctx;
  const { state } = board;
  await ctx.atDesk('SUSI', async () => {
    board.work('test', 20, 'Reading the code against every requirement', 'workbench');
    const checks = checkProjectFiles(asFiles(ctx.files), { deliverable: state.deliverable, studiedText: ctx.studied });
    const { reviews } = await ctx.ai.json({
      ...reviewPrompt(state.requirements, asFiles(ctx.files)), signal: ctx.signal, careful: true, temperature: 0.1, onWait: waitNotice(ctx, 'test', 'workbench'),
    }, reviewSchema);
    for (const requirement of state.requirements) {
      const review = reviews.find((item) => item.requirement.toUpperCase() === requirement.id);
      checks.push({
        id: `requirement-${requirement.id}`, title: requirement.text, source: 'requirement', requirementId: requirement.id,
        status: review ? (review.met ? 'passed' : 'failed') : 'skipped', severity: review && !review.met ? 'error' : 'warning',
        detail: review ? `Read in the code, not run. ${review.reason}` : 'This was not checked.',
      });
    }
    state.testRounds.push({ round: state.testRounds.length + 1, usedInBrowser: false, checks, at: new Date().toISOString() });
  });
}

export async function test(ctx: PhaseContext): Promise<void> {
  const { board } = ctx;
  const { state } = board;
  state.testRounds = [];
  const errors = (checks: TeamCheck[]) => checks.filter((check) => check.status === 'failed' && check.severity === 'error');

  if (!runsInBrowser(state.deliverable)) {
    await reviewCode(ctx);
    const broken = errors(state.testRounds[0].checks);
    if (broken.length) {
      board.handoff('SUSI', 'LEX', `${count(broken.length, 'point')} to correct`);
      await ctx.atDesk('LEX', () => fix(ctx, { problems: broken, tests: [] }, 'test'));
      await reviewCode(ctx);
    }
    state.verdict = errors(state.testRounds.at(-1)?.checks ?? []).length ? 'issues' : 'untested';
    return;
  }

  let failed: TeamCheck[] = [];
  let best: { files: Map<string, string>; problems: number } | null = null;
  for (let round = 1; round <= MAX_FIX_ROUNDS + 1; round++) {
    const checks = await ctx.atDesk('SUSI', () => testRound(ctx, round, failed));
    failed = errors(checks);
    if (!best || failed.length < best.problems) best = { files: new Map(ctx.files), problems: failed.length };
    if (!failed.length || round > MAX_FIX_ROUNDS) break;
    board.setAgent('SUSI', { status: 'waiting', activity: 'Waiting for the corrections', place: 'workbench' });
    board.handoff('SUSI', 'LEX', `${count(failed.length, 'problem')} to fix: ${failed.slice(0, 3).map((check) => check.title).join(', ')}`);
    const { changed, objections } = await ctx.atDesk('LEX', () => fix(ctx, { problems: failed, tests: board.notes.tests }, 'test'));
    if (!changed.length && !objections.size) break;
    // SUSI decides whether LEX is right, and writes the test again either way.
    failed = failed.map((check) => {
      const reason = objections.get(check.requirementId ?? '');
      return reason ? { ...check, detail: `${check.detail ?? ''} LEX says that this test is wrong: ${reason}` } : check;
    });
    board.handoff('LEX', 'SUSI', objections.size ? `Please look at the test for ${[...objections.keys()].join(' and ')} again` : 'Corrected. Please test again');
  }

  // A correction can break something else. The version with the fewest problems is the one that is kept.
  if (best && best.problems < failed.length) {
    for (const [path, content] of best.files) if (ctx.files.get(path) !== content) listFile(ctx, path, content);
    await ctx.saveFiles();
    board.log('SUSI', 'The last correction made things worse, so the better version was kept.');
    const kept = state.testRounds.find((item) => errors(item.checks).length === best?.problems);
    if (kept) state.testRounds.push({ ...kept, round: state.testRounds.length + 1, at: new Date().toISOString() });
  }
  const last = state.testRounds.at(-1);
  state.verdict = errors(last?.checks ?? []).length ? 'issues' : last?.usedInBrowser ? 'passed' : 'untested';
}

// ── Answer ─────────────────────────────────────────────

/** Writes the final text for a task where nothing is built. The text appears while it is written. */
export async function writeAnswer(ctx: PhaseContext, phase: TeamPhaseId, place: TeamPlace = 'desk'): Promise<void> {
  const { board } = ctx;
  const { state, notes } = board;
  const from = board.phase(phase)?.progress ?? 0;
  board.work(phase, from, 'Writing the answer', place);
  const reply = await ctx.ai.text({
    ...answerPrompt({
      request: state.prompt, goal: notes.goal, language: notes.language, requirements: state.requirements,
      findings: state.findings, options: state.options, chosen: state.options.find((option) => option.id === state.chosenOptionId) ?? null,
    }),
    signal: ctx.signal, careful: true, temperature: 0.4, onWait: waitNotice(ctx, phase, place),
    onText: (text) => { state.answer = text; board.work(phase, from + Math.min(1, text.length / 2_600) * (98 - from), 'Writing the answer', place); },
  });
  state.answer = reply.text.trim();
}
