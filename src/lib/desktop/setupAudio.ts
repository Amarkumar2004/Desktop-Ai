'use client';

import { romanizeHindi } from '@/lib/voice/romanizeHindi';
import type { VoiceLang } from '@/types/realtimeVoice';

const RECORD_MS = 4_000;

/** Records four seconds from the microphone. */
export async function captureAudio(): Promise<Blob> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This window cannot use a microphone.');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch((error: unknown) => {
    if (error instanceof DOMException) {
      if (error.name === 'NotAllowedError') throw new Error('Allow the microphone in the Windows settings under Privacy, then try again.');
      if (error.name === 'NotFoundError') throw new Error('No microphone was found. Connect one, or choose one in the Windows sound settings.');
      if (error.name === 'NotReadableError') throw new Error('Another program uses the microphone. Close it, then try again.');
    }
    throw error;
  });
  try {
    const recorder = new MediaRecorder(stream);
    return await new Promise<Blob>((resolve, reject) => {
      const chunks: BlobPart[] = [];
      const timer = window.setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, RECORD_MS);
      recorder.ondataavailable = (event) => chunks.push(event.data);
      recorder.onstop = () => { window.clearTimeout(timer); resolve(new Blob(chunks, { type: recorder.mimeType })); };
      recorder.onerror = () => { window.clearTimeout(timer); reject(new Error('The microphone stopped during the test. Try again.')); };
      recorder.start();
    });
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}

/** The browser loads voices only after the first request, Windows ones last, so wait up to two seconds. */
export async function installedVoices(): Promise<SpeechSynthesisVoice[]> {
  if (typeof speechSynthesis === 'undefined') return [];
  for (let tries = 0; !speechSynthesis.getVoices().length && tries < 20; tries++) {
    await new Promise((resolve) => { window.setTimeout(resolve, 100); });
  }
  return speechSynthesis.getVoices();
}

const languageOf = (code: string) => code.toLowerCase().split('-')[0];

/** Reads a short sentence aloud with a voice of this PC. */
export async function playSample(language: VoiceLang): Promise<void> {
  const voices = await installedVoices();
  const find = (code: string) => voices.find((voice) => languageOf(voice.lang) === code);
  const own = find(languageOf(language));
  // The same rule as for spoken answers: without a Hindi voice, an English one reads Hindi in English letters.
  const voice = own ?? (language === 'hi-IN' ? find('en') : undefined);
  if (!voice) throw new Error('Windows has no voice for this language. Add one in the Windows settings under Time & language, Speech.');
  const sentence = language === 'hi-IN' ? 'नमस्ते, मैं सूसी हूँ।' : 'SUSI';
  const speech = new SpeechSynthesisUtterance(own ? sentence : romanizeHindi(sentence));
  speech.voice = voice;
  speech.lang = voice.lang;
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('Windows did not finish the test sentence. Try again.')), 10_000);
    speech.onend = () => { window.clearTimeout(timer); resolve(); };
    speech.onerror = () => { window.clearTimeout(timer); reject(new Error('Windows could not play this voice.')); };
    speechSynthesis.speak(speech);
  });
}
