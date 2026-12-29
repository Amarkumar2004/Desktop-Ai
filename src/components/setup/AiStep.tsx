'use client';

import { useState } from 'react';
import { CheckCircle2, HardDrive, KeyRound, Plus } from 'lucide-react';
import AddKeyForm from '@/components/providers/AddKeyForm';
import type { SetupStatus } from '@/lib/desktop/setupClient';
import type { ProviderConnectionMetadata } from '@/types/aiProviders';
import LocalAi from './LocalAi';
import { Working, secondary, type Work } from './parts';

type Way = 'key' | 'local';

const WAYS = [
  { id: 'key', icon: KeyRound, title: 'With an API key', text: 'The best answers. Some keys are free.' },
  { id: 'local', icon: HardDrive, title: 'On this PC', text: 'Free and without internet. Needs a download.' },
] as const;

/** SUSI needs one AI. The user chooses the way and sees only the steps of that way. */
export default function AiStep({ status, vram, connections, model, tested, work, refresh, onSaveKey, onModel, onTested }: {
  status: SetupStatus | null;
  /** Undefined until it was read. */
  vram: number | null | undefined;
  /** Null until the account was read. */
  connections: ProviderConnectionMetadata[] | null;
  model: string;
  tested: string;
  work: Work;
  refresh: () => Promise<SetupStatus>;
  onSaveKey: (connection: ProviderConnectionMetadata) => Promise<void>;
  onModel: (model: string) => void;
  onTested: (model: string) => void;
}) {
  const [picked, setPicked] = useState<Way>();
  const [adding, setAdding] = useState(false);
  const way = picked ?? (tested && !connections?.length ? 'local' : 'key');

  return (
    <div className="space-y-5">
      <div role="radiogroup" aria-label="How SUSI gets its AI" className="grid gap-3 sm:grid-cols-2">
        {WAYS.map(({ id, icon: Icon, title, text }) => (
          <label key={id} className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-amber-500 ${way === id ? 'border-amber-500 bg-amber-50' : 'border-stone-200 hover:border-stone-300'} ${work.busy ? 'opacity-60' : ''}`}>
            <input type="radio" name="way" className="sr-only" checked={way === id} disabled={Boolean(work.busy)} onChange={() => setPicked(id)} />
            <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${way === id ? 'text-amber-700' : 'text-stone-500'}`} aria-hidden />
            <span>
              <span className="block text-sm font-bold text-stone-900">{title}</span>
              <span className="block text-sm text-stone-700">{text}</span>
            </span>
          </label>
        ))}
      </div>

      {way === 'local' ? (
        status && vram !== undefined ? <LocalAi status={status} vram={vram} chosen={model} tested={tested} work={work} refresh={refresh} onChoose={onModel} onTested={onTested} /> : <Working>Looking at this PC</Working>
      ) : !connections ? <Working>Reading the keys of your account</Working> : connections.length && !adding ? (
        <div className="space-y-3">
          <ul className="space-y-2">
            {connections.map((connection) => (
              <li key={connection.id} className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden />
                <span className="min-w-0"><strong className="text-stone-900">{connection.displayName || connection.providerLabel}</strong> <span className="text-stone-700">is connected and uses {connection.selectedModel}.</span></span>
              </li>
            ))}
          </ul>
          <button type="button" className={secondary} onClick={() => setAdding(true)}><Plus className="h-4 w-4" aria-hidden /> Add another key</button>
        </div>
      ) : (
        <AddKeyForm connections={connections} onSave={async (connection) => { await onSaveKey(connection); setAdding(false); }} onCancel={connections.length ? () => setAdding(false) : undefined} />
      )}
    </div>
  );
}
