'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, Check, CircleAlert, History, Info, Loader2, Mic, ShieldAlert, SquarePen, X } from 'lucide-react';
import Markdown from '@/components/team/Markdown';
import { TeamAvatar } from '@/components/team/look';
import type { ChatItem } from '@/lib/chat/chat';
import type { PcTaskEvent, PcTaskState } from '@/lib/desktop/pcControlQueue';
import { useInApp } from '@/lib/hooks/useInApp';
import { ApprovalService } from '@/lib/security/approvalService';
import type { PermissionRequest } from '@/lib/security/types';

interface ChatCardProps {
  items: ChatItem[];
  /** SUSI is writing an answer. */
  thinking: boolean;
  onSend: (text: string) => void;
  onNewChat: () => void;
  onPastChats: () => void;
  activePcTask: PcTaskEvent | null;
  onStopPcTask: (taskId: number) => void;
  onPcApproval: (taskId: number, approvalId: number, approved: boolean) => void;
}

const EXAMPLES = ['What is 18% GST on 2,500?', 'Give the team a task: a website for my bakery'];
/** Only the Windows app can do something on the PC. */
const PC_EXAMPLE = 'Open Chrome';
const YES = ['allow', 'yes', 'haan', 'ha', 'approve', 'ok'];
const NO = ['deny', 'no', 'nahi', 'na', 'reject', 'cancel'];
const PC_STATE: Record<PcTaskState, string> = {
  Received: 'Starting', Planning: 'Getting ready', WaitingApproval: 'Waiting for your OK', Running: 'Working', Verifying: 'Checking',
  Paused: 'Trying again', Finished: 'Done', Stopped: 'Stopped', Failed: 'Not done',
};

/** So near to the end of the talk, new lines pull it down. Whoever reads further up is left alone. */
const NEAR_END = 80;

/** The time, with the day in front if that was not today. */
const clock = (at: number) => {
  const date = new Date(at);
  const day = date.toDateString() === new Date().toDateString() ? {} : { day: 'numeric', month: 'short' } as const;
  return date.toLocaleString([], { ...day, hour: 'numeric', minute: '2-digit' });
};

function Line({ item }: { item: ChatItem }) {
  const { from, text, at, spoken, state } = item;
  if (from === 'you' || from === 'susi') {
    const mine = from === 'you';
    return (
      <li className={`flex gap-2 ${mine ? 'justify-end pl-8' : 'pr-4'}`}>
        {!mine && <span className="mt-0.5"><TeamAvatar id="SUSI" size="xs" /></span>}
        <div className={`min-w-0 rounded-2xl px-3 py-2 ${mine ? 'rounded-br-md bg-amber-100 text-stone-900' : 'rounded-bl-md bg-stone-100/80'}`}>
          {mine ? <p className="whitespace-pre-wrap text-xs leading-relaxed [overflow-wrap:anywhere]">{text}</p> : <Markdown text={text} />}
          <span className="mt-0.5 flex items-center justify-end gap-1 text-2xs leading-none text-stone-500">
            {spoken && <Mic className="h-3 w-3" aria-label="Said with the voice" />}
            <time dateTime={new Date(at).toISOString()}>{clock(at)}</time>
          </span>
        </div>
      </li>
    );
  }
  const good = state === 'Finished';
  const bad = from === 'error' || state === 'Failed';
  const Icon = good ? Check : bad ? CircleAlert : state === 'Stopped' ? X : Info;
  return (
    <li className={`flex gap-2 rounded-xl px-3 py-2 text-[12px] leading-snug ${good ? 'bg-emerald-50 text-emerald-900' : bad ? 'bg-rose-50 text-rose-900' : 'bg-stone-50 text-stone-600'}`}>
      <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${good ? 'text-emerald-600' : bad ? 'text-rose-600' : 'text-stone-500'}`} aria-hidden />
      <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{state && <b className="font-semibold">{PC_STATE[state]}{text && ': '}</b>}{text}</span>
    </li>
  );
}

/** The talk with SUSI in writing. What was said with the voice and what happened on the PC stands here too. */
export default function ChatCard({ items, thinking, onSend, onNewChat, onPastChats, activePcTask, onStopPcTask, onPcApproval }: ChatCardProps) {
  const [text, setText] = useState('');
  const [sent, setSent] = useState<string[]>([]);
  /** So many messages back the arrow keys have gone. */
  const [back, setBack] = useState(0);
  const [asked, setAsked] = useState<PermissionRequest | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const inApp = useInApp();
  const follow = useRef(true);
  const request = asked?.status === 'PENDING' ? asked : null;
  const approvalId = activePcTask?.state === 'WaitingApproval' ? activePcTask.approvalId : undefined;

  useEffect(() => ApprovalService.onPermissionChange(setAsked), []);
  const lastLine = items.at(-1);
  useEffect(() => {
    if (follow.current || lastLine?.from === 'you') list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [items, lastLine, thinking]);

  const send = () => {
    const words = text.trim();
    if (!words) return;
    setText('');
    setBack(0);
    const word = words.toLowerCase();
    if (request && YES.includes(word)) ApprovalService.approveByChat(request.id);
    else if (request && NO.includes(word)) ApprovalService.denyByChat(request.id);
    else {
      setSent((before) => [...before, words]);
      onSend(words);
    }
  };

  const press = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter also confirms a word while typing in Hindi and other scripts.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    } else if ((event.key === 'ArrowUp' && (!text || back)) || (event.key === 'ArrowDown' && back)) {
      event.preventDefault();
      const next = Math.min(sent.length, back + (event.key === 'ArrowUp' ? 1 : -1));
      setBack(next);
      setText(next ? sent[sent.length - next] : '');
    }
  };

  return (
    <section aria-labelledby="chat-title" className="card flex h-108 flex-col overflow-hidden wide:h-auto wide:min-h-0 wide:flex-1">
      <header className="flex items-center justify-between gap-2 border-b border-stone-100 py-2 pl-4 pr-2">
        <h2 id="chat-title" className="card-title">Chat with SUSI</h2>
        <div className="flex">
          <button type="button" onClick={onPastChats} aria-label="Past chats" title="Past chats" className="btn btn-ghost btn-icon"><History className="h-4 w-4" aria-hidden /></button>
          <button type="button" onClick={onNewChat} aria-label="New chat" title="New chat" className="btn btn-ghost btn-icon"><SquarePen className="h-4 w-4" aria-hidden /></button>
        </div>
      </header>

      <div
        ref={list}
        tabIndex={0}
        role="log"
        aria-label="Talk with SUSI"
        onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => { follow.current = scrollHeight - scrollTop - clientHeight < NEAR_END; }}
        className="min-h-0 flex-1 select-text overflow-y-auto px-3 py-3 focus-visible:-outline-offset-2"
      >
        {items.length || thinking ? (
          <ul className="space-y-2.5">
            {items.map((item) => <Line key={item.id} item={item} />)}
            {thinking && (
              <li className="flex items-center gap-2">
                <TeamAvatar id="SUSI" size="xs" />
                <span className="flex gap-1 rounded-2xl rounded-bl-md bg-stone-100/80 px-3.5 py-3" role="status" aria-label="SUSI is writing">
                  {[0, 150, 300].map((delay) => <span key={delay} style={{ animationDelay: `${delay}ms` }} className="h-1.5 w-1.5 animate-bounce rounded-full bg-stone-400" />)}
                </span>
              </li>
            )}
          </ul>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <TeamAvatar id="SUSI" size="lg" />
            <div>
              <p className="text-sm font-semibold text-stone-900">Ask me anything</p>
              <p className="mt-0.5 text-[12px] text-stone-600">Any language is fine. For example:</p>
            </div>
            <div className="flex w-full flex-col items-center gap-1.5">
              {[...(inApp ? [PC_EXAMPLE] : []), ...EXAMPLES].map((example) => (
                <button key={example} type="button" onClick={() => { setText(example); field.current?.focus(); }} className="btn btn-plain btn-small h-auto max-w-full shrink whitespace-normal rounded-full px-3 py-1.5 font-medium">
                  {example}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {activePcTask && (
        <div className="mx-3 mb-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-stone-800">
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2 font-semibold">
              {approvalId === undefined && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-600" aria-hidden />}
              <span className="truncate" title={activePcTask.message}>{PC_STATE[activePcTask.state]}{approvalId === undefined && activePcTask.message ? `: ${activePcTask.message}` : ''}</span>
            </span>
            <button type="button" onClick={() => onStopPcTask(activePcTask.taskId)} className="btn btn-plain btn-small text-red-700">Stop</button>
          </div>
          {approvalId !== undefined && (
            <>
              <p className="mt-1 [overflow-wrap:anywhere]">{activePcTask.message}</p>
              <div className="mt-2.5 flex gap-2">
                <button type="button" onClick={() => onPcApproval(activePcTask.taskId, approvalId, false)} className="btn btn-plain btn-small flex-1">Do not allow</button>
                <button type="button" onClick={() => onPcApproval(activePcTask.taskId, approvalId, true)} className="btn btn-primary btn-small flex-1">Allow</button>
              </div>
            </>
          )}
        </div>
      )}

      {request && (
        <div className="mx-3 mb-2 space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-stone-800 animate-in fade-in">
          <p className="flex items-center gap-2 font-semibold">
            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600" aria-hidden /> SUSI asks for your OK
            {request.riskLevel === 'HIGH' && <span className="ml-auto rounded-full bg-red-100 px-2 text-2xs font-semibold text-red-800">High risk</span>}
          </p>
          <p><span className="font-semibold first-letter:uppercase">{request.actionType.replace(/_/g, ' ').toLowerCase()}</span>: {request.reason}</p>
          <p className="select-all rounded-lg border border-stone-200 bg-white px-2 py-1.5 font-mono text-[12px] [overflow-wrap:anywhere]">
            {request.target}{request.metadata?.fileSize ? ` (${String(request.metadata.fileSize)})` : ''}
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => ApprovalService.denyByChat(request.id)} className="btn btn-plain btn-small flex-1">Do not allow</button>
            <button type="button" onClick={() => ApprovalService.approveByChat(request.id)} className="btn btn-primary btn-small flex-1">Allow</button>
          </div>
        </div>
      )}

      <form onSubmit={(event) => { event.preventDefault(); send(); }} className="border-t border-stone-100 p-2.5">
        <div className="flex items-end gap-1.5 rounded-2xl border border-stone-200 bg-stone-50/70 p-1 pl-3 transition-colors focus-within:border-amber-400 focus-within:bg-white focus-within:ring-3 focus-within:ring-amber-400/20">
          <textarea
            ref={field}
            rows={1}
            value={text}
            onChange={(event) => { setText(event.target.value); setBack(0); }}
            onKeyDown={press}
            aria-label="Write to SUSI"
            placeholder="Write to SUSI"
            className="field-sizing-content max-h-28 min-h-9 min-w-0 flex-1 resize-none bg-transparent py-2 text-xs text-stone-900 outline-none placeholder:text-stone-500"
          />
          <button type="submit" disabled={!text.trim()} aria-label="Send" title="Send (Enter)" className="btn btn-primary btn-icon rounded-xl"><ArrowUp className="h-4 w-4" strokeWidth={2.5} aria-hidden /></button>
        </div>
      </form>
    </section>
  );
}
