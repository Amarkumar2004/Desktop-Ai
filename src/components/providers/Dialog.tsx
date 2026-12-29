'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

/** A window over the page. The browser keeps the focus in it and closes it with Escape. */
export default function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    dialog.current.querySelector<HTMLElement>('input, select')?.focus();
  }, []);

  return (
    // Escape closes only this window and not another one behind it.
    <dialog ref={dialog} aria-labelledby={titleId} onClose={onClose} onKeyDown={(event) => event.stopPropagation()}
      className={`m-auto max-h-[calc(100dvh-2rem)] ${wide ? 'w-[min(68rem,calc(100vw-2rem))]' : 'w-[min(33rem,calc(100vw-2rem))]'} overflow-y-auto rounded-2xl border border-stone-200 bg-[#FDFBF7] p-5 text-stone-800 shadow-2xl backdrop:bg-stone-950/40`}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id={titleId} className="text-base font-bold text-stone-900">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900"><X className="h-4 w-4" /></button>
      </div>
      {children}
    </dialog>
  );
}
