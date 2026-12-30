'use client';

import Dialog from '@/components/providers/Dialog';
import type { CountryHighlight } from '@/lib/countryDetection';
import type { LiveEventMarker } from '@/lib/hooks/useNewsEventMarkers';
import NewsMap, { storyCountText } from './NewsMap';

interface Props {
  countries: CountryHighlight[];
  liveEventMarkers: Map<string, LiveEventMarker>;
  selectedCode: string | null;
  onSelect?: (code: string | null) => void;
  onClose: () => void;
}

/** The world map in a large window, with every country and its number of stories. */
export default function NewsMapWindow({ countries, onClose, ...map }: Props) {
  const selected = countries.find(({ code }) => code === map.selectedCode);
  const ranked = [...countries].sort((a, b) => b.articleCount - a.articleCount || a.name.localeCompare(b.name));

  return (
    <Dialog title="World news map" onClose={onClose} wide>
      <div className="rounded-xl border border-stone-200 bg-white p-2">
        <NewsMap countries={countries} large {...map} />
      </div>
      <div className="mt-4 flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-bold text-stone-900">{selected ? `${selected.flag} ${selected.name}: ${storyCountText(selected.articleCount)}` : 'Stories in the last 24 hours'}</h3>
        {selected && <button type="button" onClick={() => map.onSelect?.(null)} className="text-xs font-semibold text-amber-700 underline hover:text-amber-900">Show all countries</button>}
      </div>
      {selected ? (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-stone-600">
          {selected.recentHeadlines.map((headline) => <li key={headline}>{headline}</li>)}
        </ul>
      ) : ranked.length > 0 ? (
        <ul className="mt-2 grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
          {ranked.map(({ code, flag, name, articleCount }) => (
            <li key={code} className="border-t border-stone-200">
              <button type="button" onClick={() => map.onSelect?.(code)} className="flex w-full items-center gap-2 px-1 py-2 text-left text-xs text-stone-800 hover:bg-amber-50">
                <span className="truncate font-medium">{flag} {name}</span>
                <span className="ml-auto font-semibold tabular-nums">{articleCount}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-stone-500">No country is in the news right now.</p>
      )}
    </Dialog>
  );
}
