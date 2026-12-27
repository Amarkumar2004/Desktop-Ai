import type { NextRequest } from 'next/server';
import { getSupabaseUrl } from '@/backend/supabase/client';
import { createServerClient } from '@/backend/supabase/server';
import { validateDesktopAuth, DESKTOP_AUTH_HEADER } from '@/lib/security/desktopAuth';
import {
  beginDesktopGoogle, cancelDesktopGoogle, desktopGoogleHeaders, desktopGoogleOrigin,
  desktopGoogleCallbackPath, googleFlowId, newGoogleFlowId, pollDesktopGoogle,
} from '@/lib/auth/desktopGoogle';

function json(body: object, status = 200) {
  return Response.json(body, { status, headers: desktopGoogleHeaders });
}

export async function POST(request: NextRequest) {
  const origin = desktopGoogleOrigin(request);
  if (!origin || request.headers.get('origin') !== origin || request.headers.get('sec-fetch-site') === 'cross-site') {
    return json({ error: 'Invalid desktop origin.' }, 403);
  }
  const desktop = validateDesktopAuth(request);
  if (!request.headers.has(DESKTOP_AUTH_HEADER) || !desktop.authorized || !desktop.sessionId) {
    return json({ error: 'Open SUSI AI to sign in.' }, 401);
  }

  const data = await request.json().catch(() => null);
  if (!data || typeof data !== 'object') return json({ error: 'Invalid sign-in request.' }, 400);
  if (data.action === 'begin') {
    const supabase = await createServerClient();
    const url = getSupabaseUrl();
    if (!supabase || !url) return json({ error: 'Google sign-in is unavailable.' }, 503);
    const id = newGoogleFlowId();
    const callback = new URL(desktopGoogleCallbackPath, origin);
    const result = await supabase.auth.signInWithOAuth({
      provider: 'google', options: { redirectTo: callback.href },
    });
    if (result.error || !result.data.url) return json({ error: 'Could not start Google sign-in.' }, 502);

    const authorize = new URL(result.data.url);
    if (authorize.origin !== new URL(url).origin || authorize.protocol !== 'https:' ||
        authorize.pathname !== '/auth/v1/authorize' || authorize.searchParams.get('provider') !== 'google' ||
        authorize.searchParams.get('code_challenge_method') !== 's256' ||
        authorize.searchParams.get('redirect_to') !== callback.href) {
      return json({ error: 'Google returned an invalid authorization request.' }, 502);
    }
    if (!beginDesktopGoogle(id, desktop.sessionId, authorize.href)) {
      return json({ error: 'Try again after an earlier sign-in expires.' }, 429);
    }
    return json({ id });
  }

  if (!googleFlowId(data.id)) return json({ error: 'Invalid Google sign-in attempt.' }, 400);
  if (data.action === 'cancel') {
    cancelDesktopGoogle(data.id, desktop.sessionId);
    return json({ status: 'cancelled' });
  }
  if (data.action !== 'finish') return json({ error: 'Invalid sign-in request.' }, 400);

  const attempt = pollDesktopGoogle(data.id, desktop.sessionId);
  if (attempt.type === 'pending') return json({ status: 'pending' });
  if (attempt.type === 'expired') return json({ error: 'This Google sign-in attempt has ended. Start a new sign-in in SUSI AI.' }, 410);
  if (!attempt.code) return json({ error: 'Google sign-in was cancelled or unsuccessful.' }, 400);

  const supabase = await createServerClient();
  const result = await supabase?.auth.exchangeCodeForSession(attempt.code);
  if (!result?.data.session || result.error) {
    return json({ error: 'Google sign-in could not be verified. Try again.' }, 401);
  }
  return json({ status: 'signed-in' });
}
