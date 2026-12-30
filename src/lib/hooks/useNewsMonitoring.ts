'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import type { GlobalNewsArticle } from '@/app/api/news/route';
import { CountryHighlight, computeCountryHighlights } from '@/lib/countryDetection';
import { useNewsEventMarkers, LiveEventMarker } from '@/lib/hooks/useNewsEventMarkers';

export interface UseNewsMonitoringReturn {
  articles: GlobalNewsArticle[];
  filteredArticles: GlobalNewsArticle[];
  countryHighlights: CountryHighlight[];
  selectedCountryCode: string | null;
  selectCountry: (code: string | null) => void;
  selectedCategory: string | null;
  selectCategory: (category: string | null) => void;
  isLoading: boolean;
  isRateLimited: boolean;
  isStale: boolean;
  lastUpdated: string | null;
  newArticlesCount: number;
  refreshNews: () => Promise<void>;
  source?: string;
  /** Currently active live-event markers keyed by country code. */
  activeMarkers: Map<string, LiveEventMarker>;
}

export interface UseNewsMonitoringOptions {
  /** Polling interval in ms. Sensible default: 2 minutes (120,000ms). */
  pollIntervalMs?: number;
  accountCreatedAt?: string;
  enabled?: boolean;
}

const DEFAULT_POLL_INTERVAL_MS = 2 * 60 * 1000; // 2 minutes sensible default
/** A story is deleted a day after it came out. The next ones take its place. */
const NEWS_RETENTION_MS = 24 * 60 * 60 * 1000;
const MAX_ACTIVE_ARTICLES = 600;
export const NEW_ARTICLE_TTL_MS = 5 * 60 * 1000; // 5 minutes freshness window

function normalizeHeadline(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Safe parser for both standard ISO and GDELT compact (YYYYMMDDTHHMMSSZ) timestamps
 */
export function parseTimestampMs(dateStr?: string | null): number {
  if (!dateStr || typeof dateStr !== 'string') return 0;
  const trimmed = dateStr.trim();
  if (/^\d{8}T\d{6}Z$/.test(trimmed)) {
    try {
      const year = parseInt(trimmed.substring(0, 4), 10);
      const month = parseInt(trimmed.substring(4, 6), 10) - 1;
      const day = parseInt(trimmed.substring(6, 8), 10);
      const hour = parseInt(trimmed.substring(9, 11), 10);
      const min = parseInt(trimmed.substring(11, 13), 10);
      const sec = parseInt(trimmed.substring(13, 15), 10);
      const d = new Date(Date.UTC(year, month, day, hour, min, sec));
      return isNaN(d.getTime()) ? 0 : d.getTime();
    } catch {
      return 0;
    }
  }
  const t = new Date(trimmed).getTime();
  return isNaN(t) ? 0 : t;
}

/**
 * Sorting comparator for real-time news display:
 * 1. Strictly sort descending by publication timestamp (newest publication always first).
 * 2. Ties in publication time are broken by newly arrived articles (`isNew === true`) floating to the top.
 * 3. Final tie-breaker is server ingestion timestamp.
 */
export function sortArticlesNewestFirst(a: GlobalNewsArticle, b: GlobalNewsArticle): number {
  const timeA = parseTimestampMs(a.seendate) || a.ingestedAtMs || 0;
  const timeB = parseTimestampMs(b.seendate) || b.ingestedAtMs || 0;
  if (timeB !== timeA) return timeB - timeA;

  if (a.isNew && !b.isNew) return -1;
  if (!a.isNew && b.isNew) return 1;

  return (b.ingestedAtMs || 0) - (a.ingestedAtMs || 0);
}

export function isNewsArticleActive(
  article: Pick<GlobalNewsArticle, 'seendate' | 'ingestedAtMs'>,
  accountStartedAt: number,
  now: number,
): boolean {
  const articleTime = parseTimestampMs(article.seendate) || article.ingestedAtMs || 0;
  return articleTime > 0 && articleTime >= accountStartedAt && articleTime <= now &&
    now - articleTime < NEWS_RETENTION_MS;
}

export function useNewsMonitoring(options: UseNewsMonitoringOptions = {}): UseNewsMonitoringReturn {
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const enabled = options.enabled ?? true;
  const accountStartedAt = parseTimestampMs(options.accountCreatedAt);
  const [articles, setArticles] = useState<GlobalNewsArticle[]>([]);
  const countryHighlights = useMemo(() => computeCountryHighlights(articles), [articles]);
  const [selectedCountryCode, setSelectedCountryCode] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRateLimited, setIsRateLimited] = useState(false);
  const [isStale, setIsStale] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [source, setSource] = useState('none');

  const { activeMarkers, processNewArticles } = useNewsEventMarkers();
  const initialized = useRef(false);
  const discovered = useRef(new Map<string, { publishedAt: number; newAt: number }>());
  const abortController = useRef<AbortController | null>(null);

  const fetchNews = useCallback(async (manual = false) => {
    if (!enabled || (abortController.current && !manual)) return;
    abortController.current?.abort();
    const controller = new AbortController();
    abortController.current = controller;

    try {
      setIsLoading(true);
      const response = await fetch(`/api/news${manual ? '?refresh=true' : ''}`, { signal: controller.signal });
      if (!response.ok) throw new Error(`News API responded with status ${response.status}`);
      const data = await response.json();
      if (controller.signal.aborted || abortController.current !== controller) return;
      if (!data.success || !Array.isArray(data.articles)) throw new Error('Unexpected news response.');

      const now = Date.now();
      const incoming = (data.articles as GlobalNewsArticle[]).filter((article) => isNewsArticleActive(article, accountStartedAt, now));
      const firstLoad = !initialized.current;
      initialized.current = true;
      for (const [id, record] of discovered.current) {
        if (now - record.publishedAt >= NEWS_RETENTION_MS) discovered.current.delete(id);
      }
      const processed = incoming.map((article) => {
        const id = article.id || article.url;
        const headline = normalizeHeadline(article.title);
        const publishedAt = parseTimestampMs(article.seendate) || article.ingestedAtMs || 0;
        const previous = discovered.current.get(id) ?? (headline ? discovered.current.get(headline) : undefined);
        const fresh = now - publishedAt <= 45 * 60_000;
        const newAt = previous?.newAt ?? (!firstLoad && fresh ? now : 0);
        const entry = { publishedAt, newAt };
        discovered.current.set(id, entry);
        if (headline) discovered.current.set(headline, entry);
        // A story belongs to one country only, the first one it names. So it is counted once on the map.
        return { ...article, id, countries: article.countries.slice(0, 1), isNew: newAt > 0 && now - newAt < NEW_ARTICLE_TTL_MS };
      });

      setArticles((previous) => {
        const merged = new Map<string, GlobalNewsArticle>();
        const titles = new Set<string>();
        for (const article of [...processed, ...previous]) {
          const title = normalizeHeadline(article.title);
          if (merged.has(article.id) || (title && titles.has(title)) ||
              !isNewsArticleActive(article, accountStartedAt, now)) continue;
          merged.set(article.id, article);
          if (title) titles.add(title);
        }
        return Array.from(merged.values()).sort(sortArticlesNewestFirst).slice(0, MAX_ACTIVE_ARTICLES);
      });

      setLastUpdated(data.meta?.lastUpdated || null);
      setIsRateLimited(Boolean(data.meta?.rateLimited));
      setIsStale(Boolean(data.meta?.isStale));
      setSource(data.meta?.source || 'none');
      processNewArticles(processed);
    } catch (error) {
      if (controller.signal.aborted) return;
      console.warn('[useNewsMonitoring] Fetch error, keeping active news:', error);
      setIsStale(true);
    } finally {
      if (abortController.current === controller) {
        abortController.current = null;
        setIsLoading(false);
      }
    }
  }, [accountStartedAt, enabled, processNewArticles]);

  useEffect(() => {
    if (!enabled) return;
    try {
      localStorage.removeItem('susi_news_cached_articles');
      localStorage.removeItem('susi_news_cached_highlights');
    } catch {}
    const refresh = () => { void fetchNews(); };
    const wake = () => { if (document.visibilityState === 'visible') refresh(); };
    refresh();
    const poll = window.setInterval(refresh, pollIntervalMs);
    window.addEventListener('focus', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener('focus', wake);
      document.removeEventListener('visibilitychange', wake);
      const pending = abortController.current;
      abortController.current = null;
      pending?.abort();
    };
  }, [enabled, fetchNews, pollIntervalMs]);

  useEffect(() => {
    if (!articles.length) return;
    const nextExpiry = Math.min(...articles.map((article) =>
      (parseTimestampMs(article.seendate) || article.ingestedAtMs || 0) + NEWS_RETENTION_MS));
    const timer = window.setTimeout(() => {
      const now = Date.now();
      setArticles((previous) => previous
        .filter((article) => isNewsArticleActive(article, accountStartedAt, now))
        .map((article) => {
          const seen = discovered.current.get(article.id);
          return article.isNew && (!seen || now - seen.newAt >= NEW_ARTICLE_TTL_MS)
            ? { ...article, isNew: false } : article;
        }));
    }, Math.max(1, Math.min(60_000, nextExpiry - Date.now())));
    return () => window.clearTimeout(timer);
  }, [accountStartedAt, articles]);

  const selectCountry = useCallback((code: string | null) => {
    setSelectedCountryCode((previous) => previous === code ? null : code);
  }, []);
  const selectCategory = useCallback((category: string | null) => {
    setSelectedCategory((previous) => previous === category ? null : category);
  }, []);
  const refreshNews = useCallback(() => fetchNews(true), [fetchNews]);
  const newArticlesCount = articles.filter((article) => article.isNew).length;
  const filteredArticles = useMemo(() => {
    const country = selectedCountryCode?.toUpperCase();
    const category = selectedCategory?.toLowerCase();
    return articles.filter((article) => (
      (!country || article.countries.some(({ code, code3 }) => code === country || code3 === country)) &&
      (!category || (category === 'new' ? article.isNew : article.category?.toLowerCase() === category))
    ));
  }, [articles, selectedCountryCode, selectedCategory]);

  return {
    articles, filteredArticles, countryHighlights, selectedCountryCode, selectCountry,
    selectedCategory, selectCategory, isLoading, isRateLimited, isStale, lastUpdated,
    newArticlesCount, refreshNews, source, activeMarkers,
  };
}
