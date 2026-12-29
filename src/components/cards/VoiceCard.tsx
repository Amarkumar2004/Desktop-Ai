'use client';

import React, { useState, useEffect, useRef, useSyncExternalStore } from 'react';
import {
  Mic,
  MicOff,
  Volume2,
  Users,
  Square,
  Sparkles,
  Wifi,
  WifiOff,
  RotateCcw,
} from 'lucide-react';
import { VoiceMemory } from '@/components/voice/VoiceMemory';
import { isNativeDesktop } from '@/lib/desktop/DesktopSetupGate';
import { LIVE_VOICES, isLiveVoice, type LiveVoiceName } from '@/lib/voice/live/shared';
import { isTalking, type VoiceAssistant } from '@/lib/voice/useVoiceAssistant';
import type { Agent } from '@/types/dashboard';
import { VOICE_LANGUAGES, type VoiceLang, type VoiceState } from '@/types/realtimeVoice';
import { ApprovalService } from '@/lib/security/approvalService';
import { PermissionRequest } from '@/lib/security/types';

interface Wire { from: [x: number, y: number]; to: [x: number, y: number] }

const AGENTS_LIST = [
  {
    id: 'LEX',
    name: 'LEX',
    role: 'Development',
    initials: 'LE',
    color: '#8B5CF6',
    gradient: 'from-purple-500 to-indigo-600',
    cardBorder: 'border-purple-200/70 hover:border-purple-300',
    cardBg: 'bg-purple-50/40 hover:bg-purple-50/70',
    dotBg: 'bg-purple-500',
    barColor: '#A855F7',
  },
  {
    id: 'SUSI',
    name: 'SUSI',
    role: 'Manager & Tester',
    initials: 'SU',
    color: '#3B82F6',
    gradient: 'from-blue-500 to-cyan-500',
    cardBorder: 'border-blue-200/70 hover:border-blue-300',
    cardBg: 'bg-blue-50/40 hover:bg-blue-50/70',
    dotBg: 'bg-blue-500',
    barColor: '#3B82F6',
  },
  {
    id: 'SPY',
    name: 'SPY',
    role: 'Research',
    initials: 'SP',
    color: '#F59E0B',
    gradient: 'from-amber-500 to-orange-500',
    cardBorder: 'border-amber-200/70 hover:border-amber-300',
    cardBg: 'bg-amber-50/40 hover:bg-amber-50/70',
    dotBg: 'bg-amber-500',
    barColor: '#F59E0B',
  },
  {
    id: 'EURO',
    name: 'EURO',
    role: 'Analysis',
    initials: 'EU',
    color: '#10B981',
    gradient: 'from-emerald-500 to-teal-500',
    cardBorder: 'border-emerald-200/70 hover:border-emerald-300',
    cardBg: 'bg-emerald-50/40 hover:bg-emerald-50/70',
    dotBg: 'bg-emerald-500',
    barColor: '#10B981',
  },
];

const WIRE_COLORS = [
  { gradientId: 'glex', fillColor: '#C084FC', dur: '2.4s' },
  { gradientId: 'gsusi', fillColor: '#60A5FA', dur: '2.0s' },
  { gradientId: 'gspy', fillColor: '#FCD34D', dur: '2.7s' },
  { gradientId: 'geuro', fillColor: '#34D399', dur: '2.2s' },
];

interface OracleVoiceCardProps {
  agents: Agent[];
  voice: VoiceAssistant;
  onSelectAgent: (agentId: string) => void;
  onChangeMode: () => void;
}

const never = () => () => {};

const VOICE_GROUPS = [
  { label: 'Female voices', female: true },
  { label: 'Male voices', female: false },
].map(({ label, female }) => ({
  label, voices: (Object.keys(LIVE_VOICES) as LiveVoiceName[]).filter((name) => LIVE_VOICES[name].female === female),
}));

export default function OracleVoiceCard({ agents, voice, onSelectAgent, onChangeMode }: OracleVoiceCardProps) {
  const { state: sessionState, live, mode: voiceMode, heard, caption, handsFree, microphones, microphoneId, followLevel } = voice;
  const micMeter = useRef<HTMLMeterElement | null>(null);
  const [pendingPerm, setPendingPerm] = useState<PermissionRequest | null>(null);
  const inApp = useSyncExternalStore(never, isNativeDesktop, () => false);

  // Dynamic wire positioning
  const dotRefs = useRef<(HTMLDivElement | null)[]>([]);
  const receivingDotRefs = useRef<(HTMLDivElement | null)[]>([]);
  const wireContainerRef = useRef<HTMLDivElement>(null);
  const [wires, setWires] = useState<Wire[]>([]);
  // Listen to active permission changes
  useEffect(() => {
    return ApprovalService.onPermissionChange((req) => {
      setPendingPerm(req);
    });
  }, []);

  useEffect(() => followLevel((level) => {
    if (micMeter.current) micMeter.current.value = level;
  }), [followLevel]);

  // The wires go from the dot of each agent to its dot beside the microphone, wherever both are.
  useEffect(() => {
    const area = wireContainerRef.current;
    if (!area) return;
    const measure = () => {
      const { left, top } = area.getBoundingClientRect();
      const centre = (dot: HTMLDivElement): Wire['from'] => {
        const box = dot.getBoundingClientRect();
        return [Math.round(box.left + box.width / 2 - left), Math.round(box.top + box.height / 2 - top)];
      };
      setWires(dotRefs.current.flatMap((dot, index) => {
        const target = receivingDotRefs.current[index];
        // On a narrow screen the parts stand below each other, without wires.
        return dot && target?.offsetParent ? [{ from: centre(dot), to: centre(target) }] : [];
      }));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    for (const dot of receivingDotRefs.current) if (dot?.parentElement?.parentElement) observer.observe(dot.parentElement.parentElement);
    return () => observer.disconnect();
  }, []);

  const stateLabel: Record<VoiceState, string> = {
    idle: 'Ready to Talk',
    listening: live ? 'Listening. Just talk.' : 'Listening...',
    thinking: 'Working on it...',
    speaking: 'Speaking (Tap to interrupt)',
    error: 'Voice error',
  };

  const stateBadge: Record<VoiceState, string> = {
    idle: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    listening: 'bg-rose-50 text-rose-600 border-rose-200 animate-pulse',
    thinking: 'bg-amber-50 text-amber-600 border-amber-200 animate-pulse',
    speaking: 'bg-purple-50 text-purple-700 border-purple-200 animate-pulse',
    error: 'bg-stone-50 text-stone-700 border-stone-200',
  };

  return (
    <div className="w-full bg-white border border-stone-100 rounded-2xl shadow-[0_4px_24px_rgba(0,0,0,0.03)] p-4 flex flex-col min-h-[300px] justify-between overflow-hidden">
      <div className="flex flex-col md:flex-row w-full items-stretch gap-3 flex-1">
        {/* ══════════════════════════════════════════ */}
        {/* LEFT PANEL — AGENT STATUS                 */}
        {/* ══════════════════════════════════════════ */}
        <div className="flex flex-col w-full md:w-[36%] border-b md:border-b-0 md:border-r border-stone-100 pr-0 md:pr-3 pb-2.5 md:pb-0 justify-between">
          {/* Header */}
          <div className="flex items-center justify-between pb-2 border-b border-stone-100 shrink-0">
            <div className="flex items-center gap-2">
              <div className="w-6.5 h-6.5 rounded-lg flex items-center justify-center bg-purple-100/80 border border-purple-200">
                <Users className="w-3.5 h-3.5 text-purple-600" />
              </div>
              <div>
                <p className="text-[11px] font-extrabold text-stone-800 uppercase tracking-wider leading-none">
                  AGENT WORKFORCE
                </p>
                <p className="text-[9px] font-semibold text-stone-400 mt-0.5 uppercase tracking-wider">
                  {agents.length} agent records
                </p>
              </div>
            </div>
          </div>

          {/* Agent Cards */}
          <div className="flex flex-col gap-2 my-auto py-2 justify-between flex-1">
            {AGENTS_LIST.map((agent, index) => (
              <div
                key={agent.id}
                onClick={() => onSelectAgent(agent.id)}
                className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl border ${agent.cardBorder} ${agent.cardBg} transition-all cursor-pointer group`}
              >
                {/* Avatar */}
                <div
                  className={`w-7 h-7 rounded-full bg-gradient-to-br ${agent.gradient} text-white font-bold text-[10px] flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform`}
                >
                  {agent.initials}
                </div>

                {/* Name + Role */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <p className="text-[11.5px] font-extrabold text-stone-800 leading-tight">
                      {agent.name}
                    </p>
                    <span className="rounded border border-stone-200 bg-stone-50 px-1.5 text-[8.5px] font-bold text-stone-600">
                      {agents.find((item) => item.id.toUpperCase() === agent.id)?.status ?? 'Unknown'}
                    </span>
                  </div>
                  <p className="text-[9.5px] text-stone-400 font-medium truncate mt-0.5">
                    {agents.find((item) => item.id.toUpperCase() === agent.id)?.role ?? agent.role}
                  </p>
                </div>

                {/* Output dot */}
                <div
                  ref={(el) => {
                    dotRefs.current[index] = el;
                  }}
                  className="relative flex items-center justify-center w-2.5 h-2.5 -mr-1"
                >
                  <span className={`w-2 h-2 rounded-full ${agent.dotBg} ring-2 ring-white`} />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* ══════════════════════════════════════════ */}
        {/* CENTER — SYNAPSE WIRES                     */}
        {/* ══════════════════════════════════════════ */}
        <div
          ref={wireContainerRef}
          className="pointer-events-none relative z-10 hidden w-8 shrink-0 self-stretch md:block"
        >
          <svg className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
            <defs>
              <linearGradient id="glex" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#8B5CF6" />
                <stop offset="100%" stopColor="#C084FC" />
              </linearGradient>
              <linearGradient id="gsusi" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#3B82F6" />
                <stop offset="100%" stopColor="#60A5FA" />
              </linearGradient>
              <linearGradient id="gspy" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#F59E0B" />
                <stop offset="100%" stopColor="#FCD34D" />
              </linearGradient>
              <linearGradient id="geuro" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#10B981" />
                <stop offset="100%" stopColor="#34D399" />
              </linearGradient>
            </defs>

            {wires.map(({ from, to }, i) => {
              const wc = WIRE_COLORS[i];
              const middle = Math.round((from[0] + to[0]) / 2);
              const path = `M ${from.join(' ')} C ${middle} ${from[1]}, ${middle} ${to[1]}, ${to.join(' ')}`;
              return (
                <React.Fragment key={i}>
                  <path
                    d={path}
                    stroke={`url(#${wc.gradientId})`}
                    strokeWidth="2"
                    fill="none"
                    opacity="0.8"
                  />
                  <circle r="2.5" fill={wc.fillColor}>
                    <animateMotion path={path} dur={wc.dur} repeatCount="indefinite" />
                  </circle>
                </React.Fragment>
              );
            })}
          </svg>
        </div>

        {/* ══════════════════════════════════════════ */}
        {/* RIGHT PANEL — CLEAN CHATGPT VOICE ORB      */}
        {/* ══════════════════════════════════════════ */}
        <div className="flex-1 flex flex-col justify-between min-w-0">
          {/* Header */}
          <div className="flex items-center justify-between pb-2 border-b border-stone-100 shrink-0 gap-1.5 flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-6.5 h-6.5 rounded-lg flex items-center justify-center bg-amber-100/80 border border-amber-200 shrink-0">
                <Volume2 className="w-3.5 h-3.5 text-amber-600" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-extrabold text-stone-800 uppercase tracking-wider leading-none">
                  SUSI VOICE AI
                </p>
                <p className="text-[9px] font-semibold text-stone-400 mt-0.5 truncate">
                  {voiceMode === 'offline' ? (
                    <span className="text-amber-700 font-bold">Offline: only this PC</span>
                  ) : live ? (
                    <span className="text-emerald-700 font-bold">Live voice: talk and interrupt freely</span>
                  ) : (
                    <span className="text-stone-600 font-bold">Simple voice: one question at a time</span>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              <select
                aria-label="Voice language"
                value={voice.language}
                onChange={(event) => voice.setLanguage(event.target.value as VoiceLang)}
                className="rounded-full border border-purple-200 bg-purple-50 px-2 py-0.5 text-[9px] font-bold text-purple-800"
              >
                {Object.entries(VOICE_LANGUAGES).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>

              {voiceMode !== 'offline' && (
                <select
                  aria-label="Voice of SUSI"
                  title="Voice of SUSI"
                  value={voice.voice}
                  onChange={(event) => { if (isLiveVoice(event.target.value)) voice.setVoice(event.target.value); }}
                  className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[9px] font-bold text-blue-800"
                >
                  {VOICE_GROUPS.map((group) => (
                    <optgroup key={group.label} label={group.label}>
                      {group.voices.map((name) => (
                        <option key={name} value={name}>{`${name} (${LIVE_VOICES[name].style})`}</option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              )}

              {/* Continuous Hands-Free Mode Toggle */}
              <button
                type="button"
                onClick={() => voice.setHandsFree(!handsFree)}
                aria-pressed={handsFree}
                title={handsFree ? 'SUSI keeps listening after an answer' : 'The microphone turns off after each answer'}
                className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold border transition-colors cursor-pointer ${
                  handsFree
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                    : 'bg-stone-50 text-stone-600 border-stone-200 hover:bg-stone-100'
                }`}
              >
                <Sparkles className="w-2.5 h-2.5" />
                <span>Hands-free: {handsFree ? 'ON' : 'OFF'}</span>
              </button>

              {/* Mode Toggle Button */}
              <button
                type="button"
                onClick={onChangeMode}
                title="AI mode. Click to change between Auto, Offline and Online."
                className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[9.5px] font-extrabold border transition-all cursor-pointer shadow-2xs ${
                  voiceMode === 'offline'
                    ? 'bg-amber-100 text-amber-900 border-amber-300 hover:bg-amber-200'
                    : 'bg-emerald-100 text-emerald-900 border-emerald-300 hover:bg-emerald-200'
                }`}
              >
                {voiceMode === 'offline' ? (
                  <>
                    <WifiOff className="w-3 h-3 text-amber-700" />
                    <span>OFFLINE</span>
                  </>
                ) : (
                  <>
                    <Wifi className="w-3 h-3 text-emerald-700" />
                    <span>{voiceMode === 'online' ? 'ONLINE AI' : 'AUTO AI'}</span>
                  </>
                )}
              </button>

              {/* Reset Voice Memory */}
              <button
                type="button"
                onClick={voice.forget}
                title="Reset Voice Memory"
                className="p-1 rounded-full text-stone-400 hover:text-stone-700 hover:bg-stone-100 border border-transparent transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Body: Glowing Fluid Voice Orb + Equalizer */}
          <label className="my-2 flex items-center gap-2 text-[11px] text-stone-700">
            <span className="shrink-0">Microphone</span>
            <select
              className="min-w-0 flex-1 rounded-md border border-stone-300 bg-white px-2 py-1"
              value={microphoneId}
              disabled={isTalking(voice)}
              onChange={(event) => voice.setMicrophone(event.target.value)}
            >
              <option value="">{microphones.find((device) => device.deviceId === 'default')?.label || 'Windows default'}</option>
              {microphoneId && !microphones.some((device) => device.deviceId === microphoneId) && (
                <option value={microphoneId}>Previously selected microphone</option>
              )}
              {microphones.filter((device) => device.deviceId !== 'default' && device.deviceId !== 'communications').map((device, index) => (
                <option key={device.deviceId} value={device.deviceId}>{device.label || `Microphone ${index + 1}`}</option>
              ))}
            </select>
          </label>
          <div className="flex items-center justify-between gap-3 my-auto py-3 px-4 bg-gradient-to-r from-stone-50/60 via-amber-50/30 to-purple-50/40 rounded-xl border border-stone-100">
            {/* Receiving nodes */}
            <div className="hidden md:flex flex-col gap-2.5 shrink-0">
              {[
                { bg: 'bg-purple-500' },
                { bg: 'bg-blue-500' },
                { bg: 'bg-amber-500' },
                { bg: 'bg-emerald-500' },
              ].map((dot, i) => (
                <div
                  key={i}
                  ref={(el) => {
                    receivingDotRefs.current[i] = el;
                  }}
                  className="relative flex items-center justify-center w-2 h-2"
                >
                  <span className={`w-2 h-2 rounded-full ${dot.bg} ring-2 ring-white`} />
                </div>
              ))}
            </div>

            {/* Glowing Fluid Orb */}
            <div className="flex flex-col items-center justify-center flex-1">
              <div className="relative flex items-center justify-center py-1">
                {/* Outer animated fluid aura */}
                <div
                  className={`absolute w-24 h-24 rounded-full transition-all duration-700 blur-xl opacity-50 ${
                    sessionState === 'listening'
                      ? 'bg-rose-400 animate-pulse'
                      : sessionState === 'thinking'
                        ? 'bg-amber-400 animate-pulse'
                        : sessionState === 'speaking'
                          ? 'bg-purple-400 animate-pulse'
                          : 'bg-indigo-300'
                  }`}
                />

                {/* Pulsing Ripple Rings */}
                {isTalking(voice) && (
                  <span
                    className={`absolute w-20 h-20 rounded-full animate-ping opacity-30 ${
                      sessionState === 'listening'
                        ? 'bg-rose-500'
                        : sessionState === 'thinking'
                          ? 'bg-amber-500'
                          : 'bg-purple-500'
                    }`}
                  />
                )}

                {/* Interactive Mic Button */}
                <button
                  type="button"
                  onClick={voice.press}
                  aria-label={sessionState === 'speaking' ? 'Stop speaking' : sessionState === 'listening' || sessionState === 'thinking' ? 'Stop listening' : 'Start voice'}
                  className="relative rounded-full flex items-center justify-center transition-all duration-300 shadow-xl cursor-pointer hover:scale-105 active:scale-95"
                  style={{
                    width: 74,
                    height: 74,
                    background:
                      sessionState === 'listening'
                        ? 'linear-gradient(135deg, #F43F5E, #FB7185)'
                        : sessionState === 'thinking'
                          ? 'linear-gradient(135deg, #F59E0B, #FB923C)'
                          : sessionState === 'speaking'
                            ? 'linear-gradient(135deg, #8B5CF6, #6366F1)'
                            : 'linear-gradient(135deg, #3B82F6, #8B5CF6)',
                    boxShadow:
                      sessionState === 'listening'
                        ? '0 8px 30px rgba(244, 63, 94, 0.5)'
                        : sessionState === 'thinking'
                          ? '0 8px 30px rgba(245, 158, 11, 0.5)'
                          : sessionState === 'speaking'
                            ? '0 8px 30px rgba(139, 92, 246, 0.5)'
                            : '0 8px 25px rgba(59, 130, 246, 0.35)',
                  }}
                >
                  {sessionState === 'listening' || sessionState === 'thinking' ? (
                    <MicOff className="w-7 h-7 text-white drop-shadow" />
                  ) : sessionState === 'speaking' ? (
                    <Square className="w-5 h-5 text-white drop-shadow fill-white" />
                  ) : (
                    <Mic className="w-7 h-7 text-white drop-shadow" />
                  )}
                </button>
              </div>

              {/* Status Indicator & Live Transcript Display */}
              <div className="mt-1.5 flex flex-col items-center gap-1.5">
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${stateBadge[sessionState]}`}>
                  {stateLabel[sessionState]}
                </span>
                {sessionState === 'listening' && (
                  <>
                  <meter ref={micMeter} min={0} max={0.06} low={0.008} high={0.02} optimum={0.04} aria-label="Microphone input level" className="w-24" />
                  {!live && (
                    <button
                      type="button"
                      onClick={voice.sendRecording}
                      className="rounded-md border border-stone-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-stone-800 hover:bg-stone-100"
                    >
                      Send recording
                    </button>
                  )}
                  </>
                )}
                {pendingPerm && pendingPerm.status === 'PENDING' && (
                  <div className="mt-1 flex flex-col items-center gap-0.5 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400 text-center animate-pulse">
                    <span className="text-[10px] font-bold text-amber-900">
                      ⚡ Awaiting Voice Approval
                    </span>
                    <span className="text-[9.5px] text-amber-800 font-medium">
                      Say “Haan / Allow” or “Nahi / Deny”
                    </span>
                  </div>
                )}
                {heard && (
                  <p className="mt-1 text-[11px] font-semibold text-stone-700 bg-white/90 border border-stone-200 px-3 py-1 rounded-lg max-w-[320px] line-clamp-2 text-center shadow-2xs">
                    “{heard}”
                  </p>
                )}
                {caption && (
                  <p className="mt-1 text-[11px] font-semibold text-blue-900 bg-blue-50 border border-blue-200 px-3 py-1 rounded-lg max-w-[320px] line-clamp-4 text-center shadow-2xs">
                    {caption}
                  </p>
                )}
                {sessionState === 'idle' && (
                  <p className="mt-1 max-w-[340px] text-center text-[11px] leading-relaxed text-stone-600">
                    {voice.language === 'hi-IN'
                      ? 'बोलिए: “क्रोम खोलो”, “मेरी दुकान की website बनाओ”, “शाम 5 बजे दवाई याद दिलाना”, “screen पर क्या लिखा है?”'
                      : 'Say “open Chrome”, “build a website for my shop”, “remind me at 5 pm” or “what is on my screen?”'}
                    {inApp && <span className="block text-stone-500">Ctrl+Alt+S turns the microphone on and off in every app.</span>}
                  </p>
                )}
              </div>
            </div>
          </div>
          <VoiceMemory />
        </div>
      </div>
    </div>
  );
}
