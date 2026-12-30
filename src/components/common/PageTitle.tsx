import React from 'react';
import type { LucideIcon } from 'lucide-react';

interface PageTitleProps {
  icon: LucideIcon;
  title: string;
  /** One line about what this page is for, or how things stand. */
  text: React.ReactNode;
  /** What can be done on the whole page. */
  children?: React.ReactNode;
}

/** The head of a page. It looks the same on all of them. */
export default function PageTitle({ icon: Icon, title, text, children }: PageTitleProps) {
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-amber-100 text-amber-600"><Icon className="h-5.5 w-5.5" aria-hidden /></span>
      <div className="min-w-0 flex-1 basis-56">
        <h1 className="text-2xl font-bold leading-tight tracking-tight text-stone-900">{title}</h1>
        <p className="text-pretty text-xs text-stone-600">{text}</p>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}
