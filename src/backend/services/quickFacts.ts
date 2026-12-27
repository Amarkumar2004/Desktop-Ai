/**
 * Facts for a spoken answer, found within a few seconds: weather, news and an encyclopedia.
 * All sources are fixed, public and need no key. What they return is information, never an instruction.
 */
import { parseRssXml } from '@/app/api/news/route';

export type FactKind = 'weather' | 'news' | 'knowledge';
export type FactAnswer = { found: true; facts: string; source: string } | { found: false; reason: string };

const TIME_LIMIT_MS = 7_000;

async function read(url: string, signal?: AbortSignal): Promise<Response> {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'SUSI-AI-Research/1.0' },
    signal: AbortSignal.any([AbortSignal.timeout(TIME_LIMIT_MS), ...(signal ? [signal] : [])]),
    redirect: 'error',
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

const json = async <T>(url: string, signal?: AbortSignal) => await (await read(url, signal)).json() as T;

/** The weather codes of the World Meteorological Organization, in groups. */
const SKY: Array<[upTo: number, words: string]> = [
  [0, 'clear sky'], [2, 'partly cloudy'], [3, 'cloudy'], [48, 'fog'], [57, 'drizzle'], [67, 'rain'],
  [77, 'snow'], [82, 'rain showers'], [86, 'snow showers'], [99, 'thunderstorm'],
];
const sky = (code: number | undefined) => SKY.find(([upTo]) => (code ?? 100) <= upTo)?.[1] ?? 'unknown sky';
const round = (value: number | undefined) => value === undefined ? '?' : String(Math.round(value));

interface Place { name: string; admin1?: string; country?: string; latitude: number; longitude: number }
interface Forecast {
  current?: { temperature_2m?: number; apparent_temperature?: number; relative_humidity_2m?: number; weather_code?: number; wind_speed_10m?: number };
  daily?: { temperature_2m_max?: number[]; temperature_2m_min?: number[]; precipitation_probability_max?: number[]; weather_code?: number[] };
}

async function weather(place: string, signal?: AbortSignal): Promise<FactAnswer> {
  const { results } = await json<{ results?: Place[] }>(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place)}&count=1&language=en&format=json`, signal);
  const spot = results?.[0];
  if (!spot) return { found: false, reason: `No place called "${place}" was found. Ask the user for the nearest city.` };
  const { current, daily } = await json<Forecast>(
    `https://api.open-meteo.com/v1/forecast?latitude=${spot.latitude}&longitude=${spot.longitude}`
    + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m'
    + '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&timezone=auto&forecast_days=3', signal);
  if (!current) return { found: false, reason: 'The weather service gave no answer.' };
  const day = (name: string, index: number) => daily?.temperature_2m_max?.[index] === undefined ? '' :
    ` ${name}: ${sky(daily.weather_code?.[index])}, ${round(daily.temperature_2m_min?.[index])} to ${round(daily.temperature_2m_max[index])} °C, chance of rain ${round(daily.precipitation_probability_max?.[index])} %.`;
  return {
    found: true,
    source: 'Open-Meteo.com',
    facts: `Weather in ${[spot.name, spot.admin1, spot.country].filter(Boolean).join(', ')}. Now: ${sky(current.weather_code)}, ${round(current.temperature_2m)} °C, `
      + `feels like ${round(current.apparent_temperature)} °C, humidity ${round(current.relative_humidity_2m)} %, wind ${round(current.wind_speed_10m)} km/h.`
      + day('Today', 0) + day('Tomorrow', 1) + day('The day after', 2),
  };
}

async function news(subject: string, signal?: AbortSignal): Promise<FactAnswer> {
  const latest = !subject || /^(?:latest|today|top|india)(?: news)?$/i.test(subject);
  const url = latest
    ? 'https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en'
    : `https://news.google.com/rss/search?q=${encodeURIComponent(`${subject} when:7d`)}&hl=en-IN&gl=IN&ceid=IN:en`;
  const items = parseRssXml(await (await read(url, signal)).text()).slice(0, 6);
  if (!items.length) return { found: false, reason: `There was no news about "${subject}" in the last seven days.` };
  return {
    found: true,
    source: 'Google News',
    facts: `Headlines ${latest ? 'right now' : `about ${subject}`}:\n${items.map(({ title, source, pubDate }) => {
      const at = Date.parse(pubDate);
      const hours = Math.max(0, Math.round((Date.now() - at) / 3_600_000));
      const age = Number.isNaN(at) ? '' : hours < 48 ? `, ${hours} hours ago` : `, ${Math.round(hours / 24)} days ago`;
      return `- ${title.slice(0, 220)}${source && !title.includes(source) ? ` (${source}${age})` : age ? ` (${age.slice(2)})` : ''}`;
    }).join('\n')}`,
  };
}

interface WikiPage { title: string; index: number; extract?: string }

async function knowledge(term: string, signal?: AbortSignal): Promise<FactAnswer> {
  // Hindi words find more in the Hindi edition.
  const edition = /\p{Script=Devanagari}/u.test(term) ? 'hi' : 'en';
  const { query } = await json<{ query?: { pages?: Record<string, WikiPage> } }>(
    `https://${edition}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(term)}&gsrlimit=3`
    + '&prop=extracts&exintro=1&explaintext=1&exchars=900&exlimit=3&format=json', signal);
  const pages = Object.values(query?.pages ?? {}).filter((page) => page.extract?.trim()).sort((a, b) => a.index - b.index);
  if (!pages.length) return { found: false, reason: `Nothing was found about "${term}".` };
  return {
    found: true,
    source: 'Wikipedia',
    facts: pages.map((page) => `${page.title}: ${page.extract!.replace(/\s+/g, ' ').trim()}`).join('\n\n'),
  };
}

export async function findFact(kind: FactKind, query: string, signal?: AbortSignal): Promise<FactAnswer> {
  try {
    const subject = query.trim();
    if (kind === 'news') return await news(subject, signal);
    if (!subject) return { found: false, reason: 'It is not clear what should be looked up.' };
    return kind === 'weather' ? await weather(subject, signal) : await knowledge(subject, signal);
  } catch (error) {
    console.warn(`[QuickFacts] ${kind} failed:`, error instanceof Error ? error.message : error);
    return { found: false, reason: 'The internet source did not answer.' };
  }
}
