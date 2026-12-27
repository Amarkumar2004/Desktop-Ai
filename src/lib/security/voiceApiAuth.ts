import { authRequestOrigin } from '@/lib/auth/requestOrigin';
import type { NextRequest } from 'next/server';
import { resolveApiCaller } from './agentApiAuth';

export async function authorizeVoiceRequest(req: NextRequest): Promise<Response | null> {
  const origin = req.headers.get('origin');
  if (req.headers.get('sec-fetch-site') === 'cross-site' || (origin && origin !== authRequestOrigin(req))) {
    return Response.json({ error: 'Cross-origin request rejected' }, { status: 403 });
  }
  if (!await resolveApiCaller(req)) {
    return Response.json({ error: 'Sign in or open the SUSI desktop app to use voice services' }, { status: 401 });
  }
  return null;
}
