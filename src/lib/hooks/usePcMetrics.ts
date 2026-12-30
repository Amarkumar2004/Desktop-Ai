import { useEffect, useState } from 'react';
import { isNativeDesktop } from '@/lib/desktop/DesktopSetupGate';

interface Amount { used: number; total: number }

export interface PcMetrics {
  cpu: number;
  memory: number;
  gpu: number;
  vram: number;
  gpuTemp: number;
  uptime: string;
  ramDetails: Amount | null;
  vramDetails: Amount | null;
}

type Invoke = (command: string) => Promise<unknown>;

/** The user can choose between these times. */
export const STATUS_SECONDS = [2, 5, 15];

const NOTHING: PcMetrics = { cpu: 0, memory: 0, gpu: 0, vram: 0, gpuTemp: 0, uptime: '--', ramDetails: null, vramDetails: null };

const isNumber = (value: unknown): value is number => typeof value === 'number' && !Number.isNaN(value);
const percent = (value: unknown, before: number) => (isNumber(value) ? Math.min(100, Math.max(0, Math.round(value))) : before);
const gigabytes = (used: unknown, total: unknown, before: Amount | null) =>
  (isNumber(used) && isNumber(total) ? { used: Number(used.toFixed(1)), total: Number(total.toFixed(1)) } : before);

/** How busy the PC is, asked again and again. Only the Windows app can tell it. */
export function usePcMetrics(seconds: number) {
  const [metrics, setMetrics] = useState(NOTHING);
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    if (!isNativeDesktop()) return;
    let stopped = false;
    const measure = async () => {
      try {
        const invoke: Invoke = (window as { __TAURI__?: { invoke?: Invoke } }).__TAURI__?.invoke ?? (await import('@tauri-apps/api/tauri')).invoke;
        const data = await invoke('get_system_metrics') as Record<string, unknown> | null;
        if (stopped || !data) return;
        setAvailable(true);
        setMetrics((before) => ({
          cpu: percent(data.cpu_percent, before.cpu),
          memory: percent(data.memory_percent, before.memory),
          gpu: percent(data.gpu_percent, before.gpu),
          vram: percent(data.vram_percent, before.vram),
          gpuTemp: isNumber(data.gpu_temp_celsius) ? Math.round(data.gpu_temp_celsius) : before.gpuTemp,
          uptime: typeof data.uptime_str === 'string' && data.uptime_str ? data.uptime_str : before.uptime,
          ramDetails: gigabytes(data.used_ram_gb, data.total_ram_gb, before.ramDetails),
          vramDetails: gigabytes(data.vram_used_gb, data.vram_total_gb, before.vramDetails),
        }));
      } catch (error) {
        if (!stopped) setAvailable(false);
        console.warn('The numbers of this PC could not be read:', error);
      }
    };
    void measure();
    const timer = setInterval(() => void measure(), seconds * 1000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [seconds]);

  // A PC without an NVIDIA card reports zero for everything about it.
  return { available, gpuAvailable: available && ((metrics.vramDetails?.total ?? 0) > 0 || metrics.gpuTemp > 0), metrics };
}
