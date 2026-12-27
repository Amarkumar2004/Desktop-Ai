'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { testProject } from '@/lib/agentTeam/browserTester';
import { claimTest, finishTest, leaveTest, openTeamTask, reportTesting, useTeam } from '@/lib/agentTeam/client';
import type { BrowserTest, ProjectFile } from '@/lib/agentTeam/types';
import { ProgressBar, TeamAvatar } from './look';

interface Session { taskId: string; jobId: string; title: string; files: ProjectFile[]; tests: BrowserTest[] }

/** A window that is in view takes the test first. One that is not waits this long. */
const HIDDEN_WAIT_MS = 20_000;
const REPORT_EVERY_MS = 700;
const MAX_ATTEMPTS = 2;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Where SUSI uses a finished project like a visitor. It works on every page of the app, and the person
 * can watch it. The project runs in a sandboxed frame and cannot reach SUSI.
 */
export default function TesterWindow() {
  const { runs } = useTeam();
  const [session, setSession] = useState<Session | null>(null);
  const [progress, setProgress] = useState({ share: 0, label: '' });
  const [size, setSize] = useState({ width: 1280, height: 800 });
  const [large, setLarge] = useState(false);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const stage = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const attempts = useRef(new Map<string, number>());
  const busy = useRef(false);

  const offered = runs.flatMap((run) => (run.browserJob && !run.browserJob.claimed ? [`${run.taskId} ${run.browserJob.id}`] : [])).join(',');
  useEffect(() => {
    if (!offered || session) return;
    const claim = async () => {
      const next = offered.split(',').map((item) => item.split(' ')).find(([, id]) => (attempts.current.get(id) ?? 0) < MAX_ATTEMPTS);
      if (!next || busy.current) return;
      const [taskId, jobId] = next;
      busy.current = true;
      attempts.current.set(jobId, (attempts.current.get(jobId) ?? 0) + 1);
      const job = await claimTest(taskId, jobId).catch(() => null);
      if (!job) { busy.current = false; return; }
      setProgress({ share: 0, label: 'Opening the project' });
      setSession({ taskId, jobId, ...job });
    };
    const timer = setTimeout(() => void claim(), document.hidden ? HIDDEN_WAIT_MS : 0);
    return () => clearTimeout(timer);
  }, [offered, session]);

  useEffect(() => {
    if (!session) return;
    const { taskId, jobId, title, files, tests } = session;
    const controller = new AbortController();
    let reported = 0;
    const work = async () => {
      const report = await testProject(files, tests, {
        signal: controller.signal,
        show: (html, wanted) => {
          const frame = document.createElement('iframe');
          frame.title = `SUSI is testing ${title}`;
          frame.setAttribute('sandbox', 'allow-scripts allow-forms');
          frame.tabIndex = -1;
          Object.assign(frame.style, { width: `${wanted.width}px`, height: `${wanted.height}px`, border: '0', background: '#fff', display: 'block' });
          frame.srcdoc = html;
          setSize(wanted);
          holder.current?.replaceChildren(frame);
          return frame;
        },
        onProgress: (share, label) => {
          setProgress({ share, label });
          if (Date.now() - reported < REPORT_EVERY_MS) return;
          reported = Date.now();
          // The task was stopped, or another window has taken over.
          reportTesting(taskId, jobId, share, label).then((wanted) => { if (!wanted) controller.abort(); }, () => { /* The next report tries again. */ });
        },
      });
      for (let attempt = 1; ; attempt++) {
        try {
          await finishTest(taskId, jobId, report);
          return;
        } catch (error) {
          if (attempt === 3 || controller.signal.aborted) throw error;
          await pause(1_500 * attempt);
        }
      }
    };
    work().catch((error) => {
      if (!controller.signal.aborted) console.warn('The browser test did not finish:', error);
    }).finally(() => {
      busy.current = false;
      setSession((current) => (current === session ? null : current));
    });
    const leave = () => leaveTest(taskId, jobId);
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      controller.abort();
    };
  }, [session]);

  const open = session !== null;
  useEffect(() => {
    const element = stage.current;
    if (!open || !element) return;
    const observer = new ResizeObserver(() => setRoom({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, [open]);

  if (!session) return null;
  const scale = Math.min(room.width / size.width, room.height / size.height);

  return (
    <section
      aria-label="SUSI is testing a project"
      className={`fixed bottom-4 left-4 z-[55] overflow-hidden rounded-2xl border border-stone-300 bg-white shadow-2xl transition-[width] duration-300 motion-reduce:transition-none ${large ? 'w-[min(1060px,calc(100vw-2rem))]' : 'w-[min(368px,calc(100vw-2rem))]'}`}
    >
      <header className="flex items-center gap-2.5 px-3 py-2">
        <TeamAvatar id="SUSI" size="xs" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-xs font-bold text-stone-900">SUSI is testing {session.title}</h2>
          <p className="truncate text-[11px] text-stone-500" title={progress.label}>{progress.label}</p>
        </div>
        <button type="button" onClick={() => openTeamTask(session.taskId)} className="shrink-0 rounded-lg px-2 py-1 text-[11px] font-semibold text-stone-600 hover:bg-stone-100 hover:text-stone-900">Open task</button>
        <button type="button" onClick={() => setLarge(!large)} aria-label={large ? 'Make the test window smaller' : 'Make the test window larger'} className="shrink-0 rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900">
          {large ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>
      </header>
      <ProgressBar value={progress.share * 100} label="Test progress" tone="bg-blue-600" className="h-1 rounded-none" />
      {/* Clicks belong to SUSI here, not to the person watching. */}
      <div ref={stage} className="pointer-events-none relative aspect-[16/10] w-full overflow-hidden bg-stone-200">
        <div ref={holder} className="absolute left-0 top-0 origin-top-left shadow-md" style={{ width: size.width, height: size.height, transform: `translate(${(room.width - size.width * scale) / 2}px, ${(room.height - size.height * scale) / 2}px) scale(${scale})` }} />
      </div>
    </section>
  );
}
