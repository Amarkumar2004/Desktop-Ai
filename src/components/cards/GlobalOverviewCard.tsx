'use client';

import React, { useMemo, useState } from 'react';
import { Globe, Maximize2, RotateCcw, X } from 'lucide-react';
import { CountryHighlight } from '@/lib/countryDetection';
import { LiveEventMarker } from '@/lib/hooks/useNewsEventMarkers';
import NewsMap, { storyCountText, type MapNode } from './NewsMap';
import NewsMapWindow from './NewsMapWindow';

export interface GlobalOverviewCardProps {
  highlightedCountries?: CountryHighlight[];
  selectedCountryCode?: string | null;
  onSelectCountry?: (countryCode: string | null) => void;
  isLoadingNews?: boolean;
  isStaleNews?: boolean;
  nodes?: MapNode[];
  /** Currently active 120-second live-event markers, keyed by country code (from useNewsEventMarkers). */
  liveEventMarkers?: Map<string, LiveEventMarker>;
  onRefresh?: () => void;
  onOpenAll?: () => void;
  /** The stories, beside or below the map. */
  children?: React.ReactNode;
}

/** The news of the world: a map of the countries in it, and the stories. */
export default function GlobalOverviewCard({
  highlightedCountries = [],
  selectedCountryCode = null,
  onSelectCountry,
  isLoadingNews = false,
  isStaleNews = false,
  nodes = [],
  liveEventMarkers = new Map(),
  onRefresh,
  onOpenAll,
  children,
}: GlobalOverviewCardProps) {
  const [isLarge, setIsLarge] = useState(false);

  // Filter strictly for verified locations derived from actual news articles
  // NEVER generate fallback, random, default, or example coordinates
  const activeValidCountries = useMemo(() => (highlightedCountries || []).filter(
    (c) =>
      c &&
      c.articleCount > 0 &&
      typeof c.x === 'number' &&
      typeof c.y === 'number' &&
      !isNaN(c.x) &&
      !isNaN(c.y) &&
      c.x > 0 &&
      c.y > 0 &&
      typeof c.code === 'string' &&
      c.code.trim().length > 0
  ), [highlightedCountries]);

  const count = activeValidCountries.length;
  const selected = activeValidCountries.find((c) => c.code === selectedCountryCode);

  return (
    <section aria-labelledby="news-title" className="card flex flex-col p-4 wide:min-h-0 wide:flex-1">
      <header className="flex items-center gap-1.5">
        <Globe className="h-4.5 w-4.5 shrink-0 text-amber-500" aria-hidden />
        <h2 id="news-title" className="card-title shrink-0 whitespace-nowrap">World news</h2>
        <span className="truncate text-[12px] text-stone-500">
          {isLoadingNews && count === 0 ? 'Loading' : `${count} ${count === 1 ? 'country' : 'countries'}`}
          {nodes.length > 0 && `, ${nodes.length} Nodes`}
        </span>
        {isStaleNews && count > 0 && (
          <span title="The news service does not answer. These are the last stories." className="shrink-0 rounded-full bg-stone-100 px-2 text-2xs font-semibold text-stone-600">Older news</span>
        )}
        <div className="-my-1 -mr-1.5 ml-auto flex shrink-0">
          {onRefresh && (
            <button type="button" onClick={onRefresh} disabled={isLoadingNews} aria-label="Load the news again" title="Load the news again" className="btn btn-ghost btn-icon">
              <RotateCcw className={`h-4 w-4 ${isLoadingNews ? 'animate-spin text-amber-600' : ''}`} aria-hidden />
            </button>
          )}
          <button type="button" onClick={() => setIsLarge(true)} aria-label="Open the large map" title="Open the large map" className="btn btn-ghost btn-icon"><Maximize2 className="h-4 w-4" aria-hidden /></button>
        </div>
      </header>

      {selected && (
        <p className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 py-1 pl-3 pr-1 text-xs text-stone-800 animate-in fade-in">
          <span>{selected.flag} Only news about <strong>{selected.name}</strong> ({storyCountText(selected.articleCount)})</span>
          <button type="button" onClick={() => onSelectCountry?.(null)} aria-label="Show all countries" title="Show all countries" className="btn btn-ghost btn-icon h-7 min-h-7 w-7"><X className="h-3.5 w-3.5" aria-hidden /></button>
        </p>
      )}
      <div className="mt-3 rounded-xl border border-stone-100 bg-stone-50/60 p-1">
        <NewsMap
          countries={activeValidCountries}
          liveEventMarkers={liveEventMarkers}
          selectedCode={selectedCountryCode}
          onSelect={onSelectCountry}
          nodes={nodes}
        />
      </div>
      {count > 0 && <p className="mt-1.5 text-center text-2xs text-stone-500">Stories from each country in the last 24 hours</p>}
      {children && <div className="mt-3 flex min-h-0 flex-1 flex-col">{children}</div>}

      {onOpenAll && <button type="button" onClick={onOpenAll} className="btn btn-plain mt-3 w-full">Read all news</button>}

      {isLarge && (
        <NewsMapWindow
          countries={activeValidCountries}
          liveEventMarkers={liveEventMarkers}
          selectedCode={selectedCountryCode}
          onSelect={onSelectCountry}
          onClose={() => setIsLarge(false)}
        />
      )}
    </section>
  );
}
