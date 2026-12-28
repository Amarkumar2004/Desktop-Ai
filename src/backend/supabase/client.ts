import { createBrowserClient, parseCookieHeader, serializeCookieHeader, type CookieMethodsBrowser } from '@supabase/ssr';
import { withSignInLength } from '@/lib/auth/rememberMe';
import type { Database } from '../types/database';

export function getSupabaseAnonKey(): string | undefined {
  return (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  );
}

export function getSupabaseUrl(): string | undefined {
  return process.env.NEXT_PUBLIC_SUPABASE_URL;
}

export function isSupabaseConfigured(): boolean {
  const url = getSupabaseUrl();
  const key = getSupabaseAnonKey();
  return Boolean(url && key && url.trim().length > 0 && key.trim().length > 0);
}

export function getSupabaseConfigStatus(): {
  configured: boolean;
  hasUrl: boolean;
  hasKey: boolean;
  keyType?: 'anon' | 'publishable';
} {
  const url = getSupabaseUrl();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const pubKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const hasKey = Boolean((anonKey && anonKey.trim()) || (pubKey && pubKey.trim()));

  return {
    configured: Boolean(url && hasKey),
    hasUrl: Boolean(url && url.trim().length > 0),
    hasKey,
    keyType: anonKey ? 'anon' : pubKey ? 'publishable' : undefined,
  };
}

const browserCookies: CookieMethodsBrowser = {
  getAll: () => parseCookieHeader(document.cookie).map(({ name, value }) => ({ name, value: value ?? '' })),
  setAll: (cookiesToSet) => {
    const present = parseCookieHeader(document.cookie).map(({ name, value }) => ({ name, value: value ?? '' }));
    for (const { name, value, options } of withSignInLength(cookiesToSet, present)) {
      document.cookie = serializeCookieHeader(name, value, options);
    }
  },
};

let browserClient: ReturnType<typeof createBrowserClient<Database>> | null = null;

export function resetBrowserClientForTesting(): void {
  browserClient = null;
}

export function createClient() {
  const supabaseUrl = getSupabaseUrl();
  const supabaseKey = getSupabaseAnonKey();

  if (!supabaseUrl || !supabaseKey) {
    return null;
  }

  if (typeof window !== 'undefined') {
    if (!browserClient) {
      browserClient = createBrowserClient<Database>(supabaseUrl, supabaseKey, { cookies: browserCookies });
    }
    return browserClient;
  }

  return createBrowserClient<Database>(supabaseUrl, supabaseKey);
}
