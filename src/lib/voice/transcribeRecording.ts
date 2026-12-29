'use client';

import { hydrateSecureCredentials, ownFreeLlm, ownVoiceKey } from '@/lib/ai/providerVault';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import type { VoiceLang } from '@/types/realtimeVoice';
import { encodeSpeechWav } from './encodeSpeechWav';

/**
 * Has a recording written down. Online the user's own Gemini, Groq, FreeLLMAPI or OpenAI key does it.
 * Offline the recording stays on this computer. The guidance says what is missing when nothing was understood.
 */
export async function transcribeRecording(audio: Blob, language: VoiceLang | string, offline: boolean): Promise<{ text: string; guidance?: string }> {
  const form = new FormData();
  form.append('audio', audio.type === 'audio/wav' ? audio : await encodeSpeechWav(audio), 'speech.wav');
  form.append('language', language);
  if (offline) {
    form.append('offline', 'true');
  } else {
    await hydrateSecureCredentials().catch(() => []);
    form.append('keys', JSON.stringify({
      google_gemini: ownVoiceKey('google_gemini'), groq: ownVoiceKey('groq'), openai: ownVoiceKey('openai'), ...ownFreeLlm(),
    }));
  }
  const response = await fetchWithDesktopAuth('/api/voice/stt', { method: 'POST', body: form, signal: AbortSignal.timeout(25_000) });
  if (!response.ok) throw new Error(`STT server returned status ${response.status}`);
  const { text, desktopGuidance } = await response.json() as { text?: string; desktopGuidance?: string };
  return { text: text ?? '', guidance: desktopGuidance };
}
