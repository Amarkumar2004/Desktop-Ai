'use client';

import React from 'react';
import type { LucideIcon } from 'lucide-react';

export interface TabItem {
  id: string;
  label: string;
  icon: LucideIcon;
}

interface TabsProps {
  label: string;
  tabs: TabItem[];
  activeTab: string;
  onChange: (tabId: string) => void;
}

/** The parts of a page: in a row on a phone, below each other beside the page in a window. */
export default function Tabs({ label, tabs, activeTab, onChange }: TabsProps) {
  return (
    <nav aria-label={label} className="card no-scrollbar flex gap-1 overflow-x-auto p-1.5 lg:flex-col lg:p-2">
      {tabs.map(({ id, label: name, icon: Icon }) => {
        const active = activeTab === id;
        return (
          <button
            key={id}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => onChange(id)}
            className={`flex flex-1 shrink-0 items-center justify-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold transition-colors lg:justify-start ${active ? 'bg-amber-100 text-amber-950' : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'}`}
          >
            <Icon className={`h-4 w-4 ${active ? 'text-amber-600' : ''}`} aria-hidden /> {name}
          </button>
        );
      })}
    </nav>
  );
}
