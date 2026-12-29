'use client';

import { Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, CheckCircle2, KeyRound, Loader2, Plus, ShieldCheck } from 'lucide-react';
import AddKeyForm from '@/components/providers/AddKeyForm';
import ConnectionCard from '@/components/providers/ConnectionCard';
import Dialog from '@/components/providers/Dialog';
import ModelsDialog from '@/components/providers/ModelsDialog';
import OwnVoiceSection from '@/components/providers/OwnVoiceSection';
import { aiProvider } from '@/data/aiProviders';
import { KeyProblem, keyInputOf, moved, testModel, withConnection } from '@/lib/ai/providerClient';
import { getStoredProviderConnections, hydrateSecureCredentials, saveStoredProviderConnections } from '@/lib/ai/providerVault';
import { useAuth } from '@/lib/auth/AuthContext';
import type { ProviderConnectionMetadata } from '@/types/aiProviders';

const primary = 'inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-white shadow-xs transition-colors hover:bg-amber-600';

export default function AiProvidersPage() {
  return <Suspense fallback={<Waiting text="Opening your API keys" />}><AccountAiProviders /></Suspense>;
}

function Waiting({ text }: { text: string }) {
  return <p role="status" className="flex items-center justify-center gap-2 p-12 text-xs text-stone-600"><Loader2 className="h-4 w-4 animate-spin text-amber-600 motion-reduce:animate-none" aria-hidden /> {text}</p>;
}

function Frame({ children }: { children: ReactNode }) {
  const fromSetup = useSearchParams().get('desktop-setup') === '1';
  return (
    <div className="flex min-h-screen w-full flex-col bg-[#FDFBF7] font-sans text-stone-800 antialiased selection:bg-amber-200">
      <header className="sticky top-0 z-40 border-b border-stone-200/80 bg-white/90 px-4 py-3 shadow-2xs backdrop-blur-md sm:px-8">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Link href={fromSetup ? '/setup' : '/'} className="flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> {fromSetup ? 'Back to setup' : 'Back to dashboard'}
            </Link>
            <span className="hidden h-4 w-px bg-stone-200 sm:block" />
            <span className="hidden items-center gap-2 text-sm font-bold tracking-tight text-stone-900 sm:flex">
              <span className="grid h-7 w-7 place-items-center rounded-lg bg-amber-500 text-white shadow-xs"><KeyRound className="h-4 w-4" aria-hidden /></span> AI Providers & API Keys
            </span>
          </div>
          <Link href="/?tab=settings" className="rounded-lg border border-stone-200 px-3 py-1.5 text-xs font-semibold text-stone-600 transition-colors hover:bg-stone-50 hover:text-stone-900">Settings</Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-5 p-4 sm:p-6 lg:p-8">
        <div className="space-y-1">
          <h1 className="text-xl font-bold tracking-tight text-stone-900 sm:text-2xl">AI Providers & API Keys</h1>
          <p className="text-xs text-stone-600 sm:text-sm">Paste a key from any AI service. SUSI recognises whose it is and shows the models you can use with it.</p>
        </div>
        <p className="flex items-center gap-2.5 rounded-2xl border border-amber-200/80 bg-amber-50/70 px-3.5 py-3 text-[11.5px] leading-relaxed text-amber-950 shadow-2xs">
          <ShieldCheck className="h-4 w-4 shrink-0 text-amber-700" aria-hidden /> Your keys are stored encrypted in your SUSI account and sent only to the service they belong to.
        </p>
        {children}
      </main>
    </div>
  );
}

function AccountAiProviders() {
  const { user, isLoading } = useAuth();
  return (
    <Frame>
      {isLoading ? <Waiting text="Loading your account" /> : user ? <Connections key={user.id} owner={user.id} /> : (
        <section className="space-y-3 rounded-2xl border border-stone-200/80 bg-white p-8 text-center shadow-2xs">
          <h2 className="text-base font-bold text-stone-900">Sign in to add your keys</h2>
          <p className="mx-auto max-w-sm text-xs leading-relaxed text-stone-600">Your keys belong to your account, so you have them on every computer where you use SUSI.</p>
          <div className="flex justify-center gap-2 pt-1">
            <Link href="/login" className={primary}>Sign in</Link>
            <Link href="/signup" className="inline-flex items-center rounded-xl border border-stone-200 px-4 py-2 text-xs font-bold text-stone-700 hover:bg-stone-50">Create an account</Link>
          </div>
        </section>
      )}
    </Frame>
  );
}

function Connections({ owner }: { owner: string }) {
  const wanted = useSearchParams().get('provider') ?? '';
  const start = aiProvider(wanted)?.id;
  const [connections, setConnections] = useState<ProviderConnectionMetadata[] | null>(null);
  const [loadProblem, setLoadProblem] = useState('');
  const [adding, setAdding] = useState(Boolean(start));
  const [choosing, setChoosing] = useState<ProviderConnectionMetadata | null>(null);
  const [removing, setRemoving] = useState<ProviderConnectionMetadata | null>(null);
  const [testing, setTesting] = useState('');
  const [saving, setSaving] = useState(false);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');

  const load = useCallback(() => {
    hydrateSecureCredentials().then(
      () => { setLoadProblem(''); setConnections(getStoredProviderConnections()); },
      (reason: Error) => setLoadProblem(reason.message),
    );
  }, []);
  useEffect(() => {
    const refresh = () => setConnections((shown) => shown && getStoredProviderConnections());
    window.addEventListener('susi-providers-updated', refresh);
    load();
    return () => window.removeEventListener('susi-providers-updated', refresh);
  }, [load]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  /** Changes the newest list, so that nothing saved in the meantime is lost. */
  const change = async (edit: (all: ProviderConnectionMetadata[]) => ProviderConnectionMetadata[]) => {
    setSaving(true);
    try {
      await saveStoredProviderConnections(edit(getStoredProviderConnections()), owner);
      setConnections(getStoredProviderConnections());
    } finally {
      setSaving(false);
    }
  };
  const edit = (id: string, part: Partial<ProviderConnectionMetadata>) => change((all) => all.map((connection) => connection.id === id ? { ...connection, ...part } : connection));
  const explain = (id: string, problem: string) => setProblems((all) => ({ ...all, [id]: problem }));
  /** For small changes on a card: a failure is shown there. */
  const attempt = (id: string, work: Promise<void>) => {
    explain(id, '');
    work.catch((reason: Error) => explain(id, reason.message));
  };

  const add = async (connection: ProviderConnectionMetadata) => {
    await change((all) => withConnection(all, connection));
    explain(connection.id, '');
    setAdding(false);
    setNotice(`${connection.displayName} is ready to use`);
  };

  const voiceAdded = (name: string) => {
    setAdding(false);
    setNotice(`${name} now speaks for SUSI`);
  };

  const test = async (connection: ProviderConnectionMetadata) => {
    setTesting(connection.id);
    explain(connection.id, '');
    try {
      await testModel({ ...keyInputOf(connection), model: connection.selectedModel });
      await edit(connection.id, { status: 'connected', lastValidatedAt: new Date().toISOString() });
      setNotice(`${connection.displayName || connection.providerLabel} works`);
    } catch (reason) {
      explain(connection.id, reason instanceof Error ? reason.message : 'The test did not finish. Try again.');
      if (reason instanceof KeyProblem && reason.needsAttention) await edit(connection.id, { status: 'needs_attention' }).catch(() => {});
    } finally {
      setTesting('');
    }
  };

  if (loadProblem) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900">
        <span>{loadProblem}</span>
        <button type="button" onClick={load} className="font-bold underline underline-offset-2">Try again</button>
      </div>
    );
  }
  if (!connections) return <Waiting text="Loading your keys" />;

  return (
    <>
      {connections.length === 0 ? (
        <section aria-label="Add your first key" className="rounded-2xl border border-stone-200/80 bg-white p-4 shadow-2xs sm:p-6">
          <AddKeyForm connections={connections} start={start} onSave={add} onVoice={voiceAdded} />
        </section>
      ) : (
        <section className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-stone-900">Your keys</h2>
              {connections.length > 1 && <p className="text-[11px] text-stone-600">With Auto, SUSI tries them from top to bottom.</p>}
            </div>
            <button type="button" onClick={() => setAdding(true)} className={primary}><Plus className="h-3.5 w-3.5" aria-hidden /> Add a key</button>
          </div>
          <ul className="space-y-3">
            {connections.map((connection, index) => (
              <ConnectionCard key={connection.id} connection={connection} first={index === 0} last={index === connections.length - 1}
                busy={saving} testing={testing === connection.id} problem={problems[connection.id]}
                onMove={(by) => attempt(connection.id, change((all) => moved(all, index, index + by)))}
                onTest={() => void test(connection)}
                onModels={() => setChoosing(connection)}
                onRemove={() => setRemoving(connection)}
                onUse={(use, on) => attempt(connection.id, edit(connection.id, { capabilities: { ...connection.capabilities, [use]: on } }))} />
            ))}
          </ul>
        </section>
      )}

      <OwnVoiceSection owner={owner} onNotice={setNotice} />

      {adding && connections.length > 0 && (
        <Dialog title="Add a key" onClose={() => setAdding(false)}>
          <AddKeyForm connections={connections} start={start} onSave={add} onVoice={voiceAdded} onCancel={() => setAdding(false)} />
        </Dialog>
      )}
      {choosing && (
        <ModelsDialog connection={choosing} onClose={() => setChoosing(null)} onSave={async (part) => {
          await edit(choosing.id, { ...part, status: 'connected' });
          explain(choosing.id, '');
          setNotice('Model saved');
        }} />
      )}
      {removing && (
        <Dialog title={`Remove ${removing.displayName || removing.providerLabel}?`} onClose={() => setRemoving(null)}>
          <p className="text-xs leading-relaxed text-stone-700">SUSI deletes the key {removing.maskedKeySuffix} from your account. At {aiProvider(removing.provider)?.company ?? 'the service'} it stays valid until you delete it there.</p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => setRemoving(null)} className="rounded-xl px-3 py-2 text-xs font-semibold text-stone-600 hover:bg-stone-100">Keep it</button>
            <button type="button" onClick={() => {
              setRemoving(null);
              attempt(removing.id, change((all) => all.filter(({ id }) => id !== removing.id)));
            }} className="rounded-xl bg-rose-700 px-4 py-2 text-xs font-bold text-white hover:bg-rose-800">Remove key</button>
          </div>
        </Dialog>
      )}
      {notice && (
        <p role="status" className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl bg-stone-900 px-4 py-2.5 text-xs font-semibold text-white shadow-xl">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden /> {notice}
        </p>
      )}
    </>
  );
}
