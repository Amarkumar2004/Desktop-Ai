'use client';

import { Code2, MessageSquare, Mic } from 'lucide-react';
import type { ProviderCapability } from '@/types/aiProviders';

const USES = [['voice', 'Voice', Mic], ['chat', 'Chat', MessageSquare], ['code', 'Code and agents', Code2]] as const;

/** Decides what SUSI may use a key for. */
export default function UseSwitches({ value, disabled, onChange }: {
  value: Record<ProviderCapability, boolean>;
  disabled?: boolean;
  onChange: (use: ProviderCapability, on: boolean) => void;
}) {
  return (
    <div role="group" aria-label="Use this key for" className="flex flex-wrap items-center gap-2">
      <span className="text-[11px] font-semibold text-stone-600">Use it for</span>
      {USES.map(([use, label, Icon]) => (
        <button key={use} type="button" aria-pressed={value[use]} disabled={disabled} onClick={() => onChange(use, !value[use])}
          className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-60 ${value[use] ? 'border-amber-300 bg-amber-100 text-amber-900' : 'border-stone-200 bg-stone-50 text-stone-500 line-through hover:bg-stone-100'}`}>
          <Icon className="h-3 w-3" aria-hidden /> {label}
        </button>
      ))}
    </div>
  );
}
