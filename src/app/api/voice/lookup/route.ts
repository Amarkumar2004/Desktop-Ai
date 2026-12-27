import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { findFact } from '@/backend/services/quickFacts';
import { authorizeVoiceRequest } from '@/lib/security/voiceApiAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const question = z.object({ kind: z.enum(['weather', 'news', 'knowledge']), query: z.string().max(200) });

/** POST /api/voice/lookup: a fact that the live voice looks up while it talks with the user. */
export async function POST(req: NextRequest) {
  const denied = await authorizeVoiceRequest(req);
  if (denied) return denied;
  const parsed = question.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'This request is not complete.' }, { status: 400 });
  return NextResponse.json(await findFact(parsed.data.kind, parsed.data.query, req.signal), { headers: { 'Cache-Control': 'no-store, max-age=0' } });
}
