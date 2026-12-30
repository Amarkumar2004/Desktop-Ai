'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AudioLines, ChevronDown, Languages, Mic, MicOff, ShieldAlert, Square, type LucideIcon } from 'lucide-react';
import AgentAvatar from '@/components/common/AgentAvatar';
import { AGENT_LOOK } from '@/components/team/look';
import SpecialistFace from '@/components/team/SpecialistFace';
import { VoiceMemory } from '@/components/voice/VoiceMemory';
import VoiceSelect from '@/components/voice/VoiceSelect';
import { useLiveAgentStatus } from '@/lib/agentStatusAdapter';
import type { AgentsAtWork } from '@/lib/agentTeam/specialistWork';
import { TEAM_AGENTS, type TeamAgentId } from '@/lib/agentTeam/types';
import { useInApp } from '@/lib/hooks/useInApp';
import { ApprovalService } from '@/lib/security/approvalService';
import type { PermissionRequest } from '@/lib/security/types';
import { isTalking, type VoiceAssistant } from '@/lib/voice/useVoiceAssistant';
import { GREETINGS, yesOrNo } from '@/lib/voice/words';
import type { Agent, TaskItem } from '@/types/dashboard';
import { VOICE_LANGUAGES, type VoiceLang, type VoiceState } from '@/types/realtimeVoice';
import { wavePaths, type WaveEnds } from './waves';

interface Wave extends WaveEnds { id: TeamAgentId; path: string }

/** In the order of the work: the manager first, the developer last. */
const TEAM: TeamAgentId[] = ['SUSI', 'SPY', 'EURO', 'LEX'];
/** Each agent has one colour, for the card and for the wave to the microphone. */
const COLORS: Record<TeamAgentId, { wave: string; free: string; atWork: string }> = {
  SUSI: { wave: '#3B82F6', free: 'bg-blue-50 hover:border-blue-300', atWork: 'border-blue-400 bg-blue-100' },
  SPY: { wave: '#F59E0B', free: 'bg-amber-50 hover:border-amber-300', atWork: 'border-amber-400 bg-amber-100' },
  EURO: { wave: '#10B981', free: 'bg-emerald-50 hover:border-emerald-300', atWork: 'border-emerald-400 bg-emerald-100' },
  LEX: { wave: '#8B5CF6', free: 'bg-violet-50 hover:border-violet-300', atWork: 'border-violet-400 bg-violet-100' },
};
/** How high the waves end at the microphone, from its middle, as a part of its radius. */
const ENDS = [-0.7, -0.24, 0.24, 0.7];
/** So many specialists are shown with their face. */
const FACES = 3;
/** The seconds that a face needs along a wave, as in "animate-wave-ride". */
const RIDE = 2.7;

/** How the microphone looks, and what SUSI does meanwhile. */
const ORB: Record<VoiceState, { text: string; orb: string; ring: string; susi?: string }> = {
  idle: { text: 'Tap and talk', orb: 'from-blue-500 to-violet-500 shadow-[0_12px_28px_-10px_var(--color-blue-500)]', ring: 'bg-indigo-500/10' },
  listening: { text: 'I am listening', susi: 'Listening to you', orb: 'from-rose-500 to-rose-400 shadow-[0_12px_28px_-10px_var(--color-rose-500)]', ring: 'bg-rose-500/10' },
  thinking: { text: 'Working on it', susi: 'Working on it', orb: 'from-amber-500 to-orange-400 shadow-[0_12px_28px_-10px_var(--color-amber-500)]', ring: 'bg-amber-500/12' },
  speaking: { text: 'Speaking. Tap to interrupt.', susi: 'Talking to you', orb: 'from-violet-500 to-indigo-500 shadow-[0_12px_28px_-10px_var(--color-violet-500)]', ring: 'bg-violet-500/12' },
  error: { text: 'That did not work. Tap to try again.', orb: 'from-blue-500 to-violet-500 shadow-[0_12px_28px_-10px_var(--color-blue-500)]', ring: 'bg-stone-500/10' },
};
/** A microphone level that counts as loud. */
const LOUD = 0.04;
/** Who works is known from the agents themselves. A task that nobody has started keeps nobody busy. */
const NO_TASKS: TaskItem[] = [];
const PILL = 'relative flex items-center gap-1 rounded-full border border-stone-200 bg-white px-2 py-1 text-[12px] font-semibold text-stone-700 transition-colors hover:border-amber-300 focus-within:ring-2 focus-within:ring-amber-400';
/** The list lies over its whole button, so that a click anywhere opens it. */
const LIST = 'absolute inset-0 w-full cursor-pointer appearance-none opacity-0';

/** The classes "border-(--agent)" and "bg-(--agent)" take this colour. */
const inColorOf = (id: TeamAgentId) => ({ '--agent': COLORS[id].wave }) as React.CSSProperties;

/** A setting: what is chosen, below the list to choose from. */
function Choice({ icon: Icon, chosen, children }: { icon: LucideIcon; chosen: React.ReactNode; children: React.ReactNode }) {
  return (
    <span className={PILL}>
      <Icon className="h-3.5 w-3.5 shrink-0 text-indigo-500" aria-hidden />
      <span className="max-w-28 truncate" aria-hidden>{chosen}</span>
      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-stone-400" aria-hidden />
      {children}
    </span>
  );
}

/** "English (India)" is only "English" where there is little room. */
function LanguageName({ language }: { language: VoiceLang }) {
  const name = VOICE_LANGUAGES[language];
  const cut = name.search(/ [/(]/);
  return cut < 0 ? name : <>{name.slice(0, cut)}<span className="@max-2xl:hidden">{name.slice(cut)}</span></>;
}

interface VoiceCardProps {
  agents: Agent[];
  /** Who works on a task right now. */
  atWork: AgentsAtWork;
  /** What SUSI does right now besides the tasks: an answer in the chat, or a step on this PC. */
  susiDoes?: string;
  voice: VoiceAssistant;
  /** The first name of the user. */
  name?: string;
  /** Only the AI on this PC may be used. */
  offline: boolean;
  onSelectAgent: (agent: Agent) => void;
}

/**
 * The top of the dashboard: the team in one box, the microphone in the other, and a wave from each agent to it.
 * The height stays the same while SUSI talks or works, because Agent Town below gets the rest of the screen.
 */
export default function VoiceCard({ agents, atWork, susiDoes, voice, name, offline, onSelectAgent }: VoiceCardProps) {
  const { state, live, heard, caption, handsFree, followLevel } = voice;
  const talking = isTalking(voice);
  const inApp = useInApp();
  const [asked, setAsked] = useState<PermissionRequest | null>(null);
  const team = TEAM.flatMap((id) => {
    const agent = agents.find((item) => item.id.toUpperCase() === id);
    if (!agent) return [];
    const task = atWork[id];
    const inTask = task || agent.status === 'Busy' ? task?.activity || task?.title || agent.currentTask || 'Working' : '';
    // SUSI is also the one who listens, talks, writes and uses this PC.
    const now = (id === 'SUSI' && (ORB[state].susi ?? susiDoes)) || inTask;
    return [{ id, agent, now, people: task?.people ?? [] }];
  });
  const busy = team.filter(({ now }) => now).length;
  const status = useLiveAgentStatus(agents, NO_TASKS, { isDisconnected: offline });
  const away = status.offline === status.total;

  const area = useRef<HTMLDivElement>(null);
  const teamBox = useRef<HTMLDivElement>(null);
  const cards = useRef<Partial<Record<TeamAgentId, HTMLButtonElement | null>>>({});
  const voiceBox = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const orb = useRef<HTMLButtonElement>(null);
  const [waves, setWaves] = useState<Wave[]>([]);

  useEffect(() => ApprovalService.onPermissionChange(setAsked), []);

  // The ring around the microphone grows with the voice, so that everybody sees whether they are heard.
  useEffect(() => {
    if (state !== 'listening') return;
    const button = orb.current;
    const stop = followLevel((level) => button?.style.setProperty('--level', Math.min(1, level / LOUD).toFixed(2)));
    return () => {
      stop();
      button?.style.removeProperty('--level');
    };
  }, [state, followLevel]);

  // The waves go from each agent to the microphone, wherever both are.
  useEffect(() => {
    const box = area.current;
    const talk = voiceBox.current;
    if (!box || !talk) return;
    const measure = () => {
      const { left, top } = box.getBoundingClientRect();
      const target = ring.current?.getBoundingClientRect();
      const teamRight = teamBox.current?.getBoundingClientRect().right;
      if (!target || teamRight === undefined) return;
      const voiceLeft = talk.getBoundingClientRect().left;
      const radius = target.width / 2 + 4;
      // On a narrow screen the boxes stand below each other, without waves.
      const ends = teamRight > voiceLeft ? [] : TEAM.flatMap((id, index) => {
        const card = cards.current[id]?.getBoundingClientRect();
        if (!card) return [];
        const from: WaveEnds['from'] = [Math.round(card.right - left), Math.round(card.top + card.height / 2 - top)];
        const to: WaveEnds['to'] = [
          Math.round(target.left + target.width / 2 - left - radius * Math.sqrt(1 - ENDS[index] ** 2)),
          Math.round(target.top + target.height / 2 - top + radius * ENDS[index]),
        ];
        return [{ id, from, to }];
      });
      const paths = wavePaths(ends, Math.round((teamRight + voiceLeft) / 2 - left));
      setWaves(ends.map((end, index) => ({ ...end, path: paths[index] })));
    };
    const observer = new ResizeObserver(measure);
    // The microphone moves with everything above and below it.
    for (const part of [box, talk, ...talk.children, ...Object.values(cards.current)]) if (part) observer.observe(part);
    return () => observer.disconnect();
  }, [team.length]);

  const OrbIcon = state === 'listening' || state === 'thinking' ? MicOff : state === 'speaking' ? Square : Mic;
  const ways = offline ? 'SUSI answers with the AI on this PC.'
    : live ? 'Talk as with a person. You can interrupt at any time.'
      : 'One question at a time. SUSI answers when you have finished.';
  const words = heard ? `“${heard}”` : caption;
  // Words that come one after the other are shown from their end, like a subtitle. A whole answer is shown from its beginning.
  const growing = Boolean(heard) || live;

  return (
    <section aria-labelledby="voice-title" className="@container flex flex-col wide:flex-[1_0_auto]">
      <div ref={area} className="relative isolate grid grow gap-3 @md:grid-cols-[12.25rem_minmax(0,1fr)] @md:gap-8 @xl:grid-cols-[13.5rem_minmax(0,1fr)] @xl:gap-10 @2xl:grid-cols-[15rem_minmax(0,1fr)] @3xl:grid-cols-[16rem_minmax(0,1fr)] @3xl:gap-14">
        <svg className="pointer-events-none absolute inset-0 z-1 h-full w-full" aria-hidden>
          {waves.map(({ id, from, to, path }) => {
            const works = team.some((item) => item.id === id && item.now);
            const color = COLORS[id].wave;
            return (
              <g key={id} fill="none" stroke={color} strokeLinecap="round" className={`transition-opacity duration-500 ${busy && !works ? 'opacity-35' : ''}`}>
                <path d={path} strokeWidth={works ? 13 : 8} className={works ? 'animate-at-work opacity-40' : 'opacity-16'} />
                <path d={path} strokeWidth={works ? 3.5 : 2.5} />
                {works && <path d={path} pathLength={90} stroke="white" strokeWidth="2.5" strokeDasharray="3 27" className="animate-wave-lights motion-reduce:hidden" />}
                <circle cx={from[0]} cy={from[1]} r="4.5" fill={color} stroke="white" strokeWidth="2" />
                <circle cx={to[0]} cy={to[1]} r={works ? 4.5 : 3.5} fill={color} stroke="none" />
              </g>
            );
          })}
        </svg>
        {/* Whoever works rides along the wave: the specialists, or else the agent itself. */}
        {waves.flatMap(({ id, path }) => {
          const worker = team.find((item) => item.id === id && item.now);
          if (!worker) return [];
          const faces = worker.people.flatMap(({ name: person, specialist }) => (specialist
            ? [{ key: person, face: <SpecialistFace id={specialist} size={20} className="rounded-none" /> }] : [])).slice(0, FACES);
          if (!faces.length) faces.push({ key: id, face: <AgentAvatar id={worker.agent.id} size="xs" /> });
          return faces.map(({ key, face }, index) => (
            <span
              key={`${id} ${key}`}
              aria-hidden
              className="animate-wave-ride pointer-events-none absolute left-0 top-0 z-1 motion-reduce:hidden"
              style={{ ...inColorOf(id), offsetPath: `path("${path}")`, animationDelay: `${(index * RIDE) / faces.length}s` }}
            >
              <span className="animate-at-work absolute -inset-1 rounded-full bg-(--agent) opacity-50" />
              <span className="relative flex overflow-hidden rounded-full border-2 border-(--agent) bg-white">{face}</span>
            </span>
          ));
        })}

        <div ref={teamBox} className="card flex min-w-0 flex-col gap-2 p-3 @max-md:order-2">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <h2 className="card-title">Your team</h2>
            <span className={`flex items-center gap-1.5 text-[12px] font-semibold ${busy ? 'text-sky-700' : away ? 'text-stone-500' : 'text-emerald-700'}`}>
              <span className={`h-2 w-2 rounded-full ${busy ? 'animate-pulse bg-sky-500' : away ? 'bg-stone-400' : 'bg-emerald-500'}`} aria-hidden />
              {busy ? `${busy} working` : away ? 'Offline' : 'All ready'}
            </span>
          </div>
          <div className="grid flex-1 grid-cols-4 gap-1.5 @md:grid-cols-1">
            {team.map(({ id, agent, now, people }) => {
              const line = now || TEAM_AGENTS[id].role;
              return (
                <button
                  key={id}
                  type="button"
                  ref={(element) => { cards.current[id] = element; }}
                  onClick={() => onSelectAgent(agent)}
                  title={`${id}: ${line}${people.length ? `. With ${people.map((person) => person.name).join(', ')}` : ''}`}
                  data-at-work={now ? '' : undefined}
                  style={inColorOf(id)}
                  className={`relative flex min-w-0 items-center gap-2 rounded-xl border px-2 py-1.5 text-left transition-colors duration-300 @max-md:flex-col @max-md:gap-1 @max-md:px-1 @max-md:text-center ${now ? COLORS[id].atWork : `border-transparent ${COLORS[id].free}`}`}
                >
                  {now && <span className="animate-at-work absolute -inset-0.5 rounded-[0.875rem] border-2 border-(--agent) opacity-80" aria-hidden />}
                  <span className="relative shrink-0">
                    <AgentAvatar id={agent.id} size="sm" />
                    {(now || agent.status === 'Offline') && <span className={`absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-2 ring-white ${now ? 'animate-pulse bg-(--agent)' : 'bg-stone-400'}`} />}
                  </span>
                  <span className="w-full min-w-0 flex-1">
                    <span className="flex h-4.5 items-center gap-2 text-[13px] font-semibold text-stone-900 @max-md:justify-center">
                      {id}
                      {people.length > 0 && (
                        <span className="animate-in fade-in flex items-center text-2xs text-stone-600 @max-md:hidden">
                          <span className="flex -space-x-1">
                            {people.slice(0, FACES).map((person) => person.specialist && <SpecialistFace key={person.name} id={person.specialist} size={18} className="rounded-full ring-1 ring-white" />)}
                          </span>
                          {people.length > FACES && <span className="ml-1">+{people.length - FACES}</span>}
                        </span>
                      )}
                    </span>
                    <span className={`line-clamp-2 text-[12px] leading-snug @md:line-clamp-1 ${now ? `font-medium ${AGENT_LOOK[id].text}` : 'text-stone-600'}`}>{line}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* The words stand above the waves. */}
        <div ref={voiceBox} className="card relative flex min-w-0 flex-col items-center justify-center px-2.5 py-3 text-center">
          <VoiceMemory />
          <h1 id="voice-title" className="relative z-2 max-w-full truncate px-12 font-display text-xl font-bold leading-tight tracking-tight text-stone-900">{GREETINGS[voice.language]}{name && `, ${name}`}</h1>
          <div className="relative z-2 mt-1 flex h-9.5 w-full max-w-md items-center justify-center px-1 text-xs">
            {asked?.status === 'PENDING' ? (
              <p className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-1 leading-tight text-amber-950">
                <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600" aria-hidden /> SUSI needs your OK. Say {yesOrNo(voice.language)}.
              </p>
            ) : words ? (
              <p className={`max-h-full overflow-hidden font-medium [overflow-wrap:anywhere] ${growing ? 'flex flex-col justify-end' : 'line-clamp-2'} ${heard ? 'text-stone-900' : 'text-blue-900'}`}><span>{words}</span></p>
            ) : (
              <p className="text-pretty text-stone-600">{ways}</p>
            )}
          </div>

          <div ref={ring} className={`relative z-2 mb-1.5 mt-2 grid h-27 w-27 shrink-0 place-items-center rounded-full transition-colors duration-500 ${ORB[state].ring}`}>
            <div className={`grid h-22 w-22 place-items-center rounded-full transition-colors duration-500 ${ORB[state].ring}`}>
              <button
                ref={orb}
                type="button"
                onClick={voice.press}
                title={inApp ? 'Ctrl+Alt+S starts the microphone in every app' : undefined}
                aria-label={state === 'speaking' ? 'Stop speaking' : talking ? 'Stop listening' : 'Start voice'}
                className={`relative grid h-17 w-17 place-items-center rounded-full bg-linear-to-br text-white transition-transform duration-200 ease-out hover:scale-105 active:scale-95 ${ORB[state].orb}`}
              >
                <span aria-hidden className={`absolute inset-0 rounded-full bg-linear-to-br opacity-30 transition-transform duration-100 ${ORB[state].orb} shadow-none ${state === 'listening' ? 'scale-[calc(1.08+var(--level,0)*0.45)]' : talking ? 'animate-ping' : 'scale-100'}`} />
                <OrbIcon className={`relative ${state === 'speaking' ? 'h-5 w-5 fill-current' : 'h-7 w-7'}`} aria-hidden />
              </button>
            </div>
          </div>

          <div className="relative z-2 flex min-h-7.5 items-center justify-center gap-2">
            <p role="status" className="text-sm font-semibold text-stone-900">{ORB[state].text}</p>
            {state === 'listening' && !live && <button type="button" onClick={voice.sendRecording} className="btn btn-plain btn-small">I have finished</button>}
          </div>

          <div role="group" aria-label="Voice settings" className="relative z-2 mt-1.5 flex max-w-full flex-wrap justify-center gap-1.5">
            <Choice icon={Languages} chosen={<LanguageName language={voice.language} />}>
              <select aria-label="Language" title="Language" value={voice.language} onChange={(event) => voice.setLanguage(event.target.value as VoiceLang)} className={LIST}>
                {Object.entries(VOICE_LANGUAGES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </Choice>
            {!offline && (
              <Choice icon={AudioLines} chosen={(voice.voice === 'own' && voice.ownVoice?.name) || voice.voice}>
                <VoiceSelect voice={voice} className={LIST} />
              </Choice>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={handsFree}
              onClick={() => voice.setHandsFree(!handsFree)}
              title={handsFree ? 'SUSI keeps listening after an answer' : 'The microphone turns off after each answer'}
              className={PILL}
            >
              <span className={`h-3.5 w-6 shrink-0 rounded-full p-0.5 transition-colors ${handsFree ? 'bg-amber-500' : 'bg-stone-300'}`} aria-hidden>
                <span className={`block h-2.5 w-2.5 rounded-full bg-white shadow-xs transition-transform ${handsFree ? 'translate-x-2.5' : ''}`} />
              </span>
              Hands-free
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
