/** Lets the user's own voice speak. When it cannot, it steps aside for a while and says once why. */
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import { readSamples } from './live/pcm';
import { isOwnVoiceProblem, OWN_VOICE_HEADER, OWN_VOICE_PROBLEMS, speakingVoice, type OwnVoice, type OwnVoiceProblem } from './ownVoice';

/** These pass by themselves. For the others the user has to do something. */
const SHORT = new Set<OwnVoiceProblem>(['busy', 'offline']);
const SHORT_REST_MS = 30_000;
const LONG_REST_MS = 10 * 60_000;
/** Without a piece of sound for so long, no more will come. */
const SILENCE_MS = 6_000;

export class OwnSpeech {
  private voice: OwnVoice | null = null;
  private restUntil = 0;
  private told: OwnVoiceProblem | null = null;

  constructor(private readonly onProblem: (message: string) => void = () => {}) {}

  use(voice: OwnVoice | null): void {
    if (voice === this.voice) return;
    this.voice = voice;
    this.restUntil = 0;
    this.told = null;
  }

  /** The voice, unless it has just failed. */
  get ready(): OwnVoice | null {
    return Date.now() < this.restUntil ? null : this.voice;
  }

  /** Reads from an answer of the server whether this voice has spoken in it. */
  learn(response: Response): void {
    const problem = response.headers.get(OWN_VOICE_HEADER);
    if (isOwnVoiceProblem(problem)) this.failed(problem);
    else if (response.ok) this.told = null;
  }

  private failed(problem: OwnVoiceProblem): void {
    this.restUntil = Date.now() + (SHORT.has(problem) ? SHORT_REST_MS : LONG_REST_MS);
    if (this.told === problem) return;
    this.told = problem;
    this.onProblem(`${OWN_VOICE_PROBLEMS[problem]} For now SUSI speaks with another voice.`);
  }

  /** The sound of a text as samples for the live talk, piece by piece while it is being made. Throws when there is none. */
  async *speak(text: string, signal: AbortSignal): AsyncGenerator<Int16Array> {
    const voice = this.ready;
    if (!voice) throw new Error('There is no voice of the user.');
    const late = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waitAgain = () => {
      clearTimeout(timer);
      timer = setTimeout(() => late.abort(), SILENCE_MS);
    };
    let pieces = 0;
    try {
      waitAgain();
      const response = await fetchWithDesktopAuth('/api/voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, own: speakingVoice(voice), live: true }),
        signal: AbortSignal.any([signal, late.signal]),
      });
      this.learn(response);
      if (response.ok && response.body && response.headers.get('content-type')?.startsWith('audio/')) {
        for await (const samples of readSamples(response.body)) {
          waitAgain();
          pieces++;
          yield samples;
        }
      }
    } catch (error) {
      if (!signal.aborted && !pieces) this.failed('busy');
      throw error;
    } finally {
      clearTimeout(timer);
    }
    if (pieces) return;
    if (this.ready) this.failed('busy');
    throw new Error('The voice of the user did not speak.');
  }
}
