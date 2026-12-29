'use client';

import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import type { VoiceLang } from '@/types/realtimeVoice';
import { OWN_VOICE_HEADER, OWN_VOICE_PROBLEMS, isOwnVoiceProblem, speakingVoice, type FoundVoice, type OwnVoice } from './ownVoice';

const post = (path: string, body: object, signal: AbortSignal) => fetchWithDesktopAuth(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
});

/** Finds the voice of a key and an ID. The answer also holds a first sentence, spoken with it. */
export async function findOwnVoice(wish: { key: string; id: string; language: VoiceLang }, signal: AbortSignal): Promise<FoundVoice> {
  const response = await post('/api/voice/elevenlabs', wish, AbortSignal.any([signal, AbortSignal.timeout(40_000)]));
  const found = await response.json().catch(() => null) as (FoundVoice & { error?: string }) | null;
  if (response.ok && found) return found;
  return { problem: 'busy', message: found?.error ?? 'SUSI could not check this voice. Try again.' };
}

let stopLast = () => {};

/** Plays a finished sound to its end. Another one silences it. */
export async function playSound(sound: ArrayBuffer): Promise<void> {
  stopLast();
  const context = new AudioContext();
  try {
    const source = context.createBufferSource();
    const over = new Promise<void>((resolve) => {
      source.onended = () => resolve();
      stopLast = () => { resolve(); if (context.state !== 'closed') void context.close(); };
    });
    source.buffer = await context.decodeAudioData(sound);
    source.connect(context.destination);
    source.start();
    await over;
  } finally {
    if (context.state !== 'closed') void context.close();
  }
}

/** Lets a saved voice say something. Throws with a readable reason. */
export async function hearOwnVoice(voice: OwnVoice, language: VoiceLang): Promise<void> {
  const text = language === 'hi-IN' ? 'नमस्ते! अब से मैं इसी आवाज़ में बात करूँ?' : 'Hello! Shall I talk to you with this voice from now on?';
  const response = await post('/api/voice/tts', { text, own: speakingVoice(voice) }, AbortSignal.timeout(15_000));
  const problem = response.headers.get(OWN_VOICE_HEADER);
  if (isOwnVoiceProblem(problem)) throw new Error(OWN_VOICE_PROBLEMS[problem]);
  if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/')) throw new Error(OWN_VOICE_PROBLEMS.busy);
  await playSound(await response.arrayBuffer());
}
