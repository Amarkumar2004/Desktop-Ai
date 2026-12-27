'use client';

import type { VoiceMode } from '@/types/realtimeVoice';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import {
  getStoredOllamaModel,
  getStoredProviderConnections,
  hydrateSecureCredentials,
  packageActiveProvidersPayload,
} from '@/lib/ai/providerVault';

export async function requestAiText(
  prompt: string,
  selectedModel: string,
  mode: VoiceMode,
  purpose: 'chat' | 'code',
  onStatus?: (status: string) => void,
  more: {
    systemPrompt?: string;
    /** What was said before, oldest first. */
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    signal?: AbortSignal;
    onText?: (textSoFar: string) => void;
    onModel?: (label: string) => void;
  } = {},
) {
  if (mode !== 'offline') {
    try { await hydrateSecureCredentials(); }
    catch (error) { if (mode === 'online') throw error; }
  }
  const localModel = mode !== 'online' && !selectedModel.startsWith('ollama:') ? getStoredOllamaModel() : undefined;
  const providers = mode === 'offline' ? undefined : packageActiveProvidersPayload(
    getStoredProviderConnections().filter((connection) => connection.capabilities[purpose]),
  );
  const providerId = selectedModel.split(':', 1)[0];
  const chosenModel = providerId === 'ollama'
    ? mode === 'online' ? 'auto' : selectedModel
    : providers?.[providerId]?.apiKey ? selectedModel : 'auto';
  const useLocal = mode === 'offline' || (mode === 'auto' && chosenModel === 'auto' && Object.keys(providers ?? {}).length === 0);
  const response = await fetchWithDesktopAuth('/api/ai/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: more.signal,
    body: JSON.stringify({
      prompt,
      mode: purpose,
      history: more.history,
      systemPrompt: more.systemPrompt ?? (purpose === 'code'
        ? 'You are a coding assistant. Follow the requested language, framework and output format exactly.'
        : 'You are SUSI, a friendly desktop assistant. Answer the question directly and match the user’s language and script.'),
      localOnly: useLocal,
      selectedModel: useLocal && localModel ? `ollama:${localModel}` : chosenModel,
      userProviders: providers,
    }),
  });

  if (!response.ok || !response.body) {
    const details = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(details?.error || `AI request failed (HTTP ${response.status}).`);
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let output = '';
  let completed = false;

  const processEvent = (event: string) => {
    const data = event.split(/\r?\n/).find((line) => line.startsWith('data:'));
    if (!data) return;
    const payload = JSON.parse(data.slice(5)) as {
      error?: string;
      status?: string;
      token?: string;
      meta?: { label?: string };
      done?: boolean;
    };
    if (payload.error) throw new Error(payload.error);
    if (payload.status) onStatus?.(payload.status);
    if (payload.meta?.label) more.onModel?.(payload.meta.label);
    if (payload.token) {
      output += payload.token;
      more.onText?.(output);
    }
    completed ||= payload.done === true;
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += value;
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() ?? '';
      for (const event of events) processEvent(event);
    }
    if (buffer.trim()) processEvent(buffer);
    if (!completed || !output.trim()) throw new Error('The provider did not return a complete response.');
    return output.trim();
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

