/**
 * Country Detection and Geographic Mapping Module
 *
 * Provides accurate ISO 3166-1 alpha-2 and alpha-3 identification for news articles,
 * projected coordinates on the Natural Earth 800x390 SVG map, and robust keyword
 * and boundary-safe regex matching that avoids false positives.
 */

import { COUNTRIES } from '@/data/countries';

export interface CountryData {
  code: string; // ISO 3166-1 alpha-2 (e.g. 'IN')
  code3: string; // ISO 3166-1 alpha-3 (e.g. 'IND')
  name: string; // Official common name (e.g. 'India')
  flag: string; // Unicode flag emoji (e.g. '🇮🇳')
  x: number; // Projected x coordinate on 800x390 Natural Earth map
  y: number; // Projected y coordinate on 800x390 Natural Earth map
  aliases: string[]; // Demonyms, key cities and leaders, as headlines write them
}

export interface DetectedCountry extends CountryData {
  matchedKeywords: string[];
}

export interface CountryHighlight {
  code: string;
  code3: string;
  name: string;
  flag: string;
  x: number;
  y: number;
  articleCount: number;
  hasNewArticles: boolean;
  recentHeadlines: string[];
}

export interface CountryHotspotColor {
  primary: string;
  glow: string;
  border: string;
  badgeBg: string;
  badgeText: string;
}

/**
 * Predefined accessible color palette for global news hotspot markers.
 * Required:
 * - India: saffron/orange
 * - United States: electric blue
 * - United Kingdom: purple
 * - Japan: red/pink
 * - Other countries: deterministic colors from predefined accessible palette.
 */
export const COUNTRY_HOTSPOT_COLORS: Record<string, CountryHotspotColor> = {
  IN: {
    primary: '#F97316', // Saffron / Orange
    glow: 'rgba(249, 115, 22, 0.45)',
    border: '#FB923C',
    badgeBg: '#431407',
    badgeText: '#FFEDD5',
  },
  US: {
    primary: '#0284C7', // Electric Blue
    glow: 'rgba(2, 132, 199, 0.45)',
    border: '#38BDF8',
    badgeBg: '#082F49',
    badgeText: '#E0F2FE',
  },
  GB: {
    primary: '#8B5CF6', // Purple
    glow: 'rgba(139, 92, 246, 0.45)',
    border: '#A78BFA',
    badgeBg: '#2E1065',
    badgeText: '#EDE9FE',
  },
  JP: {
    primary: '#F43F5E', // Red / Pink
    glow: 'rgba(244, 63, 94, 0.45)',
    border: '#FB7185',
    badgeBg: '#4C0519',
    badgeText: '#FFE4E6',
  },
  CN: {
    primary: '#DC2626', // Crimson Red
    glow: 'rgba(220, 38, 38, 0.45)',
    border: '#F87171',
    badgeBg: '#450A0A',
    badgeText: '#FEE2E2',
  },
  DE: {
    primary: '#10B981', // Emerald Green
    glow: 'rgba(16, 185, 129, 0.45)',
    border: '#34D399',
    badgeBg: '#064E3B',
    badgeText: '#D1FAE5',
  },
  FR: {
    primary: '#06B6D4', // Cyan
    glow: 'rgba(6, 182, 212, 0.45)',
    border: '#22D3EE',
    badgeBg: '#164E63',
    badgeText: '#CFFAFE',
  },
  AU: {
    primary: '#14B8A6', // Teal
    glow: 'rgba(20, 184, 166, 0.45)',
    border: '#2DD4BF',
    badgeBg: '#134E4A',
    badgeText: '#CCFBF1',
  },
  CA: {
    primary: '#EF4444', // Scarlet
    glow: 'rgba(239, 68, 68, 0.45)',
    border: '#FCA5A5',
    badgeBg: '#450A0A',
    badgeText: '#FEE2E2',
  },
  BR: {
    primary: '#16A34A', // Leaf Green
    glow: 'rgba(22, 163, 74, 0.45)',
    border: '#4ADE80',
    badgeBg: '#052E16',
    badgeText: '#DCFCE7',
  },
};

const DETERMINISTIC_PALETTE: CountryHotspotColor[] = [
  { primary: '#06B6D4', glow: 'rgba(6, 182, 212, 0.45)', border: '#22D3EE', badgeBg: '#164E63', badgeText: '#CFFAFE' }, // Cyan
  { primary: '#10B981', glow: 'rgba(16, 185, 129, 0.45)', border: '#34D399', badgeBg: '#064E3B', badgeText: '#D1FAE5' }, // Emerald
  { primary: '#EC4899', glow: 'rgba(236, 72, 153, 0.45)', border: '#F472B6', badgeBg: '#500724', badgeText: '#FCE7F3' }, // Pink
  { primary: '#6366F1', glow: 'rgba(99, 102, 241, 0.45)', border: '#818CF8', badgeBg: '#1E1B4B', badgeText: '#E0E7FF' }, // Indigo
  { primary: '#EAB308', glow: 'rgba(234, 179, 8, 0.45)', border: '#FACC15', badgeBg: '#422006', badgeText: '#FEF08A' },  // Amber/Gold
  { primary: '#14B8A6', glow: 'rgba(20, 184, 166, 0.45)', border: '#2DD4BF', badgeBg: '#134E4A', badgeText: '#CCFBF1' }, // Teal
  { primary: '#A855F7', glow: 'rgba(168, 85, 247, 0.45)', border: '#C084FC', badgeBg: '#3B0764', badgeText: '#F3E8FF' }, // Violet
  { primary: '#F97316', glow: 'rgba(249, 115, 22, 0.45)', border: '#FB923C', badgeBg: '#431407', badgeText: '#FFEDD5' }, // Orange
];

/**
 * Returns a deterministic, visually pleasing, accessible color set for any country code.
 */
export function getCountryHotspotColor(countryCode: string | null | undefined): CountryHotspotColor {
  const code = (countryCode || '').trim().toUpperCase();
  if (COUNTRY_HOTSPOT_COLORS[code]) {
    return COUNTRY_HOTSPOT_COLORS[code];
  }
  if (!code) {
    return DETERMINISTIC_PALETTE[0];
  }
  let hash = 0;
  for (let i = 0; i < code.length; i++) {
    hash = (hash << 5) - hash + code.charCodeAt(i);
    hash |= 0;
  }
  const index = Math.abs(hash) % DETERMINISTIC_PALETTE.length;
  return DETERMINISTIC_PALETTE[index];
}

/** Width and height of the world map in WORLD_MAP_PATH. */
export const MAP_WIDTH = 800;
export const MAP_HEIGHT = 390;

/** Turns a place on earth into a point on the world map. The map is cut at 170° West. */
export function projectToMap(longitude: number, latitude: number): { x: number; y: number } {
  const x = (((longitude + 170 + 360) % 360) * MAP_WIDTH) / 350;
  // Two islands lie in the ten degrees that the map leaves out. They sit at its edge.
  return { x: Math.min(MAP_WIDTH - 5, Math.max(5, x)), y: 234.79 - 2.67605 * latitude };
}

/** All countries by their ISO code, with their place on the world map. */
export const COUNTRY_REGISTRY: Record<string, CountryData> = Object.fromEntries(
  COUNTRIES.map(([code, code3, name, longitude, latitude, words]) => [code, {
    code,
    code3,
    name,
    // A flag emoji is the ISO code in the "regional indicator" letters.
    flag: String.fromCodePoint(...[...code].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65)),
    ...projectToMap(longitude, latitude),
    aliases: words ? words.split('|') : [],
  }]),
);

/** Contain a country's name but mean something else: seas, continents, newspapers and people. */
const OTHER_MEANINGS = [
  'Indian Ocean', 'West Indian', 'South China Sea', 'East China Sea', 'Sea of Japan', 'Gulf of Mexico', 'American Samoa',
  ...['Latin', 'South', 'Central', 'North'].flatMap((part) => [`${part} America`, `${part} American`, `${part} Americans`]),
  'Times of India', 'Hindustan Times', 'India Today', 'Indian Express', 'India TV', 'South China Morning Post', 'China Daily',
  'Japan Times', 'Korea Times', 'Korea Herald', 'Jerusalem Post', 'Times of Israel', 'Moscow Times', 'Kyiv Independent', 'Kyiv Post',
  'Washington Post', 'New York Times', 'New York Post', 'Wall Street Journal',
  'Denzel Washington', 'Paris Hilton', 'Sydney Sweeney', 'Cuba Gooding', 'Israel Adesanya', 'Guinea Pig', 'Guinea Pigs',
];

/** Finds the country for a word in a headline. An empty text stands for the other meanings. */
const COUNTRY_OF_WORD = new Map<string, string>([
  ...OTHER_MEANINGS.map((phrase): [string, string] => [phrase, '']),
  ...Object.values(COUNTRY_REGISTRY).flatMap(({ code, name, aliases }) => [name, ...aliases].map((word): [string, string] => [word, code])),
].flatMap(([word, code]): Array<[string, string]> => [[word, code], [word.toUpperCase(), code]]));

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * All words in one expression, the longest first, so that "South Sudan" is not also "Sudan".
 * Only words as they are written or in capitals count: "polish", "turkey" and "china" are no countries.
 */
const COUNTRY_WORDS = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${[...COUNTRY_OF_WORD.keys()].sort((a, b) => b.length - a.length).map(escapeRegex).join('|')})(?![\\p{L}\\p{N}])`,
  'gu',
);

/**
 * Contextual disambiguation guards for words that may refer to persons, US states,
 * foods, or rivers rather than sovereign countries.
 */
export function isAmbiguousFalsePositive(code: string, matchedWord: string, fullText: string): boolean {
  const lower = fullText.toLowerCase();

  // GE: Georgia (Caucasus country vs US state of Georgia)
  if (code === 'GE') {
    // If text contains strong US state / US politics signals, it's the US state
    if (/\b(?:atlanta|savannah|athens|kemp|warnock|us state|georgia state|georgia tech|bulldogs|southern|georgia voters?|georgia election|georgia senate|fani willis)\b/i.test(lower)) {
      return true;
    }
    // Require sovereign country context when only the bare word "georgia" is present
    const hasSovereignContext = /\b(?:tbilisi|caucasus|black sea|south ossetia|abkhazia|former soviet|country of georgia|nation of georgia|georgian president|georgian prime minister|georgian parliament|zourabichvili|kobakhidze)\b/i.test(lower);
    if (!hasSovereignContext && /\b(?:senate|senator|governor|gop|democrat|ballot|voter|trump|biden)\b/i.test(lower)) {
      return true;
    }
  }

  // JO: Jordan (Middle East kingdom vs person name Jordan)
  if (code === 'JO') {
    // Common person names (athlete, coach, actor, public figures)
    if (/\b(?:michael (?:b\.? )?jordan|air jordan|jordan belfort|jim jordan|jordan henderson|jordan poole|jordan peterson|deandre jordan|jordan love|jordan pickford|actor jordan|coach jordan|montell jordan)\b/i.test(lower)) {
      return true;
    }
    // Person name pattern: "Firstname Jordan" or "Jordan Lastname" without Middle East sovereign signals
    const hasSovereignContext = /\b(?:amman|king abdullah|hashemite|middle east|west bank|border with syria|kingdom of jordan|jordanian government|jordanian army|jordanian)\b/i.test(lower);
    if (!hasSovereignContext && /\b(?:said jordan|jordan said|mr\.? jordan|coach jordan|guard jordan|quarterback jordan)\b/i.test(lower)) {
      return true;
    }
  }

  // TD: Chad (Sahel country vs person name or slang)
  if (code === 'TD') {
    const hasSovereignContext = /\b(?:n'djamena|ndjamena|sahel|lake chad|chadian|central africa|republic of chad|president of chad|deby|debym)\b/i.test(lower);
    if (!hasSovereignContext) {
      return true; // Disqualify Chad unless sovereign context is explicitly present
    }
  }

  // TR: Turkey / Türkiye (Sovereign nation vs bird/food)
  if (code === 'TR') {
    if (/\b(?:wild turkey|roast turkey|thanksgiving turkey|turkey sandwich|turkey dinner|cook(?:ing)? (?:a )?turkey|turkey breast|smoked turkey|turkey bowl)\b/i.test(lower)) {
      return true;
    }
  }

  // NE: Niger (Sahel country vs Nigerian state / Niger River)
  if (code === 'NE') {
    if (/\b(?:niger delta|niger river|niger state)\b/i.test(lower)) {
      return true;
    }
    const hasSovereignContext = /\b(?:niamey|sahel|republic of niger|nigerien|niger's junta|tchiani|general tchiani)\b/i.test(lower);
    if (!hasSovereignContext && /\b(?:nigeria|nigerian)\b/i.test(lower)) {
      return true;
    }
  }

  return false;
}

/**
 * Normalizes a country name or code string to a registered CountryData item.
 */
export function normalizeCountryCode(input: string | undefined | null): CountryData | null {
  if (!input) return null;
  const clean = input.trim();
  if (!clean) return null;

  // Exact ISO alpha-2 check
  const upper = clean.toUpperCase();
  if (COUNTRY_REGISTRY[upper]) {
    return COUNTRY_REGISTRY[upper];
  }

  // Exact ISO alpha-3 check
  for (const country of Object.values(COUNTRY_REGISTRY)) {
    if (country.code3 === upper) {
      return country;
    }
  }

  // Common name / alias check
  const lower = clean.toLowerCase();
  for (const country of Object.values(COUNTRY_REGISTRY)) {
    if ([country.name, ...country.aliases].some((word) => word.toLowerCase() === lower)) return country;
  }

  return null;
}

/**
 * Identifies explicit countries mentioned in an article title or description, in the order of the text.
 * Applies disambiguation guards for ambiguous words (Georgia, Jordan, Chad, Turkey, Niger).
 */
export function extractCountriesFromText(text: string | undefined | null): DetectedCountry[] {
  if (!text || typeof text !== 'string') return [];

  const matchedCountries = new Map<string, DetectedCountry>();
  for (const [word] of text.matchAll(COUNTRY_WORDS)) {
    const country = COUNTRY_REGISTRY[COUNTRY_OF_WORD.get(word) ?? ''];
    if (!country || isAmbiguousFalsePositive(country.code, word, text)) continue;
    const matched = matchedCountries.get(country.code);
    if (!matched) matchedCountries.set(country.code, { ...country, matchedKeywords: [word] });
    else if (!matched.matchedKeywords.includes(word)) matched.matchedKeywords.push(word);
  }
  return Array.from(matchedCountries.values());
}

export interface ArticleCountryDetectionInput {
  title?: string;
  summary?: string;
  description?: string;
  sourceCountry?: string; // Publisher location: strictly info, NEVER sole inference
  publisherCountry?: string; // Alias for sourceCountry
}

/**
 * Multi-field country association:
 * Inspects title first (primary weight), then summary/description if title has no country.
 * When evidence is insufficient, returns [] (Global / Unassigned) rather than inventing a country.
 * Never assigns a country solely based on publisher/sourceCountry.
 */
export function extractCountriesFromArticle(
  input: ArticleCountryDetectionInput | string | null | undefined
): DetectedCountry[] {
  if (!input) return [];

  const title = typeof input === 'string' ? input : (input.title || '');
  const summary = typeof input === 'string' ? '' : (input.summary || input.description || '');

  // 1. Primary check: title
  const titleMatches = extractCountriesFromText(title);
  if (titleMatches.length > 0) {
    return titleMatches;
  }

  // 2. Secondary check: summary/description
  if (summary && summary.trim().length > 0) {
    const summaryMatches = extractCountriesFromText(summary);
    if (summaryMatches.length > 0) {
      return summaryMatches;
    }
  }

  // 3. Insufficient evidence -> Global / Unassigned
  return [];
}

export interface ArticleWithCountries {
  id?: string;
  url?: string;
  title?: string;
  isNew?: boolean;
  countries: {
    code: string;
    code3?: string;
    name?: string;
    flag?: string;
  }[];
}

/**
 * Computes geographic news hotspot highlights strictly from actual country-mapped articles.
 *
 * Rules:
 * 1. An article only contributes to a country hotspot if its country is present in article.countries.
 * 2. If a country has zero mapped articles in the dataset, NO hotspot is created for it.
 * 3. An empty news dataset produces zero country hotspots ([]).
 * 4. Datacenter nodes are network infrastructure and are NEVER counted or included here.
 * 5. Publisher location/sourceCountry alone is never used to infer a hotspot.
 */
export function computeCountryHighlights(articles: ArticleWithCountries[]): CountryHighlight[] {
  if (!Array.isArray(articles) || articles.length === 0) {
    return [];
  }

  const countryMap = new Map<string, { count: number; headlines: string[]; hasNew: boolean }>();

  for (const art of articles) {
    if (!art.countries || !Array.isArray(art.countries)) continue;

    // Deduplicate multiple mentions of the same country within a single article
    const seenInArticle = new Set<string>();

    for (const c of art.countries) {
      if (!c.code) continue;
      const upperCode = c.code.toUpperCase();
      if (seenInArticle.has(upperCode)) continue;
      seenInArticle.add(upperCode);

      const entry = countryMap.get(upperCode) || { count: 0, headlines: [], hasNew: false };
      entry.count += 1;
      if (art.title && entry.headlines.length < 3) {
        entry.headlines.push(art.title);
      }
      if (art.isNew) {
        entry.hasNew = true;
      }
      countryMap.set(upperCode, entry);
    }
  }

  const highlights: CountryHighlight[] = [];
  for (const [code, info] of countryMap.entries()) {
    if (info.count <= 0) continue;
    const reg = COUNTRY_REGISTRY[code];
    if (
      reg &&
      typeof reg.x === 'number' &&
      typeof reg.y === 'number' &&
      !isNaN(reg.x) &&
      !isNaN(reg.y) &&
      reg.x > 0 &&
      reg.y > 0
    ) {
      highlights.push({
        code: reg.code,
        code3: reg.code3,
        name: reg.name,
        flag: reg.flag,
        x: reg.x,
        y: reg.y,
        articleCount: info.count,
        hasNewArticles: info.hasNew,
        recentHeadlines: info.headlines,
      });
    }
  }

  // Sort by highest article count
  highlights.sort((a, b) => b.articleCount - a.articleCount);
  return highlights;
}

/** Two countries that the same story is about. */
export interface CountryLink {
  from: string;
  to: string;
  storyCount: number;
  headlines: string[];
}

/**
 * Finds which countries belong together: a story about several countries links the first one it names
 * with each of the others. The pairs with the most stories come first.
 */
export function computeCountryLinks(articles: ArticleWithCountries[]): CountryLink[] {
  const links = new Map<string, CountryLink>();
  for (const { title, countries } of articles) {
    const [first, ...others] = [...new Set((countries ?? []).map(({ code }) => code?.toUpperCase()))].filter((code) => COUNTRY_REGISTRY[code]);
    for (const other of others) {
      const [from, to] = [first, other].sort();
      const link = links.get(`${from}-${to}`) ?? { from, to, storyCount: 0, headlines: [] };
      link.storyCount += 1;
      if (title && link.headlines.length < 3) link.headlines.push(title);
      links.set(`${from}-${to}`, link);
    }
  }
  return [...links.values()].sort((a, b) => b.storyCount - a.storyCount);
}

export interface PositionedCountryHighlight extends CountryHighlight {
  dx: number;
  dy: number;
  isDisplaced: boolean;
}

/**
 * Gives every pin a free place. The country with the most stories keeps its true place, the others move to the
 * nearest free one. The true coordinates (x, y) stay as they are, the shift is in (dx, dy).
 * No two pins of the given width cover each other. A pin is a third higher than wide.
 */
export function resolveHotspotCollisions(
  hotspots: CountryHighlight[],
  collisionThreshold = 26
): PositionedCountryHighlight[] {
  const placed: PositionedCountryHighlight[] = [];
  const isFree = (x: number, y: number) => placed.every((pin) =>
    Math.abs(pin.x + pin.dx - x) >= collisionThreshold || Math.abs(pin.y + pin.dy - y) >= collisionThreshold * 1.33);

  for (const spot of [...(hotspots ?? [])].sort((a, b) => b.articleCount - a.articleCount || a.code.localeCompare(b.code))) {
    let shift = { dx: 0, dy: 0 };
    search: for (let radius = 0; radius < MAP_WIDTH; radius += collisionThreshold / 6) {
      const directions = radius === 0 ? 1 : 24;
      for (let step = 0; step < directions; step++) {
        const angle = (2 * Math.PI * step) / directions - Math.PI / 2;
        const x = Math.max(12, Math.min(MAP_WIDTH - 12, spot.x + radius * Math.cos(angle)));
        const y = Math.max(25, Math.min(MAP_HEIGHT - 25, spot.y + radius * Math.sin(angle)));
        if (!isFree(x, y)) continue;
        shift = { dx: x - spot.x, dy: y - spot.y };
        break search;
      }
    }
    placed.push({ ...spot, ...shift, isDisplaced: Math.hypot(shift.dx, shift.dy) > 2 });
  }
  return placed;
}

export type NewsCategory = 'All' | 'Technology' | 'Politics' | 'Finance' | 'Science' | 'World';

/**
 * Deterministically classifies an article into a top-level category
 * based on headline and summary text. No fake or fabricated categories.
 */
export function classifyArticleCategory(title: string, summary?: string): NewsCategory {
  const cleanSummary = (summary || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .toLowerCase();
  const cleanTitle = (title || '').toLowerCase();
  const text = `${cleanTitle} ${cleanSummary}`;

  // 1. Politics, Defense, Governance & Law (high priority for ministers, military, elections)
  if (
    /\b(?:election|electoral|voter|voting|ballot|poll|parliament|congress|senate|minister|ministry|president|prime minister|chief minister|diplomat|treaty|bill|legislation|military|defense|pentagon|war|ceasefire|sanctions|court|judge|protest|government|regime|junta|iaf|army|navy|air force|air chief|marshal|impeachment|opposition|bjp|yogi|kharge|modi|gandhi|rahul|adityanath|biden|trump|putin|zelensky|netanyahu|un mission|envoy|ambassador|sovereignty)\b/i.test(
      text
    )
  ) {
    return 'Politics';
  }

  // 2. Finance, Economy, Business & Markets
  if (
    /\b(?:economy|economic|market|stock|shares|inflation|bank|banking|gdp|trade|tariff|fed|federal reserve|investor|revenue|profit|imf|interest rate|currency|bonds|wall street|rupee|dollar|quarterly|q1|q2|q3|q4|earnings|box office|commercial|cost of living|fiscal)\b/i.test(
      text
    )
  ) {
    return 'Finance';
  }

  // 3. Science, Space, Astronomy, Climate, Health & Environment
  if (
    /\b(?:science|scientist|climate|carbon|physics|biology|cancer|medical|vaccine|disease|virus|health|astronomy|nasa|planet|mars|meteorite|telescope|exoplanet|space|satellite|fossil|species|ebola|epidemic|laboratory|isro)\b/i.test(
      text
    )
  ) {
    return 'Science';
  }

  // 4. Technology, AI & Computing (excluding search syndicators like google)
  if (
    /\b(?:artificial intelligence|genai|generative ai|robotics?|semiconductors?|microchip|chips?|software|cybersecurity|cyberattack|cyber|quantum computing|algorithm|openai|chatgpt|deepmind|hardware|gadget|cryptocurrency|crypto|blockchain|smartphones?|iphone|android|telecom|supercomputer|nvidia)\b/i.test(
      text
    ) ||
    /\b(?:tech|computing)\b/i.test(cleanTitle) ||
    /\bAI\b/.test(title)
  ) {
    return 'Technology';
  }

  return 'World';
}


/**
 * Format GDELT seendate or ISO date to relative time ("12m ago", "1h ago")
 */
export function formatTimeAgo(seendateStr: string): string {
  try {
    let date: Date;
    if (/^\d{8}T\d{6}Z$/.test(seendateStr)) {
      const year = parseInt(seendateStr.substring(0, 4), 10);
      const month = parseInt(seendateStr.substring(4, 6), 10) - 1;
      const day = parseInt(seendateStr.substring(6, 8), 10);
      const hour = parseInt(seendateStr.substring(9, 11), 10);
      const min = parseInt(seendateStr.substring(11, 13), 10);
      const sec = parseInt(seendateStr.substring(13, 15), 10);
      date = new Date(Date.UTC(year, month, day, hour, min, sec));
    } else {
      date = new Date(seendateStr);
    }

    if (isNaN(date.getTime())) return 'Recently';

    const now = Date.now();
    const diffMs = Math.max(0, now - date.getTime());
    const diffMins = Math.floor(diffMs / 60000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    return `${diffDays}d ago`;
  } catch {
    return 'Recently';
  }
}

