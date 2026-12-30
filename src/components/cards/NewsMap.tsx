'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { WORLD_MAP_PATH, WORLD_MAP_DOTS_PATH } from './worldMapData';
import {
  MAP_HEIGHT, MAP_WIDTH, getCountryHotspotColor, resolveHotspotCollisions,
  type CountryHighlight, type PositionedCountryHighlight,
} from '@/lib/countryDetection';
import type { LiveEventMarker } from '@/lib/hooks/useNewsEventMarkers';

export interface MapNode {
  id: string;
  name: string;
  region: string;
  x: number;
  y: number;
  status: 'online' | 'busy' | 'idle' | 'offline';
  agents: number;
  latency: string;
  color: string;
  pinType?: 'pin' | 'shield';
}

export interface MapPinSymbolProps {
  color: string;
  pinType?: 'pin' | 'shield';
  showShadow?: boolean;
}

/**
 * Reusable SVG Map Pin Symbol.
 * Preserves the project's original teardrop/shield visual treatment,
 * drop shadows, white perimeter stroke, and dual-circle center dot.
 */
export function MapPinSymbol({
  color,
  pinType = 'pin',
  showShadow = true,
}: MapPinSymbolProps) {
  return (
    <>
      {/* Ground Pin Shadow */}
      {showShadow && (
        <ellipse cx="0" cy="11" rx="4.5" ry="1.5" fill="#000000" opacity="0.2" />
      )}

      {pinType === 'shield' ? (
        // Shield Badge Pin
        <g filter="url(#pinShadow)">
          <path
            d="M 0 10 L -6 2 C -6 -6, -4 -9, 0 -9 C 4 -9, 6 -6, 6 2 Z"
            fill={color}
            stroke="#FFFFFF"
            strokeWidth="1.3"
          />
          <circle cx="0" cy="-1.5" r="2.2" fill="#FFFFFF" />
          <circle cx="0" cy="-1.5" r="1.1" fill={color} />
        </g>
      ) : (
        // Teardrop Map Pin
        <g filter="url(#pinShadow)">
          <path
            d="M 0 10 C -4 5, -6.5 2.5, -6.5 -1.5 C -6.5 -5.8, -3.6 -9, 0 -9 C 3.6 -9, 6.5 -5.8, 6.5 -1.5 C 6.5 2.5, 4 5, 0 10 Z"
            fill={color}
            stroke="#FFFFFF"
            strokeWidth="1.3"
          />
          <circle cx="0" cy="-2" r="2.2" fill="#FFFFFF" />
          <circle cx="0" cy="-2" r="1.1" fill={color} />
        </g>
      )}
    </>
  );
}

/** How the marks look on the card and in the large window. All sizes are pixels on the screen. */
const SIZES = {
  card: { pins: 10, pin: 0.66, font: 8, pill: 11, dot: 1.7 },
  large: { pins: 45, pin: 1.15, font: 11, pill: 16, dot: 3 },
};
const PIN_WIDTH = 14;
const PIN_HEIGHT = 19;

interface Box { left: number; top: number; right: number; bottom: number }
interface Mark extends PositionedCountryHighlight {
  mapX: number;
  mapY: number;
  isPin: boolean;
  label?: { x: number; y: number; width: number; text: string };
}

const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * Finds a place for every mark. The countries with the most stories get a pin with a label, the others are dots
 * at their true place. A label holds the country and its number of stories, or only the number where it is tight.
 * The unit is how much of the map one pixel on the screen covers.
 */
export function placeMarks(countries: CountryHighlight[], unit: number, large: boolean): Mark[] {
  const size = SIZES[large ? 'large' : 'card'];
  const ranked = [...countries].sort((a, b) => b.articleCount - a.articleCount || a.code.localeCompare(b.code));
  const pins = resolveHotspotCollisions(ranked.slice(0, size.pins), (PIN_WIDTH * size.pin + 1) * unit);
  const halfPin = (PIN_WIDTH / 2) * size.pin * unit;
  const pinHeight = PIN_HEIGHT * size.pin * unit;
  const taken = pins.map(({ x, y, dx, dy }): Box => ({ left: x + dx - halfPin, right: x + dx + halfPin, top: y + dy - pinHeight, bottom: y + dy }));

  const findLabel = (mapX: number, mapY: number, text: string, count: number, markHalf: number, markHeight: number) => {
    // The width of the text is estimated: capitals are wider than small letters.
    const width = (text.length * (large ? 0.6 : 0.72) + String(count).length * 0.62 + (text ? 1.6 : 0.9)) * size.font * unit;
    const height = size.pill * unit;
    const beside = markHalf + 1.5 * unit + width / 2;
    const middle = mapY - markHeight / 2 - (text ? 2 * unit : 0);
    const above = mapY - markHeight - height / 2 - unit;
    const below = mapY + height / 2 + 2 * unit;
    const aside = width / 2 - markHalf;
    const place = [
      { x: mapX, y: above }, { x: mapX + beside, y: middle }, { x: mapX - beside, y: middle }, { x: mapX, y: below },
      { x: mapX + aside, y: above }, { x: mapX - aside, y: above }, { x: mapX + aside, y: below }, { x: mapX - aside, y: below },
    ].map(({ x, y }) => ({ x, y, box: { left: x - width / 2, right: x + width / 2, top: y - height / 2, bottom: y + height / 2 } }))
      .find(({ box }) => box.left >= 2 && box.right <= MAP_WIDTH - 2 && box.top >= 2 && box.bottom <= MAP_HEIGHT - 2 && !taken.some((other) => overlaps(box, other)));
    if (place) taken.push(place.box);
    return place && { x: place.x, y: place.y, width, text };
  };

  const marks = pins.map((pin): Mark => {
    const mapX = pin.x + pin.dx;
    const mapY = pin.y + pin.dy;
    const label = findLabel(mapX, mapY, large ? pin.name : pin.code, pin.articleCount, halfPin, pinHeight)
      ?? findLabel(mapX, mapY, '', pin.articleCount, halfPin, pinHeight);
    return { ...pin, mapX, mapY, isPin: true, label };
  });
  const rest = ranked.slice(size.pins);
  const dot = size.dot * unit;
  taken.push(...rest.map(({ x, y }): Box => ({ left: x - dot, right: x + dot, top: y - dot, bottom: y + dot })));
  const dots = rest.map((country): Mark => ({
    ...country, dx: 0, dy: 0, isDisplaced: false, mapX: country.x, mapY: country.y, isPin: false,
    label: findLabel(country.x, country.y + dot, '', country.articleCount, dot, dot * 2),
  }));
  return [...dots, ...marks];
}

export const storyCountText = (count: number) => `${count} ${count === 1 ? 'story' : 'stories'}`;

type Hovered = { code: string } | { node: MapNode } | null;

export interface NewsMapProps {
  countries: CountryHighlight[];
  liveEventMarkers: Map<string, LiveEventMarker>;
  selectedCode: string | null;
  onSelect?: (code: string | null) => void;
  nodes?: MapNode[];
  large?: boolean;
}

/** The dotted world map with a mark for each country in the news, and how many stories came from there. */
export default function NewsMap({ countries, liveEventMarkers, selectedCode, onSelect, nodes = [], large = false }: NewsMapProps) {
  const size = SIZES[large ? 'large' : 'card'];
  const svg = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(large ? 1000 : 278);
  const [hovered, setHovered] = useState<Hovered>(null);

  useEffect(() => {
    if (!svg.current) return;
    const observer = new ResizeObserver(([entry]) => { if (entry.contentRect.width > 0) setWidth(entry.contentRect.width); });
    observer.observe(svg.current);
    return () => observer.disconnect();
  }, []);

  const unit = MAP_WIDTH / width;
  const marks = useMemo(() => placeMarks(countries, unit, large), [countries, unit, large]);
  const markOf = useMemo(() => new Map(marks.map((mark) => [mark.code, mark])), [marks]);
  const hoveredMark = hovered && 'code' in hovered ? markOf.get(hovered.code) : undefined;
  const choose = (code: string) => onSelect?.(code === selectedCode ? null : code);
  const chooseByKey = (event: KeyboardEvent, code: string) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    choose(code);
  };

  return (
    <div className="relative w-full">
      <svg ref={svg} viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`} className="block h-auto w-full select-none" fill="none" role="group" aria-label="World map of the news">
        <defs>
          <filter id="pinShadow" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="1" stdDeviation="1" floodOpacity="0.3" />
          </filter>
        </defs>

        <path d={WORLD_MAP_PATH} fill="#E7E5E4" opacity="0.3" stroke="#D6D3D1" strokeWidth="0.5" />
        <path d={WORLD_MAP_DOTS_PATH} fill="#78716C" opacity={large ? 0.4 : 0.5} />

        {marks.map((mark) => {
          const { code, name, articleCount, label } = mark;
          const color = getCountryHotspotColor(code);
          const selected = selectedCode === code;
          const raised = selected || hoveredMark === mark;
          const middle = mark.isPin ? -PIN_HEIGHT * size.pin * 0.55 : 0;
          return (
            <g key={code} id={`${large ? 'large-' : ''}country-spot-${code}`} className="group cursor-pointer outline-none"
              role="button" tabIndex={0} aria-pressed={selected} aria-label={`${name}, ${storyCountText(articleCount)}`}
              onClick={() => choose(code)} onKeyDown={(event) => chooseByKey(event, code)}
              onMouseEnter={() => setHovered({ code })} onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered({ code })} onBlur={() => setHovered(null)}>
              {mark.isDisplaced && (
                <g>
                  <line x1={mark.x} y1={mark.y} x2={mark.mapX} y2={mark.mapY} stroke={color.primary} strokeWidth={0.8 * unit} opacity="0.7" />
                  <circle cx={mark.x} cy={mark.y} r={1.4 * unit} fill={color.primary} />
                </g>
              )}
              <g transform={`translate(${mark.mapX.toFixed(1)} ${mark.mapY.toFixed(1)}) scale(${(unit * (raised ? 1.15 : 1)).toFixed(3)})`}>
                {/* A larger invisible area that is easy to click */}
                <circle r={large ? 11 : 6} cy={middle} fill="transparent" />
                {(mark.hasNewArticles || liveEventMarkers.has(code)) && (
                  <circle r={size.pin * 8} fill={color.primary} opacity="0.35" className="animate-ping motion-reduce:animate-none"
                    style={{ transformBox: 'fill-box', transformOrigin: 'center', animationDuration: '2s' }} />
                )}
                <circle className="opacity-0 group-focus-visible:opacity-100" r={PIN_WIDTH * size.pin} cy={middle} stroke="#1C1917" strokeWidth="1.5" />
                {selected && <circle r={size.pin * 7} stroke={color.primary} strokeWidth="1.4" strokeDasharray="3 2" />}
                {mark.isPin
                  ? <g transform={`scale(${size.pin}) translate(0 -10)`}><MapPinSymbol color={color.primary} pinType="pin" /></g>
                  : <circle r={size.dot} fill={color.primary} stroke="#FFFFFF" strokeWidth="0.6" />}
              </g>
              {label && (
                <g transform={`translate(${label.x.toFixed(1)} ${label.y.toFixed(1)}) scale(${unit.toFixed(3)})`} fontSize={size.font} fontWeight="700" fontFamily="system-ui, -apple-system, sans-serif">
                  <rect x={-label.width / unit / 2} y={-size.pill / 2} width={label.width / unit} height={size.pill} rx={size.pill / 2}
                    fill={selected ? color.badgeBg : '#18181B'} stroke={selected ? color.primary : '#FFFFFF'} strokeWidth="0.8" />
                  {label.text && <text x={-label.width / unit / 2 + size.font * 0.6} y={size.font * 0.36} fill="#FFFFFF">{label.text}</text>}
                  <text x={label.text ? label.width / unit / 2 - size.font * 0.6 : 0} y={size.font * 0.36} fill={color.border} textAnchor={label.text ? 'end' : 'middle'}>{articleCount}</text>
                </g>
              )}
            </g>
          );
        })}

        {/* Location Map Pins (Datacenter Nodes) */}
        {nodes.map((node) => (
          <g key={node.id} id={`node-${node.id}`} transform={`translate(${node.x} ${node.y}) scale(${(unit * size.pin).toFixed(3)}) translate(0 -10)`}
            onMouseEnter={() => setHovered({ node })} onMouseLeave={() => setHovered(null)}>
            <MapPinSymbol color={node.color} pinType={node.pinType} />
          </g>
        ))}
      </svg>

      {hoveredMark && (
        <Tip mapX={hoveredMark.mapX} large={large} title={`${hoveredMark.flag} ${hoveredMark.name}`} detail={`${storyCountText(hoveredMark.articleCount)} in 24 hours`}
          headlines={hoveredMark.recentHeadlines} hint={hoveredMark.code === selectedCode ? 'Click to show all news again' : 'Click to filter the news feed'} />
      )}
      {hovered && 'node' in hovered && (
        <Tip mapX={hovered.node.x} large={large} title={`${hovered.node.name} (${hovered.node.region})`}
          detail={`Infrastructure • Agents: ${hovered.node.agents} • Ping: ${hovered.node.latency}`} />
      )}
    </div>
  );
}

/** Words about what is under the mouse, on the other side of the map so that they do not cover it. */
function Tip({ mapX, large, title, detail, headlines = [], hint }: { mapX: number; large: boolean; title: string; detail: string; headlines?: string[]; hint?: string }) {
  return (
    <div role="status" className={`pointer-events-none absolute top-1 z-20 rounded-lg border border-stone-700 bg-stone-900/95 px-2.5 py-2 text-white shadow-xl ${mapX > MAP_WIDTH / 2 ? 'left-1' : 'right-1'} ${large ? 'max-w-xs text-xs' : 'max-w-[62%] text-[10px]'}`}>
      <p className="font-bold">{title}</p>
      <p className="text-amber-300">{detail}</p>
      {headlines.slice(0, large ? 3 : 1).map((headline) => <p key={headline} className="mt-1 line-clamp-2 leading-snug text-stone-300">{headline}</p>)}
      {hint && <p className="mt-1 text-stone-400">{hint}</p>}
    </div>
  );
}
