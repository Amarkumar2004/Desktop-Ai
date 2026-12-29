/** What the user asked SUSI to remember. It is told to the AI at the beginning of every talk. */
import { ownList } from './ownList';

const MOST_NOTES = 40;
const LONGEST_NOTE = 300;

export const notes = ownList('susi-voice-notes', (item): item is string => typeof item === 'string');

const plain = (text: string) => text.toLowerCase().replace(/[\s.,!?।"']+/g, ' ').trim();

export function remember(note: string): string {
  const text = note.replace(/\s+/g, ' ').trim().slice(0, LONGEST_NOTE);
  if (!text) return 'Nothing was kept, because no note was given.';
  const known = notes.read();
  if (known.some((item) => plain(item) === plain(text))) return 'This is known already.';
  if (known.length >= MOST_NOTES) return `Nothing was kept. There are already ${MOST_NOTES} notes, so the user has to say first what should be forgotten.`;
  notes.write([...known, text]);
  return `Kept for all later talks: "${text}".`;
}

/** Forgets the notes that say the same or contain these words. "all" empties the list. */
export function forget(words: string): string {
  const known = notes.read();
  const wanted = plain(words);
  const gone = wanted === 'all' ? known : known.filter((item) => wanted && (plain(item).includes(wanted) || wanted.includes(plain(item))));
  if (!gone.length) return known.length ? `Nothing was forgotten. These notes are there: ${known.map((item) => `"${item}"`).join(', ')}.` : 'There are no notes.';
  notes.write(known.filter((item) => !gone.includes(item)));
  return `Forgotten: ${gone.map((item) => `"${item}"`).join(', ')}.`;
}
