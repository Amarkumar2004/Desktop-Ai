import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { createServerClient } from '@/backend/supabase/server';
import { validateDesktopAuth, DESKTOP_AUTH_HEADER } from '@/lib/security/desktopAuth';
import { desktopGoogleOrigin, desktopGoogleHeaders, googleFlowId } from '@/lib/auth/desktopGoogle';
import { cancelDesktopConfirmation, createDesktopConfirmation, readDesktopConfirmation } from '@/lib/auth/desktopConfirmation';
import { signupErrorMessage } from '@/lib/auth/emailErrors';

const signup = z.object({
  email: z.email().max(254),
  fullName: z.string().trim().min(1).max(120),
  workspaceName: z.string().trim().min(1).max(120),
  password: z.string().min(8).refine((value) => Buffer.byteLength(value, 'utf8') <= 72 && /[A-Z]/.test(value) && /[0-9]/.test(value)),
});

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
    return json({ error: 'Open SUSI AI to create or verify your account.' }, 401);
  }

  const body = await request.json().catch(() => null);
  if (body?.action === 'begin') {
    const input = signup.safeParse(body);
    if (!input.success) return json({ error: 'Check the signup details and try again.' }, 400);
    const supabase = await createServerClient();
    if (!supabase) return json({ error: 'Account service unavailable.' }, 503);
    const { email, fullName, workspaceName, password } = input.data;
    const id = createDesktopConfirmation(desktop.sessionId, email.toLowerCase());
    if (!id) return json({ error: 'Too many pending attempts. Try again shortly.' }, 429);
    const callback = new URL('/auth/desktop-confirmation', origin);
    callback.searchParams.set('flow', id);
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: callback.href, data: { full_name: fullName, workspace_name: workspaceName } },
      });
      if (error || data.session) {
        cancelDesktopConfirmation(id, desktop.sessionId);
        if (error) return json({ error: signupErrorMessage(error) }, error.status === 429 ? 429 : 400);
        return json({ status: 'signed-in' });
      }
      return json({ status: 'pending', id });
    } catch {
      cancelDesktopConfirmation(id, desktop.sessionId);
      return json({ error: 'Signup is temporarily unavailable.' }, 503);
    }
  }

  if (!googleFlowId(body?.id)) return json({ error: 'Invalid confirmation request.' }, 400);
  if (body.action === 'cancel') {
    cancelDesktopConfirmation(body.id, desktop.sessionId);
    return json({ status: 'cancelled' });
  }
  if (body.action !== 'finish') return json({ error: 'Invalid confirmation request.' }, 400);

  const attempt = readDesktopConfirmation(body.id, desktop.sessionId);
  if (attempt.status === 'pending') return json({ status: 'pending' });
  if (attempt.status === 'expired') return json({ error: 'This app session expired. After confirming the email, sign in with your password.' }, 410);
  const supabase = await createServerClient();
  if (!supabase) return json({ error: 'Account service unavailable.' }, 503);
  const result = await supabase.auth.exchangeCodeForSession(attempt.code);
  if (result.error || !result.data.session) {
    return json({ error: 'Automatic sign-in could not finish. After confirming your email, sign in with your password.' }, 401);
  }
  if (result.data.session.user.email?.toLowerCase() !== attempt.email) {
    await supabase.auth.signOut({ scope: 'local' });
    return json({ error: 'Confirmation belongs to a different email address.' }, 401);
  }
  return json({ status: 'signed-in' });
}
