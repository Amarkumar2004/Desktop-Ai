'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

const FIELDS = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)';

/**
 * The dimmed background of a window. Escape and a click beside the window close it, the Tab key
 * stays inside, and afterwards the focus returns to where it was.
 */
export default function Overlay({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  // Read while drawing: a field with autoFocus has the focus before the effect runs.
  const [before] = useState(() => (typeof document === 'undefined' ? null : document.activeElement));

  useEffect(() => {
    if (!root.current?.contains(document.activeElement)) root.current?.focus();
    return () => { if (before instanceof HTMLElement && before.isConnected) before.focus(); };
  }, [before]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const fields = [...event.currentTarget.querySelectorAll<HTMLElement>(FIELDS)].filter((field) => field.offsetParent);
    const [first, last] = [fields[0], fields.at(-1)];
    if (!first || !last) return;
    if (event.shiftKey && (document.activeElement === first || document.activeElement === root.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className="fixed inset-0 z-50 bg-stone-900/40 backdrop-blur-xs flex items-center justify-center p-4 outline-none animate-in fade-in duration-200"
    >
      {children}
    </div>
  );
}
