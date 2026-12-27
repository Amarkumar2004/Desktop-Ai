import type { SupabaseClient, User } from '@supabase/supabase-js';

export async function requiresMfa(auth: SupabaseClient['auth'], user: User, jwt?: string): Promise<boolean> {
  if (!user.factors?.some((factor) => factor.status === 'verified')) return false;
  const { data, error } = await auth.getClaims(jwt);
  return Boolean(error || data?.claims.sub !== user.id || data?.claims.aal !== 'aal2');
}
