import { describe, expect, it } from 'vitest';
import { contrast, readablePalette } from '../readableColors';

const light = { background: '#ffffff', surface: '#f2f2f7', text: '#1c1c1e', accent: '#0a84ff', muted: '#8e8e93' };

describe('readable colours', () => {
  it('knows the contrast of black, white and grey', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(contrast('#ffffff', '#777777')).toBe(contrast('#777777', '#ffffff'));
  });

  it('darkens pale text and buttons of a light design and leaves the rest alone', () => {
    expect(contrast(light.muted, light.surface)).toBeLessThan(3);
    const fixed = readablePalette(light);
    expect(fixed).toMatchObject({ background: light.background, surface: light.surface, text: light.text });
    for (const background of [fixed.background, fixed.surface]) expect(contrast(fixed.muted, background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#ffffff', fixed.accent)).toBeGreaterThanOrEqual(4.5);
    // Still a blue.
    expect(parseInt(fixed.accent.slice(5), 16)).toBeGreaterThan(parseInt(fixed.accent.slice(1, 3), 16) + 100);
    expect(readablePalette(fixed)).toEqual(fixed);
  });

  it('brightens the text of a dark design', () => {
    const fixed = readablePalette({ background: '#0b0f14', surface: '#1b222c', text: '#556070', accent: '#4ade80', muted: '#3c4654' });
    for (const text of [fixed.text, fixed.muted]) for (const background of ['#0b0f14', '#1b222c']) expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
    expect(fixed.accent).toBe('#4ade80');
  });

  it('keeps a pale accent, which carries dark writing, and a design with light and dark areas', () => {
    expect(readablePalette({ ...light, accent: '#f5c542' }).accent).toBe('#f5c542');
    const mixed = { ...light, background: '#10131a' };
    expect(readablePalette(mixed)).toBe(mixed);
  });
});
