import { createClient } from './client';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../types/database';

export interface ResolvedSupabaseContext {
  supabase: SupabaseClient<Database>;
  userId: string;
}

type ContextGetter = () => ResolvedSupabaseContext | null;

let serverContextGetter: ContextGetter | null = null;

/**
 * Registers the server-side AsyncLocalStorage getter without importing Node or Next server modules
 * into shared/isomorphic service files.
 */
export function registerServerSupabaseContextGetter(getter: ContextGetter): void {
  serverContextGetter = getter;
}

/**
 * Returns the active per-request authenticated Supabase client & user ID when executing
 * inside a Next.js server route wrapped with `withServerSupabaseContext`, or null otherwise.
 */
export function getActiveServerSupabaseContext(): ResolvedSupabaseContext | null {
  if (typeof window !== 'undefined' || !serverContextGetter) {
    return null;
  }
  try {
    return serverContextGetter();
  } catch {
    return null;
  }
}



/** Guests stay local. Browser requests use their session and Supabase enforces RLS. */
export async function getSignedInSupabaseContext(): Promise<ResolvedSupabaseContext | null> {
  const serverContext = getActiveServerSupabaseContext();
  if (serverContext || typeof window === 'undefined') return serverContext;
  const supabase = createClient();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session ? { supabase, userId: data.session.user.id } : null;
}
