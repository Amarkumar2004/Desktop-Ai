/** What each agent does in its phase. The engine decides when, this file decides how. */
import { SPECIALIST_SECTIONS, specialist } from '@/data/specialists';
import {
  scoreTotal, type BrowserTest, type DesignOption, type ProjectFile, type TeamAgentId, type TeamCheck,
  type TeamFinding, type TeamHelper, type TeamPhaseId, type TeamPlace, type TeamSource, type TeamTestRound, type TestScreen,
} from '@/lib/agentTeam/types';
import { callCrew } from './crew';
import { checkProjectFiles } from './projectChecks';
import {
  MAX_FILE_CHARS, cleanProjectPath, fileType, looksCutOff, parseSingleFile, readCorrection, runsInBrowser, type MissedChange,
} from './projectFiles';
import { readablePalette } from './readableColors';
import { answerLanguage, departmentOf, phasesAfterPlan, stepsOf } from './routing';
import type { RunBoard } from './runBoard';
import { SPECIALIST_RULES } from './specialistRules';
import type { TeamAi } from './teamAi';
import {
  ANSWER_ANGLES, DESIGN_ANGLES, advicePrompt, adviceSchema, analystPrompt, answerPrompt, blueprintPrompt, blueprintSchema, continuePrompt,
  filePrompt, findingsSchema, fixPrompt, inspectPrompt, inspectionSchema, judgePrompt, judgeSchema, optionSchema, planPrompt,
  planSchema, reviewPrompt, reviewSchema, scoutPrompt, screensPrompt, screensSchema, testsPrompt, testsSchema,
  wrongTests, type Blueprint, type BuildBrief, type FixJob, type Person,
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

type HelperUpdate = Parameters<RunBoard['helper']>[1];

const personOf = ({ name, role, specialist: id }: TeamHelper): Person => ({ name, role, rules: SPECIALIST_RULES[id ?? ''] });
const signature = (helper: TeamHelper) => (helper.role ? `${helper.name} (${helper.role})` : helper.name);

/** One specialist does a piece of work, and the card shows how it goes. */
async function atWork<T>(ctx: PhaseContext, helper: TeamHelper, show: () => void, work: (update: (patch: HelperUpdate) => void) => Promise<T>): Promise<T> {
  const update = (patch: HelperUpdate) => { ctx.board.helper(helper.id, patch); show(); };
  try {
    return await work(update);
  } catch (error) {
    if (!ctx.signal.aborted) update({ status: 'failed', progress: 100, activity: error instanceof Error ? error.message : 'Could not finish' });
    throw error;
  }
}

// ── Plan ───────────────────────────────────────────────

/** Every task starts with a plan, and with the people who fit it. SUSI makes it for the team, or the agent makes it for its own task. */
export async function makePlan(ctx: PhaseContext, phase: TeamPhaseId): Promise<void> {
  if (!ctx.board.notes.goal) await planWork(ctx, phase);
  await callCrew(ctx, phase);
}

async function planWork(ctx: PhaseContext, phase: TeamPhaseId): Promise<void> {
  const { board } = ctx;
  const { state, notes } = board;
  board.work(phase, phase === 'plan' ? 15 : 3, 'Reading the request and planning the work');
  const mustBuild = state.assignedAgent === 'LEX';
  const mustAnswer = state.assignedAgent === 'SPY' || state.assignedAgent === 'EURO';
  const plan = await ctx.ai.json({
    ...planPrompt(state.prompt, { mustBuild, mustAnswer, person: specialist(state.specialist) }), signal: ctx.signal, onWait: waitNotice(ctx, phase),
  }, planSchema);

  if (notes.autoTitle) state.title = plan.title;
  state.deliverable = mustAnswer ? 'answer' : mustBuild && plan.deliverable === 'answer' ? 'web_tool' : plan.deliverable;
  state.requirements = plan.requirements.map((item, index) => ({ id: `R${index + 1}`, text: item.text, must: item.must }));
  notes.goal = plan.goal;
  notes.language = state.deliverable === 'answer' ? answerLanguage(state.prompt, plan.language) : plan.language;
  notes.research = DEFAULT_RESEARCH.map((fallback, index) => plan.research[index] ?? { ...fallback, query: plan.title });
  notes.department = state.specialist ? null : departmentOf(state.prompt, plan.department);
  board.log(TEAM_LEAD[phase], `${count(state.requirements.length, 'requirement')} set: ${state.requirements.map((item) => item.text).join(' / ')}`);
  if (notes.department) board.log(TEAM_LEAD[phase], `This belongs to the department ${SPECIALIST_SECTIONS[notes.department]}.`);
  board.setPhases(phasesAfterPlan(state, stepsOf(state.prompt, plan.steps)));
}

const TEAM_LEAD: Record<TeamPhaseId, TeamAgentId> = { plan: 'SUSI', research: 'SPY', analysis: 'EURO', build: 'LEX', test: 'SUSI', report: 'SUSI' };

// ── Websites ───────────────────────────────────────────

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
  const helpers = board.freshCrew('research');
  const start = board.phase('research')?.progress ?? 0;
  const show = () => {
    const opened = helpers.reduce((sum, helper) => sum + helper.sources.length, 0);
    board.work('research', start + (board.crewProgress('research') / 100) * (share - start),
      opened ? `${count(helpers.length, 'specialist')} at work, ${count(opened, 'website')} read so far` : `Sent ${count(helpers.length, 'specialist')} to look at websites`, 'bookshelf');
  };
  show();

  const taken = new Set<string>();
  const results = await Promise.allSettled(helpers.map((helper, index) => atWork(ctx, helper, show, async (update): Promise<TeamFinding[]> => {
    const { job, question } = notes.research[index];
    const study = await readWebsites(ctx, 'SPY', helper, index, { want: PAGES_PER_HELPER, taken, upTo: 50, update });
    update({ progress: 60, activity: study.pages.length ? 'Comparing what was found' : 'No website could be opened, using general knowledge' });
    const reply = await ctx.ai.json({
      ...scoutPrompt({ person: personOf(helper), job, question, goal: notes.goal, pages: study.pages, extra: study.extra, answer: state.deliverable === 'answer' }),
      signal, onWait: (reason) => update({ activity: reason }),
    }, findingsSchema);
    const findings = [
      ...withSources(helper.id, reply.findings, study),
      ...reply.avoid.map((text) => ({ helperId: helper.id, text: `Avoid: ${text}`, source: null })),
    ];
    update({ status: 'done', progress: 100, activity: `${count(findings.length, 'finding')} from ${count(study.pages.length, 'website')}` });
    return findings;
  })));

  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  // What each one found out first comes first. Later steps use only the beginning of a long list.
  const found = results.map((result) => (result.status === 'fulfilled' ? result.value : []));
  state.findings = Array.from({ length: Math.max(...found.map((list) => list.length)) }, (_, at) => found.flatMap((list) => list[at] ?? [])).flat();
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
  const helpers = board.freshCrew('design');
  const start = board.phase('analysis')?.progress ?? 0;
  const show = () => board.work('analysis', start + (board.crewProgress('design') / 100) * (share * 0.75 - start),
    `${count(helpers.length, 'specialist')} each work out a different ${design ? 'design' : 'answer'}`, 'whiteboard');
  show();

  const facts: TeamFinding[][] = helpers.map(() => []);
  const results = await Promise.allSettled(helpers.map((helper, index) => atWork(ctx, helper, show, async (update): Promise<DesignOption> => {
    const angle = angles[index];
    const study = alone ? await readWebsites(ctx, 'EURO', helper, index, { want: PAGES_PER_ANALYST, taken, upTo: 40, update }) : null;
    const from = study ? 45 : 15;
    update({ status: 'working', progress: from, activity: angle.brief });
    const { facts: found, ...draft } = await ctx.ai.json({
      ...analystPrompt({ person: personOf(helper), angle, request: state.prompt, goal: notes.goal, language: notes.language, requirements: state.requirements, findings: state.findings, design, pages: study?.pages ?? [] }),
      signal, temperature: 0.9, onWait: (reason) => update({ activity: reason }),
      onText: (text) => { const progress = Math.min(90, from + text.length / 30); if (progress - helper.progress >= 10) update({ progress }); },
    }, optionSchema);
    if (study) facts[index] = withSources(helper.id, found, study);
    update({ status: 'done', progress: 100, activity: draft.name, result: [draft.idea] });
    return { ...draft, palette: draft.palette && readablePalette(draft.palette), id: 'ABC'[index], scores: null, total: null, reason: '' };
  })));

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
    advice: ctx.board.crew('advice').flatMap(({ role = '', result }) => (result ?? []).map((text) => ({ role, text }))),
  };
}

/** Specialists tell LEX what must not be missing in their field. The work goes on without those who cannot answer. */
async function takeAdvice(ctx: PhaseContext): Promise<void> {
  const { board, signal } = ctx;
  const advisers = board.crew('advice').filter((helper) => helper.status !== 'done');
  if (!advisers.length) return;
  const show = () => board.work('build', 2 + board.crewProgress('advice') * 0.05, `Asking ${count(advisers.length, 'specialist')} what must not be missing`);
  show();
  const brief = briefFor(ctx);
  await Promise.allSettled(advisers.map((helper) => atWork(ctx, helper, show, async (update) => {
    update({ status: 'working', progress: 20, activity: helper.job });
    const { points } = await ctx.ai.json({ ...advicePrompt(brief, personOf(helper), helper.job), signal, onWait: (reason) => update({ activity: reason }) }, adviceSchema);
    board.log('LEX', points.join(' / '), helper.name);
    update({ status: 'done', progress: 100, activity: `${count(points.length, 'point')} for LEX`, result: points });
  })));
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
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

async function writeFile(ctx: PhaseContext, brief: BuildBrief, blueprint: Blueprint, path: string, writer: TeamHelper | null, onProgress: (share: number, chars: number) => void): Promise<string> {
  const expected = EXPECTED_CHARS[fileType(path)] ?? 5_000;
  const ask = {
    signal: ctx.signal, careful: true, temperature: 0.5, onWait: waitNotice(ctx, 'build'),
  };
  const order = blueprint.files.map((file) => file.path);
  const done = asFiles(ctx.files).filter((file) => order.indexOf(file.path) < order.indexOf(path) || !order.includes(file.path));
  const reply = await ctx.ai.text({
    ...ask, ...filePrompt(brief, blueprint, path, done, writer && personOf(writer)),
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

/** Pages, behaviour and look have a specialist each. In other projects one writes the program and one the guide. */
function writerFor(ctx: PhaseContext, path: string): TeamHelper | null {
  const writers = ctx.board.crew('build');
  const place = runsInBrowser(ctx.board.state.deliverable) ? ['html', 'js', 'css'].indexOf(fileType(path)) : /\.md$/i.test(path) ? 1 : 0;
  return writers[place] ?? writers[0] ?? null;
}

export async function build(ctx: PhaseContext): Promise<void> {
  const { board } = ctx;
  const { state, notes } = board;
  if (!notes.blueprint) await takeAdvice(ctx);
  const brief = briefFor(ctx);
  if (!notes.blueprint) {
    board.work('build', 8, 'Deciding the files and how they fit together');
    notes.blueprint = tidyBlueprint(await ctx.ai.json({
      ...blueprintPrompt(brief), signal: ctx.signal, careful: true, onWait: waitNotice(ctx, 'build'),
    }, blueprintSchema), brief);
  }
  const blueprint = notes.blueprint;
  // Files that were finished before an interruption are kept.
  state.files = blueprint.files.map(({ path, purpose }) => {
    const content = ctx.files.get(path);
    return { path, purpose, status: content ? 'done' : 'waiting', bytes: content ? Buffer.byteLength(content) : 0, helperId: writerFor(ctx, path)?.id };
  });

  const from = Math.max(12, board.phase('build')?.progress ?? 0);
  for (const [index, { path }] of blueprint.files.entries()) {
    if (ctx.files.has(path)) continue;
    const info = state.files.find((file) => file.path === path);
    const writer = writerFor(ctx, path);
    const own = state.files.filter((file) => file.helperId === writer?.id);
    if (info) info.status = 'working';
    const show = (share: number, chars: number) => {
      const activity = `Writing ${path}${chars ? ` (${(chars / 1024).toFixed(1)} KB)` : ''}`;
      if (info) info.bytes = chars;
      if (writer) board.helper(writer.id, { status: 'working', activity, progress: Math.round(((own.filter((file) => file.status === 'done').length + share) / own.length) * 100) });
      board.work('build', from + ((index + share) / blueprint.files.length) * (92 - from), activity);
    };
    show(0, 0);
    const content = await writeFile(ctx, brief, blueprint, path, writer, show);
    listFile(ctx, path, content);
    board.log('LEX', `Finished ${path} (${(Buffer.byteLength(content) / 1024).toFixed(1)} KB)`, writer?.name);
    if (writer && own.every((file) => file.status === 'done')) {
      board.helper(writer.id, { status: 'done', progress: 100, activity: own.map((file) => file.path).join(', '), result: own.map((file) => `${file.path}: ${file.purpose}`) });
    }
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

const FIELD = /^<(input|textarea|select)\b|\bcontenteditable\b/i;

/** Steps that type into a heading or read the value of a list. They fail however good the page is. */
export function pointlessSteps(test: BrowserTest, files: Map<string, string>): BrowserTest['steps'] {
  const code = [...files.values()].join('\n');
  return test.steps.filter((step) => {
    if (step.do !== 'type' && step.expect !== 'value') return false;
    const [, kind, name] = /([#.])([A-Za-z_][\w-]*)\s*$/.exec(step.target ?? '') ?? [];
    if (!name) return false;
    const tags = code.match(new RegExp(`<[a-z][^<>]*\\s${kind === '#' ? 'id' : 'class'}\\s*=\\s*["']?[^"'<>]*(?<![\\w-])${name}(?![\\w-])[^<>]*`, 'gi'));
    return Boolean(tags) && !tags!.some((tag) => FIELD.test(tag));
  });
}

/** The rest of the test. What was typed nowhere cannot be expected either. */
export function withoutPointlessSteps(test: BrowserTest, files: Map<string, string>): BrowserTest {
  const pointless = pointlessSteps(test, files);
  const typed = pointless.flatMap(({ value }) => value?.trim().toLowerCase() || []);
  const waitsForIt = ({ expect, target = '', value = '' }: BrowserTest['steps'][number]) => Boolean(expect) && typed.some((text) => `${target} ${value}`.toLowerCase().includes(text));
  return pointless.length ? { ...test, steps: test.steps.filter((step) => !pointless.includes(step) && !waitsForIt(step)) } : test;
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
  const noFields = [...new Set(written.flatMap((test) => pointlessSteps(test, ctx.files).map((step) => step.target)))];
  if (unknown.length || noFields.length) {
    written = await ask(`\n\n${unknown.length ? `These names are not in the code: ${unknown.slice(0, 20).join(', ')}. Use only ids and classes that the code contains. ` : ''}${noFields.length ? `These are not fields: ${noFields.slice(0, 20).join(', ')}. Type only into fields, and ask only them for a value.` : ''}`);
  }
  written = written.map((test) => withoutPointlessSteps(test, ctx.files));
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

// ── Test: specialists read the code ────────────────────

interface Inspection { check: TeamCheck; path: string; code: string }

const INSPECTION = 'inspection-';
const isInspection = (check: TeamCheck) => check.id.startsWith(INSPECTION);
const withoutSpaces = (value: string) => value.replace(/\s+/g, '');

/** Finds the file that really contains this code. A model that quotes from memory gets nothing. */
export function quotedFile(files: Map<string, string>, path: string, code: string): string | null {
  const wanted = withoutSpaces(code);
  if (wanted.length < 6) return null;
  const has = ([, content]: [string, string]) => withoutSpaces(content).includes(wanted);
  const named = [...files].find(([name]) => name === path);
  return named && has(named) ? path : [...files].find(has)?.[0] ?? null;
}

/** The called reviewers read the finished code at the same time as SUSI tests it. Never throws. */
async function inspect(ctx: PhaseContext): Promise<Inspection[]> {
  const { board, signal } = ctx;
  const { state, notes } = board;
  if (notes.reviewed) return [];
  const files = asFiles(ctx.files);
  const seen = new Set<string>();
  const results = await Promise.allSettled(board.freshCrew('review').map((helper) => atWork(ctx, helper, () => board.changed(), async (update): Promise<Inspection[]> => {
    update({ status: 'working', progress: 20, activity: `Reading ${count(files.length, 'file')}: ${helper.job}` });
    const { problems } = await ctx.ai.json({
      ...inspectPrompt({ person: personOf(helper), job: helper.job, request: state.prompt, goal: notes.goal, requirements: state.requirements, files, browser: runsInBrowser(state.deliverable) }),
      signal, careful: true, temperature: 0.1, onWait: (reason) => update({ activity: reason }),
    }, inspectionSchema);
    const real = problems.flatMap((item) => {
      const path = quotedFile(ctx.files, item.file, item.code);
      const key = withoutSpaces(item.code);
      if (!path || seen.has(key)) return [];
      seen.add(key);
      return [{ ...item, path }];
    });
    update({ status: 'done', progress: 100, activity: real.length ? `Found ${count(real.length, 'mistake')}` : 'Found nothing to correct', result: real.map((item) => `${item.path}: ${item.problem}`) });
    if (!real.length) return [{ path: '', code: '', check: { id: `${INSPECTION}${helper.id}`, title: `${signature(helper)} read the code and found nothing to correct`, source: 'code', status: 'passed', severity: 'warning' } }];
    return real.map((item, index) => ({
      path: item.path, code: item.code,
      check: {
        id: `${INSPECTION}${helper.id}-${index + 1}`, title: item.problem.length > 110 ? `${item.problem.slice(0, 107)}...` : item.problem, source: 'code', status: 'failed', severity: 'error',
        detail: `${signature(helper)} found this in ${item.path}, at "${item.code.trim().slice(0, 160)}": ${item.problem}${item.fix ? ` ${item.fix}` : ''}`,
      },
    }));
  })));
  return results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
}

/** After a correction only the code can tell. What LEX left as it was stays as a hint, because nobody proved it. */
function inspectionsNow(found: Inspection[], files: Map<string, string>): TeamCheck[] {
  return found.map(({ check, path, code }) => (check.status === 'failed' && !quotedFile(files, path, code) ? { ...check, status: 'passed', detail: undefined } : { ...check, severity: 'warning' }));
}

async function testRound(ctx: PhaseContext, round: number, failed: TeamCheck[], inspected: Promise<TeamCheck[]>): Promise<TeamCheck[]> {
  const { board } = ctx;
  const { state, notes } = board;
  board.work('test', testProgress(round, 0), failed.length ? 'Preparing to test again' : `Writing a test for each of the ${state.requirements.length} requirements`, 'workbench');
  const { tests, missing } = await writeTests(ctx, failed);
  notes.tests = tests;

  const checks = checkProjectFiles(asFiles(ctx.files), { deliverable: state.deliverable, studiedText: ctx.studied });
  board.work('test', testProgress(round, 0.3), 'Opening the project to use it like a visitor', 'workbench');
  const seen = await ctx.runInBrowser(tests, round);
  checks.push(...(seen?.checks ?? []));
  // A test that did not fit the page is written anew when there is another round.
  notes.tests = tests.filter((test) => !checks.some((check) => check.requirementId === test.requirementId && check.status === 'skipped'));
  if (seen?.screens.length) checks.push(...await readScreens(ctx, tests, seen.screens, round));
  checks.push(...await inspected);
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
async function reviewCode(ctx: PhaseContext, inspected: Promise<TeamCheck[]>): Promise<void> {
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
    checks.push(...await inspected);
    state.testRounds.push({ round: state.testRounds.length + 1, usedInBrowser: false, checks, at: new Date().toISOString() });
  });
}

export async function test(ctx: PhaseContext): Promise<void> {
  const { board } = ctx;
  const { state } = board;
  state.testRounds = [];
  const errors = (checks: TeamCheck[]) => checks.filter((check) => check.status === 'failed' && check.severity === 'error');
  // What was seen in the running page weighs more than what somebody only read in the code.
  const weight = (checks: TeamCheck[]) => errors(checks).reduce((sum, check) => sum + (isInspection(check) ? 1 : 10), 0);
  let found: Inspection[] = [];
  const inspected = async (round: number) => {
    if (round > 1) return inspectionsNow(found, ctx.files);
    found = await inspect(ctx);
    return found.map(({ check }) => check);
  };
  const finish = (verdict: (last: TeamTestRound | undefined) => typeof state.verdict) => {
    const last = state.testRounds.at(-1);
    for (const check of last?.checks ?? []) if (isInspection(check)) check.severity = 'warning';
    state.verdict = errors(last?.checks ?? []).length ? 'issues' : verdict(last);
    board.notes.reviewed = true;
  };

  if (!runsInBrowser(state.deliverable)) {
    await reviewCode(ctx, inspected(1));
    const broken = errors(state.testRounds[0].checks);
    if (broken.length) {
      board.handoff('SUSI', 'LEX', `${count(broken.length, 'point')} to correct`);
      await ctx.atDesk('LEX', () => fix(ctx, { problems: broken, tests: [] }, 'test'));
      await reviewCode(ctx, inspected(2));
    }
    finish(() => 'untested');
    return;
  }

  let failed: TeamCheck[] = [];
  let best: { files: Map<string, string>; problems: number } | null = null;
  for (let round = 1; round <= MAX_FIX_ROUNDS + 1; round++) {
    const checks = await ctx.atDesk('SUSI', () => testRound(ctx, round, failed, inspected(round)));
    failed = errors(checks);
    if (!best || weight(checks) < best.problems) best = { files: new Map(ctx.files), problems: weight(checks) };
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
  if (best && best.problems < weight(state.testRounds.at(-1)?.checks ?? [])) {
    for (const [path, content] of best.files) if (ctx.files.get(path) !== content) listFile(ctx, path, content);
    await ctx.saveFiles();
    board.log('SUSI', 'The last correction made things worse, so the better version was kept.');
    const kept = state.testRounds.find((item) => weight(item.checks) === best?.problems);
    if (kept) state.testRounds.push({ ...kept, checks: kept.checks.map((check) => ({ ...check })), round: state.testRounds.length + 1, at: new Date().toISOString() });
  }
  finish((last) => (last?.usedInBrowser ? 'passed' : 'untested'));
}

// ── Answer ─────────────────────────────────────────────

/** Sources are links. A bare number such as [1] points to nothing. Code keeps its brackets. */
export const withoutLooseNumbers = (answer: string): string => answer.split(/(```[\s\S]*?```|`[^`]*`)/)
  .map((part, index) => (index % 2 ? part : part.replace(/(?:(?<=[.,;:!?)])| +)\[\d{1,2}(?:\s*[,-]\s*\d{1,2})*\](?!\()/g, ''))).join('');

/** Writes the final text for a task where nothing is built. The text appears while it is written. */
export async function writeAnswer(ctx: PhaseContext, phase: TeamPhaseId, place: TeamPlace = 'desk'): Promise<void> {
  const { board } = ctx;
  const { state, notes } = board;
  const from = board.phase(phase)?.progress ?? 0;
  const writer = board.freshCrew('answer')[0] ?? null;
  const show = (share: number) => {
    if (writer) board.helper(writer.id, { status: 'working', activity: 'Writing the answer', progress: Math.round(share * 95) });
    board.work(phase, from + share * (98 - from), 'Writing the answer', place);
  };
  show(0);
  const reply = await ctx.ai.text({
    ...answerPrompt({
      writer: writer && personOf(writer), request: state.prompt, goal: notes.goal, language: notes.language, requirements: state.requirements,
      findings: state.findings, options: state.options, chosen: state.options.find((option) => option.id === state.chosenOptionId) ?? null,
    }),
    signal: ctx.signal, careful: true, temperature: 0.4, onWait: waitNotice(ctx, phase, place),
    onText: (text) => { state.answer = text; show(Math.min(1, text.length / 2_600)); },
  });
  state.answer = withoutLooseNumbers(reply.text).trim();
  if (writer) board.helper(writer.id, { status: 'done', progress: 100, activity: 'The answer is written' });
}
