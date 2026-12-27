'use client';

import { useState } from 'react';
import Dialog from '@/components/providers/Dialog';
import { COUNTRY_REGISTRY, type CountryHighlight, type CountryLink } from '@/lib/countryDetection';
import type { LiveEventMarker } from '@/lib/hooks/useNewsEventMarkers';
import NewsMap, { storyCountText } from './NewsMap';

interface Props {
  countries: CountryHighlight[];
  links: CountryLink[];
  liveEventMarkers: Map<string, LiveEventMarker>;
  selectedCode: string | null;
  onSelect?: (code: string | null) => void;
  onClose: () => void;
}

/** The world map in a large window, with the stories behind the dotted lines. */
export default function NewsMapWindow({ countries, links, onClose, ...map }: Props) {
  const [activeLink, setActiveLink] = useState<CountryLink | null>(null);
  const selected = countries.find(({ code }) => code === map.selectedCode);
  const shownLinks = links.filter(({ from, to }) => !selected || from === selected.code || to === selected.code);

  return (
    <Dialog title="World news map" onClose={onClose} wide>
      <div className="rounded-xl border border-stone-200 bg-white p-2">
        <NewsMap countries={countries} links={links} activeLink={activeLink} large {...map} />
      </div>
      <div className="mt-4 flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-bold text-stone-900">{selected ? `${selected.flag} ${selected.name}: ${storyCountText(selected.articleCount)}` : 'Countries in the same story'}</h3>
        {selected && <button type="button" onClick={() => map.onSelect?.(null)} className="text-xs font-semibold text-amber-700 underline hover:text-amber-900">Show all countries</button>}
      </div>
      {selected && (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-stone-600">
          {selected.recentHeadlines.map((headline) => <li key={headline}>{headline}</li>)}
        </ul>
      )}
      {shownLinks.length > 0 ? (
        <ul className="mt-2 grid gap-x-6 sm:grid-cols-2">
          {shownLinks.map((link) => {
            const [from, to] = [COUNTRY_REGISTRY[link.from], COUNTRY_REGISTRY[link.to]];
            return (
              <li key={`${link.from}-${link.to}`} onMouseEnter={() => setActiveLink(link)} onMouseLeave={() => setActiveLink(null)}
                className="border-t border-stone-200 py-2 text-xs text-stone-600 hover:bg-amber-50/60">
                <p className="flex items-center gap-1.5 font-semibold text-stone-800">
                  {from.flag} {from.name}<span aria-hidden className="w-6 border-t-2 border-dotted border-stone-400" /><span className="sr-only">and</span>{to.flag} {to.name}
                  <span className="ml-auto font-normal text-stone-500">{storyCountText(link.storyCount)}</span>
                </p>
                <p className="mt-0.5 line-clamp-2">{link.headlines[0]}</p>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-stone-500">{selected ? 'No story links this country with another one right now.' : 'No story is about two countries right now.'}</p>
      )}
    </Dialog>
  );
}
