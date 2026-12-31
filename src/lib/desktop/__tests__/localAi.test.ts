import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SetupStatus } from '../setupClient';

const client = vi.hoisted(() => ({
  readSetupStatus: vi.fn(), readGpuMemory: vi.fn(), installOllama: vi.fn(), startOllama: vi.fn(), pullModel: vi.fn(), testLocalModel: vi.fn(),
}));
const saved = vi.hoisted(() => ({ model: undefined as string | undefined }));
const addNotification = vi.hoisted(() => vi.fn());
vi.mock('../setupClient', () => client);
vi.mock('../shell', () => ({ showNews: vi.fn() }));
vi.mock('@/backend/services/notificationService', () => ({ addNotification }));
vi.mock('@/lib/ai/providerVault', () => ({
  getStoredOllamaModel: () => saved.model, saveStoredOllamaModel: (model: string) => { saved.model = model; }, providerOwner: () => 'me',
}));

/** An ordinary laptop, before anything is installed. */
const pc = { installed: false, reachable: false, models: [] as string[], freeGiB: 60 };
const status = (): SetupStatus => ({
  permissions: {} as SetupStatus['permissions'],
  hardware: { ramGiB: 15.7, cores: 8, cpu: 'CPU', freeGiB: pc.freeGiB },
  ollama: { installed: pc.installed, reachable: pc.reachable, models: [...pc.models] },
});
const fresh = async () => { vi.resetModules(); return import('../localAi'); };

beforeEach(() => {
  Object.assign(pc, { installed: false, reachable: false, models: [], freeGiB: 60 });
  saved.model = undefined;
  addNotification.mockReset();
  const memory = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => memory.set(key, value) });
  client.readSetupStatus.mockReset().mockImplementation(async () => status());
  client.readGpuMemory.mockReset().mockResolvedValue(4);
  client.installOllama.mockReset().mockImplementation(async () => { pc.installed = true; });
  client.startOllama.mockReset().mockImplementation(async (look: () => Promise<unknown>) => { pc.reachable = true; await look(); });
  client.pullModel.mockReset().mockImplementation(async (model: string) => { pc.models.push(model); });
  client.testLocalModel.mockReset().mockResolvedValue('OK');
});

describe('the AI on this PC', () => {
  it('does everything that is missing, and remembers the model only when it has answered', async () => {
    const { setUpLocalAi } = await fresh();
    client.testLocalModel.mockImplementation(async () => { expect(saved.model).toBeUndefined(); return 'OK'; });
    expect(await setUpLocalAi('qwen3.5:4b')).toBe(true);
    expect([client.installOllama, client.startOllama, client.pullModel, client.testLocalModel].map((call) => call.mock.calls.length)).toEqual([1, 1, 1, 1]);
    expect(saved.model).toBe('qwen3.5:4b');
    expect(addNotification).toHaveBeenCalledOnce();
  });

  it('installs and downloads nothing that is there already', async () => {
    Object.assign(pc, { installed: true, reachable: true, models: ['qwen3.5:2b'] });
    const { setUpLocalAi } = await fresh();
    expect(await setUpLocalAi('qwen3.5:2b')).toBe(true);
    expect(client.installOllama).not.toHaveBeenCalled();
    expect(client.startOllama).not.toHaveBeenCalled();
    expect(client.pullModel).not.toHaveBeenCalled();
  });

  it('stops when Ollama could not be installed, and can be tried again', async () => {
    client.installOllama.mockRejectedValueOnce(new Error('Install it from its page'));
    const { setUpLocalAi } = await fresh();
    expect(await setUpLocalAi('qwen3.5:4b')).toBe(false);
    expect(client.pullModel).not.toHaveBeenCalled();
    expect(saved.model).toBeUndefined();
    expect(await setUpLocalAi('qwen3.5:4b')).toBe(true);
  });

  it('works on one model at a time', async () => {
    const { setUpLocalAi } = await fresh();
    const first = setUpLocalAi('qwen3.5:4b');
    expect(await setUpLocalAi('qwen3.5:2b')).toBe(false);
    expect(await first).toBe(true);
    expect(client.pullModel).toHaveBeenCalledOnce();
  });

  it('keeps room for Ollama as long as it is not installed', async () => {
    const { suggestedModel } = await fresh();
    const ai = (installed: boolean) => { Object.assign(pc, { installed, freeGiB: 10 }); return { status: status(), vramGiB: 4, step: null, model: '', progress: null, problem: '' }; };
    expect(suggestedModel(ai(true))).toBe('qwen3.5:4b');
    expect(suggestedModel(ai(false))).toBe('qwen3.5:0.8b');
  });

  it('wakes Ollama for the offline mode, but never installs it by itself', async () => {
    const { wakeLocalAi } = await fresh();
    expect(await wakeLocalAi()).toBe(false);
    expect(client.installOllama).not.toHaveBeenCalled();
    Object.assign(pc, { installed: true, models: ['qwen3.5:2b'] });
    expect(await wakeLocalAi()).toBe(true);
    expect(client.startOllama).toHaveBeenCalledOnce();
  });

  it('suggests a model that fits once, and not to somebody who has one', async () => {
    const { suggestOfflineAi } = await fresh();
    await suggestOfflineAi('me');
    await suggestOfflineAi('me');
    expect(addNotification).toHaveBeenCalledOnce();
    expect(addNotification.mock.calls[0][1].message).toContain('qwen3.5:4b fits this PC');
    saved.model = 'qwen3.5:2b';
    await suggestOfflineAi('another');
    expect(addNotification).toHaveBeenCalledOnce();
  });
});
