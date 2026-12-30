'use client';

import React, { useState } from 'react';
import { MessagesSquare, SquarePen, Trash2, X } from 'lucide-react';
import Markdown from '@/components/team/Markdown';
import type { useConversationSessions } from '@/lib/hooks/useConversationSessions';
import Overlay from './Overlay';

type Sessions = ReturnType<typeof useConversationSessions>;

const day = (date: string) => new Date(date).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });

/** The talks from before, written and spoken. Opening one goes on with it. */
export default function SessionsModal({ data, guest, onClose }: { data: Sessions; guest: boolean; onClose: () => void }) {
  const [deleting, setDeleting] = useState<string | null>(null);
  return (
    <Overlay label="Past chats" onClose={onClose}>
      <section className="flex h-[min(40rem,100%)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xl">
        <header className="flex items-center justify-between gap-3 border-b border-stone-100 py-3 pl-5 pr-3">
          <h2 className="text-base font-bold text-stone-900">Past chats</h2>
          <div className="flex items-center gap-1.5">
            <button type="button" disabled={data.busy} onClick={() => { void data.newSession(); onClose(); }} className="btn btn-soft"><SquarePen className="h-4 w-4" aria-hidden /> New chat</button>
            <button type="button" onClick={onClose} aria-label="Close" className="btn btn-ghost btn-icon"><X className="h-4 w-4" aria-hidden /></button>
          </div>
        </header>
        {data.error && <p role="alert" className="mx-5 mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{data.error}</p>}

        {data.sessions.length ? (
          <div className="grid min-h-0 flex-1 max-sm:grid-rows-[minmax(0,2fr)_minmax(0,3fr)] sm:grid-cols-[16rem_1fr]">
            <nav aria-label="Past chats" className="space-y-1 overflow-y-auto border-stone-100 p-2.5 max-sm:border-b sm:border-r">
              {data.sessions.map((session) => {
                const chosen = data.activeId === session.id;
                return (
                  <div key={session.id} className={`rounded-xl transition-colors ${chosen ? 'bg-amber-50' : 'hover:bg-stone-50'}`}>
                    <div className="flex items-center gap-1 pr-1.5">
                      <button type="button" disabled={data.busy} aria-current={chosen ? 'true' : undefined} onClick={() => void data.open(session.id)} className="min-w-0 flex-1 rounded-xl px-3 py-2 text-left">
                        <span className={`block truncate text-xs font-semibold ${chosen ? 'text-amber-950' : 'text-stone-800'}`}>{session.title}</span>
                        <time dateTime={session.updated_at} className="text-2xs text-stone-500">{day(session.updated_at)}</time>
                      </button>
                      <button type="button" disabled={data.busy} onClick={() => setDeleting(deleting === session.id ? null : session.id)} aria-label={`Delete ${session.title}`} title="Delete" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-stone-400 transition-colors hover:bg-rose-50 hover:text-rose-700">
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </div>
                    {deleting === session.id && (
                      <div className="space-y-2 px-3 pb-3 text-[12px] text-stone-700">
                        <p>Delete this chat from your account?</p>
                        <div className="flex gap-2">
                          <button type="button" onClick={() => setDeleting(null)} className="btn btn-plain btn-small flex-1">Keep</button>
                          <button type="button" disabled={data.busy} onClick={() => void data.remove(session.id).then(() => setDeleting(null))} className="btn btn-danger btn-small flex-1">Delete</button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>
            <div className="select-text space-y-2.5 overflow-y-auto p-4">
              {data.messages.length ? data.messages.map((message) => (
                <article key={message.id} aria-label={message.role === 'assistant' ? 'SUSI' : 'You'} className={`w-fit max-w-[88%] rounded-2xl px-3.5 py-2.5 ${message.role === 'assistant' ? 'rounded-bl-md bg-stone-100/80' : 'ml-auto rounded-br-md bg-amber-100'}`}>
                  {message.role === 'assistant' ? <Markdown text={message.content} /> : <p className="whitespace-pre-wrap text-xs leading-relaxed text-stone-900 [overflow-wrap:anywhere]">{message.content}</p>}
                </article>
              )) : <p className="grid h-full place-items-center text-xs text-stone-500">Choose a chat to read it.</p>}
            </div>
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-amber-100 text-amber-600"><MessagesSquare className="h-6 w-6" aria-hidden /></span>
            <p className="text-sm font-semibold text-stone-900">No chats yet</p>
            <p className="text-xs text-stone-600">{guest ? 'Sign in, and your chats are kept here.' : 'What you write or say to SUSI is kept here.'}</p>
          </div>
        )}
      </section>
    </Overlay>
  );
}
