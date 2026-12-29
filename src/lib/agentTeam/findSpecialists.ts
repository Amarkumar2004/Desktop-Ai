import { SPECIALIST_SECTIONS, SPECIALISTS, type Specialist } from '@/data/specialists';

/** Everyday words that stand in no job title, and who is meant by them. The best one comes first. */
export const EVERYDAY_WORDS: ReadonlyArray<readonly [words: string, ids: string]> = [
  ['website webpage html css', 'frontend-developer ui-designer ux-architect cms-developer senior-developer seo-specialist'],
  ['landing', 'frontend-developer ui-designer offer-lead-gen-strategist'],
  ['javascript typescript react nextjs vue angular', 'frontend-developer senior-developer'],
  ['java php node fullstack programmer software', 'senior-developer backend-architect software-architect'],
  ['python', 'backend-architect ai-engineer data-engineer'],
  ['sql mysql postgres', 'database-optimizer database-reliability-engineer data-engineer'],
  ['bug crash debug', 'senior-developer code-reviewer minimal-change-engineer'],
  ['ios swift flutter', 'mobile-app-builder mobile-release-engineer'],
  ['windows', 'desktop-app-engineer'],
  ['docker linux kubernetes hosting deploy', 'devops-automator platform-engineer infrastructure-maintainer'],
  ['github', 'git-workflow-master devops-automator'],
  ['hardware robot sensor raspberry', 'embedded-firmware-engineer iot-fleet-engineer electrical-engineer'],
  ['chatbot bot', 'ai-engineer prompt-engineer rag-pipeline-engineer voice-ai-integration-engineer'],
  ['slow speed', 'performance-benchmarker sre-site-reliability-engineer'],
  ['logo banner poster', 'brand-guardian ui-designer image-prompt-engineer'],
  ['color colour font', 'ui-designer brand-guardian'],
  ['photo camera', 'image-prompt-engineer inclusive-visuals-specialist'],
  ['animation cartoon', 'whimsy-injector technical-artist visual-storyteller'],
  ['gps location', 'gis-analyst web-gis-developer'],
  ['ecommerce shopify store', 'wordpress-shopping-cart-engineer cross-border-e-commerce-specialist payments-billing-engineer'],
  ['payment checkout upi', 'payments-billing-engineer'],
  ['invoice bill gst accounting accountant', 'bookkeeper-controller tax-strategist accounts-payable-agent payments-billing-engineer'],
  ['bank emi', 'loan-officer-assistant financial-analyst'],
  ['price', 'pricing-analyst'],
  ['stock shares', 'investment-researcher'],
  ['crypto', 'solidity-smart-contract-engineer blockchain-security-auditor'],
  ['startup investor funding', 'business-strategist chief-financial-officer growth-hacker product-manager'],
  ['presentation ppt powerpoint slides pitch', 'document-generator proposal-strategist visual-storyteller executive-summary-generator'],
  ['dashboard graph', 'data-visualization-engineer analytics-reporter'],
  ['spreadsheet csv', 'data-consolidation-agent sales-data-extraction-agent document-generator'],
  ['whatsapp telegram', 'social-media-strategist sales-outreach customer-service'],
  ['blog newsletter caption', 'content-creator seo-specialist multi-platform-publisher'],
  ['advertisement advertising', 'ad-creative-strategist ppc-campaign-strategist paid-social-strategist'],
  ['novel script', 'book-co-author narratologist narrative-designer'],
  ['news press', 'pr-communications-manager trend-researcher'],
  ['music song', 'focus-music-architect game-audio-engineer'],
  ['hindi english translation', 'language-translator internationalization-engineer'],
  ['teacher school education course', 'corporate-training-designer study-abroad-advisor'],
  ['student college university exam', 'study-abroad-advisor'],
  ['hiring interview job cv', 'recruitment-specialist resume-tailor hr-onboarding'],
  ['doctor patient clinic', 'clinical-evidence-agent healthcare-customer-service healthcare-innovation-strategist'],
  ['science culture', 'anthropologist statistician psychologist geographer historian'],
  ['history', 'historian'],
  ['psychology', 'psychologist organizational-psychologist'],
  ['geography', 'geographer'],
  ['statistics math', 'statistician'],
  ['motivation habit', 'personal-growth-mentor behavioral-nudge-engine'],
  ['family parents', 'aging-parent-care-companion'],
  ['climate environment', 'esg-sustainability-officer'],
  ['property house rent', 'real-estate-buyer-seller'],
  ['building construction', 'civil-engineer bim-gis-specialist'],
  ['travel tourism food', 'hospitality-guest-services'],
  ['transport logistics warehouse inventory factory', 'supply-chain-strategist operations-manager'],
  ['refund', 'retail-customer-returns support-responder'],
  ['calendar schedule', 'chief-of-staff meeting-notes-specialist'],
  ['agile scrum kanban', 'sprint-prioritizer senior-project-manager jira-workflow-steward'],
  ['hacking virus malware', 'penetration-tester incident-responder threat-detection-engineer'],
  ['gdpr cookie', 'data-privacy-officer privacy-engineer'],
  ['agreement court', 'legal-document-review legal-client-intake'],
];

/** People also say these words, but they tell nothing about the profession: "a tax expert". */
const FILLERS = new Set(['a', 'an', 'the', 'my', 'for', 'of', 'and', 'expert', 'specialist', 'agent', 'professional', 'person']);

/** Letters of every alphabet count, so that a search in Hindi does not look like an empty one. */
const words = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^\p{L}\p{M}\p{N}+#]+/u).filter(Boolean);

const meant = new Map<string, Array<{ word: string; place: number }>>();
for (const [list, ids] of EVERYDAY_WORDS) {
  ids.split(' ').forEach((id, place) => meant.set(id, [...meant.get(id) ?? [], ...list.split(' ').map((word) => ({ word, place }))]));
}

const INDEX = SPECIALISTS.map((person) => ({
  person,
  name: words(person.name),
  role: words(person.role),
  rest: words(`${person.does} ${SPECIALIST_SECTIONS[person.section]}`),
  meant: meant.get(person.id) ?? [],
}));

/** Points for one word: whole words count more than beginnings, and the name and the profession more than the rest. */
function fit({ name, role, rest, meant: known }: (typeof INDEX)[number], word: string): number {
  const begins = (list: string[]) => list.some((item) => item.startsWith(word));
  if (name.includes(word)) return 9;
  if (role.includes(word)) return 8;
  const exact = known.find((item) => item.word === word);
  if (exact) return 7 - exact.place / 10;
  if (rest.includes(word)) return 6;
  if (begins(name)) return 5;
  if (begins(role)) return 4;
  return known.some((item) => item.word.startsWith(word)) ? 2 : begins(rest) ? 1 : 0;
}

/** Finds people by name, profession or what they do. Every word of the search has to fit, the best matches come first, and the more general profession before the special one. */
export function findSpecialists(search: string): Specialist[] {
  const wanted = words(search);
  if (!wanted.length) return [...SPECIALISTS];
  return INDEX.flatMap((entry) => {
    const points = wanted.map((word) => fit(entry, word));
    return points.some((found, index) => !found && !FILLERS.has(wanted[index])) ? [] : [{ person: entry.person, points: points.reduce((sum, item) => sum + item, 0) }];
  }).sort((a, b) => b.points - a.points || a.person.role.length - b.person.role.length).map(({ person }) => person);
}
