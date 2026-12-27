'use client';

import React, { useMemo, useState } from 'react';
import { Globe, Maximize2, X, Radio } from 'lucide-react';
import { SystemMetrics, Agent, TaskItem } from '@/types/dashboard';
import { CountryHighlight, CountryLink, getCountryHotspotColor } from '@/lib/countryDetection';
import { useLiveAgentStatus } from '@/lib/agentStatusAdapter';
import { LiveEventMarker } from '@/lib/hooks/useNewsEventMarkers';
import NewsMap, { type MapNode } from './NewsMap';
import NewsMapWindow from './NewsMapWindow';

export interface GlobalOverviewCardProps {
  metrics?: SystemMetrics;
  agents?: Agent[];
  tasks?: TaskItem[];
  isSystemOffline?: boolean;
  highlightedCountries?: CountryHighlight[];
  /** Countries that are in the news together. The map joins them with a dotted line. */
  countryLinks?: CountryLink[];
  selectedCountryCode?: string | null;
  onSelectCountry?: (countryCode: string | null) => void;
  isLoadingNews?: boolean;
  isStaleNews?: boolean;
  nodes?: MapNode[];
  /** Currently active 120-second live-event markers, keyed by country code (from useNewsEventMarkers). */
  liveEventMarkers?: Map<string, LiveEventMarker>;
}

const NO_LINKS: CountryLink[] = [];

export default function GlobalOverviewCard({
  metrics,
  agents,
  tasks,
  isSystemOffline = false,
  highlightedCountries = [],
  countryLinks = NO_LINKS,
  selectedCountryCode = null,
  onSelectCountry,
  isLoadingNews = false,
  isStaleNews = false,
  nodes = [],
  liveEventMarkers = new Map(),
}: GlobalOverviewCardProps) {
  const [isLarge, setIsLarge] = useState(false);

  // Reactive agent status resolution with meaningful deterministic semantics
  const liveStatusCounts = useLiveAgentStatus(agents, tasks, {
    isDisconnected: isSystemOffline,
  });

  // Use live status counts when available; never fall back to hardcoded sample data
  const onlineCount = liveStatusCounts.isLive
    ? liveStatusCounts.online
    : (metrics?.onlineCount ?? 0);
  const busyCount = liveStatusCounts.isLive
    ? liveStatusCounts.busy
    : (metrics?.busyCount ?? 0);
  const idleCount = liveStatusCounts.isLive
    ? liveStatusCounts.idle
    : (metrics?.idleCount ?? 0);
  const offlineCount = liveStatusCounts.isLive
    ? liveStatusCounts.offline
    : (metrics?.offlineCount ?? 0);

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

  const activeCountriesCount = activeValidCountries.length;
  const selectedCountry = activeValidCountries.find((c) => c.code === selectedCountryCode);

  return (
    <div className="bg-white border border-stone-100 rounded-2xl shadow-[0_4px_24px_rgba(0,0,0,0.03)] p-4 flex flex-col justify-between">
      {/* Header */}
      <div className="flex items-center justify-between pb-2 border-b border-stone-100">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-amber-500" />
          <h2 className="text-xs font-bold text-stone-800 uppercase tracking-wider">
            Global Overview
          </h2>
        </div>
        <div className="flex items-center gap-2">
          {nodes.length > 0 && (
            <span className="text-[10px] font-medium text-stone-400">
              {nodes.length} Nodes
            </span>
          )}
          <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200/60 flex items-center gap-1">
            <Radio className="w-2.5 h-2.5 text-amber-500 animate-pulse" />
            {activeCountriesCount} Hotspots
          </span>
          {isStaleNews && activeCountriesCount > 0 && (
            <span
              className="text-[9px] font-semibold text-stone-500 bg-stone-100 px-1.5 py-0.5 rounded border border-stone-200"
              title="Hotspots derived strictly from cached news articles during external API outage"
            >
              Cached
            </span>
          )}
          {isLoadingNews && activeCountriesCount === 0 && (
            <span className="text-[10px] font-medium text-stone-400 animate-pulse">
              Syncing...
            </span>
          )}
          <button
            type="button"
            onClick={() => setIsLarge(true)}
            aria-label="Open the large map"
            title="Open the large map"
            className="p-1 rounded text-stone-400 hover:text-stone-800 hover:bg-stone-100 transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Active Filter Notification Banner */}
      {selectedCountry && (() => {
        const countryColor = getCountryHotspotColor(selectedCountry.code);
        return (
          <div
            className="mt-2 flex items-center justify-between text-[11px] rounded-xl px-2.5 py-1 text-stone-800 animate-in fade-in duration-150 border"
            style={{
              backgroundColor: `${countryColor.primary}12`,
              borderColor: `${countryColor.border}66`,
            }}
          >
            <span className="flex items-center gap-1.5 font-medium">
              <span>{selectedCountry.flag}</span>
              <span>
                Filtering map & feed for <strong>{selectedCountry.name}</strong> ({selectedCountry.articleCount} {selectedCountry.articleCount === 1 ? 'article' : 'articles'})
              </span>
            </span>
            <button
              onClick={() => onSelectCountry?.(null)}
              className="p-0.5 hover:bg-stone-200/60 rounded text-stone-700 transition-colors"
              title="Clear filter"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })()}

      {/* Dotted world map with the countries in the news */}
      <div className="my-2 p-1 bg-stone-50/50 rounded-xl border border-stone-100">
        <NewsMap
          countries={activeValidCountries}
          links={countryLinks}
          liveEventMarkers={liveEventMarkers}
          selectedCode={selectedCountryCode}
          onSelect={onSelectCountry}
          nodes={nodes}
        />
      </div>
      {isLarge && (
        <NewsMapWindow
          countries={activeValidCountries}
          links={countryLinks}
          liveEventMarkers={liveEventMarkers}
          selectedCode={selectedCountryCode}
          onSelect={onSelectCountry}
          onClose={() => setIsLarge(false)}
        />
      )}

      {/* Agent Status Breakdown Footer */}
      <div className="flex items-center justify-between pt-2 border-t border-stone-100 text-center text-xs">
        <div>
          <span className="block text-[10px] text-stone-400 font-medium">Online</span>
          <span className="font-bold text-emerald-600">{onlineCount}</span>
        </div>
        <div>
          <span className="block text-[10px] text-stone-400 font-medium">Busy</span>
          <span className="font-bold text-blue-600">{busyCount}</span>
        </div>
        <div>
          <span className="block text-[10px] text-stone-400 font-medium">Idle</span>
          <span className="font-bold text-amber-500">{idleCount}</span>
        </div>
        <div>
          <span className="block text-[10px] text-stone-400 font-medium">Offline</span>
          <span className="font-bold text-stone-400">{offlineCount}</span>
        </div>
      </div>
    </div>
  );
}
