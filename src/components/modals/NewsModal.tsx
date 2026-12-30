'use client';

import React, { useMemo, useState } from 'react';
import { Bookmark, Globe, Mail, MailOpen, RotateCcw, RotateCw, Search, Trash2, X } from 'lucide-react';
import type { GlobalNewsArticle } from '@/app/api/news/route';
import { NEWS_CATEGORIES } from '@/components/cards/NewsFeed';
import { ExternalLink } from '@/components/team/Markdown';
import { formatTimeAgo } from '@/lib/countryDetection';
import { PERMANENT_DELETION_DEADLINE_MS, type BookmarkRecord, type useNewsUserPrefs } from '@/lib/hooks/useNewsUserPrefs';
import WindowFrame from './WindowFrame';

type Shown = Pick<GlobalNewsArticle, 'id' | 'url' | 'title' | 'domain' | 'seendate' | 'summary' | 'category' | 'isNew'> & {
  countries: NonNullable<BookmarkRecord['countries']>;
  /** Only the user's own bookmark is left of it. */
  old?: boolean;
};

const LISTS = { all: 'All news', unread: 'Unread', read: 'Read', saved: 'Saved', deleted: 'Removed' } as const;
type List = keyof typeof LISTS;
const EMPTY: Record<List, string> = {
  all: 'No news right now. New stories appear here by themselves.',
  unread: 'You have read everything.',
  read: 'You have not read anything yet.',
  saved: 'Nothing is saved yet. The bookmark beside a story keeps it here.',
  deleted: 'You have not removed anything.',
};

const timeOf = ({ seendate }: { seendate: string }) => new Date(seendate).getTime() || 0;

interface NewsModalProps {
  isOpen: boolean;
  onClose: () => void;
  articles: GlobalNewsArticle[];
  loading: boolean;
  /** The news service did not answer, so these are the last known stories. */
  older: boolean;
  onReload: () => void;
  country: string | null;
  onCountry: (code: string | null) => void;
  /** What the user has read, saved or removed. */
  own: ReturnType<typeof useNewsUserPrefs>;
}

/** All news of the last hours, to search and to keep. */
export default function NewsModal({ isOpen, onClose, articles, loading, older, onReload, country, onCountry, own }: NewsModalProps) {
  const [list, setList] = useState<List>('all');
  const [category, setCategory] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const { readIds, deletedIds, bookmarkedIds, bookmarkedRecords } = own;

  const found = useMemo(() => {
    let stories: Shown[];
    if (list === 'saved') {
      stories = [...bookmarkedRecords.values()].map((record: BookmarkRecord) => articles.find(({ id }) => id === record.id) ?? { ...record, countries: record.countries ?? [], old: true });
    } else {
      const since = Date.now() - PERMANENT_DELETION_DEADLINE_MS;
      stories = articles.filter((article) => timeOf(article) > since && deletedIds.has(article.id) === (list === 'deleted')
        && (list !== 'unread' || !readIds.has(article.id)) && (list !== 'read' || readIds.has(article.id)));
    }
    const words = search.trim().toLowerCase();
    return stories
      .filter((story) => (!country || story.countries.some(({ code, code3 }) => code === country || code3 === country))
        && (!category || story.category === category)
        && (!words || `${story.title} ${story.summary ?? ''}`.toLowerCase().includes(words)))
      .sort((a, b) => Number(Boolean(b.isNew)) - Number(Boolean(a.isNew)) || timeOf(b) - timeOf(a));
  }, [articles, bookmarkedRecords, category, country, deletedIds, list, readIds, search]);

  if (!isOpen) return null;
  const filtered = Boolean(country || category || search.trim());
  const chip = (chosen: boolean) => `shrink-0 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${chosen ? 'border-amber-300 bg-amber-100 text-amber-950' : 'border-stone-200 bg-white text-stone-600 hover:border-amber-300 hover:bg-amber-50 hover:text-stone-900'}`;

  return (
    <WindowFrame
      icon={Globe}
      title="World news"
      text={older ? 'The news service does not answer. These are the last known stories.' : 'Everything from the last 24 hours'}
      width="max-w-2xl h-[min(48rem,100%)]"
      onClose={onClose}
      actions={<button type="button" onClick={onReload} disabled={loading} aria-label="Load the news again" title="Load the news again" className="btn btn-ghost btn-icon"><RotateCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden /></button>}
    >
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-500" aria-hidden />
          <input value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search the news" placeholder="Search the news" className="field w-full pl-9 pr-9" />
          {search && <button type="button" aria-label="Clear the search" onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-stone-500 hover:text-stone-900"><X className="h-3.5 w-3.5" aria-hidden /></button>}
        </div>
        <select aria-label="Which news" value={list} onChange={(event) => setList(event.target.value as List)} className="field">
          {(Object.keys(LISTS) as List[]).map((id) => <option key={id} value={id}>{LISTS[id]}</option>)}
        </select>
      </div>
      <div role="group" aria-label="Kind of news" className="no-scrollbar -mx-1 mt-2.5 flex shrink-0 gap-1.5 overflow-x-auto px-1 pb-2">
        <button type="button" aria-pressed={!category} onClick={() => setCategory(null)} className={chip(!category)}>All</button>
        {NEWS_CATEGORIES.map((name) => <button key={name} type="button" aria-pressed={category === name} onClick={() => setCategory(category === name ? null : name)} className={chip(category === name)}>{name}</button>)}
        {country && <button type="button" onClick={() => onCountry(null)} title="Show all countries" className={`${chip(true)} flex items-center gap-1`}>{country} <X className="h-3 w-3" aria-hidden /></button>}
      </div>

      {found.length ? (
        <ul className="-mx-2 min-h-0 flex-1 divide-y divide-stone-100 overflow-y-auto">
          {found.map((story) => {
            const read = readIds.has(story.id);
            const saved = bookmarkedIds.has(story.id);
            const gone = deletedIds.has(story.id);
            const quiet = 'transition-opacity focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0';
            return (
              <li key={story.id} className="group flex items-start gap-2 rounded-xl px-2 py-3 transition-colors hover:bg-stone-50">
                <div className="min-w-0 flex-1">
                  <ExternalLink href={story.url} onClick={() => own.markRead(story.id)} className={`text-sm leading-snug hover:text-amber-800 ${read ? 'text-stone-600' : 'font-semibold text-stone-900'}`}>{story.title}</ExternalLink>
                  {story.summary && <p className="mt-0.5 line-clamp-2 text-xs text-stone-600">{story.summary}</p>}
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-stone-600">
                    {story.isNew && !read && <span className="rounded-full bg-amber-500 px-1.5 font-semibold leading-4 text-white">New</span>}
                    <span>{formatTimeAgo(story.seendate)}, {story.domain}</span>
                    {story.old && <span className="rounded bg-stone-100 px-1.5 leading-4">Older story</span>}
                    {story.countries.map(({ code, name }) => (
                      <button key={code} type="button" onClick={() => onCountry(country === code ? null : code)} title={`Only news about ${name}`} className={`rounded px-1.5 font-semibold leading-4 transition-colors ${country === code ? 'bg-amber-200 text-amber-950' : 'bg-stone-100 hover:bg-amber-100 hover:text-amber-950'}`}>{name}</button>
                    ))}
                  </p>
                </div>
                <div className="flex shrink-0">
                  <button type="button" onClick={() => own.toggleBookmark(story)} aria-pressed={saved} aria-label={saved ? `Do not keep ${story.title}` : `Save ${story.title}`} title={saved ? 'Saved' : 'Save'} className={`btn btn-ghost btn-icon h-8 min-h-8 w-8 ${saved ? '' : quiet}`}><Bookmark className={`h-4 w-4 ${saved ? 'fill-amber-500 text-amber-600' : ''}`} aria-hidden /></button>
                  {!story.old && !gone && <button type="button" onClick={() => (read ? own.markUnread(story.id) : own.markRead(story.id))} aria-label={`${read ? 'Mark as unread' : 'Mark as read'}: ${story.title}`} title={read ? 'Mark as unread' : 'Mark as read'} className={`btn btn-ghost btn-icon h-8 min-h-8 w-8 ${quiet}`}>{read ? <Mail className="h-4 w-4" aria-hidden /> : <MailOpen className="h-4 w-4" aria-hidden />}</button>}
                  {!story.old && <button type="button" onClick={() => (gone ? own.restoreArticle(story.id) : own.deleteArticle(story.id))} aria-label={`${gone ? 'Bring back' : 'Remove'}: ${story.title}`} title={gone ? 'Bring back' : 'Remove'} className={`btn btn-ghost btn-icon h-8 min-h-8 w-8 ${quiet}`}>{gone ? <RotateCcw className="h-4 w-4" aria-hidden /> : <Trash2 className="h-4 w-4" aria-hidden />}</button>}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="space-y-3 py-12 text-center">
          <p className="text-xs text-stone-600">{filtered ? 'No story fits.' : loading ? 'Loading the news…' : EMPTY[list]}</p>
          {filtered && <button type="button" onClick={() => { setSearch(''); setCategory(null); onCountry(null); }} className="btn btn-plain btn-small">Show all</button>}
        </div>
      )}
    </WindowFrame>
  );
}
