'use client';

import React, { useState } from 'react';
import { FileCode2, Hammer } from 'lucide-react';
import ProjectBuilder from '@/components/team/ProjectBuilder';
import type { VoiceMode } from '@/types/realtimeVoice';
import CodeAssistantView from './CodeAssistantView';

const MODES = [
  { id: 'project', label: 'Whole project', icon: Hammer },
  { id: 'files', label: 'Quick code', icon: FileCode2 },
] as const;

/** The Code page: the agent team builds whole projects, LEX writes and repairs single files at once. */
export default function CodeStudioView({ mode: aiMode }: { mode?: VoiceMode }) {
  const [mode, setMode] = useState<(typeof MODES)[number]['id']>('project');
  // Kept after the first visit, so that nothing that was typed or is being written is lost.
  const [filesOpened, setFilesOpened] = useState(false);
  /** A request that the code helper handed to the team. The number makes the same words count again. */
  const [draft, setDraft] = useState({ text: '', number: 0 });
  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-5">
      <div role="tablist" aria-label="What to make" className="inline-flex rounded-xl border border-stone-200 bg-stone-100 p-1">
        {MODES.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" role="tab" aria-selected={mode === id} aria-controls={`code-${id}`} onClick={() => { setMode(id); if (id === 'files') setFilesOpened(true); }}
            className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-colors ${mode === id ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'}`}>
            <Icon className="h-3.5 w-3.5" /> {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="code-project" hidden={mode !== 'project'}><ProjectBuilder key={draft.number} draft={draft.text} /></div>
      {filesOpened && (
        <div role="tabpanel" id="code-files" hidden={mode !== 'files'}>
          <CodeAssistantView mode={aiMode} onWholeProject={(text) => { setDraft({ text, number: draft.number + 1 }); setMode('project'); }} />
        </div>
      )}
    </div>
  );
}
