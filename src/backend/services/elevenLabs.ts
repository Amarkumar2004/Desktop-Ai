/**
 * The user's own voice at ElevenLabs. It is found by its ID, or by the ID of an agent that speaks
 * with it. SUSI takes only the voice: what is said and what is done stays her own.
 */
import {
  OWN_VOICE_PROBLEMS, type FoundVoice, type OwnVoice, type OwnVoiceProblem, type OwnVoiceSettings, type SpeakingVoice,
} from '@/lib/voice/ownVoice';
import { hasDevanagari } from '@/lib/voice/romanizeHindi';
import type { VoiceLang } from '@/types/realtimeVoice';
import { Refusals } from './refusals';

const API = 'https://api.elevenlabs.io/v1';
/** All of them speak Hindi. The first ones answer soonest, the last one is there for every account. */
const MODELS = ['eleven_v4_turbo', 'eleven_flash_v2_5', 'eleven_multilingual_v2'];
const ENGLISH_ONLY = /^eleven_(?:(?:flash|turbo)_v2|monolingual_v1)$/;
/** ElevenLabs refuses the name of a language together with this model. */
const FINDS_LANGUAGE_ITSELF = 'eleven_multilingual_v2';
/** In a talk another voice has to step in soon. */
const SPEAKS_WITHIN_MS = 4_000;
const ANSWERS_WITHIN_MS = 8_000;
/** A refusal that came this soon is worth another try. */
const QUICK_MS = 2_000;
const RETRY_AFTER_MS = 500;
const NAMELESS = 'Your ElevenLabs voice';

/** The sentence with which the user hears the voice for the first time. */
const SAMPLES: Record<VoiceLang, string> = {
  'hi-IN': 'नमस्ते! मैं सूसी हूँ। आज क्या करना है?',
  'en-IN': 'Hello! I am Susi. What shall we do today?',
  'en-US': 'Hello! I am Susi. What shall we do today?',
  'bn-IN': 'নমস্কার! আমি সুসি। আজ কী করতে হবে?',
  'ta-IN': 'வணக்கம்! நான் சூசி. இன்று என்ன செய்யலாம்?',
  'te-IN': 'నమస్తే! నేను సూసీ. ఈ రోజు ఏం చేద్దాం?',
  'es-ES': '¡Hola! Soy Susi. ¿Qué hacemos hoy?',
  'fr-FR': 'Bonjour ! Je suis Susi. Que faisons-nous aujourd’hui ?',
};

class Refused extends Error {
  constructor(readonly problem: OwnVoiceProblem) {
    super(problem);
  }
}

/** Words in the names that ElevenLabs gives to its errors. The first match counts. */
const REASONS: Array<[RegExp, OwnVoiceProblem]> = [
  [/unusual_activity/, 'blocked'],
  [/quota|credits/, 'credits'],
  [/permission|forbidden/, 'permission'],
  [/api_key|authori[sz]/, 'key'],
  [/model|voice_settings|language|too_long|character_limit/, 'model'],
  [/free_users|paid_plan|subscription|only_for|not_available|access_denied/, 'plan'],
  [/not_found|invalid_(?:voice|agent|uid)/, 'voice'],
  [/limit|busy|unavailable|maintenance|concurrent/, 'busy'],
];

/** The name is in `code`, and in older answers in `status`. Without a name only the HTTP status helps. */
function reasonOf(http: number, body: unknown): OwnVoiceProblem {
  const detail = (body as { detail?: { code?: unknown; status?: unknown } } | null)?.detail;
  const name = `${detail?.code ?? ''} ${detail?.status ?? ''}`;
  const named = REASONS.find(([words]) => words.test(name))?.[1];
  if (named) return named;
  if (http === 429 || http >= 500) return 'busy';
  return ({ 401: 'key', 402: 'plan', 403: 'permission', 404: 'voice' } as const)[http as 401] ?? 'model';
}

async function ask(path: string, key: string, withinMs: number, caller?: AbortSignal, body?: object): Promise<Response> {
  const late = new AbortController();
  // Only the wait for an answer is limited. The sound itself may take as long as it is.
  const timer = setTimeout(() => late.abort(), withinMs);
  let response: Response;
  try {
    response = await fetch(`${API}/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'xi-api-key': key, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.any([late.signal, ...(caller ? [caller] : [])]),
      redirect: 'error', cache: 'no-store',
    });
  } catch {
    throw new Refused(late.signal.aborted ? 'busy' : 'offline');
  } finally {
    clearTimeout(timer);
  }
  if (response.ok) return response;
  const reason = reasonOf(response.status, await response.json().catch(() => null));
  if (!caller?.aborted) console.warn(`[ElevenLabs] HTTP ${response.status} for ${path.split('/')[0]}: ${reason}.`);
  throw new Refused(reason);
}

/** Models and settings that this voice cannot use. Without this every sentence would first be refused again. */
const refusals = new Refusals();

export type SoundFormat = 'mp3_44100_128' | 'pcm_24000';
export type Spoken = { sound: Response; model: string; settings?: OwnVoiceSettings } | { problem: OwnVoiceProblem };

/** Speaks a text with the user's voice. The sound arrives while it is still being made. */
export async function speakWith(
  { key, voiceId, ...voice }: SpeakingVoice, text: string, format: SoundFormat, signal?: AbortSignal, withinMs = SPEAKS_WITHIN_MS,
): Promise<Spoken> {
  const say = (model: string, settings?: OwnVoiceSettings) => ask(`text-to-speech/${voiceId}/stream?output_format=${format}`, key, withinMs, signal, {
    text,
    model_id: model,
    voice_settings: settings,
    // Marathi and Nepali are written with the same letters.
    language_code: hasDevanagari(text) && model !== FINDS_LANGUAGE_ITSELF ? 'hi' : undefined,
  });
  const ways = [
    { model: voice.model, settings: voice.settings },
    // An agent can be set in ways that are only possible there. Its voice still speaks without them.
    ...(voice.settings ? [{ model: voice.model, settings: undefined }] : []),
    ...MODELS.filter((model) => model !== voice.model).map((model) => ({ model, settings: undefined })),
  ];
  for (const { model, settings } of ways) {
    const way = `${voiceId} ${model} ${settings ? 'with settings' : ''}`;
    if (refusals.rests(way, key)) continue;
    const started = Date.now();
    try {
      const sound = await say(model, settings).catch(async (error: unknown) => {
        // A free account may only do few things at once. A moment later there is room again.
        if (!(error instanceof Refused) || error.problem !== 'busy' || Date.now() - started > QUICK_MS) throw error;
        await new Promise((resolve) => { setTimeout(resolve, RETRY_AFTER_MS); });
        return say(model, settings);
      });
      return { sound, model, settings };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      if (error.problem !== 'model') return { problem: error.problem };
      refusals.remember(way, key);
    }
  }
  return { problem: 'model' };
}

interface VoiceInfo { name?: unknown; labels?: { gender?: unknown } | null }
interface AgentInfo {
  name?: unknown;
  conversation_config?: { tts?: { voice_id?: unknown; model_id?: unknown } & { [Name in keyof OwnVoiceSettings]?: unknown } };
}

const nameFrom = (name: unknown): string | undefined => (typeof name === 'string' && name.replace(/\p{C}/gu, '').trim().slice(0, 60)) || undefined;

function settingsFrom(tts: Record<keyof OwnVoiceSettings, unknown>): OwnVoiceSettings | undefined {
  const within = (value: unknown, least: number, most: number) => typeof value === 'number' && value >= least && value <= most ? value : undefined;
  const settings = { stability: within(tts.stability, 0, 1), similarity_boost: within(tts.similarity_boost, 0, 1), speed: within(tts.speed, 0.7, 1.2) };
  return Object.values(settings).some((value) => value !== undefined) ? settings : undefined;
}

/** The name of a voice and who speaks. Null when there is no such voice. */
async function readVoice(key: string, voiceId: string, signal?: AbortSignal): Promise<Pick<OwnVoice, 'name' | 'female'> | null> {
  try {
    const { name, labels } = await (await ask(`voices/${voiceId}`, key, ANSWERS_WITHIN_MS, signal)).json() as VoiceInfo;
    return { name: nameFrom(name) ?? NAMELESS, female: String(labels?.gender).toLowerCase() !== 'male' };
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    if (error.problem === 'voice') return null;
    // A key may be allowed to speak with a voice without being allowed to read about it.
    if (error.problem === 'permission') return { name: NAMELESS, female: true };
    throw error;
  }
}

async function lookUp(key: string, id: string, signal?: AbortSignal): Promise<Omit<OwnVoice, 'key' | 'id'>> {
  const marked = id.startsWith('agent_');
  if (!marked) {
    const voice = await readVoice(key, id, signal);
    if (voice) return { voiceId: id, model: MODELS[0], ...voice };
  }
  let agent: AgentInfo;
  try {
    agent = await (await ask(`convai/agents/${id}`, key, ANSWERS_WITHIN_MS, signal)).json() as AgentInfo;
  } catch (error) {
    // The IDs of older agents look like those of voices. This one is neither, so speaking with it will show the reason.
    if (!marked && error instanceof Refused) return { voiceId: id, model: MODELS[0], name: NAMELESS, female: true };
    throw error;
  }
  const tts = agent.conversation_config?.tts;
  if (typeof tts?.voice_id !== 'string' || !/^\w{6,64}$/.test(tts.voice_id)) throw new Refused('voice');
  const model = typeof tts.model_id === 'string' && /^eleven_\w{1,60}$/.test(tts.model_id) && !ENGLISH_ONLY.test(tts.model_id) ? tts.model_id : MODELS[0];
  return {
    voiceId: tts.voice_id, model, agent: nameFrom(agent.name) ?? 'your agent',
    settings: settingsFrom(tts as Record<keyof OwnVoiceSettings, unknown>),
    ...(await readVoice(key, tts.voice_id, signal) ?? { name: NAMELESS, female: true }),
  };
}

/** Finds the voice that belongs to a key and an ID. It counts only when it has really said something. */
export async function findVoice(key: string, id: string, language: VoiceLang, signal?: AbortSignal): Promise<FoundVoice> {
  const refusal = (problem: OwnVoiceProblem) => ({ problem, message: OWN_VOICE_PROBLEMS[problem] });
  try {
    const voice = await lookUp(key, id, signal);
    const spoken = await speakWith({ key, ...voice }, SAMPLES[language], 'mp3_44100_128', signal, ANSWERS_WITHIN_MS);
    if ('problem' in spoken) return refusal(spoken.problem);
    const sample = Buffer.from(await spoken.sound.arrayBuffer());
    if (!sample.length) return refusal('busy');
    return { voice: { ...voice, id, model: spoken.model, settings: spoken.settings }, sample: sample.toString('base64') };
  } catch (error) {
    return refusal(error instanceof Refused ? error.problem : 'busy');
  }
}

/** Only for tests. */
export const forgetVoiceRefusals = () => refusals.forget();
