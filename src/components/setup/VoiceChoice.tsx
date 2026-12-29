'use client';

import { useState } from 'react';
import { AudioLines, Star, Volume2 } from 'lucide-react';
import OwnVoiceForm from '@/components/voice/OwnVoiceForm';
import { hearOwnVoice } from '@/lib/voice/ownVoiceClient';
import { chooseOwnVoice, useOwnVoice } from '@/lib/voice/voiceChoice';
import type { VoiceLang } from '@/types/realtimeVoice';
import { secondary, type Work } from './parts';

const VOICES = [
  { id: 'susi', icon: Star, title: 'The voice of SUSI', text: 'Nothing to set up.' },
  { id: 'own', icon: AudioLines, title: 'Your voice from ElevenLabs', text: 'With an API key and the ID of a voice or an agent.' },
] as const;

/** Whose voice the user hears. Most people leave it as it is. */
export default function VoiceChoice({ language, work }: { language: VoiceLang; work: Work }) {
  const { own, inUse } = useOwnVoice();
  const [picked, setPicked] = useState<'susi' | 'own'>();
  const [changing, setChanging] = useState(false);
  const choice = picked ?? (inUse ? 'own' : 'susi');
  const pick = (id: 'susi' | 'own') => {
    setPicked(id);
    chooseOwnVoice(id === 'own');
  };

  return (
    <>
      <div role="radiogroup" aria-label="Voice" className="grid gap-3 sm:grid-cols-2">
        {VOICES.map(({ id, icon: Icon, title, text }) => (
          <label key={id} className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-amber-500 ${choice === id ? 'border-amber-500 bg-amber-50' : 'border-stone-200 hover:bg-stone-50'}`}>
            <input type="radio" name="voice" className="sr-only" checked={choice === id} disabled={Boolean(work.busy)} onChange={() => pick(id)} />
            <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${choice === id ? 'text-amber-700' : 'text-stone-500'}`} aria-hidden />
            <span>
              <span className="block text-sm font-bold text-stone-900">{title}</span>
              <span className="block text-sm text-stone-700">{text}</span>
            </span>
          </label>
        ))}
      </div>
      {choice === 'own' && (own && !changing ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm">
          <p className="min-w-0 flex-1 text-stone-700"><strong className="text-stone-900">{own.name}</strong> speaks for SUSI.</p>
          <button type="button" className={secondary} disabled={Boolean(work.busy)} onClick={() => work.run('Asking ElevenLabs', () => hearOwnVoice(own, language))}><Volume2 className="h-4 w-4" aria-hidden /> Listen</button>
          <button type="button" className="text-sm font-semibold text-amber-800 underline underline-offset-2" disabled={Boolean(work.busy)} onClick={() => setChanging(true)}>Change</button>
        </div>
      ) : (
        <div className="rounded-2xl border border-stone-200 bg-[#FDFBF7] p-4">
          <OwnVoiceForm language={language} onSaved={() => setChanging(false)} onCancel={own ? () => setChanging(false) : undefined} />
        </div>
      ))}
    </>
  );
}
