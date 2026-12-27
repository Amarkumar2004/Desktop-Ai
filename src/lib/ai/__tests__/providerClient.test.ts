import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiProviderId, ProviderConnectionMetadata } from '@/types/aiProviders';
import { buildConnection, KeyProblem, menuModels, moved, readKeyModels, withConnection } from '../providerClient';

vi.mock('@/lib/security/desktopAuthClient', () => ({
  fetchWithDesktopAuth: (path: string, init: RequestInit) => fetch(path, init),
}));

afterEach(() => vi.unstubAllGlobals());

const found = {
  recommended: 'fast',
  models: ['fast', 'strong', 'small'].map((id) => ({ id, provider: 'groq' as const, displayName: id })),
};
const uses = { voice: true, chat: true, coding: false } as never;
const connection = (provider: AiProviderId, apiKey = 'gsk_0123456789abcd') =>
  buildConnection({ key: { provider, apiKey }, model: 'strong', found, uses, answered: true });

describe('a saved key', () => {
  it('shows only the end of the key and keeps the chosen model in front', () => {
    const saved = connection('groq');
    expect(saved).toMatchObject({ provider: 'groq', maskedKeySuffix: '••••abcd', selectedModel: 'strong', status: 'connected' });
    expect(saved.availableModels).toEqual(['strong', 'fast', 'small']);
    expect(saved.lastValidatedAt).toBeTruthy();
  });

  it('shows nothing of a very short key', () => {
    expect(connection('groq', 'abcd1234').maskedKeySuffix).toBe('••••');
  });

  it('is named after its address when the service is the user\'s own', () => {
    const own = buildConnection({
      key: { provider: 'custom_openai', apiKey: 'secret-key-1234', baseUrl: 'https://ai.example.com/v1' },
      model: 'fast', found, uses, answered: false,
    });
    expect(own.displayName).toBe('ai.example.com');
    expect(own.lastValidatedAt).toBeUndefined();
  });

  it('keeps its place and its age when it is replaced', () => {
    const first = { ...connection('groq'), id: 'first', createdAt: '2026-01-01T00:00:00.000Z' };
    const changed = buildConnection({ key: { provider: 'groq', apiKey: 'gsk_new_key_9999' }, model: 'fast', found, uses, answered: true, previous: first });
    expect(changed).toMatchObject({ id: 'first', createdAt: '2026-01-01T00:00:00.000Z', maskedKeySuffix: '••••9999' });

    const all = [connection('openai'), first, connection('mistral')];
    expect(withConnection(all, changed).map(({ provider, selectedModel }) => [provider, selectedModel]))
      .toEqual([['openai', 'strong'], ['groq', 'fast'], ['mistral', 'strong']]);
  });

  it('goes to the top when the service is new', () => {
    expect(withConnection([connection('openai')], connection('groq')).map(({ provider }) => provider)).toEqual(['groq', 'openai']);
  });
});

describe('the menu of models', () => {
  it('has no doubles and no more than the account can store', () => {
    expect(menuModels('b', 'a', 'b', '', 'c')).toEqual(['b', 'a', 'c']);
    expect(menuModels(...Array.from({ length: 300 }, (_, i) => `model-${i}`))).toHaveLength(40);
  });
});

describe('the order of the keys', () => {
  const all = ['a', 'b', 'c'].map((id) => ({ id }) as ProviderConnectionMetadata);
  it('changes by one place and never loses a key', () => {
    expect(moved(all, 2, 1).map(({ id }) => id)).toEqual(['a', 'c', 'b']);
    expect(moved(all, 0, 1).map(({ id }) => id)).toEqual(['b', 'a', 'c']);
    expect(moved(all, 0, -1)).toBe(all);
    expect(moved(all, 2, 3)).toBe(all);
  });
});

describe('reading the models of a key', () => {
  it('passes on the reason when the service refuses the key', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'Groq refused this key.', reason: 'key' }, { status: 401 })));
    const problem = await readKeyModels({ provider: 'groq', apiKey: 'gsk_wrong' }).catch((error) => error);
    expect(problem).toBeInstanceOf(KeyProblem);
    expect(problem).toMatchObject({ message: 'Groq refused this key.', reason: 'key' });
  });

  it('stays readable when the answer is no JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 502 })));
    await expect(readKeyModels({ provider: 'groq', apiKey: 'gsk_any' })).rejects.toThrow('SUSI could not check this key. Try again.');
  });
});
