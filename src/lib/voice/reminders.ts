/** What should happen later: SUSI reminds the user, or does something on the PC. */
import { parseNativePcAction } from '@/lib/desktop/consolePcActions';
import { ownList } from './ownList';

export interface Reminder {
  id: string;
  text: string;
  /** When it is due, in milliseconds. */
  at: number;
  daily?: boolean;
  /** What is done on the PC at that time. */
  steps?: string[];
}

const MINUTE = 60_000;
const MOST_REMINDERS = 50;
const FARTHEST = 366 * 24 * 60 * MINUTE;
/** SUSI was closed when it was due. The user still wants to know, but nothing is opened any more. */
const LATE = 5 * MINUTE;

function isReminder(item: unknown): item is Reminder {
  const { id, text, at, steps } = (item ?? {}) as Partial<Reminder>;
  return typeof id === 'string' && typeof text === 'string' && Number.isFinite(at)
    && (steps === undefined || (Array.isArray(steps) && steps.every((step) => typeof step === 'string')));
}

export const reminders = ownList('susi-reminders', isReminder);

/** "Tuesday, 29 December at 5:00 pm" */
export const whenItIs = (at: number) => new Date(at).toLocaleString('en-IN', {
  weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit',
});

function timeOf(inMinutes: unknown, at: unknown, now: number): number | null {
  const minutes = Number(inMinutes);
  if (inMinutes && minutes > 0) return now + minutes * MINUTE;
  const found = /^(?:(\d{4})-(\d{2})-(\d{2})[ T])?(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(at ?? '').trim());
  if (!found) return null;
  const [year, month, day, hour, minute] = found.slice(1).map(Number);
  if (hour > 23 || minute > 59) return null;
  const when = new Date(now);
  if (found[1]) when.setFullYear(year, month - 1, day);
  when.setHours(hour, minute, 0, 0);
  // "At five" means the next five o'clock.
  if (!found[1] && when.getTime() <= now) when.setDate(when.getDate() + 1);
  return when.getTime();
}

/** Plans one reminder and says for the AI what was planned, or why nothing was. */
export function remind(wish: Record<string, unknown>, now = Date.now()): string {
  const text = typeof wish.text === 'string' ? wish.text.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  if (!text) return 'Nothing was planned. Ask the user what they want to be reminded of.';
  const at = timeOf(wish.in_minutes, wish.at, now);
  if (at === null) return 'Nothing was planned, because the time is not clear. Ask the user when it should be.';
  if (at <= now) return 'Nothing was planned, because this time is already over.';
  if (at - now > FARTHEST) return 'Nothing was planned. A reminder can be at most one year away.';
  const steps = (Array.isArray(wish.steps) ? wish.steps : []).map((step) => String(step).trim()).filter(Boolean).slice(0, 12);
  for (const step of steps) {
    try {
      parseNativePcAction(step);
    } catch {
      return `Nothing was planned. This step does not exist: ${step}.`;
    }
  }
  const all = reminders.read();
  if (all.length >= MOST_REMINDERS) return `Nothing was planned. There are already ${MOST_REMINDERS} reminders.`;
  const daily = wish.daily === true;
  reminders.write([...all, { id: crypto.randomUUID(), text, at, ...(daily ? { daily } : {}), ...(steps.length ? { steps } : {}) }]);
  return `Planned for ${whenItIs(at)}${daily ? ' and every day after that' : ''}: "${text}". It works as long as SUSI is open.`;
}

/** Names what is planned. With words it cancels what fits them, and with "all" everything. */
export function planned(cancel: string): string {
  const all = [...reminders.read()].sort((a, b) => a.at - b.at);
  if (!all.length) return 'Nothing is planned.';
  const line = ({ text, at, daily }: Reminder) => `"${text}" ${daily ? 'every day, next' : 'on'} ${whenItIs(at)}`;
  const words = cancel.toLowerCase().trim();
  if (!words) return `Planned: ${all.map(line).join('; ')}.`;
  const gone = words === 'all' ? all : all.filter(({ text }) => text.toLowerCase().includes(words) || words.includes(text.toLowerCase()));
  if (!gone.length) return `Nothing was cancelled. Planned are: ${all.map(line).join('; ')}.`;
  reminders.write(all.filter((item) => !gone.includes(item)));
  return `Cancelled: ${gone.map(({ text }) => `"${text}"`).join(', ')}.`;
}

/** Takes out what is due now. What happens every day comes again tomorrow. */
export function takeDue(now = Date.now()): Array<Reminder & { late: boolean }> {
  const all = reminders.read();
  const due = all.filter(({ at }) => at <= now);
  if (!due.length) return [];
  reminders.write(all.flatMap((item) => {
    if (item.at > now) return [item];
    if (!item.daily) return [];
    const next = new Date(item.at);
    while (next.getTime() <= now) next.setDate(next.getDate() + 1);
    return [{ ...item, at: next.getTime() }];
  }));
  return due.map((item) => ({ ...item, late: now - item.at > LATE }));
}
