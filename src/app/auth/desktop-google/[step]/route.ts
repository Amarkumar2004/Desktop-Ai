import { NextResponse, type NextRequest } from 'next/server';
import {
  decodeDesktopGoogleCookie, desktopGoogleBrowserCookie, desktopGoogleCallbackPath,
  desktopGoogleHeaders, desktopGoogleOrigin, googleFlowId, openDesktopGoogle, returnDesktopGoogle,
} from '@/lib/auth/desktopGoogle';

function message(success: boolean) {
  const title = success ? 'Return to SUSI AI' : 'Google sign-in could not continue';
  const body = success
    ? 'Return to the SUSI AI window to finish signing in.'
    : 'Start again from the SUSI AI window.';
  return new NextResponse('<!doctype html><html lang="en"><meta charset="utf-8"><title>' +
    title + '</title><main><h1>' + title + '</h1><p>' + body + '</p></main></html>', {
    status: success ? 200 : 400,
    headers: {
      ...desktopGoogleHeaders,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    },
  });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ step: string }> }) {
  if (!desktopGoogleOrigin(request)) return message(false);
  const { step } = await params;

  if (step === 'start') {
    const id = request.nextUrl.searchParams.get('flow');
    if (!googleFlowId(id)) return message(false);
    const flow = openDesktopGoogle(id);
    if (!flow) return message(false);
    const response = NextResponse.redirect(flow.authorizeUrl, { headers: desktopGoogleHeaders });
    response.cookies.set(desktopGoogleBrowserCookie, id + '.' + flow.browserKey, {
      path: desktopGoogleCallbackPath, sameSite: 'lax', httpOnly: true, maxAge: flow.maxAge,
    });
    return response;
  }
  if (step !== 'callback') return message(false);

  const flow = decodeDesktopGoogleCookie(request.cookies.get(desktopGoogleBrowserCookie)?.value);
  if (!flow) return message(false);
  const code = request.nextUrl.searchParams.get('code');
  const validCode = !request.nextUrl.searchParams.has('error') && code && code.length <= 2048 ? code : null;
  const accepted = returnDesktopGoogle(flow.id, flow.browserKey, validCode);
  const response = message(accepted && !!validCode);
  if (accepted) response.cookies.set(desktopGoogleBrowserCookie, '', { path: desktopGoogleCallbackPath, maxAge: 0, httpOnly: true });
  return response;
}
