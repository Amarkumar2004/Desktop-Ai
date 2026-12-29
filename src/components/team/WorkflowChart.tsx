'use client';

import React, { Fragment, useState } from 'react';
import { ArrowRight, Check, CircleDashed, Globe, Loader2, X } from 'lucide-react';
import { SPECIALIST_SECTIONS, specialist } from '@/data/specialists';
import { countParts, projectSteps, type ProjectPart, type ProjectStep } from '@/lib/agentTeam/parts';
import { TEAM_AGENTS, type TeamRunSnapshot, type TeamWorkStatus } from '@/lib/agentTeam/types';
import { AGENT_LOOK, ProgressBar, TeamAvatar } from './look';
import { ExternalLink } from './Markdown';
import SpecialistFace from './SpecialistFace';

const CARD: Record<TeamWorkStatus, string> = {
  done: 'border-emerald-300 bg-white',
  working: 'border-amber-400 bg-amber-50',
  failed: 'border-rose-300 bg-rose-50',
  waiting: 'border-dashed border-stone-300 bg-white',
  skipped: 'border-dashed border-stone-200 bg-stone-50',
};
const WORD: Record<TeamWorkStatus, string> = { done: 'Done', working: 'In progress', failed: 'Interrupted', waiting: 'Open', skipped: 'Not needed' };

function StatusIcon({ status }: { status: TeamWorkStatus }) {
  const style = 'ml-auto h-3.5 w-3.5 shrink-0';
  if (status === 'done') return <Check className={`${style} text-emerald-700`} aria-label={WORD.done} />;
  if (status === 'working') return <Loader2 className={`${style} animate-spin text-amber-700 motion-reduce:animate-none`} aria-label={WORD.working} />;
  if (status === 'failed') return <X className={`${style} text-rose-700`} aria-label={WORD.failed} />;
  return <CircleDashed className={`${style} text-stone-400`} aria-label={WORD[status]} />;
}

function Face({ part, size }: { part: ProjectPart; size: number }) {
  return part.helper?.specialist
    ? <SpecialistFace id={part.helper.specialist} size={size} />
    : <TeamAvatar id={part.agent} size="xs" />;
}

function PartCard({ part, alone, open, onOpen }: { part: ProjectPart; alone?: boolean; open: boolean; onOpen: () => void }) {
  const { helper, status } = part;
  const role = helper ? helper.role : TEAM_AGENTS[part.agent].role;
  const style = `flex grow basis-40 flex-col gap-1.5 rounded-xl border p-2.5 text-left ${alone ? 'max-w-60' : 'max-w-80'} ${CARD[status]} ${open ? 'ring-2 ring-amber-400' : ''}`;
  const content = (
    <>
      <span className="flex w-full items-center gap-1.5 text-[10.5px] text-stone-500"><span className="font-mono font-bold text-stone-600">{part.number}</span><StatusIcon status={status} /></span>
      <span className="line-clamp-2 text-[11.5px] font-semibold leading-snug text-stone-900 [overflow-wrap:anywhere]">{part.title}</span>
      <span className="mt-auto flex w-full min-w-0 items-center gap-2">
        <Face part={part} size={26} />
        <span className="min-w-0 text-[10.5px] leading-tight">
          <span className="block truncate font-bold text-stone-800">{helper?.name ?? part.agent}</span>
          {role && <span className="block truncate text-stone-500" title={role}>{role}</span>}
        </span>
      </span>
      {part.note && <span className="line-clamp-2 text-[10.5px] leading-snug text-stone-600 [overflow-wrap:anywhere]">{part.note}</span>}
      {status === 'working' && part.progress > 0 && <ProgressBar value={part.progress} label={`${part.number} ${part.title}`} tone={AGENT_LOOK[part.agent].bar} className="h-1" />}
    </>
  );
  return part.result.length || helper?.sources.length
    ? <button type="button" aria-expanded={open} onClick={onOpen} title="What came out of it" className={`${style} transition-colors hover:border-amber-500 hover:bg-amber-50/60`}>{content}</button>
    : <div className={style}>{content}</div>;
}

/** What one part delivered. */
function PartResult({ part }: { part: ProjectPart }) {
  const { helper } = part;
  const person = specialist(helper?.specialist);
  return (
    <section aria-label={`Result of ${part.number}`} className="mt-2.5 space-y-2 rounded-xl border border-amber-300 bg-amber-50/50 p-3 text-xs">
      <header className="flex items-center gap-2.5">
        <Face part={part} size={36} />
        <div className="min-w-0">
          <h5 className="font-bold text-stone-900 [overflow-wrap:anywhere]"><span className="font-mono text-stone-600">{part.number}</span> {part.title}</h5>
          <p className="text-[11px] text-stone-600">{helper?.name ?? part.agent}{helper?.role ? `, ${helper.role}` : ''}{person ? ` (${SPECIALIST_SECTIONS[person.section]})` : ''}</p>
        </div>
      </header>
      {part.result.length > 0 && <ul className="space-y-1 text-stone-700">{part.result.map((text, index) => <li key={index} className="border-l-2 border-amber-300 pl-2 leading-snug [overflow-wrap:anywhere]">{text}</li>)}</ul>}
      {helper && helper.sources.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Websites that were opened">
          {helper.sources.map((source) => <li key={source.url}><ExternalLink href={source.url} title={source.url} className="flex items-center gap-1 rounded-full border border-emerald-300 bg-white px-2 py-0.5 text-[10.5px] font-semibold text-emerald-800 hover:bg-emerald-50"><Globe className="h-3 w-3" />{source.title.slice(0, 40)}</ExternalLink></li>)}
        </ul>
      )}
    </section>
  );
}

function Step({ step, last, open, onOpen }: { step: ProjectStep; last: boolean; open: string | null; onOpen: (number: string) => void }) {
  const look = AGENT_LOOK[step.agent];
  const waiting = step.status === 'waiting';
  const chosen = step.groups.flat().find((part) => part.number === open);
  return (
    <li className="relative pb-5 pl-10 last:pb-0">
      {!last && <span aria-hidden className={`absolute bottom-0 left-[13px] top-7 w-0.5 ${step.status === 'done' ? 'bg-emerald-300' : 'bg-stone-200'}`} />}
      <span aria-hidden className={`absolute left-0 top-0 grid h-7 w-7 place-items-center rounded-full text-xs font-bold ${waiting ? 'bg-stone-200 text-stone-700' : `${look.bar} text-white`}`}>{step.number}</span>
      <header className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-stone-500">
        <h4 className="text-[13px] font-bold text-stone-900">{step.label}</h4>
        <span className={`font-bold ${look.text}`}>{step.agent}</span>
        <span>{WORD[step.status]}</span>
        {step.status === 'working' && <span className="font-mono font-semibold tabular-nums text-stone-800">{step.progress}%</span>}
      </header>
      {step.groups.length ? (
        <div className="mt-1.5 flex flex-wrap items-stretch gap-2">
          {step.groups.map((group, index) => (
            <Fragment key={group[0].number}>
              {index > 0 && <ArrowRight className="h-4 w-4 shrink-0 self-center text-stone-400" aria-hidden />}
              {group.length > 1 ? (
                <div role="group" aria-label="At the same time" className="flex min-w-0 max-w-full grow flex-col gap-1.5 rounded-2xl bg-stone-100 p-2">
                  <span className="text-[10.5px] font-semibold text-stone-600">{group.length} at the same time</span>
                  <div className="flex grow flex-wrap items-stretch gap-2">{group.map((part) => <PartCard key={part.number} part={part} open={open === part.number} onOpen={() => onOpen(part.number)} />)}</div>
                </div>
              ) : <PartCard part={group[0]} alone open={open === group[0].number} onOpen={() => onOpen(group[0].number)} />}
            </Fragment>
          ))}
        </div>
      ) : <p className="mt-1 text-xs text-stone-500">SUSI calls the specialists for this step as soon as the plan is ready.</p>}
      {chosen && <PartResult part={chosen} />}
    </li>
  );
}

const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

/** The whole project as a chart: its steps from top to bottom, and in each step the parts with the person who does them. */
export default function WorkflowChart({ run }: { run: TeamRunSnapshot }) {
  const [open, setOpen] = useState<string | null>(null);
  const steps = projectSteps(run);
  const { all, done, working, failed, open: left } = countParts(steps);
  const state = !(working || failed || left) ? 'Everything is done.'
    : `${[[done, 'done'], [working, 'in progress'], [failed, 'interrupted'], [left, 'open']].flatMap(([count, word]) => (count ? `${count} ${word}` : [])).join(', ')}.`;
  return (
    <div className="space-y-4">
      <p className="text-xs text-stone-600">
        <strong className="text-stone-900">{counted(steps.length, 'step')}, {counted(all, 'part')}{run.helpers.length > 0 && `, ${counted(run.helpers.length, 'specialist')}`}.</strong>{' '}
        {state}{done > 0 && ' Press a part to see what came out of it.'}
      </p>
      <ol aria-label="Steps of this project">
        {steps.map((step, index) => <Step key={step.id} step={step} last={index === steps.length - 1} open={open} onOpen={(number) => setOpen(open === number ? null : number)} />)}
      </ol>
    </div>
  );
}
