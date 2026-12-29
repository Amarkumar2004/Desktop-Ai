import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnVoice } from '@/lib/voice/ownVoice';
import type { ProviderConnectionMetadata } from '@/types/aiProviders';
import {
  getOwnVoice, getStoredProviderConnections, hydrateSecureCredentials, ownVoiceKey, saveOwnVoice, saveStoredProviderConnections, setBrowserProviderOwner,
} from '../providerVault';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/backend/supabase/client', () => ({ createClient: () => ({ rpc }) }));

const voice: OwnVoice = { key: 'made-up-voice-key', id: 'agent_1', voiceId: 'voice1', name: 'Meera', agent: 'Support', female: true, model: 'eleven_v4_turbo', settings: { speed: 1.1 } };
const connection = {
  id: 'gemini', workspaceId: '', provider: 'google_gemini', providerLabel: 'Google Gemini', maskedKeySuffix: '••••1234', rawKey: 'made-up-key-1234', selectedModel: 'gemini',
  availableModels: ['gemini'], status: 'connected', capabilities: { voice: true, chat: true, code: true }, createdAt: '2026-12-29T00:00:00Z',
} as ProviderConnectionMetadata;

/** What the database holds. */
let stored: { revision: string; connections: Array<Record<string, unknown>> };
const signIn = async () => {
  setBrowserProviderOwner(null);
  setBrowserProviderOwner('account-a');
  await hydrateSecureCredentials();
};

beforeEach(() => {
  vi.stubGlobal('window', new EventTarget());
  stored = { revision: '1', connections: [connection as unknown as Record<string, unknown>] };
  rpc.mockReset().mockImplementation(async (command: string, { p_connections }: { p_connections: typeof stored.connections }) => {
    if (command === 'read_provider_connections') return { data: structuredClone(stored) };
    stored = { revision: String(Number(stored.revision) + 1), connections: JSON.parse(JSON.stringify(p_connections)) };
    return { data: stored.revision };
  });
});
afterEach(() => {
  setBrowserProviderOwner(null);
  vi.unstubAllGlobals();
});

describe('the voice from ElevenLabs in the account', () => {
  it('is stored beside the AI services without being one of them', async () => {
    await signIn();
    const changed = vi.fn();
    window.addEventListener('susi-providers-updated', changed);
    await saveOwnVoice(voice, 'account-a');
    expect(changed).toHaveBeenCalledTimes(1);
    expect(getOwnVoice()).toEqual(voice);
    expect(getStoredProviderConnections()).toEqual([connection]);

    await signIn();
    expect(getOwnVoice()).toEqual(voice);
    expect(getStoredProviderConnections()).toEqual([connection]);
    expect(ownVoiceKey('google_gemini')).toBe('made-up-key-1234');
  });

  it('stays when the AI services change, and they stay when it is removed', async () => {
    await signIn();
    await saveOwnVoice(voice, 'account-a');
    await saveStoredProviderConnections([], 'account-a');
    expect(stored.connections).toHaveLength(1);
    await saveStoredProviderConnections([connection], 'account-a');
    await signIn();
    expect(getOwnVoice()).toEqual(voice);
    await saveOwnVoice(null, 'account-a');
    expect(stored.connections).toEqual([connection]);
    await signIn();
    expect(getOwnVoice()).toBeNull();
  });

  it('looks to older versions like a service that is not connected', async () => {
    await signIn();
    await saveOwnVoice(voice, 'account-a');
    const entry = stored.connections[1];
    expect(Object.keys(entry)).toEqual(expect.arrayContaining(Object.keys(connection)));
    expect(entry).toMatchObject({ provider: 'elevenlabs', status: 'not_connected', capabilities: { voice: false, chat: false, code: false } });
    // The key is there only once.
    expect(JSON.stringify(entry).split(voice.key)).toHaveLength(2);
  });

  it('is left out when it is not complete, and belongs to one account only', async () => {
    stored.connections.push({ provider: 'elevenlabs', rawKey: 'x', voice: { name: 'Broken' } }, { provider: 'elevenlabs' });
    await signIn();
    expect(getOwnVoice()).toBeNull();
    expect(getStoredProviderConnections()).toEqual([connection]);
    await saveOwnVoice(voice, 'account-a');
    await expect(saveOwnVoice(voice, 'account-b')).rejects.toThrow('Sign in');
    setBrowserProviderOwner('account-b');
    expect(getOwnVoice()).toBeNull();
  });

  it('is not shown as saved when the database refused it', async () => {
    await signIn();
    rpc.mockResolvedValueOnce({ error: { code: '42501' } });
    await expect(saveOwnVoice(voice, 'account-a')).rejects.toThrow('Could not save');
    expect(getOwnVoice()).toBeNull();
  });
});
