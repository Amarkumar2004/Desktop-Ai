'use client';

import React from 'react';
import Link from 'next/link';
import { BarChart3, CircleCheckBig, ListChecks, Sparkles, Users, type LucideIcon } from 'lucide-react';
import { pageAddress } from '@/components/nav/pages';
import PageTitle from '@/components/common/PageTitle';
import { AGENT_LOOK, Duration, StatusPill, TeamAvatar } from '@/components/team/look';
import { isDone } from '@/components/team/TaskRow';
import { openTeamTask, useTeam } from '@/lib/agentTeam/client';
import { isFinished, TEAM_AGENT_IDS, TEAM_AGENTS, type TeamRunSummary } from '@/lib/agentTeam/types';
import type { TaskItem } from '@/types/dashboard';

/** So many of the last tasks are listed. */
const LISTED = 6;

const counted = (amount: number, one: string, more = `${one}s`) => `${amount.toLocaleString('en-IN')} ${amount === 1 ? one : more}`;

function Tile({ icon: Icon, label, value, detail, href }: { icon: LucideIcon; label: string; value: number; detail: string; href: string }) {
  return (
    <Link href={href} className="card-link block p-4">
      <span className="flex items-center gap-2 text-xs font-medium text-stone-600"><Icon className="h-4 w-4 text-amber-500" aria-hidden /> {label}</span>
      <span className="mt-1.5 block font-sans text-3xl font-semibold tracking-tight text-stone-900">{value.toLocaleString('en-IN')}</span>
      <span className="mt-0.5 block text-[12px] text-stone-600">{detail}</span>
    </Link>
  );
}

/** One bar for each agent. Its colour is the one the agent has everywhere in the app. */
function WorkOfAgents({ runs }: { runs: TeamRunSummary[] }) {
  const rows = TEAM_AGENT_IDS.map((id) => ({
    id,
    tasks: runs.filter((run) => run.agents[id].status !== 'idle').length,
    helpers: runs.reduce((sum, run) => sum + run.helpers.filter(({ agent }) => agent === id).length, 0),
  }));
  const most = Math.max(1, ...rows.map(({ tasks }) => tasks));
  return (
    <ul className="space-y-1">
      {rows.map(({ id, tasks, helpers }) => (
        <li key={id} title={`${id} worked on ${counted(tasks, 'task')} and called ${counted(helpers, 'specialist')}`} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-stone-50">
          <TeamAvatar id={id} size="sm" />
          <span className="w-32 shrink-0">
            <span className="block text-xs font-semibold leading-tight text-stone-900">{id}</span>
            <span className="block text-2xs text-stone-600">{TEAM_AGENTS[id].role}</span>
          </span>
          <span className="flex min-w-0 flex-1 items-center gap-2">
            {/* The full width is left for the longest bar and its number. */}
            <span className={`h-3 rounded-r ${AGENT_LOOK[id].bar} transition-[width] duration-700`} style={{ width: `calc((100% - 2.5rem) * ${tasks / most})`, minWidth: tasks ? 4 : 0 }} />
            <span className="text-xs font-semibold tabular-nums text-stone-800">{tasks}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** What the team did last: how long it took and how it ended. */
function LastWork({ runs }: { runs: TeamRunSummary[] }) {
  const done = runs.filter((run) => run.status === 'completed');
  const passed = done.filter((run) => run.verdict !== 'issues').length;
  return (
    <>
      <ul className="divide-y divide-stone-100">
        {runs.slice(0, LISTED).map((run) => (
          <li key={run.taskId}>
            <button type="button" onClick={() => openTeamTask(run.taskId)} className="-mx-2 flex w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-stone-50">
              <span className="min-w-0">
                <span className="block truncate text-xs font-semibold text-stone-900">{run.title}</span>
                <span className="text-[12px] text-stone-600"><Duration from={run.startedAt} to={run.finishedAt} />, {counted(run.aiCalls, 'AI answer')}</span>
              </span>
              <StatusPill run={run} />
            </button>
          </li>
        ))}
      </ul>
      {done.length > 0 && <p className="mt-1 border-t border-stone-100 pt-3 text-[12px] text-stone-600">{passed} of {counted(done.length, 'finished task')} {passed === 1 ? 'has' : 'have'} no failed check.</p>}
    </>
  );
}

/** How much the team has done, and who did it. */
export default function AnalysisView({ tasks }: { tasks: TaskItem[] }) {
  const { runs, ready, locked } = useTeam();
  const finished = tasks.filter(isDone).length;
  const running = runs.filter((run) => !isFinished(run.status)).length;
  const nothing = locked ? 'Sign in to see the work of your team.' : ready ? 'The team has not worked on a task yet.' : 'Loading…';

  return (
    <div className="space-y-5 animate-in fade-in">
      <PageTitle icon={BarChart3} title="Analysis" text="What your team has done so far, counted from your own tasks." />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Tile icon={ListChecks} label="Open tasks" value={tasks.length - finished} detail={running ? `${running} in progress now` : 'Nothing is running'} href={pageAddress('tasks')} />
        <Tile icon={CircleCheckBig} label="Finished tasks" value={finished} detail={tasks.length ? `${Math.round((finished / tasks.length) * 100)}% of ${counted(tasks.length, 'task')}` : 'No tasks yet'} href={pageAddress('tasks')} />
        <Tile icon={Users} label="Specialists called" value={runs.reduce((sum, run) => sum + run.helpers.length, 0)} detail="For all tasks together" href={`${pageAddress('agents')}#specialists`} />
        <Tile icon={Sparkles} label="AI answers" value={runs.reduce((sum, run) => sum + run.aiCalls, 0)} detail="Asked for by the team" href="/settings/ai-providers" />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-5">
        <section aria-labelledby="work-of-agents" className="card p-4 sm:p-5">
          <h2 id="work-of-agents" className="card-title">Tasks of each agent</h2>
          <p className="mb-3 text-[12px] text-stone-600">One task usually needs more than one agent.</p>
          {runs.length ? <WorkOfAgents runs={runs} /> : <p className="py-6 text-center text-xs text-stone-600">{nothing}</p>}
        </section>
        <section aria-labelledby="last-work" className="card p-4 sm:p-5">
          <h2 id="last-work" className="card-title mb-2">Last work of the team</h2>
          {runs.length ? <LastWork runs={runs} /> : (
            <div className="space-y-3 py-6 text-center">
              <p className="text-xs text-stone-600">{nothing}</p>
              {ready && !locked && <Link href={pageAddress('code')} className="btn btn-soft">Build something</Link>}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
