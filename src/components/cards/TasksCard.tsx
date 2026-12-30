'use client';

import React from 'react';
import { ArrowRight, ListChecks, Plus } from 'lucide-react';
import TaskRow, { isDone } from '@/components/team/TaskRow';
import { isFinished, type TeamRunSummary } from '@/lib/agentTeam/types';
import type { TaskItem } from '@/types/dashboard';

interface TasksCardProps {
  tasks: TaskItem[];
  runs: Map<string, TeamRunSummary>;
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
  onNew: () => void;
  onOpenAll: () => void;
}

/** Older finished tasks are on the Tasks page. */
const SHOWN_FINISHED = 3;

/** What the team works on, and what it finished last. */
export default function TasksCard({ tasks, runs, onToggle, onDelete, onNew, onOpenAll }: TasksCardProps) {
  const isRunning = ({ id }: TaskItem) => {
    const run = runs.get(id);
    return Boolean(run && !isFinished(run.status));
  };
  const open = tasks.filter((task) => !isDone(task)).sort((a, b) => Number(isRunning(b)) - Number(isRunning(a)));
  const shown = [...open, ...tasks.filter(isDone).slice(0, SHOWN_FINISHED)];

  return (
    <section aria-labelledby="tasks-title" className="card flex flex-col p-4 wide:max-h-[48%]">
      <header className="flex min-h-7.5 items-center gap-2">
        <ListChecks className="h-4.5 w-4.5 text-amber-500" aria-hidden />
        <h2 id="tasks-title" className="card-title">Tasks</h2>
        {open.length > 0 && <span className="text-[12px] text-stone-500">{open.length} open</span>}
        {tasks.length > 0 && <button type="button" onClick={onOpenAll} className="btn btn-ghost btn-small -mr-1.5 ml-auto">All tasks <ArrowRight className="h-3.5 w-3.5" aria-hidden /></button>}
      </header>
      {shown.length ? (
        <>
          <ul className="-mr-1 mt-3 max-h-96 min-h-0 space-y-2 overflow-y-auto pr-1 wide:max-h-none">
            {shown.map((task) => <TaskRow key={task.id} task={task} run={runs.get(task.id)} onToggle={onToggle} onDelete={onDelete} />)}
          </ul>
          <button type="button" onClick={onNew} className="btn btn-soft mt-3 w-full"><Plus className="h-4 w-4" aria-hidden /> New task</button>
        </>
      ) : (
        <div className="flex flex-col items-center gap-2.5 px-1 pt-3 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-amber-100 text-amber-600"><ListChecks className="h-6 w-6" aria-hidden /></span>
          <div>
            <p className="text-sm font-semibold text-stone-900">Give your team its first task</p>
            <p className="mt-1 text-pretty text-xs text-stone-600">A website, some research or a comparison. Here you see how far it is.</p>
          </div>
          <button type="button" onClick={onNew} className="btn btn-primary"><Plus className="h-4 w-4" aria-hidden /> New task</button>
        </div>
      )}
    </section>
  );
}
