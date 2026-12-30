'use client';

import React, { useState } from 'react';
import { ArrowUp, Columns3, Ellipsis, List, ListChecks, Plus, Search, Sparkles, Trash2, Users, X, type LucideIcon } from 'lucide-react';
import MultiAgentSwarmModal from '@/components/agents/MultiAgentSwarmModal';
import AgentAvatar from '@/components/common/AgentAvatar';
import PageTitle from '@/components/common/PageTitle';
import { DoneButton, isDone, RunProgress } from '@/components/team/TaskRow';
import { TaskTeamButton, TaskTeamLine, useTaskRuns } from '@/components/team/TaskTeam';
import { isTeamAgentId, TEAM_AGENT_IDS, TEAM_AGENTS, type TeamRunSummary } from '@/lib/agentTeam/types';
import { useMenu } from '@/lib/hooks/useMenu';
import type { Agent, AgentId, TaskItem } from '@/types/dashboard';

interface TaskQueueViewProps {
  tasks: TaskItem[];
  agents: Agent[];
  onToggleTask: (taskId: string) => void;
  onRaisePriority: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  onNewTask: () => void;
  /** The swarm has changed the progress of a task. */
  onTaskUpdated: (task: TaskItem) => void;
}

type State = 'waiting' | 'running' | 'finished';
type Actions = Pick<TaskQueueViewProps, 'onToggleTask' | 'onRaisePriority' | 'onDeleteTask'> & { onSwarm: (task: TaskItem) => void };

const COLUMNS: Array<{ state: State; title: string; empty: string; box: string; dot: string }> = [
  { state: 'waiting', title: 'Waiting', empty: 'Nothing is waiting.', box: 'border-stone-200 bg-stone-100/60', dot: 'bg-stone-400' },
  { state: 'running', title: 'In progress', empty: 'The team is free. Start a task and follow it here.', box: 'border-amber-200/80 bg-amber-50/60', dot: 'bg-amber-500' },
  { state: 'finished', title: 'Finished', empty: 'What the team has finished stands here.', box: 'border-emerald-200/80 bg-emerald-50/50', dot: 'bg-emerald-500' },
];
const VIEWS: Array<{ id: 'board' | 'list' | 'agents'; label: string; icon: LucideIcon }> = [
  { id: 'board', label: 'Board', icon: Columns3 },
  { id: 'list', label: 'List', icon: List },
  { id: 'agents', label: 'By agent', icon: Users },
];
const PRIORITIES: Array<TaskItem['priority']> = ['Critical', 'High', 'Medium', 'Low'];
/** So many tasks of a column are shown at first. */
const SHOWN = 12;

/** Only what is more important than usual gets a mark. */
function PriorityMark({ priority }: { priority: TaskItem['priority'] }) {
  if (priority !== 'Critical' && priority !== 'High') return null;
  return <span className={`shrink-0 rounded-full px-2 text-2xs font-semibold leading-5 ${priority === 'Critical' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'}`}>{priority}</span>;
}

/** What is not needed every day: priority, swarm and delete. */
function MoreMenu({ task, run, onRaisePriority, onDeleteTask, onSwarm }: { task: TaskItem; run?: TeamRunSummary } & Actions) {
  const { open, setOpen, root } = useMenu();
  const line = 'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors';
  const choose = (action: () => void) => () => {
    setOpen(false);
    action();
  };
  return (
    <div ref={root} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label={`More for ${task.title}`} title="More" onClick={() => setOpen(!open)} className="btn btn-ghost btn-icon h-7.5 min-h-7.5 w-7.5 rounded-lg">
        <Ellipsis className="h-4 w-4" aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label={`More for ${task.title}`} className="absolute right-0 top-full z-30 mt-1 w-56 rounded-xl border border-stone-200 bg-white p-1 shadow-xl animate-in fade-in slide-in-from-top">
          {!isDone(task) && task.priority !== 'Critical' && (
            <button type="button" role="menuitem" onClick={choose(() => onRaisePriority(task.id))} className={`${line} text-stone-700 hover:bg-stone-100`}><ArrowUp className="h-4 w-4 text-amber-600" aria-hidden /> Raise the priority</button>
          )}
          {!run && (
            <button type="button" role="menuitem" onClick={choose(() => onSwarm(task))} className={`${line} items-start text-stone-700 hover:bg-stone-100`}>
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
              <span>Open in the swarm<span className="block text-2xs font-normal text-stone-600">The four agents work one after the other, also in a folder of this PC</span></span>
            </button>
          )}
          <button type="button" role="menuitem" onClick={choose(() => onDeleteTask(task.id))} className={`${line} text-rose-700 hover:bg-rose-50`}><Trash2 className="h-4 w-4" aria-hidden /> Delete</button>
        </div>
      )}
    </div>
  );
}

const Who = ({ task }: { task: TaskItem }) => (
  <span className="flex items-center gap-1.5 text-[12px] font-semibold text-stone-700">
    <AgentAvatar id={task.assignedAgent.toLowerCase() as AgentId} size="xs" /> {task.assignedAgent === 'SUSI' ? 'Whole team' : task.assignedAgent}
  </span>
);

function TaskCard({ task, run, ...actions }: { task: TaskItem; run?: TeamRunSummary } & Actions) {
  return (
    <li className="space-y-2.5 rounded-xl border border-stone-200/80 bg-white p-3 shadow-2xs transition-[border-color,box-shadow] hover:border-amber-300 hover:shadow-sm">
      <div className="flex items-start gap-2.5">
        <DoneButton task={task} onToggle={actions.onToggleTask} />
        <div className="min-w-0 flex-1">
          <h3 className="text-xs font-semibold leading-snug text-stone-900 [overflow-wrap:anywhere]">{task.title}</h3>
          {task.description && <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-stone-600">{task.description}</p>}
        </div>
        <PriorityMark priority={task.priority} />
      </div>
      <TaskTeamLine run={run} />
      <RunProgress run={run} title={task.title} />
      <div className="flex items-center gap-1.5">
        <Who task={task} />
        <span className="ml-auto" />
        <MoreMenu task={task} run={run} {...actions} />
        <TaskTeamButton task={task} run={run} />
      </div>
    </li>
  );
}

function Column({ column: { title, empty, box, dot }, tasks, runs, children, ...actions }: {
  column: (typeof COLUMNS)[number];
  tasks: TaskItem[];
  runs: Map<string, TeamRunSummary>;
  children?: React.ReactNode;
} & Actions) {
  const [all, setAll] = useState(false);
  const shown = all ? tasks : tasks.slice(0, SHOWN);
  return (
    <section aria-label={title} className={`flex min-w-0 flex-col gap-3 rounded-2xl border p-3 ${box}`}>
      <header className="flex items-center gap-2 px-1 pt-0.5">
        <span className={`h-2.5 w-2.5 rounded-full ${dot}`} aria-hidden />
        <h2 className="text-sm font-semibold text-stone-900">{title}</h2>
        <span className="ml-auto text-xs font-semibold tabular-nums text-stone-600">{tasks.length}</span>
      </header>
      {shown.length
        ? <ul className="space-y-2.5">{shown.map((task) => <TaskCard key={task.id} task={task} run={runs.get(task.id)} {...actions} />)}</ul>
        : <p className="text-pretty px-1 py-3 text-center text-[12px] text-stone-600">{empty}</p>}
      {tasks.length > shown.length && <button type="button" onClick={() => setAll(true)} className="btn btn-plain">Show all {tasks.length}</button>}
      {children}
    </section>
  );
}

/** All tasks: what waits, what the team works on and what it has finished. */
export default function TaskQueueView({ tasks, agents, onToggleTask, onRaisePriority, onDeleteTask, onNewTask, onTaskUpdated }: TaskQueueViewProps) {
  const [view, setView] = useState<(typeof VIEWS)[number]['id']>('board');
  const [search, setSearch] = useState('');
  const [agent, setAgent] = useState('');
  const [priority, setPriority] = useState('');
  const [swarmTask, setSwarmTask] = useState<TaskItem | null>(null);
  const runs = useTaskRuns();

  // The team has a task from its start on, even while its progress is still 0%.
  const stateOf = (task: TaskItem): State => (isDone(task) ? 'finished' : runs.has(task.id) || task.progress > 0 ? 'running' : 'waiting');
  const words = search.trim().toLowerCase();
  const found = tasks.filter((task) =>
    (!words || `${task.title} ${task.description ?? ''} ${task.assignedAgent} ${task.category}`.toLowerCase().includes(words))
    && (!agent || task.assignedAgent === agent)
    && (!priority || task.priority === priority));
  const filtered = Boolean(words || agent || priority);
  const amount = (state: State) => tasks.filter((task) => stateOf(task) === state).length;
  const actions: Actions = { onToggleTask, onRaisePriority, onDeleteTask, onSwarm: setSwarmTask };

  return (
    <div className="space-y-5 animate-in fade-in">
      <PageTitle
        icon={ListChecks}
        title="Tasks"
        text={tasks.length ? `${amount('running')} in progress, ${amount('waiting')} waiting, ${amount('finished')} finished` : 'What your team should do, what it is doing and what it has done.'}
      />

      <div className="card flex flex-wrap items-center gap-2 p-2.5">
        <div className="relative min-w-0 flex-1 basis-60">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-500" aria-hidden />
          <input value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search the tasks" placeholder="Search the tasks" className="field w-full pl-9 pr-9" />
          {search && <button type="button" aria-label="Clear the search" onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-stone-500 hover:text-stone-900"><X className="h-3.5 w-3.5" aria-hidden /></button>}
        </div>
        <select aria-label="Agent" value={agent} onChange={(event) => setAgent(event.target.value)} className="field max-sm:flex-1">
          <option value="">Every agent</option>
          {TEAM_AGENT_IDS.map((id) => <option key={id} value={id}>{id === 'SUSI' ? 'Whole team' : `${id} (${TEAM_AGENTS[id].role})`}</option>)}
        </select>
        <select aria-label="Priority" value={priority} onChange={(event) => setPriority(event.target.value)} className="field max-sm:flex-1">
          <option value="">Every priority</option>
          {PRIORITIES.map((item) => <option key={item}>{item}</option>)}
        </select>
        <div role="group" aria-label="How the tasks are shown" className="flex rounded-xl bg-stone-100 p-1 max-sm:w-full">
          {VIEWS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              onClick={() => setView(id)}
              className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-[12px] font-semibold transition-colors ${view === id ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-600 hover:text-stone-900'}`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
            </button>
          ))}
        </div>
      </div>

      {filtered && !found.length ? (
        <div className="card space-y-3 p-10 text-center">
          <p className="text-sm text-stone-700">No task fits.</p>
          <button type="button" onClick={() => { setSearch(''); setAgent(''); setPriority(''); }} className="btn btn-plain">Show all tasks</button>
        </div>
      ) : view === 'board' ? (
        <div className="grid items-start gap-4 md:grid-cols-3">
          {COLUMNS.map((column) => (
            <Column key={column.state} column={column} tasks={found.filter((task) => stateOf(task) === column.state)} runs={runs} {...actions}>
              {column.state === 'waiting' && <button type="button" onClick={onNewTask} className="btn btn-plain border-dashed"><Plus className="h-4 w-4" aria-hidden /> New task</button>}
            </Column>
          ))}
        </div>
      ) : view === 'list' ? (
        <ul className="card divide-y divide-stone-100 px-4">
          {found.map((task) => {
            const run = runs.get(task.id);
            return (
              <li key={task.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 sm:flex-nowrap">
                <div className="flex min-w-0 flex-1 items-start gap-3 max-sm:basis-full">
                  <DoneButton task={task} onToggle={onToggleTask} />
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-xs font-semibold text-stone-900" title={task.title}>{task.title}</h2>
                    {run ? <TaskTeamLine run={run} className="mt-0.5" /> : task.description && <p className="truncate text-[12px] text-stone-600">{task.description}</p>}
                  </div>
                </div>
                <PriorityMark priority={task.priority} />
                <span className="w-28 shrink-0"><Who task={task} /></span>
                <div className="w-32 shrink-0 max-md:hidden">{run ? <RunProgress run={run} title={task.title} /> : null}</div>
                <div className="ml-auto flex w-28 shrink-0 items-center justify-end gap-1.5">
                  <MoreMenu task={task} run={run} {...actions} />
                  <TaskTeamButton task={task} run={run} />
                </div>
              </li>
            );
          })}
          {!found.length && <li className="py-10 text-center text-xs text-stone-600">There are no tasks yet.</li>}
        </ul>
      ) : (
        <div className="grid items-start gap-4 md:grid-cols-2">
          {agents.map(({ id, name }) => {
            const own = found.filter((task) => task.assignedAgent.toLowerCase() === id);
            const team = id.toUpperCase();
            return (
              <section key={id} aria-label={name} className="card min-w-0 p-4">
                <header className="mb-3 flex items-center gap-3">
                  <AgentAvatar id={id} size="md" />
                  <div>
                    <h2 className="card-title">{name}</h2>
                    <p className="text-[12px] text-stone-600">{isTeamAgentId(team) && TEAM_AGENTS[team].role}</p>
                  </div>
                  <span className="ml-auto text-[12px] text-stone-600">{own.length} {own.length === 1 ? 'task' : 'tasks'}</span>
                </header>
                {own.length
                  ? <ul className="-mr-1 max-h-96 space-y-2.5 overflow-y-auto pr-1">{own.map((task) => <TaskCard key={task.id} task={task} run={runs.get(task.id)} {...actions} />)}</ul>
                  : <p className="py-3 text-center text-xs text-stone-500">No tasks</p>}
              </section>
            );
          })}
        </div>
      )}

      <MultiAgentSwarmModal isOpen={Boolean(swarmTask)} task={swarmTask} onClose={() => setSwarmTask(null)} onTaskUpdated={onTaskUpdated} />
    </div>
  );
}
