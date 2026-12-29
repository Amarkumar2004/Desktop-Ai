import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { makeSpeech } from '@/backend/services/speech';
import { authorizeVoiceRequest } from '@/lib/security/voiceApiAuth';
import { DEFAULT_LIVE_VOICE, isLiveVoice } from '@/lib/voice/live/shared';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Every account may use this ElevenLabs voice, also on the free plan. */
const FREE_VOICE = 'EXAVITQu4vr4xnSDxMaL';
const PLACEHOLDER = /your_|xxx/i;

const wish = z.object({
  text: z.string().trim().min(1).max(5_000),
  /** One of Google's voices. */
  voice: z.string().max(100).optional(),
  /** An ElevenLabs voice, in place of the configured one. */
  voiceId: z.string().trim().regex(/^\w{6,64}$/).optional(),
  /** The user's own Gemini key. Without it the key of this installation is used, if there is one. */
  apiKey: z.string().trim().max(400).optional(),
  freellmapi: z.string().trim().max(400).optional(),
  freellmapiAddress: z.string().trim().max(500).optional(),
});

const keyFrom = (...names: string[]) => names.map((name) => process.env[name]?.trim() ?? '').find((key) => key.length > 5 && !PLACEHOLDER.test(key));

/** POST /api/voice/tts: speaks a text. Without a speech service it says so, and the browser reads the text. */
export async function POST(req: NextRequest) {
  const denied = await authorizeVoiceRequest(req);
  if (denied) return denied;
  const body: unknown = await req.json().catch(() => undefined);
  if (body === undefined) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  const parsed = wish.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'A text with at most 5,000 characters is required' }, { status: 400 });

  const { text, voice, voiceId, apiKey, freellmapi, freellmapiAddress } = parsed.data;
  const speech = await makeSpeech({
    text,
    voice: isLiveVoice(voice) ? voice : DEFAULT_LIVE_VOICE,
    geminiKey: apiKey || keyFrom('GEMINI_API_KEY', 'GOOGLE_API_KEY'),
    freeLlm: freellmapi ? { key: freellmapi, address: freellmapiAddress } : undefined,
    elevenLabsKey: keyFrom('ELEVENLABS_API_KEY'),
    elevenLabsVoices: [...new Set([voiceId ?? process.env.ELEVENLABS_VOICE_ID?.trim(), FREE_VOICE].filter((id): id is string => !!id))],
  }, req.signal);
  if ('reason' in speech) return NextResponse.json({ fallback: true, message: `${speech.reason} The browser reads the text.` });
  return new Response(speech.audio, { headers: { 'Content-Type': speech.type, 'Cache-Control': 'no-store', 'X-Speech-Maker': speech.maker } });
}
