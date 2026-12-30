'use client';

import React, { useState } from 'react';
import { Code2, FileCode2, Hammer } from 'lucide-react';
import PageTitle from '@/components/common/PageTitle';
import ProjectBuilder from '@/components/team/ProjectBuilder';
import type { VoiceMode } from '@/types/realtimeVoice';
import CodeAssistantView from './CodeAssistantView';

const MODES = [
  { id: 'project', label: 'Whole project', text: 'The team builds a whole website or tool from your words and tests it.', icon: Hammer },
  { id: 'files', label: 'Quick code', text: 'LEX writes or repairs single files at once.', icon: FileCode2 },
] as const;

/** The Code page: the agent team builds whole projects, LEX writes and repairs single files at once. */
export default function CodeStudioView({ mode: aiMode }: { mode?: VoiceMode }) {
  const [mode, setMode] = useState<(typeof MODES)[number]['id']>('project');
  // Kept after the first visit, so that nothing that was typed or is being written is lost.
  const [filesOpened, setFilesOpened] = useState(false);
  /** A request that the code helper handed to the team. The number makes the same words count again. */
  const [draft, setDraft] = useState({ text: '', number: 0 });
  return (
    <div className="space-y-5 animate-in fade-in">
      <PageTitle icon={Code2} title="Code" text={MODES.find(({ id }) => id === mode)?.text}>
        <div role="tablist" aria-label="What to make" className="flex rounded-xl bg-stone-200/60 p-1">
          {MODES.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" role="tab" aria-selected={mode === id} aria-controls={`code-${id}`} onClick={() => { setMode(id); if (id === 'files') setFilesOpened(true); }}
              className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${mode === id ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-600 hover:text-stone-900'}`}>
              <Icon className={`h-4 w-4 ${mode === id ? 'text-amber-600' : ''}`} aria-hidden /> {label}
            </button>
          ))}
        </div>
      </PageTitle>
      <div role="tabpanel" id="code-project" hidden={mode !== 'project'}><ProjectBuilder key={draft.number} draft={draft.text} /></div>
      {filesOpened && (
        <div role="tabpanel" id="code-files" hidden={mode !== 'files'}>
          <CodeAssistantView mode={aiMode} onWholeProject={(text) => { setDraft({ text, number: draft.number + 1 }); setMode('project'); }} />
        </div>
      )}
    </div>
  );
}
