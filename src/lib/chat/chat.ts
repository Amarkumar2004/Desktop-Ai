import { isTerminalPcState, type PcTaskEvent, type PcTaskState } from '@/lib/desktop/pcControlQueue';

/** One line of the talk with SUSI on the dashboard. */
export interface ChatItem {
  id: string;
  /** "note" is what the app did, "pc" is how a command for this PC ended. */
  from: 'you' | 'susi' | 'note' | 'error' | 'pc';
  text: string;
  at: number;
  /** Said aloud and not typed. */
  spoken?: boolean;
  state?: PcTaskState;
}

let count = 0;

export const chatItem = (from: ChatItem['from'], text: string, more?: Partial<ChatItem>): ChatItem =>
  ({ id: `line-${++count}`, from, text, at: Date.now(), ...more });

/** Adds a command for this PC and its end. What happens in between is shown beside the Stop button. */
export function withPcStep(items: ChatItem[], { state, message, command }: PcTaskEvent): ChatItem[] {
  // Spoken words stand in the talk already.
  if (state === 'Received') return command.source === 'typed' ? [...items, chatItem('you', command.text)] : items;
  return isTerminalPcState(state) ? [...items, chatItem('pc', message ?? '', { state })] : items;
}

/** Puts an answer into the talk, or its next words where it already stands there. */
export function withAnswer(items: ChatItem[], line: ChatItem, text: string): ChatItem[] {
  return items.some(({ id }) => id === line.id)
    ? items.map((item) => (item.id === line.id ? { ...item, text } : item))
    : [...items, { ...line, text }];
}

/** So many questions with their answers go along with a new one. */
const REMEMBERED = 8;
const LONGEST = 4_000;

/** What was said before, for the AI. Words without an answer, such as a command for this PC, would confuse it. */
export function talkBefore(items: ChatItem[]): Array<{ role: 'user' | 'assistant'; content: string }> {
  const words = items.filter(({ from, text }) => (from === 'you' || from === 'susi') && text.trim());
  return words.flatMap(({ from, text }, index) => {
    const answer = words[index + 1];
    return from === 'you' && answer?.from === 'susi'
      ? [{ role: 'user' as const, content: text.slice(0, LONGEST) }, { role: 'assistant' as const, content: answer.text.slice(0, LONGEST) }]
      : [];
  }).slice(-2 * REMEMBERED);
}
