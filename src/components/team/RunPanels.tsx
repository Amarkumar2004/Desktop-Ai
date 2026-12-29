'use client';

/** What the team found, compared, wrote and tested. One panel for each kind of work. */
import React, { useState } from 'react';
import { AlertTriangle, Check, CircleDashed, Copy, FileCode2, Globe, Loader2, Search, Trophy, X } from 'lucide-react';
import type { DesignOption, ProjectFile, TeamCheck, TeamRunSnapshot, TeamTestRound } from '@/lib/agentTeam/types';
import { useToast } from '@/lib/toast/ToastContext';
import { AGENT_LOOK, ProgressBar, TeamAvatar } from './look';
import { ExternalLink } from './Markdown';
import SpecialistFace from './SpecialistFace';

const heading = 'text-[11px] font-bold uppercase tracking-wider text-stone-500';
const siteName = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };
const size = (bytes: number) => (bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`);

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="p-10 text-center text-xs text-stone-500">{children}</p>;
}

// ── Files ──────────────────────────────────────────────

export function FilesPanel({ run, files }: { run: TeamRunSnapshot; files: ProjectFile[] }) {
  const { success, error } = useToast();
  const [picked, setPicked] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  if (!run.files.length) return <Empty>LEX lists the files here before the first one is written.</Empty>;
  const path = picked && run.files.some((file) => file.path === picked) ? picked : (run.files.find((file) => file.status === 'working') ?? run.files[0]).path;
  const info = run.files.find((file) => file.path === path);
  const writer = run.helpers.find((helper) => helper.id === info?.helperId);
  const content = files.find((file) => file.path === path)?.content;

  const copy = async () => {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1_800);
      success('Copied', path);
    } catch {
      error('Copying did not work', 'Select the text and copy it yourself.');
    }
  };

  return (
    <div className="grid gap-3 lg:grid-cols-[230px_minmax(0,1fr)]">
      <ul className="space-y-1">
        {run.files.map((file) => (
          <li key={file.path}>
            <button type="button" aria-current={file.path === path} onClick={() => setPicked(file.path)} title={file.purpose}
              className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${file.path === path ? 'border-violet-300 bg-violet-50 text-violet-900' : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'}`}>
              {file.status === 'done' ? <FileCode2 className="h-3.5 w-3.5 shrink-0 text-violet-600" aria-label="written" />
                : file.status === 'working' ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-violet-600 motion-reduce:animate-none" aria-label="being written" />
                  : <CircleDashed className="h-3.5 w-3.5 shrink-0 text-stone-400" aria-label="not written yet" />}
              <span className="truncate font-mono text-[11.5px]">{file.path}</span>
              <span className="ml-auto shrink-0 font-mono text-[10px] tabular-nums text-stone-500">{file.bytes ? size(file.bytes) : ''}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="min-w-0 overflow-hidden rounded-xl border border-stone-800 bg-stone-900">
        <div className="flex items-center gap-2 border-b border-stone-700 px-3 py-1.5 text-[11px] text-stone-300">
          <span className="truncate font-mono">{path}</span>
          {info?.purpose && <span className="hidden truncate text-stone-400 md:inline">{info.purpose}{writer && ` (written by ${writer.name}, ${writer.role})`}</span>}
          <button type="button" onClick={() => void copy()} disabled={!content} className="ml-auto flex shrink-0 items-center gap-1 rounded-md px-2 py-1 font-semibold hover:bg-stone-800 disabled:opacity-40">
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />} {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <pre tabIndex={0} aria-label={`Contents of ${path}`} className="max-h-[560px] min-h-40 overflow-auto p-3 font-mono text-[11.5px] leading-relaxed text-stone-100">
          {content ?? (info?.status === 'working' ? `${writer?.name ?? 'LEX'} is writing this file now (${size(info.bytes)} so far).` : info?.status === 'done' ? 'Loading...' : 'This file is not written yet.')}
        </pre>
      </div>
    </div>
  );
}

// ── Research ───────────────────────────────────────────

export function ResearchPanel({ run }: { run: TeamRunSnapshot }) {
  const helpers = run.helpers.filter((helper) => helper.agent === 'SPY' || helper.sources.length > 0);
  return (
    <div className="space-y-4">
      {run.requirements.length > 0 && (
        <section className="space-y-2">
          <h4 className={heading}>What it must do</h4>
          <ol className="grid gap-1.5 sm:grid-cols-2">
            {run.requirements.map((item) => (
              <li key={item.id} className="flex items-start gap-2 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-700">
                <span className="mt-px shrink-0 rounded bg-blue-50 px-1 font-mono text-[10px] font-bold text-blue-800">{item.id}</span>
                <span className="[overflow-wrap:anywhere]">{item.text}{!item.must && <span className="text-stone-500"> (nice to have)</span>}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
      {!helpers.length ? <Empty>{run.phases.some((phase) => phase.id === 'research' && phase.status !== 'done') ? 'SPY sends specialists to different websites as soon as the plan is ready.' : 'This task needed no research.'}</Empty> : (
        <section className="space-y-2">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h4 className={heading}>What the specialists found</h4>
            {run.researchNote && <p className="text-[11px] text-stone-500">{run.researchNote}</p>}
          </div>
          <div className="grid gap-3 xl:grid-cols-3">
            {helpers.map((helper) => (
              <article key={helper.id} className="space-y-2.5 rounded-xl border border-stone-200 bg-white p-3">
                <header>
                  <h5 className="flex items-center gap-1.5 text-xs font-bold text-stone-900">{helper.specialist ? <SpecialistFace id={helper.specialist} size={24} /> : <Search className="h-3.5 w-3.5 text-amber-600" />}{helper.name}: {helper.job}</h5>
                  <p className="mt-0.5 text-[11px] text-stone-500">{helper.role ? `${helper.role}. ` : ''}{helper.activity}</p>
                </header>
                {helper.sources.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5" aria-label="Websites that were opened">
                    {helper.sources.map((source) => (
                      <li key={source.url}><ExternalLink href={source.url} title={source.title} className="flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-800 hover:bg-emerald-100"><Globe className="h-3 w-3" />{siteName(source.url)}</ExternalLink></li>
                    ))}
                  </ul>
                )}
                <ul className="space-y-1.5 text-xs text-stone-700">
                  {run.findings.filter((finding) => finding.helperId === helper.id).map((finding, index) => (
                    <li key={index} className="border-l-2 border-amber-200 pl-2 leading-snug [overflow-wrap:anywhere]">
                      {finding.text}{' '}
                      {finding.source
                        ? <ExternalLink href={finding.source.url} title={finding.source.title} className="whitespace-nowrap text-[10.5px] font-semibold text-stone-500 underline decoration-stone-300 hover:text-stone-800">{siteName(finding.source.url)}{finding.source.opened ? '' : ' (search summary only)'}</ExternalLink>
                        : <span className="whitespace-nowrap text-[10.5px] text-stone-400">general knowledge</span>}
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

// ── Designs ────────────────────────────────────────────

/** A small picture of the design: its real colours, fonts and the order of its parts. */
function DesignSketch({ option }: { option: DesignOption }) {
  const { palette, fonts } = option;
  if (!palette) return null;
  const [first, ...parts] = option.layout.map((part) => part.split(/[:.–-]\s/)[0].slice(0, 34));
  const headingFont = { fontFamily: `"${fonts?.heading ?? 'inherit'}", system-ui, sans-serif` };
  return (
    <div aria-hidden className="overflow-hidden rounded-lg border border-stone-200" style={{ background: palette.background, color: palette.text }}>
      <div className="flex items-center justify-between px-3 py-2" style={{ background: palette.surface }}>
        <span className="truncate text-[11px] font-bold" style={headingFont}>{option.name}</span>
        <span className="flex gap-1">{[0, 1, 2].map((dot) => <span key={dot} className="h-1 w-4 rounded-full" style={{ background: palette.muted }} />)}</span>
      </div>
      <div className="space-y-1.5 p-3">
        <p className="text-[13px] font-bold leading-tight" style={headingFont}>{first}</p>
        <span className="block h-3.5 w-16 rounded" style={{ background: palette.accent }} />
        <div className="grid grid-cols-2 gap-1.5 pt-1">
          {parts.slice(0, 4).map((part, index) => <span key={index} className="truncate rounded px-1.5 py-1 text-[9px]" style={{ background: palette.surface, color: palette.text, borderLeft: `2px solid ${palette.accent}` }}>{part}</span>)}
        </div>
      </div>
      <div className="flex h-2">{[palette.background, palette.surface, palette.text, palette.accent, palette.muted].map((color, index) => <span key={index} className="flex-1" style={{ background: color }} />)}</div>
    </div>
  );
}

const SCORES = [['fit', 'Fits the request'], ['clarity', 'Easy to understand'], ['originality', 'Unlike others'], ['simplicity', 'Quick to use']] as const;

export function DesignsPanel({ run, busy, onChoose, onBuild }: { run: TeamRunSnapshot; busy: boolean; onChoose: (optionId: string) => void; onBuild: (optionId: string) => void }) {
  if (!run.options.length) return <Empty>EURO compares the different ways here, each with a score.</Empty>;
  const waiting = run.status === 'needs_choice';
  const web = run.deliverable === 'website' || run.deliverable === 'web_tool';
  return (
    <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-3">
        {run.options.map((option) => {
          const chosen = option.id === run.chosenOptionId;
          return (
            <article key={option.id} className={`flex flex-col gap-3 rounded-xl border bg-white p-3.5 ${chosen ? 'border-emerald-400 ring-2 ring-emerald-100' : 'border-stone-200'}`}>
              <header className="flex items-start gap-2">
                <div className="min-w-0">
                  <h4 className="text-[13px] font-bold text-stone-900">{option.name}</h4>
                  <p className="mt-0.5 text-[11.5px] leading-snug text-stone-600">{option.idea}</p>
                </div>
                {option.total !== null && <p className="ml-auto shrink-0 text-right font-mono text-lg font-bold leading-none tabular-nums text-stone-900">{option.total}<span className="block pt-0.5 text-[9px] font-normal text-stone-500">of 100</span></p>}
              </header>
              {chosen && <p className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-700"><Trophy className="h-3.5 w-3.5" />{waiting ? 'Best score' : web ? 'This one is built' : 'Best way'}</p>}
              <DesignSketch option={option} />
              {option.scores && (
                <dl className="space-y-1.5">
                  {SCORES.map(([key, label]) => (
                    <div key={key} className="grid grid-cols-[110px_1fr_18px] items-center gap-2 text-[10.5px] text-stone-600">
                      <dt>{label}</dt>
                      <dd><ProgressBar value={(option.scores?.[key] ?? 0) * 10} label={label} tone={chosen ? 'bg-emerald-500' : 'bg-stone-400'} className="h-1" /></dd>
                      <dd className="text-right font-mono tabular-nums text-stone-800">{option.scores?.[key]}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {option.reason && <p className="text-[11.5px] leading-snug text-stone-700"><span className="font-semibold">EURO:</span> {option.reason}</p>}
              <div className="space-y-1 text-[11px] leading-snug text-stone-600">
                {option.strengths.slice(0, 3).map((text) => <p key={text} className="flex gap-1.5"><Check className="mt-px h-3 w-3 shrink-0 text-emerald-600" aria-label="Strong point" />{text}</p>)}
                {option.risks.slice(0, 2).map((text) => <p key={text} className="flex gap-1.5"><AlertTriangle className="mt-px h-3 w-3 shrink-0 text-amber-600" aria-label="Risk" />{text}</p>)}
              </div>
              {waiting ? (
                <button type="button" disabled={busy} onClick={() => onChoose(option.id)} className={`mt-auto rounded-xl px-3 py-2 text-xs font-bold shadow-xs disabled:opacity-50 ${chosen ? 'bg-amber-500 text-white hover:bg-amber-600' : 'border border-stone-300 bg-white text-stone-800 hover:bg-stone-50'}`}>Build this design</button>
              ) : web && !chosen && run.status === 'completed' && (
                <button type="button" disabled={busy} onClick={() => onBuild(option.id)} className="mt-auto rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-50 disabled:opacity-50">Build this one too</button>
              )}
            </article>
          );
        })}
      </div>
      {run.borrowedIdeas.length > 0 && <p className="text-[11.5px] text-stone-600"><span className="font-semibold text-stone-800">Also taken from the others:</span> {run.borrowedIdeas.join('; ')}</p>}
    </div>
  );
}

// ── Tests ──────────────────────────────────────────────

const GROUPS: Array<{ source: TeamCheck['source']; title: string }> = [
  { source: 'requirement', title: 'What you asked for' },
  { source: 'page', title: 'Using the pages' },
  { source: 'code', title: 'Reading the code' },
];
const rank = (check: TeamCheck) => (check.status === 'failed' ? (check.severity === 'error' ? 0 : 1) : check.status === 'skipped' ? 2 : 3);
const failures = (round: TeamTestRound) => round.checks.filter((check) => check.status === 'failed' && check.severity === 'error').length;

function CheckRow({ check }: { check: TeamCheck }) {
  const mild = check.status === 'failed' && check.severity === 'warning';
  return (
    <li className="flex items-start gap-2 text-xs">
      {check.status === 'passed' ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-label="Passed" />
        : mild ? <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-label="Could be better" />
          : check.status === 'failed' ? <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" aria-label="Failed" />
            : <CircleDashed className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" aria-label="Not tested" />}
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <p className="text-stone-800">{check.requirementId && <span className="mr-1 font-mono text-[10px] font-bold text-blue-800">{check.requirementId}</span>}{check.title}</p>
        {check.detail && <p className={`mt-0.5 text-[11px] leading-snug ${check.status === 'failed' && !mild ? 'text-rose-700' : 'text-stone-500'}`}>{check.detail}</p>}
      </div>
    </li>
  );
}

export function TestsPanel({ run, busy, onTest }: { run: TeamRunSnapshot; busy: boolean; onTest: () => void }) {
  const last = run.testRounds.at(-1);
  const testing = run.phases.some((phase) => phase.id === 'test' && phase.status === 'working');
  if (!last) return <Empty>{testing ? `SUSI is testing: ${run.agents.SUSI.activity || 'getting ready'}` : 'SUSI uses the finished project like a visitor, specialists read the code, and every result is listed here.'}</Empty>;
  const web = run.deliverable === 'website' || run.deliverable === 'web_tool';
  return (
    <div className="space-y-4">
      {!last.usedInBrowser && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
          <p className="min-w-0 flex-1">{web ? 'Only the code was checked. No SUSI window was open to use the project in a browser.' : 'This kind of project cannot run inside SUSI. The code was read against every requirement, but it was not run.'}</p>
          {web && run.status === 'completed' && <button type="button" disabled={busy} onClick={onTest} className="rounded-xl bg-amber-500 px-3 py-1.5 font-bold text-white shadow-xs hover:bg-amber-600 disabled:opacity-50">Test now</button>}
        </div>
      )}
      {run.testRounds.length > 1 && (
        <ol className="flex flex-wrap gap-1.5 text-[11px]" aria-label="Test rounds">
          {run.testRounds.map((round) => {
            const open = failures(round);
            return <li key={round.round} className={`rounded-lg border px-2 py-1 font-semibold ${open ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>Test {round.round}: {open ? `${open} ${open === 1 ? 'problem' : 'problems'}${round === last ? '' : ', sent back to LEX'}` : 'everything passed'}</li>;
          })}
        </ol>
      )}
      <div className="grid items-start gap-3 xl:grid-cols-3">
        {GROUPS.map(({ source, title }) => {
          const checks = last.checks.filter((check) => check.source === source).sort((a, b) => rank(a) - rank(b));
          return checks.length > 0 && (
            <section key={source} className="space-y-2 rounded-xl border border-stone-200 bg-white p-3">
              <h4 className={`flex justify-between ${heading}`}>{title}<span className="font-mono normal-case tracking-normal">{checks.filter((check) => check.status === 'passed').length} of {checks.length}</span></h4>
              <ul className="space-y-2">{checks.map((check) => <CheckRow key={check.id} check={check} />)}</ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

// ── Log ────────────────────────────────────────────────

export function LogPanel({ run }: { run: TeamRunSnapshot }) {
  if (!run.log.length) return <Empty>Everything the team does is written down here.</Empty>;
  return (
    <ol className="space-y-2">
      {[...run.log].reverse().map((entry, index) => (
        <li key={`${entry.at}-${index}`} className="flex items-start gap-2.5 text-xs">
          <time dateTime={entry.at} className="mt-0.5 shrink-0 font-mono text-[10.5px] tabular-nums text-stone-400">{new Date(entry.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
          <TeamAvatar id={entry.agent} size="xs" />
          <p className="min-w-0 pt-0.5 text-stone-700 [overflow-wrap:anywhere]"><span className={`font-bold ${AGENT_LOOK[entry.agent].text}`}>{entry.agent}{entry.helper ? ` / ${entry.helper}` : ''}</span> {entry.text}</p>
        </li>
      ))}
    </ol>
  );
}
