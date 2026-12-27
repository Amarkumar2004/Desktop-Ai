import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { checkKeyAndModels, listProviderModels } from '@/backend/services/providerModels';
import { providerKeyInput } from '@/backend/services/providerVerification';
import { resolveApiCaller } from '@/lib/security/agentApiAuth';

export const runtime = 'nodejs';

const input = providerKeyInput.extend({
  /** False when only the list is wanted, for a key that is already saved. */
  test: z.boolean().default(true),
});

/** Which models can this key use? The key goes only to the service it belongs to and is not stored here. */
export async function POST(request: NextRequest) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return Response.json({ error: 'Cross-site request rejected.' }, { status: 403 });
  }
  if (!await resolveApiCaller(request)) {
    return Response.json({ error: 'Sign in to add an API key.' }, { status: 401 });
  }
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Enter a valid API key.' }, { status: 400 });

  const within = (ms: number) => AbortSignal.any([request.signal, AbortSignal.timeout(ms)]);
  const result = parsed.data.test
    ? await checkKeyAndModels(parsed.data, { list: within(15_000), test: () => within(20_000) })
    : await listProviderModels(parsed.data, within(15_000));
  if (!result.ok) return Response.json({ error: result.error, reason: result.reason }, { status: result.status });
  return Response.json({ ...result, ok: undefined }, { headers: { 'Cache-Control': 'no-store' } });
}
