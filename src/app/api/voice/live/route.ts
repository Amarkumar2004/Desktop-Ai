import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { liveProblem, openLiveTalk } from '@/backend/services/liveVoice';
import { authorizeVoiceRequest } from '@/lib/security/voiceApiAuth';
import { DEFAULT_LIVE_VOICE, isLiveVoice, type LiveAnswer } from '@/lib/voice/live/shared';
import { VOICE_LANGUAGES, type VoiceLang } from '@/types/realtimeVoice';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const wish = z.object({
  /** The user's own Gemini key. Without it the key of this installation is used, if there is one. */
  apiKey: z.string().trim().max(400).optional(),
  language: z.enum(Object.keys(VOICE_LANGUAGES) as [VoiceLang, ...VoiceLang[]]).default('hi-IN'),
  voice: z.string().refine(isLiveVoice).default(DEFAULT_LIVE_VOICE),
  handle: z.string().min(1).max(2_000).optional(),
  now: z.string().max(120).regex(/^[^\r\n]*$/).optional(),
  /** What the user asked SUSI to remember. */
  notes: z.array(z.string().max(300)).max(40).optional(),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(8_000) })).max(24).optional(),
});

const answer = (body: LiveAnswer | { error: string }, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store, max-age=0' } });

/** POST /api/voice/live: a ticket for one live talk, or the reason why there is none. */
export async function POST(req: NextRequest) {
  const denied = await authorizeVoiceRequest(req);
  if (denied) return denied;
  const parsed = wish.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return answer({ error: 'This request is not complete.' }, 400);

  const { apiKey, voice, now, ...rest } = parsed.data;
  const key = apiKey || process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
  if (!key) return answer(liveProblem('no_key'));
  return answer(await openLiveTalk(key, {
    ...rest,
    voice: isLiveVoice(voice) ? voice : DEFAULT_LIVE_VOICE,
    now: now || new Date().toLocaleString('en-IN', { dateStyle: 'full', timeStyle: 'short' }),
  }, req.signal));
}
