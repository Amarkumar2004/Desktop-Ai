import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextRequest } from 'next/server';
import { createClient as createSupabaseJsClient } from '@supabase/supabase-js';
import { requiresMfa } from '@/lib/auth/assurance';
import type { Database } from '../types/database';
import { createClient as createServerClient, getSupabaseServerKey } from './server';
import { isSupabaseConfigured, getSupabaseUrl } from './client';
import {
  registerServerSupabaseContextGetter,
  type ResolvedSupabaseContext,
} from './requestContext';

const supabaseRequestStorage = new AsyncLocalStorage<ResolvedSupabaseContext | null>();

registerServerSupabaseContextGetter(() => supabaseRequestStorage.getStore() ?? null);

/**
 * Checks whether an incoming Authorization header carries a Supabase JWT rather than a raw desktop hex token.
 */
function extractBearerJwt(req: NextRequest): string | null {
  const auth = req.headers.get('authorization');
  if (!auth || !/^Bearer\s+/i.test(auth)) {
    return null;
  }
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  // JWTs have 3 dot-separated segments; desktop tokens are 64-char hex strings.
  if (token.split('.').length !== 3) {
    return null;
  }
  return token;
}

/**
 * Resolves an authenticated Supabase SSR client + userId from Next.js request cookies or a Bearer JWT.
 * Returns null cleanly outside Next.js request scope or when unauthenticated.
 */
type VerifiedRequestContext = ResolvedSupabaseContext & { mfaPending: boolean };

async function getMfaStatus(supabase: ResolvedSupabaseContext['supabase'], user: import('@supabase/supabase-js').User, jwt?: string) {
  try {
    return await requiresMfa(supabase.auth, user, jwt);
  } catch {
    return true;
  }
}

export async function resolveServerRequestSupabase(
  req?: NextRequest
): Promise<VerifiedRequestContext | null> {
  if (!isSupabaseConfigured()) {
    return null;
  }

  // 1. Optional Bearer JWT on API requests
  if (req) {
    const jwt = extractBearerJwt(req);
    if (jwt) {
      const url = getSupabaseUrl();
      const key = getSupabaseServerKey();
      if (url && key) {
        try {
          const tokenClient = createSupabaseJsClient<Database>(url, key, {
            global: {
              headers: { Authorization: `Bearer ${jwt}` },
            },
            auth: {
              persistSession: false,
              autoRefreshToken: false,
            },
          });
          const { data, error } = await tokenClient.auth.getUser(jwt);
          if (!error && data?.user?.id) {
            return { supabase: tokenClient, userId: data.user.id, mfaPending: await getMfaStatus(tokenClient, data.user, jwt) };
          }
        } catch {
          // Fall through to cookie-based SSR client
        }
      }
    }
  }

  // 2. Next.js SSR cookie client
  try {
    const ssrClient = await createServerClient();
    if (!ssrClient) return null;
    const { data, error } = await ssrClient.auth.getUser();
    if (error || !data?.user?.id) {
      return null;
    }
    return { supabase: ssrClient, userId: data.user.id, mfaPending: await getMfaStatus(ssrClient, data.user) };
  } catch {
    return null;
  }
}

/**
 * Runs an async API handler with the resolved Supabase client bound to AsyncLocalStorage
 * so downstream services (`taskService`, `agentRuntimeService`) automatically share the request's auth session.
 */
export async function withServerSupabaseContext<T>(
  context: ResolvedSupabaseContext | null,
  fn: () => Promise<T>
): Promise<T> {
  return supabaseRequestStorage.run(context, fn);
}

