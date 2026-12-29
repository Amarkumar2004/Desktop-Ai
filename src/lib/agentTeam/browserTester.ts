/**
 * SUSI's browser test. It opens the finished project in a sandboxed frame, looks at every page,
 * proves each requirement by using the page, presses the buttons and checks the phone width.
 */
import { buildPreview, type PreviewJob, type PreviewStorage } from './previewDocument';
import type { BrowserTest, ProjectFile, TeamCheck, TestScreen } from './types';

export interface TestStage {
  /** Puts the document into a new frame in place of the last one. */
  show(html: string, size: { width: number; height: number }): HTMLIFrameElement;
  onProgress(share: number, label: string): void;
  signal: AbortSignal;
}

interface FrameError { kind: 'script' | 'resource' | 'blocked' | 'console'; text: string; file: string; line: number }

interface PageFacts {
  empty: boolean;
  fields: string[];
  links: string[];
  images: string[];
  contrast: Array<{ text: string; ratio: number; large: boolean }>;
  buttons: Array<{ path: string; name: string; reacts: boolean | 'maybe' }>;
}

interface Visit {
  result: Record<string, unknown> | null;
  /** Everything that could be read on the page at the end. */
  screen: string;
  /** Parts that carry the hidden attribute and are shown anyway. */
  stuck: string[];
  errors: FrameError[];
  /** The page that was opened, for a button that leads to another page. */
  opened: string | null;
  missingPage: string | null;
}

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 780 };
const TOTAL_MS = 90_000;
const MAX_BUTTONS = 14;
const MAX_PAGE_CHANGES = 8;

function visit(files: ProjectFile[], stage: TestStage, input: { page: string; job: PreviewJob; size: { width: number; height: number }; limitMs: number; onStep?: (text: string) => void }): Promise<Visit> {
  return new Promise((resolve, reject) => {
    let storage: PreviewStorage;
    let errors: FrameError[];
    let address: { page: string; search: string; hash: string };
    let job: PreviewJob;
    let changes: number;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let nonce = '';
    let frame: HTMLIFrameElement | null = null;
    let starts = 0;

    const end = (settle: () => void) => {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      document.removeEventListener('visibilitychange', moved);
      stage.signal.removeEventListener('abort', cancel);
      settle();
    };
    const finish = (visit: Partial<Visit>) => end(() => resolve({ result: null, screen: '', stuck: [], opened: null, missingPage: null, ...visit, errors }));
    const cancel = () => end(() => reject(new DOMException('Cancelled', 'AbortError')));
    const load = () => {
      nonce = crypto.randomUUID();
      const html = buildPreview(files, { nonce, ...address, storage, job, hidden: document.hidden });
      if (html === null) return finish({ missingPage: address.page });
      frame = stage.show(html, input.size);
    };
    const receive = (event: MessageEvent) => {
      const data = event.data as Record<string, unknown> | null;
      if (!frame || event.source !== frame.contentWindow || typeof data !== 'object' || data?.susiPreview !== nonce) return;
      if (data.type === 'storage' && (data.kind === 'local' || data.kind === 'session')) {
        storage[data.kind] = data.data as Record<string, string>;
      } else if (data.type === 'error' && errors.length < 40) {
        errors.push({ kind: data.kind as FrameError['kind'], text: String(data.text), file: String(data.file ?? ''), line: Number(data.line) || 0 });
      } else if (data.type === 'step') {
        input.onStep?.(String(data.text));
      } else if (data.type === 'open') {
        const page = String(data.page);
        if (job.kind === 'button' && data.step === undefined && files.some((file) => file.path === page)) return finish({ opened: page });
        if (++changes > MAX_PAGE_CHANGES) return finish({ result: { ok: false, detail: 'The pages keep sending the visitor to each other.' } });
        address = { page, search: String(data.search ?? ''), hash: String(data.hash ?? '') };
        if (job.kind === 'steps' && typeof data.step === 'number') job = { ...job, from: data.step };
        load();
      } else if (data.type === 'result') {
        finish({ result: (data.result ?? {}) as Record<string, unknown>, screen: String(data.screen ?? ''), stuck: Array.isArray(data.stuck) ? data.stuck.map(String) : [] });
      }
    };

    const start = () => {
      starts++;
      storage = {};
      errors = [];
      address = { page: input.page, search: '', hash: '' };
      job = input.job;
      changes = 0;
      clearTimeout(timer);
      timer = setTimeout(() => finish({}), input.limitMs);
      load();
    };
    // A window that is put away gets no frames any more, so the page starts again in the way that works without them.
    const moved = () => { if (starts < 4) start(); };

    if (stage.signal.aborted) return cancel();
    stage.signal.addEventListener('abort', cancel, { once: true });
    window.addEventListener('message', receive);
    document.addEventListener('visibilitychange', moved);
    start();
  });
}

const unique = (items: string[]) => [...new Set(items)];
const place = (error: FrameError) => (error.file && error.line ? `${error.file} line ${error.line}: ` : error.file && !/srcdoc/.test(error.file) ? `${error.file}: ` : '');

function pageCheck(id: string, title: string, problems: string[], severity: TeamCheck['severity'] = 'error'): TeamCheck {
  const found = unique(problems);
  return {
    id: `page-${id}`, title, source: 'page', severity, status: found.length ? 'failed' : 'passed',
    ...(found.length ? { detail: (found.slice(0, 6).join(' ') + (found.length > 6 ? ` And ${found.length - 6} more.` : '')).slice(0, 1_100) } : {}),
  };
}

export async function testProject(files: ProjectFile[], tests: BrowserTest[], stage: TestStage): Promise<{ checks: TeamCheck[]; screens: TestScreen[] }> {
  const deadline = Date.now() + TOTAL_MS;
  const pages = files.filter((file) => file.path.endsWith('.html')).map((file) => file.path);
  const errors: FrameError[] = [];
  const checks: TeamCheck[] = [];
  const screens: TestScreen[] = [];
  const stuck: string[] = [];
  const odd: string[] = [];
  const written = files.filter((file) => file.path.endsWith('.html')).map((file) => file.content).join('\n');
  let done = 0;
  let total = pages.length * 2 + tests.length * 3;
  const step = (weight: number) => { done += weight; };
  const show = (label: string, part = 0) => stage.onProgress(Math.min(1, (done + part) / Math.max(1, total)), label);
  const run = async (input: Omit<Parameters<typeof visit>[2], 'size'> & { size?: typeof DESKTOP }) => {
    const seen = await visit(files, stage, { size: DESKTOP, ...input });
    errors.push(...seen.errors);
    stuck.push(...seen.stuck.map((name) => `${name} is still shown although the code hides it. Its CSS sets display, which wins over the hidden attribute.`));
    const value = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date/.exec(seen.screen);
    if (value && !written.includes(value[0])) odd.push(`The page shows "${seen.screen.slice(Math.max(0, value.index - 30), value.index + 30).replace(/\s+/g, ' ').trim()}".`);
    return seen;
  };

  // 1. Look at every page.
  const facts: Array<{ page: string; facts: PageFacts }> = [];
  const broken: string[] = [];
  for (const page of pages) {
    show(`Looking at ${page}`);
    const seen = await run({ page, job: { kind: 'look' }, limitMs: 9_000 });
    if (seen.result && Array.isArray(seen.result.buttons)) facts.push({ page, facts: seen.result as unknown as PageFacts });
    else broken.push(`${page} did not finish loading.`);
    if (seen.screen) screens.push({ name: `${page} when it is opened`, text: seen.screen });
    step(1);
  }
  const buttons = facts.flatMap(({ page, facts: { buttons: found } }) => found.map((button) => ({ page, ...button })))
    .filter((button, index, all) => all.findIndex((other) => other.page === button.page && other.name === button.name) === index)
    .sort((a, b) => ['false', 'maybe', 'true'].indexOf(String(a.reacts)) - ['false', 'maybe', 'true'].indexOf(String(b.reacts)))
    .slice(0, MAX_BUTTONS);
  total += buttons.length;

  // 2. Prove the requirements.
  for (const [index, test] of tests.entries()) {
    const label = `${test.requirementId}: ${test.name}`;
    show(label);
    let steps = 0;
    let last = '';
    const seen = await run({
      page: test.page, job: { kind: 'steps', steps: test.steps }, limitMs: 20_000,
      onStep: (text) => { last = text; show(`${label} (${text})`, 3 * (++steps / (test.steps.length + 1))); },
    });
    const passed = seen.result?.ok === true;
    const wrongTest = seen.result?.wrongTest === true;
    if (seen.screen) screens.push({ name: `${test.requirementId} after its test`, text: seen.screen });
    const script = seen.errors.find((error) => error.kind === 'script');
    checks.push({
      id: `requirement-${test.requirementId}-${index}`, title: test.name, source: 'requirement', requirementId: test.requirementId,
      severity: wrongTest ? 'warning' : 'error', status: passed ? 'passed' : wrongTest ? 'skipped' : 'failed',
      ...(passed ? {} : {
        detail: `${wrongTest ? 'The test did not fit the page. Please look at it yourself. ' : ''}${seen.missingPage ? `The page ${seen.missingPage} does not exist.` : String(seen.result?.detail ?? `The page stopped answering${last ? ` at "${last}"` : ''}. An endless loop can cause this.`)}${script ? ` JavaScript error: ${place(script)}${script.text}` : ''}`.slice(0, 1_100),
      }),
    });
    step(3);
  }

  // 3. Press the buttons, the ones without any code behind them first.
  const dead: string[] = [];
  const quiet: string[] = [];
  for (const button of buttons) {
    if (Date.now() > deadline - 10_000) break;
    show(`Pressing ${button.name}`);
    const seen = await run({ page: button.page, job: { kind: 'button', path: button.path }, limitMs: 6_000 });
    if (seen.missingPage) dead.push(`${button.name} on ${button.page} leads to ${seen.missingPage}, which does not exist.`);
    else if (seen.result?.covered) dead.push(`${button.name} on ${button.page} is covered by another element and cannot be clicked.`);
    else if (seen.result?.worked === false) (button.reacts === false ? dead : quiet).push(`${button.name} on ${button.page} shows no reaction to a click.`);
    step(1);
  }

  // 4. The same pages on a phone.
  const wide: string[] = [];
  for (const page of pages) {
    show(`Opening ${page} on a phone`);
    const { result } = await run({ page, job: { kind: 'width' }, size: PHONE, limitMs: 6_000 });
    if (Number(result?.over) > 2) {
      const causes = Array.isArray(result?.wide) && result.wide.length ? ` Too wide: ${result.wide.join(', ')}.` : '';
      wide.push(`${page} is ${result?.over} px wider than a ${PHONE.width} px screen.${causes}`);
    }
    step(1);
  }

  const all = (pick: (facts: PageFacts) => string[]) => facts.flatMap(({ page, facts: found }) => pick(found).map((text) => (pages.length > 1 ? `${page}: ${text}` : text)));
  const unreadable = (item: PageFacts['contrast'][number]) => item.ratio < (item.large ? 2 : 2.6);
  const contrast = (item: PageFacts['contrast'][number]) => `${item.text} has a contrast of only ${item.ratio}:1.`;
  checks.push(
    pageCheck('open', 'Every page opens and shows its content', [...broken, ...facts.filter((item) => item.facts.empty).map((item) => `${item.page} looks empty.`)]),
    pageCheck('errors', 'No errors while the pages are used', errors.filter((error) => error.kind !== 'console').map((error) => `${place(error)}${error.text}.`.replace(/\.\.$/, '.'))),
    pageCheck('buttons', 'Every button does something', dead),
    pageCheck('links', 'Every link leads somewhere', all((found) => found.links)),
    pageCheck('hidden', 'Hidden parts are really hidden', stuck),
    pageCheck('values', 'No broken values are shown', odd),
    pageCheck('images', 'Every picture is shown', all((found) => found.images.map((image) => `${image} is not shown.`))),
    pageCheck('readable', 'All text can be read', all((found) => found.contrast.filter(unreadable).map(contrast))),
    pageCheck('phone', 'Pages fit on a phone', wide),
    pageCheck('labels', 'Every field says what it is for', all((found) => found.fields.map((field) => `${field} has no label.`)), 'warning'),
    pageCheck('contrast', 'Text has good contrast', all((found) => found.contrast.filter((item) => !unreadable(item)).map(contrast)), 'warning'),
    pageCheck('reactions', 'Buttons show a visible reaction', quiet, 'warning'),
    pageCheck('console', 'Nothing is reported in the console', errors.filter((error) => error.kind === 'console').map((error) => error.text), 'warning'),
  );
  stage.onProgress(1, 'Finished testing');
  return { checks, screens };
}
