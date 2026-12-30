'use client';

import React from 'react';
import { Check, ChevronDown, Cloud, HardDrive, Sparkles, type LucideIcon } from 'lucide-react';
import { useMenu } from '@/lib/hooks/useMenu';
import type { VoiceMode } from '@/types/realtimeVoice';

export const AI_MODES: Record<VoiceMode, { label: string; text: string; icon: LucideIcon }> = {
  auto: { label: 'Auto', text: 'Takes what works: a connected AI service or the AI on this PC.', icon: Sparkles },
  online: { label: 'Online', text: 'Only the AI services that you have connected.', icon: Cloud },
  offline: { label: 'Offline', text: 'Only the AI on this PC (Ollama). Works without internet.', icon: HardDrive },
};

/** Which AI answers. All choices are explained, so that nobody has to try them out. */
export default function AiModeMenu({ mode, onChange }: { mode: VoiceMode; onChange: (mode: VoiceMode) => void }) {
  const { open, setOpen, root } = useMenu();
  const { label, icon: Icon } = AI_MODES[mode];
  return (
    <div ref={root} className="sm:relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`AI: ${label}`}
        title="Which AI answers"
        onClick={() => setOpen(!open)}
        className="btn btn-plain h-10 max-sm:w-10 max-sm:px-0"
      >
        <Icon className={`h-4 w-4 ${mode === 'offline' ? 'text-amber-600' : 'text-emerald-600'}`} aria-hidden />
        <span className="hidden sm:inline">{label}</span>
        <ChevronDown className={`hidden h-3.5 w-3.5 text-stone-400 transition-transform sm:block ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label="Which AI answers" className="absolute top-full z-50 mt-2 w-80 rounded-2xl border border-stone-200 bg-white p-1.5 shadow-xl animate-in fade-in slide-in-from-top max-sm:inset-x-3 max-sm:mt-1 max-sm:w-auto sm:right-0">
          {(Object.keys(AI_MODES) as VoiceMode[]).map((id) => {
            const { label: name, text, icon: Mark } = AI_MODES[id];
            const chosen = id === mode;
            return (
              <button
                key={id}
                type="button"
                role="menuitemradio"
                aria-checked={chosen}
                onClick={() => { setOpen(false); onChange(id); }}
                className={`flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${chosen ? 'bg-amber-50' : 'hover:bg-stone-50'}`}
              >
                <Mark className={`mt-0.5 h-4 w-4 shrink-0 ${chosen ? 'text-amber-600' : 'text-stone-500'}`} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold text-stone-900">{name}</span>
                  <span className="block text-[12px] leading-snug text-stone-600">{text}</span>
                </span>
                {chosen && <Check className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
