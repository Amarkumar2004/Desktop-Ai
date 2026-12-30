'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Activity, ListChecks, MapPin, Plus, ScrollText, Users } from 'lucide-react';
import AgentAvatar from '@/components/common/AgentAvatar';
import PageTitle from '@/components/common/PageTitle';
import SpecialistDirectory from '@/components/team/SpecialistDirectory';
import TaskRow, { isDone } from '@/components/team/TaskRow';
import { AgentLog, AgentWork, useTaskRuns } from '@/components/team/TaskTeam';
import { SPECIALISTS } from '@/data/specialists';
import { useTeam } from '@/lib/agentTeam/client';
import { isTeamAgentId, TEAM_AGENTS } from '@/lib/agentTeam/types';
import type { Agent, AgentId, TaskItem } from '@/types/dashboard';

interface WorkforceAgentsViewProps {
  agents: Agent[];
  tasks: TaskItem[];
  onGiveTask: (agentId: AgentId) => void;
  onToggleTask: (taskId: string) => void;
}

/** A message between two agents of the older swarm. */
interface SwarmMessage { time: string; from: string; to: string; text: string }

const TABS = [
  { id: 'now', label: 'Now', icon: Activity },
  { id: 'tasks', label: 'Tasks', icon: ListChecks },
  { id: 'log', label: 'Log', icon: ScrollText },
] as const;
/** So many messages of an agent are kept. */
const KEPT = 20;

const LOOK: Record<Agent['status'], { text: string; pill: string; dot: string }> = {
  Busy: { text: 'Working', pill: 'border-sky-200 bg-sky-50 text-sky-800', dot: 'animate-pulse bg-sky-500' },
  Online: { text: 'Ready', pill: 'border-emerald-200 bg-emerald-50 text-emerald-800', dot: 'bg-emerald-500' },
  Idle: { text: 'Ready', pill: 'border-emerald-200 bg-emerald-50 text-emerald-800', dot: 'bg-emerald-500' },
  Offline: { text: 'Offline', pill: 'border-stone-200 bg-stone-100 text-stone-600', dot: 'bg-stone-400' },
};

function AgentCard({ agent, tasks, messages, onGiveTask, onToggleTask }: {
  agent: Agent;
  tasks: TaskItem[];
  messages: SwarmMessage[];
  onGiveTask: () => void;
  onToggleTask: (taskId: string) => void;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('now');
  const runs = useTaskRuns();
  const teamId = agent.id.toUpperCase();
  const team = isTeamAgentId(teamId) ? teamId : null;
  const { text, pill, dot } = LOOK[agent.status];
  // Started by the older swarm, which only records a percentage.
  const swarmTask = tasks.find((task) => !runs.has(task.id) && !isDone(task) && task.progress > 0);
  const panel = `agent-${agent.id}`;

  return (
    <article aria-labelledby={`${panel}-name`} className="card flex flex-col p-4 sm:p-5">
      <header className="flex items-start gap-3.5">
        <AgentAvatar id={agent.id} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 id={`${panel}-name`} className="text-lg font-bold leading-tight text-stone-900">{agent.name}</h2>
            <span className={`flex items-center gap-1.5 rounded-full border px-2 text-2xs font-semibold leading-5 ${pill}`}><span className={`h-1.5 w-1.5 rounded-full ${dot}`} />{text}</span>
          </div>
          <p className="text-xs font-semibold text-stone-700">{team ? TEAM_AGENTS[team].role : agent.role}</p>
          <p className="text-pretty text-xs text-stone-600">{team ? TEAM_AGENTS[team].does : agent.specialty}</p>
        </div>
        <button type="button" onClick={onGiveTask} className="btn btn-soft max-sm:w-9 max-sm:px-0" aria-label={`Give ${agent.name} a task`}><Plus className="h-4 w-4" aria-hidden /><span className="max-sm:hidden">Give a task</span></button>
      </header>

      <div role="tablist" aria-label={`About ${agent.name}`} className="mt-4 flex gap-1 border-b border-stone-200">
        {TABS.map(({ id, label, icon: Icon }) => {
          const chosen = tab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={`${panel}-tab-${id}`}
              aria-selected={chosen}
              aria-controls={panel}
              onClick={() => setTab(id)}
              className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${chosen ? 'border-amber-500 text-amber-900' : 'border-transparent text-stone-500 hover:text-stone-900'}`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
              {id === 'tasks' && tasks.length > 0 && <span className={`rounded-full px-1.5 text-2xs font-semibold tabular-nums ${chosen ? 'bg-amber-100' : 'bg-stone-100'}`}>{tasks.length}</span>}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" id={panel} aria-labelledby={`${panel}-tab-${tab}`} className="mt-4 flex-1">
        {tab === 'now' && (
          <div className="space-y-3">
            {team && <AgentWork agent={team} />}
            {swarmTask && (
              <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs">
                <p className="font-semibold text-stone-900">{swarmTask.title}</p>
                <p className="mt-1 text-stone-600">Progress of the swarm: {swarmTask.progress}%</p>
              </div>
            )}
          </div>
        )}
        {tab === 'tasks' && (tasks.length ? (
          <ul className="-mr-1 max-h-72 space-y-2 overflow-y-auto pr-1">
            {tasks.map((task) => <TaskRow key={task.id} task={task} run={runs.get(task.id)} onToggle={onToggleTask} />)}
          </ul>
        ) : <p className="py-4 text-center text-xs text-stone-500">{agent.name} has no tasks of its own. {agent.id !== 'susi' && 'SUSI also calls it for the tasks of the team.'}</p>)}
        {tab === 'log' && (
          <div className="max-h-72 select-text space-y-1.5 overflow-y-auto rounded-xl border border-stone-200 bg-stone-50 p-3 text-[12px] text-stone-700">
            {messages.map(({ time, from, to, text: words }, index) => (
              <p key={index} className="flex items-start gap-2 leading-relaxed">
                <span className="shrink-0 tabular-nums text-stone-500">{time}</span>
                <span className="[overflow-wrap:anywhere]"><b className="font-semibold">{from} to {to}:</b> {words}</span>
              </p>
            ))}
            {team && <AgentLog agent={team} empty={messages.length === 0 && <p className="text-stone-500">{agent.name} has not worked on a task yet.</p>} />}
          </div>
        )}
      </div>
    </article>
  );
}

/** The four agents with what they do now, and the specialists they can call. */
export default function WorkforceAgentsView({ agents, tasks, onGiveTask, onToggleTask }: WorkforceAgentsViewProps) {
  const { locked } = useTeam();
  const [messages, setMessages] = useState<Record<string, SwarmMessage[]>>({});
  const working = agents.filter((agent) => agent.status === 'Busy').length;

  useEffect(() => {
    const keep = (event: Event) => {
      const { message } = (event as CustomEvent<{ message?: { from_agent?: string; fromAgent?: string; to_agent?: string; toAgent?: string; content: string; created_at?: string } }>).detail ?? {};
      if (!message) return;
      const from = message.from_agent || message.fromAgent || 'SUSI';
      const to = message.to_agent || message.toAgent || 'all';
      const entry = { time: new Date(message.created_at || Date.now()).toLocaleTimeString(), from, to, text: message.content };
      setMessages((before) => {
        const next = { ...before };
        for (const id of new Set([from.toLowerCase(), to.toLowerCase()])) next[id] = [entry, ...(next[id] ?? [])].slice(0, KEPT);
        return next;
      });
    };
    window.addEventListener('susi-agent-message-added', keep);
    return () => window.removeEventListener('susi-agent-message-added', keep);
  }, []);

  return (
    <div className="space-y-5 animate-in fade-in">
      <PageTitle
        icon={Users}
        title="Your team"
        text={locked ? 'Sign in to give the agents a task.' : `${working ? `${working} of ${agents.length} are working now.` : 'Everybody is ready.'} Give a task to SUSI, and every part of it goes to the right agent.`}
      >
        <a href="#specialists" className="btn btn-plain"><Users className="h-4 w-4 text-amber-500" aria-hidden /> {SPECIALISTS.length} specialists</a>
        <Link href="/agent-town" className="btn btn-plain"><MapPin className="h-4 w-4 text-amber-500" aria-hidden /> Watch on the map</Link>
      </PageTitle>
      <div className="grid gap-4 lg:gap-5 xl:grid-cols-2">
        {agents.map((agent) => (
          <AgentCard
            key={agent.id}
            agent={agent}
            tasks={tasks.filter((task) => task.assignedAgent.toLowerCase() === agent.id)}
            messages={messages[agent.id] ?? []}
            onGiveTask={() => onGiveTask(agent.id)}
            onToggleTask={onToggleTask}
          />
        ))}
      </div>
      <SpecialistDirectory id="specialists" />
    </div>
  );
}
