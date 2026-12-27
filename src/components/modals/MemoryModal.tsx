'use client';

import React, { useState, useEffect } from 'react';
import { Database, X, Search, Loader2, RefreshCw } from 'lucide-react';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';

interface MemoryModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface RealMemoryEntry {
  id: string;
  agentId: 'SUSI' | 'SPY' | 'EURO' | 'LEX';
  memoryKey: string;
  content: unknown;
  updatedAt?: string;
}

const AGENTS: Array<'SUSI' | 'SPY' | 'EURO' | 'LEX'> = ['SUSI', 'SPY', 'EURO', 'LEX'];

export default function MemoryModal({ isOpen, onClose }: MemoryModalProps) {
  const [entries, setEntries] = useState<RealMemoryEntry[]>([]);
  const [selectedEntry, setSelectedEntry] = useState<RealMemoryEntry | null>(null);
  const [query, setQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMemories = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const results = await Promise.all(
        AGENTS.map(async (agentId) => {
          const res = await fetchWithDesktopAuth(`/api/agents/orchestrate?agentId=${agentId}`);
          if (!res.ok) {
            if (res.status === 401) {
              throw new Error('Authentication required to inspect agent memory.');
            }
            return [];
          }
          const data = await res.json();
          const items = Array.isArray(data?.memory) ? data.memory : [];
          return items.map(
            (item: { memory_key: string; content: unknown; updated_at?: string }) => ({
              id: `${agentId}:${item.memory_key}`,
              agentId,
              memoryKey: item.memory_key,
              content: item.content,
              updatedAt: item.updated_at,
            })
          );
        })
      );
      const flattened = results
        .flat()
        .sort((a, b) => {
          const tA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
          const tB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
          return tB - tA;
        });
      setEntries(flattened);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load persisted agent memory.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    void loadMemories();
  }, [isOpen]);

  if (!isOpen) return null;

  const normalizedQuery = query.trim().toLowerCase();
  const filtered = entries.filter((entry) => {
    if (!normalizedQuery) return true;
    return (
      entry.agentId.toLowerCase().includes(normalizedQuery) ||
      entry.memoryKey.toLowerCase().includes(normalizedQuery) ||
      JSON.stringify(entry.content).toLowerCase().includes(normalizedQuery)
    );
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/40 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl border border-stone-200/80 p-5 space-y-4">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-stone-100">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-200/80 flex items-center justify-center text-amber-600">
              <Database className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-stone-900">Persisted Agent Memory</h3>
              <p className="text-[11px] text-stone-500">
                Real knowledge &amp; task artifacts stored by SUSI, SPY, EURO, and LEX
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => void loadMemories()}
              disabled={isLoading}
              title="Refresh persisted memory"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={onClose}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter persisted memory by agent, key, or content..."
            className="w-full pl-8 pr-3 py-2 text-xs bg-stone-50 border border-stone-200 rounded-xl text-stone-800 focus:outline-none focus:ring-1 focus:ring-amber-500"
          />
        </div>

        {error && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800">
            {error}
          </div>
        )}

        {/* Memory List */}
        {isLoading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-stone-500">
            <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
            Loading persisted agent memory...
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-10 text-center text-xs text-stone-500 border border-dashed border-stone-200 rounded-xl bg-stone-50">
            {entries.length === 0
              ? 'No persisted agent memory recorded yet. Run a multi-agent task to populate memory.'
              : 'No memory records match your filter.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-1">
            {filtered.map((entry) => {
              const isSelected = selectedEntry?.id === entry.id;
              return (
                <div
                  key={entry.id}
                  onClick={() => setSelectedEntry(entry)}
                  className={`p-3 rounded-xl border text-xs cursor-pointer transition-all ${
                    isSelected
                      ? 'bg-amber-50/70 border-amber-300 shadow-xs'
                      : 'bg-stone-50/50 border-stone-200/70 hover:bg-white hover:border-stone-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-stone-200/70 text-stone-700">
                      {entry.agentId}
                    </span>
                    <span className="text-[10px] font-mono text-stone-500">
                      {entry.updatedAt ? new Date(entry.updatedAt).toLocaleString() : 'Persisted'}
                    </span>
                  </div>
                  <div className="font-bold text-stone-900 text-xs mb-1 line-clamp-1">
                    {entry.memoryKey}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Details preview banner */}
        {selectedEntry && (
          <div className="p-3 bg-stone-900 text-white rounded-xl text-xs space-y-1.5 animate-in fade-in duration-150">
            <div className="flex items-center justify-between">
              <span className="font-bold text-amber-400">
                [{selectedEntry.agentId}] {selectedEntry.memoryKey}
              </span>
              <span className="text-[10px] text-stone-400 font-mono">
                {selectedEntry.updatedAt
                  ? new Date(selectedEntry.updatedAt).toLocaleTimeString()
                  : 'Stored'}
              </span>
            </div>
            <pre className="text-stone-300 text-[11px] font-mono leading-relaxed overflow-x-auto max-h-40 whitespace-pre-wrap">
              {JSON.stringify(selectedEntry.content, null, 2)}
            </pre>
          </div>
        )}

        {/* Footer */}
        <div className="flex items-center justify-between pt-2 border-t border-stone-100 text-xs text-stone-500">
          <span>
            Persisted Entries: <strong>{entries.length}</strong>
          </span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 bg-stone-800 hover:bg-stone-900 text-white text-xs font-medium rounded-xl transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
