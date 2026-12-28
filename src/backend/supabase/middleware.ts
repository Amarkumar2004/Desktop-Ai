import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import type { User } from '@supabase/supabase-js';
import { requiresMfa } from '@/lib/auth/assurance';
import { withSignInLength } from '@/lib/auth/rememberMe';
import type { Database } from '../types/database';

export interface UpdateSessionResult {
  response: NextResponse;
  user: User | null;
  mfaPending: boolean;
}

export async function updateSession(request: NextRequest): Promise<UpdateSessionResult> {
  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return {
      response: supabaseResponse,
      user: null,
      mfaPending: false,
    };
  }

  const supabase = createServerClient<Database>(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        supabaseResponse = NextResponse.next({
          request,
        });
        withSignInLength(cookiesToSet, request.cookies.getAll()).forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
      },
    },
  });

  let user: User | null = null;
  let mfaPending = false;
  try {
    const { data, error } = await supabase.auth.getUser();
    if (!error && data?.user) {
      mfaPending = data.user.factors?.some((factor) => factor.status === 'verified') ?? false;
      user = data.user;
      if (mfaPending && !request.nextUrl.pathname.startsWith('/api/')) {
        mfaPending = await requiresMfa(supabase.auth, user);
      }
    }
  } catch (err) {
    // Non-blocking session refresh failure
    console.warn('[middleware] Supabase getUser non-blocking check encountered error:', err);
  }

  return {
    response: supabaseResponse,
    user,
    mfaPending,
  };
}
