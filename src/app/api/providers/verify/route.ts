import type { NextRequest } from 'next/server';
import { providerVerificationInput, verifyProvider } from '@/backend/services/providerVerification';
import { resolveApiCaller } from '@/lib/security/agentApiAuth';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return Response.json({ error: 'Cross-site request rejected.' }, { status: 403 });
  }
  if (!await resolveApiCaller(request)) {
    return Response.json({ error: 'Sign in to verify a provider.' }, { status: 401 });
  }
  const input = providerVerificationInput.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return Response.json({ error: 'Enter a valid API key and model.' }, { status: 400 });
  }
  const result = await verifyProvider(input.data, AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]));
  if (!result.ok) {
    return Response.json({ error: result.error, reason: result.reason, needsAttention: result.needsAttention }, { status: result.status });
  }
  return Response.json({ verified: true }, { headers: { 'Cache-Control': 'no-store' } });
}
