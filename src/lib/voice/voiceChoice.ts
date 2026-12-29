'use client';

/** What the user has chosen for the voice in this browser. The voice at ElevenLabs itself belongs to the account. */
import { useSyncExternalStore } from 'react';
import { getOwnVoice } from '@/lib/ai/providerVault';
import { VOICE_LANGUAGES, type VoiceLang } from '@/types/realtimeVoice';
import type { OwnVoice } from './ownVoice';

export const LANGUAGE_KEY = 'susi-voice-language';
const OWN_VOICE_KEY = 'susi-own-voice';
const CHANGED = 'susi-own-voice-chosen';

const read = (key: string) => (typeof window === 'undefined' ? null : localStorage.getItem(key));

export function savedLanguage(): VoiceLang {
  const saved = read(LANGUAGE_KEY);
  return saved && saved in VOICE_LANGUAGES ? saved as VoiceLang : 'hi-IN';
}

/** The user's own voice speaks as soon as there is one, until another voice is chosen here. */
export const ownVoiceChosen = (): boolean => read(OWN_VOICE_KEY) !== 'off';

export function chooseOwnVoice(on: boolean): void {
  if (on) localStorage.removeItem(OWN_VOICE_KEY);
  else localStorage.setItem(OWN_VOICE_KEY, 'off');
  window.dispatchEvent(new Event(CHANGED));
}

function follow(changed: () => void): () => void {
  window.addEventListener('susi-providers-updated', changed);
  window.addEventListener(CHANGED, changed);
  return () => {
    window.removeEventListener('susi-providers-updated', changed);
    window.removeEventListener(CHANGED, changed);
  };
}

/** The voice that the user has at ElevenLabs, and whether SUSI speaks with it here. */
export function useOwnVoice(): { own: OwnVoice | null; inUse: boolean } {
  const own = useSyncExternalStore(follow, getOwnVoice, () => null);
  const chosen = useSyncExternalStore(follow, ownVoiceChosen, () => false);
  return { own, inUse: chosen && own !== null };
}
