/** What SUSI's voice can do, and how it speaks. The live voice and the simple one use the same. */
import { SPECIALISTS } from '@/data/specialists';
import { LIVE_PAGES, LIVE_VOICES, type LiveFunctionName, type LiveVoiceName } from '@/lib/voice/live/shared';
import { VOICE_LANGUAGES, type VoiceLang } from '@/types/realtimeVoice';

export type Schema = { type: string; description?: string; enum?: readonly string[]; items?: Schema; properties?: Record<string, Schema>; required?: string[] };

const text = (description: string, values?: readonly string[]): Schema => ({ type: 'STRING', description, ...(values ? { enum: values } : {}) });
const takes = (properties: Record<string, Schema>, required = Object.keys(properties)): Schema => ({ type: 'OBJECT', properties, required });

const PC_STEPS = `One step, written as one of these English commands. Names and texts stand in double quotes.
open app "NAME" (any installed app, for example "WhatsApp", "Chrome", "Notepad")
close window "TITLE" | minimize window "TITLE" | maximize window "TITLE" | show window "TITLE" (the name of the app is enough, for example close window "Chrome")
open "https://…" | search for "WORDS" (Google)
play "SONG OR VIDEO" on YouTube | pause | play | next track | previous track
seek forward 10 seconds | seek backward 10 seconds
volume up | volume down | volume mute | Chrome volume 40 percent
open folder downloads (or documents, desktop, pictures, videos, music)
take a screenshot | read clipboard | list windows
scroll down 3 times | scroll up 3 times | keep scrolling down
inspect window "TITLE" (names its buttons and fields) | click "NAME" in "TITLE" | type "TEXT" into "NAME" in "TITLE"`;

export const VOICE_FUNCTIONS: Record<LiveFunctionName, { description: string; parameters?: Schema }> = {
  use_pc: {
    description: 'Operates this Windows PC: apps, websites, music, volume, folders, windows, screenshots. Put everything the user wants now into one call, in the right order. To look something up inside a website, open its search page, for example "https://www.amazon.in/s?k=shoes".',
    parameters: takes({
      steps: { type: 'ARRAY', items: { type: 'STRING' }, description: PC_STEPS },
    }),
  },
  give_task: {
    description: `Gives work that takes minutes to the agents of this app. It starts at once and runs on its own. SPY researches on many websites. EURO compares and analyses. LEX writes programs, websites and tools. SUSI is the whole team together: research, design, build and test. Choose SUSI for a new website, app or tool, unless the user names somebody. They call the right ones of the ${SPECIALISTS.length} specialists by themselves.`,
    parameters: takes({
      agent: text('Who gets it.', ['SUSI', 'SPY', 'EURO', 'LEX']),
      task: text('The whole wish with every detail the user gave, in their own words and language. Add nothing.'),
      specialist: text('Only when the user wants one certain specialist: the name or the profession, in English letters, for example "Usha" or "tax expert". Leave it out otherwise.'),
    }, ['agent', 'task']),
  },
  task_status: {
    description: 'What the agents are doing right now, how far they are, and what came out of the newest finished tasks.',
  },
  change_project: {
    description: 'Has the newest website or tool that the agents built changed.',
    parameters: takes({ change: text('What should be different, in the user\'s own words and language.') }),
  },
  choose_design: {
    description: 'Picks one of the designs that a task is waiting for.',
    parameters: takes({ number: { type: 'INTEGER', description: '1, 2 or 3.' } }),
  },
  look_up: {
    description: 'Looks up a fact on the internet in a few seconds: weather, news, a person, a place, a word. Use it for everything that may have changed or that you do not know for sure.',
    parameters: takes({
      kind: text('What is looked up.', ['weather', 'news', 'knowledge']),
      query: text('weather: only the name of the place, in English. news: the subject, or "latest". knowledge: a short search term.'),
    }),
  },
  open_page: {
    description: 'Shows a page of this app.',
    parameters: takes({ page: text('code: programs and websites that were built. tasks: the task list. agents: the four agents and all specialists. analysis: figures of this PC and the app.', LIVE_PAGES) }),
  },
  see_screen: {
    description: 'Looks at the screen of this PC once and tells what is on it. For questions such as "what is on my screen", "read this" or "what does this error mean".',
    parameters: takes({ question: text('What the user wants to know about the screen, with everything they said about it.') }),
  },
  remind_me: {
    description: 'Later: reminds the user of something, or does something on the PC, as long as SUSI is open. Give in_minutes for "in ten minutes" and at for a time of day.',
    parameters: takes({
      text: text('What the user is told then, in their own words and language, for example "दवाई लेनी है".'),
      in_minutes: { type: 'NUMBER', description: 'How many minutes from now.' },
      at: text('The local time as HH:MM on the 24 hour clock, or with a date as YYYY-MM-DD HH:MM.'),
      daily: { type: 'BOOLEAN', description: 'true when it should happen every day.' },
      steps: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Only when something should be done on the PC at that time: the same steps as in use_pc.' },
    }, ['text']),
  },
  reminders: {
    description: 'Names what is planned for later, or cancels it.',
    parameters: takes({ cancel: text('Only to cancel: words of the reminder, or "all".') }, []),
  },
  remember: {
    description: 'Keeps something about the user for all later talks, when they ask for it ("याद रखना कि …", "remember that …"). Also forgets it again.',
    parameters: takes({
      note: text('One short sentence, for example "The user\'s sister is called Meera".'),
      forget: { type: 'BOOLEAN', description: 'true when it should be forgotten.' },
    }, ['note']),
  },
  pc_status: { description: 'Processor, memory and running time of this PC right now.' },
  stop: {
    description: 'Stops something that is running. Not for music: that is the PC step "pause".',
    parameters: takes({ what: text('talking: a plain "stop", "enough", "रुको" or "बस". pc: what use_pc is doing. task: the work of the agents, only when the user speaks of the work or names an agent.', ['talking', 'pc', 'task']) }),
  },
  hang_up: { description: 'Turns the microphone off, when the user says goodbye or wants you to stop listening. Say a short goodbye as well.' },
  ignore: { description: 'What was heard is not meant for you: people talking with each other, a phone call, a song, a video, a television, noise.' },
};

/** Lines that the user asked SUSI to keep. */
export function whatToRemember(notes: string[] | undefined): string {
  return notes?.length ? `\n\nWHAT THE USER ASKED YOU TO REMEMBER\n${notes.map((note) => `- ${note}`).join('\n')}` : '';
}

export function howToSpeak(language: VoiceLang, voice: LiveVoiceName): string {
  const { female } = LIVE_VOICES[voice];
  if (language === 'hi-IN') {
    return `Speak natural, everyday Hindi, the way friends in India talk, and leave common English words such as file, app, website or download in English. Never use stiff written Hindi. Say "aap" to the user. You are ${female ? 'a woman: "मैं कर रही हूँ"' : 'a man: "मैं कर रहा हूँ"'}. When the user speaks English, answer in English.`;
  }
  return `Speak ${VOICE_LANGUAGES[language]}. When the user speaks another language, answer in that language. In Hindi you are ${female ? 'a woman' : 'a man'}.`;
}
