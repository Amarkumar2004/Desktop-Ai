'use client';

import { useEffect, useState } from 'react';
import { Mic, Volume2 } from 'lucide-react';
import { captureAudio, installedVoices, playSample } from '@/lib/desktop/setupAudio';
import { recordingHasSignal } from '@/lib/voice/encodeSpeechWav';
import { VOICE_LANGUAGES, type VoiceLang } from '@/types/realtimeVoice';
import { hearOwnVoice } from '@/lib/voice/ownVoiceClient';
import { useOwnVoice } from '@/lib/voice/voiceChoice';
import { NumberedStep, secondary, type Work } from './parts';
import VoiceChoice from './VoiceChoice';

/** The language, the voice, the microphone and the speaker, one after the other. */
export default function VoiceStep({ language, heard, played, canHear, naturalVoice, work, onLanguage, onHeard, onPlayed, onAddKey }: {
  language: VoiceLang;
  heard: boolean;
  played: boolean;
  /** One of the connected services turns speech into text. */
  canHear: boolean;
  /** One of them has a voice of its own. */
  naturalVoice: boolean;
  work: Work;
  onLanguage: (language: VoiceLang) => void;
  onHeard: (heard: boolean) => void;
  onPlayed: (played: boolean) => void;
  onAddKey: () => void;
}) {
  const { own, inUse } = useOwnVoice();
  const ownVoice = inUse ? own : null;
  const [hindiVoice, setHindiVoice] = useState(true);
  useEffect(() => {
    let active = true;
    void installedVoices().then((voices) => { if (active) setHindiVoice(voices.some(({ lang }) => /^hi\b/i.test(lang))); });
    return () => { active = false; };
  }, []);
  const { busy, run } = work;

  return (
    <ol>
      <NumberedStep number={1} title="Choose the language you speak" state="now">
        <select aria-label="Language" value={language} disabled={Boolean(busy)} onChange={(event) => onLanguage(event.target.value as VoiceLang)} className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm font-semibold text-stone-900">
          {Object.entries(VOICE_LANGUAGES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </NumberedStep>
      <NumberedStep number={2} title="Choose the voice that you hear" state="now">
        <VoiceChoice language={language} work={work} />
      </NumberedStep>
      <NumberedStep number={3} title="Test the microphone" state={heard ? 'done' : 'now'} note={heard ? 'SUSI can hear you' : undefined}>
        <p className="text-sm text-stone-700">Press the button and say something for four seconds. Nothing is stored or sent.</p>
        <button type="button" className={secondary} disabled={Boolean(busy)} onClick={() => run('Speak now', async () => {
          if (!await recordingHasSignal(await captureAudio())) throw new Error('Nothing was heard. Check the microphone and its mute switch, then speak during the test.');
          onHeard(true);
        })}><Mic className="h-4 w-4" aria-hidden /> Test the microphone</button>
        {!canHear && (
          <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-950">
            To understand your words, SUSI needs a key of Google Gemini, Groq, OpenAI or FreeLLMAPI. All but OpenAI have free ones.{' '}
            <button type="button" className="font-bold underline underline-offset-2" disabled={Boolean(busy)} onClick={onAddKey}>Add a key</button>
          </p>
        )}
      </NumberedStep>
      <NumberedStep number={4} title="Test the speaker" state={played ? 'done' : 'now'} note={played ? 'You should have heard a sentence' : undefined}>
        <p className="text-sm text-stone-700">
          {ownVoice ? 'You hear a sentence with your voice from ElevenLabs.' : naturalVoice ? 'SUSI speaks with a natural voice of Google. The voice of Windows, which you hear in this test, is only used when that is not possible.' : 'Windows reads the answers aloud. With a key of Google Gemini, also inside FreeLLMAPI, SUSI has a natural voice.'}
          {!ownVoice && language === 'hi-IN' && !hindiVoice && ' This PC has no Hindi voice yet. You can add one in the Windows settings under Time & language, Speech, Add voices.'}
        </p>
        <button type="button" className={secondary} disabled={Boolean(busy)} onClick={() => run('Reading a sentence aloud', async () => { await (ownVoice ? hearOwnVoice(ownVoice, language) : playSample(language)); onPlayed(true); })}><Volume2 className="h-4 w-4" aria-hidden /> Test the speaker</button>
      </NumberedStep>
    </ol>
  );
}
