/** Makes the colours of a design readable. Models like pale greys that are hard to read on a light page. */
import type { DesignPalette } from '@/lib/agentTeam/types';

/** WCAG AA for normal text. */
const READABLE = 4.5;

const channels = (color: string) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));

function luminance(color: string): number {
  const [red, green, blue] = channels(color).map((value) => value / 255)
    .map((share) => (share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrast(one: string, other: string): number {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

/** Moves a colour towards black or white in small steps until it can be read on every background. */
function readableOn(backgrounds: string[], color: string, goal: '#000000' | '#ffffff'): string {
  const end = channels(goal);
  for (let share = 0; share < 1; share += 0.04) {
    const mixed = `#${channels(color).map((value, index) => Math.round(value + (end[index] - value) * share).toString(16).padStart(2, '0')).join('')}`;
    if (backgrounds.every((background) => contrast(mixed, background) >= READABLE)) return mixed;
  }
  return goal;
}

export function readablePalette(palette: DesignPalette): DesignPalette {
  const backgrounds = [palette.background, palette.surface];
  // Below this luminance white is easier to read than black.
  const [dark, darkSurface] = backgrounds.map((color) => luminance(color) < 0.179);
  // No single text colour can be read on a dark page with light cards.
  if (dark !== darkSurface) return palette;
  const ink = dark ? '#ffffff' : '#000000';
  return {
    ...palette,
    text: readableOn(backgrounds, palette.text, ink),
    muted: readableOn(backgrounds, palette.muted, ink),
    // Buttons have this colour. A pale one gets dark writing, a strong one has to carry white.
    accent: dark || contrast('#ffffff', palette.accent) < 3 ? palette.accent : readableOn(['#ffffff'], palette.accent, '#000000'),
  };
}
