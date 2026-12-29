'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, Check, CircleAlert, Star } from 'lucide-react';
import type { DesktopPermissions } from '@/backend/services/desktopPermissions';
import AiStep from '@/components/setup/AiStep';
import PcControlStep, { PC_ACTIONS } from '@/components/setup/PcControlStep';
import VoiceStep from '@/components/setup/VoiceStep';
import { Working, primary, secondary, type Work } from '@/components/setup/parts';
import { withConnection } from '@/lib/ai/providerClient';
import {
  getStoredOllamaModel, getStoredProviderConnections, HEARING_SERVICES, hydrateSecureCredentials, saveStoredOllamaModel, saveStoredProviderConnections, SPEAKING_SERVICES,
} from '@/lib/ai/providerVault';
import { useAuth } from '@/lib/auth/AuthContext';
import { desktopSetupEnabled, desktopSetupKey, isNativeDesktop } from '@/lib/desktop/DesktopSetupGate';
import { pcPermissionLabels } from '@/lib/desktop/pcControlQueue';
import { readGpuMemory, readSetupStatus, setupRequest, type SetupStatus } from '@/lib/desktop/setupClient';
import type { ProviderConnectionMetadata } from '@/types/aiProviders';
import { VOICE_LANGUAGES, type VoiceLang } from '@/types/realtimeVoice';

const STEPS = ['AI', 'Voice', 'PC control', 'Finish'] as const;
const TITLES = [
  ['Connect an AI', 'SUSI needs one AI to think with. This is the only step you cannot do without.'],
  ['Talk to SUSI', 'Check that SUSI hears you and that you hear SUSI.'],
  ['May SUSI control this PC?', 'You can say "open YouTube" or "make it louder". SUSI does only what you allow here.'],
  ['Everything at a glance', 'You find all of this again in the settings.'],
] as const;
const NOTHING: DesktopPermissions = { enabled: false, apps: false, media: false, clipboard: false, screen: false, input: false, fileAccess: false, sensitive: false, workspace: null };

const subscribeToNativeHost = () => () => {};
const isServerDesktop = () => false;

/** What the user gets to see after the first sign-in on a PC. */
export default function DesktopSetupPage() {
  const { user } = useAuth();
  const router = useRouter();
  const native = useSyncExternalStore(subscribeToNativeHost, isNativeDesktop, isServerDesktop);
  const key = user ? desktopSetupKey(user.id) : '';
  const [step, setStep] = useState(0);
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [vram, setVram] = useState<number | null>();
  const [connections, setConnections] = useState<ProviderConnectionMetadata[] | null>(null);
  const [model, setModel] = useState('');
  const [tested, setTested] = useState('');
  const [language, setLanguage] = useState<VoiceLang>('hi-IN');
  const [heard, setHeard] = useState(false);
  const [played, setPlayed] = useState(false);
  const [permissions, setPermissions] = useState(NOTHING);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    const result = await readSetupStatus();
    setStatus(result);
    return result;
  }, []);

  useEffect(() => {
    if (!desktopSetupEnabled || !native || !key) return;
    let active = true;
    void readGpuMemory().then((memory) => {
      if (!active) return;
      setVram(memory);
      setModel(getStoredOllamaModel() || '');
      setTested(localStorage.getItem(`${key}:ollama-tested`) || '');
      const saved = localStorage.getItem(`${key}:step`);
      if (saved && /^[0-3]$/.test(saved)) setStep(Number(saved));
      const spoken = localStorage.getItem('susi-voice-language');
      if (spoken && spoken in VOICE_LANGUAGES) setLanguage(spoken as VoiceLang);
    });
    readSetupStatus().then((result) => {
      if (!active) return;
      setStatus(result);
      setPermissions(result.permissions);
    }).catch((problem: Error) => { if (active) setError(problem.message); });
    hydrateSecureCredentials().then(
      () => { if (active) setConnections(getStoredProviderConnections()); },
      (problem: Error) => { if (active) { setConnections([]); setError(problem.message); } },
    );
    return () => { active = false; };
  }, [key, native]);

  if (!desktopSetupEnabled || !native) {
    return (
      <main className="mx-auto max-w-lg space-y-3 p-6">
        <h1 className="text-lg font-bold">Setup of the Windows app</h1>
        <p className="text-sm">Open SUSI on your PC to run the setup.</p>
        <Link href="/" className="inline-block text-sm underline">Back to the dashboard</Link>
      </main>
    );
  }

  const work: Work = {
    busy,
    run: (label, operation) => {
      if (busy) return;
      setError('');
      setBusy(label);
      operation()
        .catch((problem: unknown) => setError(problem instanceof Error ? problem.message : 'This did not work. Try again.'))
        .finally(() => setBusy(''));
    },
  };
  const go = (next: number) => {
    localStorage.setItem(`${key}:step`, String(next));
    setError('');
    setStep(next);
  };
  const saveKey = async (connection: ProviderConnectionMetadata) => {
    await saveStoredProviderConnections(withConnection(getStoredProviderConnections(), connection), user!.id);
    setConnections(getStoredProviderConnections());
  };
  const localWorks = Boolean(tested && status?.ollama.models.includes(tested));
  const online = (connections ?? []).filter((connection) => connection.status === 'connected');
  const hasAi = localWorks || online.length > 0;
  const allowed = PC_ACTIONS.filter(([id]) => permissions.enabled && permissions[id]);

  const next = () => {
    if (step !== 2) return go(step + 1);
    work.run('Saving what SUSI may do', async () => {
      const wanted = permissions.enabled ? { ...permissions, workspace: (permissions.fileAccess && permissions.workspace?.trim()) || null } : NOTHING;
      setPermissions((await (await setupRequest({ operation: 'permissions', permissions: wanted })).json()).permissions);
      go(3);
    });
  };
  const finish = () => {
    localStorage.setItem('susi-voice-language', language);
    localStorage.setItem(`susi-ai-default-mode:${user!.id}`, localWorks && !online.length ? 'offline' : online.length && !localWorks ? 'online' : 'auto');
    localStorage.setItem(key, 'complete');
    localStorage.removeItem(`${key}:step`);
    router.replace('/');
  };

  const ai = [...online.map((connection) => `${connection.displayName || connection.providerLabel}, ${connection.selectedModel}`), ...(localWorks ? [`${tested} on this PC`] : [])];
  const overview = [
    { title: 'AI', ready: hasAi, text: hasAi ? ai.join(' and ') : 'Not connected yet. SUSI cannot answer without it.' },
    { title: 'Voice', ready: heard, text: `${VOICE_LANGUAGES[language]}. ${heard ? 'The microphone works.' : 'The microphone was not tested.'}` },
    { title: 'PC control', ready: allowed.length > 0, text: allowed.length ? allowed.map(([id]) => pcPermissionLabels[id]).join(', ') : 'Off' },
  ];
  const [title, text] = TITLES[step];

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f6f4ee] p-4 text-stone-900 sm:p-6">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border border-stone-200 bg-white shadow-sm md:min-h-[min(700px,calc(100vh-3rem))] md:grid-cols-[220px_1fr]">
        <nav aria-label="Steps of the setup" className="bg-stone-900 p-4 text-white md:p-6">
          <p className="flex items-center gap-2.5 text-base font-bold"><span className="grid h-8 w-8 place-items-center rounded-lg bg-amber-500"><Star className="h-4 w-4 fill-white text-white" aria-hidden /></span> SUSI setup</p>
          <ol className="mt-4 flex gap-1 md:mt-8 md:flex-col">
            {STEPS.map((name, index) => {
              const ready = overview[index]?.ready;
              return (
                <li key={name} className="flex-1 md:flex-none">
                  <button type="button" aria-current={index === step ? 'step' : undefined} disabled={Boolean(busy)} onClick={() => go(index)}
                    className={`flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left text-sm font-semibold transition-colors md:px-3 ${index === step ? 'bg-white/15' : 'text-stone-300 hover:bg-white/10'}`}>
                    <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${ready ? 'bg-emerald-500 text-stone-950' : index === step ? 'bg-amber-500 text-stone-950' : 'border border-stone-500'}`}>{ready ? <Check className="h-3.5 w-3.5" aria-label="Ready" /> : index + 1}</span>
                    <span className={index === step ? '' : 'max-sm:sr-only'}>{name}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        <section className="flex min-w-0 flex-col p-5 sm:p-8">
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          <p className="mb-6 mt-1 text-sm text-stone-700">{text}</p>
          <div className="flex-1">
            {step === 0 && (
              <AiStep status={status} vram={vram} connections={connections} model={model} tested={localWorks ? tested : ''} work={work} refresh={refresh}
                onSaveKey={saveKey} onModel={setModel}
                onTested={(name) => { saveStoredOllamaModel(name); localStorage.setItem(`${key}:ollama-tested`, name); setModel(name); setTested(name); }} />
            )}
            {step === 1 && (
              <VoiceStep language={language} heard={heard} played={played} work={work}
                canHear={online.some(({ provider }) => HEARING_SERVICES.includes(provider))} naturalVoice={online.some(({ provider }) => SPEAKING_SERVICES.includes(provider))}
                onLanguage={(chosen) => { setLanguage(chosen); setPlayed(false); }} onHeard={setHeard} onPlayed={setPlayed} onAddKey={() => go(0)} />
            )}
            {step === 2 && <PcControlStep permissions={permissions} busy={Boolean(busy)} onChange={setPermissions} />}
            {step === 3 && (
              <ul className="divide-y divide-stone-200 rounded-2xl border border-stone-200">
                {overview.map((item, index) => (
                  <li key={item.title} className="flex items-center gap-3 px-4 py-3.5">
                    {item.ready ? <Check className="h-5 w-5 shrink-0 text-emerald-700" aria-label="Ready" /> : <CircleAlert className={`h-5 w-5 shrink-0 ${index ? 'text-stone-400' : 'text-rose-700'}`} aria-label="Not set up" />}
                    <span className="min-w-0 flex-1 text-sm"><strong className="block">{item.title}</strong><span className="text-stone-700">{item.text}</span></span>
                    <button type="button" className="text-sm font-semibold text-amber-800 underline underline-offset-2" onClick={() => go(index)}>{item.ready ? 'Change' : 'Set up'}</button>
                  </li>
                ))}
              </ul>
            )}
            <div aria-live="polite" className="mt-4 space-y-3 empty:hidden">
              {busy && <Working>{busy}</Working>}
              {error && (
                <p role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-900">
                  {error}{!status && <button type="button" className="font-bold underline underline-offset-2" onClick={() => work.run('Looking at this PC', async () => { await refresh(); })}>Try again</button>}
                </p>
              )}
            </div>
          </div>

          <footer className="mt-8 flex items-center justify-between gap-3">
            {step > 0 ? <button type="button" className={secondary} disabled={Boolean(busy)} onClick={() => go(step - 1)}><ArrowLeft className="h-4 w-4" aria-hidden /> Back</button> : <span />}
            {step === 3 ? <button type="button" className={primary} onClick={finish}>Open SUSI <ArrowRight className="h-4 w-4" aria-hidden /></button>
              : step === 0 && !hasAi ? <button type="button" className={secondary} disabled={Boolean(busy)} onClick={next}>Do this later</button>
                : <button type="button" className={primary} disabled={Boolean(busy)} onClick={next}>Next <ArrowRight className="h-4 w-4" aria-hidden /></button>}
          </footer>
        </section>
      </div>
    </main>
  );
}
