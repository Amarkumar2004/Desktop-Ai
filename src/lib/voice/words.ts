/** The words of SUSI that depend on the language that the user has chosen. */
import type { VoiceLang } from '@/types/realtimeVoice';

/** In Latin letters, like the name that follows. */
export const GREETINGS: Record<VoiceLang, string> = {
  'hi-IN': 'Namaste',
  'en-IN': 'Welcome',
  'en-US': 'Welcome',
  'bn-IN': 'Nomoshkar',
  'ta-IN': 'Vanakkam',
  'te-IN': 'Namaskaram',
  'es-ES': 'Hola',
  'fr-FR': 'Bonjour',
};

/** Hindi for whoever speaks Hindi with SUSI, English for everybody else. */
const choose = (language: VoiceLang, hindi: string, english: string) => (language === 'hi-IN' ? hindi : english);

/** What can be said to allow something or not. "Yes" and "No" are understood in every language. */
export const yesOrNo = (language: VoiceLang) => choose(language, '“Haan” or “Nahi”', '“Yes” or “No”');

/** How a task is given to an agent, as an example. */
export const taskExample = (language: VoiceLang) => choose(language, '“LEX ko task do, ek calculator banao”', '“Give LEX a task to build a calculator”');

/** What SUSI answers to a command for this PC when it does not start anything. */
export const pcWords = (language: VoiceLang) => ({
  notScrolling: choose(language, 'पहले scrolling चालू कीजिए।', 'Start scrolling first.'),
  scrollingStopped: choose(language, 'Scrolling रोक दी है।', 'I have stopped scrolling.'),
  nothingRuns: choose(language, 'अभी कुछ चल नहीं रहा है।', 'Nothing is running right now.'),
  stopped: choose(language, 'ठीक है, रोक दिया है।', 'OK, I have stopped it.'),
  whichSong: choose(language, 'कौन सा गाना चलाऊँ?', 'Which song shall I play?'),
  noSong: choose(language, 'ठीक है, रहने देते हैं।', 'OK, never mind.'),
  whichBrowser: choose(
    language,
    'Browser का नाम साफ़ नहीं सुना। फिर से बताइए, कौन सा browser खोलना है और कौन सा गाना चलाना है।',
    'I did not hear the name of the browser clearly. Please tell me again which browser to open and which song to play.',
  ),
});
