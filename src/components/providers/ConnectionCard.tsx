'use client';

import { ArrowDown, ArrowUp, RefreshCw, SlidersHorizontal, Trash2 } from 'lucide-react';
import { aiProvider } from '@/data/aiProviders';
import type { ProviderCapability, ProviderConnectionMetadata } from '@/types/aiProviders';
import UseSwitches from './UseSwitches';

const action = 'flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition-colors hover:bg-stone-100 hover:text-stone-900 disabled:opacity-50';
const arrow = 'rounded-md p-1 text-stone-500 hover:bg-stone-100 hover:text-stone-900 aria-disabled:opacity-30';

export function connectionStatus(connection: ProviderConnectionMetadata): { text: string; look: string } {
  const bad = 'border-rose-200 bg-rose-50 text-rose-800';
  if (!aiProvider(connection.provider)) return { text: 'No longer available', look: 'border-stone-200 bg-stone-100 text-stone-700' };
  if (!connection.rawKey) return { text: 'Key is missing', look: bad };
  if (connection.status === 'needs_attention') return { text: 'Needs attention', look: bad };
  if (!connection.lastValidatedAt) return { text: 'Not tested yet', look: 'border-amber-200 bg-amber-50 text-amber-900' };
  return { text: 'Works', look: 'border-emerald-200 bg-emerald-50 text-emerald-800' };
}

/** One saved key: what it can do, whether it works, and what the user can change. */
export default function ConnectionCard({ connection, first, last, busy, testing, problem, onMove, onTest, onModels, onRemove, onUse }: {
  connection: ProviderConnectionMetadata;
  first: boolean;
  last: boolean;
  /** Something is being saved, so nothing else may change. */
  busy: boolean;
  testing: boolean;
  problem?: string;
  onMove: (by: -1 | 1) => void;
  onTest: () => void;
  onModels: () => void;
  onRemove: () => void;
  onUse: (use: ProviderCapability, on: boolean) => void;
}) {
  const known = aiProvider(connection.provider);
  const name = connection.displayName || connection.providerLabel;
  const { text: status, look } = connectionStatus(connection);
  return (
    <li className="space-y-3 rounded-2xl border border-stone-200/80 bg-white p-4 shadow-2xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        {/* Not switched off with "disabled": whoever moves a key with the keyboard would lose the place. */}
        {!(first && last) && (
          <div className="-ml-1 flex flex-col">
            <button type="button" className={arrow} aria-disabled={first || busy} onClick={() => { if (!first && !busy) onMove(-1); }} aria-label={`Move ${name} up`}><ArrowUp className="h-3.5 w-3.5" /></button>
            <button type="button" className={arrow} aria-disabled={last || busy} onClick={() => { if (!last && !busy) onMove(1); }} aria-label={`Move ${name} down`}><ArrowDown className="h-3.5 w-3.5" /></button>
          </div>
        )}
        <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-amber-200/80 bg-amber-100 text-sm font-bold text-amber-900">{name[0]?.toUpperCase()}</span>
        <div className="min-w-0 flex-1 basis-48">
          <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-bold text-stone-900">
            <span className="truncate">{name}</span>
            <span className={`rounded-full border px-2 py-0.5 text-2xs font-semibold ${look}`}>{status}</span>
          </h3>
          <p className="mt-0.5 truncate font-mono text-[12px] text-stone-600" title={connection.selectedModel}>{connection.maskedKeySuffix} · {connection.selectedModel}</p>
          {connection.baseUrl && known?.ownAddress && <p className="truncate font-mono text-[12px] text-stone-500">{connection.baseUrl}</p>}
        </div>
        <div className="flex items-center gap-1.5">
          {known && connection.rawKey && (
            <>
              <button type="button" className={action} disabled={busy || testing} onClick={onModels}><SlidersHorizontal className="h-3.5 w-3.5" aria-hidden /> Model</button>
              <button type="button" className={action} disabled={busy || testing} onClick={onTest}>
                <RefreshCw className={`h-3.5 w-3.5 ${testing ? 'animate-spin text-amber-600 motion-reduce:animate-none' : ''}`} aria-hidden /> {testing ? 'Testing' : 'Test'}
              </button>
            </>
          )}
          <button type="button" disabled={busy} onClick={onRemove} aria-label={`Remove ${name}`} title="Remove" className="rounded-lg p-1.5 text-stone-500 transition-colors hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button>
        </div>
      </div>
      {!known && <p className="text-xs text-stone-600">This service does not exist any more. Remove it and add another key.</p>}
      {problem && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs leading-relaxed text-rose-900">{problem}</p>}
      {known && <div className="border-t border-stone-100 pt-3"><UseSwitches value={connection.capabilities} disabled={busy} onChange={onUse} /></div>}
    </li>
  );
}
