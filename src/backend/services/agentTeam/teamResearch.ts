/** Finds and opens the pages for one research helper. */
import { researchRetrievalService } from '@/backend/services/researchRetrievalService';
import type { TeamSource } from '@/lib/agentTeam/types';
import { publicPageUrl, readPublicPage, type PageOutline, type ReadPageResult } from './pageReader';

export interface SearchItem extends TeamSource { snippet: string }

export interface ResearchTools {
  readPage(url: string, signal: AbortSignal): Promise<ReadPageResult>;
  search(query: string, signal: AbortSignal): Promise<SearchItem[]>;
}

export const liveResearchTools: ResearchTools = {
  readPage: (url, signal) => readPublicPage(url, { signal }),
  search: async (query, signal) => {
    const found = await researchRetrievalService.retrieveEvidence(query, { signal, maxResults: 8, mixed: true });
    return found.sources.map(({ title, url, snippet }) => ({ title, url, snippet: snippet.slice(0, 400) }));
  },
};

export interface StudyResult {
  pages: PageOutline[];
  /** Search results that were not opened. Their short summaries still help. */
  extra: SearchItem[];
  fullText: string[];
}

const host = (url: string) => new URL(url).hostname.replace(/^www\./, '');

const COMMON_WORDS = /^(?:the|and|for|are|what|which|how|who|when|where|why|does|did|can|with|from|that|this|their|there|your|you|its|into|have|has|was|were|will|should|would|could|about|between|much|many|kya|hai|hain|aur|mein|liye|kaise|kitna|kitni)$/;

/** The words that carry a question. Endings are cut, so "bakeries" also finds "bakery". */
function keywords(question: string): RegExp[] {
  const words = (question.toLowerCase().match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? []).filter((word) => !COMMON_WORDS.test(word));
  return [...new Set(words.map((word) => word.replace(/(?<=.{3})(ies|es|s|ing)$/, '')))].map((word) => new RegExp(`(?<![\\p{L}\\p{N}])${word}`, 'iu'));
}

const hits = (words: RegExp[], text: string) => words.filter((word) => word.test(text)).length;

/** Search engines also return pages that only mention a word of the question. Those are left out. */
export function relevantResults(query: string, results: SearchItem[]): SearchItem[] {
  const words = keywords(query);
  if (!words.length) return results;
  const needed = Math.max(1, Math.ceil(words.length / 2));
  return results.filter((item) => hits(words, `${item.title} ${item.url}`) > 0 && hits(words, `${item.title} ${item.snippet} ${item.url}`) >= needed);
}

const PART_LENGTH = 360;

/** The parts of a page that speak about the question, in the order in which they stand there. */
export function tellingParts(page: string, question: string, limit: number): string {
  if (page.length <= limit) return page;
  const words = keywords(question);
  const parts: Array<{ text: string; index: number; value: number }> = [];
  for (let from = 0; from < page.length;) {
    const space = page.lastIndexOf(' ', from + PART_LENGTH);
    const to = from + PART_LENGTH >= page.length ? page.length : space > from ? space : from + PART_LENGTH;
    const text = page.slice(from, to).trim();
    // Numbers are often what was asked for, and the beginning says what the page is about.
    parts.push({ text, index: parts.length, value: hits(words, text) + (/\d/.test(text) ? 0.5 : 0) + (from === 0 ? 1 : 0) });
    from = to;
  }
  let length = 0;
  return parts
    .sort((a, b) => b.value - a.value || a.index - b.index)
    .filter((part) => (length += part.text.length + 3) <= limit)
    .sort((a, b) => a.index - b.index)
    .map((part, at, chosen) => (at && part.index > chosen[at - 1].index + 1 ? `… ${part.text}` : part.text))
    .join(' ');
}

/**
 * Opens up to `want` pages on different websites. Dead links are replaced with search results.
 * Helpers who share one `taken` set never read the same website twice.
 */
export async function studyWebsites(
  input: { sites: string[]; query: string; want: number; signal: AbortSignal; taken?: Set<string>; onPage?: (page: TeamSource, opened: number) => void },
  tools: ResearchTools,
): Promise<StudyResult> {
  const searching = tools.search(input.query, input.signal).catch(() => {
    if (input.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    return [] as SearchItem[];
  });
  const pages: PageOutline[] = [];
  const fullText: string[] = [];
  const tried = input.taken ?? new Set<string>();

  const open = async (urls: string[]) => {
    const fresh = urls.flatMap((raw) => {
      // Models sometimes write "https://www. example.com".
      const url = publicPageUrl(raw.replace(/\s/g, ''))?.href;
      if (!url || tried.has(host(url))) return [];
      tried.add(host(url));
      return [url];
    }).slice(0, input.want - pages.length + 1);
    await Promise.all(fresh.map(async (url) => {
      try {
        const page = await tools.readPage(url, input.signal);
        if (pages.length >= input.want) return;
        pages.push(page.outline);
        fullText.push(page.fullText);
        input.onPage?.({ title: page.outline.title || host(page.outline.url), url: page.outline.url }, pages.length);
      } catch {
        // Many websites refuse programs or no longer exist. The next address is tried instead.
      }
    }));
  };

  await open(input.sites);
  const results = relevantResults(input.query, await searching);
  if (pages.length < input.want) await open(results.map((item) => item.url));
  if (input.signal.aborted) throw new DOMException('Cancelled', 'AbortError');

  const opened = new Set(pages.map((page) => page.url));
  return { pages, fullText, extra: results.filter((item) => !opened.has(item.url)).slice(0, 4) };
}
