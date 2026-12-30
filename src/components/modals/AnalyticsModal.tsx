'use client';

import React from 'react';
import { Cpu, HardDrive, Layers, Monitor, Thermometer, Zap, type LucideIcon } from 'lucide-react';
import { ProgressBar } from '@/components/team/look';
import type { PcMetrics } from '@/lib/hooks/usePcMetrics';
import WindowFrame from './WindowFrame';

interface AnalyticsModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Only the Windows app can measure the PC, a browser cannot. */
  available: boolean;
  /** Only cards that report to the driver tool of NVIDIA can be measured. */
  gpuAvailable: boolean;
  /** How often the numbers are taken. */
  seconds: number;
  metrics: PcMetrics;
}

interface Row {
  icon: LucideIcon;
  label: string;
  value: number;
  unit: string;
  known: boolean;
  /** From these values on it is "high" and "very high". */
  limits: [number, number];
  detail?: string;
  color: string;
}

const gigabytes = (memory: { used: number; total: number } | null) => (memory ? `${memory.used} of ${memory.total} GB` : undefined);

export default function AnalyticsModal({ isOpen, onClose, available, gpuAvailable, seconds, metrics }: AnalyticsModalProps) {
  if (!isOpen) return null;

  const rows: Row[] = [
    { icon: Cpu, label: 'Processor (CPU)', value: metrics.cpu, unit: '%', known: available, limits: [70, 90], color: 'bg-emerald-500' },
    { icon: HardDrive, label: 'Memory (RAM)', value: metrics.memory, unit: '%', known: available, limits: [80, 92], detail: gigabytes(metrics.ramDetails), color: 'bg-amber-500' },
    { icon: Zap, label: 'Graphics card (GPU)', value: metrics.gpu, unit: '%', known: gpuAvailable, limits: [70, 90], color: 'bg-purple-500' },
    { icon: Layers, label: 'Graphics memory (VRAM)', value: metrics.vram, unit: '%', known: gpuAvailable, limits: [80, 92], detail: gigabytes(metrics.vramDetails), color: 'bg-indigo-500' },
    { icon: Thermometer, label: 'Temperature of the graphics card', value: metrics.gpuTemp, unit: '°C', known: gpuAvailable, limits: [75, 85], color: 'bg-rose-500' },
  ];

  return (
    <WindowFrame
      icon={Monitor}
      title="This PC"
      text={available ? `Measured every ${seconds} seconds. Windows has been running for ${metrics.uptime}.` : 'Only the SUSI Windows app can measure the PC. A browser cannot.'}
      onClose={onClose}
    >
      <dl className="space-y-4 text-xs">
        {rows.map(({ icon: Icon, label, value, unit, known, limits, detail, color }) => (
          <div key={label} className="space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-2 font-medium text-stone-800"><Icon className="h-4 w-4 text-stone-500" aria-hidden /> {label}</dt>
              <dd className="flex items-baseline gap-2.5">
                {known && <span className="text-[12px] text-stone-600">{detail ?? (value >= limits[1] ? 'Very high' : value >= limits[0] ? 'High' : 'Normal')}</span>}
                <span className={`min-w-11 text-right text-sm font-semibold tabular-nums ${known && value >= limits[1] ? 'text-rose-700' : 'text-stone-900'}`}>{known ? `${value}${unit}` : 'Unknown'}</span>
              </dd>
            </div>
            <ProgressBar value={known ? value : 0} label={label} tone={color} className="h-2" />
          </div>
        ))}
      </dl>
      {available && !gpuAvailable && <p className="mt-4 text-[12px] text-stone-600">Only NVIDIA graphics cards can be measured.</p>}
    </WindowFrame>
  );
}
