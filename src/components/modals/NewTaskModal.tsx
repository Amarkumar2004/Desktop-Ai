'use client';

import React, { useState } from 'react';
import { ChevronDown, Loader2, Play, X } from 'lucide-react';
import { TeamAvatar } from '@/components/team/look';
import { TEAM_AGENT_IDS, TEAM_AGENTS, titleFromPrompt, type TeamAgentId } from '@/lib/agentTeam/types';
import type { TaskItem } from '@/types/dashboard';
import Overlay from './Overlay';

export interface NewTask {
  /** Without it the title comes from the first words of the request. */
  title?: string;
  request: string;
  agent: TeamAgentId;
  priority: TaskItem['priority'];
}

interface NewTaskModalProps {
  /** Who should get the task. Without anybody the window is closed. */
  openFor: TeamAgentId | null;
  onClose: () => void;
  /** Throws when the task could not even be saved. */
  onSave: (task: NewTask, start: boolean) => Promise<void>;
}

const EXAMPLES = [
  { label: 'Website', text: 'A website for my bakery: the menu with prices, the opening hours and a button to order on WhatsApp.' },
  { label: 'Research', text: 'Find out which solar panels are worth it for a home in India, with prices and sources.' },
  { label: 'Comparison', text: 'Compare three phones under 20,000 rupees and tell me which one I should buy.' },
  { label: 'Design', text: 'Ideas for the logo and the colours of a small café.' },
];
const PRIORITIES: Array<TaskItem['priority']> = ['Critical', 'High', 'Medium', 'Low'];

/** A new task. What is needed is enough, everything else can stay as it is. */
export default function NewTaskModal({ openFor, onClose, onSave }: NewTaskModalProps) {
  // All of this stays when the window is closed by mistake.
  const [request, setRequest] = useState('');
  const [title, setTitle] = useState('');
  const [agent, setAgent] = useState<TeamAgentId>('SUSI');
  const [priority, setPriority] = useState<TaskItem['priority']>('High');
  const [saving, setSaving] = useState<'start' | 'later' | null>(null);
  const [problem, setProblem] = useState('');
  const [wasOpenFor, setWasOpenFor] = useState(openFor);
  if (openFor !== wasOpenFor) {
    setWasOpenFor(openFor);
    if (openFor) setAgent(openFor);
  }
  if (!openFor) return null;

  const words = request.trim();
  const save = async (start: boolean) => {
    if (!words || saving) return;
    setSaving(start ? 'start' : 'later');
    setProblem('');
    try {
      await onSave({ title: title.trim() || undefined, request: words, agent, priority }, start);
      setRequest('');
      setTitle('');
      onClose();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The task could not be saved. Try again.');
    } finally {
      setSaving(null);
    }
  };

  return (
    <Overlay label="New task" onClose={onClose}>
      <form
        onSubmit={(event) => { event.preventDefault(); void save(true); }}
        className="flex max-h-full w-full max-w-xl flex-col overflow-y-auto rounded-2xl border border-stone-200 bg-white shadow-2xl animate-in fade-in slide-in-from-bottom-4"
      >
        <header className="flex items-start gap-3 p-5 pb-4">
          <TeamAvatar id={agent} size="lg" />
          <div className="min-w-0 flex-1">
            <h2 id="new-task-question" className="text-lg font-bold tracking-tight text-stone-900">{agent === 'SUSI' ? 'What do you need?' : `What should ${agent} do?`}</h2>
            <p className="text-pretty text-xs text-stone-600">
              {agent === 'SUSI' ? 'Any language is fine. SUSI makes a plan and gives every part to the right agent.' : `Any language is fine. ${agent} works on it alone. ${TEAM_AGENTS[agent].does}`}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="btn btn-ghost btn-icon -mr-1.5 -mt-1.5"><X className="h-4 w-4" aria-hidden /></button>
        </header>

        <div className="space-y-3 px-5 pb-5">
          <textarea
            autoFocus
            rows={5}
            maxLength={24_000}
            aria-labelledby="new-task-question"
            value={request}
            onChange={(event) => setRequest(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void save(true); }}
            placeholder="Write it as you would tell a friend."
            className="field w-full resize-y text-sm leading-relaxed"
          />
          {!request && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-0.5 text-[12px] text-stone-500">Examples:</span>
              {EXAMPLES.map(({ label, text }) => <button key={label} type="button" onClick={() => setRequest(text)} className="btn btn-plain btn-small rounded-full">{label}</button>)}
            </div>
          )}
          <details className="group rounded-xl border border-stone-200 bg-stone-50/60" open={openFor !== 'SUSI' || undefined}>
            <summary className="flex list-none items-center gap-2 px-3 py-2 text-xs font-semibold text-stone-700 [&::-webkit-details-marker]:hidden">
              <ChevronDown className="h-4 w-4 -rotate-90 text-stone-500 transition-transform group-open:rotate-0" aria-hidden /> More options
            </summary>
            <div className="grid gap-3 px-3 pb-3 sm:grid-cols-2">
              <label className="text-[12px] font-medium text-stone-600 sm:col-span-2">
                Title
                <input value={title} maxLength={160} onChange={(event) => setTitle(event.target.value)} placeholder={words ? titleFromPrompt(words) : 'Made from your words'} className="field mt-1 w-full" />
              </label>
              <label className="text-[12px] font-medium text-stone-600">
                Who does it
                <select value={agent} onChange={(event) => setAgent(event.target.value as TeamAgentId)} className="field mt-1 w-full">
                  {TEAM_AGENT_IDS.map((id) => <option key={id} value={id}>{id === 'SUSI' ? 'The whole team (best)' : `Only ${id} (${TEAM_AGENTS[id].role})`}</option>)}
                </select>
              </label>
              <label className="text-[12px] font-medium text-stone-600">
                Priority
                <select value={priority} onChange={(event) => setPriority(event.target.value as TaskItem['priority'])} className="field mt-1 w-full">
                  {PRIORITIES.map((item) => <option key={item}>{item}</option>)}
                </select>
              </label>
            </div>
          </details>
          {problem && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{problem}</p>}
        </div>

        <footer className="mt-auto flex items-center justify-end gap-2 border-t border-stone-100 bg-stone-50/60 px-5 py-3.5">
          <button type="button" disabled={!words || saving !== null} onClick={() => void save(false)} className="btn btn-ghost">Save for later</button>
          <button type="submit" disabled={!words || saving !== null} title="Ctrl+Enter" className="btn btn-primary h-10 px-5">
            {saving === 'start' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Play className="h-3.5 w-3.5 fill-current" aria-hidden />} {saving === 'start' ? 'Starting' : 'Start'}
          </button>
        </footer>
      </form>
    </Overlay>
  );
}
