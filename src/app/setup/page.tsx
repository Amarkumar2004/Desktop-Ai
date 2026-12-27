'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Check, ChevronRight, Cpu, Mic, Settings2, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthContext';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import { getStoredOllamaModel, hydrateSecureCredentials, saveStoredOllamaModel } from '@/lib/ai/providerVault';
import { aiProvider } from '@/data/aiProviders';
import { desktopSetupEnabled, desktopSetupKey, isNativeDesktop } from '@/lib/desktop/DesktopSetupGate';
import { compatibleOllamaModels, ollamaSetupModels } from '@/lib/desktop/ollamaModels';
import { pcPermissionLabels } from '@/lib/desktop/pcControlQueue';
import type { DesktopPermissions } from '@/backend/services/desktopPermissions';
import { recordingHasSignal } from '@/lib/voice/encodeSpeechWav';
import { romanizeHindi } from '@/lib/voice/romanizeHindi';
import { transcribeRecording } from '@/lib/voice/transcribeRecording';
import { VOICE_LANGUAGES, type VoiceLang } from '@/types/realtimeVoice';

type SetupStatus = {
  permissions: DesktopPermissions;
  hardware: { ramGiB: number; cores: number; cpu: string; freeGiB: number | null };
  ollama: { reachable: boolean; installed: boolean; models: string[] };
};

const defaultPermissions: DesktopPermissions = {
  enabled: false, apps: false, media: false, clipboard: false, screen: false,
  input: false, fileAccess: false, sensitive: false, workspace: null,
};
const steps = ['AI setup', 'PC control', 'Voice setup', 'Finish'] as const;
const categories = [
  ['apps', 'Open and close apps, open web pages'],
  ['media', 'Volume and media playback'],
  ['clipboard', 'Read and write the clipboard'],
  ['screen', 'Window controls, screenshots, and lock'],
  ['input', pcPermissionLabels.input],
  ['fileAccess', pcPermissionLabels.fileAccess],
  ['sensitive', `${pcPermissionLabels.sensitive} (approval required)`],
] as const;
const primary = 'inline-flex items-center gap-2 rounded-lg bg-stone-900 px-3 py-2 text-sm font-semibold text-white hover:bg-stone-700 disabled:opacity-50';
const secondary = 'rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-semibold text-stone-800 hover:bg-stone-50 disabled:opacity-50';
const endpoint = '/api/desktop/setup';
const subscribeToNativeHost = () => () => {};
const isServerDesktop = () => false;

async function setupRequest(body?: Record<string, unknown>) {
  const response = await fetchWithDesktopAuth(endpoint, body
    ? { method: 'POST', body: JSON.stringify(body) }
    : { cache: 'no-store', signal: AbortSignal.timeout(7000) });
  if (!response.ok) {
    const problem = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(problem?.error || `Desktop setup returned HTTP ${response.status}.`);
  }
  return response;
}

async function readSetupStatus(): Promise<SetupStatus> {
  const response = await setupRequest();
  return response.json();
}

async function readGpuMemory() {
  try {
    const { invoke } = await import('@tauri-apps/api/tauri');
    return await invoke<number | null>('get_setup_gpu_memory');
  } catch {
    return null;
  }
}

async function captureAudio() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access is unavailable in this window.');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch((error: unknown) => {
    if (error instanceof DOMException) {
      if (error.name === 'NotAllowedError') throw new Error('Allow microphone access in Windows and try again.');
      if (error.name === 'NotFoundError') throw new Error('Connect a microphone or select an input device in Windows Sound settings.');
      if (error.name === 'NotReadableError') throw new Error('Windows could not open the microphone. Close other audio apps and try again.');
    }
    throw error;
  });
  try {
    const recorder = new MediaRecorder(stream);
    return await new Promise<Blob>((resolve, reject) => {
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (event) => chunks.push(event.data);
      const timer = window.setTimeout(() => {
        if (recorder.state === 'recording') recorder.stop();
      }, 4000);
      recorder.onstop = () => {
        window.clearTimeout(timer);
        resolve(new Blob(chunks, { type: recorder.mimeType }));
      };
      recorder.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('The microphone recording failed.'));
      };
      recorder.start();
    });
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}

/** The browser loads voices only after the first request, Windows ones last, so wait up to two seconds. */
async function installedVoices(localOnly: boolean) {
  const usable = () => speechSynthesis.getVoices().filter((item) => !localOnly || item.localService);
  for (let tries = 0; !usable().length && tries < 20; tries++) {
    await new Promise((resolve) => window.setTimeout(resolve, 100));
  }
  return usable();
}

export default function DesktopSetupPage() {
  const { user } = useAuth();
  const router = useRouter();
  const native = useSyncExternalStore(subscribeToNativeHost, isNativeDesktop, isServerDesktop);
  const [step, setStep] = useState(0);
  const [info, setInfo] = useState<SetupStatus | null>(null);
  const [permissions, setPermissions] = useState(defaultPermissions);
  const [decision, setDecision] = useState<boolean | null>(null);
  const [vram, setVram] = useState<number | null>();
  const [model, setModel] = useState('');
  const [ollamaReply, setOllamaReply] = useState('');
  const [verifiedModel, setVerifiedModel] = useState('');
  const [onlineServices, setOnlineServices] = useState<string[]>([]);
  const cloudReady = onlineServices.length > 0;
  const [language, setLanguage] = useState<VoiceLang>('hi-IN');
  const [voiceOffline, setVoiceOffline] = useState(true);
  const [transcript, setTranscript] = useState('');
  const [micVerified, setMicVerified] = useState(false);
  const [speakerTested, setSpeakerTested] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const key = user ? desktopSetupKey(user.id) : '';
  const refresh = useCallback(async () => {
    const result = await readSetupStatus();
    setInfo(result);
    return result;
  }, []);

  useEffect(() => {
    if (!desktopSetupEnabled || !native || !key) return;
    let active = true;
    void readGpuMemory().then((memory) => {
      if (!active) return;
      setVram(memory);
      setModel(getStoredOllamaModel() || '');
      setVerifiedModel(localStorage.getItem(`${key}:ollama-tested`) || '');
      const savedStep = localStorage.getItem(`${key}:step`);
      if (savedStep && /^[0-3]$/.test(savedStep)) setStep(Number(savedStep));
      const preferredLanguage = localStorage.getItem('susi-voice-language');
      if (preferredLanguage && preferredLanguage in VOICE_LANGUAGES) setLanguage(preferredLanguage as VoiceLang);
    });
    void readSetupStatus().then((result) => {
      if (!active) return;
      setInfo(result);
      setPermissions(result.permissions);
      if (localStorage.getItem(key) === 'complete') setDecision(result.permissions.enabled);
    }).catch((problem: Error) => { if (active) setError(problem.message); });
    void hydrateSecureCredentials().then((connections) => {
      if (!active) return;
      setOnlineServices(connections
        .filter((connection) => connection.status === 'connected' && connection.rawKey && aiProvider(connection.provider))
        .map((connection) => connection.displayName || connection.providerLabel));
    }).catch(() => {});
    return () => { active = false; };
  }, [key, native]);

  const watchForOllama = step === 0 && !!info && !info.ollama.reachable && !busy;
  useEffect(() => {
    if (!watchForOllama) return;
    let checking = false;
    const recheck = () => {
      if (checking) return;
      checking = true;
      void refresh().catch(() => {}).finally(() => { checking = false; });
    };
    window.addEventListener('focus', recheck);
    const timer = window.setInterval(recheck, 4000);
    return () => {
      window.removeEventListener('focus', recheck);
      window.clearInterval(timer);
    };
  }, [watchForOllama, refresh]);

  if (!desktopSetupEnabled || !native) {
    return <main className="mx-auto max-w-lg p-6"><h1 className="text-lg font-bold">Desktop setup</h1><p className="mt-2 text-sm">Open the SUSI Windows app to run setup.</p><Link href="/" className="mt-3 inline-block text-sm underline">Back to Dashboard</Link></main>;
  }

  const ram = info?.hardware.ramGiB ?? 0;
  const disk = info?.hardware.freeGiB ?? null;
  const choices = info && vram !== undefined ? compatibleOllamaModels(ram, vram, disk) : [];
  const recommendation = choices.at(-1);
  const models = [...new Set([...choices.map((choice) => choice.id), ...(info?.ollama.models ?? [])])];
  const activeModel = models.includes(model) ? model : recommendation?.id || models[0] || '';
  const installed = !!info?.ollama.models.includes(activeModel);
  const ollamaTested = installed && activeModel === verifiedModel;
  const selectedSize = ollamaSetupModels.find((item) => item.id === activeModel)?.sizeGB;

  const run = async (label: string, operation: () => Promise<void>) => {
    if (busy) return;
    setError('');
    setBusy(label);
    try { await operation(); }
    catch (problem) { setError(problem instanceof Error ? problem.message : 'Setup could not complete this step.'); }
    finally { setBusy(''); }
  };

  const go = (next: number) => {
    if (key) localStorage.setItem(`${key}:step`, String(next));
    setStep(next);
    setError('');
  };

  const openOllamaDownload = async () => {
    const { invoke } = await import('@tauri-apps/api/tauri');
    await invoke('open_setup_ollama_download');
  };

  const startOllama = async () => {
    if ((await refresh()).ollama.reachable) return;
    const { invoke } = await import('@tauri-apps/api/tauri');
    void invoke('start_setup_ollama').catch(() => {});
    for (let attempt = 0; attempt < 15; attempt += 1) {
      if ((await refresh()).ollama.reachable) return;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error('Ollama did not respond. Open it from the Windows Start menu and check again.');
  };

  const testOllama = async () => {
    const response = await setupRequest({ operation: 'test', model: activeModel });
    const { reply } = await response.json() as { reply: string };
    saveStoredOllamaModel(activeModel);
    if (key) localStorage.setItem(`${key}:ollama-tested`, activeModel);
    setVerifiedModel(activeModel);
    setOllamaReply(reply);
  };

  const download = async () => {
    const response = await setupRequest({ operation: 'pull', model: activeModel });
    if (!response.body) throw new Error('Ollama did not return download progress.');
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    let completed = false;
    const apply = (line: string) => {
      if (!line.trim()) return;
      const event = JSON.parse(line) as { error?: string; status?: string; completed?: number; total?: number };
      if (event.error) throw new Error(event.error);
      completed ||= event.status === 'success';
      const percent = event.total && event.completed != null ? ` · ${Math.round(event.completed / event.total * 100)}%` : '';
      if (event.status) setBusy(`${event.status}${percent}`);
    };
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += chunk.value;
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) apply(line);
      }
      apply(buffer);
    } finally {
      await reader.cancel().catch(() => {});
    }
    if (!completed) throw new Error('The model download was interrupted. Try again to resume.');
    await refresh();
    setBusy('Testing the downloaded model…');
    await testOllama();
  };

  const savePermissions = async () => {
    if (decision === null) return;
    const response = await setupRequest({
      operation: 'permissions',
      permissions: decision ? { ...permissions, enabled: true, workspace: permissions.workspace?.trim() || null } : defaultPermissions,
    });
    setPermissions((await response.json()).permissions);
    go(2);
  };

  const testMicrophone = async () => {
    setMicVerified(false);
    if (!await recordingHasSignal(await captureAudio())) {
      throw new Error('No microphone signal detected. Check the selected input and mute switch, then speak during the test.');
    }
    setMicVerified(true);
  };

  const testTranscription = async () => {
    setTranscript('');
    const { text, guidance } = await transcribeRecording(await captureAudio(), language, voiceOffline);
    if (!text) throw new Error(guidance ?? 'No speech was transcribed. Speak clearly during the test and try again.');
    setTranscript(text);
  };

  const testSpeaker = async () => {
    setSpeakerTested(false);
    const voices = await installedVoices(voiceOffline);
    const findVoice = (prefix: string) => voices.find((item) => item.lang.toLowerCase().split('-')[0] === prefix);
    const matchingVoice = findVoice(language.toLowerCase().split('-')[0]);
    // Same rule as spoken replies: without a Hindi voice, an English one reads Roman Hindi.
    const voice = matchingVoice ?? (language === 'hi-IN' ? findVoice('en') : undefined);
    if (!voice) throw new Error('Install a Windows voice for this language, or choose an installed language.');
    const sample = language === 'hi-IN' ? 'नमस्ते, मैं सूसी हूँ।' : 'SUSI';
    const utterance = new SpeechSynthesisUtterance(matchingVoice ? sample : romanizeHindi(sample));
    utterance.voice = voice;
    utterance.lang = voice.lang;
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Voice playback timed out.')), 10_000);
      utterance.onend = () => { window.clearTimeout(timer); resolve(); };
      utterance.onerror = () => { window.clearTimeout(timer); reject(new Error('Windows could not play this voice.')); };
      speechSynthesis.speak(utterance);
    });
    setSpeakerTested(true);
  };

  const finish = () => {
    if (!key) return;
    localStorage.setItem('susi-voice-language', language);
    const defaultMode = ollamaTested && !cloudReady ? 'offline' : cloudReady && !ollamaTested ? 'online' : 'auto';
    localStorage.setItem(`susi-ai-default-mode:${user?.id ?? 'guest'}`, defaultMode);
    localStorage.setItem(key, 'complete');
    localStorage.removeItem(`${key}:step`);
    router.replace('/');
  };

  const StepIcon = [Cpu, ShieldCheck, Mic, Check][step];
  return (
    <main className="min-h-screen bg-[#f6f4ee] px-4 py-5 text-stone-900 sm:px-6 sm:py-7">
      <div className="mx-auto max-w-2xl">
        <div className="mb-4 flex items-center justify-between">
          <p className="text-lg font-bold tracking-tight">SUSI Desktop Setup</p>
          <Settings2 className="size-5 text-stone-500" aria-hidden />
        </div>
        <nav aria-label="Setup progress" className="mb-3 grid grid-cols-4 gap-2 text-xs">
          {steps.map((name, index) => (
            <div key={name} aria-current={index === step ? 'step' : undefined} className={`border-t-2 pt-2 ${index === step ? 'border-amber-600 font-bold' : 'border-stone-200 text-stone-600'}`}>{name}</div>
          ))}
        </nav>
        <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-5">
          <StepIcon className="mb-2 size-5 text-amber-700" aria-hidden />
          <h1 className="mb-3 text-xl font-bold tracking-tight">{['Choose your AI', 'Allow actions on this PC?', 'Set up your microphone', 'Review your setup'][step]}</h1>
          {error && <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900">{error}</p>}
          {busy && <p role="status" className="mb-4 text-sm font-medium text-amber-800">{busy}</p>}

          {step === 0 && (
            <div className="space-y-3">
              <div className="space-y-3 rounded-xl border border-stone-200 bg-stone-50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <h2 className="text-sm font-semibold">Ollama · Local AI</h2>
                  {info && <span className={`text-xs font-medium ${info.ollama.reachable ? 'text-emerald-700' : 'text-stone-600'}`}>
                    {info.ollama.reachable ? 'Running locally' : info.ollama.installed ? 'Installed · stopped' : 'Not installed'}
                  </span>}
                </div>
                {info ? (
                  <p className="text-xs text-stone-600">
                    {ram.toFixed(1)} GiB RAM · {info.hardware.cores} CPU threads
                    {vram !== undefined && (vram === null ? ' · GPU memory unavailable' : ` · ${vram.toFixed(1)} GiB VRAM`)}
                    {disk !== null && ` · ${disk.toFixed(1)} GiB free`}
                  </p>
                ) : !error && <p role="status" className="text-xs text-stone-600">Checking this PC…</p>}
                {recommendation && (
                  <p className="text-xs text-stone-700">
                    Recommended <strong>{recommendation.id}</strong> · about {recommendation.sizeGB} GB
                  </p>
                )}
                {info && vram !== undefined && !recommendation && (
                  <p className="text-xs text-stone-600">No model in the setup list fits the detected hardware and storage.</p>
                )}
                {info?.ollama.installed && (
                  <p className="text-xs text-stone-600">
                    {info.ollama.reachable ? 'Choose a model to connect. SUSI can download it if needed.' : 'Start Ollama to connect your model.'}
                  </p>
                )}
                {activeModel && (
                  <label className="flex flex-wrap items-center gap-2 text-xs font-medium">
                    Model
                    <select className="rounded-md border border-stone-300 bg-white px-2 py-1.5" value={activeModel} disabled={!!busy}
                      onChange={(event) => { setModel(event.target.value); setOllamaReply(''); }}>
                      {models.map((id) => <option key={id}>{id}</option>)}
                    </select>
                  </label>
                )}
                {info && (
                  <div className="flex flex-wrap items-center gap-2">
                    {!info.ollama.installed && (
                      <button className={primary} disabled={!!busy} onClick={() => void run('Opening the Ollama website…', openOllamaDownload)}>
                        Download Ollama for Windows
                      </button>
                    )}
                    {info.ollama.installed && !info.ollama.reachable && (
                      <button className={primary} disabled={!!busy} onClick={() => void run('Starting Ollama…', startOllama)}>Start Ollama</button>
                    )}
                    {info.ollama.reachable && activeModel && (
                      <button className={primary} disabled={!!busy} onClick={() => void run(
                        installed ? 'Testing the local model…' : 'Downloading the model…', installed ? testOllama : download,
                      )}>
                        {installed ? 'Connect & Test' : `Download & connect${selectedSize ? ` · ${selectedSize} GB` : ''}`}
                      </button>
                    )}
                    {!info.ollama.reachable && (
                      <button className={secondary} disabled={!!busy} onClick={() => void run('Checking Ollama…', async () => { await refresh(); })}>
                        Check again
                      </button>
                    )}
                  </div>
                )}
                {!info && error && (
                  <button className={secondary} disabled={!!busy} onClick={() => void run('Checking Ollama…', async () => { await refresh(); })}>
                    Retry device check
                  </button>
                )}
                {ollamaTested && <p role="status" className="rounded-md bg-emerald-50 px-2.5 py-2 text-xs text-emerald-900">
                  <strong>{activeModel} connected.</strong>{ollamaReply && ` Test reply: ${ollamaReply}`}
                </p>}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 px-3 py-2.5">
                <div className="min-w-0 flex-1 basis-56">
                  <h2 className="text-sm font-semibold">Online AI · your own key</h2>
                  <p className="text-xs text-stone-600">{cloudReady
                    ? `Connected: ${onlineServices.join(', ')}`
                    : 'Paste a key from Gemini, ChatGPT, Groq, FreeLLMAPI or another service. Some are free. A Gemini key also gives SUSI its natural voice.'}</p>
                </div>
                <Link href="/settings/ai-providers?desktop-setup=1" className={secondary}>{cloudReady ? 'Manage keys' : 'Add a key'}</Link>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <p className="text-sm text-stone-600">Choose which actions voice and Live Console commands can perform on this PC.</p>
              <div className="flex gap-2">
                <button aria-pressed={decision === true} className={decision === true ? primary : secondary} onClick={() => setDecision(true)}>Yes, choose permissions</button>
                <button aria-pressed={decision === false} className={decision === false ? primary : secondary} onClick={() => setDecision(false)}>No, keep PC control off</button>
              </div>
              {decision && <fieldset className="space-y-3 rounded-2xl border border-stone-200 p-4">
                <legend className="px-1 font-semibold">Allowed actions</legend>
                {categories.map(([id, label]) => <label key={id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={permissions[id]} onChange={(event) => setPermissions({ ...permissions, [id]: event.target.checked })} />{label}</label>)}
                <label className="block text-sm font-medium">Optional workspace folder for reading files
                  <input type="text" placeholder="D:\Projects\MyApp" className="mt-1 block w-full rounded-lg border border-stone-300 p-2 font-normal" value={permissions.workspace || ''} onChange={(event) => setPermissions({ ...permissions, workspace: event.target.value })} />
                </label>
              </fieldset>}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <label className="block text-sm font-semibold">Voice language
                <select className="ml-2 rounded-lg border border-stone-300 p-2" value={language} onChange={(event) => { setLanguage(event.target.value as VoiceLang); setTranscript(''); setSpeakerTested(false); }}>
                  {Object.entries(VOICE_LANGUAGES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
              <div className="flex flex-wrap gap-2">
                <button className={secondary} disabled={!!busy} onClick={() => void run('Speak now for four seconds…', testMicrophone)}>Test microphone</button>
                <button className={secondary} disabled={!!busy} onClick={() => void run('Playing a voice sample…', testSpeaker)}>Test speaker</button>
              </div>
              {micVerified && <p role="status" className="text-sm font-medium text-emerald-800">Microphone signal detected.</p>}
              <details className="space-y-2 rounded-lg border border-stone-200 p-3 text-sm">
                <summary className="cursor-pointer font-medium">Optional transcription test</summary>
                <label className="flex items-center gap-2"><input type="checkbox" checked={voiceOffline} onChange={(event) => { setVoiceOffline(event.target.checked); setTranscript(''); setSpeakerTested(false); }} />Use local Whisper</label>
                <p className="text-xs text-stone-600">{voiceOffline
                  ? 'Offline transcription requires a running local Whisper server.'
                  : 'The recording is sent to your Google Gemini, Groq or OpenAI key, whichever you connected.'}</p>
                <button className={secondary} disabled={!!busy} onClick={() => void run('Speak now for four seconds…', testTranscription)}>Test transcription</button>
                {transcript && <blockquote className="rounded-md bg-emerald-50 p-2 text-emerald-900">{transcript}</blockquote>}
              </details>
            </div>
          )}

          {step === 3 && (
            <ul className="space-y-2 text-sm">
              <li><strong>Ollama</strong> — {ollamaTested ? 'Local answer verified' : 'Can be set up later'}</li>
              <li><strong>Online AI</strong> — {cloudReady ? `Key saved for ${onlineServices.join(', ')}` : 'Can be set up later'}</li>
              <li><strong>PC Control</strong> — {permissions.enabled ? 'Enabled for selected categories' : 'Off'}</li>
              <li><strong>Voice</strong> — {transcript ? 'Microphone and transcription verified' : micVerified ? 'Microphone verified' : 'Can be tested later'}</li>
              <li><strong>Speaker</strong> — {speakerTested ? 'Voice playback completed' : 'Can be tested later'}</li>
            </ul>
          )}

          <footer className="mt-4 flex flex-wrap justify-between gap-2 border-t border-stone-100 pt-3">
            {step > 0 ? <button className={secondary} disabled={!!busy} onClick={() => go(step - 1)}>Back</button> : <span />}
            {step === 3 ? <button className={primary} onClick={finish}>Open Dashboard <ChevronRight className="size-4" /></button>
              : <button className={primary} disabled={!!busy || (step === 1 && decision === null)} onClick={() => {
                if (step === 1) void run('Saving permissions…', savePermissions);
                else go(step + 1);
              }}>{step === 0 && !ollamaTested && !cloudReady ? 'Set up AI later' : step === 2 && !micVerified && !transcript ? 'Skip voice test' : 'Continue'} <ChevronRight className="size-4" /></button>}
          </footer>
        </section>
      </div>
    </main>
  );
}
