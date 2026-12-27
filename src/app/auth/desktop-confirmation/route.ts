import type { NextRequest } from 'next/server';
import { desktopGoogleHeaders, desktopGoogleOrigin, googleFlowId } from '@/lib/auth/desktopGoogle';
import { deliverDesktopConfirmation } from '@/lib/auth/desktopConfirmation';

export function GET(request: NextRequest) {
  const state = request.nextUrl.searchParams.get('flow');
  const code = request.nextUrl.searchParams.get('code');
  const accepted = Boolean(desktopGoogleOrigin(request) && googleFlowId(state) && code &&
    code.length <= 2048 && !request.nextUrl.searchParams.has('error') && deliverDesktopConfirmation(state, code));
  const heading = accepted ? 'Return to SUSI AI' : 'Open SUSI AI to sign in';
  const body = accepted
    ? 'Your browser returned the email confirmation to the app. SUSI AI will finish signing you in.'
    : 'If you already confirmed your email, open the installed SUSI AI app and sign in with your password. If your link expired, request a new confirmation.';
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>' +
    heading + '</title><main><h1>' + heading + '</h1><p>' + body + '</p></main></html>', {
    status: accepted ? 200 : 400,
    headers: { ...desktopGoogleHeaders, 'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" },
  });
}
