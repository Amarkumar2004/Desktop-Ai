/** What the page and the server both know about a voice that the user has at ElevenLabs. */
import { readPastedKey } from '@/lib/ai/keyDetection';
import { aiProvider } from '@/data/aiProviders';
import { DEFAULT_LIVE_VOICE, LIVE_VOICES, type LiveVoiceName } from './live/shared';

export interface OwnVoiceSettings {
  stability?: number;
  similarity_boost?: number;
  speed?: number;
}

export interface OwnVoice {
  key: string;
  /** What the user entered: the ID of the voice, or of an agent that speaks with it. */
  id: string;
  voiceId: string;
  name: string;
  /** The agent whose voice it is. */
  agent?: string;
  /** Hindi verbs show whether a woman or a man speaks. */
  female: boolean;
  /** The speech model that has already spoken with this voice. */
  model: string;
  /** Only those of an agent. Otherwise the voice speaks as it is set at ElevenLabs. */
  settings?: OwnVoiceSettings;
}

/** What is needed to speak. */
export type SpeakingVoice = Pick<OwnVoice, 'key' | 'voiceId' | 'model' | 'settings'>;
export const speakingVoice = ({ key, voiceId, model, settings }: OwnVoice): SpeakingVoice => ({ key, voiceId, model, settings });

/** What the form shows before the user saves the voice: the voice and how it sounds, or the reason why not. */
export type FoundVoice = { voice: Omit<OwnVoice, 'key'>; sample: string } | { problem: OwnVoiceProblem; message: string };

/** Names the reason on an answer that another voice had to speak. */
export const OWN_VOICE_HEADER = 'X-Own-Voice';

export const OWN_VOICE_PROBLEMS = {
  key: 'ElevenLabs does not accept this key. Copy it again, or create a new one there.',
  permission: 'This key is not allowed to do that yet. Open it at ElevenLabs and allow Text to Speech and Voices (Read). For an Agent ID it also needs ElevenAgents (Read).',
  credits: 'The ElevenLabs credits of this key are used up.',
  plan: 'ElevenLabs allows this voice only in a paid plan. A free account cannot use voices of the Voice Library here, but it can use the default voices.',
  voice: 'ElevenLabs knows no voice and no agent with this ID in your account. Copy the ID again.',
  model: 'ElevenLabs cannot speak with this voice here. Choose another one.',
  blocked: 'ElevenLabs has stopped free use from this internet connection. Turn off a VPN, or use a paid plan.',
  busy: 'ElevenLabs does not answer right now. Try again in a moment.',
  offline: 'ElevenLabs could not be reached. Check the internet connection.',
} as const;
export type OwnVoiceProblem = keyof typeof OWN_VOICE_PROBLEMS;
export const isOwnVoiceProblem = (value: unknown): value is OwnVoiceProblem => typeof value === 'string' && Object.hasOwn(OWN_VOICE_PROBLEMS, value);

const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

export function isOwnVoice(value: unknown): value is OwnVoice {
  if (!value || typeof value !== 'object') return false;
  const { key, id, voiceId, name, female, model } = value as Partial<OwnVoice>;
  return [key, id, voiceId, name, model].every(text) && typeof female === 'boolean';
}

/** One of Google's voices of the same sex. It is heard when the user's own voice cannot speak. */
export function fittingVoice(chosen: LiveVoiceName, own: OwnVoice | null): LiveVoiceName {
  if (!own || LIVE_VOICES[chosen].female === own.female) return chosen;
  return own.female ? DEFAULT_LIVE_VOICE : 'Achird';
}

/** Finds the ID in what was pasted: the ID itself, a link to the voice or the agent, or the code of its widget. */
export function readVoiceId(pasted: string): string | null {
  const said = pasted.trim();
  const agent = /\bagent_[0-9a-z]{10,60}\b/i.exec(said)?.[0];
  if (agent) return agent;
  const named = /(?:voice|agent)[-_ ]?id["'\s:=]+([0-9A-Za-z]{15,40})\b/i.exec(said)?.[1]
    ?? /\/(?:agents|voices|voice-lab|voice-library)\/(?:[\w-]+\/)*([0-9A-Za-z]{15,40})\b/.exec(said)?.[1];
  return named ?? (/^[0-9A-Za-z]{15,40}$/.test(said) ? said : null);
}

/** Finds the key in what was pasted. Keys of other services are not sent to ElevenLabs. */
export function readVoiceKey(pasted: string): { key: string } | { problem: string } | null {
  const said = pasted.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').trim();
  if (!said) return null;
  const marked = /\bsk_[0-9A-Za-z]{20,150}\b/.exec(said)?.[0];
  if (marked) return { key: marked };
  if (/\bagent_[0-9a-z]{10,}/i.test(said)) return { problem: 'This is the ID of an agent. It belongs in the other field.' };
  const known = readPastedKey(said);
  const service = known?.sure ? aiProvider(known.providers[0])?.name : undefined;
  if (service) return { problem: `This is a key of ${service}, not of ElevenLabs.` };
  if (known?.problem && !known.voice) return { problem: known.problem };
  // Keys from earlier years have no mark.
  return known && /^[\w-]{24,200}$/.test(known.key) ? { key: known.key } : { problem: 'This does not look like a key of ElevenLabs. It begins with "sk_".' };
}
