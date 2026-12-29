/**
 * Who works on a task. SUSI calls the specialists whose knowledge fits: some do research, some plan
 * a design, some advise LEX, some write the files and some check the finished code.
 *
 * A small crew is chosen here, without the AI. For a large one the AI picks from a short list, and
 * this file fills every place that it leaves empty.
 */
import { z } from 'zod';
import { SPECIALISTS, specialist, specialistNamed, type Specialist, type SpecialistSection } from '@/data/specialists';
import {
  CREW_TASKS, type CrewSize, type CrewTask, type TeamDeliverable, type TeamHelper, type TeamPhaseId, type TeamRequirement, type TeamRunSnapshot,
} from '@/lib/agentTeam/types';
import { runsInBrowser } from './projectFiles';
import { peopleOf } from './routing';
import { SPECIALIST_RULES } from './specialistRules';
import type { PhaseContext } from './teamPhases';
import { ANSWER_ANGLES, DESIGN_ANGLES, list, ownWords, text, type TeamPlan } from './teamPrompts';

type Places = Partial<Record<CrewTask, readonly string[]>>;

const PLACES: Record<CrewSize, Record<CrewTask, number>> = {
  small: { research: 3, design: 3, advice: 0, build: 3, review: 0, answer: 1 },
  large: { research: 5, design: 3, advice: 4, build: 3, review: 3, answer: 1 },
};

/** The ids of helpers. Findings and files refer to them. */
const HELPER_ID: Record<CrewTask, string> = {
  research: 'scout', design: 'analyst', advice: 'adviser', build: 'builder', review: 'reviewer', answer: 'writer',
};

/** Who comes when a request names no special field, in the order of the places. The last ones step in for people who have a part already. */
export const USUAL: Record<TeamDeliverable, Places> = {
  website: {
    research: ['trend-researcher', 'ux-researcher', 'feedback-synthesizer', 'social-media-strategist', 'support-responder'],
    design: ['ux-architect', 'visual-storyteller', 'product-manager'],
    advice: ['seo-specialist', 'content-creator', 'section-508-accessibility-specialist', 'privacy-engineer', 'brand-guardian'],
    build: ['frontend-developer', 'senior-developer', 'ui-designer'],
    review: ['reality-checker', 'accessibility-auditor', 'code-reviewer', 'performance-benchmarker'],
  },
  web_tool: {
    research: ['trend-researcher', 'ux-researcher', 'feedback-synthesizer', 'tool-evaluator', 'support-responder'],
    design: ['ux-architect', 'whimsy-injector', 'product-manager'],
    advice: ['software-architect', 'section-508-accessibility-specialist', 'privacy-engineer', 'persona-walkthrough-specialist', 'content-creator'],
    build: ['frontend-developer', 'senior-developer', 'ui-designer'],
    review: ['code-reviewer', 'accessibility-auditor', 'reality-checker', 'performance-benchmarker'],
  },
  code: {
    research: ['developer-advocate', 'tool-evaluator', 'feedback-synthesizer', 'trend-researcher', 'support-responder'],
    design: ['rapid-prototyper', 'software-architect', 'sre-site-reliability-engineer'],
    advice: ['application-security-engineer', 'dx-engineer', 'test-automation-engineer', 'backend-architect', 'git-workflow-master'],
    build: ['senior-developer', 'technical-writer', 'minimal-change-engineer'],
    review: ['code-reviewer', 'reality-checker', 'secrets-credential-hygiene-engineer', 'performance-benchmarker'],
  },
  answer: {
    research: ['research-synthesist', 'trend-researcher', 'feedback-synthesizer', 'statistician', 'tool-evaluator'],
    design: ['workflow-optimizer', 'business-strategist', 'reality-checker', 'strategy-duel-agent', 'operations-manager'],
    answer: ['technical-writer', 'executive-summary-generator', 'content-creator'],
  },
};

/**
 * What a request can be about, and who knows that field. Hindi words count too, because people mix them in.
 * Words that stand in every second request, such as "account", "order" or "share", only count together with others.
 */
export const FIELDS: Array<{ words: RegExp } & Places> = [
  { words: /\b(shops?|stores?|carts?|checkout|e-?commerce|orders|ordering|(online|food|place an|take) order|order (form|page|online|history|status)|sell(s|ing)?|dukaa?n|retail|products?)\b/i, research: ['pricing-analyst'], advice: ['payments-billing-engineer', 'retail-customer-returns'], answer: ['cross-border-e-commerce-specialist'] },
  { words: /\b(restaurants?|caf[eé]s?|hotels?|baker(y|ies)|food|menus?|sweets?|mithai|dhaba|bookings?|reservations?|events?|weddings?|shaadi|travel|tours?|tourism|trips?)\b/i, research: ['hospitality-guest-services'], design: ['visual-storyteller'], advice: ['customer-service'], answer: ['hospitality-guest-services'] },
  { words: /\b(invoices?|bills?|billing|gst|tax(es)?|accounting|accountants?|budgets?|expenses?|kharch[ae]?|hisaab|hisab|emi|loans?|(compound|simple) interest|interest (rate|calculator)s?|salary|split(ting)?)\b/i, research: ['bookkeeper-controller'], advice: ['finance-tracker', 'tax-strategist'], review: ['financial-analyst'], answer: ['tax-strategist'] },
  { words: /\b(games?|gaming|puzzles?|multiplayer|high ?scores?|chess|ludo|arcade|khel)\b/i, research: ['game-designer'], design: ['level-designer'], advice: ['economy-designer', 'game-audio-engineer'], build: ['frontend-developer', 'senior-developer', 'technical-artist'], review: ['performance-benchmarker'], answer: ['game-designer'] },
  { words: /\b(maps?|locations?|gps|routes?|directions|geograph(y|ic)|nearby)\b/i, research: ['gis-analyst'], design: ['cartography-designer'], advice: ['spatial-data-engineer'], build: ['frontend-developer', 'web-gis-developer', 'ui-designer'], answer: ['geographer'] },
  { words: /\b(schools?|courses?|class(es)?|lessons?|students?|teachers?|exams?|quiz(zes)?|learn(ing)?|child(ren)?|kids?|bachch?[eo]n?|padhai|flash ?cards?|vocabulary)\b/i, research: ['corporate-training-designer'], advice: ['psychologist'], answer: ['corporate-training-designer'] },
  { words: /\b(health|clinics?|doctors?|hospitals?|patients?|medicines?|medical|fitness|gym|yoga|diets?|calories|bmi|dentists?|dawai)\b/i, research: ['clinical-evidence-agent'], advice: ['healthcare-customer-service', 'healthcare-marketing-compliance-specialist'], answer: ['clinical-evidence-agent'] },
  { words: /\b(legal|laws?|lawyers?|contracts?|agreements?|licen[cs]es?|court|kanoon|vakeel)\b/i, research: ['legal-document-review'], advice: ['legal-client-intake'], review: ['legal-compliance-checker'], answer: ['legal-compliance-checker'] },
  { words: /\b(property|properties|real estate|rent(al|als)?|houses?|flats?|apartments?|makaan|kiraya)\b/i, research: ['real-estate-buyer-seller'], advice: ['loan-officer-assistant'], answer: ['real-estate-buyer-seller'] },
  { words: /\b(construction|buildings?|architects?|bricks?|cement|interior)\b/i, research: ['civil-engineer'], advice: ['electrical-engineer'], answer: ['civil-engineer'] },
  { words: /\b(jobs?|resumes?|cv|careers?|hiring|interviews?|naukri)\b/i, research: ['recruitment-specialist'], advice: ['resume-tailor', 'ats-validator-architect'], answer: ['resume-tailor'] },
  { words: /\b(charts?|dashboards?|graphs?|statistics|analytics|reports?|metrics|kpis?)\b/i, research: ['analytics-reporter'], advice: ['statistician'], build: ['frontend-developer', 'data-visualization-engineer', 'ui-designer'], answer: ['analytics-reporter'] },
  { words: /\b(translat(e|es|ion|or)|languages?|bilingual|multilingual|dictionary)\b/i, research: ['language-translator'], advice: ['internationalization-engineer'], answer: ['language-translator'] },
  { words: /\b(ngo|charit(y|ies)|donations?|non-?profit|volunteers?|temple|mandir|community)\b/i, research: ['grant-writer'], advice: ['cultural-intelligence-strategist'], answer: ['grant-writer'] },
  { words: /\b(deliver(y|ies)|warehouses?|stock|inventory|logistics|suppliers?|shipping|farm(s|ers|ing)?|kheti)\b/i, research: ['supply-chain-strategist'], advice: ['operations-manager'], answer: ['supply-chain-strategist'] },
  { words: /\b(habits?|goals?|routines?|meditation|diary|journal|to-?dos?|tasks?|focus|pomodoro|reminders?|planner)\b/i, research: ['behavioral-nudge-engine'], advice: ['personal-growth-mentor'], answer: ['personal-growth-mentor'] },
  { words: /\b(music|songs?|sounds?|audio|podcasts?|gaan[ae]|playlist)\b/i, research: ['podcast-strategist'], advice: ['focus-music-architect'], answer: ['podcast-strategist'] },
  { words: /\b(history|histor(y|ic|ical)|museums?|heritage|itihaas)\b/i, research: ['historian'], advice: ['narratologist'], answer: ['historian'] },
  { words: /\b(stor(y|ies)|books|e-?books?|book ?(club|list|review|shop|store|summary)s?|novels?|poems?|authors?|kahani)\b/i, research: ['narratologist'], design: ['narrative-designer'], advice: ['book-co-author'], answer: ['book-co-author'] },
  { words: /\b(environment|solar|energy|carbon|climate|recycl(e|ing)|sustainab(le|ility))\b/i, research: ['esg-sustainability-officer'], answer: ['esg-sustainability-officer'] },
  { words: /\b(passwords?|login|sign-?in|privacy|encrypt(ed|ion)?|secrets?)\b/i, advice: ['identity-access-engineer'], review: ['application-security-engineer'], answer: ['security-architect'] },
  { words: /\b(chat ?bots?|artificial intelligence|machine learning|llms?|prompts?|ai (tools?|agents?|models?|apps?))\b/i, research: ['ai-engineer'], advice: ['prompt-engineer'], answer: ['ai-engineer'] },
  { words: /\b(servers?|apis?|backend|databases?|sql|django|flask|fastapi|express)\b/i, research: ['api-platform-engineer'], advice: ['database-optimizer'], build: ['backend-architect', 'technical-writer'], review: ['api-tester'], answer: ['backend-architect'] },
  { words: /\b(android|ios|iphone|kotlin|swift|flutter|react native)\b/i, research: ['app-store-optimizer'], advice: ['mobile-release-engineer'], build: ['mobile-app-builder', 'technical-writer'], answer: ['mobile-app-builder'] },
  { words: /\b(arduino|esp32|raspberry|sensors?|iot|firmware|microcontrollers?)\b/i, research: ['iot-fleet-engineer'], advice: ['electrical-engineer'], build: ['embedded-firmware-engineer', 'technical-writer'], answer: ['embedded-firmware-engineer'] },
  { words: /\b(blockchain|crypto|nfts?|solidity|web3|smart contracts?)\b/i, advice: ['zk-steward'], build: ['solidity-smart-contract-engineer', 'technical-writer'], review: ['blockchain-security-auditor'], answer: ['solidity-smart-contract-engineer'] },
  { words: /\b(marketing|brands?|branding|campaigns?|instagram|youtube|social media|followers|advert(s|ising)?|ads)\b/i, research: ['growth-hacker'], design: ['brand-guardian'], advice: ['brand-guardian', 'ad-creative-strategist'], answer: ['growth-hacker'] },
  { words: /\b(startups?|business|investors?|pricing|market|karobar|vyapaar)\b/i, research: ['business-strategist'], advice: ['pricing-analyst'], answer: ['business-strategist'] },
  { words: /\b(portfolios?|photograph(er|y)|artists?|designers?|freelancers?|gallery)\b/i, research: ['brand-guardian'], design: ['visual-storyteller'], advice: ['image-prompt-engineer'], answer: ['brand-guardian'] },
  { words: /\b(investments?|share (market|price)s?|shareholders?|mutual funds?|sip|trading)\b/i, research: ['investment-researcher'], review: ['financial-analyst'], answer: ['investment-researcher'] },
  { words: /\b(abroad|visas?|universit(y|ies)|colleges?|scholarships?)\b/i, research: ['study-abroad-advisor'], answer: ['study-abroad-advisor'] },
  { words: /\b(employees?|attendance|leave (application|balance|request)s?|hr|staff|shifts?|team members?)\b/i, research: ['hr-onboarding'], advice: ['operations-manager'], answer: ['organizational-psychologist'] },
  { words: /\b(videos?|streaming|reels?|shorts)\b/i, research: ['video-optimization-specialist'], advice: ['video-streaming-engineer'], answer: ['video-optimization-specialist'] },
  { words: /\b(newsletters?|e-?mails?)\b/i, advice: ['email-marketing-strategist'], answer: ['email-marketing-strategist'] },
  { words: /\b(pdfs?|documents?|certificates?|letters?)\b/i, advice: ['document-generator', 'pdf-engine-architect'], answer: ['document-generator'] },
  { words: /\b(virtual reality|augmented reality|vr|ar|3d)\b/i, research: ['xr-interface-architect'], build: ['frontend-developer', 'xr-immersive-developer', 'ui-designer'], answer: ['xr-immersive-developer'] },
  { words: /\b(elderly|old age|parents|grand(mother|father|parents)|care ?givers?)\b/i, research: ['aging-parent-care-companion'], answer: ['aging-parent-care-companion'] },
  { words: /\b(windows app|desktop app|tauri|electron)\b/i, build: ['desktop-app-engineer', 'technical-writer'], answer: ['desktop-app-engineer'] },
];

/** A logo or a poster is made by the people who design, not by those who write programs. */
const DESIGNERS: Places = {
  research: ['brand-guardian'], design: ['inclusive-visuals-specialist'], advice: ['image-prompt-engineer', 'persona-walkthrough-specialist'],
  build: ['ui-designer', 'whimsy-injector', 'ui-finish-gate-reviewer'],
};

/** How a job is called when the AI did not name it. */
const JOBS: Record<string, string> = {
  'seo-specialist': 'What search engines need to find it',
  'content-creator': 'Headlines and texts that fit',
  'section-508-accessibility-specialist': 'What makes it usable for everyone',
  'privacy-engineer': 'Which data must stay private',
  'software-architect': 'How the parts should fit together',
  'persona-walkthrough-specialist': 'Where a first visitor gets stuck',
  'application-security-engineer': 'Whether input can do harm',
  'code-reviewer': 'Mistakes in the code',
  'accessibility-auditor': 'Keyboard, labels and contrast',
  'reality-checker': 'Whether everything promised is there',
  'performance-benchmarker': 'What makes it slow',
};
const BUILD_JOBS = { browser: ['Writes the pages', 'Writes what the pages do', 'Writes the look'], code: ['Writes the program', 'Writes the guide', 'Writes the small parts'] };

const WRITES_CODE: ReadonlySet<string> = new Set(['engineering', 'game-development', 'gis', 'spatial-computing']);
const DRAWS_SCREENS: ReadonlySet<string> = new Set(['ui-designer', 'ux-architect', 'whimsy-injector', 'ui-finish-gate-reviewer', 'visual-storyteller']);

/** Whether this person can write the files of a project. The others advise the one who does. */
export const canBuild = (person: Specialist) => WRITES_CODE.has(person.section) || DRAWS_SCREENS.has(person.id);

export interface CrewBrief {
  deliverable: TeamDeliverable;
  tasks: CrewTask[];
  size: CrewSize;
  /** Everything that is known about the request, to find out its field. */
  about: string;
  /** Whose subject it is. */
  department?: SpecialistSection | null;
  /** Asked directly by the user, so this person always has a part. */
  person: Specialist | null;
}

export interface CrewWish { who: string; job?: string; question?: string; query?: string }
export interface CrewMember { task: CrewTask; person: Specialist; job: string; question?: string; query?: string }

const unique = <T,>(items: readonly T[]) => [...new Set(items)];

/** The people who know the fields of this request, the field that is named first in front. */
function expertsFor({ about, deliverable, department }: Pick<CrewBrief, 'about' | 'deliverable' | 'department'>): Record<CrewTask, string[]> {
  const fields = FIELDS.flatMap((field) => { const at = about.search(field.words); return at < 0 ? [] : [{ field, at }]; }).sort((a, b) => a.at - b.at);
  const of = (task: CrewTask) => unique(fields.flatMap(({ field }) => field[task] ?? []));
  // Whoever builds sits at a fixed place, so only one field may decide about that. Pages have three such places, programs two.
  const seats = runsInBrowser(deliverable) ? 3 : 2;
  const build = fields.find(({ field }) => field.build?.length === seats)?.field.build ?? [];
  const experts = { research: of('research'), design: of('design'), advice: of('advice'), review: of('review'), answer: of('answer'), build: [...build] };
  if (!department) return experts;
  if (deliverable === 'answer') {
    // The answer comes from the department, by somebody whose field it is if there is one.
    const inside = (id: string) => specialist(id)?.section === department;
    const people = peopleOf(department, rankSpecialists(about, SPECIALISTS.length)).map(({ id }) => id);
    experts.answer = unique([...experts.answer.filter(inside), ...people]);
    experts.research = unique([...experts.research, ...people.slice(1)]);
  } else if (department === 'design' && seats === 3) {
    for (const task of Object.keys(DESIGNERS) as CrewTask[]) experts[task] = unique([...DESIGNERS[task] ?? [], ...experts[task]]);
  }
  return experts;
}

export function placesFor(brief: Pick<CrewBrief, 'deliverable' | 'size' | 'person'>): Record<CrewTask, number> {
  const places = { ...PLACES[brief.size] };
  if (brief.deliverable === 'code') places.build = 2;
  if (brief.person) {
    if (canBuild(brief.person)) places.build = 1;
    else places.advice = Math.max(1, places.advice);
  }
  return places;
}

/** Who may take a place, best first. The jobs of the plan come first in the research, so experts take the last places there. */
function candidates(task: CrewTask, place: number, size: number, usual: readonly string[], experts: string[]): string[] {
  if (task === 'build') return [experts[place], usual[place], ...usual].filter(Boolean);
  const own = [...usual.slice(place), ...usual.slice(0, place)];
  const forExperts = task === 'research' ? place >= size - Math.floor(size / 2)
    : task === 'design' ? place === size - 1
      : place < Math.ceil(size / 2);
  return forExperts ? [...experts, ...own] : [...own, ...experts];
}

/** Gives every place to somebody, first to those who are wished for. Nobody gets two. */
export function composeCrew(brief: CrewBrief, wishes: Partial<Record<CrewTask, CrewWish[]>> = {}): CrewMember[] {
  const places = placesFor(brief);
  const experts = expertsFor(brief);
  const usual = USUAL[brief.deliverable];
  const used = new Set<string>();
  const seats = new Map<string, CrewMember>();
  const seat = (task: CrewTask, place: number, person: Specialist | null, wish: Partial<CrewWish> = {}): boolean => {
    if (!person || used.has(person.id) || (task === 'build' && !canBuild(person) && person.id !== 'technical-writer')) return false;
    used.add(person.id);
    seats.set(`${task}-${place}`, { task, person, job: wish.job || jobOf(brief, task, place, person), question: wish.question, query: wish.query });
    return true;
  };

  // Whoever knows the subject best writes the answer, so this place is given away before the others.
  const order = [...brief.tasks].sort((a, b) => Number(b === 'answer') - Number(a === 'answer'));

  if (brief.person) seat(brief.deliverable === 'answer' ? 'answer' : canBuild(brief.person) ? 'build' : 'advice', 0, brief.person);
  for (const task of order) {
    const open = (wishes[task] ?? []).slice(0, places[task] + 2);
    for (let place = 0; place < places[task]; place++) {
      if (seats.has(`${task}-${place}`)) continue;
      // Who does the first jobs is a matter of order. After that, the next usable wish moves up.
      const fixed = task === 'build' || (task === 'research' && place < 3);
      const wish = fixed ? open[place] : open.find((item, index) => (task !== 'research' || index >= 3) && !used.has(findPerson(item.who)?.id ?? ''));
      if (wish) seat(task, place, findPerson(wish.who), wish);
    }
  }
  for (const task of order) {
    for (let place = 0; place < places[task]; place++) {
      if (seats.has(`${task}-${place}`)) continue;
      candidates(task, place, places[task], usual[task] ?? [], experts[task]).some((id) => seat(task, place, specialist(id)));
    }
  }
  return brief.tasks.flatMap((task) => Array.from({ length: places[task] }, (_, place) => seats.get(`${task}-${place}`) ?? []).flat());
}

function jobOf(brief: CrewBrief, task: CrewTask, place: number, person: Specialist): string {
  const browser = runsInBrowser(brief.deliverable);
  if (task === 'design') return (browser ? DESIGN_ANGLES : ANSWER_ANGLES)[place]?.title ?? 'Another way';
  if (task === 'answer') return 'Writes the answer';
  if (task === 'build') return placesFor(brief).build === 1 ? 'Writes all files' : BUILD_JOBS[browser ? 'browser' : 'code'][place] ?? 'Writes files';
  return JOBS[person.id] ?? `Looks at it as ${person.role}`;
}

/** Models answer with the id, the name or the profession. */
function findPerson(who: string): Specialist | null {
  const plain = who.trim().toLowerCase();
  return specialist(plain) ?? specialistNamed(plain) ?? SPECIALISTS.find((person) => person.role.toLowerCase() === plain)
    ?? SPECIALISTS.find((person) => plain.startsWith(`${person.id} `) || plain.startsWith(`${person.id}:`)) ?? null;
}

// ── Short list ─────────────────────────────────────────

const COMMON = new Set(('about after also and any app are build can create each every first for from get gets has have how into its make makes new not one only other own page pages '
  + 'people person project see show shows site that the their them then they this tool use used user users using want web website what when where which who will with work works you your').split(' '));
const stem = (word: string) => word.replace(/ies$/, 'y').replace(/([^s])s$/, '$1').replace(/(.{4,})(ing|ed)$/, '$1');
const wordsOf = (value: string) => (value.toLowerCase().match(/[a-z][a-z-]{2,}/g) ?? []).filter((word) => !COMMON.has(word)).map(stem);

let index: Array<{ person: Specialist; words: Map<string, number> }> | null = null;
const rarity = new Map<string, number>();

function wordIndex() {
  if (index) return index;
  index = SPECIALISTS.map((person) => {
    const words = new Map<string, number>();
    for (const [value, weight] of [[SPECIALIST_RULES[person.id] ?? '', 1], [person.does, 2], [person.role, 4]] as const) {
      for (const word of wordsOf(value)) words.set(word, Math.max(words.get(word) ?? 0, weight));
    }
    return { person, words };
  });
  for (const { words } of index) for (const word of words.keys()) rarity.set(word, (rarity.get(word) ?? 0) + 1);
  return index;
}

/** The specialists whose profession has the most words in common with a request. */
export function rankSpecialists(about: string, limit: number): Specialist[] {
  const asked = unique(wordsOf(about));
  return wordIndex()
    .map(({ person, words }) => ({ person, score: asked.reduce((sum, word) => sum + (words.get(word) ?? 0) * Math.log(SPECIALISTS.length / (rarity.get(word) ?? SPECIALISTS.length)), 0) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.person);
}

/** Everybody the AI may choose from. The whole list would not fit into the request of a small model. */
export function shortList(brief: CrewBrief, limit = 48): Specialist[] {
  const experts = expertsFor(brief);
  const known = unique([...brief.tasks.flatMap((task) => experts[task]), ...brief.tasks.flatMap((task) => USUAL[brief.deliverable][task] ?? [])]).map(specialist);
  return unique([...known, ...rankSpecialists(brief.about, 24)]).filter((person): person is Specialist => person !== null && person !== brief.person).slice(0, limit);
}

// ── The AI's choice ────────────────────────────────────

const wishes = (max: number) => list(z.object({
  who: text(80),
  job: text(90).optional().catch(undefined),
  question: text(260).optional().catch(undefined),
  query: text(90).optional().catch(undefined),
}), max);

export const crewSchema = z.object({ research: wishes(7), design: wishes(4), advice: wishes(6), build: wishes(3), review: wishes(5), answer: wishes(2) });

export function crewPrompt(brief: CrewBrief, plan: { title: string; goal: string; request: string; requirements: TeamRequirement[]; research: TeamPlan['research'] }) {
  const places = placesFor(brief);
  const browser = runsInBrowser(brief.deliverable);
  const angles = browser ? DESIGN_ANGLES : ANSWER_ANGLES;
  const has = (task: CrewTask) => brief.tasks.includes(task) && places[task] > 0;
  const shape = (task: CrewTask) => `  "${task}": [{"who": "id", "job": "..."${task === 'research' ? ', "question": "...", "query": "..."' : ''}}]`;
  const what: Record<CrewTask, string> = {
    research: `research: ${places.research} people. The first ${Math.min(3, plan.research.length)} do the research jobs above, in that order. The others find out something from their own field that nobody above looks for. Give those a "question", and a "query" of 2 to 5 English words for a web search.`,
    design: `design: 3 people. Each works out a different ${browser ? 'design' : 'answer'}: ${angles.map((angle) => angle.title).join(', then ')}.`,
    advice: `advice: ${places.advice} people who tell the developer before the work begins what must not be missing in their field.`,
    build: browser ? 'build: 3 people who write code or design screens. The first writes the pages (HTML), the second what they do (JavaScript), the third the look (CSS).'
      : 'build: 2 people. The first writes the program, the second the guide.',
    review: `review: ${places.review} people who read the finished code and find mistakes, each in a different field.`,
    answer: 'answer: the one person who knows this subject best and writes the final answer.',
  };
  return {
    system: 'You are SUSI, and you call the specialists for a project. You pick the people whose knowledge makes this very project better, not the same ones every time. Reply with JSON only.',
    prompt: `PROJECT: ${plan.title}. ${plan.goal}
RESULT: ${brief.deliverable.replace('_', ' ')}
${ownWords(plan.request.slice(0, 1_500))}
REQUIREMENTS
${plan.requirements.map((item) => `- ${item.text}`).join('\n')}
${has('research') ? `\nRESEARCH JOBS\n${plan.research.slice(0, 3).map((job, at) => `${at + 1}. ${job.job}: ${job.question}`).join('\n')}\n` : ''}
SPECIALISTS
${shortList(brief).map((person) => `- ${person.id}: ${person.role}. ${person.does}.`).join('\n')}

Return this JSON:
{
${brief.tasks.filter(has).map(shape).join(',\n')}
}
${brief.tasks.filter(has).map((task) => `- ${what[task]}`).join('\n')}
- "who" is an id from the list. Nobody gets two places. Take people who know the subject before people who fit every project.
- "job" says in 3 to 9 words what this person does for this project, such as "Prices and pack sizes of a sweet shop".`,
  };
}

// ── Calling ────────────────────────────────────────────

const CALLED_FOR: Record<CrewTask, string> = {
  research: 'Called for the research', design: 'Called to plan it in different ways', advice: 'Called to advise LEX',
  build: 'Called to write the files', review: 'Called to check the finished code', answer: 'Called to write the answer',
};

/** The phase in which a task is done. An agent who works alone does everything in its own phase. */
export function phaseOfTask(state: Pick<TeamRunSnapshot, 'phases'>, task: CrewTask): TeamPhaseId | null {
  const { phase } = CREW_TASKS[task];
  if (state.phases.some((item) => item.id === phase)) return phase;
  return task === 'answer' && state.phases.length === 1 ? state.phases[0].id : null;
}

function openTasks(state: TeamRunSnapshot): CrewTask[] {
  const all: CrewTask[] = state.deliverable === 'answer' ? ['research', 'design', 'answer'] : ['research', 'design', 'advice', 'build', 'review'];
  return all.filter((task) => {
    const phase = phaseOfTask(state, task);
    return phase && state.phases.find((item) => item.id === phase)?.status !== 'done' && !state.helpers.some((helper) => helper.task === task);
  });
}

/** SUSI calls everybody who is still missing for the open parts of the work. */
export async function callCrew(ctx: Pick<PhaseContext, 'board' | 'ai' | 'signal'>, phase: TeamPhaseId): Promise<void> {
  const { board, signal } = ctx;
  const { state, notes } = board;
  const tasks = openTasks(state);
  if (!tasks.length || !state.deliverable) return;
  const large = notes.crew === 'large' || (notes.crew !== 'small' && Boolean(await ctx.ai.manyAnswers?.()));
  const brief: CrewBrief = {
    deliverable: state.deliverable, tasks, size: large ? 'large' : 'small', person: specialist(state.specialist), department: notes.department,
    about: [state.title, notes.goal, state.prompt.slice(0, 4_000), ...state.requirements.map((item) => item.text)].join('. '),
  };
  let picked: Partial<Record<CrewTask, CrewWish[]>> = {};
  if (large) {
    const progress = phase === 'plan' ? 60 : 4;
    board.work(phase, progress, 'Choosing the right specialists');
    try {
      picked = await ctx.ai.json({
        ...crewPrompt(brief, { title: state.title, goal: notes.goal, request: state.prompt, requirements: state.requirements, research: notes.research }),
        signal, temperature: 0.5, onWait: (reason) => board.work(phase, progress, reason),
      }, crewSchema);
    } catch (error) {
      if (signal.aborted) throw error;
      // The choice from the lists above is good enough to go on.
      board.log('SUSI', 'The AI could not choose the specialists, so SUSI took them from the own list.');
    }
  }
  const crew = composeCrew(brief, picked);
  const counters = new Map<CrewTask, number>();
  const helpers = crew.map(({ task, person, job, question, query }): TeamHelper => {
    const place = (counters.get(task) ?? 0) + 1;
    counters.set(task, place);
    // The plan has three research jobs. Everybody else brings a question of the own field.
    if (task === 'research' && place > notes.research.length) {
      notes.research.push({ job, question: question ?? `What does a project like this need, seen by a ${person.role}?`, query: query ?? `${state.title} ${person.role}`, sites: [] });
    }
    return {
      id: `${HELPER_ID[task]}-${place}`, name: person.name, role: person.role, specialist: person.id, task,
      agent: phaseOfTask(state, task) === CREW_TASKS[task].phase ? CREW_TASKS[task].agent : state.assignedAgent,
      job: task === 'research' ? notes.research[place - 1].job : job,
      status: 'waiting', progress: 0, activity: '', sources: [],
    };
  });
  board.addHelpers(helpers);
  for (const task of tasks) {
    const called = helpers.filter((helper) => helper.task === task).map((helper) => `${helper.name} (${helper.role})`);
    if (called.length) board.log('SUSI', `${CALLED_FOR[task]}: ${called.join(', ')}`);
  }
}
