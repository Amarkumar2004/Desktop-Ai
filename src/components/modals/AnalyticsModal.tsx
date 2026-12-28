'use client';

import React from 'react';
import { X, Activity, Cpu, HardDrive, Zap, Layers, Thermometer, type LucideIcon } from 'lucide-react';
import Overlay from './Overlay';

interface AnalyticsModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Only the Windows app can measure the PC, a browser cannot. */
  available: boolean;
  /** Only cards that report to the driver tool of NVIDIA can be measured. */
  gpuAvailable: boolean;
  /** How often the numbers are taken. */
  seconds: number;
  metrics: {
    cpu: number;
    memory: number;
    gpu: number;
    vram: number;
    gpuTemp: number;
    uptime: string;
    ramDetails: { used: number; total: number } | null;
    vramDetails: { used: number; total: number } | null;
  };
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
    <Overlay label="This PC" onClose={onClose}>
      <div className="bg-white w-full max-w-xl max-h-full overflow-y-auto rounded-2xl border border-stone-200 shadow-2xl p-5 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-stone-100">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-100/80 border border-amber-200/80 flex items-center justify-center text-amber-800">
              <Activity className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-stone-900">This PC</h3>
              <p className="text-[11px] text-stone-500">
                {available ? `Measured every ${seconds} seconds` : 'Only the SUSI Windows app can measure the PC. A browser cannot.'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <dl className="space-y-3 p-3.5 bg-stone-50/60 rounded-xl border border-stone-200/60 text-xs">
          {rows.map(({ icon: Icon, label, value, unit, known, limits, detail, color }) => (
            <div key={label} className="space-y-1.5">
              <div className="flex items-center justify-between gap-3 text-stone-700">
                <dt className="flex items-center gap-1.5 font-semibold"><Icon className="w-3.5 h-3.5 text-stone-400" /> {label}</dt>
                <dd className="flex items-baseline gap-2">
                  {known && <span className="text-[10.5px] text-stone-500">{detail ?? (value >= limits[1] ? 'Very high' : value >= limits[0] ? 'High' : 'Normal')}</span>}
                  <span className={`font-mono font-bold ${known && value >= limits[1] ? 'text-rose-600' : 'text-stone-900'}`}>{known ? `${value}${unit}` : '—'}</span>
                </dd>
              </div>
              <div className="w-full h-2 bg-stone-200/70 rounded-full overflow-hidden">
                <div className={`h-full rounded-full transition-all duration-500 ${color}`} style={{ width: `${known ? Math.min(100, value) : 0}%` }} />
              </div>
            </div>
          ))}
          {available && !gpuAvailable && <p className="text-[11px] text-stone-500">Only NVIDIA graphics cards can be measured.</p>}
        </dl>

        <div className="flex items-center justify-between pt-2 border-t border-stone-100">
          <span className="text-[11px] text-stone-500">{available ? `Windows has been running for ${metrics.uptime}` : ''}</span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 bg-stone-800 hover:bg-stone-900 text-white text-xs font-medium rounded-xl transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </Overlay>
  );
}
