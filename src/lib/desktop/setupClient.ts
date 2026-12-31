'use client';

import type { DesktopPermissions } from '@/backend/services/desktopPermissions';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';

export interface SetupStatus {
  permissions: DesktopPermissions;
  hardware: { ramGiB: number; cores: number; cpu: string; freeGiB: number | null };
  ollama: { reachable: boolean; installed: boolean; models: string[] };
}

const ENDPOINT = '/api/desktop/setup';

export async function setupRequest(body?: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
  const response = await fetchWithDesktopAuth(ENDPOINT, body
    ? { method: 'POST', body: JSON.stringify(body), signal }
    : { cache: 'no-store', signal: AbortSignal.timeout(7_000) });
  if (response.ok) return response;
  const problem = await response.json().catch(() => null) as { error?: string } | null;
  throw new Error(problem?.error || `The setup answered with HTTP ${response.status}. Try again.`);
}

export const readSetupStatus = async (): Promise<SetupStatus> => (await setupRequest()).json();

async function native<T>(command: string): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/tauri');
  return invoke<T>(command);
}

export const readGpuMemory = () => native<number | null>('get_setup_gpu_memory').catch(() => null);
/** Installs Ollama without another window. The reason why it did not work comes as an error. */
export const installOllama = () => native<void>('install_setup_ollama').catch((reason: unknown) => {
  throw new Error(typeof reason === 'string' ? reason : 'Ollama could not be installed. Install it from its page, SUSI then goes on.');
});
export const openOllamaDownload = () => native<void>('open_setup_ollama_download');

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Starts the Ollama that is installed on this PC and waits until it answers. */
export async function startOllama(refresh: () => Promise<SetupStatus>): Promise<void> {
  if ((await refresh()).ollama.reachable) return;
  await native<void>('start_setup_ollama').catch(() => undefined);
  for (let attempt = 0; attempt < 15; attempt++) {
    if ((await refresh()).ollama.reachable) return;
    await pause(1_000);
  }
  throw new Error('Ollama did not answer. Open it from the Windows Start menu, then come back here.');
}

/** What came in so far, in bytes. */
export interface PullProgress { done: number; total: number }

interface PullEvent { error?: string; status?: string; digest?: string; completed?: number; total?: number }

/** Adds up the parts of a model that Ollama reports one after the other. */
export function pullCounter(expected: number) {
  const parts = new Map<string, PullProgress>();
  return ({ digest, total, completed = 0 }: PullEvent): PullProgress => {
    if (digest && total) parts.set(digest, { done: Math.min(completed, total), total });
    const known = [...parts.values()].reduce((sum, part) => ({ done: sum.done + part.done, total: sum.total + part.total }), { done: 0, total: 0 });
    // The big part is not always the first one, so the bar would jump back without the size that is known before.
    return { done: known.done, total: Math.max(known.total, expected) };
  };
}

/** Downloads a model with Ollama. A download that was stopped goes on where it was. */
export async function pullModel(model: string, expected: number, onProgress: (progress: PullProgress) => void, signal: AbortSignal): Promise<void> {
  const response = await setupRequest({ operation: 'pull', model }, signal);
  if (!response.body) throw new Error('Ollama did not start the download. Try again.');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const count = pullCounter(expected);
  let rest = '';
  let complete = false;
  const read = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as PullEvent;
    if (event.error) throw new Error(event.error);
    complete ||= event.status === 'success';
    onProgress(count(event));
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (rest + value).split('\n');
      rest = lines.pop() ?? '';
      lines.forEach(read);
    }
    read(rest);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  if (!complete) throw new Error('The download was interrupted. Press the button again and it goes on where it stopped.');
}

/** Lets a model on this PC say something, and returns its words. */
export async function testLocalModel(model: string): Promise<string> {
  const { reply } = await (await setupRequest({ operation: 'test', model })).json() as { reply: string };
  return reply;
}
