'use client';

import React from 'react';
import { Check, Trash2 } from 'lucide-react';
import { isFinished, type TeamRunSummary } from '@/lib/agentTeam/types';
import type { TaskItem } from '@/types/dashboard';
import { ProgressBar } from './look';
import { TaskTeamButton, TaskTeamLine } from './TaskTeam';

export const isDone = (task: Pick<TaskItem, 'completed' | 'progress'>) => Boolean(task.completed) || task.progress >= 100;

/** The round box in front of a task. */
export function DoneButton({ task, onToggle }: { task: TaskItem; onToggle: (id: string) => void }) {
  const done = isDone(task);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={`Finished: ${task.title}`}
      title={done ? 'Finished. Click to open it again.' : 'Mark as finished'}
      onClick={() => onToggle(task.id)}
      className={`relative mt-px grid h-5 w-5 shrink-0 place-items-center rounded-full border transition-colors after:absolute after:-inset-2 ${
        done ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-stone-300 bg-white text-transparent hover:border-emerald-500 hover:text-emerald-600'
      }`}
    >
      <Check className="h-3 w-3" strokeWidth={3} aria-hidden />
    </button>
  );
}

/** How far the team is with a task, as long as it works on it. */
export function RunProgress({ run, title }: { run?: TeamRunSummary; title: string }) {
  if (!run || isFinished(run.status)) return null;
  return (
    <div className="flex items-center gap-2">
      <ProgressBar value={run.progress} label={`Progress of ${title}`} />
      <span className="text-2xs font-semibold tabular-nums text-stone-600">{Math.round(run.progress)}%</span>
    </div>
  );
}

interface TaskRowProps {
  task: TaskItem;
  run?: TeamRunSummary;
  onToggle: (id: string) => void;
  onDelete?: (id: string) => void;
}

/** A task in a narrow list: its state, how far it is and the button to start or open it. */
export default function TaskRow({ task, run, onToggle, onDelete }: TaskRowProps) {
  return (
    <li className="group flex items-start gap-2.5 rounded-xl border border-stone-200/80 bg-white p-2.5 transition-colors hover:border-amber-300">
      <DoneButton task={task} onToggle={onToggle} />
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="line-clamp-2 text-xs font-semibold leading-snug text-stone-900 [overflow-wrap:anywhere]" title={task.title}>{task.title}</p>
        <RunProgress run={run} title={task.title} />
        <div className="flex min-h-7.5 items-center gap-1.5">
          {run ? <TaskTeamLine run={run} className="flex-1" /> : <span className="flex-1 text-[12px] text-stone-500">{isDone(task) ? 'Finished' : 'Not started'}</span>}
          {onDelete && (
            <button
              type="button"
              onClick={() => onDelete(task.id)}
              aria-label={`Delete ${task.title}`}
              title="Delete"
              className="grid h-7.5 w-7.5 shrink-0 place-items-center rounded-lg text-stone-400 transition-[color,background-color,opacity] hover:bg-rose-50 hover:text-rose-700 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
          <TaskTeamButton task={task} run={run} />
        </div>
      </div>
    </li>
  );
}
