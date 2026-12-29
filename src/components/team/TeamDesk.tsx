'use client';

import React, { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { X } from 'lucide-react';
import { addNotification, mutedNotifications, type NotificationKind } from '@/backend/services/notificationService';
import { getUserSettings } from '@/backend/services/userSettingsService';
import { onOpenTeamTask, openTeamTask, setTeamOwner, useTeam } from '@/lib/agentTeam/client';
import { isFinished, type TeamRunStatus } from '@/lib/agentTeam/types';
import { useAuth } from '@/lib/auth/AuthContext';
import { setRunningTasks, showNews } from '@/lib/desktop/shell';
import { useToast } from '@/lib/toast/ToastContext';
import TeamRunView from './TeamRunView';
import TesterWindow from './TesterWindow';

/** One task in a window above the page, opened from the task list, the Agents page or Agent Town. */
function TaskWindow({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    return () => before?.focus?.();
  }, []);
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-3 backdrop-blur-xs sm:p-6" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label="Team task" tabIndex={-1} className="relative flex max-h-full w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-stone-200 bg-[#FDFBF7] shadow-2xl outline-none">
        <div className="flex items-center justify-between border-b border-stone-200 px-4 py-2.5">
          <p className="text-xs font-bold text-stone-700">Team task</p>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900"><X className="h-4 w-4" /></button>
        </div>
        <div className="overflow-y-auto p-4 sm:p-5"><TeamRunView key={taskId} taskId={taskId} onOpen={openTeamTask} onRemoved={onClose} /></div>
      </div>
    </div>
  );
}

/** Tells the person when a task ends or needs them, wherever they are, also in another program. It also goes into the bell. */
function TeamNews({ owner }: { owner: string }) {
  const { runs } = useTeam();
  const { success, warning, error, info } = useToast();
  const known = useRef(new Map<string, TeamRunStatus>());
  useEffect(() => {
    for (const run of runs) {
      const before = known.current.get(run.taskId);
      known.current.set(run.taskId, run.status);
      if (!before || before === run.status || isFinished(before)) continue;
      const tell = (kind: NotificationKind, show: typeof success, title: string, message: string) => {
        if (mutedNotifications(owner).includes(kind)) return;
        show(title, message);
        void showNews(title, message);
        addNotification(owner, { title, message, type: kind === 'finished' ? 'task' : 'alert', taskId: run.taskId });
      };
      if (run.status === 'needs_choice') tell('decision', info, 'Pick a design', `The team is waiting for you: ${run.title}`);
      else if (run.status === 'failed') tell('interrupted', error, 'A task was interrupted', `${run.title}. ${run.error ?? ''}`);
      else if (run.status === 'completed') {
        if (run.verdict === 'issues') tell('finished', warning, 'Finished, but some tests still fail', run.title);
        else tell('finished', success, run.verdict === 'passed' ? 'Finished and tested' : 'Finished', run.title);
      }
    }
  }, [owner, runs, success, warning, error, info]);

  const running = runs.filter((run) => run.status === 'queued' || run.status === 'running').length;
  useEffect(() => {
    void setRunningTasks(running);
  }, [running]);
  // Nobody would hear of the end of a task after signing out.
  useEffect(() => () => void setRunningTasks(0), []);
  return null;
}

const WITHOUT_TEAM = ['/login', '/signup', '/forgot-password', '/reset-password', '/auth/mfa', '/setup'];

/** The parts of the agent team that are there on every page. */
export default function TeamDesk() {
  const { user, isLoading } = useAuth();
  const pathname = usePathname();
  const [opened, setOpened] = useState<{ taskId: string; account: string | null } | null>(null);
  const account = user?.id ?? null;

  useEffect(() => {
    if (!isLoading) setTeamOwner(account);
  }, [account, isLoading]);
  // Brings the choices about notifications to this computer.
  useEffect(() => {
    if (account) void getUserSettings(account).catch(() => {});
  }, [account]);
  useEffect(() => onOpenTeamTask((taskId) => setOpened({ taskId, account })), [account]);

  if (WITHOUT_TEAM.includes(pathname)) return null;
  return (
    <>
      <TeamNews owner={account ?? 'guest'} />
      <TesterWindow />
      {opened?.account === account && <TaskWindow taskId={opened.taskId} onClose={() => setOpened(null)} />}
    </>
  );
}
