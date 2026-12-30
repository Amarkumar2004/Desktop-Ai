'use client';

import React from 'react';
import type { GlobalNewsArticle } from '@/app/api/news/route';
import { ExternalLink } from '@/components/team/Markdown';
import { formatTimeAgo } from '@/lib/countryDetection';

export const NEWS_CATEGORIES = ['World', 'Politics', 'Technology', 'Finance', 'Science'];
/** More would push the source of a story into a second line. */
const SHOWN_COUNTRIES = 3;

interface NewsFeedProps {
  articles: GlobalNewsArticle[];
  loading: boolean;
  /** Stories that came in while the app was open. */
  fresh: number;
  category: string | null;
  onCategory: (category: string | null) => void;
  country: string | null;
  onCountry: (code: string | null) => void;
}

/** The latest stories, with the kinds of news to choose from. */
export default function NewsFeed({ articles, loading, fresh, category, onCategory, country, onCountry }: NewsFeedProps) {
  const choices = [
    { id: null, label: 'All' },
    ...(fresh > 0 ? [{ id: 'NEW', label: `New (${fresh})` }] : []),
    ...NEWS_CATEGORIES.map((name) => ({ id: name, label: name })),
  ];
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div role="group" aria-label="Kind of news" className="no-scrollbar -mx-1 flex shrink-0 gap-1.5 overflow-x-auto px-1 pb-2">
        {choices.map(({ id, label }) => (
          <button
            key={label}
            type="button"
            aria-pressed={category === id}
            onClick={() => onCategory(id)}
            className={`shrink-0 rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors ${
              category === id ? 'border-amber-300 bg-amber-100 text-amber-950' : 'border-stone-200 bg-white text-stone-600 hover:border-amber-300 hover:bg-amber-50 hover:text-stone-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {articles.length ? (
        <ul className="-mx-1.5 max-h-72 min-h-0 divide-y divide-stone-100 overflow-y-auto wide:max-h-none">
          {articles.map((article) => (
            <li key={article.id} className={`rounded-lg px-1.5 py-2 transition-colors ${article.isNew ? 'bg-amber-50/80' : 'hover:bg-stone-50'}`}>
              <ExternalLink href={article.url} className="line-clamp-2 text-xs font-medium leading-snug text-stone-800 hover:text-amber-800">{article.title}</ExternalLink>
              <p className="mt-1 flex items-center gap-1.5 text-2xs text-stone-500">
                {article.isNew && <span className="rounded-full bg-amber-500 px-1.5 font-semibold leading-4 text-white">New</span>}
                <span className="truncate">{formatTimeAgo(article.seendate) || article.timeAgo}, {article.domain}</span>
                <span className="ml-auto flex shrink-0 gap-1">
                  {article.countries.slice(0, SHOWN_COUNTRIES).map(({ code, name }) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => onCountry(code)}
                      title={`Only news about ${name}`}
                      className={`rounded px-1 font-semibold leading-4 transition-colors ${country === code ? 'bg-amber-200 text-amber-950' : 'bg-stone-100 text-stone-600 hover:bg-amber-100 hover:text-amber-950'}`}
                    >
                      {code}
                    </button>
                  ))}
                </span>
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <div className="space-y-2 py-8 text-center text-xs text-stone-500">
          <p>{category || country ? 'No stories about this right now.' : loading ? 'Loading the news…' : 'No news yet. New stories appear here by themselves.'}</p>
          {(category || country) && <button type="button" onClick={() => { onCategory(null); onCountry(null); }} className="btn btn-plain btn-small">Show all news</button>}
        </div>
      )}
    </div>
  );
}
