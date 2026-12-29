/**
 * What SUSI's voice can do for the user. The AI only names a function; everything is checked here,
 * and the PC steps go through the same queue, permissions and questions as a typed command.
 */
import { specialist, specialistNamed } from '@/data/specialists';
import {
  changeProject, chooseDesign, currentTeam, followTeam, readTeamRun, stopTeamTask,
} from '@/lib/agentTeam/client';
import { findSpecialists } from '@/lib/agentTeam/findSpecialists';
import { isFinished, isTeamAgentId, TEAM_PHASES, type TeamRunSummary } from '@/lib/agentTeam/types';
import { parseNativePcAction } from '@/lib/desktop/consolePcActions';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import type { FactAnswer } from '@/backend/services/quickFacts';
import { forget, remember } from '../notes';
import { planned, remind } from '../reminders';
import { lookAtScreen } from '../screen';
import { ToolExecutor } from '../ToolExecutor';
import { LIVE_PAGES } from './shared';

export interface PcResult { done: boolean; message: string }

/** What only the page can do. */
export interface LiveHost {
  runPcSteps?(said: string, steps: string[], onWaiting: (step: string) => void): Promise<PcResult>;
  stopPc?(): void;
  /** The whole team or LEX has begun something that was asked for by voice. */
  onProject?(): void;
}

const MOST_STEPS = 12;
const words = (value: unknown, limit = 4_000) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const who = (run: TeamRunSummary) => specialist(run.specialist)?.name ?? (run.assignedAgent === 'SUSI' ? 'the whole team' : run.assignedAgent);

function whatNow(run: TeamRunSummary): string {
  if (run.status === 'needs_choice') return 'waits until the user picks a design';
  const phase = run.phases.find((item) => item.status === 'working');
  if (!phase) return 'is about to begin';
  const { agent, label } = TEAM_PHASES[phase.id];
  const activity = run.agents[agent]?.activity;
  return `${agent} is at "${label}"${activity ? ` (${activity})` : ''}`;
}

function howItEnded(run: TeamRunSummary): string {
  if (run.status === 'cancelled') return 'was stopped';
  if (run.status === 'failed') return `could not be finished: ${run.error ?? 'unknown reason'}`;
  if (run.verdict === 'issues') return 'is finished, but some tests still find problems';
  if (run.verdict === 'passed') return 'is finished and passed its tests';
  return 'is finished';
}

export class LiveFunctions {
  private readonly tools = new ToolExecutor();
  private known = new Map<string, TeamRunSummary['status']>();
  /** A change that was asked for while the agents were still at work on the project. */
  private nextChange: { taskId: string; change: string } | null = null;
  private unfollow: (() => void) | null = null;
  private listening = false;

  /**
   * `say` hands a line from the app to the AI, which tells it to the user. A line is urgent when the
   * user has to do something before the function can go on.
   */
  constructor(private readonly host: LiveHost, private readonly say: (line: string, urgent?: boolean) => void) {}

  /** From now on the user hears when a task ends or has a question. */
  start(): void {
    this.listening = true;
    if (this.unfollow) return;
    this.known = new Map(currentTeam().runs.map((run) => [run.taskId, run.status]));
    this.unfollow = followTeam(() => this.compare());
  }

  stop(): void {
    this.listening = false;
    this.rest();
  }

  /** A change that was promised is still made after the microphone was turned off. */
  private rest(): void {
    if (this.listening || this.nextChange) return;
    this.unfollow?.();
    this.unfollow = null;
  }

  private tell(line: string): void {
    if (this.listening) this.say(line);
  }

  async run(name: string, args: Record<string, unknown>, said: string): Promise<string> {
    switch (name) {
      case 'use_pc': return this.usePc(args.steps, said);
      case 'give_task': return this.giveTask(args);
      case 'task_status': return this.taskStatus();
      case 'change_project': return this.change(words(args.change));
      case 'choose_design': return this.choose(Number(args.number));
      case 'look_up': return this.lookUp(args);
      case 'see_screen': return lookAtScreen(words(args.question, 1_000) || said);
      case 'remind_me': return remind(args);
      case 'reminders': return planned(words(args.cancel, 200));
      case 'remember': return args.forget === true ? forget(words(args.note, 300)) : remember(words(args.note, 300));
      case 'open_page': return this.openPage(words(args.page).toLowerCase());
      case 'pc_status': return (await this.tools.execute('SYSTEM_INFO')).message;
      case 'stop': return this.halt(words(args.what));
      default: return 'This function does not exist. Call one of the listed functions, or tell the user that this is not possible yet.';
    }
  }

  private async usePc(given: unknown, said: string): Promise<string> {
    const steps = (Array.isArray(given) ? given : [given]).map((step) => words(step, 2_500)).filter(Boolean);
    if (!steps.length) return 'Nothing was done, because no step was given.';
    if (steps.length > MOST_STEPS) return `Nothing was done. Give at most ${MOST_STEPS} steps.`;
    for (const step of steps) {
      try {
        parseNativePcAction(step);
      } catch (error) {
        return `Nothing was done. This step does not exist: ${step}. ${error instanceof Error ? error.message : ''} Try again with the listed commands, or tell the user that this is not possible yet.`;
      }
    }
    if (!this.host.runPcSteps) return 'Failed. The PC cannot be controlled from here.';
    const { done, message } = await this.host.runPcSteps(said || steps.join(', '), steps, (step) => {
      this.say(`One step has to be allowed on the screen first: ${step}. Ask the user to press Allow there.`, true);
    });
    return `${done ? 'Done.' : 'Failed.'} ${message}`.slice(0, 3_000);
  }

  private async giveTask(args: Record<string, unknown>): Promise<string> {
    const task = words(args.task, 8_000);
    if (!task) return 'No task was given. Ask the user what should be done.';
    const agent = words(args.agent).toUpperCase();
    const wanted = words(args.specialist, 80);
    const person = wanted && !isTeamAgentId(wanted.toUpperCase()) ? specialistNamed(wanted) ?? findSpecialists(wanted)[0] : null;
    if (person === undefined) return `Nothing was started. There is no specialist for "${wanted}". Ask the user whether the whole team should do it.`;
    const { success, message, result } = await this.tools.execute('CREATE_TASK', {
      title: task, agent: isTeamAgentId(agent) ? agent : 'SUSI', priority: 'High', ...(person ? { specialist: person.id } : {}),
    });
    // A task that could only be saved has no run.
    const started = success && typeof result === 'object' && result !== null && 'taskId' in result;
    if (started && !person && (!isTeamAgentId(agent) || agent === 'SUSI' || agent === 'LEX')) this.host.onProject?.();
    return started ? `${message} It takes a few minutes. The user can watch it on the Tasks page and in Agent Town, and is told when it ends.` : `Failed. ${message}`;
  }

  private async taskStatus(): Promise<string> {
    const { runs, ready, locked, problem } = currentTeam();
    if (locked) return 'The user has to sign in first to see the tasks of the agents.';
    if (!ready || problem) return problem ?? 'The tasks are still being loaded. Try again in a moment.';
    const busy = runs.filter((run) => !isFinished(run.status));
    const lines = busy.map((run) => `"${run.title}", given to ${who(run)}: ${run.progress} percent done, ${whatNow(run)}.`);
    const newest = runs.find((run) => isFinished(run.status));
    if (newest) {
      const { answer } = await readTeamRun(newest.taskId).catch(() => ({ answer: null }));
      lines.push(`Newest finished task: "${newest.title}" ${howItEnded(newest)}.${answer ? ` Its result: ${answer.replace(/\s+/g, ' ').slice(0, 1_800)}` : ''}`);
    }
    return lines.length ? `${busy.length ? '' : 'Nothing is being worked on right now. '}${lines.join('\n')}` : 'The agents have no task and have not finished any yet.';
  }

  private async change(change: string): Promise<string> {
    if (!change) return 'Nothing was changed, because it is not clear what should be different.';
    const project = currentTeam().runs.find((run) => run.fileVersion > 0 || (!isFinished(run.status) && run.deliverable !== 'answer'));
    if (!project) return 'There is no project yet that could be changed. A new one needs give_task.';
    if (!isFinished(project.status)) {
      const earlier = this.nextChange?.taskId === project.taskId ? `${this.nextChange.change}\n` : '';
      this.nextChange = { taskId: project.taskId, change: earlier + change };
      return `The agents are still at work on "${project.title}" (${project.progress} percent). They make this change right after it.`;
    }
    await changeProject(project.taskId, change);
    return `LEX has begun to change "${project.title}".`;
  }

  private async choose(number: number): Promise<string> {
    const waiting = currentTeam().runs.find((run) => run.status === 'needs_choice');
    if (!waiting) return 'No task is waiting for a design.';
    const { options } = await readTeamRun(waiting.taskId);
    const option = options[number - 1];
    if (!option) return `Nothing was chosen. There are ${options.length} designs: ${options.map((item, index) => `${index + 1} ${item.name}`).join(', ')}.`;
    await chooseDesign(waiting.taskId, option.id);
    return `The design "${option.name}" is being built now.`;
  }

  private async lookUp({ kind, query }: Record<string, unknown>): Promise<string> {
    const response = await fetchWithDesktopAuth('/api/voice/lookup', {
      method: 'POST',
      body: JSON.stringify({ kind: ['weather', 'news'].includes(String(kind)) ? kind : 'knowledge', query: words(query, 200) }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) return 'Failed. Nothing could be looked up right now.';
    const answer = await response.json() as FactAnswer;
    return answer.found ? `${answer.facts}\n(Source: ${answer.source})` : answer.reason;
  }

  private async openPage(page: string): Promise<string> {
    if (!(LIVE_PAGES as readonly string[]).includes(page)) return 'This page does not exist.';
    await this.tools.execute('NAVIGATE_TAB', { tab: page });
    return `The ${page} page is open.`;
  }

  private async halt(what: string): Promise<string> {
    // A plain "stop" also ends what is going on on the PC, for example the scrolling of a page.
    if (what !== 'task') {
      this.host.stopPc?.();
      return what === 'pc' ? 'What was running on the PC was stopped.' : 'You are quiet now.';
    }
    const busy = currentTeam().runs.filter((run) => !isFinished(run.status));
    if (!busy.length) return 'The agents are not working on anything.';
    this.nextChange = null;
    await Promise.all(busy.map((run) => stopTeamTask(run.taskId)));
    return `Stopped: ${busy.map((run) => `"${run.title}"`).join(', ')}. The user can continue it on the Tasks page.`;
  }

  /** Tells the user what has changed since the last look. */
  private compare(): void {
    for (const run of currentTeam().runs) {
      const before = this.known.get(run.taskId);
      this.known.set(run.taskId, run.status);
      if (!before || before === run.status) continue;
      if (run.status === 'needs_choice') void this.offerDesigns(run);
      if (!isFinished(run.status) || run.status === 'cancelled') continue;
      const next = this.nextChange?.taskId === run.taskId ? this.nextChange : null;
      if (next) this.nextChange = null;
      if (!next || run.status === 'failed') {
        this.tell(`The task "${run.title}" ${howItEnded(run)}.${run.fileVersion > 0 ? ' It can be tried out on the Code page.' : ' Offer to tell what came out; task_status has the result.'}`);
        continue;
      }
      void changeProject(run.taskId, next.change)
        .then(() => this.tell(`"${run.title}" is finished, and LEX now makes the change that was asked for.`))
        .catch((error: unknown) => this.tell(`"${run.title}" is finished, but the change could not be started: ${error instanceof Error ? error.message : 'unknown reason'}`));
    }
    this.rest();
  }

  private async offerDesigns(run: TeamRunSummary): Promise<void> {
    const { options } = await readTeamRun(run.taskId).catch(() => ({ options: [] }));
    if (options.length) this.tell(`Designs for "${run.title}" are ready: ${options.map((option, index) => `${index + 1} ${option.name}`).join(', ')}. Ask the user which one should be built.`);
  }
}
