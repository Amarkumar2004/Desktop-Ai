import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { ensureDefaultWorkspace, getUserWorkspaces, createWorkspace } from '../services/workspaceService';
import { getUserSettings, updateUserSettings } from '../services/userSettingsService';
import { getProfileById, updateProfile } from '../services/profileService';
import { proxy } from '../../proxy';
import * as clientModule from '../supabase/client';

describe('Supabase Production Authentication & User Services', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    clientModule.resetBrowserClientForTesting();
  });

  afterEach(() => {
    process.env = originalEnv;
    clientModule.resetBrowserClientForTesting();
    vi.restoreAllMocks();
  });

  describe('Offline / Desktop Fallback Behaviors', () => {
    beforeEach(() => {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    });

    it('returns default fallback workspace when Supabase is unconfigured', async () => {
      const workspaces = await getUserWorkspaces('user-offline-123');
      expect(workspaces).toHaveLength(1);
      expect(workspaces[0].name).toBe('SUSI Autonomous Command Hub');
      expect(workspaces[0].plan).toBe('starter');
    });

    it('ensureDefaultWorkspace falls back cleanly in offline mode without crashing', async () => {
      const ws = await ensureDefaultWorkspace('user-offline-123', 'My Local Hub');
      expect(ws).toBeDefined();
      expect(ws.name).toBeTruthy();
    });

    it('user settings fall back to local defaults when Supabase is unconfigured', async () => {
      const settings = await getUserSettings('user-offline-123');
      expect(settings).toBeDefined();
      expect(settings.theme).toBe('dark');
      expect(settings.voice_enabled).toBe(true);
    });

    it('user profile falls back to default commander profile when unconfigured', async () => {
      const profile = await getProfileById('user-offline-123');
      expect(profile).not.toBeNull();
      expect(profile?.email).toBe('commander@susi-ai.local');
      expect(profile?.role).toBe('owner');
    });
  });

  it('gives an account without a profile no made-up name', async () => {
    const rows = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }) };
    vi.spyOn(clientModule, 'isSupabaseConfigured').mockReturnValue(true);
    vi.spyOn(clientModule, 'createClient').mockReturnValue({ from: () => rows } as never);
    expect(await getProfileById('user-without-profile')).toBeNull();
    expect(rows.eq).toHaveBeenCalledWith('id', 'user-without-profile');
  });

  describe('Workspace Provisioning & RLS User Isolation', () => {
    it('creates workspace and owner membership record with correct user_id', async () => {
      const fakeWorkspace = {
        id: 'ws-test-uuid-001',
        name: 'Alpha Team Hub',
        slug: 'alpha-team-hub-test',
        owner_id: 'user-alpha-999',
        plan: 'starter' as const,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const mockSupabase = {
        from: vi.fn((table: string) => {
          if (table === 'workspaces') {
            return {
              select: vi.fn().mockReturnThis(),
              eq: vi.fn().mockReturnThis(),
              order: vi.fn().mockResolvedValue({ data: [], error: null }),
              insert: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({ data: fakeWorkspace, error: null }),
                }),
              }),
            };
          }
          if (table === 'workspace_members') {
            return {
              insert: vi.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return {};
        }),
      };

      vi.spyOn(clientModule, 'isSupabaseConfigured').mockReturnValue(true);
      vi.spyOn(clientModule, 'createClient').mockReturnValue(mockSupabase as any);

      const ws = await ensureDefaultWorkspace('user-alpha-999', 'Alpha Team Hub');
      expect(ws.id).toBe('ws-test-uuid-001');
      expect(ws.owner_id).toBe('user-alpha-999');
      expect(mockSupabase.from).toHaveBeenCalledWith('workspaces');
      expect(mockSupabase.from).toHaveBeenCalledWith('workspace_members');
    });

    it('enforces that User B cannot access User A workspaces in isolated query', async () => {
      const userA_Id = '11111111-1111-1111-1111-111111111111';
      const userB_Id = '22222222-2222-2222-2222-222222222222';

      const databaseStore: Record<string, any[]> = {
        workspaces: [
          {
            id: 'ws-user-a',
            name: "User A's Secret Space",
            slug: 'secret-a',
            owner_id: userA_Id,
            plan: 'starter',
          },
        ],
      };

      const mockSupabase = {
        from: vi.fn((table: string) => ({
          select: vi.fn().mockReturnThis(),
          eq: vi.fn((col: string, val: string) => ({
            order: vi.fn().mockImplementation(() => {
              const matched = (databaseStore[table] || []).filter((row) => row[col] === val);
              return Promise.resolve({ data: matched, error: null });
            }),
          })),
        })),
      };

      vi.spyOn(clientModule, 'isSupabaseConfigured').mockReturnValue(true);
      vi.spyOn(clientModule, 'createClient').mockReturnValue(mockSupabase as any);

      // User A queries their workspaces
      const userA_Workspaces = await getUserWorkspaces(userA_Id);
      expect(userA_Workspaces).toHaveLength(1);
      expect(userA_Workspaces[0].id).toBe('ws-user-a');

      // User B queries their workspaces — strictly isolated, receives empty list
      const userB_Workspaces = await getUserWorkspaces(userB_Id);
      expect(userB_Workspaces).toHaveLength(0);
    });
  });

  describe('Route Protection & Next.js Middleware', () => {
    it('redirects unauthenticated web requests on /account to /login?next=%2Faccount', async () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-key';

      const request = new NextRequest('http://localhost:3000/account');
      const response = await proxy(request);

      expect(response.status).toBe(307);
      const location = response.headers.get('location');
      expect(location).toContain('/login?next=%2Faccount');
    });

    it('requires cloud auth on /account even when a desktop header is present', async () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-key';

      const request = new NextRequest('http://localhost:3000/account', {
        headers: {
          'x-susi-desktop-auth': 'unverified-desktop-token',
          cookie: 'susi_desktop_auth_token=unverified-desktop-token',
        },
      });

      const response = await proxy(request);
      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toContain('/login?next=%2Faccount');
    });

    it('requires cloud auth on /account when Supabase is not configured', async () => {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

      const request = new NextRequest('http://localhost:3000/account');
      const response = await proxy(request);

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toContain('/login?next=%2Faccount');
    });

    it('passes API routes through to their individual security handlers without redirection', async () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-key';

      const request = new NextRequest('http://localhost:3000/api/agents/runtime');
      const response = await proxy(request);

      expect(response.status).toBe(200);
      expect(response.headers.get('location')).toBeNull();
    });
  });
});

