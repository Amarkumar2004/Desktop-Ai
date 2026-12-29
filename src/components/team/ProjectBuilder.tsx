'use client';

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { ArrowRight, Hammer, Key, Loader2, Sparkles } from 'lucide-react';
import { SPECIALISTS } from '@/data/specialists';
import { startTeamTask, useTeam } from '@/lib/agentTeam/client';
import { isFinished, TEAM_AGENTS, type CrewSize, type TeamAgentId, type TeamRunSummary } from '@/lib/agentTeam/types';
import { getStoredSelectedModel, getUnifiedModelsList, saveStoredSelectedModel } from '@/lib/ai/providerVault';
import { useToast } from '@/lib/toast/ToastContext';
import { AGENT_LOOK, currentWork, ProgressBar, StatusPill, TeamAvatar } from './look';
import TeamRunView from './TeamRunView';

const MAX_PROMPT = 24_000;
/** A project that began a moment ago is what the user wants to see now. */
const hasJustBegun = (run: TeamRunSummary) => Date.now() - Date.parse(run.createdAt) < 10_000;
const EXAMPLES = [
  { label: 'Home bakery website', prompt: 'A website for a home bakery that sells custom cakes. Show the cakes with prices, let a visitor put together a cake (size, flavour, message), and send the order as a WhatsApp message. It should feel warm and home made, and work well on a phone.' },
  { label: 'Habit tracker', prompt: 'A habit tracker that works without an account. Add a habit, tick it off for today, see the current streak and the last 30 days, and keep everything after the browser is closed.' },
  { label: 'GST invoice maker', prompt: 'A tool for small shops in India to make a GST invoice. Add items with quantity, price and GST rate, see CGST, SGST and the total at once, and print the invoice on one A4 page.' },
  { label: 'Quiz game', prompt: 'A quiz game about space for children of about 10 years. Ten questions, a friendly answer after each one, a score at the end and a button to play again.' },
];

function subscribeModels(changed: () => void): () => void {
  window.addEventListener('susi-providers-updated', changed);
  window.addEventListener('susi-model-selected', changed);
  return () => {
    window.removeEventListener('susi-providers-updated', changed);
    window.removeEventListener('susi-model-selected', changed);
  };
}
const modelsNow = () => JSON.stringify({ selected: getStoredSelectedModel(), options: getUnifiedModelsList().map(({ id, label }) => [id, label]) });
const modelsOnServer = () => '{"selected":"auto","options":[["auto","Auto"]]}';

/** The AI that the team and the code helper use. */
export function ModelPicker() {
  const { selected, options } = JSON.parse(useSyncExternalStore(subscribeModels, modelsNow, modelsOnServer)) as { selected: string; options: Array<[string, string]> };
  return (
    <div className="flex items-center gap-1.5">
      <label className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-600">
        AI
        <select value={options.some(([id]) => id === selected) ? selected : 'auto'} onChange={(event) => saveStoredSelectedModel(event.target.value)} className="max-w-56 truncate rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-stone-800">
          {options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <Link href="/settings/ai-providers" title="AI keys" aria-label="AI keys" className="rounded-lg border border-stone-200 bg-white p-1.5 text-stone-500 hover:text-stone-900"><Key className="h-3.5 w-3.5" /></Link>
    </div>
  );
}

const STEPS: Array<{ agent: TeamAgentId; title: string; text: string }> = [
  { agent: 'SUSI', title: 'Plan', text: 'Turns your request into clear goals and calls the specialists who know the subject.' },
  { agent: 'SPY', title: 'Research', text: 'Up to 5 specialists open different websites at the same time and note what works and what people miss.' },
  { agent: 'EURO', title: 'Compare', text: '3 specialists each plan a different version. EURO scores them and picks the best one.' },
  { agent: 'LEX', title: 'Build', text: 'Specialists say what must not be missing. Then the files are written, one after the other.' },
  { agent: 'SUSI', title: 'Test', text: 'SUSI uses the result like a visitor while specialists read the code. What fails goes back to LEX.' },
];

const CREWS: Record<'auto' | CrewSize, { label: string; text: string }> = {
  auto: { label: 'Automatic', text: 'Large when FreeLLMAPI or two free AI services are connected, otherwise small.' },
  small: { label: 'Small, 9 specialists', text: 'About 15 AI answers for a project. Good when your AI key allows only a few a day.' },
  large: { label: 'Large, 18 specialists', text: 'About 25 AI answers for a project. More research, advice for the developer, and a check of the finished code.' },
};

function HowItWorks() {
  return (
    <section aria-label="How a project is divided" className="space-y-3">
      <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {STEPS.map(({ agent, title, text }, index) => (
          <li key={title} className={`rounded-2xl border p-4 ${AGENT_LOOK[agent].border} ${AGENT_LOOK[agent].soft}`}>
            <div className="flex items-center gap-2.5">
              <TeamAvatar id={agent} size="sm" />
              <div>
                <h3 className="text-xs font-bold text-stone-900">{index + 1}. {title}</h3>
                <p className={`text-[11px] font-semibold ${AGENT_LOOK[agent].text}`}>{agent}</p>
              </div>
              {index < STEPS.length - 1 && <ArrowRight className="ml-auto h-4 w-4 text-stone-400" aria-hidden />}
            </div>
            <p className="mt-2.5 text-xs leading-snug text-stone-700">{text}</p>
          </li>
        ))}
      </ol>
      <p className="text-xs text-stone-600">Each step is divided into small parts with one person for each. The Workflow tab of a project shows them all live. <Link href="/?tab=agents#specialists" className="font-semibold text-stone-900 underline decoration-stone-300 underline-offset-2 hover:decoration-amber-600">See all {SPECIALISTS.length} specialists</Link></p>
    </section>
  );
}

function ProjectCard({ run, selected, onSelect }: { run: TeamRunSummary; selected: boolean; onSelect: () => void }) {
  const work = currentWork(run);
  return (
    <button type="button" aria-pressed={selected} onClick={onSelect}
      className={`flex w-60 shrink-0 flex-col gap-1.5 rounded-xl border p-3 text-left transition-colors ${selected ? 'border-amber-400 bg-amber-50' : 'border-stone-200 bg-white hover:bg-stone-50'}`}>
      <span className="w-full truncate text-xs font-bold text-stone-900" title={run.title}>{run.title}</span>
      <span className="flex w-full items-center justify-between gap-2">
        <StatusPill run={run} />
        <span className="font-mono text-[11px] font-semibold tabular-nums text-stone-700">{run.progress}%</span>
      </span>
      <ProgressBar value={run.progress} label={run.title} tone={run.status === 'completed' ? 'bg-emerald-500' : 'bg-amber-500'} className="h-1" />
      <span className="w-full truncate text-[10.5px] text-stone-500">{work ? `${work.agent}: ${work.activity || TEAM_AGENTS[work.agent].role}` : new Date(run.finishedAt ?? run.createdAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
    </button>
  );
}

/** Paste a request, and the team builds the whole project from it. */
export default function ProjectBuilder({ draft = '' }: { draft?: string }) {
  const { runs, ready, locked, problem } = useTeam();
  const { error: showError } = useToast();
  const [prompt, setPrompt] = useState(draft);
  const [chooseDesign, setChooseDesign] = useState(false);
  const [crew, setCrew] = useState<keyof typeof CREWS>('auto');
  const [starting, setStarting] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const result = useRef<HTMLDivElement>(null);

  const projects = runs.filter((run) => run.assignedAgent === 'SUSI' || run.assignedAgent === 'LEX');
  const selected = (projects.find((run) => run.taskId === picked) ?? projects.find((run) => !isFinished(run.status)) ?? projects[0])?.taskId ?? null;

  // The form is long, so the page goes on to the project. It may also have been asked for by voice.
  const begun = projects.find((run) => !isFinished(run.status));
  useEffect(() => {
    if (begun && hasJustBegun(begun)) result.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each project
  }, [begun?.taskId]);

  const start = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (starting || !prompt.trim()) return;
    setStarting(true);
    try {
      const run = await startTeamTask({ prompt, chooseDesign, ...(crew === 'auto' ? {} : { crew }) });
      setPicked(run.taskId);
      setPrompt('');
    } catch (error) {
      showError('The project could not be started', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-stone-200/80 bg-white p-4 shadow-2xs sm:p-5">
        <h2 className="flex items-center gap-2 text-sm font-bold text-stone-900"><Hammer className="h-4 w-4 text-amber-600" /> What should the team build?</h2>
        <p className="mt-1 text-xs text-stone-600">Write or paste your request, in any language. The four agents call the right specialists, do the research, compare designs, write the whole project and test it.</p>
        <form onSubmit={(event) => void start(event)} className="mt-3 space-y-3">
          <textarea ref={field} value={prompt} rows={5} maxLength={MAX_PROMPT} aria-label="Your request" onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void start(event); }}
            placeholder="For example: a website for my tailoring shop where people can see my work, check prices and book a fitting"
            className="w-full resize-y rounded-xl border border-stone-200 bg-stone-50 p-3 text-[13px] leading-relaxed text-stone-900 outline-none transition-all placeholder:text-stone-400 focus:border-amber-500 focus:bg-white focus:ring-2 focus:ring-amber-500/20" />
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-stone-500">Try:</span>
            {EXAMPLES.map((example) => (
              <button key={example.label} type="button" onClick={() => { setPrompt(example.prompt); field.current?.focus(); }} className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-stone-700 hover:border-amber-300 hover:bg-amber-50">{example.label}</button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-stone-100 pt-3">
            <ModelPicker />
            <label title={CREWS[crew].text} className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-600">
              Team
              <select value={crew} onChange={(event) => setCrew(event.target.value as keyof typeof CREWS)} className="rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-stone-800">
                {Object.entries(CREWS).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 text-[11px] font-semibold text-stone-700">
              <input type="checkbox" checked={chooseDesign} onChange={(event) => setChooseDesign(event.target.checked)} className="h-3.5 w-3.5 accent-amber-600" />
              Let me pick the design
            </label>
            <button type="submit" disabled={starting || !prompt.trim() || locked} className="ml-auto flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition-all hover:bg-amber-600 active:scale-98 disabled:opacity-50">
              {starting ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <Sparkles className="h-4 w-4" />} {starting ? 'Starting the team' : 'Build the project'}
            </button>
          </div>
          <p className="text-[11px] text-stone-500">{CREWS[crew].text}</p>
        </form>
      </section>

      {locked && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">The agent team works for signed-in accounts and in the SUSI desktop app. <Link href="/login" className="font-bold underline">Sign in</Link></p>}
      {!locked && problem && <p role="status" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800">{problem}</p>}

      <div ref={result} className="scroll-mt-20 space-y-5">
        {projects.length > 1 && (
          <section aria-label="Projects" className="flex gap-2.5 overflow-x-auto pb-1">
            {projects.map((run) => <ProjectCard key={run.taskId} run={run} selected={run.taskId === selected} onSelect={() => setPicked(run.taskId)} />)}
          </section>
        )}
        {selected ? (
          <section aria-label="Selected project" className="rounded-2xl border border-stone-200/80 bg-white p-4 shadow-2xs sm:p-5">
            <TeamRunView key={selected} taskId={selected} onOpen={setPicked} onRemoved={() => setPicked(null)} />
          </section>
        ) : ready ? <HowItWorks /> : !locked && <p role="status" className="flex items-center justify-center gap-2 p-10 text-xs text-stone-500"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> Loading your projects</p>}
      </div>
    </div>
  );
}
