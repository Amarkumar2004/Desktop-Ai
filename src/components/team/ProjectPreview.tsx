'use client';

import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { AlertTriangle, ExternalLink as LeaveIcon, Maximize2, Minimize2, Monitor, RotateCcw, Smartphone, Tablet, X } from 'lucide-react';
import { buildPreview, type PreviewStorage } from '@/lib/agentTeam/previewDocument';
import type { ProjectFile } from '@/lib/agentTeam/types';
import { ExternalLink } from './Markdown';

const DEVICES = [
  { id: 'desktop', label: 'Computer', width: 1280, icon: Monitor },
  { id: 'tablet', label: 'Tablet', width: 820, icon: Tablet },
  { id: 'phone', label: 'Phone', width: 390, icon: Smartphone },
] as const;

type Note = { kind: 'info'; text: string; url?: string } | { kind: 'error'; text: string };

/** One opened page, with what the project had saved at that moment. */
interface Visit { nonce: string; page: string; search: string; hash: string; storage: PreviewStorage }
interface Session { files: ProjectFile[]; visit: Visit; storage: PreviewStorage; notes: Note[] }
type Change =
  | { type: 'open'; nonce: string; page: string; search?: string; hash?: string; fresh?: boolean }
  | { type: 'files'; nonce: string; files: ProjectFile[] }
  | { type: 'saved'; storage: PreviewStorage }
  | { type: 'note'; note: Note }
  | { type: 'hide'; note: Note };

const pagesOf = (files: ProjectFile[]) => files.filter((file) => file.path.endsWith('.html')).map((file) => file.path);
const startPage = (pages: string[]) => (pages.includes('index.html') ? 'index.html' : pages[0]) ?? 'index.html';

function visitNow(session: Session, nonce: string, page: string, search = '', hash = '', storage = session.storage): Session {
  return { ...session, storage, notes: [], visit: { nonce, page, search, hash, storage } };
}

function change(session: Session, action: Change): Session {
  switch (action.type) {
    case 'open': return visitNow(session, action.nonce, action.page, action.search, action.hash, action.fresh ? {} : session.storage);
    // New files get a fresh page. What the project has saved stays, as it would after an update.
    case 'files': return visitNow({ ...session, files: action.files }, action.nonce, action.files.some((file) => file.path === session.visit.page) ? session.visit.page : startPage(pagesOf(action.files)));
    case 'saved': return { ...session, storage: { ...session.storage, ...action.storage } };
    case 'note': return session.notes.some((note) => note.text === action.note.text) ? session : { ...session, notes: [...session.notes, action.note].slice(-4) };
    case 'hide': return { ...session, notes: session.notes.filter((note) => note !== action.note) };
  }
}

/** The project, running in a frame that cannot reach SUSI or the internet. */
export default function ProjectPreview({ files, title }: { files: ProjectFile[]; title: string }) {
  const pages = useMemo(() => pagesOf(files), [files]);
  const [session, dispatch] = useReducer(change, files, (first): Session => ({
    files: first, storage: {}, notes: [], visit: { nonce: crypto.randomUUID(), page: startPage(pages), search: '', hash: '', storage: {} },
  }));
  const { visit, notes } = session;
  const [device, setDevice] = useState<(typeof DEVICES)[number]['id']>('desktop');
  const [large, setLarge] = useState(false);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const frame = useRef<HTMLIFrameElement>(null);

  const open = useCallback((page: string, search?: string, hash?: string, fresh?: boolean) => {
    dispatch({ type: 'open', nonce: crypto.randomUUID(), page, search, hash, fresh });
  }, []);
  if (session.files !== files) dispatch({ type: 'files', nonce: crypto.randomUUID(), files });

  const html = useMemo(() => buildPreview(session.files, visit), [session.files, visit]);

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      const data = event.data as Record<string, unknown> | null;
      if (!frame.current || event.source !== frame.current.contentWindow || typeof data !== 'object' || data?.susiPreview !== visit.nonce) return;
      const note = (next: Note) => dispatch({ type: 'note', note: next });
      if (data.type === 'storage' && (data.kind === 'local' || data.kind === 'session')) {
        dispatch({ type: 'saved', storage: { [data.kind]: data.data as Record<string, string> } });
      } else if (data.type === 'open') {
        const page = String(data.page);
        if (pages.includes(page)) open(page, String(data.search ?? ''), String(data.hash ?? ''));
        else note({ kind: 'error', text: `The page ${page} does not exist in this project.` });
      } else if (data.type === 'external') {
        const url = String(data.url ?? '');
        note({ kind: 'info', text: 'This link leaves the project:', url: /^(?:https?:|mailto:|tel:)/i.test(url) ? url : undefined });
      } else if (data.type === 'error' && data.kind !== 'console') {
        note({ kind: 'error', text: `${data.file ? `${String(data.file)}${data.line ? ` line ${String(data.line)}` : ''}: ` : ''}${String(data.text)}` });
      }
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [visit.nonce, pages, open]);

  // The stage appears only when the first files have arrived, so it is measured whenever it comes up.
  const stage = useCallback((element: HTMLDivElement) => {
    const measure = () => setRoom({ width: element.clientWidth, height: element.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!large) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Only the preview closes, not the window behind it.
      event.preventDefault();
      setLarge(false);
    };
    window.addEventListener('keydown', close, true);
    return () => window.removeEventListener('keydown', close, true);
  }, [large]);

  const wanted = DEVICES.find((item) => item.id === device)?.width ?? 1280;
  // A wide enough stage shows the page at its real size, a narrow one shows it smaller.
  const width = device === 'desktop' ? Math.max(wanted, room.width) : wanted;
  const scale = room.width ? Math.min(1, room.width / width) : 1;

  if (!files.length) return <p className="p-10 text-center text-xs text-stone-500" role="status">Loading the project</p>;

  return (
    <div className={large ? 'fixed inset-0 z-[60] flex flex-col bg-stone-100 p-3' : 'flex flex-col'}>
      <div className="flex flex-wrap items-center gap-2 pb-2.5">
        <div role="group" aria-label="Screen size" className="flex items-center rounded-lg border border-stone-200 bg-stone-100 p-0.5">
          {DEVICES.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-pressed={device === id} title={label} onClick={() => setDevice(id)}
              className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${device === id ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'}`}>
              <Icon className="h-3.5 w-3.5" /><span className="hidden sm:inline">{label}</span>
            </button>
          ))}
        </div>
        {pages.length > 1 && (
          <select aria-label="Page" value={visit.page} onChange={(event) => open(event.target.value)} className="rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-stone-700">
            {pages.map((page) => <option key={page} value={page}>{page}</option>)}
          </select>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <button type="button" onClick={() => open(visit.page, visit.search, visit.hash)} title="Load the page again" className="flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-stone-600 hover:text-stone-900">
            <RotateCcw className="h-3 w-3" /> Reload
          </button>
          <button type="button" onClick={() => open(startPage(pages), '', '', true)} title="Delete what the project has saved in this preview and start again" className="rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-stone-600 hover:text-stone-900">
            Start fresh
          </button>
          <button type="button" onClick={() => setLarge(!large)} className="flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-stone-600 hover:text-stone-900">
            {large ? <><Minimize2 className="h-3 w-3" /> Close</> : <><Maximize2 className="h-3 w-3" /> Full size</>}
          </button>
        </div>
      </div>

      {notes.length > 0 && (
        <ul className="mb-2.5 space-y-1" role="status">
          {notes.map((note) => (
            <li key={note.text} className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] ${note.kind === 'error' ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-stone-200 bg-stone-50 text-stone-700'}`}>
              {note.kind === 'error' ? <AlertTriangle className="mt-px h-3 w-3 shrink-0" /> : <LeaveIcon className="mt-px h-3 w-3 shrink-0" />}
              <span className="min-w-0 [overflow-wrap:anywhere]">{note.text} {note.kind === 'info' && note.url && <ExternalLink href={note.url} className="font-semibold underline">{note.url}</ExternalLink>}</span>
              <button type="button" aria-label="Hide this message" onClick={() => dispatch({ type: 'hide', note })} className="ml-auto shrink-0 opacity-60 hover:opacity-100"><X className="h-3 w-3" /></button>
            </li>
          ))}
        </ul>
      )}

      <div ref={stage} className={`relative overflow-hidden rounded-xl border border-stone-200 bg-[repeating-conic-gradient(#f5f5f4_0_25%,#fafaf9_0_50%)] bg-[length:16px_16px] ${large ? 'min-h-0 flex-1' : 'h-[min(70vh,680px)]'}`}>
        {room.width > 0 && html !== null && (
          <iframe
            key={visit.nonce}
            ref={frame}
            title={`Preview of ${title}`}
            sandbox="allow-scripts allow-forms allow-modals allow-downloads"
            srcDoc={html}
            className="absolute top-0 border-0 bg-white shadow-md"
            style={{ width, height: room.height / scale, left: Math.max(0, (room.width - width * scale) / 2), transform: `scale(${scale})`, transformOrigin: '0 0' }}
          />
        )}
      </div>
    </div>
  );
}
