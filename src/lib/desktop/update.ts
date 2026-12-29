/** Which version of the desktop app is the newest. The answer lies beside the setup file on GitHub. */
import { z } from 'zod';

const RELEASES = 'https://github.com/Amarkumar2004/Desktop-Ai/raw/download';
export const SETUP_ADDRESS = `${RELEASES}/SUSI-AI-Assistant-Setup.exe`;
export const RELEASE_ADDRESS = `${RELEASES}/version.json`;

/** Event of the window: the user wants to know now. */
export const LOOK_FOR_UPDATE = 'susi:look-for-update';

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

export const releaseSchema = z.object({
  version: z.string().regex(VERSION),
  /** What is new, for people who use the app. */
  notes: z.array(z.string().trim().min(1).max(160)).max(5).catch([]),
});
export type DesktopRelease = z.infer<typeof releaseSchema>;

/** 0.1.10 is newer than 0.1.9. */
export function isNewer(version: string, than: string): boolean {
  if (!VERSION.test(version) || !VERSION.test(than)) return false;
  const [a, b] = [version, than].map((text) => text.split('.').map(Number));
  const first = a.findIndex((part, i) => part !== b[i]);
  return first >= 0 && a[first] > b[first];
}
