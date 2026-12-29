'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { compatibleOllamaModels, ollamaSetupModels } from '@/lib/desktop/ollamaModels';
import { openOllamaDownload, pullModel, startOllama, testLocalModel, type PullProgress, type SetupStatus } from '@/lib/desktop/setupClient';
import { NumberedStep, Working, primary, secondary, type Work } from './parts';

const RECHECK_MS = 4_000;
const GB = 1_000_000_000;
const inGB = (bytes: number) => (bytes / GB).toFixed(1);

/** An AI on this PC, in the order in which it has to be done. Only the step that is due has a button. */
export default function LocalAi({ status, vram, chosen, tested, work, refresh, onChoose, onTested }: {
  status: SetupStatus;
  vram: number | null;
  chosen: string;
  /** The model that has already answered. */
  tested: string;
  work: Work;
  refresh: () => Promise<SetupStatus>;
  onChoose: (model: string) => void;
  onTested: (model: string) => void;
}) {
  const [progress, setProgress] = useState<PullProgress | null>(null);
  const [asked, setAsked] = useState(false);
  const download = useRef<AbortController | null>(null);
  const { hardware: { ramGiB, freeGiB }, ollama } = status;
  const { busy, run } = work;

  // Ollama is installed in another window. SUSI notices it without a button.
  const waiting = !ollama.reachable && !busy;
  const recheck = useCallback(() => { void refresh().catch(() => undefined); }, [refresh]);
  useEffect(() => {
    if (!waiting) return;
    window.addEventListener('focus', recheck);
    const timer = window.setInterval(recheck, RECHECK_MS);
    return () => { window.removeEventListener('focus', recheck); window.clearInterval(timer); };
  }, [waiting, recheck]);
  useEffect(() => () => download.current?.abort(), []);

  const fitting = compatibleOllamaModels(ramGiB, vram, freeGiB);
  const recommended = fitting.at(-1)?.id;
  const models = [...new Set([...ollama.models, ...fitting.map(({ id }) => id)])];
  // A model that is on this PC already needs no download.
  const known = ollamaSetupModels.map(({ id }) => id as string).filter((id) => ollama.models.includes(id)).at(-1);
  const model = models.includes(chosen) ? chosen : known ?? ollama.models[0] ?? recommended ?? '';
  const here = ollama.models.includes(model);
  const size = ollamaSetupModels.find(({ id }) => id === model)?.sizeGB;
  const works = here && tested === model;
  const due = !ollama.installed ? 1 : !ollama.reachable ? 2 : !here ? 3 : works ? 5 : 4;
  const stateOf = (step: number) => (step < due ? 'done' : step === due ? 'now' : 'later');

  const test = async () => {
    await testLocalModel(model);
    onTested(model);
  };
  const load = async () => {
    const controller = new AbortController();
    download.current = controller;
    setProgress({ done: 0, total: (size ?? 0) * GB });
    try {
      await pullModel(model, (size ?? 0) * GB, setProgress, controller.signal);
    } catch (problem) {
      if (controller.signal.aborted) return;
      throw problem;
    } finally {
      download.current = null;
      setProgress(null);
    }
    await refresh();
    await test();
  };
  const percent = progress?.total ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;

  const choice = models.length > 1 && (
    <label className="flex flex-wrap items-center gap-2 text-sm text-stone-700">
      Model
      <select value={model} disabled={Boolean(busy)} onChange={(event) => onChoose(event.target.value)} className="rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-sm font-semibold text-stone-900">
        {models.map((id) => {
          const gigabytes = ollamaSetupModels.find((item) => item.id === id)?.sizeGB;
          return <option key={id} value={id}>{id}{ollama.models.includes(id) ? ' (on this PC)' : ` (${gigabytes} GB${id === recommended ? ', fits this PC' : ''})`}</option>;
        })}
      </select>
    </label>
  );

  return (
    <div className="space-y-4">
      <p className="text-sm text-stone-700">
        This PC has {Math.round(ramGiB)} GB of memory{vram ? `, ${Math.round(vram)} GB of graphics memory` : ''}{freeGiB === null ? '' : ` and ${freeGiB.toFixed(0)} GB of free space`}.
        A small model on the PC works without internet, but it knows less and makes more mistakes in Hindi than an AI with a key.
      </p>
      <ol>
        <NumberedStep number={1} title="Install Ollama" state={stateOf(1)} note={due > 1 ? 'Installed' : undefined}>
          <p className="text-sm text-stone-700">Ollama is the free program that runs AI models on a PC. Its page opens in your browser. Open the downloaded file OllamaSetup.exe, press Install and come back here.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={Boolean(busy)} onClick={() => run('Opening the page of Ollama', async () => { await openOllamaDownload(); setAsked(true); })}>
              <Download className="h-4 w-4" aria-hidden /> Get Ollama
            </button>
            <button type="button" className={secondary} disabled={Boolean(busy)} onClick={() => run('Looking for Ollama', async () => {
              if (!(await refresh()).ollama.installed) throw new Error('Ollama was not found on this PC yet. Finish its installation first.');
            })}>It is installed already</button>
          </div>
          {asked && <Working>Waiting until Ollama is installed. This goes on by itself.</Working>}
        </NumberedStep>
        <NumberedStep number={2} title="Start Ollama" state={stateOf(2)} note={due > 2 ? 'Running' : undefined}>
          <button type="button" className={primary} disabled={Boolean(busy)} onClick={() => run('Starting Ollama', () => startOllama(refresh))}>Start Ollama</button>
        </NumberedStep>
        <NumberedStep number={3} title="Download a model" state={stateOf(3)} note={due > 3 ? model : undefined}>
          {!model ? <p className="text-sm text-stone-700">No model fits this PC. The smallest one needs {ollamaSetupModels[0].freeGiB} GB of free space. Use a key, or make room on the drive and come back.</p>
            : progress ? (
              <>
                <div role="progressbar" aria-label={`Download of ${model}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-2.5 overflow-hidden rounded-full bg-stone-200">
                  <i className="block h-full rounded-full bg-amber-500 transition-[width] duration-500" style={{ width: `${percent}%` }} />
                </div>
                <div className="flex items-center justify-between gap-3 text-sm text-stone-700">
                  <span className="tabular-nums">{percent}%, {inGB(progress.done)} of {inGB(progress.total)} GB</span>
                  <button type="button" className="font-semibold underline underline-offset-2" onClick={() => download.current?.abort()}>Stop</button>
                </div>
              </>
            ) : (
              <>
                {choice}
                <button type="button" className={primary} disabled={Boolean(busy)} onClick={() => run('Downloading the model', load)}><Download className="h-4 w-4" aria-hidden /> Download {model}{size ? ` (${size} GB)` : ''}</button>
              </>
            )}
        </NumberedStep>
        <NumberedStep number={4} title="Try it out" state={stateOf(4)} note={works ? `${model} answers` : undefined}>
          {choice}
          <button type="button" className={primary} disabled={Boolean(busy)} onClick={() => run('The model answers for the first time. This can take a minute', test)}>Test {model}</button>
        </NumberedStep>
      </ol>
      {works && models.length > 1 && (
        <details className="text-sm text-stone-700">
          <summary className="cursor-pointer font-semibold">Use another model</summary>
          <div className="mt-2">{choice}</div>
        </details>
      )}
    </div>
  );
}
