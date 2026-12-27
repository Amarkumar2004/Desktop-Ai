import { describe, expect, it, vi, afterEach } from 'vitest';
import { deleteConversation } from '../conversationService';

const fixtures = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/backend/supabase/client', () => ({
  isSupabaseConfigured: () => Boolean(fixtures.client),
  createClient: () => fixtures.client,
}));
vi.mock('@/backend/supabase/requestContext', () => ({ getActiveServerSupabaseContext: () => null }));

afterEach(() => { fixtures.client = null; });

it('requires a database and authenticated owner before deleting', async () => {
  await expect(deleteConversation('session-a')).rejects.toThrow('Database');
  fixtures.client = { auth: { getUser: async () => ({ data: {}, error: null }) } };
  await expect(deleteConversation('session-a')).rejects.toThrow('Sign in');
});

it('filters deletion by the authenticated account and returns failure when database deletion fails', async () => {
  const eq = vi.fn().mockReturnThis();
  const result = { data: null, error: { message: 'Network failed' } };
  fixtures.client = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner-a' } }, error: null }) },
    from: () => ({
      delete: () => ({ eq, select: () => ({ maybeSingle: async () => result }) }),
    }),
  };
  // Use the same chain object for each equality filter.
  const chain = { eq, select: () => ({ maybeSingle: async () => result }) };
  eq.mockReturnValue(chain);
  await expect(deleteConversation('session-a')).rejects.toThrow('Could not delete');
  expect(eq.mock.calls).toEqual([['id', 'session-a'], ['user_id', 'owner-a']]);
});
