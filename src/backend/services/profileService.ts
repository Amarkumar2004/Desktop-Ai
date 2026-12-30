import type { Profile } from '../types/database';
import { createClient, isSupabaseConfigured } from '@/backend/supabase/client';
import { getActiveServerSupabaseContext } from '@/backend/supabase/requestContext';

function getSupabaseClient() {
  return getActiveServerSupabaseContext()?.supabase ?? createClient();
}

const DEFAULT_PROFILE: Profile = {
  id: 'local-user',
  email: 'commander@susi-ai.local',
  full_name: 'SUSI Commander',
  avatar_url: null,
  phone_number: null,
  role: 'owner',
  theme: 'dark',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

/**
 * Retrieves a user profile by ID from Supabase.
 * Null when the account has none, so that nobody is called by the name of the default profile.
 */
export async function getProfileById(userId: string): Promise<Profile | null> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle();

      if (error) {
        console.error('[profileService] Error fetching profile:', error.message);
        throw new Error(`Failed to load profile: ${error.message} (${error.code})`);
      }

      return data;
    }
  }

  return { ...DEFAULT_PROFILE, id: userId };
}

/**
 * Retrieves the currently authenticated user's profile.
 */
export async function getCurrentProfile(): Promise<Profile | null> {
  if (!isSupabaseConfigured()) {
    return DEFAULT_PROFILE;
  }

  const supabase = getSupabaseClient();
  if (!supabase) return null;

  try {
    const { data: { user }, error: authErr } = await supabase.auth.getUser();
    if (authErr || !user) return null;
    return await getProfileById(user.id);
  } catch {
    return null;
  }
}

/**
 * Updates an existing user profile in Supabase.
 */
export async function updateProfile(
  userId: string,
  updates: Partial<Profile>
): Promise<Profile> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data, error } = await supabase
        .from('profiles')
        .update(updates)
        .eq('id', userId)
        .select()
        .single();

      if (error) {
        console.error('[profileService] Error updating profile:', error.message);
        throw new Error(`Failed to update profile: ${error.message} (${error.code})`);
      }

      return data;
    }
  }

  return { ...DEFAULT_PROFILE, ...updates, id: userId, updated_at: new Date().toISOString() };
}

/**
 * Upserts a profile record in Supabase.
 */
export async function upsertProfile(
  profile: Partial<Profile> & { id: string }
): Promise<Profile> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data, error } = await supabase
        .from('profiles')
        .upsert(profile)
        .select()
        .single();

      if (error) {
        console.error('[profileService] Error upserting profile:', error.message);
        throw new Error(`Failed to save profile: ${error.message} (${error.code})`);
      }

      return data;
    }
  }

  return { ...DEFAULT_PROFILE, ...profile, updated_at: new Date().toISOString() };
}
