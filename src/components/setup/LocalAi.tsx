'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Cpu, Download, HardDrive, MemoryStick, type LucideIcon } from 'lucide-react';
import { lookAtPc, readyModel, setUpLocalAi, sizeOf, stopDownload, suggestedModel, type LocalAiState, type LocalAiStep } from '@/lib/desktop/localAi';
import { OLLAMA, ollamaSetupModels, whatIsMissing } from '@/lib/desktop/ollamaModels';
import { openOllamaDownload } from '@/lib/desktop/setupClient';
import { NumberedStep, Working, primary } from './parts';

const RECHECK_MS = 4_000;
const GB = 1_000_000_000;
const inGB = (bytes: number) => (bytes / GB).toFixed(1);
const STEPS: Array<{ id: LocalAiStep; title: string }> = [
  { id: 'install', title: 'Install Ollama' },
  { id: 'start', title: 'Start Ollama' },
  { id: 'download', title: 'Download the model' },
  { id: 'test', title: 'Try it out' },
];

function Size({ icon: Icon, name, children }: { icon: LucideIcon; name: string; children: string }) {
  return (
    <li className="flex items-center gap-2 rounded-xl bg-stone-100 px-3 py-2">
      <Icon className="h-4 w-4 shrink-0 text-stone-500" aria-hidden />
      <span className="min-w-0"><span className="block text-[12px] leading-tight text-stone-600">{name}</span><strong className="block text-sm leading-tight text-stone-900">{children}</strong></span>
    </li>
  );
}

function DownloadBar({ ai: { model, progress } }: { ai: LocalAiState }) {
  if (!progress) return null;
  const percent = progress.total ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;
  return (
    <>
      <div role="progressbar" aria-label={`Download of ${model}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-2.5 overflow-hidden rounded-full bg-stone-200">
        <i className="block h-full rounded-full bg-amber-500 transition-[width] duration-500" style={{ width: `${percent}%` }} />
      </div>
      <div className="flex items-center justify-between gap-3 text-sm text-stone-700">
        <span className="tabular-nums">{percent}%, {inGB(progress.done)} of {inGB(progress.total)} GB</span>
        <button type="button" className="font-semibold underline underline-offset-2" onClick={stopDownload}>Stop</button>
      </div>
    </>
  );
}

/** What this PC has, the model that fits it best, and one button that does the rest. */
export default function LocalAi({ ai }: { ai: LocalAiState }) {
  const [picked, setPicked] = useState('');
  const { status, step, problem } = ai;
  const pc = sizeOf(ai);
  const working = step !== null;

  // Ollama can also be installed or started by hand. SUSI notices it without a button.
  const waiting = status !== null && !status.ollama.reachable && !working;
  useEffect(() => {
    if (!waiting) return;
    const look = () => { void lookAtPc().catch(() => undefined); };
    window.addEventListener('focus', look);
    const timer = window.setInterval(look, RECHECK_MS);
    return () => { window.removeEventListener('focus', look); window.clearInterval(timer); };
  }, [waiting]);

  if (!status || !pc) return <Working>Looking at this PC</Working>;

  const { ollama, hardware } = status;
  const suggested = suggestedModel(ai);
  const ready = readyModel(ai);
  // Ollama tells its models only while it runs. The one in use is known without it.
  const present = ready && !ollama.reachable ? [ready] : ollama.models;
  const offered = ollamaSetupModels.map((model) => {
    const here = present.includes(model.id);
    return { id: model.id as string, text: model.text as string, sizeGB: model.sizeGB as number, here, missing: here ? '' : whatIsMissing(model, pc) };
  });
  const own = present.filter((id) => !offered.some((model) => model.id === id)).map((id) => ({ id, text: 'One of your own models.', sizeGB: 0, here: true, missing: '' }));
  const models = [...offered, ...own];
  const choice = models.find(({ id, missing }) => id === (working ? ai.model : picked) && !missing)
    ?? models.find(({ id }) => id === (ready ?? suggested)) ?? models.find(({ here }) => here);
  const works = choice !== undefined && choice.id === ready && ollama.reachable;

  const todo = [
    ...(ollama.installed ? [] : [`installs Ollama, the free program that runs it (${OLLAMA.downloadGB} GB)`]),
    ...(ollama.installed && !ollama.reachable ? ['starts Ollama'] : []),
    ...(!choice || choice.here ? [] : [`downloads the model (${choice.sizeGB} GB)`]),
    'tries it out',
  ];
  const at = STEPS.findIndex(({ id }) => id === step);

  return (
    <div className="space-y-4">
      <ul aria-label="What this PC has" className="grid gap-2 sm:grid-cols-3">
        <Size icon={MemoryStick} name="Memory">{`${Math.round(hardware.ramGiB)} GB`}</Size>
        <Size icon={Cpu} name="Graphics memory">{pc.vramGiB ? `${Math.round(pc.vramGiB)} GB` : 'None of its own'}</Size>
        <Size icon={HardDrive} name="Free space">{hardware.freeGiB === null ? 'Not known' : `${Math.floor(hardware.freeGiB)} GB`}</Size>
      </ul>

      {working ? (
        <ol>
          {STEPS.map(({ id, title }, index) => (
            <NumberedStep key={id} number={index + 1} title={title} state={index < at ? 'done' : index === at ? 'now' : 'later'} note={id === 'download' ? ai.model : undefined}>
              {id === 'install' && <Working>{`Windows downloads ${OLLAMA.downloadGB} GB and installs it. This can take some minutes.`}</Working>}
              {id === 'start' && <Working>Waiting for Ollama</Working>}
              {id === 'download' && <DownloadBar ai={ai} />}
              {id === 'test' && <Working>The model answers for the first time. This can take a minute.</Working>}
            </NumberedStep>
          ))}
        </ol>
      ) : (
        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 text-sm font-semibold text-stone-900">{suggested ? 'These models fit your PC' : 'No new model fits this PC'}</legend>
          {models.map(({ id, text, sizeGB, here, missing }) => {
            const chosen = id === choice?.id;
            return (
              <label key={id} className={`flex items-center gap-3 rounded-xl border px-3 py-2 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-amber-500 ${missing ? 'border-stone-100 text-stone-500' : chosen ? 'cursor-pointer border-amber-500 bg-amber-50' : 'cursor-pointer border-stone-200 hover:border-amber-300'}`}>
                <input type="radio" name="local-model" value={id} checked={chosen} disabled={Boolean(missing)} onChange={() => setPicked(id)} className="h-4 w-4 shrink-0 accent-amber-600" />
                <span className="min-w-0 flex-1">
                  <span className={`block text-sm font-semibold ${missing ? '' : 'text-stone-900'}`}>{id}{sizeGB > 0 && <span className="ml-2 text-[12px] font-normal">{sizeGB} GB</span>}</span>
                  <span className={`block text-[12px] ${missing ? '' : 'text-stone-600'}`}>{missing || text}</span>
                </span>
                {id === ready ? <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 text-2xs font-semibold leading-5 text-emerald-800">In use</span>
                  : id === suggested ? <span className="shrink-0 rounded-full bg-amber-500 px-2 text-2xs font-semibold leading-5 text-stone-950">Best for this PC</span>
                    : here && <span className="shrink-0 rounded-full border border-stone-200 bg-white px-2 text-2xs font-semibold leading-5 text-stone-700">On this PC</span>}
              </label>
            );
          })}
        </fieldset>
      )}

      {problem && !working && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-900">
          {problem}{!ollama.installed && <> <button type="button" className="font-bold underline underline-offset-2" onClick={() => void openOllamaDownload()}>Open the page of Ollama</button></>}
        </p>
      )}

      {working ? <p className="text-sm text-stone-700">You can close this and go on. SUSI tells you when it is ready.</p>
        : works ? <p role="status" className="flex items-center gap-2 text-sm font-semibold text-emerald-800"><CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden /> {choice.id} works on this PC, also without internet.</p>
          : choice ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <button type="button" className={primary} onClick={() => void setUpLocalAi(choice.id)}><Download className="h-4 w-4" aria-hidden /> {choice.here ? `Use ${choice.id}` : 'Set up offline AI'}</button>
              <p className="min-w-0 flex-1 basis-60 text-[12px] text-stone-600">SUSI {todo.length > 1 ? `${todo.slice(0, -1).join(', ')} and ${todo.at(-1)}` : todo[0]}.</p>
            </div>
          ) : <p className="text-sm text-stone-700">Use a key instead, or make room on the drive and come back.</p>}

      <p className="text-[12px] text-stone-600">It knows less than an AI with a key and makes more mistakes, above all in languages other than English. To understand your voice, SUSI still needs a key and internet. Without them, write to her.</p>
    </div>
  );
}
