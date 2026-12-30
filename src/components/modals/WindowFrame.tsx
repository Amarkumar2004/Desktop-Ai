'use client';

import React from 'react';
import { X, type LucideIcon } from 'lucide-react';
import Overlay from './Overlay';

interface WindowFrameProps {
  title: string;
  /** One line about what stands here. */
  text?: React.ReactNode;
  icon?: LucideIcon;
  /** Instead of an icon, for example the face of an agent. */
  picture?: React.ReactNode;
  /** The greatest width, as a class. */
  width?: string;
  /** Buttons for the whole window. */
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}

/** The frame of a window. All of them have their name, what they are for and the way out in the same place. */
export default function WindowFrame({ title, text, icon: Icon, picture, width = 'max-w-lg', actions, footer, onClose, children }: WindowFrameProps) {
  return (
    <Overlay label={title} onClose={onClose}>
      <section className={`flex max-h-full w-full flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xl animate-in fade-in slide-in-from-bottom-4 ${width}`}>
        <header className="flex items-center gap-3 border-b border-stone-100 py-3.5 pl-5 pr-3">
          {picture ?? (Icon && <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-600"><Icon className="h-5 w-5" aria-hidden /></span>)}
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold leading-tight text-stone-900">{title}</h2>
            {text && <p className="mt-0.5 text-pretty text-[12px] text-stone-600">{text}</p>}
          </div>
          {actions}
          <button type="button" onClick={onClose} aria-label="Close" className="btn btn-ghost btn-icon"><X className="h-4 w-4" aria-hidden /></button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-5">{children}</div>
        {footer && <footer className="flex flex-wrap items-center gap-2 border-t border-stone-100 bg-stone-50/60 px-5 py-3">{footer}</footer>}
      </section>
    </Overlay>
  );
}
