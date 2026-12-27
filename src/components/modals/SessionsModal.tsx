'use client';

import { useState } from 'react';
import type { useConversationSessions } from '@/lib/hooks/useConversationSessions';

type Sessions = ReturnType<typeof useConversationSessions>;

export default function SessionsModal({ data, onClose }: { data: Sessions; onClose: () => void }) {
  const [deleting, setDeleting] = useState<string | null>(null);
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
    <section role="dialog" aria-modal="true" aria-labelledby="sessions-title" className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-2xl bg-white p-5 shadow-xl">
      <header className="flex items-center justify-between gap-3 border-b pb-3">
        <h2 id="sessions-title" className="font-bold">My Sessions</h2>
        <div className="flex gap-3">
          <button disabled={data.busy} onClick={() => { void data.newSession(); }}>New session</button>
          <button onClick={onClose} aria-label="Close sessions">Close</button>
        </div>
      </header>
      {data.error && <p role="alert" className="my-3 text-sm text-red-700">{data.error}</p>}
      <div className="grid min-h-0 flex-1 gap-4 overflow-auto pt-4 sm:grid-cols-[240px_1fr]">
        <nav aria-label="Conversation sessions" className="space-y-2">
          {!data.sessions.length && <p className="text-sm text-stone-500">Your voice and Console conversations will appear here.</p>}
          {data.sessions.map((session) => <div key={session.id} className="rounded-lg border p-2">
            <button disabled={data.busy} aria-current={data.activeId === session.id ? 'page' : undefined}
              className="w-full break-words text-left text-sm font-semibold"
              onClick={() => void data.open(session.id)}>{session.title}</button>
            <div className="mt-2 flex justify-between gap-2 text-xs text-stone-500">
              <time>{new Date(session.updated_at).toLocaleDateString()}</time>
              <button disabled={data.busy} onClick={() => setDeleting(session.id)}>Delete</button>
            </div>
            {deleting === session.id && <div className="mt-2 space-y-2 text-xs">
              <p>Delete this session and its messages from your account?</p>
              <button className="mr-3 text-red-700" disabled={data.busy} onClick={() => {
                void data.remove(session.id).then(() => setDeleting(null));
              }}>Delete session</button>
              <button onClick={() => setDeleting(null)}>Cancel</button>
            </div>}
          </div>)}
        </nav>
        <div className="space-y-3 overflow-auto">
          {!data.messages.length && <p className="text-sm text-stone-500">Choose a session to read its history.</p>}
          {data.messages.map((message) => <article key={message.id} className="rounded-lg bg-stone-50 p-3">
            <p className="mb-1 text-xs font-semibold">{message.role === 'assistant' ? 'SUSI' : 'You'}</p>
            <p className="whitespace-pre-wrap break-words text-sm">{message.content}</p>
          </article>)}
        </div>
      </div>
    </section>
  </div>;
}
