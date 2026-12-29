'use client';

import React, { useState } from 'react';
import { Download, Loader2, Play, Send, Square, Trash2 } from 'lucide-react';
import { deleteTask } from '@/backend/services/taskService';
import {
  buildDesign, changeProject, chooseDesign, continueTeamTask, removeTeamTask, stopTeamTask, testProjectAgain, useTeamRun,
} from '@/lib/agentTeam/client';
import { specialist } from '@/data/specialists';
import { isFinished, type TeamRunSnapshot } from '@/lib/agentTeam/types';
import { folderName, makeZip } from '@/lib/agentTeam/zip';
import { useToast } from '@/lib/toast/ToastContext';
import { Duration, ProgressBar, StatusPill } from './look';
import Markdown from './Markdown';
import ProjectPreview from './ProjectPreview';
import { DesignsPanel, FilesPanel, LogPanel, ResearchPanel, TestsPanel } from './RunPanels';
import SpecialistFace from './SpecialistFace';
import TeamBoard, { PhaseSteps } from './TeamBoard';
import WorkflowChart from './WorkflowChart';

type Tab = 'workflow' | 'answer' | 'preview' | 'files' | 'research' | 'designs' | 'tests' | 'log';

const complete = (run: TeamRunSnapshot) => run.files.length > 0 && run.files.every((file) => file.status === 'done');
const isWeb = (run: TeamRunSnapshot) => run.deliverable === 'website' || run.deliverable === 'web_tool';

function tabsFor(run: TeamRunSnapshot): Array<{ id: Tab; label: string }> {
  const has = (id: string) => run.phases.some((phase) => phase.id === id);
  const builds = has('build');
  return [
    { id: 'workflow', label: 'Workflow' },
    ...(!builds ? [{ id: 'answer' as const, label: 'Answer' }] : []),
    ...(builds && (isWeb(run) || !run.deliverable) ? [{ id: 'preview' as const, label: 'Preview' }] : []),
    ...(builds ? [{ id: 'files' as const, label: 'Files' }] : []),
    { id: 'research', label: run.findings.length || has('research') ? 'Research' : 'Requirements' },
    ...(has('analysis') || run.options.length ? [{ id: 'designs' as const, label: builds ? 'Designs' : 'Options' }] : []),
    ...(has('test') ? [{ id: 'tests' as const, label: 'Tests' }] : []),
    { id: 'log', label: 'Log' },
  ];
}

/** The tab that shows what is happening now, as long as the user has not picked one. */
function liveTab(run: TeamRunSnapshot): Tab {
  if (run.status === 'needs_choice') return 'designs';
  if (run.answer) return 'answer';
  if (run.status === 'completed' && run.files.length) return isWeb(run) && complete(run) ? 'preview' : 'files';
  return 'workflow';
}

function ChangeForm({ busy, onSend }: { busy: boolean; onSend: (wish: string) => Promise<boolean> }) {
  const [wish, setWish] = useState('');
  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (wish.trim() && await onSend(wish)) setWish('');
  };
  return (
    <form onSubmit={(event) => void send(event)} className="flex flex-col gap-2 rounded-xl border border-stone-200 bg-stone-50 p-2.5 sm:flex-row sm:items-end">
      <label className="min-w-0 flex-1 text-[11px] font-semibold text-stone-600">
        Want something different? LEX changes it and SUSI tests it again.
        <textarea value={wish} rows={2} maxLength={4_000} onChange={(event) => setWish(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void send(event); }}
          placeholder="For example: make the heading bigger and add a contact form" className="mt-1 w-full resize-none rounded-lg border border-stone-200 bg-white p-2 text-xs font-normal text-stone-800 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20" />
      </label>
      <button type="submit" disabled={busy || !wish.trim()} className="flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-amber-600 disabled:opacity-50"><Send className="h-3.5 w-3.5" /> Change it</button>
    </form>
  );
}

/** Everything about one team task: progress, the agents, the result and what can be done with it. */
export default function TeamRunView({ taskId, onOpen, onRemoved }: { taskId: string; onOpen?: (taskId: string) => void; onRemoved?: () => void }) {
  const { run, files, problem } = useTeamRun(taskId);
  const { success, error: showError } = useToast();
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [picked, setPicked] = useState<Tab | null>(null);

  if (!run) {
    return (
      <p className="flex items-center justify-center gap-2 p-12 text-xs text-stone-500" role="status">
        {problem ?? <><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> Loading the task</>}
      </p>
    );
  }

  const act = async (title: string, work: () => Promise<unknown>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    try {
      await work();
      return true;
    } catch (error) {
      showError(title, error instanceof Error ? error.message : 'Try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const finished = isFinished(run.status);
  const tabs = tabsFor(run);
  const wanted = picked ?? liveTab(run);
  const tab = tabs.some((item) => item.id === wanted) ? wanted : tabs[0].id;
  const written = finished && files.length > 0 && complete(run);
  const person = specialist(run.specialist);

  const download = () => {
    const url = URL.createObjectURL(new Blob([makeZip(folderName(run.title), files)], { type: 'application/zip' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${folderName(run.title)}.zip`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    success('Project downloaded', `${folderName(run.title)}.zip`);
  };
  const remove = () => act('The task could not be deleted', async () => {
    await removeTeamTask(taskId);
    await deleteTask(taskId);
    onRemoved?.();
  });

  return (
    <div className="space-y-4">
      <header className="space-y-3">
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold leading-tight text-stone-900 [overflow-wrap:anywhere]">{run.title}</h3>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-stone-500">
              <StatusPill run={run} />
              <Duration from={run.startedAt} to={run.finishedAt ?? (run.status === 'needs_choice' ? run.updatedAt : null)} />
              {person ? <span className="flex items-center gap-1.5"><SpecialistFace id={person.id} size={18} className="rounded" />{person.name}, {person.role}</span>
                : <span>{run.assignedAgent === 'SUSI' ? 'Whole team' : `${run.assignedAgent} alone`}</span>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {!finished && <button type="button" disabled={busy} onClick={() => void act('The task could not be stopped', () => stopTeamTask(taskId))} className="flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 disabled:opacity-50"><Square className="h-3 w-3 fill-current" /> Stop</button>}
            {(run.status === 'failed' || run.status === 'cancelled') && <button type="button" disabled={busy} onClick={() => void act('The task could not continue', () => continueTeamTask(taskId))} className="flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-amber-600 disabled:opacity-50"><Play className="h-3 w-3 fill-current" /> Continue</button>}
            {written && <button type="button" onClick={download} className="flex items-center gap-1.5 rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-stone-700"><Download className="h-3.5 w-3.5" /> Download ZIP</button>}
            {finished && !leaving && <button type="button" onClick={() => setLeaving(true)} aria-label="Delete this task" title="Delete" className="rounded-xl border border-stone-200 bg-white p-2 text-stone-500 hover:text-rose-700"><Trash2 className="h-3.5 w-3.5" /></button>}
          </div>
        </div>
        {leaving && (
          <div role="alertdialog" aria-label="Delete this task?" className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
            <p className="flex-1">Delete this task{files.length ? ' and its project files' : ''}? This cannot be undone.</p>
            <button type="button" disabled={busy} onClick={() => void remove()} className="rounded-lg bg-rose-600 px-3 py-1.5 font-bold text-white hover:bg-rose-700 disabled:opacity-50">Delete</button>
            <button type="button" autoFocus onClick={() => setLeaving(false)} className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 font-semibold text-stone-700">Keep it</button>
          </div>
        )}
        <div className="flex items-center gap-3">
          <ProgressBar value={run.progress} label="Whole task" className="h-2.5" tone={run.status === 'completed' ? 'bg-emerald-500' : 'bg-amber-500'} />
          <span className="shrink-0 font-mono text-sm font-bold tabular-nums text-stone-900">{run.progress}%</span>
        </div>
        <PhaseSteps run={run} />
      </header>

      {run.error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{run.error}</p>}
      {run.status === 'needs_choice' && <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">The team is waiting for you. Pick one of the designs below, and LEX starts to build it.</p>}

      <TeamBoard run={run} />

      <div role="tablist" aria-label="Details of this task" className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-stone-200">
        {tabs.map(({ id, label }) => (
          <button key={id} type="button" role="tab" id={`team-tab-${id}`} aria-selected={tab === id} aria-controls="team-panel" onClick={() => setPicked(id)}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${tab === id ? 'border-amber-500 text-stone-900' : 'border-transparent text-stone-500 hover:text-stone-800'}`}>{label}</button>
        ))}
      </div>
      <div role="tabpanel" id="team-panel" aria-labelledby={`team-tab-${tab}`}>
        {tab === 'workflow' && <WorkflowChart run={run} />}
        {tab === 'answer' && (run.answer ? <Markdown text={run.answer} /> : <p className="p-10 text-center text-xs text-stone-500">The answer appears here while it is written.</p>)}
        {tab === 'preview' && (complete(run) ? <ProjectPreview files={files} title={run.title} />
          : <p className="p-10 text-center text-xs text-stone-500">The project opens here as soon as LEX has written every file{run.files.length ? ` (${run.files.filter((file) => file.status === 'done').length} of ${run.files.length} so far)` : ''}.</p>)}
        {tab === 'files' && <FilesPanel run={run} files={files} />}
        {tab === 'research' && <ResearchPanel run={run} />}
        {tab === 'designs' && <DesignsPanel run={run} busy={busy}
          onChoose={(id) => void act('The design could not be chosen', () => chooseDesign(taskId, id))}
          onBuild={(id) => void act('The design could not be built', async () => { onOpen?.((await buildDesign(taskId, id)).taskId); })} />}
        {tab === 'tests' && <TestsPanel run={run} busy={busy} onTest={() => void act('The test could not start', () => testProjectAgain(taskId))} />}
        {tab === 'log' && <LogPanel run={run} />}
      </div>
      {written && <ChangeForm busy={busy} onSend={(wish) => act('The change could not start', async () => { await changeProject(taskId, wish); setPicked(null); })} />}
    </div>
  );
}
