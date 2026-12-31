'use client';

import { HardDrive } from 'lucide-react';
import LocalAi from '@/components/setup/LocalAi';
import { readyModel, useLocalAi } from '@/lib/desktop/localAi';
import type { VoiceMode } from '@/types/realtimeVoice';
import WindowFrame from './WindowFrame';

/** The AI on this PC: what fits, and everything that it needs. */
export default function OfflineAiModal({ mode, onMode, onClose }: { mode: VoiceMode; onMode: (mode: VoiceMode) => void; onClose: () => void }) {
  const ai = useLocalAi();
  const ready = !ai.step && readyModel(ai);
  return (
    <WindowFrame
      icon={HardDrive}
      title="Offline AI"
      text="An AI on this PC. Free, private and without internet."
      width="max-w-xl"
      onClose={onClose}
      footer={ready ? (
        <>
          <p className="min-w-0 flex-1 text-[12px] text-stone-600">{mode === 'offline' ? 'SUSI uses only the AI on this PC.' : mode === 'auto' ? 'SUSI takes it when no key is connected.' : 'SUSI uses only your keys.'}</p>
          {mode === 'offline'
            ? <button type="button" onClick={() => onMode('auto')} className="btn btn-plain">Back to Auto</button>
            : <button type="button" onClick={() => { onMode('offline'); onClose(); }} className="btn btn-primary">Work offline now</button>}
        </>
      ) : undefined}
    >
      <LocalAi ai={ai} />
    </WindowFrame>
  );
}
