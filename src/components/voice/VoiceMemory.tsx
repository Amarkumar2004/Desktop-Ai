'use client';

import { X } from 'lucide-react';
import { notes } from '@/lib/voice/notes';
import { reminders, whenItIs } from '@/lib/voice/reminders';

const count = (number: number, word: string) => `${number} ${word}${number === 1 ? '' : 's'}`;

function Line({ text, detail, onDelete }: { text: string; detail?: string; onDelete: () => void }) {
  return (
    <li className="flex items-start gap-2 py-1">
      <span className="min-w-0 flex-1 break-words">
        {text}
        {detail && <span className="block text-[10px] text-stone-500">{detail}</span>}
      </span>
      <button type="button" onClick={onDelete} aria-label={`Delete: ${text}`} className="shrink-0 rounded p-1 text-stone-500 hover:bg-stone-200 hover:text-stone-900">
        <X className="h-3 w-3" aria-hidden />
      </button>
    </li>
  );
}

/** What SUSI keeps because the user asked for it. Everything can be seen and deleted here. */
export function VoiceMemory() {
  const planned = reminders.use();
  const known = notes.use();
  if (!planned.length && !known.length) return null;
  const summary = [planned.length && count(planned.length, 'reminder'), known.length && count(known.length, 'note')].filter(Boolean).join(' and ');
  return (
    <details className="mt-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 text-[11px] text-stone-700">
      <summary className="cursor-pointer font-semibold">{summary}</summary>
      <ul className="max-h-40 divide-y divide-stone-200 overflow-y-auto">
        {[...planned].sort((a, b) => a.at - b.at).map((item) => (
          <Line key={item.id} text={item.text} detail={`${whenItIs(item.at)}${item.daily ? ', every day' : ''}`}
            onDelete={() => reminders.write(reminders.read().filter(({ id }) => id !== item.id))} />
        ))}
        {known.map((note) => (
          <Line key={note} text={note} onDelete={() => notes.write(notes.read().filter((item) => item !== note))} />
        ))}
      </ul>
    </details>
  );
}
