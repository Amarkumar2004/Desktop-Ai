'use client';

import { useEffect, useRef } from 'react';
import { Bookmark, X } from 'lucide-react';
import { notes } from '@/lib/voice/notes';
import { reminders, whenItIs } from '@/lib/voice/reminders';

const count = (number: number, word: string) => `${number} ${word}${number === 1 ? '' : 's'}`;

function Line({ text, detail, onDelete }: { text: string; detail?: string; onDelete: () => void }) {
  return (
    <li className="flex items-start gap-2 py-1">
      <span className="min-w-0 flex-1 break-words">
        {text}
        {detail && <span className="block text-2xs text-stone-500">{detail}</span>}
      </span>
      <button type="button" onClick={onDelete} aria-label={`Delete: ${text}`} className="shrink-0 rounded-lg p-1.5 text-stone-500 hover:bg-stone-200 hover:text-stone-900">
        <X className="h-3.5 w-3.5" aria-hidden />
      </button>
    </li>
  );
}

/** What SUSI keeps because the user asked for it. Everything can be seen and deleted here. */
export function VoiceMemory() {
  const planned = reminders.use();
  const known = notes.use();
  const box = useRef<HTMLDetailsElement>(null);

  // The open list lies over the card, so it closes as soon as the user goes on with something else.
  useEffect(() => {
    const close = ({ target }: Event) => {
      if (box.current && !box.current.contains(target as Node)) box.current.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, []);

  if (!planned.length && !known.length) return null;
  const summary = [planned.length && count(planned.length, 'reminder'), known.length && count(known.length, 'note')].filter(Boolean).join(' and ');
  return (
    <details ref={box} className="absolute right-2.5 top-2.5 z-3 text-left text-[12px] text-stone-700">
      <summary aria-label={`SUSI keeps ${summary} for you`} title={`SUSI keeps ${summary} for you`} className="btn btn-plain btn-small min-h-7 list-none px-2 [&::-webkit-details-marker]:hidden">
        <Bookmark className="h-3.5 w-3.5 text-indigo-500" aria-hidden /> {planned.length + known.length}
      </summary>
      <div className="card absolute right-0 top-full mt-1 w-64 px-3 py-2 shadow-lift">
        <p className="font-semibold text-stone-900">SUSI keeps {summary} for you</p>
        <ul className="max-h-40 divide-y divide-stone-200 overflow-y-auto">
          {[...planned].sort((a, b) => a.at - b.at).map((item) => (
            <Line key={item.id} text={item.text} detail={`${whenItIs(item.at)}${item.daily ? ', every day' : ''}`}
              onDelete={() => reminders.write(reminders.read().filter(({ id }) => id !== item.id))} />
          ))}
          {known.map((note) => (
            <Line key={note} text={note} onDelete={() => notes.write(notes.read().filter((item) => item !== note))} />
          ))}
        </ul>
      </div>
    </details>
  );
}
