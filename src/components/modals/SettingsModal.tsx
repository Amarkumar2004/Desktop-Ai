'use client';

import React from 'react';
import Link from 'next/link';
import { X, Settings, Volume2, Bell, Activity, KeyRound, ChevronRight } from 'lucide-react';
import NotificationChoices from '@/components/account/NotificationChoices';
import Toggle from '@/components/account/ui/Toggle';
import { LIVE_VOICES, isLiveVoice, type LiveVoiceName } from '@/lib/voice/live/shared';
import { isTalking, type VoiceAssistant } from '@/lib/voice/useVoiceAssistant';
import { VOICE_LANGUAGES, type VoiceLang } from '@/types/realtimeVoice';

export const STATUS_SECONDS = [2, 5, 15];

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  voice: VoiceAssistant;
  /** How often the load of this PC is measured. Only the Windows app can do that. */
  statusSeconds: number;
  onStatusSeconds: (seconds: number) => void;
}

const field = 'max-w-[62%] rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] font-semibold text-stone-700 disabled:opacity-60';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-3 rounded-xl border border-stone-200/70 bg-stone-50/70 p-3">
      <span className="font-bold text-stone-800">{label}</span>
      {children}
    </label>
  );
}

function Group({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-stone-500">{icon}{title}</h4>
      {children}
    </section>
  );
}

/** The settings of the app itself. Everything here has an effect at once. */
export default function SettingsModal({ isOpen, onClose, voice, statusSeconds, onStatusSeconds }: SettingsModalProps) {
  if (!isOpen) return null;
  const talking = isTalking(voice);

  return (
    <div className="fixed inset-0 z-50 bg-stone-900/40 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-200">
      <div role="dialog" aria-modal="true" aria-label="System preferences" className="flex max-h-full w-full max-w-md flex-col rounded-2xl border border-stone-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-stone-100 p-5 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-100/80 border border-amber-200/80 flex items-center justify-center text-amber-800">
              <Settings className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-stone-900">System Preferences</h3>
              <p className="text-[11px] text-stone-500">A change takes effect at once.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto p-5 pt-4 text-xs">
          <Group icon={<Volume2 className="w-3.5 h-3.5 text-amber-600" />} title="Voice">
            <Row label="Language">
              <select className={field} value={voice.language} onChange={(event) => voice.setLanguage(event.target.value as VoiceLang)}>
                {Object.entries(VOICE_LANGUAGES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </Row>
            <Row label="Voice of SUSI">
              <select className={field} value={voice.voice} onChange={(event) => { if (isLiveVoice(event.target.value)) voice.setVoice(event.target.value); }}>
                {(Object.keys(LIVE_VOICES) as LiveVoiceName[]).map((name) => (
                  <option key={name} value={name}>{`${name} (${LIVE_VOICES[name].female ? 'female' : 'male'}, ${LIVE_VOICES[name].style})`}</option>
                ))}
              </select>
            </Row>
            <Row label="Microphone">
              <select className={field} value={voice.microphoneId} disabled={talking} onChange={(event) => voice.setMicrophone(event.target.value)}>
                <option value="">Windows default</option>
                {voice.microphoneId && !voice.microphones.some((device) => device.deviceId === voice.microphoneId) && (
                  <option value={voice.microphoneId}>Previously selected microphone</option>
                )}
                {voice.microphones.filter((device) => device.deviceId !== 'default' && device.deviceId !== 'communications').map((device, index) => (
                  <option key={device.deviceId} value={device.deviceId}>{device.label || `Microphone ${index + 1}`}</option>
                ))}
              </select>
            </Row>
            <Toggle checked={voice.handsFree} onChange={voice.setHandsFree} label="Hands-free" description="SUSI keeps listening after an answer. Otherwise the microphone turns off." />
          </Group>

          <Group icon={<Bell className="w-3.5 h-3.5 text-emerald-600" />} title="Tell me when">
            <NotificationChoices />
          </Group>

          <Group icon={<Activity className="w-3.5 h-3.5 text-blue-600" />} title="This PC">
            <Row label="Measure CPU, memory and GPU">
              <select className={field} value={statusSeconds} onChange={(event) => onStatusSeconds(Number(event.target.value))}>
                {STATUS_SECONDS.map((seconds) => <option key={seconds} value={seconds}>{`Every ${seconds} seconds`}</option>)}
              </select>
            </Row>
          </Group>

          <Link
            href="/settings/ai-providers"
            onClick={onClose}
            className="flex items-center justify-between p-3 bg-amber-50/70 hover:bg-amber-100/80 border border-amber-200/90 rounded-xl transition-all group cursor-pointer"
          >
            <div className="space-y-0.5">
              <div className="font-bold text-stone-900 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                <span>AI Providers & API Keys</span>
              </div>
              <p className="text-[10.5px] text-stone-500">Paste a key and choose its model.</p>
            </div>
            <ChevronRight className="w-4 h-4 text-stone-400 group-hover:text-amber-700 group-hover:translate-x-0.5 transition-all" />
          </Link>
        </div>
      </div>
    </div>
  );
}
