import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { hearSpeech, type HearingKeys } from '@/backend/services/hearing';
import { authorizeVoiceRequest } from '@/lib/security/voiceApiAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Far more than a spoken sentence needs. */
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

const key = z.string().trim().max(400).optional();
const ownKeys = z.object({ google_gemini: key, groq: key, openai: key, freellmapi: key, freellmapiAddress: z.string().trim().max(500).optional() });

const serverKey = (...names: string[]) => names.map((name) => process.env[name]?.trim() ?? '').find((value) => value.length > 5);

/** The user's own keys, or the ones of this installation. */
function hearingKeys(sent: FormDataEntryValue | null): HearingKeys {
  let own: HearingKeys = {};
  try {
    own = ownKeys.parse(JSON.parse(typeof sent === 'string' ? sent : '{}'));
  } catch {
    // Unreadable keys count as no keys.
  }
  return {
    ...own,
    google_gemini: own.google_gemini || serverKey('GEMINI_API_KEY', 'GOOGLE_API_KEY'),
    groq: own.groq || serverKey('GROQ_API_KEY'),
    openai: own.openai || serverKey('OPENAI_API_KEY'),
  };
}

/**
 * POST /api/voice/stt: writes down what was said in a recording. Online the user's own Gemini, Groq,
 * FreeLLMAPI or OpenAI key is used. Offline, or when none of them answers, a Whisper program on this computer.
 */
export async function POST(req: NextRequest) {
  const denied = await authorizeVoiceRequest(req);
  if (denied) return denied;

  try {
    const formData = await req.formData();
    const audioFile = formData.get('audio') as Blob | File | null;
    const language = (formData.get('language') as string) || 'hi';

    if (!audioFile || typeof audioFile === 'string' || audioFile.size === 0) {
      return NextResponse.json({ error: 'Audio file payload is required' }, { status: 400 });
    }
    if (audioFile.size > MAX_AUDIO_BYTES) {
      return NextResponse.json({ error: 'The recording is too long' }, { status: 413 });
    }

    const filename = audioFile.type === 'audio/wav' ? 'speech.wav' : 'speech.webm';
    const offline = formData.get('offline') === 'true';
    const whisperBaseUrl = process.env.WHISPER_BASE_URL;

    const keys = offline ? {} : hearingKeys(formData.get('keys'));
    const heard = offline ? null : await hearSpeech({ audio: audioFile, name: filename, language }, keys, req.signal);
    if (heard?.text) return NextResponse.json(heard);
    if (heard) return NextResponse.json({ fallback: true, text: '', message: 'No speech was transcribed.' });

    // Whisper on this computer (e.g. whisper.cpp on port 8080 or custom WHISPER_BASE_URL)
    const localWhisperCandidates = [...new Set([
      !offline || /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(whisperBaseUrl || '') ? whisperBaseUrl : undefined,
      'http://127.0.0.1:8080',
      'http://127.0.0.1:5000',
    ].filter((url): url is string => Boolean(url)))];
    const localTimeout = AbortSignal.any([req.signal, AbortSignal.timeout(offline ? 20_000 : 12_000)]);
    let localWhisperResponded = false;
    let unexpectedScript = false;

    const transcribeLocally = async (baseUrl: string, whisperLanguage: string) => {
      const whisperFormData = new FormData();
      whisperFormData.append('file', audioFile, filename);
      whisperFormData.append('language', whisperLanguage);
      // verbose_json also reports which language Whisper heard.
      whisperFormData.append('response_format', 'verbose_json');
      whisperFormData.append('no_language_probabilities', 'true');
      const res = await fetch(`${baseUrl}/inference`, {
        method: 'POST',
        body: whisperFormData,
        signal: localTimeout,
        redirect: offline ? 'error' : 'follow',
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (typeof data.text !== 'string') return null;
      const text: string = data.text.trim()
        .replace(/^(?:\s*\[(?:blank[ _]audio|silence|no[ _]speech|music)\]\s*)+$/i, '');
      const heard = typeof data.language === 'string' ? data.language.toLowerCase() : '';
      const otherScript = /[^\p{Script=Latin}\p{Script=Devanagari}\P{L}]/u.test(text);
      const otherLanguage = whisperLanguage === 'auto' && heard !== '' && !['hindi', 'english', 'hi', 'en'].includes(heard);
      return {
        text,
        unexpected: text !== '' && (language === 'hi-IN' || language.startsWith('en')) && (otherScript || otherLanguage),
      };
    };

    for (const baseUrl of localWhisperCandidates) {
      if (localTimeout.aborted) break;
      try {
        console.log(`[Whisper STT] Probing local offline Whisper daemon at ${baseUrl}`);
        let result = await transcribeLocally(baseUrl, language === 'hi-IN' ? 'auto' : language.slice(0, 2));
        if (!result) continue;
        localWhisperResponded = true;
        if (result.unexpected && language === 'hi-IN') {
          // Short Hindi phrases are often detected as Vietnamese, Tamil, Urdu or
          // Japanese. Always forcing Hindi would garble English, so only retry.
          console.log('[Whisper STT] Language was misdetected; retrying as Hindi.');
          result = await transcribeLocally(baseUrl, 'hi').catch(() => null) ?? result;
        }
        if (result.unexpected) {
          unexpectedScript = true;
          break;
        }
        if (result.text) {
          console.log(`[Whisper STT] Local offline Whisper transcription successful from ${baseUrl}`);
          return NextResponse.json({ text: result.text, source: 'local_offline_whisper' });
        }
        break;
      } catch {
        // Continue to next candidate without throwing
      }
    }

    // The desktop app has no speech recognition of its own, so it tells the user what is missing.
    return NextResponse.json({
      fallback: true,
      text: '',
      message: localWhisperResponded ? 'No speech was transcribed.' : 'Speech transcription is unavailable.',
      desktopGuidance: unexpectedScript
        ? 'Speech was not recognized as Hindi or English. Please repeat the command.'
        : offline && !localWhisperResponded
          ? 'In the mode Offline SUSI cannot understand speech. Write to her, or choose the mode Auto to talk.'
          : localWhisperResponded
            ? undefined
            : keys.google_gemini || keys.groq || keys.openai
              ? 'The speech service did not answer. Try again in a minute.'
              : keys.freellmapi
                ? 'FreeLLMAPI could not write down what you said. Open the app, and add a free Groq key in it if there is none.'
                : 'SUSI needs a key to understand speech. Add a FreeLLMAPI, Google Gemini or Groq key in AI Providers. All of them are free.',
    });
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : 'STT processing failed';
    console.error('[Whisper STT] Error processing request:', errorMsg);
    return NextResponse.json({ error: errorMsg, fallback: true, text: '' }, { status: 500 });
  }
}
