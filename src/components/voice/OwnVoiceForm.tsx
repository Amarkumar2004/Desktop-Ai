'use client';

import { useEffect, useId, useRef, useState, type ClipboardEvent, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUpRight, CheckCircle2, CircleAlert, Loader2, Volume2 } from 'lucide-react';
import { ExternalLink } from '@/components/team/Markdown';
import { MAX_CONNECTIONS } from '@/lib/ai/providerClient';
import { getStoredProviderConnections, hydrateSecureCredentials, saveOwnVoice } from '@/lib/ai/providerVault';
import { useAuth } from '@/lib/auth/AuthContext';
import { readVoiceId, readVoiceKey, type FoundVoice, type OwnVoice, type OwnVoiceProblem } from '@/lib/voice/ownVoice';
import { findOwnVoice, playSound } from '@/lib/voice/ownVoiceClient';
import { chooseOwnVoice, useOwnVoice } from '@/lib/voice/voiceChoice';
import type { VoiceLang } from '@/types/realtimeVoice';

const field = 'w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-900 outline-none placeholder:text-stone-500 focus:border-amber-500 focus:ring-2 focus:ring-amber-200';
const link = 'inline-flex items-center gap-0.5 font-semibold text-amber-800 underline decoration-amber-300 underline-offset-2 hover:decoration-amber-600';

const KEYS_PAGE = 'https://elevenlabs.io/app/developers/api-keys';
const VOICES_PAGE = 'https://elevenlabs.io/app/voice-lab';
/** Where the user can do something about a problem. */
const PAGES: Partial<Record<OwnVoiceProblem, string>> = {
  key: KEYS_PAGE, permission: KEYS_PAGE, credits: 'https://elevenlabs.io/app/subscription', plan: VOICES_PAGE, voice: VOICES_PAGE, model: VOICES_PAGE,
};
const TYPING_MS = 900;

function Page({ href, children }: { href: string; children: ReactNode }) {
  return <ExternalLink href={href} className={link}>{children}<ArrowUpRight className="h-3 w-3" aria-hidden /></ExternalLink>;
}

/** Takes the key and the ID of a voice or an agent, lets the user hear it and gives it to SUSI. */
export default function OwnVoiceForm({ language, startKey = '', onSaved, onCancel }: {
  language: VoiceLang;
  /** A key that was already entered somewhere else. */
  startKey?: string;
  onSaved: (voice: OwnVoice) => void;
  onCancel?: () => void;
}) {
  const { user, isLoading } = useAuth();
  const { own: saved } = useOwnVoice();
  const [keyText, setKeyText] = useState(startKey);
  const [idText, setIdText] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [check, setCheck] = useState<{ wanted: string; found: FoundVoice }>();
  const [female, setFemale] = useState<boolean>();
  const [playing, setPlaying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  /** Each check lets the voice speak and costs a few credits, so it waits until the typing has ended. */
  const delay = useRef(0);
  const keyId = useId();
  const idId = useId();
  const sexId = useId();

  // Without a new key the saved one is meant.
  const read = readVoiceKey(keyText) ?? (saved && !startKey ? { key: saved.key } : null);
  const key = read && 'key' in read ? read.key : '';
  const id = readVoiceId(idText);
  const wanted = key && id ? JSON.stringify([key, id, language, attempt]) : '';

  useEffect(() => {
    void hydrateSecureCredentials().catch((reason: Error) => setError(reason.message));
  }, []);

  useEffect(() => {
    if (!wanted) return;
    const [key, id, language] = JSON.parse(wanted) as [string, string, VoiceLang];
    const controller = new AbortController();
    const timer = setTimeout(() => {
      findOwnVoice({ key, id, language }, controller.signal)
        .catch((): FoundVoice => ({ problem: 'offline', message: 'SUSI could not be reached. Check that it is still running.' }))
        .then((found) => { if (!controller.signal.aborted) setCheck({ wanted, found }); });
    }, delay.current);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [wanted]);

  const found = check?.wanted === wanted ? check.found : undefined;
  const voice = found && 'voice' in found ? found.voice : undefined;
  const problem = found && 'problem' in found ? found : undefined;
  const speaksAsWoman = female ?? voice?.female ?? true;

  const change = (set: (text: string) => void, text: string, wait = TYPING_MS) => {
    delay.current = wait;
    setFemale(undefined);
    setError('');
    set(text);
  };
  /** A paste is complete, so the check can begin at once. The field then shows what was found in it. */
  const pasteKey = (event: ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault();
    const text = event.clipboardData.getData('text').trim();
    const pasted = readVoiceKey(text);
    if (!pasted || 'problem' in pasted) return change(setKeyText, text, 0);
    change(setKeyText, pasted.key, 0);
    // Whoever copies both together, for example from a list of settings, need not take them apart.
    const id = readVoiceId(text);
    if (id && id !== pasted.key) setIdText(id);
  };
  const pasteId = (event: ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault();
    const text = event.clipboardData.getData('text').trim();
    change(setIdText, readVoiceId(text) ?? text, 0);
  };

  const listen = async () => {
    if (!found || !('sample' in found) || playing) return;
    setPlaying(true);
    await playSound(Uint8Array.from(atob(found.sample), (letter) => letter.charCodeAt(0)).buffer)
      .catch(() => setError('This PC could not play the sound.'));
    setPlaying(false);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!voice || saving) return;
    setError('');
    setSaving(true);
    const chosen: OwnVoice = { ...voice, key, female: speaksAsWoman };
    try {
      await saveOwnVoice(chosen, user?.id ?? null);
      chooseOwnVoice(true);
      onSaved(chosen);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The voice could not be saved. Try again.');
      setSaving(false);
    }
  };

  if (!user) {
    return isLoading ? null : <p className="text-sm text-stone-700">Your voice belongs to your account. <Link href="/login" className={link}>Sign in</Link> first.</p>;
  }
  const full = !saved && getStoredProviderConnections().length >= MAX_CONNECTIONS;

  return (
    <form onSubmit={(event) => void save(event)} className="space-y-4" autoComplete="off">
      <div>
        <label htmlFor={keyId} className="mb-1.5 block text-xs font-bold text-stone-800">ElevenLabs API key</label>
        <input id={keyId} type="password" value={keyText} spellCheck={false} autoComplete="off" placeholder={saved && !startKey ? `Your saved key ••••${saved.key.slice(-4)}` : 'sk_…'}
          onPaste={pasteKey} onChange={(event) => change(setKeyText, event.target.value)} className={`${field} ${keyText ? 'font-mono' : ''}`} />
        {read && 'problem' in read
          ? <p role="alert" className="mt-1.5 text-xs text-rose-800">{read.problem}</p>
          : <p className="mt-1.5 text-[11px] leading-relaxed text-stone-600"><Page href={KEYS_PAGE}>Create a key</Page> and allow it Text to Speech and Voices (Read). Without that a new key can do nothing.</p>}
      </div>
      <div>
        <label htmlFor={idId} className="mb-1.5 block text-xs font-bold text-stone-800">Voice ID or Agent ID</label>
        {/* With a key from elsewhere only the ID is missing. */}
        <input id={idId} type="text" value={idText} autoFocus={Boolean(startKey)} spellCheck={false} autoComplete="off" autoCapitalize="off" placeholder={saved ? `Now: ${saved.name}` : 'For example 21m00Tcm4TlvDq8ikWAM or agent_…'}
          onPaste={pasteId} onChange={(event) => change(setIdText, event.target.value)} className={`${field} ${idText ? 'font-mono' : ''}`} />
        {idText.trim() && !id
          ? <p role="alert" className="mt-1.5 text-xs text-rose-800">This is not a complete ID. A voice has 20 letters and digits, an agent begins with &quot;agent_&quot;.</p>
          : <p className="mt-1.5 text-[11px] leading-relaxed text-stone-600">In <Page href={VOICES_PAGE}>My Voices</Page> open the three dots of a voice and choose Copy voice ID. From an agent SUSI takes only the voice.</p>}
      </div>

      <div aria-live="polite" className="space-y-3 empty:hidden">
        {wanted && !found && <p role="status" className="flex items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 text-xs text-stone-800"><Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-600 motion-reduce:animate-none" aria-hidden /> Asking ElevenLabs for this voice</p>}
        {problem && (
          <div role="alert" className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-relaxed text-rose-900">
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden />
            <div className="space-y-1">
              <p>{problem.message}</p>
              <p className="flex gap-4">
                <button type="button" onClick={() => { delay.current = 0; setAttempt(attempt + 1); }} className="font-bold underline underline-offset-2">Try again</button>
                {PAGES[problem.problem] && <ExternalLink href={PAGES[problem.problem]!} className="inline-flex items-center gap-0.5 font-bold underline underline-offset-2">Open ElevenLabs<ArrowUpRight className="h-3 w-3" aria-hidden /></ExternalLink>}
              </p>
            </div>
          </div>
        )}
        {voice && (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-stone-800">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden />
              <p className="min-w-0 flex-1"><strong className="text-stone-900">{voice.name}</strong>{voice.agent ? `, the voice of ${voice.agent},` : ''} can speak for SUSI.</p>
              <button type="button" onClick={() => void listen()} disabled={playing} className="flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-60">
                <Volume2 className="h-3.5 w-3.5" aria-hidden /> {playing ? 'Playing' : 'Listen'}
              </button>
            </div>
            <div className="flex items-center justify-between gap-3">
              <label htmlFor={sexId} className="text-xs text-stone-700">In Hindi, SUSI says</label>
              <select id={sexId} value={speaksAsWoman ? 'woman' : 'man'} onChange={(event) => setFemale(event.target.value === 'woman')} className="rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs font-semibold text-stone-900">
                <option value="woman">करती हूँ (a woman)</option>
                <option value="man">करता हूँ (a man)</option>
              </select>
            </div>
          </>
        )}
      </div>

      {full && <p role="alert" className="text-xs font-semibold text-rose-800">Your account holds {MAX_CONNECTIONS} services. Remove one before you add a voice.</p>}
      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-relaxed text-rose-900">{error}</p>}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <p className="mr-auto max-w-[17rem] text-[11px] leading-relaxed text-stone-600">What SUSI says goes to ElevenLabs and uses the credits of your account there.</p>
        {onCancel && <button type="button" onClick={onCancel} className="rounded-xl px-3 py-2 text-xs font-semibold text-stone-600 hover:bg-stone-100">Cancel</button>}
        <button type="submit" disabled={!voice || saving || full} className="flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-amber-600 disabled:opacity-50">
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />}{saving ? 'Saving' : 'Use this voice'}
        </button>
      </div>
    </form>
  );
}
