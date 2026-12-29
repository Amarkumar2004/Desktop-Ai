'use client';

import { useEffect, useId, useMemo, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowUpRight, CheckCircle2, CircleAlert, Eye, EyeOff, Loader2 } from 'lucide-react';
import { ExternalLink } from '@/components/team/Markdown';
import OwnVoiceForm from '@/components/voice/OwnVoiceForm';
import { AI_PROVIDERS, aiProvider } from '@/data/aiProviders';
import { readPastedKey } from '@/lib/ai/keyDetection';
import { getOwnVoice } from '@/lib/ai/providerVault';
import { MAX_CONNECTIONS, buildConnection, readKeyModels, testModel, type KeyModels, type KeyProblem, type ProviderKeyInput } from '@/lib/ai/providerClient';
import { savedLanguage } from '@/lib/voice/voiceChoice';
import type { AiProviderConfig, AiProviderId, ProviderConnectionMetadata } from '@/types/aiProviders';
import ModelList from './ModelList';
import UseSwitches from './UseSwitches';

const field = 'w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-900 outline-none placeholder:text-stone-500 focus:border-amber-500 focus:ring-2 focus:ring-amber-200';
const link = 'inline-flex items-center gap-0.5 font-semibold text-amber-800 underline decoration-amber-300 underline-offset-2 hover:decoration-amber-600';

const looksLikeAddress = (text: string) => /^https?:\/\/[^\s/]+/.test(text);

function KeyPages({ providers }: { providers: AiProviderConfig[] }) {
  return (
    <ul className="divide-y divide-stone-100">
      {providers.map(({ id, name, description, free, keyPage, keyPageLabel }) => (
        <li key={id} className="flex items-center justify-between gap-3 py-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-stone-900">{name}</p>
            <p className="text-[11px] leading-snug text-stone-600">{free ?? description}</p>
          </div>
          {keyPage && <ExternalLink href={keyPage} className={`shrink-0 text-xs ${link}`}>{keyPageLabel ?? 'Get a key'}<ArrowUpRight className="h-3 w-3" aria-hidden /></ExternalLink>}
        </li>
      ))}
    </ul>
  );
}

/** Paste a key: SUSI recognises whose it is, reads which models it can use and saves it after a test. */
export default function AddKeyForm({ connections, start, onSave, onVoice, onCancel }: {
  connections: ProviderConnectionMetadata[];
  /** The service that is assumed until the key says something else. */
  start?: AiProviderId;
  onSave: (connection: ProviderConnectionMetadata) => Promise<void>;
  /** The key was one of ElevenLabs, and its voice now speaks for SUSI. */
  onVoice?: (name: string) => void;
  onCancel?: () => void;
}) {
  const [pasted, setPasted] = useState('');
  const [visible, setVisible] = useState(false);
  const [choice, setChoice] = useState<AiProviderId>();
  const [ownAddress, setOwnAddress] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [check, setCheck] = useState<{ id: string; found?: KeyModels; problem?: KeyProblem }>();
  const [picked, setPicked] = useState('');
  const [uses, setUses] = useState({ voice: true, chat: true, code: true });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [voiceName, setVoiceName] = useState('');
  /** Typing is not finished with the first letter, a paste is. */
  const delay = useRef(0);
  /** The check waits for the end of the typing. Enter does not wait. */
  const waiting = useRef(false);
  /** Enter was pressed before the models were there, so they get the focus when they come. */
  const toModels = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const keyId = useId();
  const addressId = useId();
  const serviceId = useId();

  const key = useMemo(() => readPastedKey(pasted), [pasted]);
  const provider = choice ?? (key?.sure ? key.providers[0] : start);
  const config = provider ? aiProvider(provider) : undefined;
  /** Typed, or copied together with the key. Without it SUSI looks for the program itself. */
  const givenAddress = ownAddress ?? key?.address;
  const ready = Boolean(key && !key.problem && config && (!config.ownAddress || looksLikeAddress(givenAddress ?? config.baseUrl)));
  const id = ready ? JSON.stringify([provider, key!.key, config!.ownAddress ? givenAddress?.trim() ?? null : null, attempt]) : '';

  useEffect(() => {
    if (!id) return;
    const [service, apiKey, baseUrl] = JSON.parse(id) as [AiProviderId, string, string | null];
    const controller = new AbortController();
    waiting.current = delay.current > 0;
    const timer = setTimeout(() => {
      waiting.current = false;
      readKeyModels({ provider: service, apiKey, baseUrl: baseUrl ?? undefined }, controller.signal).then(
        (found) => setCheck({ id, found }),
        (problem: KeyProblem) => { if (!controller.signal.aborted) setCheck({ id, problem }); },
      );
    }, delay.current);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [id]);

  const result = check?.id === id ? check : undefined;
  const found = result?.found;
  const address = givenAddress ?? found?.address ?? config?.baseUrl ?? '';
  const model = found?.models.some((item) => item.id === picked) ? picked : found?.recommended ?? '';
  const previous = connections.find((connection) => connection.provider === provider);
  // The voice from ElevenLabs takes one of the places.
  const full = !previous && connections.length + (getOwnVoice() ? 1 : 0) >= MAX_CONNECTIONS;
  const costs = found && !config?.allFree && !found.models.find((item) => item.id === model)?.free;

  const showModels = () => list.current?.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus();
  useEffect(() => {
    if (!found || !toModels.current) return;
    toModels.current = false;
    showModels();
  }, [found]);

  /** Enter shows the models of the key at once. In the list it saves the chosen one. */
  const enter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (found) return showModels();
    toModels.current = true;
    if (!waiting.current && !result?.problem) return;
    delay.current = 0;
    setAttempt(attempt + 1);
  };

  const read = (text: string, wait: number) => {
    delay.current = wait;
    toModels.current = false;
    setPasted(text);
    setChoice(undefined);
    setOwnAddress(undefined);
    setError('');
  };
  const paste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData('text');
    // A whole line such as OPENAI_API_KEY=… is understood, but a password field would join its lines.
    if (!readPastedKey(text)) return;
    event.preventDefault();
    read(text, 0);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!found || !key || !provider || saving || full) return;
    setError('');
    setSaving(true);
    const input: ProviderKeyInput = { provider, apiKey: key.key, baseUrl: config?.ownAddress ? address.trim() : undefined };
    try {
      let answered = found.tested === model;
      if (!answered && !found.note) {
        await testModel({ ...input, model });
        answered = true;
      }
      await onSave(buildConnection({ key: input, model, found, uses, answered, previous }));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The key could not be saved. Try again.');
      setSaving(false);
    }
  };

  if (key?.voice) {
    return (
      <div className="space-y-4">
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-900">This is a key of ElevenLabs. It cannot answer questions, but it gives SUSI a voice.</p>
        <OwnVoiceForm language={savedLanguage()} startKey={key.key} onCancel={() => read('', 0)} onSaved={({ name }) => { read('', 0); setVoiceName(name); onVoice?.(name); }} />
      </div>
    );
  }

  return (
    <form onSubmit={(event) => void save(event)} className="space-y-4" autoComplete="off">
      {voiceName && !pasted && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs leading-relaxed text-emerald-900"><strong>{voiceName}</strong> now speaks for SUSI. To think, SUSI also needs the key of an AI.</p>}
      <div>
        <label htmlFor={keyId} className="mb-1.5 block text-xs font-bold text-stone-800">Paste your API key</label>
        <div className="relative">
          <input id={keyId} autoFocus type={visible ? 'text' : 'password'} value={key?.key ?? pasted} spellCheck={false} autoComplete="off" autoCapitalize="off"
            placeholder="From any AI service. SUSI finds out which one." onPaste={paste} onKeyDown={enter} onChange={(event) => read(event.target.value, 700)} className={`${field} pr-10 ${key ? 'font-mono' : ''}`} />
          <button type="button" onClick={() => setVisible(!visible)} aria-label={visible ? 'Hide the key' : 'Show the key'} className="absolute inset-y-0 right-0 grid w-10 place-items-center text-stone-500 hover:text-stone-900">
            {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
      </div>

      <div aria-live="polite" className="space-y-4">
        {key?.problem && <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-900">{key.problem}</p>}

        {key && !key.problem && !config && (
          <div className="space-y-2 rounded-xl border border-stone-200 bg-stone-50 p-3">
            <p className="text-xs font-semibold text-stone-800">Which service is this key from?</p>
            <p className="text-[11px] text-stone-600">Its form does not say it clearly, and SUSI sends keys only to their own service.</p>
            <div className="flex flex-wrap gap-1.5">
              {key.providers.map((guess) => (
                <button key={guess} type="button" onClick={() => { delay.current = 0; setChoice(guess); }} className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-900 hover:bg-amber-50">{aiProvider(guess)?.name}</button>
              ))}
            </div>
          </div>
        )}

        {key && !key.problem && (
          <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-3 py-2 ${found ? 'border-emerald-200 bg-emerald-50' : result?.problem ? 'border-rose-200 bg-rose-50' : 'border-stone-200 bg-stone-50'}`}>
            {config && (
              <p role="status" className="flex min-w-0 items-center gap-2 text-xs text-stone-800">
                {found ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden />
                  : result?.problem ? <CircleAlert className="h-4 w-4 shrink-0 text-rose-700" aria-hidden />
                    : id && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-600 motion-reduce:animate-none" aria-hidden />}
                <span>
                  <strong className="text-stone-900">{config.name} key.</strong>{' '}
                  {found ? `${found.tested ? 'It works' : 'It is right'}, with ${found.models.length === 1 ? '1 model' : `${found.models.length} models`}.`
                    : result?.problem ? 'It does not work yet.' : id && 'Checking it and reading its models'}
                </span>
              </p>
            )}
            <label htmlFor={serviceId} className="ml-auto text-[11px] text-stone-600">{config ? 'Not right?' : 'All services'}</label>
            <select id={serviceId} value={provider ?? ''} onChange={(event) => { delay.current = 0; setOwnAddress(undefined); setChoice(event.target.value as AiProviderId); }}
              className="rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-stone-800">
              {!provider && <option value="" disabled>Choose a service</option>}
              {AI_PROVIDERS.map(({ id: service, name }) => <option key={service} value={service}>{name}</option>)}
            </select>
            {result?.problem && (
              <div role="alert" className="w-full space-y-1.5 pb-1 text-xs leading-relaxed text-rose-900">
                <p>{result.problem.message}</p>
                <p className="flex gap-4">
                  <button type="button" onClick={() => { delay.current = 0; setAttempt(attempt + 1); }} className="font-bold underline underline-offset-2">Try again</button>
                  {config?.keyPage && result.problem.reason !== 'unreachable' && <ExternalLink href={config.keyPage} className="inline-flex items-center gap-0.5 font-bold underline underline-offset-2">Open {config.name}<ArrowUpRight className="h-3 w-3" aria-hidden /></ExternalLink>}
                </p>
              </div>
            )}
          </div>
        )}

        {key && !key.problem && config?.ownAddress && (
          <div>
            <label htmlFor={addressId} className="mb-1.5 block text-xs font-bold text-stone-800">Address</label>
            <input id={addressId} type="url" value={address} spellCheck={false} placeholder="https://…/v1" onChange={(event) => { delay.current = 700; setOwnAddress(event.target.value); }} className={`${field} font-mono`} />
          </div>
        )}

        {found && (
          <div ref={list} className="space-y-2">
            <p className="text-xs font-bold text-stone-800">Which model should SUSI use?</p>
            {found.note && <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{found.note} You can save the key now, SUSI uses it as soon as it answers.</p>}
            <ModelList models={found.models} value={model} recommended={found.recommended} onChange={setPicked} />
            {costs && <p className="text-[11px] text-stone-600">Answers of this model may cost money at {config?.company}. SUSI uses no other paid model there.</p>}
            <UseSwitches value={uses} onChange={(name, on) => setUses({ ...uses, [name]: on })} />
          </div>
        )}
      </div>

      {!pasted.trim() && (
        <section className="rounded-xl border border-stone-200 bg-stone-50/60 px-3 pb-1 pt-3">
          <h3 className="text-xs font-bold text-stone-900">No key yet? These are free</h3>
          <KeyPages providers={AI_PROVIDERS.filter(({ free }) => free)} />
          <details className="border-t border-stone-200 py-2">
            <summary className="cursor-pointer text-xs font-semibold text-stone-700">Other services</summary>
            <KeyPages providers={AI_PROVIDERS.filter(({ free, keyPage }) => !free && keyPage)} />
          </details>
        </section>
      )}

      {full && found && <p role="alert" className="text-xs font-semibold text-rose-800">Your account holds {MAX_CONNECTIONS} services. Remove one before you add another.</p>}
      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-relaxed text-rose-900">{error}</p>}

      {(onCancel || found) && (
        <div className="flex items-center justify-end gap-2">
          {previous && found && <p className="mr-auto text-[11px] text-stone-600">Replaces your saved key {previous.maskedKeySuffix}.</p>}
          {onCancel && <button type="button" onClick={onCancel} className="rounded-xl px-3 py-2 text-xs font-semibold text-stone-600 hover:bg-stone-100">Cancel</button>}
          {found && (
            <button type="submit" disabled={saving || full} className="flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-amber-600 disabled:opacity-60">
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />}{saving ? 'Saving' : 'Save key'}
            </button>
          )}
        </div>
      )}
    </form>
  );
}
