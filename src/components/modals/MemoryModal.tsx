'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Brain, ChevronDown, Loader2, RefreshCw, Search } from 'lucide-react';
import { TeamAvatar } from '@/components/team/look';
import { TEAM_AGENT_IDS, type TeamAgentId } from '@/lib/agentTeam/types';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import WindowFrame from './WindowFrame';

interface Entry { agent: TeamAgentId; name: string; text: string; at: string }

const asText = (content: unknown) => (typeof content === 'string' ? content : JSON.stringify(content, null, 2));

async function readMemory(): Promise<Entry[]> {
  const all = await Promise.all(TEAM_AGENT_IDS.map(async (agent) => {
    const answer = await fetchWithDesktopAuth(`/api/agents/orchestrate?agentId=${agent}`);
    if (answer.status === 401) throw new Error('Sign in to see what the agents remember.');
    if (!answer.ok) return [];
    const { memory } = await answer.json() as { memory?: Array<{ memory_key: string; content: unknown; updated_at?: string }> };
    return (memory ?? []).map((item): Entry => ({ agent, name: item.memory_key, text: asText(item.content), at: item.updated_at ?? '' }));
  }));
  return all.flat().sort((a, b) => b.at.localeCompare(a.at));
}

/** What the agents have kept from their work. */
export default function MemoryModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [problem, setProblem] = useState('');
  const [query, setQuery] = useState('');
  const load = useCallback(() => {
    setEntries(null);
    setProblem('');
    readMemory().then(setEntries, (error: Error) => setProblem(error.message));
  }, []);
  useEffect(() => {
    if (isOpen) load();
  }, [isOpen, load]);
  if (!isOpen) return null;

  const wanted = query.trim().toLowerCase();
  const found = entries?.filter(({ agent, name, text }) => !wanted || `${agent} ${name} ${text}`.toLowerCase().includes(wanted));

  return (
    <WindowFrame
      icon={Brain}
      title="Memory of the agents"
      text="What SUSI, SPY, EURO and LEX have kept from their work"
      width="max-w-2xl"
      onClose={onClose}
      actions={<button type="button" onClick={load} disabled={!entries && !problem} aria-label="Load again" title="Load again" className="btn btn-ghost btn-icon"><RefreshCw className="h-4 w-4" aria-hidden /></button>}
    >
      {problem ? <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800">{problem}</p>
        : !found ? <p role="status" className="flex items-center justify-center gap-2 py-10 text-xs text-stone-600"><Loader2 className="h-4 w-4 animate-spin text-amber-600" aria-hidden /> Loading</p>
          : entries?.length ? (
            <>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-500" aria-hidden />
                <input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search the memory" placeholder="Search" className="field w-full pl-9" />
              </div>
              <ul className="mt-3 space-y-2">
                {found.map((entry) => (
                  <li key={`${entry.agent}:${entry.name}`}>
                    <details className="group rounded-xl border border-stone-200 transition-colors open:border-amber-300 hover:border-amber-300">
                      <summary className="flex list-none items-center gap-3 p-2.5 [&::-webkit-details-marker]:hidden">
                        <TeamAvatar id={entry.agent} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-semibold text-stone-900">{entry.name}</span>
                          <span className="block text-2xs text-stone-600">{entry.agent}{entry.at && `, ${new Date(entry.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`}</span>
                        </span>
                        <ChevronDown className="h-4 w-4 shrink-0 text-stone-500 transition-transform group-open:rotate-180" aria-hidden />
                      </summary>
                      <pre className="max-h-72 select-text overflow-auto whitespace-pre-wrap border-t border-stone-100 bg-stone-50 p-3 font-mono text-[12px] leading-relaxed text-stone-800 [overflow-wrap:anywhere]">{entry.text}</pre>
                    </details>
                  </li>
                ))}
              </ul>
              {!found.length && <p className="py-8 text-center text-xs text-stone-600">Nothing fits.</p>}
            </>
          ) : <p className="py-10 text-center text-xs text-stone-600">The agents have not kept anything yet. They do so while they work on a task in the swarm.</p>}
    </WindowFrame>
  );
}
