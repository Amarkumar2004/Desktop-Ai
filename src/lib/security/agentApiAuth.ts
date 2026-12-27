import type { NextRequest } from 'next/server';
import { validateDesktopAuth, isDesktopSessionOrphaned } from './desktopAuth';
import {
  resolveServerRequestSupabase,
  withServerSupabaseContext,
} from '@/backend/supabase/serverAuth';
import type { ResolvedSupabaseContext } from '@/backend/supabase/requestContext';
import { getVerifiedInstallationId } from '@/backend/services/agentRuntimeService';

export interface ApiCallerIdentity {
  type: 'supabase_user' | 'desktop_session';
  id: string;
  supabaseCtx: ResolvedSupabaseContext | null;
}

/**
 * Resolves the verified caller identity using either an authenticated Supabase SSR/JWT session
 * or an active replay-protected desktop session. Returns null if unauthenticated.
 */
export async function resolveApiCaller(req: NextRequest): Promise<ApiCallerIdentity | null> {
  const supabaseCtx = await resolveServerRequestSupabase(req);
  if (supabaseCtx?.mfaPending) return null;
  if (supabaseCtx) {
    return {
      type: 'supabase_user',
      id: supabaseCtx.userId,
      supabaseCtx,
    };
  }

  const desktopAuth = validateDesktopAuth(req);
  if (desktopAuth.authorized && desktopAuth.sessionId) {
    return {
      type: 'desktop_session',
      id: `desktop:${desktopAuth.sessionId}`,
      supabaseCtx: null,
    };
  }

  return null;
}

/**
 * Runs a route handler inside the resolved Supabase SSR/JWT AsyncLocalStorage scope.
 */
export async function withCallerContext<T>(
  caller: ApiCallerIdentity,
  fn: () => Promise<T>
): Promise<T> {
  return withServerSupabaseContext(caller.supabaseCtx, fn);
}

/**
 * Enforces strict ownership while permitting post-restart recovery on the same verified desktop
 * installation when the prior desktop session is orphaned from an earlier process lifecycle.
 */
export function isCallerAuthorizedForRecord(
  recordOwnerId: string | null | undefined,
  caller: Pick<ApiCallerIdentity, 'type' | 'id'>,
  recordInstallationId?: string | null
): boolean {
  if (!recordOwnerId) {
    return false;
  }
  if (recordOwnerId === caller.id) {
    return true;
  }

  if (caller.type === 'desktop_session' && isDesktopSessionOrphaned(recordOwnerId)) {
    if (!recordInstallationId) {
      return true;
    }
    return recordInstallationId === getVerifiedInstallationId();
  }

  return false;
}

