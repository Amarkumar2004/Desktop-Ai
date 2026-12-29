import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { findVoice } from '@/backend/services/elevenLabs';
import { authorizeVoiceRequest } from '@/lib/security/voiceApiAuth';
import type { FoundVoice } from '@/lib/voice/ownVoice';
import { VOICE_LANGUAGES, type VoiceLang } from '@/types/realtimeVoice';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const wish = z.object({
  key: z.string().trim().regex(/^[\w-]{20,200}$/),
  /** Of a voice or of an agent. */
  id: z.string().trim().regex(/^\w{10,80}$/),
  language: z.enum(Object.keys(VOICE_LANGUAGES) as [VoiceLang, ...VoiceLang[]]).default('hi-IN'),
});

const answer = (body: FoundVoice | { error: string }, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store, max-age=0' } });

/** POST /api/voice/elevenlabs: finds the voice of a key and an ID and has it say one sentence. */
export async function POST(req: NextRequest) {
  const denied = await authorizeVoiceRequest(req);
  if (denied) return denied;
  const parsed = wish.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return answer({ error: 'A key and an ID of ElevenLabs are needed.' }, 400);
  const { key, id, language } = parsed.data;
  return answer(await findVoice(key, id, language, req.signal));
}
