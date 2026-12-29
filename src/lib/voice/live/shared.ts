/** What the page and the server both know about the live voice. */

/** Voices of the speech model that sound at home in Hindi and in Indian English. */
export const LIVE_VOICES = {
  Sulafat: { style: 'warm', female: true },
  Aoede: { style: 'light', female: true },
  Leda: { style: 'young', female: true },
  Vindemiatrix: { style: 'gentle', female: true },
  Kore: { style: 'firm', female: true },
  Achird: { style: 'friendly', female: false },
  Puck: { style: 'cheerful', female: false },
  Charon: { style: 'calm', female: false },
} as const;

export type LiveVoiceName = keyof typeof LIVE_VOICES;
export const DEFAULT_LIVE_VOICE: LiveVoiceName = 'Sulafat';

export function isLiveVoice(value: unknown): value is LiveVoiceName {
  return typeof value === 'string' && Object.hasOwn(LIVE_VOICES, value);
}

/** Opens one connection to the speech model. The AI key never leaves the server. */
export interface LiveTicket {
  url: string;
  model: string;
}

/**
 * no_key: nobody has entered a Gemini key. key: Google refused it. quota: its limit is used up.
 * busy: Google has a problem of its own. offline: Google could not be reached.
 */
export type LiveProblem = 'no_key' | 'key' | 'quota' | 'busy' | 'offline';

export type LiveAnswer = { ticket: LiveTicket } | { problem: LiveProblem; message: string };

export const LIVE_FUNCTION_NAMES = [
  'use_pc', 'give_task', 'task_status', 'change_project', 'choose_design',
  'look_up', 'see_screen', 'remind_me', 'reminders', 'remember', 'open_page', 'pc_status', 'stop', 'hang_up', 'ignore',
] as const;
export type LiveFunctionName = (typeof LIVE_FUNCTION_NAMES)[number];

export const LIVE_PAGES = ['dashboard', 'agents', 'tasks', 'analysis', 'code', 'settings'] as const;
export type LivePage = (typeof LIVE_PAGES)[number];

/** Marks a line that the app itself writes into the talk, so the model does not take it for the user. */
export const APP_LINE = '[SUSI APP]';
