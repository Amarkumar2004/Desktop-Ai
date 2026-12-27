'use client';

/** Small parts that every view of a team task shares, so that a task looks the same everywhere. */
import React, { useEffect, useState } from 'react';
import AgentAvatar from '@/components/common/AgentAvatar';
import { isFinished, type TeamAgentId, type TeamRunSummary } from '@/lib/agentTeam/types';
import type { AgentId } from '@/types/dashboard';

export const AGENT_LOOK: Record<TeamAgentId, { bar: string; soft: string; border: string; text: string }> = {
  SUSI: { bar: 'bg-blue-600', soft: 'bg-blue-50', border: 'border-blue-300', text: 'text-blue-800' },
  SPY: { bar: 'bg-amber-500', soft: 'bg-amber-50', border: 'border-amber-300', text: 'text-amber-900' },
  EURO: { bar: 'bg-emerald-600', soft: 'bg-emerald-50', border: 'border-emerald-300', text: 'text-emerald-800' },
  LEX: { bar: 'bg-violet-600', soft: 'bg-violet-50', border: 'border-violet-300', text: 'text-violet-800' },
};

export function TeamAvatar({ id, size = 'md' }: { id: TeamAgentId; size?: 'xs' | 'sm' | 'md' | 'lg' }) {
  return <AgentAvatar id={id.toLowerCase() as AgentId} size={size} />;
}

export function ProgressBar({ value, label, tone = 'bg-amber-500', className = 'h-1.5' }: { value: number; label: string; tone?: string; className?: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)} className={`w-full overflow-hidden rounded-full bg-stone-200/80 ${className}`}>
      <div className={`h-full rounded-full transition-[width] duration-700 ${tone}`} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

type Tone = 'busy' | 'ask' | 'good' | 'warn' | 'bad' | 'calm';

export function runStatus(run: Pick<TeamRunSummary, 'status' | 'verdict' | 'deliverable'>): { text: string; tone: Tone } {
  switch (run.status) {
    case 'queued': return { text: 'Starting', tone: 'busy' };
    case 'running': return { text: 'Working', tone: 'busy' };
    case 'needs_choice': return { text: 'Pick a design', tone: 'ask' };
    case 'failed': return { text: 'Stopped by a problem', tone: 'bad' };
    case 'cancelled': return { text: 'Stopped', tone: 'calm' };
    case 'completed':
      if (run.verdict === 'passed') return { text: 'Finished and tested', tone: 'good' };
      if (run.verdict === 'issues') return { text: 'Finished, problems left', tone: 'warn' };
      if (run.verdict === 'untested') return { text: run.deliverable === 'code' ? 'Finished, not run' : 'Finished, not tested yet', tone: 'warn' };
      return { text: 'Finished', tone: 'good' };
  }
}

const TONES: Record<Tone, string> = {
  busy: 'border-sky-200 bg-sky-50 text-sky-800',
  ask: 'border-amber-300 bg-amber-100 text-amber-900',
  good: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  warn: 'border-amber-200 bg-amber-50 text-amber-900',
  bad: 'border-rose-200 bg-rose-50 text-rose-800',
  calm: 'border-stone-200 bg-stone-100 text-stone-700',
};

export function StatusPill({ run }: { run: Parameters<typeof runStatus>[0] }) {
  const { text, tone } = runStatus(run);
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${TONES[tone]}`}>
      {tone === 'busy' && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500 motion-reduce:animate-none" />}
      {text}
    </span>
  );
}

/** Who is working on a task now, and on what. */
export function currentWork(run: TeamRunSummary): { agent: TeamAgentId; activity: string } | null {
  if (isFinished(run.status)) return null;
  if (run.status === 'needs_choice') return { agent: 'EURO', activity: 'Waiting for you to pick a design' };
  const agents = Object.values(run.agents);
  const busy = agents.filter((agent) => agent.status === 'working').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
    ?? agents.find((agent) => agent.status === 'waiting' && agent.activity);
  return busy ? { agent: busy.id, activity: busy.activity } : null;
}

/** The time a task has taken so far, or took. */
export function Duration({ from, to }: { from: string; to: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (to) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [to]);
  const seconds = Math.max(0, Math.round(((to ? Date.parse(to) : now) - Date.parse(from)) / 1_000));
  const minutes = Math.floor(seconds / 60);
  return <span className="font-mono tabular-nums">{minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : minutes ? `${minutes} min ${String(seconds % 60).padStart(2, '0')} s` : `${seconds} s`}</span>;
}
