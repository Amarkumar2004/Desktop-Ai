'use client';

/** What the team does with the tasks of the task list, the dashboard and the Agents page. */
import React, { useMemo, useState } from 'react';
import { ExternalLink, Loader2, Play } from 'lucide-react';
import { INITIAL_AGENTS } from '@/data/initialData';
import { openTeamTask, startTeamTask, useTeam, useTeamRun } from '@/lib/agentTeam/client';
import { isFinished, isTeamAgentId, TEAM_AGENTS, type TeamAgentId, type TeamRunSummary } from '@/lib/agentTeam/types';
import { useToast } from '@/lib/toast/ToastContext';
import type { Agent, TaskItem } from '@/types/dashboard';
import { AGENT_LOOK, currentWork, Duration, ProgressBar, StatusPill } from './look';

export type ListedTask = Pick<TaskItem, 'id' | 'title' | 'progress'> & { description?: string; assignedAgent: string; priority?: string; category?: string; completed?: boolean };

export function useTaskRuns(): Map<string, TeamRunSummary> {
  const { runs } = useTeam();
  return useMemo(() => new Map(runs.map((run) => [run.taskId, run])), [runs]);
}

const PRIORITIES: TaskItem['priority'][] = ['Critical', 'High', 'Medium', 'Low'];

/** Opens the task the team works on, or starts one that nobody has started. */
export function TaskTeamButton({ task, run, className = '' }: { task: ListedTask; run?: TeamRunSummary; className?: string }) {
  const { success, error: showError } = useToast();
  const [starting, setStarting] = useState(false);
  const style = `flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-bold transition-colors disabled:opacity-50 ${className}`;
  if (run) {
    return (
      <button type="button" onClick={() => openTeamTask(task.id)} className={`${style} border border-stone-200 bg-white text-stone-700 hover:border-amber-300 hover:bg-amber-50`}>
        <ExternalLink className="h-3 w-3" /> Open
      </button>
    );
  }
  if (task.completed || task.progress >= 100) return null;
  const agent = task.assignedAgent.toUpperCase();
  const start = async () => {
    setStarting(true);
    try {
      const extra = task.description?.trim();
      await startTeamTask({
        taskId: task.id, title: task.title, prompt: extra && extra !== task.title ? `${task.title}\n\n${extra}` : task.title,
        agent: isTeamAgentId(agent) ? agent : 'SUSI', priority: PRIORITIES.find((item) => item === task.priority), category: task.category,
      });
      success('Task started', task.title);
    } catch (error) {
      showError('The task could not be started', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setStarting(false);
    }
  };
  return (
    <button type="button" disabled={starting} onClick={() => void start()} title={`Give this task to ${agent === 'SUSI' ? 'the whole team' : agent}`} className={`${style} bg-amber-500 text-white hover:bg-amber-600`}>
      {starting ? <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" /> : <Play className="h-3 w-3 fill-current" />} Start
    </button>
  );
}

/** Where a started task stands: its state, and who does what right now. */
export function TaskTeamLine({ run, className = '' }: { run?: TeamRunSummary; className?: string }) {
  if (!run) return null;
  const work = currentWork(run);
  return (
    <p className={`flex min-w-0 items-center gap-1.5 text-[10.5px] text-stone-600 ${className}`}>
      <StatusPill run={run} />
      {work && <span className="truncate" title={work.activity}><b className={AGENT_LOOK[work.agent].text}>{work.agent}</b> {work.activity || TEAM_AGENTS[work.agent].role}</span>}
    </p>
  );
}

/** The open task an agent is busy with, or waits in. */
export function agentTask(runs: TeamRunSummary[], id: TeamAgentId): TeamRunSummary | null {
  const open = runs.filter((run) => !isFinished(run.status));
  return open.find((run) => run.agents[id].status === 'working') ?? open.find((run) => run.agents[id].status === 'waiting') ?? null;
}

/** The four agents with what they really do now. Without saved records, as for a guest, their built-in profiles are used. */
export function useTeamAgents(records: Agent[]): Agent[] {
  const { runs, ready, locked, problem } = useTeam();
  const reachable = ready && !locked && !problem;
  return useMemo(() => INITIAL_AGENTS.map((profile) => {
    const agent = records.find((record) => record.id === profile.id) ?? profile;
    const id = agent.id.toUpperCase();
    if (!isTeamAgentId(id)) return agent;
    const run = agentTask(runs, id);
    const working = run?.agents[id].status === 'working' || agent.status === 'Busy';
    return { ...agent, status: working ? 'Busy' : reachable ? 'Idle' : agent.status, currentTask: run?.title ?? agent.currentTask };
  }), [records, runs, reachable]);
}

/** One agent's own part of its current task, with its helpers, and what it finished last. */
export function AgentWork({ agent }: { agent: TeamAgentId }) {
  const { runs } = useTeam();
  const run = agentTask(runs, agent);
  const past = runs.filter((item) => isFinished(item.status) && item.agents[agent].status !== 'idle').slice(0, 3);
  const own = run?.agents[agent];
  const helpers = own?.status === 'working' ? run?.helpers.filter((helper) => helper.agent === agent && helper.status === 'working') ?? [] : [];
  return (
    <div className="space-y-3 text-xs">
      {run && own ? (
        <div className={`space-y-2 rounded-xl border p-3 ${own.status === 'working' ? `${AGENT_LOOK[agent].border} ${AGENT_LOOK[agent].soft}` : 'border-stone-200 bg-stone-50'}`}>
          <div className="flex items-start justify-between gap-2">
            <p className="font-bold text-stone-900 [overflow-wrap:anywhere]">{run.title}</p>
            <button type="button" onClick={() => openTeamTask(run.taskId)} className="shrink-0 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[10px] font-bold text-stone-700 hover:border-amber-300">Open task</button>
          </div>
          <p className="text-stone-700">{own.status === 'working' ? <>{own.activity} <span className="text-stone-500">(<Duration from={own.updatedAt} to={null} />)</span></> : 'Waiting for its turn in this task.'}</p>
          <div className="flex items-center gap-2.5">
            <ProgressBar value={own.progress} label={`${agent} progress`} tone={AGENT_LOOK[agent].bar} className="h-2" />
            <span className="font-mono text-[11px] font-bold tabular-nums text-stone-800">{Math.round(own.progress)}%</span>
          </div>
          {helpers.length > 0 && (
            <ul className="space-y-1 border-t border-stone-200/80 pt-2 text-[11px] text-stone-600">
              {helpers.map((helper) => <li key={helper.id} className="truncate" title={`${helper.name}, ${helper.role ?? helper.job}: ${helper.activity}`}><b className="text-stone-800">{helper.name}</b>{helper.role && `, ${helper.role}`}: {helper.activity}</li>)}
            </ul>
          )}
        </div>
      ) : (
        <p className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-stone-600">{agent} has no task right now.</p>
      )}
      {past.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-stone-500">Worked on before</p>
          <ul className="space-y-1.5">
            {past.map((item) => (
              <li key={item.taskId} className="flex items-center gap-2">
                <button type="button" onClick={() => openTeamTask(item.taskId)} className="min-w-0 truncate text-left font-semibold text-stone-800 underline decoration-stone-300 underline-offset-2 hover:decoration-amber-600">{item.title}</button>
                <span className="ml-auto shrink-0"><StatusPill run={item} /></span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** What an agent wrote down during its latest task, newest first. */
export function AgentLog({ agent, empty }: { agent: TeamAgentId; empty?: React.ReactNode }) {
  const { runs } = useTeam();
  const latest = agentTask(runs, agent) ?? runs.find((run) => run.agents[agent].status !== 'idle');
  const { run } = useTeamRun(latest?.taskId ?? null);
  const entries = run?.log.filter((entry) => entry.agent === agent).slice(-20).reverse() ?? [];
  if (!entries.length) return empty;
  return entries.map((entry, index) => (
    <div key={`${entry.at}-${index}`} className="flex items-start gap-2 leading-relaxed">
      <time dateTime={entry.at} className="shrink-0 text-stone-400">[{new Date(entry.at).toLocaleTimeString()}]</time>
      <span className="[overflow-wrap:anywhere]">{entry.helper ? `${entry.helper}: ` : ''}{entry.text}</span>
    </div>
  ));
}
