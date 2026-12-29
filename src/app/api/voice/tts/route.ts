import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { speakWith } from '@/backend/services/elevenLabs';
import { makeSpeech } from '@/backend/services/speech';
import { authorizeVoiceRequest } from '@/lib/security/voiceApiAuth';
import { DEFAULT_LIVE_VOICE, isLiveVoice } from '@/lib/voice/live/shared';
import { OWN_VOICE_HEADER, OWN_VOICE_PROBLEMS, type OwnVoiceProblem } from '@/lib/voice/ownVoice';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Every account may use this ElevenLabs voice, also on the free plan. */
const FREE_VOICE = 'EXAVITQu4vr4xnSDxMaL';
const PLACEHOLDER = /your_|xxx/i;

/** The user's own voice at ElevenLabs. It speaks before all others. */
const own = z.object({
  key: z.string().trim().regex(/^[\w-]{20,200}$/),
  voiceId: z.string().regex(/^\w{6,64}$/),
  model: z.string().regex(/^eleven_\w{1,60}$/),
  settings: z.object({ stability: z.number().min(0).max(1), similarity_boost: z.number().min(0).max(1), speed: z.number().min(0.7).max(1.2) }).partial().optional(),
});

const wish = z.object({
  text: z.string().trim().min(1).max(5_000),
  own: own.optional(),
  /** For the live talk: bare samples of the own voice while they are made, and no other voice in its place. */
  live: z.boolean().optional(),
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

/** After this another voice still has the time to speak. */
const SOUND_WITHIN_MS = 5_000;

/** The whole sound of a sentence, or nothing when it breaks off or does not come to its end. */
async function allOf(sound: Response): Promise<ArrayBuffer | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), SOUND_WITHIN_MS); });
  const bytes = await Promise.race([sound.arrayBuffer().catch(() => undefined), tooLate]);
  clearTimeout(timer);
  return bytes?.byteLength ? bytes : undefined;
}

/** POST /api/voice/tts: speaks a text. Without a speech service it says so, and the browser reads the text. */
export async function POST(req: NextRequest) {
  const denied = await authorizeVoiceRequest(req);
  if (denied) return denied;
  const body: unknown = await req.json().catch(() => undefined);
  if (body === undefined) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  const parsed = wish.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'A text with at most 5,000 characters is required' }, { status: 400 });

  const { text, voice, voiceId, apiKey, freellmapi, freellmapiAddress, live } = parsed.data;
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
  let problem: OwnVoiceProblem | undefined;
  if (parsed.data.own) {
    const spoken = await speakWith(parsed.data.own, text, live ? 'pcm_24000' : 'mp3_44100_128', req.signal);
    if ('sound' in spoken) {
      // A live talk plays the sound while it arrives. Elsewhere a sentence is played as a whole, so another voice can still speak it.
      const sound = live ? spoken.sound.body : await allOf(spoken.sound);
      if (sound) return new Response(sound, { headers: { ...headers, 'Content-Type': live ? 'audio/pcm;rate=24000' : 'audio/mpeg', 'X-Speech-Maker': `ElevenLabs ${spoken.model}` } });
    }
    problem = 'problem' in spoken ? spoken.problem : 'busy';
    headers[OWN_VOICE_HEADER] = problem;
  }
  if (live) return NextResponse.json({ fallback: true, message: OWN_VOICE_PROBLEMS[problem ?? 'voice'] }, { headers });

  const speech = await makeSpeech({
    text,
    voice: isLiveVoice(voice) ? voice : DEFAULT_LIVE_VOICE,
    geminiKey: apiKey || keyFrom('GEMINI_API_KEY', 'GOOGLE_API_KEY'),
    freeLlm: freellmapi ? { key: freellmapi, address: freellmapiAddress } : undefined,
    elevenLabsKey: keyFrom('ELEVENLABS_API_KEY'),
    elevenLabsVoices: [...new Set([voiceId ?? process.env.ELEVENLABS_VOICE_ID?.trim(), FREE_VOICE].filter((id): id is string => !!id))],
  }, req.signal);
  if ('reason' in speech) return NextResponse.json({ fallback: true, message: `${speech.reason} The browser reads the text.` }, { headers });
  return new Response(speech.audio, { headers: { ...headers, 'Content-Type': speech.type, 'X-Speech-Maker': speech.maker } });
}
