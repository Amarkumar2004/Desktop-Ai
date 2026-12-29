'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import Dialog from '@/components/providers/Dialog';
import { LIVE_VOICES, isLiveVoice, type LiveVoiceName } from '@/lib/voice/live/shared';
import type { VoiceAssistant } from '@/lib/voice/useVoiceAssistant';
import OwnVoiceForm from './OwnVoiceForm';

const GROUPS = [
  { label: 'Female voices', female: true },
  { label: 'Male voices', female: false },
].map(({ label, female }) => ({
  label, names: (Object.keys(LIVE_VOICES) as LiveVoiceName[]).filter((name) => LIVE_VOICES[name].female === female),
}));

/** Chooses the voice of SUSI: one of Google's, or the one that the user has at ElevenLabs. */
export default function VoiceSelect({ voice, className }: { voice: VoiceAssistant; className: string }) {
  const [adding, setAdding] = useState(false);
  const close = () => setAdding(false);
  return (
    <>
      <select
        aria-label="Voice of SUSI"
        title="Voice of SUSI"
        value={voice.voice}
        onChange={({ target: { value } }) => {
          if (value === 'add') setAdding(true);
          else if (value === 'own' || isLiveVoice(value)) voice.setVoice(value);
        }}
        className={className}
      >
        {GROUPS.map(({ label, names }) => (
          <optgroup key={label} label={label}>
            {names.map((name) => <option key={name} value={name}>{`${name} (${LIVE_VOICES[name].style})`}</option>)}
          </optgroup>
        ))}
        <optgroup label="ElevenLabs">
          {voice.ownVoice && <option value="own">{voice.ownVoice.name}</option>}
          <option value="add">{voice.ownVoice ? 'Another ElevenLabs voice…' : 'Add your ElevenLabs voice…'}</option>
        </optgroup>
      </select>
      {/* Outside of what surrounds the list, because a click inside a label would open the list again. */}
      {adding && createPortal(
        <Dialog title="A voice from ElevenLabs" onClose={close}>
          <OwnVoiceForm language={voice.language} onSaved={close} onCancel={close} />
        </Dialog>,
        document.body,
      )}
    </>
  );
}
