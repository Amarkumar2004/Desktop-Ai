'use client';

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { AlertTriangle, Check, Copy, Download, FileCode2, FilePlus2, Hammer, Loader2, Play, Plus, RotateCcw, Sparkles, Square, Trash2, X } from 'lucide-react';
import type { VoiceMode } from '@/types/realtimeVoice';
import { useAuth } from '@/lib/auth/AuthContext';
import { getStoredSelectedModel } from '@/lib/ai/providerVault';
import { requestAiText } from '@/lib/ai/requestAiText';
import { titleFromPrompt, type ProjectFile } from '@/lib/agentTeam/types';
import { folderName, makeZip } from '@/lib/agentTeam/zip';
import {
  CODE_KINDS, CODE_SYSTEM_PROMPT, codeHistory, codePrompt, loadCodeWorks, mergeFiles, readAddedFile, readCodeAnswer, saveCodeWorks,
  type CodeAnswer, type CodeKind, type CodeTurn, type CodeWork,
} from '@/lib/codeAssistant/codeHelper';
import { useToast } from '@/lib/toast/ToastContext';
import Markdown from '@/components/team/Markdown';
import { ModelPicker } from '@/components/team/ProjectBuilder';
import ProjectPreview from '@/components/team/ProjectPreview';

interface Props {
  mode?: VoiceMode;
  /** Hands a request to the whole team. */
  onWholeProject?: (request: string) => void;
}

const newWork = (): CodeWork => ({ id: crypto.randomUUID(), title: '', updatedAt: 0, turns: [], files: [] });
const button = 'flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-stone-700 transition-colors hover:border-stone-300 hover:text-stone-950 disabled:opacity-40';

function save(name: string, content: BlobPart, type: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

/** LEX as a code helper: one request, one answer with the finished files, then as many changes as needed. */
export default function CodeAssistantView(props: Props) {
  const { user } = useAuth();
  const owner = user?.id ?? 'guest';
  return <CodeHelper key={owner} owner={owner} {...props} />;
}

function CodeHelper({ owner, mode = 'auto', onWholeProject }: Props & { owner: string }) {
  const { success, error: showError } = useToast();
  const [works, setWorks] = useState(() => loadCodeWorks(owner));
  const [work, setWork] = useState<CodeWork>(() => works[0] ?? newWork());
  const [kind, setKind] = useState<CodeKind>('write');
  const [request, setRequest] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [panel, setPanel] = useState<'code' | 'run'>('code');
  const [copied, setCopied] = useState(false);
  /** The answer that is being written. */
  const [live, setLive] = useState<{ turn: CodeTurn; answer: CodeAnswer; status: string } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const talk = useRef<HTMLOListElement>(null);
  /** False while the user reads something further up. */
  const followTalk = useRef(true);

  useEffect(() => () => abort.current?.abort(), []);

  // Typing in the editor changes the work with every key, so saving waits for a short break.
  useEffect(() => {
    if (!work.updatedAt) return;
    const timer = setTimeout(() => {
      const next = [work, ...loadCodeWorks(owner).filter(({ id }) => id !== work.id)].sort((a, b) => b.updatedAt - a.updatedAt);
      saveCodeWorks(owner, next);
      setWorks(next);
    }, 400);
    return () => clearTimeout(timer);
  }, [work, owner]);

  // The newest words stay in view.
  useEffect(() => {
    if (followTalk.current) talk.current?.scrollTo({ top: talk.current.scrollHeight });
  }, [work.turns, live]);

  const change = (update: (before: CodeWork) => Partial<CodeWork>) => setWork((before) => ({ ...before, ...update(before), updatedAt: Date.now() }));

  const files = live ? mergeFiles(work.files, live.answer.files) : work.files;
  const path = live?.answer.files.at(-1)?.path ?? (files.some((file) => file.path === picked) ? picked : files[0]?.path);
  const current = files.find((file) => file.path === path);
  const canRun = files.some((file) => file.path.endsWith('.html'));
  const showRun = panel === 'run' && canRun && !live;
  const turns = live ? [...work.turns, live.turn] : work.turns;
  const { hint } = CODE_KINDS.find(({ id }) => id === kind)!;

  const ask = async (wish: string, wishKind: CodeKind) => {
    if (live || !wish.trim()) return;
    const controller = new AbortController();
    abort.current = controller;
    const turn: CodeTurn = { id: crypto.randomUUID(), kind: wishKind, request: wish.trim(), answer: '', written: [] };
    let answer: CodeAnswer = { text: '', files: [] };
    const show = (status: string) => setLive({ turn: { ...turn, answer: answer.text }, answer, status });
    followTalk.current = true;
    show('LEX is thinking');
    setRequest('');
    let shownAt = 0;
    try {
      const raw = await requestAiText(codePrompt(wishKind, wish, work.files), getStoredSelectedModel(), mode, 'code', show, {
        systemPrompt: CODE_SYSTEM_PROMPT,
        history: codeHistory(work.turns),
        signal: controller.signal,
        onModel: (label) => { turn.model = label; },
        onText: (text) => {
          if (Date.now() - shownAt < 120) return;
          shownAt = Date.now();
          answer = readCodeAnswer(text, wishKind);
          show(answer.unfinished ? `LEX is writing ${answer.unfinished}` : 'LEX is writing');
        },
      });
      answer = readCodeAnswer(raw, wishKind);
      if (answer.unfinished) turn.problem = `The answer stopped in the middle of ${answer.unfinished}.`;
    } catch (error) {
      turn.problem = controller.signal.aborted ? 'Stopped.' : error instanceof Error ? error.message : 'The AI could not answer.';
      // A half-written file would replace a working one.
      answer = { ...answer, files: answer.files.filter((file) => file.path !== answer.unfinished), unfinished: undefined };
    }
    if (abort.current !== controller) return;
    const done: CodeTurn = { ...turn, answer: answer.text, written: answer.files.map((file) => file.path), unfinished: answer.unfinished };
    change((before) => ({ title: before.title || titleFromPrompt(turn.request), turns: [...before.turns, done], files: mergeFiles(before.files, answer.files) }));
    if (answer.files.length) {
      setPicked((answer.files.find((file) => file.path.endsWith('.html')) ?? answer.files[0]).path);
      setPanel(!turn.problem && answer.files.some((file) => file.path.endsWith('.html')) ? 'run' : 'code');
    } else if (turn.problem) {
      setRequest((typed) => typed || turn.request);
    }
    setLive(null);
  };

  const submit = (event?: FormEvent) => { event?.preventDefault(); void ask(request, kind); };

  const open = (next: CodeWork) => {
    abort.current?.abort();
    abort.current = null;
    setLive(null);
    setWork(next);
    setPicked(null);
    setPanel('code');
    setRequest('');
  };

  const remove = (id: string) => {
    const rest = works.filter((item) => item.id !== id);
    saveCodeWorks(owner, rest);
    setWorks(rest);
    if (id === work.id) open(rest[0] ?? newWork());
  };

  const addFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = [...(event.target.files ?? [])].slice(0, 12);
    event.target.value = '';
    const read = await Promise.all(chosen.map(readAddedFile));
    const added = read.filter((file): file is ProjectFile => file !== null);
    if (added.length < chosen.length) showError('Not every file could be added', 'Only text files up to 400 KB can be used.');
    if (!added.length) return;
    change((before) => ({ title: before.title || added[0].path, files: mergeFiles(before.files, added) }));
    setPicked(added[0].path);
    setPanel('code');
    field.current?.focus();
  };

  const copy = async () => {
    if (!current) return;
    try {
      await navigator.clipboard.writeText(current.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1_800);
    } catch {
      showError('Copying did not work', 'Select the text and copy it yourself.');
    }
  };

  const downloadAll = () => {
    const name = folderName(work.title);
    save(`${name}.zip`, makeZip(name, files), 'application/zip');
    success('ZIP saved', `${files.length} files`);
  };

  return (
    <div className="space-y-4">
      {(works.length > 1 || work.turns.length > 0) && (
        <nav aria-label="Earlier work" className="flex items-center gap-2 overflow-x-auto pb-1">
          <button type="button" onClick={() => { open(newWork()); field.current?.focus(); }} className={`${button} shrink-0`}><Plus className="h-3.5 w-3.5" /> New</button>
          {works.map((item) => (
            <span key={item.id} className={`flex shrink-0 items-center rounded-lg border text-[11px] font-semibold ${item.id === work.id ? 'border-amber-400 bg-amber-50 text-stone-900' : 'border-stone-200 bg-white text-stone-600'}`}>
              <button type="button" aria-current={item.id === work.id} onClick={() => open(item)} title={item.title} className="max-w-48 truncate py-1.5 pl-2.5 pr-1">{item.title}</button>
              <button type="button" onClick={() => remove(item.id)} aria-label={`Delete ${item.title}`} className="p-1.5 text-stone-400 hover:text-rose-700"><Trash2 className="h-3 w-3" /></button>
            </span>
          ))}
        </nav>
      )}

      <div className={`grid items-start gap-4 ${files.length ? 'lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]' : ''}`}>
        <section aria-label="Talk to LEX" className="rounded-2xl border border-stone-200/80 bg-white p-4 shadow-2xs sm:p-5">
          <h2 className="flex items-center gap-2 text-sm font-bold text-stone-900"><FileCode2 className="h-4 w-4 text-amber-600" /> {turns.length ? work.title || 'New code' : 'What code do you need?'}</h2>
          {!turns.length && <p className="mt-1 text-xs text-stone-600">LEX writes or repairs single files at once. For a whole website or app with research, designs and tests, use &quot;Whole project&quot;.</p>}

          {turns.length > 0 && (
            <ol ref={talk} className="mt-3 max-h-[44vh] space-y-4 overflow-y-auto pr-1"
              onScroll={({ currentTarget: list }) => { followTalk.current = list.scrollHeight - list.scrollTop - list.clientHeight < 40; }}>
              {turns.map((turn, index) => {
                const isLive = turn.id === live?.turn.id;
                const isLast = index === turns.length - 1;
                return (
                  <li key={turn.id} className="space-y-2">
                    <p className="ml-6 whitespace-pre-wrap rounded-xl bg-amber-50 px-3 py-2 text-xs text-stone-800 [overflow-wrap:anywhere]">{turn.request.length > 700 ? `${turn.request.slice(0, 700)}…` : turn.request}</p>
                    {turn.answer && <Markdown text={turn.answer} />}
                    {turn.written.length > 0 && (
                      <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500">
                        Written: {turn.written.map((name) => <button key={name} type="button" onClick={() => { setPicked(name); setPanel('code'); }} className="rounded-md border border-violet-200 bg-violet-50 px-1.5 py-0.5 font-mono text-[10.5px] text-violet-900 hover:bg-violet-100">{name}</button>)}
                      </p>
                    )}
                    {isLive && <p role="status" className="flex items-center gap-2 text-xs text-stone-600"><Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-600 motion-reduce:animate-none" /> {live?.status}</p>}
                    {turn.problem && (
                      <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs text-rose-900">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{turn.problem}</span>
                        {isLast && !live && (
                          <button type="button" className={`${button} ml-auto`}
                            onClick={() => void ask(turn.unfinished ? `Your last answer stopped in the middle of ${turn.unfinished}. Write ${turn.unfinished} again, complete.` : turn.request, turn.kind)}>
                            <RotateCcw className="h-3 w-3" /> {turn.unfinished ? 'Finish the file' : 'Try again'}
                          </button>
                        )}
                      </div>
                    )}
                    {!isLive && turn.model && <p className="text-[10.5px] text-stone-400">{turn.model}</p>}
                  </li>
                );
              })}
            </ol>
          )}

          <form onSubmit={submit} className="mt-4 space-y-3">
            <div role="group" aria-label="What LEX should do" className="flex flex-wrap gap-1.5">
              {CODE_KINDS.map(({ id, label }) => (
                <button key={id} type="button" aria-pressed={kind === id} onClick={() => { setKind(id); field.current?.focus(); }}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${kind === id ? 'border-amber-300 bg-amber-100 text-amber-950' : 'border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100'}`}>{label}</button>
              ))}
            </div>
            <textarea ref={field} value={request} rows={turns.length ? 3 : 6} maxLength={60_000} aria-label="Your request" onChange={(event) => setRequest(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) submit(); }}
              placeholder={turns.length ? 'What should change? Or ask something about the code' : hint}
              className="w-full resize-y rounded-xl border border-stone-200 bg-stone-50 p-3 text-[13px] leading-relaxed text-stone-900 outline-none transition-all placeholder:text-stone-400 focus:border-amber-500 focus:bg-white focus:ring-2 focus:ring-amber-500/20" />
            <div className="flex flex-wrap items-center gap-2">
              <ModelPicker />
              <input ref={chooser} type="file" multiple hidden onChange={(event) => void addFiles(event)} />
              <button type="button" disabled={Boolean(live)} onClick={() => chooser.current?.click()} className={button}><FilePlus2 className="h-3.5 w-3.5" /> Add files</button>
              {onWholeProject && <button type="button" disabled={!request.trim()} onClick={() => onWholeProject(request)} title="The four agents research, design, write and test it" className={button}><Hammer className="h-3.5 w-3.5" /> Give it to the team</button>}
              {live ? (
                <button type="button" onClick={() => abort.current?.abort()} className="ml-auto flex items-center gap-2 rounded-xl bg-stone-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-stone-900"><Square className="h-3.5 w-3.5 fill-current" /> Stop</button>
              ) : (
                <button type="submit" disabled={!request.trim()} title="Ctrl + Enter" className="ml-auto flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition-all hover:bg-amber-600 active:scale-98 disabled:opacity-50"><Sparkles className="h-4 w-4" /> {turns.length ? 'Send' : 'Ask LEX'}</button>
              )}
            </div>
          </form>
        </section>

        {files.length > 0 && (
          <section aria-label="Files" className="min-w-0 space-y-3 rounded-2xl border border-stone-200/80 bg-white p-4 shadow-2xs sm:p-5">
            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="View" className="flex rounded-lg border border-stone-200 bg-stone-100 p-0.5">
                {([['code', 'Code', FileCode2], ['run', 'Run', Play]] as const).map(([id, label, Icon]) => (
                  <button key={id} type="button" aria-pressed={(showRun ? 'run' : 'code') === id} disabled={id === 'run' && (!canRun || Boolean(live))} onClick={() => setPanel(id)}
                    title={id === 'run' && !canRun ? 'Only pages (HTML) can run here' : undefined}
                    className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold disabled:opacity-40 ${(showRun ? 'run' : 'code') === id ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'}`}>
                    <Icon className="h-3.5 w-3.5" /> {label}
                  </button>
                ))}
              </div>
              <div className="ml-auto flex items-center gap-1.5">
                {!showRun && <button type="button" onClick={() => void copy()} className={button}>{copied ? <Check className="h-3 w-3 text-emerald-700" /> : <Copy className="h-3 w-3" />} {copied ? 'Copied' : 'Copy'}</button>}
                {!showRun && current && <button type="button" disabled={Boolean(live)} onClick={() => save(current.path.split('/').pop()!, current.content, 'text/plain;charset=utf-8')} className={button}><Download className="h-3 w-3" /> File</button>}
                {files.length > 1 && <button type="button" disabled={Boolean(live)} onClick={downloadAll} className={button}><Download className="h-3 w-3" /> ZIP</button>}
              </div>
            </div>

            {showRun ? <ProjectPreview files={files} title={work.title} /> : (
              <>
                <ul className="flex flex-wrap gap-1.5" aria-label="File list">
                  {files.map((file) => (
                    <li key={file.path} className={`flex items-center rounded-lg border font-mono text-[11px] ${file.path === path ? 'border-violet-300 bg-violet-50 text-violet-950' : 'border-stone-200 bg-white text-stone-600'}`}>
                      <button type="button" aria-current={file.path === path} onClick={() => setPicked(file.path)} className="max-w-56 truncate py-1 pl-2.5 pr-1">{file.path}</button>
                      {live ? <span className="w-2" /> : <button type="button" aria-label={`Remove ${file.path}`} onClick={() => change((before) => ({ files: before.files.filter((item) => item.path !== file.path) }))} className="p-1 text-stone-400 hover:text-rose-700"><X className="h-3 w-3" /></button>}
                    </li>
                  ))}
                </ul>
                {current && (
                  <textarea key={current.path} value={current.content} readOnly={Boolean(live)} spellCheck={false} wrap="off" aria-label={`Contents of ${current.path}`}
                    onChange={(event) => change((before) => ({ files: before.files.map((file) => file.path === current.path ? { ...file, content: event.target.value } : file) }))}
                    onKeyDown={(event) => {
                      // Tab indents, as in every code editor. With Escape the keyboard leaves the field.
                      if (event.key === 'Escape') event.currentTarget.blur();
                      if (event.key !== 'Tab' || event.shiftKey || live) return;
                      event.preventDefault();
                      event.currentTarget.setRangeText('  ', event.currentTarget.selectionStart, event.currentTarget.selectionEnd, 'end');
                      event.currentTarget.dispatchEvent(new Event('input', { bubbles: true }));
                    }}
                    className="block h-[min(65vh,640px)] w-full resize-y rounded-xl border border-stone-800 bg-stone-900 p-3 font-mono text-[12px] leading-relaxed text-stone-100 outline-none focus:ring-2 focus:ring-amber-500/50" />
                )}
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
