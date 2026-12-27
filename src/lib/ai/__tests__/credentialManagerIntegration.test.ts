import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  persistCredentialSecure,
  retrieveCredentialSecure,
  deleteCredentialSecure,
  saveStoredProviderConnections,
  getStoredProviderConnections,
  hydrateSecureCredentials,
  setBrowserProviderOwner,
} from '@/lib/ai/providerVault';
import type { ProviderConnectionMetadata } from '@/types/aiProviders';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/backend/supabase/client', () => ({ createClient: () => ({ rpc }) }));

describe('Windows Credential Manager Integration (P0 Verification)', () => {
  const mockCredStore = new Map<string, string>();
  const storageMock = new Map<string, string>();

  beforeEach(() => {
    mockCredStore.clear();
    storageMock.clear();
    rpc.mockReset();

    const localStorageMock = {
      getItem: (k: string) => storageMock.get(k) || null,
      setItem: (k: string, v: string) => storageMock.set(k, String(v)),
      removeItem: (k: string) => storageMock.delete(k),
      clear: () => storageMock.clear(),
      length: 0,
      key: () => null,
    };

    Object.defineProperty(globalThis, 'localStorage', {
      value: localStorageMock,
      writable: true,
      configurable: true,
    });

    (globalThis as any).window = globalThis;
    (window as any).localStorage = localStorageMock;
    (window as any).dispatchEvent = vi.fn();
    (globalThis as any).CustomEvent = class CustomEvent {
      constructor(public type: string, public detail?: any) {}
    };

    setBrowserProviderOwner(null);

    // Mock Tauri IPC bridge
    (window as any).__TAURI__ = {
      invoke: vi.fn(async (cmd: string, args: Record<string, unknown>) => {
        if (cmd === 'save_credential_secure') {
          // Verify arguments match Rust command signature: service, user, secret
          expect(args.service).toBe('susi-ai');
          expect(args.user).toBeDefined();
          expect(args.secret).toBeDefined();
          mockCredStore.set(`${args.service}:${args.user}`, args.secret as string);
          return true;
        }

        if (cmd === 'get_credential_secure') {
          expect(args.service).toBe('susi-ai');
          expect(args.user).toBeDefined();
          return mockCredStore.get(`${args.service}:${args.user}`) || null;
        }

        if (cmd === 'delete_credential_secure') {
          expect(args.service).toBe('susi-ai');
          expect(args.user).toBeDefined();
          const existed = mockCredStore.delete(`${args.service}:${args.user}`);
          return existed;
        }

        throw new Error(`Unknown Tauri command: ${cmd}`);
      }),
    };
  });

  it('1. persistCredentialSecure calls Tauri with exact matching parameters { service, user, secret }', async () => {
    const res = await persistCredentialSecure('conn_openai_1', 'sk-test-secret-key-12345');
    expect(res).toBe(true);
    expect((window as any).__TAURI__.invoke).toHaveBeenCalledWith('save_credential_secure', {
      service: 'susi-ai',
      user: 'conn_openai_1',
      key: 'conn_openai_1',
      secret: 'sk-test-secret-key-12345',
    });
    expect(mockCredStore.get('susi-ai:conn_openai_1')).toBe('sk-test-secret-key-12345');
  });

  it('2. retrieveCredentialSecure calls Tauri with { service, user } and retrieves stored secret', async () => {
    mockCredStore.set('susi-ai:conn_anthropic_1', 'sk-ant-test-9999');
    const secret = await retrieveCredentialSecure('conn_anthropic_1');
    expect(secret).toBe('sk-ant-test-9999');
    expect((window as any).__TAURI__.invoke).toHaveBeenCalledWith('get_credential_secure', {
      service: 'susi-ai',
      user: 'conn_anthropic_1',
      key: 'conn_anthropic_1',
    });
  });

  it('3. deleteCredentialSecure calls Tauri with { service, user } and deletes stored secret', async () => {
    mockCredStore.set('susi-ai:conn_to_delete', 'sk-delete-me');
    const deleted = await deleteCredentialSecure('conn_to_delete');
    expect(deleted).toBe(true);
    expect(mockCredStore.has('susi-ai:conn_to_delete')).toBe(false);
  });

  const connection: ProviderConnectionMetadata = {
    id: 'conn-account',
    workspaceId: '',
    provider: 'openai',
    providerLabel: 'OpenAI',
    maskedKeySuffix: '1234',
    rawKey: 'fake-test-secret-1234',
    selectedModel: 'gpt-4o',
    availableModels: ['gpt-4o'],
    status: 'connected',
    capabilities: { voice: true, chat: true, code: true },
    createdAt: '2026-12-17T00:00:00Z',
  };

  it('saves and restores database keys for the same account only', async () => {
    const rows = new Map<string, { revision: string; connections: ProviderConnectionMetadata[] }>();
    rpc.mockImplementation(async (command, args) => {
      if (command === 'read_provider_connections') {
        return { data: rows.get(args.p_owner) ?? { revision: '', connections: [] } };
      }
      rows.set(args.p_owner, { revision: '1', connections: args.p_connections });
      return { data: '1' };
    });

    setBrowserProviderOwner('account-a');
    await hydrateSecureCredentials();
    await saveStoredProviderConnections([connection], 'account-a');
    expect(storageMock.size).toBe(0);
    setBrowserProviderOwner('account-b');
    expect(await hydrateSecureCredentials()).toEqual([]);
    await expect(saveStoredProviderConnections([connection], 'account-a')).rejects.toThrow();
    setBrowserProviderOwner(null);
    expect(getStoredProviderConnections()).toEqual([]);
    setBrowserProviderOwner('account-a');
    expect(await hydrateSecureCredentials()).toEqual([connection]);
    await saveStoredProviderConnections([], 'account-a');
    expect(rows.get('account-a')?.connections).toEqual([]);
  });

  it('ignores an in-flight credential read after switching accounts', async () => {
    let finish: (value: unknown) => void = () => {};
    rpc.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    setBrowserProviderOwner('account-a');
    const reading = hydrateSecureCredentials();
    setBrowserProviderOwner('account-b');
    finish({ data: { revision: '1', connections: [connection] } });
    expect(await reading).toEqual([]);
    expect(getStoredProviderConnections()).toEqual([]);
  });

  it('reports a database save failure without publishing the credential', async () => {
    setBrowserProviderOwner('account-a');
    rpc.mockResolvedValueOnce({ data: { revision: '', connections: [] } });
    await hydrateSecureCredentials();
    rpc.mockResolvedValueOnce({ error: { code: '42501' } });
    await expect(saveStoredProviderConnections([connection], 'account-a')).rejects.toThrow();
    expect(getStoredProviderConnections()).toEqual([]);
  });
});
