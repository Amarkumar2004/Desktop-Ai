import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PcMetrics } from '@/lib/hooks/usePcMetrics';
import ThisPcCard from '../ThisPcCard';

const measured: PcMetrics = {
  cpu: 23, memory: 61, gpu: 12, vram: 30, gpuTemp: 52, uptime: '3h 12m', ramDetails: { used: 9.8, total: 15.7 }, vramDetails: { used: 1.2, total: 4 },
};
const draw = (more: Partial<React.ComponentProps<typeof ThisPcCard>>) => renderToStaticMarkup(
  <ThisPcCard inApp available gpuAvailable metrics={measured} onOpen={() => {}} {...more} />,
).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

describe('the card about this PC', () => {
  it('shows how busy the PC is', () => {
    expect(draw({})).toBe('This PC On for 3h 12m Processor 23% Memory 9.8 of 15.7 GB 61% Graphics 52 °C 12%');
  });

  it('leaves out a graphics card that cannot be measured', () => {
    expect(draw({ gpuAvailable: false })).not.toContain('Graphics');
  });

  it('is there in a browser too and says where the numbers are', () => {
    expect(draw({ inApp: false, available: false, gpuAvailable: false })).toBe('This PC Only in the Windows app Processor – Memory –');
  });

  it('promises nothing while the app takes its first numbers', () => {
    expect(draw({ available: false, gpuAvailable: false })).toBe('This PC Processor – Memory –');
  });
});
