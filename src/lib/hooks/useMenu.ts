import { useEffect, useRef, useState } from 'react';

/** A small menu below a button. A click beside it or Escape closes it, the arrow keys go through its lines. */
export function useMenu<Root extends HTMLElement = HTMLDivElement>() {
  const [open, setOpen] = useState(false);
  /** Around the button and the menu. */
  const root = useRef<Root>(null);

  useEffect(() => {
    if (!open) return;
    const lines = () => [...(root.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    const click = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        root.current?.querySelector<HTMLElement>('[aria-haspopup]')?.focus();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const all = lines();
        const at = all.indexOf(document.activeElement as HTMLElement);
        const next = event.key === 'ArrowDown' ? at + 1 : at < 0 ? -1 : at - 1;
        all.at(next % all.length)?.focus();
      }
    };
    document.addEventListener('mousedown', click);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', click);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  return { open, setOpen, root };
}
