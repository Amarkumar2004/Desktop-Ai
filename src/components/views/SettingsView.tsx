'use client';

import React, { useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { Bell, HardDrive, KeyRound, Monitor, Settings, Sparkles, User, Volume2, type LucideIcon } from 'lucide-react';
import NotificationChoices from '@/components/account/NotificationChoices';
import Toggle from '@/components/account/ui/Toggle';
import PageTitle from '@/components/common/PageTitle';
import { AI_MODES } from '@/components/nav/AiModeMenu';
import { connectionStatus } from '@/components/providers/ConnectionCard';
import MicrophoneSelect from '@/components/voice/MicrophoneSelect';
import VoiceSelect from '@/components/voice/VoiceSelect';
import { getStoredProviderConnections, hydrateSecureCredentials } from '@/lib/ai/providerVault';
import { useAuth } from '@/lib/auth/AuthContext';
import { desktopSetupEnabled } from '@/lib/desktop/DesktopSetupGate';
import { readyModel, suggestedModel, useLocalAi } from '@/lib/desktop/localAi';
import { chooseSmallSusi, useSmallSusiOn } from '@/lib/desktop/smallSusi';
import { LOOK_FOR_UPDATE } from '@/lib/desktop/update';
import { useInApp } from '@/lib/hooks/useInApp';
import { STATUS_SECONDS } from '@/lib/hooks/usePcMetrics';
import type { VoiceAssistant } from '@/lib/voice/useVoiceAssistant';
import type { ProviderConnectionMetadata } from '@/types/aiProviders';
import { VOICE_LANGUAGES, type VoiceLang, type VoiceMode } from '@/types/realtimeVoice';

const SELECT = 'field w-full py-1.5 @md:w-56 @md:max-w-[60%]';
const SMALL = 'btn btn-plain btn-small';
/** Groups below each other. Their rows share the height that is left, so that all columns end on one line. */
const COLUMN = 'flex min-w-0 flex-col gap-4 *:grow';

function Group({ icon: Icon, title, text, children }: { icon: LucideIcon; title: string; text: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="card @container flex flex-col p-4 sm:p-5 wide:p-4">
      <header className="mb-1.5 flex items-center gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-600"><Icon className="h-4.5 w-4.5" aria-hidden /></span>
        <div className="min-w-0">
          <h2 id={id} className="card-title">{title}</h2>
          <p className="text-[12px] text-stone-600">{text}</p>
        </div>
      </header>
      <div className="flex grow flex-col divide-y divide-stone-100 *:grow">{children}</div>
    </section>
  );
}

/** What is chosen at the left, the choice at the right. */
function Row({ label, text, children }: { label: string; text?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <p className="text-xs font-semibold text-stone-900">{label}</p>
        {text && <p className="text-pretty text-[12px] leading-snug text-stone-600">{text}</p>}
      </div>
      {children}
    </div>
  );
}

/** A list to choose from. In a narrow group it gets a line of its own, because the names of microphones are long. */
function ListRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col justify-center gap-1.5 py-3 @md:flex-row @md:items-center @md:justify-between @md:gap-4">
      <p className="text-xs font-semibold text-stone-900">{label}</p>
      {children}
    </div>
  );
}

/** The AI services that the user has connected, and whether they work. */
function Services() {
  const { user } = useAuth();
  const [services, setServices] = useState<ProviderConnectionMetadata[] | null>(null);
  useEffect(() => {
    const show = () => setServices(getStoredProviderConnections());
    window.addEventListener('susi-providers-updated', show);
    void hydrateSecureCredentials().then(show, show);
    return () => window.removeEventListener('susi-providers-updated', show);
  }, []);

  if (!user) return <Row label="AI services" text="Sign in to add a key. It is then ready on every computer where you use SUSI."><Link href="/login" className={SMALL}>Sign in</Link></Row>;
  if (!services) return <Row label="Your AI keys" text="Loading…"><Link href="/settings/ai-providers" className={SMALL}><KeyRound className="h-3.5 w-3.5" aria-hidden /> Open</Link></Row>;
  return (
    <>
      {/* A long list gets the height that is left on the screen. */}
      {services.length > 0 && (
        <ul aria-label="Your AI services" className="flex flex-col divide-y divide-stone-100 *:shrink-0 *:grow wide:max-h-[max(5rem,calc(100dvh-45rem))] wide:overflow-y-auto">
          {services.map((service) => {
            const { text, look } = connectionStatus(service);
            return (
              <li key={service.id} className="flex items-center gap-3 py-2">
                <span className="max-w-[45%] shrink-0 truncate text-xs font-semibold text-stone-900">{service.displayName || service.providerLabel}</span>
                <span className="min-w-0 flex-1 truncate text-[12px] text-stone-600" title={service.selectedModel}>{service.selectedModel}</span>
                <span className={`shrink-0 rounded-full border px-2 text-2xs font-semibold leading-5 ${look}`}>{text}</span>
              </li>
            );
          })}
        </ul>
      )}
      <Row
        label={services.length ? 'Your AI keys' : 'No AI service is connected yet'}
        text={services.length ? 'Add a key, choose its model or test it.' : 'Paste a key from Gemini, ChatGPT, Groq, FreeLLMAPI or another service. SUSI finds out whose it is.'}
      >
        <Link href="/settings/ai-providers" className={services.length ? SMALL : 'btn btn-primary btn-small'}><KeyRound className="h-3.5 w-3.5" aria-hidden /> {services.length ? 'Open' : 'Add a key'}</Link>
      </Row>
    </>
  );
}

/** The AI on this PC: what is there, or what would fit. */
function OfflineAi({ onOpen }: { onOpen: () => void }) {
  const ai = useLocalAi();
  const ready = readyModel(ai);
  const suggested = suggestedModel(ai);
  const loaded = ai.progress?.total ? `, ${Math.min(100, Math.round((ai.progress.done / ai.progress.total) * 100))}% downloaded` : '';
  const text = ai.step ? `${ai.model} is being set up${loaded}.`
    : ready ? `${ready} answers on this PC, also without internet.`
      : suggested ? `${suggested} fits this PC. Free, and works without internet.`
        : ai.status ? 'No model fits this PC.' : 'Free, and works without internet.';
  return (
    <Row label="Offline AI" text={text}>
      <button type="button" onClick={onOpen} className={ready || ai.step ? SMALL : 'btn btn-primary btn-small'}><HardDrive className="h-3.5 w-3.5" aria-hidden /> {ai.step ? 'Show' : ready ? 'Open' : 'Set up'}</button>
    </Row>
  );
}

interface SettingsViewProps {
  voice: VoiceAssistant;
  mode: VoiceMode;
  onMode: (mode: VoiceMode) => void;
  /** Opens the window of the AI on this PC. */
  onOfflineAi: () => void;
  /** How often the load of this PC is measured. Only the Windows app can do that. */
  statusSeconds: number;
  onStatusSeconds: (seconds: number) => void;
}

/**
 * Everything that can be changed. A change takes effect at once.
 * In the Windows app all of it is on one screen, in three columns. A browser has no group for this PC, so two are enough.
 */
export default function SettingsView({ voice, mode, onMode, onOfflineAi, statusSeconds, onStatusSeconds }: SettingsViewProps) {
  const { user } = useAuth();
  const inApp = useInApp();
  const smallSusi = useSmallSusiOn();
  const news = <Group icon={Bell} title="Tell me when" text="SUSI tells you in the app, never by e-mail"><NotificationChoices /></Group>;

  return (
    <div className={`mx-auto space-y-4 animate-in fade-in ${inApp ? '' : 'max-w-6xl'}`}>
      <PageTitle icon={Settings} title="Settings" text="A change takes effect at once." />
      {/* Three columns reach down to the end of the window, but on a very high screen the rows do not drift apart. */}
      <div className={`grid gap-4 lg:grid-cols-2 ${inApp ? 'wide:min-h-[min(100dvh-11.25rem,52rem)] wide:grid-cols-[1.15fr_1fr_1fr]' : ''}`}>
        <div className={COLUMN}>
          <Group icon={Sparkles} title="AI" text="Which AI answers you and your team">
            <fieldset className="grid gap-2 py-3 sm:grid-cols-3">
              <legend className="sr-only">Which AI answers</legend>
              {(Object.keys(AI_MODES) as VoiceMode[]).map((id) => {
                const { label, text, icon: Icon } = AI_MODES[id];
                const chosen = id === mode;
                return (
                  <label
                    key={id}
                    className={`cursor-pointer rounded-xl border p-3 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-amber-500 ${chosen ? 'border-amber-400 bg-amber-50' : 'border-stone-200 hover:border-amber-300'}`}
                  >
                    <input type="radio" name="ai-mode" value={id} checked={chosen} onChange={() => onMode(id)} className="sr-only" />
                    <span className="flex items-center gap-2 text-xs font-semibold text-stone-900"><Icon className={`h-4 w-4 ${chosen ? 'text-amber-600' : 'text-stone-500'}`} aria-hidden /> {label}</span>
                    <span className="mt-1 block text-[12px] leading-snug text-stone-600">{text}</span>
                  </label>
                );
              })}
            </fieldset>
            <Services />
            {inApp && desktopSetupEnabled && <OfflineAi onOpen={onOfflineAi} />}
          </Group>

          <Group icon={User} title="Account" text={user ? 'Your name, and how you sign in' : 'You use SUSI as a guest'}>
            {user ? (
              <>
                <Row label={user.fullName} text={user.email}><Link href="/account" className={SMALL}>Change</Link></Row>
                <Row label="Password and security" text="A second step for signing in, and signing out on all devices"><Link href="/account?tab=security" className={SMALL}>Open</Link></Row>
              </>
            ) : (
              <Row label="Sign in" text="Your tasks, keys and chats then belong to your account."><Link href="/login" className="btn btn-primary btn-small">Sign in</Link></Row>
            )}
          </Group>
        </div>

        <div className={COLUMN}>
          <Group icon={Volume2} title="Voice" text="How SUSI hears you and speaks">
            <ListRow label="Language">
              <select aria-label="Language" className={SELECT} value={voice.language} onChange={(event) => voice.setLanguage(event.target.value as VoiceLang)}>
                {Object.entries(VOICE_LANGUAGES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </ListRow>
            <ListRow label="Voice of SUSI"><VoiceSelect voice={voice} className={SELECT} /></ListRow>
            <ListRow label="Microphone"><MicrophoneSelect voice={voice} className={SELECT} /></ListRow>
            <Toggle checked={voice.handsFree} onChange={voice.setHandsFree} label="Hands-free" description="SUSI keeps listening after an answer. Otherwise the microphone turns off." />
            <Row label="This talk" text="SUSI forgets what you said and starts a new talk"><button type="button" onClick={voice.forget} className={SMALL}>Forget</button></Row>
          </Group>

          {!inApp && news}
        </div>

        {inApp && (
          <div className={`${COLUMN} lg:max-wide:col-span-2 lg:max-wide:flex-row lg:max-wide:*:basis-0`}>
            {news}
            <Group icon={Monitor} title="This PC" text="Only for the Windows app">
              {desktopSetupEnabled && <Row label="Setup" text="What SUSI may do here, and a microphone test"><Link href="/setup" className={SMALL}>Open</Link></Row>}
              <Toggle checked={smallSusi} onChange={chooseSmallSusi} label="SUSI stays on top" description="A small SUSI to click while the app is minimised." />
              <Row label="Measure this PC" text="CPU, memory, graphics card">
                <select aria-label="Measure this PC" className="field py-1.5" value={statusSeconds} onChange={(event) => onStatusSeconds(Number(event.target.value))}>
                  {STATUS_SECONDS.map((seconds) => <option key={seconds} value={seconds}>{`Every ${seconds} seconds`}</option>)}
                </select>
              </Row>
              <Row label={`Version ${process.env.NEXT_PUBLIC_APP_VERSION}`} text="SUSI tells you by itself when there is a new one.">
                <button type="button" onClick={() => window.dispatchEvent(new Event(LOOK_FOR_UPDATE))} className={SMALL}>Look now</button>
              </Row>
            </Group>
          </div>
        )}
      </div>
    </div>
  );
}
