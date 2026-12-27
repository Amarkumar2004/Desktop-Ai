import { loudness } from './pcm';

/** Length of one piece of microphone sound. The worklet in public/voice cuts it. */
export const FRAME_MS = 40;

const PRE_ROLL_FRAMES = 12;
/** After the last word the model still needs silence to notice the end, and a person may think for a while. */
const STAY_OPEN_MS = 20_000;
const LEAST_LEVEL = 0.0025;
const ABOVE_NOISE = 2.5;
/** What the echo filter of the browser leaves of SUSI's own voice is quieter than this. */
const ECHO_LEVEL = 0.015;
const ECHO_TAIL_MS = 240;

export interface GateResult {
  send: Int16Array[];
  /** It has just become quiet for so long that nothing more is sent. */
  closed: boolean;
}

/**
 * Decides which sound of the microphone goes to the speech model. A quiet room is not sent at all,
 * so nobody pays for silence, and a fan or an air conditioner counts as quiet after a few seconds.
 */
export class SpeechGate {
  private noise = LEAST_LEVEL / ABOVE_NOISE;
  private loudInRow = 0;
  private recent: Int16Array[] = [];
  private openFor = 0;
  private echoFor = 0;
  /** Time since somebody or something was last heard. */
  quietMs = 0;
  level = 0;

  push(frame: Int16Array, speaking: boolean): GateResult {
    this.level = loudness(frame);
    this.echoFor = speaking ? ECHO_TAIL_MS : Math.max(0, this.echoFor - FRAME_MS);
    const echo = this.echoFor > 0 && this.level < Math.max(ECHO_LEVEL, this.noise * ABOVE_NOISE);
    const loud = !echo && this.level > Math.max(LEAST_LEVEL, this.noise * ABOVE_NOISE);
    if (!this.echoFor) this.noise = this.level < this.noise ? this.noise * 0.8 + this.level * 0.2 : Math.max(this.noise, 0.0002) * 1.002;

    this.loudInRow = loud ? this.loudInRow + 1 : 0;
    // A single click or knock is no speech.
    const speech = this.loudInRow >= 2;
    this.quietMs = speech ? 0 : this.quietMs + FRAME_MS;

    const sound = echo ? new Int16Array(frame.length) : frame;
    if (!this.openFor) {
      this.recent.push(sound);
      if (this.recent.length > PRE_ROLL_FRAMES) this.recent.shift();
      if (!speech) return { send: [], closed: false };
      this.openFor = STAY_OPEN_MS;
      return { send: this.recent.splice(0), closed: false };
    }
    this.openFor = speech ? STAY_OPEN_MS : Math.max(0, this.openFor - FRAME_MS);
    return { send: [sound], closed: !this.openFor };
  }
}
