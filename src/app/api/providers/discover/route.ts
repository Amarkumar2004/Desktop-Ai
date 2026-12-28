import { NextResponse, type NextRequest } from 'next/server';
import { discoverAvailableProviders } from '@/backend/services/aiProviderService';
import { resolveApiCaller } from '@/lib/security/agentApiAuth';

/**
 * Returns live provider availability and model IDs only.
 * API credentials are never included in the response.
 */
export async function GET(req: NextRequest) {
  if (!await resolveApiCaller(req)) {
    return NextResponse.json({ success: false, error: 'Sign in to see the available AI services.' }, { status: 401 });
  }
  try {
    const providers = await discoverAvailableProviders();
    return NextResponse.json({
      success: true,
      checkedAt: new Date().toISOString(),
      providers: providers.map((provider) => ({
        id: provider.id,
        name: provider.name,
        available: provider.available,
        models: provider.models,
        diagnostic: provider.diagnostic,
        defaultModel: provider.defaultModel || null,
      })),
    }, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Provider discovery failed.';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
