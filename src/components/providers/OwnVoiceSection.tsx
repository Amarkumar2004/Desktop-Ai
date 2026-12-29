'use client';

import { useState } from 'react';
import { Plus, SlidersHorizontal, Trash2, Volume2 } from 'lucide-react';
import OwnVoiceForm from '@/components/voice/OwnVoiceForm';
import { saveOwnVoice } from '@/lib/ai/providerVault';
import { hearOwnVoice } from '@/lib/voice/ownVoiceClient';
import { chooseOwnVoice, savedLanguage, useOwnVoice } from '@/lib/voice/voiceChoice';
import Dialog from './Dialog';

const action = 'flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition-colors hover:bg-stone-100 hover:text-stone-900 disabled:opacity-50';

/** The voice that the user has at ElevenLabs. It stands below the keys, because it does not answer but only speaks. */
export default function OwnVoiceSection({ owner, onNotice }: { owner: string; onNotice: (text: string) => void }) {
  const { own, inUse } = useOwnVoice();
  const [changing, setChanging] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState<'playing' | 'removing' | ''>('');
  const [problem, setProblem] = useState('');

  const run = async (what: 'playing' | 'removing', work: () => Promise<void>) => {
    if (busy) return;
    setProblem('');
    setBusy(what);
    await work().catch((reason: Error) => setProblem(reason.message));
    setBusy('');
  };

  return (
    <section aria-labelledby="own-voice" className="space-y-3 pt-2">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="own-voice" className="text-sm font-bold text-stone-900">Voice from ElevenLabs</h2>
          <p className="text-[11px] text-stone-600">Optional. With your ElevenLabs key and the ID of a voice or an agent, SUSI speaks with that voice.</p>
        </div>
        {!own && <button type="button" onClick={() => setChanging(true)} className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-4 py-2 text-xs font-bold text-stone-800 hover:bg-stone-50"><Plus className="h-3.5 w-3.5" aria-hidden /> Add a voice</button>}
      </div>
      {own && (
        <div className="space-y-3 rounded-2xl border border-stone-200/80 bg-white p-4 shadow-2xs">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
            <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-amber-200/80 bg-amber-100 text-amber-900"><Volume2 className="h-4 w-4" /></span>
            <div className="min-w-0 flex-1 basis-48">
              <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-bold text-stone-900">
                <span className="truncate">{own.name}</span>
                <span className={`rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${inUse ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-stone-200 bg-stone-100 text-stone-700'}`}>{inUse ? 'Speaks for SUSI' : 'Not in use here'}</span>
              </h3>
              <p className="mt-0.5 truncate text-[11px] text-stone-600">{own.agent && <>Voice of {own.agent} · </>}<span className="font-mono">••••{own.key.slice(-4)} · {own.model}</span></p>
            </div>
            <div className="flex items-center gap-1.5">
              {!inUse && <button type="button" className={action} onClick={() => chooseOwnVoice(true)}>Use it</button>}
              <button type="button" className={action} disabled={Boolean(busy)} onClick={() => void run('playing', () => hearOwnVoice(own, savedLanguage()))}><Volume2 className="h-3.5 w-3.5" aria-hidden /> {busy === 'playing' ? 'Playing' : 'Listen'}</button>
              <button type="button" className={action} disabled={Boolean(busy)} onClick={() => setChanging(true)}><SlidersHorizontal className="h-3.5 w-3.5" aria-hidden /> Change</button>
              <button type="button" disabled={Boolean(busy)} onClick={() => setRemoving(true)} aria-label={`Remove the voice ${own.name}`} title="Remove" className="rounded-lg p-1.5 text-stone-500 transition-colors hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button>
            </div>
          </div>
          {problem && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs leading-relaxed text-rose-900">{problem}</p>}
        </div>
      )}

      {changing && (
        <Dialog title="A voice from ElevenLabs" onClose={() => setChanging(false)}>
          <OwnVoiceForm language={savedLanguage()} onCancel={() => setChanging(false)} onSaved={(voice) => {
            setChanging(false);
            setProblem('');
            onNotice(`${voice.name} now speaks for SUSI`);
          }} />
        </Dialog>
      )}
      {removing && own && (
        <Dialog title={`Remove the voice ${own.name}?`} onClose={() => setRemoving(false)}>
          <p className="text-xs leading-relaxed text-stone-700">SUSI deletes the ElevenLabs key ••••{own.key.slice(-4)} from your account and speaks with its other voices again. At ElevenLabs nothing changes.</p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => setRemoving(false)} className="rounded-xl px-3 py-2 text-xs font-semibold text-stone-600 hover:bg-stone-100">Keep it</button>
            <button type="button" onClick={() => { setRemoving(false); void run('removing', () => saveOwnVoice(null, owner)); }} className="rounded-xl bg-rose-700 px-4 py-2 text-xs font-bold text-white hover:bg-rose-800">Remove voice</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
