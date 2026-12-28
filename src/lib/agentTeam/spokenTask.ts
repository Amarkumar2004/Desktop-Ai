import { TEAM_AGENT_IDS, type TeamAgentId } from './types';

export interface SpokenTask {
  agent: TeamAgentId;
  /** What should be done, in the user's own words. Empty when only "create a task" was said. */
  text: string;
}

/**
 * The names as speech recognizers write them. A role is also an ordinary word, so
 * "a task for research on laptops" is not for SPY, but "a task for the research agent" is.
 */
const names: Record<TeamAgentId, string> = {
  SUSI: 'susi|सूसी|सुसी',
  SPY: 'spy|स्पाई|स्पाइ|स्पाय',
  EURO: 'euro|yuro|yoru|यूरो|युरो',
  LEX: 'lex|लेक्स|लैक्स',
};
const roles: Record<TeamAgentId, string> = {
  SUSI: 'team|manager|tester|टीम|मैनेजर|टेस्टर',
  SPY: 'research(?:er)?|रिसर्चर?',
  EURO: 'analy(?:st|sis)|[एऐ]नालि(?:स्ट|सिस)',
  LEX: 'alex|develop(?:er|ment)|एलेक्स|ड[ेि]वे?लप(?:र|मेंट)',
};
const all = (words: Record<TeamAgentId, string>) => `(?:${Object.values(words).join('|')})`;
const agent = '(?:agent|एजेंट)';
const anyone = `(?:${all(names)}|${all(roles)})(?: (?:wale|waale|वाले))?(?: ${agent})?`;
const named = `(?:${all(names)}(?: ${agent})?|${all(roles)} ${agent})`;
/** Those that somebody else can be sent to. "SUSI ko bolo gaana chalaye" is meant for SUSI, not for the team. */
const others = `(?:(?:${names.SPY}|${names.EURO}|${names.LEX})(?: ${agent})?|${all(roles)} ${agent}|team|टीम)`;

const a = '(?:(?:an?|the|one|another|new|small|quick|following|this|some|my) )*';
const ek = '(?:(?:ek|naya|nayi|new|mera|meri|ye|yeh|is|chhota|एक|नया|नई|न्यू|मेरा|मेरी|ये|यह|इस|छोटा) )*';
const task = '(?:tasks?|टास्क|टॉस्क)';
const work = '(?:tasks?|kaam|work|job|टास्क|टॉस्क|काम)';
const doIt = '(?:karo|kar do|kr do|kardo|kijiye|kar dijiye|kar dena|करो|कर दो|करदो|कीजिए|कर दीजिए|कर देना)';
const add = '(?:add|create|ऐड|एड|क्रिएट)';
const make = `(?:banao|bana do|banado|bnao|banaiye|bana dijiye|bana dena|likho|likh do|likh lo|${add} ${doIt}`
  + `|बनाओ|बना दो|बनादो|बनाइए|बनाइये|बना दीजिए|बना देना|लिखो|लिख दो|लिख लो|(?:banana|बनाना|${add} (?:karna|करना)) (?:hai|है))`;
const give = `(?:do|de do|dedo|de|dijiye|de dijiye|de dena|dena(?: hai)?|(?:assign|असाइन) ${doIt}`
  + '|दो|दे दो|देदो|दे|दीजिए|दे दीजिए|दे देना|देना(?: है)?)';
const to = '(?:ko|को)';
const tell = '(?:(?:ko|se|को|से) (?:bolo|bol do|boldo|boliye|bol dijiye|bol dena|kaho|keh do|kah do|kehdo|kahiye|keh dijiye|keh dena'
  + '|बोलो|बोल दो|बोलदो|बोलिए|बोल दीजिए|बोल देना|कहो|कह दो|कहदो|कहिए|कह दीजिए|कह देना))';
const of = '(?:ka|ki|ke|ke liye|wala|का|की|के|के लिए|वाला)';
const gap = '[\\s,:;.।–-]+';
const rest = `(?:${gap}(?<text>.+))?$`;
const more = `(?:${gap}(?<more>.+))?$`;
const things = '(?:list|manager|management|tracker|planner|board|app|website|tool|reminder|scheduler)';
const asks = '(?:what|why|how|who|when|where|which|kya|kyu|kyun|kyon|kaise|kaun|kab|kahan|क्या|क्यों|कैसे|कौन|कब|कहाँ|कहां)(?= |$)';
// "LEX ko bolo ruk jaye", "tell SPY to stop" and "LEX, thank you" are no work for anybody
const noWork = '(?:mat|nahin?|ruk\\S*|band|chup|stop|wait|pause|cancel|quit|thanks?|thank|shukriya|dhanyava?a?d|shabash|good|great|nice|ok(?:ay)?|h[ie]|hello'
  + '|मत|नहीं|रुक\\S*|बंद|चुप|स्टॉप|कैंसल|थैंक\\S*|शुक्रिया|धन्यवाद|शाबाश|हेलो|हाय|ओके)(?= |[,.!]|$)';

const forms = [
  // "create a task to …", "new task: …", "create a task for LEX to …"
  `^(?:(?:create|add|make|save|start(?! the)) ${a}|new )${task}(?! ${things}(?: |$))(?: for (?:the )?(?<who>${named}))?${rest}`,
  // "create a task manager app" asks for the app itself
  `^(?<text>(?:create|make) ${a}${task} ${things}(?: .+)?)$`,
  // "give LEX a task to …", "give a task to LEX: …"
  `^(?:give|assign|hand|send) (?:the )?(?<who>${anyone}) ${a}${work}${rest}`,
  `^(?:give|assign|hand|send) ${a}${work} (?:to|for) (?:the )?(?<who>${anyone})${rest}`,
  // "LEX ko task do …", "(LEX ke liye) ek task banao …"
  `^(?<who>${anyone}) ${to} ${ek}${work} ${give}${rest}`,
  `^(?:(?<who>${anyone}) (?:${to}|ke liye|के लिए) )?${ek}${task} ${make}${rest}`,
  // "tell LEX to …", "LEX ko bolo …", "SPY se kaho ki …"
  `^(?:tell|ask|get) (?:the )?(?<who>${others}) to (?!${noWork})(?<text>.+)$`,
  `^(?<who>${others}) ${tell}(?:${gap}(?:ki|कि|that))?${gap}(?!${noWork}|${asks})(?<text>.+)$`,
  // "LEX, ek calculator banao": only with the comma, "LEX kahan hai" is a question
  `^(?<who>${others})[,:] (?!${noWork}|${asks})(?<text>\\S+ \\S+ .*[^?\\s])$`,
  // "LEX ko … ka task do", "… ka task LEX ko do", "… ka task banao", "… task add karo"
  `^(?<who>${anyone}) (?:${to}|ke liye|के लिए) (?<text>.+?) ${of} ${ek}${work} (?:${give}|${make})${more}`,
  `^(?<text>.+?) ${of} ${ek}${work} (?<who>${anyone}) ${to} ${give}${more}`,
  `^(?<text>.+?) ${of} ${ek}${task} ${make}${more}`,
  `^(?<text>.+?) ${task} (?:(?:list |लिस्ट )?(?:mein|me|में) )?${add} ${doIt}$`,
  // "task add …" as the console has always understood it, "naya task …"
  `^${ek}${task}(?: add|:) (?<text>.+)$`,
  `^(?:naya|nayi|नया|नई|न्यू) ${task}(?! ${asks})(?! (?:hai|mat|है|मत)(?: |$))${gap}(?<text>.+)$`,
].map((form) => new RegExp(form, 'iu'));

const opening = new RegExp('^(?:(?:hey|hi|hello|ok|okay|please|plz|kripya|zara|jara|ab|now|then|and|aur|phir|so|bhai|yaar|suno|achh?a'
  + '|mujhe|hame|humein|mere liye|(?:can|could|would|will) you|i (?:want|need|would like) (?:you )?to'
  + `|हे|अरे|सुनो|कृपया|प्लीज\u093C?|ज\u093C?रा|अब|और|फिर|भाई|यार|अच्छा|मुझे|हमें|मेरे लिए|(?:${names.SUSI})(?! (?:${to}|ke|के)(?: |$)))${gap})+`, 'iu');
const question = new RegExp(`^${asks}`, 'iu');
const nothing = /^(?:kya|na|naa|please|plz|yaar|bhai|abhi|jaldi|ye|yeh|is|ek|क्या|ना|यार|भाई|अभी|जल्दी|प्लीज\u093C?|ये|यह|एक)$/iu;
const refusal = /^(?:mat|nahin?|मत|नहीं)$/iu;

function tidy(words: string): string {
  const text = words
    .replace(/^(?:ki|कि|to|for|of|that|named|called)[\s,:]+/iu, '')
    .replace(/[\s,;:.।–-]+$/u, '')
    .replace(/ (?:ka|ke liye|का|के लिए)$/iu, '');
  return nothing.test(text) ? '' : text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Finds the task in "create a task to …", "LEX ko task do …" or "लेक्स को … का टास्क दो".
 *
 * Every other word of the sentence belongs to the task, also "aur", commas and words
 * that are PC commands elsewhere: "a music player with play and pause" is one wish.
 */
export function parseSpokenTask(said: string): SpokenTask | null {
  const sentence = said.normalize('NFC').replace(/\s+/g, ' ').trim().replace(opening, '').replace(/[\s.।!]+$/u, '');
  if (question.test(sentence)) return null;
  for (const form of forms) {
    const found = form.exec(sentence)?.groups;
    if (!found) continue;
    const text = tidy([found.text, found.more].filter(Boolean).join(', '));
    if (refusal.test(text)) return null;
    const who = TEAM_AGENT_IDS.find((id) => new RegExp(`^(?:${names[id]}|${roles[id]})(?: |$)`, 'iu').test(found.who ?? ''));
    return { agent: who ?? 'SUSI', text };
  }
  return null;
}
