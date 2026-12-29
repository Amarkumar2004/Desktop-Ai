'use client';

import { passwordLoginErrorMessage, signupErrorMessage } from './emailErrors';
import { countWrongPassword, forgetWrongPasswords, pauseMessage, signInPause } from './wrongPasswords';

import React, { createContext, useContext, useState, useEffect, useCallback, useLayoutEffect, ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import type { Session, User } from '@supabase/supabase-js';
import { createClient as createSupabaseClient, isSupabaseConfigured } from '@/backend/supabase/client';
import { setBrowserProviderOwner } from '@/lib/ai/providerVault';
import { setBrowserAgentOwner } from '@/backend/services/agentService';
import { setBrowserTaskOwner } from '@/backend/services/taskService';
import * as profileService from '@/backend/services/profileService';
import { ensureDefaultWorkspace } from '@/backend/services/workspaceService';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  workspaceName: string;
  role: string;
  avatarInitials: string;
  avatarUrl?: string;
  createdAt: string;
  theme?: string;
}

export interface AuthContextType {
  user: UserProfile | null;
  session: Session | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isConfigured: boolean;
  login: (email: string, password?: string) => Promise<{ success: boolean; error?: string }>;
  signup: (data: {
    fullName: string;
    email: string;
    workspaceName: string;
    password?: string;
  }) => Promise<{ success: boolean; error?: string; emailConfirmationRequired?: boolean }>;
  logout: () => Promise<void>;
  resetPasswordForEmail: (email: string) => Promise<{ success: boolean; error?: string }>;
  updatePassword: (password: string, currentPassword: string) => Promise<{ success: boolean; error?: string }>;
  updateProfile: (data: Partial<UserProfile>) => Promise<{ success: boolean; error?: string }>;
  refreshSession: () => Promise<void>;
}

function getInitials(name: string): string {
  if (!name.trim()) return 'U';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function mapSupabaseUser(u: User): UserProfile {
  const meta = u.user_metadata || {};
  const fullName = String(meta.full_name || meta.name || u.email?.split('@')[0] || 'User');
  return {
    id: u.id,
    email: u.email || '',
    fullName,
    workspaceName: String(meta.workspace_name || 'Personal Workspace'),
    role: 'Owner',
    avatarInitials: getInitials(fullName),
    avatarUrl: typeof meta.avatar_url === 'string' ? meta.avatar_url : undefined,
    createdAt: u.created_at,
  };
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  useLayoutEffect(() => {
    setBrowserProviderOwner(session?.user.id ?? null);
    setBrowserTaskOwner(session?.user.id ?? null);
    setBrowserAgentOwner(session?.user.id ?? null);
  }, [session?.user.id]);
  const [isLoading, setIsLoading] = useState(true);
  const router = useRouter();
  const configured = isSupabaseConfigured();

  const syncProfileDetails = useCallback(async (authUser: User) => {
    try {
      const dbProfile = await profileService.getProfileById(authUser.id);
      if (dbProfile) {
        setUser((prev) => {
          if (!prev || prev.id !== authUser.id) return prev;
          return {
            ...prev,
            fullName: dbProfile.full_name || prev.fullName,
            avatarUrl: dbProfile.avatar_url || prev.avatarUrl,
            role: dbProfile.role || prev.role,
            theme: dbProfile.theme || prev.theme,
            avatarInitials: getInitials(dbProfile.full_name || prev.fullName),
          };
        });
      }
    } catch {
      // Non-blocking profile enrichment fallback
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    const supabase = configured ? createSupabaseClient() : null;

    if (!supabase) {
      setUser(null);
      setSession(null);
      setIsLoading(false);
      return () => {
        mounted = false;
      };
    }

    // 1. Subscribe to auth changes (sign-in, token refresh, sign-out)
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, currentSession) => {
      if (!mounted) return;
      setSession(currentSession);
      if (currentSession?.user) {
        const mapped = mapSupabaseUser(currentSession.user);
        setUser(mapped);
        setTimeout(() => {
          if (!mounted) return;
          void syncProfileDetails(currentSession.user);
        }, 0);
      } else {
        setUser(null);
      }
      setIsLoading(false);
    });

    // 2. Initial session restoration
    void supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!mounted) return;
        if (!error && data?.session?.user) {
          setSession(data.session);
          setUser(mapSupabaseUser(data.session.user));
          void syncProfileDetails(data.session.user);
          void ensureDefaultWorkspace(
            data.session.user.id,
            String(data.session.user.user_metadata?.workspace_name || '')
          );
        } else {
          setSession(null);
          setUser(null);
        }
        setIsLoading(false);
      })
      .catch(() => {
        if (mounted) {
          setSession(null);
          setUser(null);
          setIsLoading(false);
        }
      });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [configured, syncProfileDetails]);

  const login = useCallback(async (email: string, password?: string) => {
    setIsLoading(true);
    try {
      if (!isSupabaseConfigured()) {
        return {
          success: false,
          error: 'Supabase is not configured. Running in offline desktop mode.',
        };
      }
      if (!email.trim()) return { success: false, error: 'Email address is required.' };
      if (!password?.trim()) return { success: false, error: 'Password is required.' };
      const pause = signInPause();
      if (pause) return { success: false, error: pauseMessage(pause) };

      const supabase = createSupabaseClient();
      if (!supabase) return { success: false, error: 'Unable to initialize Supabase client.' };

      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        if (error.code === 'invalid_credentials') countWrongPassword();
        return { success: false, error: passwordLoginErrorMessage(error) };
      }
      forgetWrongPasswords();
      if (!data.session || !data.user) {
        return { success: false, error: 'Supabase did not return an authenticated session.' };
      }

      setSession(data.session);
      setUser(mapSupabaseUser(data.user));
      void ensureDefaultWorkspace(
        data.user.id,
        String(data.user.user_metadata?.workspace_name || '')
      );
      return { success: true };
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : 'Login failed' };
    } finally {
      setIsLoading(false);
    }
  }, []);

  const signup = useCallback(
    async ({
      fullName,
      email,
      workspaceName,
      password,
    }: {
      fullName: string;
      email: string;
      workspaceName: string;
      password?: string;
    }) => {
      setIsLoading(true);
      try {
        if (!isSupabaseConfigured()) {
          return {
            success: false,
            error:
              'Supabase is not configured. Configure NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY first.',
          };
        }
        if (!password?.trim()) return { success: false, error: 'Password is required.' };
        if (!email.trim() || !fullName.trim()) {
          return { success: false, error: 'Full name and email are required.' };
        }

        const supabase = createSupabaseClient();
        if (!supabase) return { success: false, error: 'Unable to initialize Supabase client.' };

        const cleanWorkspaceName = workspaceName.trim() || 'Personal Workspace';
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo: window.location.origin + '/auth/callback',
            data: {
              full_name: fullName.trim(),
              workspace_name: cleanWorkspaceName,
            },
          },
        });

        if (error) return { success: false, error: signupErrorMessage(error) };

        if (data.session && data.user) {
          setSession(data.session);
          setUser(mapSupabaseUser(data.user));
          void ensureDefaultWorkspace(data.user.id, cleanWorkspaceName);
          return { success: true };
        }

        return {
          success: false,
          emailConfirmationRequired: true,
          error: 'Account created. Please check your email to confirm your account before signing in.',
        };
      } catch (err: unknown) {
        return { success: false, error: err instanceof Error ? err.message : 'Registration failed' };
      } finally {
        setIsLoading(false);
      }
    },
    []
  );

  const logout = useCallback(async () => {
    const supabase = isSupabaseConfigured() ? createSupabaseClient() : null;
    if (supabase) {
      const { error } = await supabase.auth.signOut();
      if (error) console.error('[Auth] Supabase sign-out failed:', error.message);
    }
    setSession(null);
    setUser(null);
    router.push('/login');
  }, [router]);

  const resetPasswordForEmail = useCallback(async (email: string) => {
    if (!isSupabaseConfigured()) {
      return { success: false, error: 'Supabase is not configured.' };
    }
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      return { success: false, error: 'Please enter a valid email address.' };
    }

    const supabase = createSupabaseClient();
    if (!supabase) return { success: false, error: 'Unable to initialize Supabase client.' };

    const response = await fetch('/api/auth/recovery', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      return { success: false, error: data.error || 'Unable to request password recovery.' };
    }

    return { success: true };
  }, []);

  const updatePassword = useCallback(async (password: string, currentPassword: string) => {
    if (!isSupabaseConfigured()) {
      return { success: false, error: 'Supabase is not configured.' };
    }
    if (!password || password.length < 8 || new TextEncoder().encode(password).length > 72) {
      return { success: false, error: 'Use at least 8 characters and at most 72 bytes.' };
    }

    const supabase = createSupabaseClient();
    if (!supabase) return { success: false, error: 'Unable to initialize Supabase client.' };

    if (!currentPassword) return { success: false, error: 'Enter your current password.' };
    const { error } = await supabase.auth.updateUser({ password, current_password: currentPassword });
    if (error) {
      return { success: false, error: error.message };
    }

    return { success: true };
  }, []);

  const updateProfile = useCallback(
    async (data: Partial<UserProfile>) => {
      if (!isSupabaseConfigured()) {
        return {
          success: false,
          error: 'Profile persistence is unavailable because Supabase is not configured.',
        };
      }
      const supabase = createSupabaseClient();
      if (!supabase) return { success: false, error: 'Unable to initialize the profile service.' };

      const metadata: Record<string, string> = {};
      if (typeof data.fullName === 'string') metadata.full_name = data.fullName.trim();
      if (typeof data.workspaceName === 'string') metadata.workspace_name = data.workspaceName.trim();
      if (typeof data.avatarUrl === 'string') metadata.avatar_url = data.avatarUrl.trim();

      if (Object.keys(metadata).length > 0) {
        const { error: metaError } = await supabase.auth.updateUser({ data: metadata });
        if (metaError) {
          return { success: false, error: metaError.message };
        }
      }

      if (user?.id) {
        try {
          await profileService.updateProfile(user.id, {
            full_name: data.fullName,
            avatar_url: data.avatarUrl,
            theme: (data.theme as 'light' | 'dark' | 'system') || undefined,
          });
        } catch (err) {
          console.warn('[AuthContext] Error syncing profile table:', err);
          return { success: false, error: 'Your name could not be saved. Please try again.' };
        }
      }

      const { data: refreshed } = await supabase.auth.getUser();
      if (refreshed?.user) {
        setUser(mapSupabaseUser(refreshed.user));
      }

      return { success: true };
    },
    [user?.id]
  );

  const refreshSession = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    const supabase = createSupabaseClient();
    if (!supabase) return;
    const { data, error } = await supabase.auth.refreshSession();
    if (!error && data?.session) {
      setSession(data.session);
      if (data.session.user) {
        setUser(mapSupabaseUser(data.session.user));
      }
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        isAuthenticated: !!user,
        isLoading,
        isConfigured: configured,
        login,
        signup,
        logout,
        resetPasswordForEmail,
        updatePassword,
        updateProfile,
        refreshSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
