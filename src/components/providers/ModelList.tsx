'use client';

import { useId, useState } from 'react';
import { Search } from 'lucide-react';
import type { ProviderModel } from '@/types/aiProviders';

const MAX_SHOWN = 80;

/** Lets the user pick one model of a service, with a search when there are many. */
export default function ModelList({ models, value, recommended, onChange }: {
  models: ProviderModel[];
  value: string;
  recommended?: string;
  onChange: (id: string) => void;
}) {
  const [search, setSearch] = useState('');
  const group = useId();
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = words.length
    ? models.filter(({ id, name, free }) => {
      const text = `${id} ${name ?? ''} ${free ? 'free' : ''}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    : models;

  return (
    <div className="overflow-hidden rounded-xl border border-stone-200 bg-white">
      {models.length > 8 && (
        <label className="flex items-center gap-2 border-b border-stone-200 px-3 py-2">
          <Search className="h-3.5 w-3.5 shrink-0 text-stone-400" aria-hidden />
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${models.length} models`} aria-label="Search models"
            onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}
            className="w-full bg-transparent text-xs text-stone-900 outline-none placeholder:text-stone-500" />
        </label>
      )}
      <div role="radiogroup" aria-label="Model" className="max-h-52 overflow-y-auto p-1">
        {matches.slice(0, MAX_SHOWN).map(({ id, name, free }) => (
          <label key={id} className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-amber-500 ${id === value ? 'bg-amber-50' : 'hover:bg-stone-50'}`}>
            <input type="radio" name={group} value={id} checked={id === value} onChange={() => onChange(id)} className="h-3.5 w-3.5 shrink-0 accent-amber-600" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold text-stone-900" title={id}>{name ?? id}</span>
              {name && <span className="block truncate font-mono text-[10.5px] text-stone-500">{id}</span>}
            </span>
            {id === recommended && <span className="shrink-0 rounded-md bg-amber-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-900">Recommended</span>}
            {free && <span className="shrink-0 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-emerald-800">Free</span>}
          </label>
        ))}
        {matches.length > MAX_SHOWN && <p className="px-2.5 py-2 text-[11px] text-stone-500">{matches.length - MAX_SHOWN} more. Search to find them.</p>}
        {!matches.length && <p className="px-2.5 py-3 text-xs text-stone-500">No model matches this search.</p>}
      </div>
    </div>
  );
}
