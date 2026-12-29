'use client';

import { aiProvider } from '@/data/aiProviders';
import type { AiProviderId, ProviderCapability, ProviderConnectionMetadata, ProviderModel } from '@/types/aiProviders';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';

/** The account keeps up to this many services, and a list of models that fits its storage. */
export const MAX_CONNECTIONS = 10;
const MAX_SAVED_MODELS = 40;

export interface ProviderKeyInput {
  provider: AiProviderId;
  apiKey: string;
  baseUrl?: string;
}

/** What a key can be used for. */
export interface KeyModels {
  models: ProviderModel[];
  recommended: string;
  /** The model that already gave an answer with this key. */
  tested?: string;
  /** Why the key is fine but could not be tried out right now. */
  note?: string;
  /** Where SUSI found the program on this computer, when no address was given. */
  address?: string;
}

/** A readable reason why a key, a model or an address does not work. */
export class KeyProblem extends Error {
  constructor(message: string, readonly reason?: string, readonly needsAttention = false) {
    super(message);
    this.name = 'KeyProblem';
  }
}

async function ask<T>(path: string, body: object, signal?: AbortSignal): Promise<T> {
  const response = await fetchWithDesktopAuth(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  const result = await response.json().catch(() => null) as (T & { error?: string; reason?: string; needsAttention?: boolean }) | null;
  if (response.ok && result) return result;
  throw new KeyProblem(result?.error || 'SUSI could not check this key. Try again.', result?.reason, result?.needsAttention);
}

/** Lists the models of a key. A key that is not saved yet also has to give one answer. */
export const readKeyModels = (input: ProviderKeyInput & { test?: boolean }, signal?: AbortSignal) => ask<KeyModels>('/api/providers/models', input, signal);

/** Lets one model answer, or throws the reason why it cannot. */
export const testModel = (input: ProviderKeyInput & { model: string }) => ask<{ verified: true }>('/api/providers/verify', input);

export const keyInputOf = ({ provider, rawKey = '', baseUrl }: ProviderConnectionMetadata): ProviderKeyInput => ({ provider, apiKey: rawKey, baseUrl });

/** The models that are offered in the menus, the important ones first. */
export const menuModels = (...models: string[]): string[] => [...new Set(models.filter(Boolean))].slice(0, MAX_SAVED_MODELS);

function hostOf(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
}

export function buildConnection(input: {
  key: ProviderKeyInput;
  model: string;
  found: KeyModels;
  uses: Record<ProviderCapability, boolean>;
  answered: boolean;
  previous?: ProviderConnectionMetadata;
}): ProviderConnectionMetadata {
  const { key, model, found, uses, answered, previous } = input;
  const name = aiProvider(key.provider)?.name ?? key.provider;
  const now = new Date().toISOString();
  return {
    id: previous?.id ?? crypto.randomUUID(),
    workspaceId: previous?.workspaceId ?? '',
    provider: key.provider,
    providerLabel: name,
    displayName: key.provider === 'custom_openai' && key.baseUrl ? hostOf(key.baseUrl) : name,
    maskedKeySuffix: key.apiKey.length > 8 ? `••••${key.apiKey.slice(-4)}` : '••••',
    rawKey: key.apiKey,
    baseUrl: key.baseUrl,
    selectedModel: model,
    availableModels: menuModels(model, found.recommended, ...found.models.map(({ id }) => id)),
    status: 'connected',
    capabilities: { ...uses },
    createdAt: previous?.createdAt ?? now,
    lastValidatedAt: answered ? now : undefined,
  };
}

/** One key per service. A new service goes to the top, so that Auto tries it first. */
export function withConnection(all: ProviderConnectionMetadata[], added: ProviderConnectionMetadata): ProviderConnectionMetadata[] {
  return all.some(({ provider }) => provider === added.provider)
    ? all.map((connection) => connection.provider === added.provider ? added : connection)
    : [added, ...all];
}

export function moved<T>(all: T[], from: number, to: number): T[] {
  if (to < 0 || to >= all.length) return all;
  const next = [...all];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
