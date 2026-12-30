import { BarChart3, Code2, LayoutDashboard, ListChecks, Settings, Users, type LucideIcon } from 'lucide-react';

/** The pages of the app in the order of the navigation. */
export const PAGES = {
  dashboard: { label: 'Dashboard', icon: LayoutDashboard },
  agents: { label: 'Agents', icon: Users },
  tasks: { label: 'Tasks', icon: ListChecks },
  analysis: { label: 'Analysis', icon: BarChart3 },
  code: { label: 'Code', icon: Code2 },
  settings: { label: 'Settings', icon: Settings },
} as const satisfies Record<string, { label: string; icon: LucideIcon }>;

export type PageId = keyof typeof PAGES;

/** Other names of a page, as older addresses and voice commands use them. */
const ALSO = new Map<string, PageId>([['code-assistant', 'code'], ['telemetry', 'analysis']]);

export function pageOf(name: string | null | undefined): PageId | null {
  const key = (name ?? '').toLowerCase();
  return Object.hasOwn(PAGES, key) ? (key as PageId) : ALSO.get(key) ?? null;
}

export const pageAddress = (page: PageId) => (page === 'dashboard' ? '/' : `/?tab=${page}`);
