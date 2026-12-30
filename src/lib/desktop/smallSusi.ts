'use client';

/** The small window of the desktop program: the face of SUSI at the top of the screen while the app is minimised. */
import { useEffect, useSyncExternalStore } from 'react';
import type { VoiceAssistant } from '@/lib/voice/useVoiceAssistant';
import { showVoice } from './shell';

const KEY = 'susi-small-window';
const CHANGED = 'susi-small-window-chosen';
/** So often the small window hears how loud the user is. */
const EVERY_MS = 100;
/** A microphone level that counts as loud. */
export const LOUD = 0.04;

export function chooseSmallSusi(on: boolean): void {
  if (on) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, 'off');
  window.dispatchEvent(new Event(CHANGED));
}

function follow(changed: () => void): () => void {
  window.addEventListener(CHANGED, changed);
  return () => window.removeEventListener(CHANGED, changed);
}

/** On, until the user turns it off in the settings. */
export const useSmallSusiOn = (): boolean => useSyncExternalStore(follow, () => localStorage.getItem(KEY) !== 'off', () => false);

/** Tells the desktop program what the voice does. It decides by itself when the small window is there. */
export function useSmallSusi({ state, followLevel }: Pick<VoiceAssistant, 'state' | 'followLevel'>): void {
  const on = useSmallSusiOn();

  useEffect(() => { void showVoice(on ? state : null); }, [on, state]);

  useEffect(() => {
    if (!on || state !== 'listening') return;
    let last = 0;
    return followLevel((level) => {
      const now = Date.now();
      if (now - last < EVERY_MS) return;
      last = now;
      void showVoice(state, Math.min(1, level / LOUD));
    });
  }, [on, state, followLevel]);

  // Without this page nobody listens, so the small window goes too.
  useEffect(() => () => { void showVoice(null); }, []);
}
