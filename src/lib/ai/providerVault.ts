'use client';

import type {
  AiProviderId,
  ProviderConnectionMetadata,
} from '@/types/aiProviders';
import { createClient } from '@/backend/supabase/client';
import type { Json } from '@/backend/types/database';
import { aiProvider } from '@/data/aiProviders';
import { isOwnVoice, type OwnVoice } from '@/lib/voice/ownVoice';

export const STORAGE_KEY_SELECTED_MODEL = 'susi_ai_selected_model_v2';
const CREDENTIAL_SERVICE = 'susi-ai';

type DesktopInvoke = (command: string, args: Record<string, string>) => Promise<unknown>;

async function getCredentialInvoke(): Promise<DesktopInvoke | undefined> {
  if (typeof window === 'undefined') return;
  const desktop = window as Window & { __TAURI__?: { invoke?: DesktopInvoke }; __TAURI_IPC__?: unknown };
  if (desktop.__TAURI__?.invoke) return desktop.__TAURI__.invoke.bind(desktop.__TAURI__);
  if (typeof desktop.__TAURI_IPC__ === 'function') {
    const { invoke } = await import('@tauri-apps/api/tauri');
    return invoke;
  }
}

export interface UnifiedModelOption {
  id: string; // 'auto' or '${providerId}:${modelName}'
  label: string;
  providerId: AiProviderId | 'auto';
  providerName: string;
  modelName: string;
  badge?: string;
}

/**
 * Returns default initial connections.
 * By default empty: user must explicitly add their key in Settings to show connected.
 */
export function getDefaultProviderConnections(): ProviderConnectionMetadata[] {
  return [];
}

/**
 * Persists an API credential encrypted at rest via Windows Credential Manager (DPAPI) when running in Tauri.
 * Matches Rust Tauri command signature: save_credential_secure(service, user, secret)
 */
export async function persistCredentialSecure(key: string, secret: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const invoke = await getCredentialInvoke();
    if (invoke) {
      const res = await invoke('save_credential_secure', {
        service: CREDENTIAL_SERVICE,
        user: key,
        key: key,
        secret,
      });
      return Boolean(res);
    }
  } catch (err) {
    console.error('[ProviderVault] Failed to save credential in Windows Credential Manager:', err);
    throw err;
  }
  // Browser mode has no secure persistent credential store. Never report success:
  // saveStoredProviderConnections must keep the secret out of localStorage and fail closed.
  return false;
}

/**
 * Retrieves an encrypted credential from Windows Credential Manager when running in Tauri.
 * Matches Rust Tauri command signature: get_credential_secure(service, user)
 */
export async function retrieveCredentialSecure(key: string): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  try {
    const invoke = await getCredentialInvoke();
    if (invoke) {
      const res = await invoke('get_credential_secure', {
        service: CREDENTIAL_SERVICE,
        user: key,
        key: key,
      });
      return typeof res === 'string' && res.length > 0 ? res : null;
    }
  } catch (err) {
    console.warn('[ProviderVault] Could not load credential from Windows Credential Manager:', err);
  }
  return null;
}

/**
 * Deletes a stored credential from Windows Credential Manager when running in Tauri.
 * Matches Rust Tauri command signature: delete_credential_secure(service, user)
 */
export async function deleteCredentialSecure(key: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const invoke = await getCredentialInvoke();
    if (invoke) {
      const res = await invoke('delete_credential_secure', {
        service: CREDENTIAL_SERVICE,
        user: key,
        key: key,
      });
      return Boolean(res);
    }
  } catch (err) {
    console.warn('[ProviderVault] Could not delete credential from Windows Credential Manager:', err);
  }
  // No native credential store is available in a regular browser session.
  return false;
}

type ProviderAccount = {
  id: string;
  revision: string | null;
  connections: ProviderConnectionMetadata[];
  /** The user's voice at ElevenLabs. It is stored in the same place, but it is no AI that answers. */
  voice: OwnVoice | null;
  loading?: Promise<ProviderConnectionMetadata[]>;
};

let providerAccount: ProviderAccount | null = null;

function notifyProviderUpdate() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('susi-providers-updated'));
  }
}

export function setBrowserProviderOwner(owner: string | null) {
  if (typeof window === 'undefined' || (providerAccount?.id ?? null) === owner) return;
  providerAccount = owner ? { id: owner, revision: null, connections: [], voice: null } : null;
  notifyProviderUpdate();
}

export function getStoredProviderConnections(): ProviderConnectionMetadata[] {
  return providerAccount?.connections ?? [];
}

export const getOwnVoice = (): OwnVoice | null => providerAccount?.voice ?? null;

const VOICE_SERVICE = 'elevenlabs';

/** Versions before 0.1.25 list it among the AI services. For them it is one that is not connected. */
const storedVoice = ({ key, ...voice }: OwnVoice) => ({
  id: VOICE_SERVICE, workspaceId: '', provider: VOICE_SERVICE, providerLabel: 'ElevenLabs', displayName: 'ElevenLabs voice',
  maskedKeySuffix: `••••${key.slice(-4)}`, rawKey: key, selectedModel: voice.model, availableModels: [], status: 'not_connected',
  capabilities: { voice: false, chat: false, code: false }, createdAt: new Date().toISOString(), voice,
});

/** Separates the voice from the AI services. */
function sortStored(stored: unknown[]): Pick<ProviderAccount, 'connections' | 'voice'> {
  const isVoice = (entry: unknown) => (entry as { provider?: unknown } | null)?.provider === VOICE_SERVICE;
  const found = stored.find(isVoice) as { rawKey?: unknown; voice?: object } | undefined;
  const voice = found && { ...found.voice, key: found.rawKey };
  return { connections: stored.filter((entry) => !isVoice(entry)) as ProviderConnectionMetadata[], voice: isOwnVoice(voice) ? voice : null };
}

const voiceConnection = (provider: AiProviderId) => getStoredProviderConnections().find((connection) =>
  connection.provider === provider && connection.status === 'connected' && connection.capabilities.voice && connection.rawKey);

/** The user's own key for a service, if it may be used for the voice. */
export const ownVoiceKey = (provider: AiProviderId): string | undefined => voiceConnection(provider)?.rawKey;

/** The services that understand a recording, and those with a natural voice. */
export const HEARING_SERVICES: AiProviderId[] = ['google_gemini', 'groq', 'freellmapi', 'openai'];
export const SPEAKING_SERVICES: AiProviderId[] = ['google_gemini', 'freellmapi'];

/** The key of the user's FreeLLMAPI and where that runs. It can also hear and speak. */
export function ownFreeLlm(): { freellmapi?: string; freellmapiAddress?: string } {
  const connection = voiceConnection('freellmapi');
  return connection ? { freellmapi: connection.rawKey, freellmapiAddress: connection.baseUrl } : {};
}

/** Whose keys and notes are in use, or null when nobody is signed in. */
export const providerOwner = (): string | null => providerAccount?.id ?? null;

export function hydrateSecureCredentials(): Promise<ProviderConnectionMetadata[]> {
  const account = providerAccount;
  if (!account) return Promise.resolve([]);
  if (account.revision !== null) return Promise.resolve(account.connections);
  if (account.loading) return account.loading;

  const client = createClient();
  if (!client) return Promise.reject(new Error('API key storage is unavailable.'));
  account.loading = (async () => {
    const { data, error } = await client.rpc('read_provider_connections', { p_owner: account.id });
    if (account !== providerAccount) return [];
    if (error || !data || typeof data !== 'object' || Array.isArray(data) ||
      typeof data.revision !== 'string' || !Array.isArray(data.connections)) {
      throw new Error('Could not load the API keys for this account.');
    }
    account.revision = data.revision;
    Object.assign(account, sortStored(data.connections));
    notifyProviderUpdate();
    return account.connections;
  })().finally(() => { account.loading = undefined; });
  return account.loading;
}

export const saveStoredProviderConnections = (connections: ProviderConnectionMetadata[], expectedOwner: string | null): Promise<void> =>
  writeAccount({ connections }, expectedOwner);

/** Null removes the voice. */
export const saveOwnVoice = (voice: OwnVoice | null, expectedOwner: string | null): Promise<void> => writeAccount({ voice }, expectedOwner);

async function writeAccount(change: Partial<Pick<ProviderAccount, 'connections' | 'voice'>>, expectedOwner: string | null): Promise<void> {
  const account = providerAccount;
  if (!account || account.id !== expectedOwner) throw new Error('Sign in to save API keys for this account.');
  const client = createClient();
  if (!client) throw new Error('API key storage is unavailable.');
  if (account.revision === null) throw new Error('Load the account API keys before saving changes.');
  const { connections = account.connections, voice = account.voice } = change;

  const { data, error } = await client.rpc('write_provider_connections', {
    p_owner: account.id,
    p_revision: account.revision,
    p_connections: [...connections, ...(voice ? [storedVoice(voice)] : [])] as unknown as Json,
  });
  if (account !== providerAccount) throw new Error('The signed-in account changed.');
  if (error?.code === '40001') {
    account.revision = null;
    void hydrateSecureCredentials().catch(() => {});
    throw new Error('API keys changed in another session. Review the current list and try again.');
  }
  if (error || typeof data !== 'string') throw new Error('Could not save the API keys to the database.');
  account.revision = data;
  Object.assign(account, { connections, voice });
  notifyProviderUpdate();
}

/**
 * Saves and retrieves the currently selected global AI model.
 */
const LOCAL_MODEL_KEY = 'susi-desktop-ollama-model';

export function getStoredOllamaModel(): string | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage?.getItem(LOCAL_MODEL_KEY) || undefined;
  } catch {
    return undefined;
  }
}

export function saveStoredOllamaModel(model: string): void {
  if (typeof window !== 'undefined') localStorage.setItem(LOCAL_MODEL_KEY, model);
}

export function getStoredSelectedModel(): string {
  if (typeof window === 'undefined') return 'auto';
  try {
    return localStorage.getItem(`${STORAGE_KEY_SELECTED_MODEL}:${providerAccount?.id ?? 'guest'}`) || 'auto';
  } catch {
    return 'auto';
  }
}

export function saveStoredSelectedModel(modelId: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(`${STORAGE_KEY_SELECTED_MODEL}:${providerAccount?.id ?? 'guest'}`, modelId);
    window.dispatchEvent(
      new CustomEvent('susi-model-selected', { detail: { modelId } })
    );
  } catch (err) {
    console.error('Failed to save selected model', err);
  }
}

/**
 * Derives the unified list of selectable models across all connected providers.
 */
export function getUnifiedModelsList(
  connections: ProviderConnectionMetadata[] = getStoredProviderConnections()
): UnifiedModelOption[] {
  const options: UnifiedModelOption[] = [
    {
      id: 'auto',
      label: 'Auto (SUSI picks)',
      providerId: 'auto',
      providerName: 'SUSI Smart Router',
      modelName: 'auto',
      badge: 'Auto-Pilot',
    },
  ];

  const connected = connections.filter((c) => c.status === 'connected' && Array.isArray(c.availableModels) && c.availableModels.length > 0);

  for (const conn of connected) {
    // A service that SUSI no longer knows cannot answer.
    const providerConfig = aiProvider(conn.provider);
    if (!providerConfig) continue;
    const providerName = conn.displayName || providerConfig.name;
    const models = Array.isArray(conn.availableModels) ? conn.availableModels : [];

    for (const model of models) {
      options.push({
        id: `${conn.provider}:${model}`,
        label: `${model} (${providerName})`,
        providerId: conn.provider,
        providerName,
        modelName: model,
      });
    }
  }

  return options;
}

/**
 * Packages active credentials payload to send with stream requests.
 */
export function packageActiveProvidersPayload(
  connections: ProviderConnectionMetadata[] = getStoredProviderConnections()
): Record<string, { apiKey?: string; baseUrl?: string; selectedModel?: string }> {
  const payload: Record<string, { apiKey?: string; baseUrl?: string; selectedModel?: string }> = {};

  for (const c of connections) {
    if (c.status === 'connected' && aiProvider(c.provider)) {
      payload[c.provider] = {
        apiKey: c.rawKey || undefined,
        baseUrl: c.baseUrl || undefined,
        selectedModel: c.selectedModel || undefined,
      };
    }
  }

  return payload;
}
