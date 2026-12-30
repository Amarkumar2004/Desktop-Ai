'use client';

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { ArrowRight, CakeSlice, ChevronDown, Gamepad2, KeyRound, ListChecks, Loader2, ReceiptText, Sparkles } from 'lucide-react';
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
  { label: 'Home bakery website', icon: CakeSlice, prompt: 'A website for a home bakery that sells custom cakes. Show the cakes with prices, let a visitor put together a cake (size, flavour, message), and send the order as a WhatsApp message. It should feel warm and home made, and work well on a phone.' },
  { label: 'Habit tracker', icon: ListChecks, prompt: 'A habit tracker that works without an account. Add a habit, tick it off for today, see the current streak and the last 30 days, and keep everything after the browser is closed.' },
  { label: 'GST invoice maker', icon: ReceiptText, prompt: 'A tool for small shops in India to make a GST invoice. Add items with quantity, price and GST rate, see CGST, SGST and the total at once, and print the invoice on one A4 page.' },
  { label: 'Quiz game', icon: Gamepad2, prompt: 'A quiz game about space for children of about 10 years. Ten questions, a friendly answer after each one, a score at the end and a button to play again.' },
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
    <div className="flex items-end gap-1.5">
      <label className="text-[12px] font-medium text-stone-600">
        AI
        <select value={options.some(([id]) => id === selected) ? selected : 'auto'} onChange={(event) => saveStoredSelectedModel(event.target.value)} className="field mt-1 block max-w-56 truncate py-1.5">
          {options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <Link href="/settings/ai-providers" title="Your AI keys" aria-label="Your AI keys" className="btn btn-plain btn-icon"><KeyRound className="h-4 w-4" aria-hidden /></Link>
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
    <section aria-labelledby="how-it-works" className="space-y-3">
      <h2 id="how-it-works" className="card-title">How the team works</h2>
      <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {STEPS.map(({ agent, title, text }, index) => (
          <li key={title} className="card relative p-4">
            <div className="flex items-center gap-2.5">
              <TeamAvatar id={agent} size="md" />
              <div>
                <h3 className="text-sm font-semibold text-stone-900">{index + 1}. {title}</h3>
                <p className={`text-[12px] font-semibold ${AGENT_LOOK[agent].text}`}>{agent}</p>
              </div>
            </div>
            <p className="mt-2.5 text-pretty text-xs text-stone-600">{text}</p>
            {index < STEPS.length - 1 && <span className="absolute -right-5 top-1/2 z-10 hidden h-7 w-7 -translate-y-1/2 place-items-center rounded-full border border-stone-200 bg-white text-amber-600 xl:grid" aria-hidden><ArrowRight className="h-3.5 w-3.5" /></span>}
          </li>
        ))}
      </ol>
      <p className="text-pretty text-xs text-stone-600">Every step is divided into small parts with one person for each. You see all of them live while they work. <Link href="/?tab=agents#specialists" className="font-semibold text-stone-900 underline decoration-stone-300 underline-offset-2 hover:decoration-amber-600">See all {SPECIALISTS.length} specialists</Link></p>
    </section>
  );
}

function ProjectCard({ run, selected, onSelect }: { run: TeamRunSummary; selected: boolean; onSelect: () => void }) {
  const work = currentWork(run);
  return (
    <button type="button" aria-pressed={selected} onClick={onSelect}
      className={`flex w-64 shrink-0 flex-col gap-2 rounded-xl border p-3 text-left transition-colors ${selected ? 'border-amber-400 bg-amber-50' : 'border-stone-200 bg-white hover:border-amber-300'}`}>
      <span className="w-full truncate text-xs font-semibold text-stone-900" title={run.title}>{run.title}</span>
      <span className="flex w-full items-center justify-between gap-2">
        <StatusPill run={run} />
        <span className="text-[12px] font-semibold tabular-nums text-stone-700">{run.progress}%</span>
      </span>
      <ProgressBar value={run.progress} label={run.title} tone={run.status === 'completed' ? 'bg-emerald-500' : 'bg-amber-500'} className="h-1" />
      <span className="w-full truncate text-2xs text-stone-500">{work ? `${work.agent}: ${work.activity || TEAM_AGENTS[work.agent].role}` : new Date(run.finishedAt ?? run.createdAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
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
  const [options, setOptions] = useState(false);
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
      <section aria-labelledby="build-title" className="card p-4 sm:p-6">
        <h2 id="build-title" className="text-lg font-bold tracking-tight text-stone-900">What should the team build?</h2>
        <p className="text-pretty text-xs text-stone-600">Write or paste it, in any language. The team does the research, compares designs, writes the whole project and tests it.</p>
        <form onSubmit={(event) => void start(event)} className="mt-3.5 space-y-3">
          <textarea ref={field} value={prompt} rows={5} maxLength={MAX_PROMPT} aria-label="Your request" onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void start(event); }}
            placeholder="For example: a website for my tailoring shop where people can see my work, check prices and book a fitting"
            className="field w-full resize-y p-3 text-sm leading-relaxed" />
          {!prompt && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] text-stone-600">Examples:</span>
              {EXAMPLES.map(({ label, icon: Icon, prompt: words }) => (
                <button key={label} type="button" onClick={() => { setPrompt(words); field.current?.focus(); }} className="btn btn-plain btn-small rounded-full"><Icon className="h-3.5 w-3.5 text-amber-600" aria-hidden /> {label}</button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button type="button" aria-expanded={options} aria-controls="build-options" onClick={() => setOptions(!options)} className="btn btn-ghost -ml-2.5">
              <ChevronDown className={`h-4 w-4 transition-transform ${options ? '' : '-rotate-90'}`} aria-hidden /> Options
            </button>
            <button type="submit" disabled={starting || !prompt.trim() || locked} title="Ctrl + Enter" className="btn btn-primary ml-auto h-10 px-5">
              {starting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Sparkles className="h-4 w-4" aria-hidden />} {starting ? 'Starting the team' : 'Build the project'}
            </button>
          </div>
          <div id="build-options" hidden={!options} className="rounded-xl border border-stone-200 bg-stone-50/60 p-4">
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
              <ModelPicker />
              <label className="text-[12px] font-medium text-stone-600">
                Team
                <select value={crew} onChange={(event) => setCrew(event.target.value as keyof typeof CREWS)} className="field mt-1 block py-1.5">
                  {Object.entries(CREWS).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
              <label className="flex h-9 items-center gap-2 text-xs font-medium text-stone-800">
                <input type="checkbox" checked={chooseDesign} onChange={(event) => setChooseDesign(event.target.checked)} className="h-4 w-4 accent-amber-600" />
                Let me pick the design
              </label>
            </div>
            <p className="mt-3 text-[12px] text-stone-600">{CREWS[crew].text}</p>
          </div>
        </form>
      </section>

      {locked && <p role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">Sign in, and the team builds your project. <Link href="/login" className="btn btn-primary btn-small ml-auto">Sign in</Link></p>}
      {!locked && problem && <p role="status" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800">{problem}</p>}

      <div ref={result} className="scroll-mt-20 space-y-5">
        {projects.length > 1 && (
          <section aria-label="Projects" className="flex gap-2.5 overflow-x-auto pb-1">
            {projects.map((run) => <ProjectCard key={run.taskId} run={run} selected={run.taskId === selected} onSelect={() => setPicked(run.taskId)} />)}
          </section>
        )}
        {selected ? (
          <section aria-label="Selected project" className="card p-4 sm:p-5">
            <TeamRunView key={selected} taskId={selected} onOpen={setPicked} onRemoved={() => setPicked(null)} />
          </section>
        ) : ready ? <HowItWorks /> : !locked && <p role="status" className="flex items-center justify-center gap-2 p-10 text-xs text-stone-500"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> Loading your projects</p>}
      </div>
    </div>
  );
}
