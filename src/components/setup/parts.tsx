'use client';

import type { ReactNode } from 'react';
import { Check, Loader2 } from 'lucide-react';

export const primary = 'inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-stone-950 transition-colors hover:bg-amber-400 disabled:cursor-default disabled:opacity-50';
export const secondary = 'inline-flex items-center justify-center gap-2 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-800 transition-colors hover:bg-stone-50 disabled:cursor-default disabled:opacity-50';

/** What a step may do while the user waits. Its problem is shown until something else is tried. */
export interface Work {
  /** Says what happens now. Empty when nothing happens. */
  busy: string;
  run: (label: string, work: () => Promise<void>) => void;
}

export function Working({ children }: { children: ReactNode }) {
  return <p role="status" className="flex items-center gap-2 text-sm text-stone-700"><Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-600 motion-reduce:animate-none" aria-hidden /> {children}</p>;
}

/** One line of a numbered list: finished, open now, or not yet possible. */
export function NumberedStep({ number, title, state, note, children }: {
  number: number;
  title: string;
  state: 'done' | 'now' | 'later';
  /** What came out of it. */
  note?: string;
  children?: ReactNode;
}) {
  return (
    <li aria-current={state === 'now' ? 'step' : undefined} className="relative flex gap-3 pb-5 last:pb-0 [&:not(:last-child)]:before:absolute [&:not(:last-child)]:before:bottom-0 [&:not(:last-child)]:before:left-[13px] [&:not(:last-child)]:before:top-7 [&:not(:last-child)]:before:w-px [&:not(:last-child)]:before:bg-stone-200">
      <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${state === 'done' ? 'bg-emerald-600 text-white' : state === 'now' ? 'bg-amber-500 text-stone-950' : 'border border-stone-300 text-stone-500'}`}>
        {state === 'done' ? <Check className="h-4 w-4" aria-label="Finished" /> : number}
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <h3 className={`text-sm font-semibold ${state === 'later' ? 'text-stone-500' : 'text-stone-900'}`}>{title}{note && <span className="ml-2 font-normal text-stone-600">{note}</span>}</h3>
        {state === 'now' && children && <div className="mt-2 space-y-3">{children}</div>}
      </div>
    </li>
  );
}
