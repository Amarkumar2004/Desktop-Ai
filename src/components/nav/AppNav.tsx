'use client';

import React from 'react';
import { PAGES, type PageId } from './pages';

interface AppNavProps {
  page: PageId;
  /** Tasks that the team works on now. */
  running: number;
  onOpen: (page: PageId) => void;
}

/** The way to every page: at the left of a window, at the bottom of a phone. */
export default function AppNav({ page, running, onOpen }: AppNavProps) {
  return (
    <nav
      aria-label="Pages"
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-stone-200 bg-white/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:sticky md:inset-x-auto md:bottom-auto md:top-16 md:h-[calc(100dvh-4rem)] md:w-22 md:shrink-0 md:flex-col md:gap-1 md:self-start md:overflow-y-auto md:border-r md:border-t-0 md:border-stone-200/70 md:bg-white/60 md:px-2 md:py-4"
    >
      {(Object.keys(PAGES) as PageId[]).map((id) => {
        const { label, icon: Icon } = PAGES[id];
        const active = id === page;
        return (
          <button
            key={id}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => onOpen(id)}
            className={`relative flex min-w-0 flex-1 flex-col items-center gap-1 rounded-xl py-2 text-2xs font-semibold transition-colors md:flex-none md:py-2.5 md:text-[12px] ${
              active ? 'text-amber-900 md:bg-amber-100' : 'text-stone-500 hover:text-stone-900 md:hover:bg-stone-100'
            }`}
          >
            <span className={`relative grid place-items-center rounded-full px-3 py-0.5 md:p-0 ${active ? 'max-md:bg-amber-100' : ''}`}>
              <Icon className={`h-5 w-5 ${active ? 'text-amber-600' : ''}`} strokeWidth={active ? 2.3 : 1.9} aria-hidden />
              {id === 'tasks' && running > 0 && (
                <span className="absolute -right-1 -top-1 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-sky-600 px-1 text-2xs font-bold leading-none text-white ring-2 ring-white md:-right-2.5">
                  {running}
                  <span className="sr-only"> running</span>
                </span>
              )}
            </span>
            {label}
          </button>
        );
      })}
    </nav>
  );
}
