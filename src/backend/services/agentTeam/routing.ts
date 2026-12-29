/**
 * Where the manager sends a request: to SPY when facts have to be found, to EURO when ways have to be
 * compared, and to the department that knows the subject.
 *
 * What the user says in so many words decides. Only when the request does not say it, the plan of the AI does.
 */
import { SPECIALISTS, SPECIALIST_SECTIONS, leaderOf, type Specialist, type SpecialistSection } from '@/data/specialists';
import type { TeamPhaseId, TeamRunSnapshot } from '@/lib/agentTeam/types';

/** The work between the plan and the answer. */
export type AnswerStep = 'research' | 'analysis';

// A word border only knows English letters, so Hindi in its own script stands in lists of its own.
const STEP_WORDS: Array<[AnswerStep, RegExp[]]> = [
  ['research', [
    /\b(research|find out|look (it )?up|investigate|pata (kar|lag)\w*|dh(u|oo)n?dh?(o|na|kar|ke|iye)|khoj\w*|jaan ?ka?ari)\b/i,
    /रिसर्च|शोध|खोज|पता (कर|लग)|ढूंढ|ढूँढ|जानकारी/,
  ]],
  ['analysis', [
    /\b(compar(e|es|ed|ing|ison|isons)|versus|vs|analy[sz](e|es|ing)|analysis|evaluate|pros and cons|differences? between|better than|which (one )?is (better|best)|tulna|behtar|fark|farq)\b/i,
    /\bkaun ?s[aei]\b.{0,40}\b(ac+h+[aei]|better|best|sahi|badh?iya)\b/i,
    /तुलना|कंपेयर|कम्पेयर|कंपैरिजन|एनालाइज|एनालिसिस|विश्लेषण|बेहतर|फर्क|फ़र्क|अंतर|कौन ?-?सा.{0,40}(अच्छा|बेस्ट|सही|बढ़िया)/,
  ]],
];

export const askedSteps = (request: string): AnswerStep[] =>
  STEP_WORDS.filter(([, words]) => words.some((word) => word.test(request))).map(([step]) => step);

/** Without a word of the user and without a clear plan, an answer gets both. That is slower, but never wrong. */
export function stepsOf(request: string, planned?: AnswerStep[]): AnswerStep[] {
  const asked = askedSteps(request);
  return asked.length ? asked : planned ?? ['research', 'analysis'];
}

// ── Language ───────────────────────────────────────────

const LANGUAGE_NAMES = /\b(english|angrezi|hindi|hinglish|marathi|bangla|bengali|tamil|telugu|gujarati|punjabi|urdu|kannada|malayalam|sanskrit|spanish|french|german|arabic|chinese|japanese)\b|अंग्रेजी|अंग्रेज़ी|इंग्लिश|हिंदी|हिन्दी|हिंग्लिश|मराठी|बांग्ला|बंगाली|तमिल|तेलुगु|गुजराती|पंजाबी|उर्दू/i;
/** Hindi words in English letters that no English sentence has. */
const HINDI_WORDS = /\b(kaun|kauns[aei]|kais[aei]|kya|kyu|kyun|kahan|kab|kitn[aei]|hai|hain|hog[aei]|honge|mein|mer[aei]|mujhe|hamar[aei]|humein|aapk[aei]|apn[aei]|karo|karke|karna|karni|karein|kijiye|kardo|batao|bataiye|batado|banao|banado|likho|likhkar|chahiye|aur|nahi|nahin|liye|wal[aei]|yeh|woh|sabse|behtar|ach+h?[aei]|kuch|bhi|dono|isk[aei]|usk[aei]|dukaan|dukan)\b/gi;

/** An answer comes in the language of the question. Small models forget that, so it does not depend on them. */
export function answerLanguage(request: string, planned: string): string {
  if (LANGUAGE_NAMES.test(request)) return planned;
  const hindi = request.match(/[\u0900-\u097f]/g)?.length ?? 0;
  if (hindi > (request.match(/[a-z]/gi)?.length ?? 0) / 3) return 'simple Hindi in Devanagari letters. Common English words may stay in English';
  const words = new Set(request.toLowerCase().match(HINDI_WORDS)).size;
  // Names can look like Hindi words, but an English sentence has more of its own small words.
  const english = request.match(/\b(an?|the|and|for|with|which|what|how|of|to|is|are|in|my|your)\b/gi)?.length ?? 0;
  return words > english && (words > 1 || request.trim().split(/\s+/).length < 9) ? 'Hindi in English letters (Hinglish)' : planned;
}

/** What is left of the work once the plan says what comes out of it. */
export function phasesAfterPlan(state: Pick<TeamRunSnapshot, 'assignedAgent' | 'specialist' | 'deliverable'>, steps: AnswerStep[] = ['research', 'analysis']): TeamPhaseId[] {
  if (state.assignedAgent === 'SPY') return ['research'];
  if (state.assignedAgent === 'EURO') return ['analysis'];
  if (state.assignedAgent === 'LEX') return ['build', 'test'];
  if (state.deliverable !== 'answer') return state.specialist ? ['plan', 'build', 'test'] : ['plan', 'research', 'analysis', 'build', 'test'];
  if (state.specialist) return ['plan', 'research', 'report'];
  return ['plan', ...(['research', 'analysis'] as const).filter((step) => steps.includes(step)), 'report'];
}

// ── Departments ────────────────────────────────────────

/** Something that is looked at. A website or an app is more than its design, so those words win. */
const DRAWN = [
  /\b(logos?|posters?|banners?|flyers?|brochures?|pamphlets?|leaflets?|(visiting|business|invitation|greeting|wedding) cards?|invitations?|infographics?|thumbnails?|wireframes?|mock-?ups?|(ui|ux|screen|graphic) designs?|colou?r (palette|scheme)s?)\b/i,
  /लोगो|पोस्टर|बैनर|फ्लायर|पैम्फलेट|(विजिटिंग|विज़िटिंग|शादी का|निमंत्रण) कार्ड|इनविटेशन|थंबनेल/,
];
const BUILT = [/\b(web ?sites?|web ?pages?|home ?pages?|landing pages?|apps?|games?|tools?|software|programs?|scripts?)\b/i, /वेबसाइट|वेब पेज|ऐप|एप्लीकेशन|गेम|सॉफ्टवेयर/];
const has = (words: RegExp[], request: string) => words.some((word) => word.test(request));

/** The department that a request belongs to. `named` is what the AI wrote into the plan. */
export function departmentOf(request: string, named?: string): SpecialistSection | null {
  if (has(DRAWN, request) && !has(BUILT, request)) return 'design';
  const plain = named?.toLowerCase().replace(/\b(department|team)\b/g, '').replace(/&/g, 'and').trim();
  if (!plain) return null;
  return (Object.keys(SPECIALIST_SECTIONS) as SpecialistSection[]).find((id) => plain === id || plain === SPECIALIST_SECTIONS[id].toLowerCase()) ?? null;
}

/** The people of a department for one request: `ranked` in its order, then the leader, then everybody else. */
export function peopleOf(section: SpecialistSection, ranked: Specialist[]): Specialist[] {
  return [...new Set([...ranked.filter((person) => person.section === section), leaderOf(section), ...SPECIALISTS.filter((person) => person.section === section)])];
}
