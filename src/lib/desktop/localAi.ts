'use client';

/**
 * The AI on this PC. SUSI looks at the PC, suggests a model that fits, installs Ollama and gets the model.
 * All of it goes on while the user does something else, so it does not belong to a window.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { addNotification } from '@/backend/services/notificationService';
import { getStoredOllamaModel, providerOwner, saveStoredOllamaModel } from '@/lib/ai/providerVault';
import { compatibleOllamaModels, OLLAMA, ollamaSetupModels, type PcSize } from './ollamaModels';
import {
  installOllama, pullModel, readGpuMemory, readSetupStatus, startOllama, testLocalModel, type PullProgress, type SetupStatus,
} from './setupClient';
import { showNews } from './shell';

export type LocalAiStep = 'install' | 'start' | 'download' | 'test';

export interface LocalAiState {
  /** Null until SUSI has looked at the PC. */
  status: SetupStatus | null;
  vramGiB: number | null;
  /** What happens right now, and with which model. */
  step: LocalAiStep | null;
  model: string;
  progress: PullProgress | null;
  /** Why the last attempt ended. */
  problem: string;
}

const NOTHING: LocalAiState = { status: null, vramGiB: null, step: null, model: '', progress: null, problem: '' };
const GB = 1_000_000_000;

let now = NOTHING;
let download: AbortController | null = null;
const followers = new Set<() => void>();

function change(next: Partial<LocalAiState>): void {
  now = { ...now, ...next };
  followers.forEach((follower) => follower());
}

function follow(changed: () => void): () => void {
  followers.add(changed);
  return () => { followers.delete(changed); };
}

/** Looks at the PC and at Ollama. */
export async function lookAtPc(): Promise<SetupStatus> {
  const [status, vramGiB] = await Promise.all([readSetupStatus(), now.vramGiB ?? readGpuMemory()]);
  change({ status, vramGiB });
  return status;
}

/** As long as Ollama is missing, it needs room next to the model. */
export function sizeOf({ status, vramGiB }: LocalAiState): PcSize | null {
  if (!status) return null;
  const { hardware: { ramGiB, freeGiB }, ollama } = status;
  return { ramGiB, vramGiB, freeGiB: freeGiB === null || ollama.installed ? freeGiB : Math.max(0, freeGiB - OLLAMA.freeGiB) };
}

/** The best model that fits this PC. */
export function suggestedModel(ai: LocalAiState): string | undefined {
  const pc = sizeOf(ai);
  return pc ? compatibleOllamaModels(pc.ramGiB, pc.vramGiB, pc.freeGiB).at(-1)?.id : undefined;
}

/** The model that has answered on this PC and is still there. While Ollama is not running, its models are not known. */
export function readyModel({ status }: LocalAiState): string | undefined {
  const model = getStoredOllamaModel();
  return model && status?.ollama.installed && (!status.ollama.reachable || status.ollama.models.includes(model)) ? model : undefined;
}

/** Does whatever is missing until the model answers. Tells whether it does. */
export async function setUpLocalAi(model: string): Promise<boolean> {
  if (now.step) return false;
  const stop = new AbortController();
  download = stop;
  try {
    change({ step: 'start', model, problem: '', progress: null });
    let { ollama } = await lookAtPc();
    if (!ollama.installed) {
      change({ step: 'install' });
      await installOllama();
      ({ ollama } = await lookAtPc());
      if (!ollama.installed) throw new Error('Ollama was not found after the installation. Install it from its page, SUSI then goes on.');
    }
    if (!ollama.reachable) {
      change({ step: 'start' });
      await startOllama(lookAtPc);
    }
    if (!now.status?.ollama.models.includes(model)) {
      const size = (ollamaSetupModels.find(({ id }) => id === model)?.sizeGB ?? 0) * GB;
      change({ step: 'download', progress: { done: 0, total: size } });
      await pullModel(model, size, (progress) => change({ progress }), stop.signal);
      await lookAtPc();
    }
    change({ step: 'test', progress: null });
    await testLocalModel(model);
    saveStoredOllamaModel(model);
    change({ step: null });
    const title = 'SUSI now works without internet';
    const message = `${model} is ready on this PC.`;
    void showNews(title, message);
    addNotification(providerOwner() ?? 'guest', { title, message, type: 'update' });
    return true;
  } catch (problem) {
    const reason = problem instanceof Error ? problem.message : 'This did not work. Try again.';
    change({ step: null, progress: null, problem: stop.signal.aborted ? '' : reason });
    return false;
  } finally {
    download = null;
  }
}

/** Stops the download. What is there already is kept, and the next attempt goes on from it. */
export const stopDownload = (): void => download?.abort();

/** Ollama does not always start with Windows. Tells whether a model on this PC can answer now. */
export async function wakeLocalAi(): Promise<boolean> {
  const { ollama } = await lookAtPc();
  if (!ollama.installed) return false;
  if (!ollama.reachable) await startOllama(lookAtPc);
  return Boolean(now.status?.ollama.models.length);
}

/** Says once that this PC can also work without internet, and with which model. */
export async function suggestOfflineAi(userId: string): Promise<void> {
  const key = `susi-offline-ai-suggested:${userId}`;
  if (localStorage.getItem(key) || getStoredOllamaModel()) return;
  await lookAtPc();
  const model = suggestedModel(now);
  if (!model) return;
  localStorage.setItem(key, model);
  addNotification(userId, {
    title: 'SUSI can also work without internet',
    message: `${model} fits this PC and is free. Set it up in the settings under "Offline AI".`,
    type: 'update',
  });
}

/** Everything about the AI on this PC. The first page that asks lets SUSI look at the PC. */
export function useLocalAi(inApp = true): LocalAiState {
  const ai = useSyncExternalStore(follow, () => now, () => NOTHING);
  useEffect(() => {
    if (inApp) void lookAtPc().catch(() => { /* The setup shows the reason. Everywhere else it is only a suggestion. */ });
  }, [inApp]);
  return ai;
}
