import { normalizePcCommand, normalizeScrollCommand, parseNativePcAction, scrollSpeedChange, volumeCommandStart } from './consolePcActions';

export const pcPermissionLabels = {
  apps: 'Apps and web pages',
  media: 'Volume and media playback',
  clipboard: 'Clipboard',
  screen: 'Screen capture and window controls',
  input: 'Keyboard and mouse',
  fileAccess: 'File access',
  sensitive: 'Sending, overwriting, or deleting',
} as const;

type PcPermission = keyof typeof pcPermissionLabels;
type PcPermissions = { enabled: boolean } & Record<PcPermission, boolean>;
export type PcCommand = {
  source: 'typed' | 'voice';
  text: string;
  planText?: string;
  /** Steps that are already separated. Nothing in them is split again. */
  steps?: string[];
  /** Whoever gave the command waits for its result and tells the user about it. */
  awaited?: true;
};
export type PcTaskState =
  | 'Received' | 'Planning' | 'WaitingApproval' | 'Running' | 'Verifying'
  | 'Paused' | 'Finished' | 'Stopped' | 'Failed';

type PcStep = { label: string; permission: PcPermission; alsoRequires?: PcPermission; requiresApproval?: true };
type PcTask = PcCommand & { id: number; controller: AbortController; result?: string; results: string[] };
export type PcTaskEvent = {
  taskId: number;
  state: PcTaskState;
  command: PcCommand;
  message?: string;
  approvalId?: number;
};

const rules: ({ pattern: RegExp } & Omit<PcStep, 'label'>)[] = [
  { pattern: /^(?:overwrite|delete|replace|remove)\s+\S/i, permission: 'fileAccess', requiresApproval: true },
  { pattern: /^(?:send|submit|post)\s+\S/i, permission: 'input', requiresApproval: true },
  { pattern: /^(?:(?:take(?: a)?|capture(?: a)?)\s+)?(?:screenshot|screen capture)\b|^(?:lock(?: pc)?|desktop|minimize all)[.!?]?$/i, permission: 'screen' },
  { pattern: /^(?:inspect windows?\s+\S|list windows\b)/i, permission: 'screen' },
  { pattern: /^(?:(?:minimi[sz]e|maximi[sz]e)\s+\S|show window\s+\S)/i, permission: 'screen' },
  { pattern: /^(?:read|inspect|view|find)\s+(?:(?:a|the)\s+)?(?:file|folder)\b|^open\s+(?:(?:a|the)\s+)?(?:file|folder|downloads|documents|desktop|pictures|videos|music)\b/i, permission: 'fileAccess' },
  { pattern: /^(?:(?:read|copy|clear|show)\s+(?:the\s+)?clipboard|paste\b)/i, permission: 'clipboard' },
  { pattern: /^(?:click|double[- ]click|type|press)\s+\S/i, permission: 'input', requiresApproval: true },
  { pattern: /^(?:keep )?scroll(?:ing)?\s+\S/i, permission: 'input' },
  { pattern: /^play\s+\S.*\s+on (?:youtube|yt)[.!?]?$/i, permission: 'apps', alsoRequires: 'media' },
  { pattern: /^(?:\d+|दस)\s*सेकंड\s/u, permission: 'media' },
  { pattern: volumeCommandStart, permission: 'media' },
  { pattern: /^(?:mute\b|play\b|pause\b|next track\b|previous track\b|seek\b|skip\b|(?:go )?(?:forward|ahead|back|backward)\b|(?:\d+|ten)\s*(?:seconds?|secs?)\b|(?:lower|decrease|raise|increase) (?:the )?volume\b)/i, permission: 'media' },
  { pattern: /^(?:open|close|kill|launch|search(?: for)?)\s+\S|^https?:\/\/|^(?:google chrome|chrome|edge|notepad|calc|calculator|settings|vscode|application|app|google|browser|paint|file explorer|explorer|spotify|vlc|discord)[.!?]?$/i, permission: 'apps' },
  { pattern: /\b(?:kholo|band karo|search karo)\b|खोलो|बंद करो|सर्च करो/iu, permission: 'apps' },
];

function matchStep(text: string): PcStep | undefined {
  const label = normalizeScrollCommand(normalizePcCommand(text.trim().replace(/^please\s+/i, '')));
  const rule = rules.find(({ pattern }) => pattern.test(label));
  if (rule) return { label, permission: rule.permission, alsoRequires: rule.alsoRequires, requiresApproval: rule.requiresApproval };
}

function splitSteps(input: string): string[] {
  const text = normalizePcCommand(input);
  const tokens = /"(?:[^"\\]|\\.)*"|“[^”]*”|https?:\/\/[^\s"]+|,?\s+(?:and\s+then|then|phir|fir|फिर|aur|और|and)\s+|;\s*/gi;
  const steps: string[] = [];
  let start = 0;
  for (const token of text.matchAll(tokens)) {
    const [value] = token;
    if (value.startsWith('"') || value.startsWith('“') || /^https?:\/\//i.test(value)) continue;
    const next = token.index + value.length;
    // A bare "and" is also common inside names and search queries.
    if (/^,?\s*(?:and|aur|और)\s*$/iu.test(value) && !matchStep(text.slice(next))) continue;
    steps.push(text.slice(start, token.index));
    start = next;
  }
  steps.push(text.slice(start));
  return steps;
}

function cleanSpokenStep(text: string): string {
  const label = text.trim();
  if (/^(?:open folder|inspect windows?|scroll)\s+/i.test(label)) {
    return label.replace(/[.!?।]+$/u, '');
  }
  return label;
}

export function isPcCommand(text: string): boolean {
  return splitSteps(text).some((step) => !!matchStep(step));
}

/** Ends what is going on. It has to work at once, also without an AI. */
export const PC_STOP = /^(?:stop|cancel|stop all|cancel all|ruk jao|ruko|रुक जाओ|रुको)[.!?।]?$/iu;

/** True when nothing else was said than commands that can be carried out as they are, so no AI has to think about them. */
export function isWholePcCommand(said: string): boolean {
  const text = normalizePcCommand(said);
  if (PC_STOP.test(text) || scrollSpeedChange(text)) return true;
  return splitSteps(said).every((part) => {
    const step = matchStep(cleanSpokenStep(part));
    if (!step) return false;
    try {
      const action = parseNativePcAction(step.label);
      // A misheard or half name is better left to an AI.
      return action.kind !== 'launch' || /^[a-z0-9][a-z0-9.+-]*(?: [a-z0-9.+-]+){0,2}$/i.test(action.app);
    } catch {
      return false;
    }
  });
}

export function isTerminalPcState(state: PcTaskState): boolean {
  return state === 'Finished' || state === 'Stopped' || state === 'Failed';
}

type QueueDependencies = {
  readPermissions: (signal: AbortSignal) => Promise<PcPermissions>;
  validateStep?: (step: PcStep) => void;
  execute: (step: PcStep, signal: AbortSignal) => Promise<void | string>;
  verify?: (step: PcStep, signal: AbortSignal) => Promise<boolean>;
  canRetry?: (step: PcStep) => boolean;
};

export class PcControlQueue {
  private readonly pending: PcTask[] = [];
  private readonly listeners = new Set<(event: PcTaskEvent) => void>();
  private active: PcTask | undefined;
  private approval: { taskId: number; id: number; decide: (approved: boolean) => void } | undefined;
  private nextId = 0;
  private lastWindow: string | undefined;
  private nextApprovalId = 0;
  private activeScroll: string | undefined;
  private scrollReplacementId: number | undefined;

  constructor(private readonly deps: QueueDependencies) {}

  subscribe(listener: (event: PcTaskEvent) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  submit(command: PcCommand) {
    const task: PcTask = { ...command, id: ++this.nextId, controller: new AbortController(), results: [] };
    this.pending.push(task);
    this.emit(task, 'Received');
    void this.drain();
    return task.id;
  }

  /** Submits a command and resolves when it has ended. */
  submitAndWait(command: PcCommand, onEvent?: (event: PcTaskEvent) => void): Promise<PcTaskEvent> {
    return new Promise((resolve) => {
      const taskId = this.nextId + 1;
      const unsubscribe = this.subscribe((event) => {
        if (event.taskId !== taskId) return;
        onEvent?.(event);
        if (!isTerminalPcState(event.state)) return;
        unsubscribe();
        resolve(event);
      });
      this.submit({ ...command, awaited: true });
    });
  }

  changeScrollSpeed(change: 'slower' | 'faster', source: PcCommand['source']): boolean {
    const pendingReplacement = this.pending.find((task) => task.id === this.scrollReplacementId);
    const current = pendingReplacement?.text ?? this.activeScroll;
    if (!current) return false;
    const action = parseNativePcAction(current);
    if (action.kind !== 'scroll' || !action.continuous) return false;
    const interval = Math.max(100, Math.min(5000, Math.round((action.intervalMs ?? 900) * (change === 'slower' ? 1.5 : 1 / 1.5))));
    const label = `keep scrolling ${action.down ? 'down' : 'up'}${action.control ? ` ${JSON.stringify(action.control)}` : ''} every ${interval} ms${action.window ? ` in ${JSON.stringify(action.window)}` : ''}`;
    if (pendingReplacement) {
      this.pending.splice(this.pending.indexOf(pendingReplacement), 1);
      pendingReplacement.controller.abort();
      this.emit(pendingReplacement, 'Stopped', 'Replaced by the latest scroll speed.');
    }
    if (this.activeScroll) this.stopCurrent();
    this.scrollReplacementId = this.submit({ source, text: label });
    return true;
  }

  stop(taskId: number) {
    if (this.active?.id !== taskId) return;
    const replacement = this.pending.find((task) => task.id === this.scrollReplacementId);
    if (replacement) {
      this.pending.splice(this.pending.indexOf(replacement), 1);
      replacement.controller.abort();
      this.scrollReplacementId = undefined;
      this.emit(replacement, 'Stopped', 'Cancelled before execution.');
    }
    if (this.active.controller.signal.aborted) return;
    this.active.controller.abort();
  }

  stopCurrent() {
    if (!this.active) return false;
    this.stop(this.active.id);
    return true;
  }

  resetContext() {
    this.cancelAll();
    this.lastWindow = undefined;
  }

  cancelAll() {
    this.scrollReplacementId = undefined;
    for (const task of this.pending.splice(0)) {
      task.controller.abort();
      this.emit(task, 'Stopped', 'Cancelled before execution.');
    }
    if (this.active) this.stop(this.active.id);
  }

  decide(taskId: number, approvalId: number, approved: boolean) {
    if (this.approval?.taskId === taskId && this.approval.id === approvalId) {
      this.approval.decide(approved);
    }
  }

  private emit(task: PcTask, state: PcTaskState, message?: string, approvalId?: number) {
    const { source, text, awaited } = task;
    const event = { taskId: task.id, state, command: { source, text, ...(awaited ? { awaited } : {}) }, message, approvalId };
    this.listeners.forEach((listener) => listener(event));
  }

  private async drain() {
    if (this.active) return;
    let task: PcTask | undefined;
    while ((task = this.pending.shift())) {
      this.active = task;
      try {
        await this.run(task);
      } catch (error) {
        if (task.controller.signal.aborted) {
          this.emit(task, 'Stopped', 'Cancelled by the user.');
        } else {
          this.emit(task, 'Failed', error instanceof Error ? error.message : 'PC control failed.');
        }
      } finally {
        this.activeScroll = undefined;
        this.active = undefined;
      }
    }
  }

  private async requirePermissions(step: PcStep, signal: AbortSignal) {
    signal.throwIfAborted();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel: (() => void) | undefined;
    let permissions: PcPermissions;
    try {
      const interrupted = new Promise<never>((_resolve, reject) => {
        cancel = () => reject(signal.reason ?? new Error('Task cancelled.'));
        signal.addEventListener('abort', cancel, { once: true });
        timer = setTimeout(() => reject(new Error('PC permission check timed out. Reopen Desktop Setup and try again.')), 12_000);
        if (signal.aborted) cancel();
      });
      permissions = await Promise.race([this.deps.readPermissions(signal), interrupted]);
    } finally {
      if (timer) clearTimeout(timer);
      if (cancel) signal.removeEventListener('abort', cancel);
    }
    signal.throwIfAborted();
    if (permissions.enabled !== true) throw new Error('Blocked. PC Control is off in Desktop Setup.');
    const categories: PcPermission[] = step.requiresApproval ? [step.permission, 'sensitive'] : [step.permission];
    if (step.alsoRequires) categories.push(step.alsoRequires);
    for (const category of categories) {
      if (permissions[category] !== true) {
        throw new Error(`Blocked. Enable ${pcPermissionLabels[category]} in Desktop Setup.`);
      }
    }
  }

  private async waitForApproval(task: PcTask, message: string) {
    const signal = task.controller.signal;
    signal.throwIfAborted();
    const id = ++this.nextApprovalId;
    const approved = await new Promise<boolean>((resolve) => {
      const cancel = () => decide(false);
      const decide = (decision: boolean) => {
        this.approval = undefined;
        signal.removeEventListener('abort', cancel);
        resolve(decision);
      };
      this.approval = { taskId: task.id, id, decide };
      signal.addEventListener('abort', cancel, { once: true });
      this.emit(task, 'WaitingApproval', message, id);
    });
    signal.throwIfAborted();
    return approved;
  }

  private async run(task: PcTask) {
    const signal = task.controller.signal;
    this.emit(task, 'Planning');
    const steps = (task.steps ?? splitSteps(task.planText ?? task.text)).map((part) => {
      const label = normalizeScrollCommand(task.source === 'voice' && !task.planText && !task.steps ? cleanSpokenStep(part) : part);
      const step = matchStep(label);
      if (!step) throw new Error(`Unsupported PC control step: ${part.trim() || '(empty)'}`);
      this.deps.validateStep?.(step);
      return step;
    });

    const maxRetries = 2;
    for (const [index, planned] of steps.entries()) {
      let step = planned;
      if (/^(?:google )?chrome$/i.test(this.lastWindow ?? '') && /^(?:search(?: for)?\s|open\s+["“]?https?:\/\/|https?:\/\/)/i.test(step.label)) {
        const action = parseNativePcAction(step.label);
        if (action.kind === 'open_url' && !action.chrome) {
          step = { ...step, label: `open ${JSON.stringify(action.url)} in Chrome` };
          this.deps.validateStep?.(step);
        }
      }
      // Resolve context after the preceding action has finished, not while planning.
      if (/^(?:keep )?scroll(?:ing)?\b/i.test(step.label) && this.lastWindow && !/\s+in\s+/i.test(step.label)) {
        const action = parseNativePcAction(step.label);
        if (action.kind === 'scroll') {
          const label = `${action.continuous ? 'keep scrolling' : 'scroll'} ${action.down ? 'down' : 'up'}${!action.continuous && action.repeat ? ` ${action.repeat} times` : ''}${action.intervalMs ? ` every ${action.intervalMs} ms` : ''} in ${JSON.stringify(this.lastWindow)}`;
          step = { ...step, label };
          this.deps.validateStep?.(step);
        }
      }
      const message = `Step ${index + 1}/${steps.length} · ${step.label}`;
      for (let attempt = 0; ; attempt++) {
        await this.requirePermissions(step, signal);
        if (step.requiresApproval) {
          if (!await this.waitForApproval(task, message)) {
            this.emit(task, 'Stopped', 'Approval denied.');
            return;
          }
          await this.requirePermissions(step, signal);
        }
        signal.throwIfAborted();
        this.emit(task, 'Running', message);
        signal.throwIfAborted();
        const result = await this.tryStep(task, step, message);
        signal.throwIfAborted();
        if (result === null) break;

        if (step.requiresApproval) throw new Error(`${result} Sensitive steps require a new command to try again.`);
        if (this.deps.canRetry?.(step) === false) throw new Error(result);
        if (attempt === maxRetries) throw new Error(`${result} Retry limit reached (2 retries).`);
        this.emit(task, 'Paused', `${result} Retrying (${attempt + 1}/${maxRetries}).`);
      }
    }
    // Who waits for the result wants to know what every step brought.
    this.emit(task, 'Finished', (task.awaited ? task.results.join('\n') : task.result) || 'PC task finished.');
  }

  private async tryStep(task: PcTask, step: PcStep, message: string): Promise<string | null> {
    const signal = task.controller.signal;
    try {
      const action = new AbortController();
      const cancel = () => action.abort(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
      const continuous = /^(?:keep )scroll(?:ing)?\s/i.test(step.label);
      if (continuous) this.activeScroll = step.label;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let abortListener: (() => void) | undefined;
      let result: void | string;
      try {
        const interrupted = new Promise<never>((_resolve, reject) => {
          abortListener = () => reject(action.signal.reason ?? new Error('Action cancelled.'));
          action.signal.addEventListener('abort', abortListener, { once: true });
          if (signal.aborted) cancel();
          if (!continuous) timer = setTimeout(() => {
            action.abort(new Error('The desktop action timed out. Check the target app before retrying.'));
          }, 30_000);
        });
        const execution = this.deps.execute(step, action.signal);
        try {
          result = await Promise.race([execution, interrupted]);
        } finally {
          // Give native cancellation time to release its single-action lock before the next task.
          if (action.signal.aborted) {
            let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
            await Promise.race([
              execution.catch(() => {}),
              new Promise<void>((resolve) => { cleanupTimer = setTimeout(resolve, 2000); }),
            ]);
            if (cleanupTimer) clearTimeout(cleanupTimer);
          }
        }
      } finally {
        if (continuous) this.activeScroll = undefined;
        if (timer) clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        if (abortListener) action.signal.removeEventListener('abort', abortListener);
      }
      signal.throwIfAborted();
      this.emit(task, 'Verifying', result ? `${message} · ${result}` : message);
      signal.throwIfAborted();
      const verified = this.deps.verify ? await this.deps.verify(step, signal) : true;
      if (verified) {
        task.result = typeof result === 'string' ? result : undefined;
        if (task.result) task.results.push(task.result);
        try {
          const action = parseNativePcAction(step.label);
          if (action.kind === 'launch') {
            this.lastWindow = /chrome/i.test(action.app) ? 'Chrome' : /edge/i.test(action.app) ? 'Edge' : action.app;
          } else if (action.kind === 'youtube_play' || (action.kind === 'open_url' && action.chrome)) {
            this.lastWindow = 'Chrome';
          } else if (action.kind === 'open_folder') {
            this.lastWindow = undefined;
          }
        } catch { /* Mock actions can omit a native representation. */ }
      }
      return verified ? null : 'Verification returned an unexpected result.';
    } catch (error) {
      signal.throwIfAborted();
      return error instanceof Error ? error.message : 'The PC action returned an unexpected error.';
    }
  }
}
