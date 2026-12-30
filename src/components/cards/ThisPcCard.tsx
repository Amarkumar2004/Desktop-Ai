'use client';

import React from 'react';
import { Monitor } from 'lucide-react';
import type { PcMetrics } from '@/lib/hooks/usePcMetrics';

interface ThisPcCardProps {
  /** SUSI runs as the Windows app. A browser cannot measure the PC. */
  inApp: boolean;
  /** The first numbers have arrived. */
  available: boolean;
  /** Only cards that report to the driver tool of NVIDIA can be measured. */
  gpuAvailable: boolean;
  metrics: PcMetrics;
  onOpen: () => void;
}

/** From here on a bar turns red. */
const VERY_HIGH = 90;

/** How busy the PC is. */
export default function ThisPcCard({ inApp, available, gpuAvailable, metrics: { cpu, memory, gpu, gpuTemp, ramDetails, uptime }, onOpen }: ThisPcCardProps) {
  const meters = [
    { label: 'Processor', value: cpu, detail: '', color: 'bg-emerald-500' },
    { label: 'Memory', value: memory, detail: ramDetails ? `${ramDetails.used} of ${ramDetails.total} GB` : '', color: 'bg-amber-500' },
    ...(gpuAvailable ? [{ label: 'Graphics', value: gpu, detail: gpuTemp ? `${gpuTemp} °C` : '', color: 'bg-purple-500' }] : []),
  ];
  return (
    <button type="button" onClick={onOpen} title="Show all numbers" className="card-link block w-full shrink-0 px-4 py-3 text-left">
      <span className="flex items-center gap-2">
        <Monitor className="h-4.5 w-4.5 shrink-0 text-amber-500" aria-hidden />
        <span className="card-title shrink-0">This PC</span>
        <span className="ml-auto truncate text-[12px] tabular-nums text-stone-500">{available ? `On for ${uptime}` : inApp ? '' : 'Only in the Windows app'}</span>
      </span>
      <span className="@container mt-2 block">
        <span className="grid gap-x-6 gap-y-2 @lg:grid-flow-col @lg:auto-cols-fr">
          {meters.map(({ label, value, detail, color }) => (
            <span key={label} className="block">
              <span className="flex items-baseline gap-2 text-xs">
                <span className="font-medium text-stone-700">{label}</span>
                <span className="ml-auto text-2xs tabular-nums text-stone-500">{available && detail}</span>
                <span className="w-9 text-right font-semibold tabular-nums text-stone-900">{available ? `${value}%` : '–'}</span>
              </span>
              <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-stone-200/80">
                <span className={`block h-full rounded-full transition-[width] duration-700 ${value >= VERY_HIGH ? 'bg-rose-500' : color}`} style={{ width: `${available ? value : 0}%` }} />
              </span>
            </span>
          ))}
        </span>
      </span>
    </button>
  );
}
