'use client';

/**
 * SUSI's voice for the whole app. It belongs to the page and not to the voice card, so that a talk
 * goes on while the user looks at another tab.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { addNotification } from '@/backend/services/notificationService';
import { ActionPipeline } from '@/lib/actions/ActionPipeline';
import { hydrateSecureCredentials, providerOwner } from '@/lib/ai/providerVault';
import { showNews } from '@/lib/desktop/shell';
import { useToast } from '@/lib/toast/ToastContext';
import type { VoiceLang, VoiceMode, VoiceState } from '@/types/realtimeVoice';
import { HybridVoiceEngine, type VoiceKind } from './HybridVoiceEngine';
import type { LiveHost } from './live/functions';
import { DEFAULT_LIVE_VOICE, isLiveVoice, type LiveVoiceName } from './live/shared';
import type { OwnVoice } from './ownVoice';
import { takeDue } from './reminders';
import { setTalking } from './talking';
import { chooseOwnVoice, LANGUAGE_KEY, savedLanguage, useOwnVoice } from './voiceChoice';

const VOICE_KEY = 'susi-live-voice';
const MICROPHONE_KEY = 'susi-voice-microphone';

export interface VoiceHost {
  mode: VoiceMode;
  onConsoleLine(speaker: 'USER' | 'SUSI', text: string): void;
  onOpenPage(page: string): void;
  /** A PC command from the simple voice, still in the user's words. */
  onPcCommand(text: string, recognized?: boolean, planText?: string): boolean | string;
  runPcSteps: NonNullable<LiveHost['runPcSteps']>;
  stopPc(): void;
  onProject(): void;
}

export interface VoiceAssistant {
  state: VoiceState;
  /** Talks with the speech model. Otherwise it works step by step. */
  live: boolean;
  mode: VoiceMode;
  /** What the user is saying, and what SUSI is saying. */
  heard: string;
  caption: string;
  language: VoiceLang;
  setLanguage(language: VoiceLang): void;
  /** One of Google's voices, or "own" for the user's voice at ElevenLabs. */
  voice: LiveVoiceName | 'own';
  setVoice(voice: LiveVoiceName | 'own'): void;
  ownVoice: OwnVoice | null;
  handsFree: boolean;
  setHandsFree(on: boolean): void;
  microphones: MediaDeviceInfo[];
  microphoneId: string;
  setMicrophone(id: string): void;
  /** The microphone button: starts, interrupts or stops, whatever makes sense now. */
  press(): void;
  sendRecording(): void;
  forget(): void;
  followLevel(listener: (level: number) => void): () => void;
}

export const isTalking = ({ state }: Pick<VoiceAssistant, 'state'>) => state !== 'idle' && state !== 'error';

export function useVoiceAssistant(host: VoiceHost): VoiceAssistant {
  const { success, info, error: showError } = useToast();
  const [state, setState] = useState<VoiceState>('idle');
  const [kind, setKind] = useState<VoiceKind>('live');
  const [heard, setHeard] = useState('');
  const [caption, setCaption] = useState('');
  const [language, setLanguage] = useState<VoiceLang>('hi-IN');
  const [voice, setVoice] = useState<LiveVoiceName>(DEFAULT_LIVE_VOICE);
  const { own, inUse: speaksOwn } = useOwnVoice();
  const [handsFree, setHandsFree] = useState(true);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [microphoneId, setMicrophoneId] = useState('');
  const engineRef = useRef<HybridVoiceEngine | null>(null);
  const latest = useRef({ host, success, info, showError });
  useEffect(() => {
    latest.current = { host, success, info, showError };
  });

  const { mode } = host;
  const live = kind === 'live' && mode !== 'offline';

  useEffect(() => {
    const findMicrophones = async () => {
      const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => []);
      setMicrophones(devices?.filter((device) => device.kind === 'audioinput' && device.deviceId) ?? []);
    };
    const engine = new HybridVoiceEngine(
      (text, recognized, planText) => latest.current.host.onPcCommand(text, recognized, planText),
      {
        runPcSteps: (said, steps, onWaiting) => latest.current.host.runPcSteps(said, steps, onWaiting),
        stopPc: () => latest.current.host.stopPc(),
        onProject: () => latest.current.host.onProject(),
      },
    );
    engineRef.current = engine;

    engine.onStateChange((next) => {
      setState(next);
      // The names of the microphones are only known once the user has allowed one.
      if (next === 'listening') void findMicrophones();
      if (next !== 'idle' && next !== 'error') return;
      setHeard('');
      setCaption('');
    });
    engine.onKindChange(setKind);
    engine.onTranscript((text) => {
      setHeard(text);
      if (text) setCaption('');
    });
    engine.onCaption((words) => {
      setCaption(words);
      setHeard('');
    });
    engine.onUserTurn((text) => latest.current.host.onConsoleLine('USER', text));
    engine.onResponse(({ replyText, action }) => {
      latest.current.host.onConsoleLine('SUSI', replyText);
      setHeard('');
      if (action?.type === 'NAVIGATE_TAB' && typeof action.payload?.tab === 'string') latest.current.host.onOpenPage(action.payload.tab);
    });
    engine.onNotice((message) => latest.current.info('SUSI voice', message));
    engine.onError((message) => latest.current.showError('Voice Assistant Error', message));

    const tellPcResult = (event: Event) => engine.announcePcResult((event as CustomEvent<{ message: string }>).detail.message);
    const changeConversation = (event: Event) => {
      setHeard('');
      void engine.restoreConversation((event as CustomEvent<{ history: Array<{ role: string; content: string }> }>).detail.history);
    };
    // The voice engine starts these actions itself. Here they are only shown.
    const shown = new Set<string>();
    const stopFollowing = ActionPipeline.onStateUpdate((actions) => {
      for (const action of actions) {
        if (!['completed', 'failed', 'blocked', 'cancelled'].includes(action.status) || shown.has(action.id)) continue;
        shown.add(action.id);
        setTimeout(() => ActionPipeline.clearCompleted(), 3_000);
        if (action.status === 'completed') latest.current.success('Action done', action.message || action.type);
        if (action.status === 'failed') latest.current.showError('Action failed', action.error || action.message);
        if (action.status === 'blocked') latest.current.showError('Action blocked', action.message);
      }
    });
    window.addEventListener('susi-pc-voice-result', tellPcResult);
    window.addEventListener('susi-conversation-changed', changeConversation);
    navigator.mediaDevices?.addEventListener('devicechange', findMicrophones);

    void findMicrophones();
    // Kept in this browser. They are read here because the server does not know them.
    const savedVoice = localStorage.getItem(VOICE_KEY);
    queueMicrotask(() => {
      setLanguage(savedLanguage());
      if (isLiveVoice(savedVoice)) setVoice(savedVoice);
      setMicrophoneId(localStorage.getItem(MICROPHONE_KEY) ?? '');
    });
    return () => {
      window.removeEventListener('susi-pc-voice-result', tellPcResult);
      window.removeEventListener('susi-conversation-changed', changeConversation);
      navigator.mediaDevices?.removeEventListener('devicechange', findMicrophones);
      stopFollowing();
      engine.cleanup();
      engineRef.current = null;
    };
  }, []);

  // The user's own voice is known as soon as the account was read, so that it also says the first sentence.
  useEffect(() => {
    const readAccount = () => { void hydrateSecureCredentials().catch(() => { /* Whoever needs a key reads again and tells why it does not work. */ }); };
    readAccount();
    window.addEventListener('susi-providers-updated', readAccount);
    return () => window.removeEventListener('susi-providers-updated', readAccount);
  }, []);

  // Reminders also come while the microphone is off.
  useEffect(() => {
    const timer = setInterval(() => {
      for (const { text, steps, late } of takeDue()) {
        const title = late ? 'Reminder from before' : 'Reminder';
        latest.current.info(title, text);
        void showNews(title, text);
        addNotification(providerOwner() ?? 'guest', { title, message: text, type: 'alert' });
        engineRef.current?.remind(text, late);
        if (!steps || late) continue;
        void latest.current.host.runPcSteps(text, steps, () => {}).then(({ done, message }) => {
          if (!done) engineRef.current?.announcePcResult(`PC action failed: ${message}`);
        });
      }
    }, 5_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => engineRef.current?.setMode(mode), [mode]);
  useEffect(() => engineRef.current?.setLanguage(language), [language]);
  useEffect(() => engineRef.current?.setVoice(voice, speaksOwn ? own : null), [voice, own, speaksOwn]);
  useEffect(() => engineRef.current?.setContinuousMode(handsFree), [handsFree]);
  useEffect(() => engineRef.current?.setMicrophone(microphoneId), [microphoneId]);

  const press = useCallback(() => {
    const engine = engineRef.current;
    if (state === 'speaking') engine?.stopSpeaking();
    else if (state === 'listening' || state === 'thinking') engine?.stopListening();
    else void engine?.startListening();
  }, [state]);

  // Ctrl+Alt+S in any app. The desktop app hears it and tells this page.
  useEffect(() => {
    window.addEventListener('susi-voice-key', press);
    return () => window.removeEventListener('susi-voice-key', press);
  }, [press]);

  useEffect(() => {
    setTalking(isTalking({ state }));
    return () => setTalking(false);
  }, [state]);

  const forget = useCallback(() => {
    const engine = engineRef.current;
    const goOn = isTalking({ state });
    void engine?.restoreConversation([]).then(() => { if (goOn) void engine.startListening(); });
    info('Conversation Cleared', 'Voice memory reset.');
  }, [state, info]);

  return {
    state, live, mode, heard, caption, language, voice: speaksOwn ? 'own' : voice, ownVoice: own, handsFree, setHandsFree, microphones, microphoneId, press, forget,
    setLanguage: useCallback((next: VoiceLang) => {
      localStorage.setItem(LANGUAGE_KEY, next);
      setLanguage(next);
    }, []),
    setVoice: useCallback((next: LiveVoiceName | 'own') => {
      chooseOwnVoice(next === 'own');
      if (next === 'own') return;
      localStorage.setItem(VOICE_KEY, next);
      setVoice(next);
    }, []),
    setMicrophone: useCallback((id: string) => {
      localStorage.setItem(MICROPHONE_KEY, id);
      setMicrophoneId(id);
    }, []),
    sendRecording: useCallback(() => { void engineRef.current?.finishListening(); }, []),
    followLevel: useCallback((listener: (level: number) => void) => engineRef.current?.onMicrophoneLevel(listener) ?? (() => {}), []),
  };
}
