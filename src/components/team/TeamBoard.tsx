'use client';

import React from 'react';
import { ArrowRight, Check, CircleDashed, Loader2, X } from 'lucide-react';
import {
  TEAM_AGENTS, TEAM_PHASES, type TeamAgentId, type TeamHelper, type TeamRunSummary, type TeamWorkStatus,
} from '@/lib/agentTeam/types';
import { AGENT_LOOK, Duration, ProgressBar, TeamAvatar } from './look';
import SpecialistFace from './SpecialistFace';

function StepIcon({ status }: { status: TeamWorkStatus | 'idle' }) {
  if (status === 'done') return <Check className="h-3.5 w-3.5" aria-hidden />;
  if (status === 'working') return <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />;
  if (status === 'failed') return <X className="h-3.5 w-3.5" aria-hidden />;
  return <CircleDashed className="h-3.5 w-3.5" aria-hidden />;
}

const STEP_TONE: Record<TeamWorkStatus, string> = {
  done: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  working: 'border-amber-300 bg-amber-50 text-amber-900',
  failed: 'border-rose-200 bg-rose-50 text-rose-800',
  waiting: 'border-stone-200 bg-stone-50 text-stone-500',
  skipped: 'border-stone-200 bg-stone-50 text-stone-400',
};
const STEP_WORD: Record<TeamWorkStatus, string> = { done: 'done', working: 'in progress', failed: 'interrupted', waiting: 'not started', skipped: 'not needed' };

/** The steps of a task, each with the agent that does it and how much is complete. */
export function PhaseSteps({ run }: { run: Pick<TeamRunSummary, 'phases'> }) {
  return (
    <ol className="flex flex-wrap items-center gap-1.5" aria-label="Steps">
      {run.phases.map((phase, index) => (
        <li key={phase.id} className="flex items-center gap-1.5">
          {index > 0 && <ArrowRight className="h-3 w-3 text-stone-300" aria-hidden />}
          <span className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold ${STEP_TONE[phase.status]}`}>
            <StepIcon status={phase.status} />
            {TEAM_PHASES[phase.id].label}
            <span className="font-normal opacity-80">{phase.agent}</span>
            {phase.status === 'working' && <span className="font-mono tabular-nums">{phase.progress}%</span>}
            <span className="sr-only">{STEP_WORD[phase.status]}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** A specialist at work. Who has finished or still waits stands in the workflow chart. */
function HelperRow({ helper }: { helper: TeamHelper }) {
  return (
    <li className="flex items-start gap-2">
      {helper.specialist && <SpecialistFace id={helper.specialist} size={24} className="mt-0.5" />}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-baseline gap-1.5 text-[11px]">
          <span className="font-bold text-stone-800">{helper.name}</span>
          <span className="truncate text-stone-500" title={helper.job}>{helper.role ?? helper.job}</span>
          <span className="ml-auto shrink-0 font-mono text-[10px] tabular-nums text-stone-500">{Math.round(helper.progress)}%</span>
        </div>
        <ProgressBar value={helper.progress} label={`${helper.name}, ${helper.job}`} tone={AGENT_LOOK[helper.agent].bar} className="h-1" />
        <p className="truncate text-[10.5px] text-stone-500" title={helper.activity}>{helper.activity}</p>
      </div>
    </li>
  );
}

const ORDER: TeamAgentId[] = ['SPY', 'EURO', 'LEX', 'SUSI'];
const AGENT_WORD = { idle: 'Not needed', waiting: 'Waiting', working: 'Working', done: 'Done', failed: 'Interrupted', skipped: 'Not needed' } as const;

/** The four agents at work: what each one does right now, how far it is, and which specialists help. */
export default function TeamBoard({ run }: { run: Pick<TeamRunSummary, 'agents' | 'phases' | 'helpers' | 'handoff' | 'assignedAgent'> }) {
  // An agent that works alone does not need the others on screen.
  const shown = run.assignedAgent === 'SUSI' ? ORDER : ORDER.filter((id) => run.agents[id].status !== 'idle');
  return (
    <div className="@container space-y-2.5">
      <div className={`grid gap-2.5 ${shown.length > 1 ? '@lg:grid-cols-2 @4xl:grid-cols-4' : ''}`}>
        {shown.map((id) => {
          const agent = run.agents[id];
          const helpers = run.helpers.filter((helper) => helper.agent === id);
          const busy = helpers.filter((helper) => helper.status === 'working');
          const ready = helpers.filter((helper) => helper.status === 'done').length;
          const look = AGENT_LOOK[id];
          const working = agent.status === 'working';
          // The task was stopped before this agent had finished.
          const stopped = agent.status === 'idle' && run.phases.some((phase) => phase.agent === id && phase.status !== 'done');
          const needed = agent.status !== 'idle' || stopped;
          return (
            <section key={id} aria-label={`${id}, ${TEAM_AGENTS[id].role}`} className={`flex flex-col gap-2 rounded-xl border p-3 transition-colors ${working ? `${look.border} ${look.soft}` : 'border-stone-200 bg-white'}`}>
              <div className="flex items-center gap-2.5">
                <span className={working || agent.status === 'done' ? '' : 'opacity-60'}><TeamAvatar id={id} size="sm" /></span>
                <div className="min-w-0">
                  <h4 className="text-xs font-bold text-stone-900">{id}</h4>
                  <p className="truncate text-[10.5px] text-stone-500">{TEAM_AGENTS[id].role}</p>
                </div>
                <div className="ml-auto text-right">
                  <p className={`text-[10.5px] font-semibold ${working ? look.text : agent.status === 'failed' ? 'text-rose-700' : agent.status === 'done' ? 'text-emerald-700' : 'text-stone-500'}`}>{stopped ? 'Stopped' : AGENT_WORD[agent.status]}</p>
                  {needed && <p className="font-mono text-[11px] font-semibold tabular-nums text-stone-800">{Math.round(agent.progress)}%</p>}
                </div>
              </div>
              {needed && <ProgressBar value={agent.progress} label={`${id} progress`} tone={agent.status === 'done' ? 'bg-emerald-500' : look.bar} />}
              <p className="min-h-[2.4em] text-[11.5px] leading-snug text-stone-600 [overflow-wrap:anywhere]">{(!stopped && agent.activity) || TEAM_AGENTS[id].does}{working && <span className="text-stone-400"> (<Duration from={agent.updatedAt} to={null} />)</span>}</p>
              {helpers.length > 0 && (
                <div className="space-y-2 border-t border-stone-200/80 pt-2">
                  <p className="text-[11px] text-stone-600">{helpers.length === 1 ? '1 specialist' : `${helpers.length} specialists`}{ready > 0 && `, ${ready} done`}</p>
                  {busy.length > 0 && <ul className="space-y-2">{busy.map((helper) => <HelperRow key={helper.id} helper={helper} />)}</ul>}
                </div>
              )}
            </section>
          );
        })}
      </div>
      {run.handoff && (
        <p key={run.handoff.id} className="flex items-start gap-2 rounded-lg bg-stone-100/80 px-2.5 py-1.5 text-[11px] text-stone-600">
          <span className="flex shrink-0 items-center gap-1 font-bold text-stone-800">{run.handoff.from}<ArrowRight className="h-3 w-3 text-amber-600" aria-label="to" />{run.handoff.to}</span>
          <span className="line-clamp-2 [overflow-wrap:anywhere]">{run.handoff.text}</span>
        </p>
      )}
    </div>
  );
}
