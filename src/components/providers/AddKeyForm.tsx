'use client';

import { useEffect, useId, useMemo, useRef, useState, type ClipboardEvent, type FormEvent } from 'react';
import { ArrowUpRight, Check, Eye, EyeOff, Loader2 } from 'lucide-react';
import { ExternalLink } from '@/components/team/Markdown';
import { AI_PROVIDERS, aiProvider } from '@/data/aiProviders';
import { readPastedKey } from '@/lib/ai/keyDetection';
import { MAX_CONNECTIONS, buildConnection, readKeyModels, testModel, type KeyModels, type KeyProblem, type ProviderKeyInput } from '@/lib/ai/providerClient';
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
export default function AddKeyForm({ connections, start, onSave, onCancel }: {
  connections: ProviderConnectionMetadata[];
  /** The service that is assumed until the key says something else. */
  start?: AiProviderId;
  onSave: (connection: ProviderConnectionMetadata) => Promise<void>;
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
  /** Typing is not finished with the first letter, a paste is. */
  const delay = useRef(0);
  const keyId = useId();
  const addressId = useId();
  const serviceId = useId();

  const key = useMemo(() => readPastedKey(pasted), [pasted]);
  const provider = choice ?? (key?.sure ? key.providers[0] : start);
  const config = provider ? aiProvider(provider) : undefined;
  const address = ownAddress ?? key?.address ?? config?.baseUrl ?? '';
  const ready = Boolean(key && !key.problem && config && (!config.ownAddress || looksLikeAddress(address)));
  const id = ready ? JSON.stringify([provider, key!.key, config!.ownAddress ? address.trim() : null, attempt]) : '';

  useEffect(() => {
    if (!id) return;
    const [service, apiKey, baseUrl] = JSON.parse(id) as [AiProviderId, string, string | null];
    const controller = new AbortController();
    const timer = setTimeout(() => {
      readKeyModels({ provider: service, apiKey, baseUrl: baseUrl ?? undefined }, controller.signal).then(
        (found) => setCheck({ id, found }),
        (problem: KeyProblem) => { if (!controller.signal.aborted) setCheck({ id, problem }); },
      );
    }, delay.current);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [id]);

  const result = check?.id === id ? check : undefined;
  const found = result?.found;
  const model = found?.models.some((item) => item.id === picked) ? picked : found?.recommended ?? '';
  const previous = connections.find((connection) => connection.provider === provider);
  const full = !previous && connections.length >= MAX_CONNECTIONS;
  const costs = found && !config?.allFree && !found.models.find((item) => item.id === model)?.free;

  const read = (text: string, wait: number) => {
    delay.current = wait;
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

  return (
    <form onSubmit={(event) => void save(event)} className="space-y-4" autoComplete="off">
      <div>
        <label htmlFor={keyId} className="mb-1.5 block text-xs font-bold text-stone-800">Paste your API key</label>
        <div className="relative">
          <input id={keyId} autoFocus type={visible ? 'text' : 'password'} value={key?.key ?? pasted} spellCheck={false} autoComplete="off" autoCapitalize="off"
            placeholder="From any AI service. SUSI finds out which one." onPaste={paste} onChange={(event) => read(event.target.value, 700)} className={`${field} pr-10 ${key ? 'font-mono' : ''}`} />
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
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {config && (
              <p className="flex items-center gap-1.5 text-xs font-bold text-stone-900">
                <Check className="h-4 w-4 text-emerald-600" aria-hidden /> {config.name}{choice || !key.sure ? '' : ' key'}
              </p>
            )}
            <label htmlFor={serviceId} className="ml-auto text-[11px] text-stone-600">{config ? 'Not right?' : 'All services'}</label>
            <select id={serviceId} value={provider ?? ''} onChange={(event) => { delay.current = 0; setOwnAddress(undefined); setChoice(event.target.value as AiProviderId); }}
              className="rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-stone-800">
              {!provider && <option value="" disabled>Choose a service</option>}
              {AI_PROVIDERS.map(({ id: service, name }) => <option key={service} value={service}>{name}</option>)}
            </select>
          </div>
        )}

        {key && !key.problem && config?.ownAddress && (
          <div>
            <label htmlFor={addressId} className="mb-1.5 block text-xs font-bold text-stone-800">Address</label>
            <input id={addressId} type="url" value={address} spellCheck={false} placeholder="https://…/v1" onChange={(event) => { delay.current = 700; setOwnAddress(event.target.value); }} className={`${field} font-mono`} />
          </div>
        )}

        {id && !result && (
          <p role="status" className="flex items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-3 text-xs text-stone-700">
            <Loader2 className="h-4 w-4 animate-spin text-amber-600 motion-reduce:animate-none" aria-hidden /> Asking {config?.company} which models your key can use
          </p>
        )}

        {result?.problem && (
          <div role="alert" className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-relaxed text-rose-900">
            <p>{result.problem.message}</p>
            <p className="flex gap-4">
              <button type="button" onClick={() => { delay.current = 0; setAttempt(attempt + 1); }} className="font-bold underline underline-offset-2">Try again</button>
              {config?.keyPage && result.problem.reason !== 'unreachable' && <ExternalLink href={config.keyPage} className="inline-flex items-center gap-0.5 font-bold underline underline-offset-2">Open {config.name}<ArrowUpRight className="h-3 w-3" aria-hidden /></ExternalLink>}
            </p>
          </div>
        )}

        {found && (
          <div className="space-y-2">
            <p className="text-xs text-stone-700">
              <strong className="text-stone-900">{found.models.length === 1 ? '1 model' : `${found.models.length} models`}</strong> for this key.
              {found.tested && ' The key works.'}
            </p>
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

      {full && found && <p role="alert" className="text-xs font-semibold text-rose-800">You have {MAX_CONNECTIONS} services. Remove one before you add another.</p>}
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
