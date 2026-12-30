'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, Clock, Copy, RotateCcw, ShieldAlert, X } from 'lucide-react';
import { ProgressBar } from '@/components/team/look';
import { ApprovalService } from '@/lib/security/approvalService';
import type { PermissionRequest, RiskLevel } from '@/lib/security/types';
import { useLanguage } from '@/lib/voice/voiceChoice';
import { yesOrNo } from '@/lib/voice/words';

const RISK: Record<RiskLevel, { text: string; look: string }> = {
  HIGH: { text: 'High risk', look: 'border-rose-300 bg-rose-100 text-rose-900' },
  MEDIUM: { text: 'Some risk', look: 'border-amber-300 bg-amber-100 text-amber-950' },
  LOW: { text: 'Low risk', look: 'border-emerald-300 bg-emerald-50 text-emerald-900' },
};

/** "DELETE_FILE" becomes "Delete file". */
const actionWords = (type: string) => {
  const words = type.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function Question({ request }: { request: PermissionRequest }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const refuse = useRef<HTMLButtonElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const language = useLanguage();

  useEffect(() => {
    const before = document.activeElement;
    if (!dialog.current?.open) dialog.current?.showModal();
    // Whoever is just writing something and presses Enter must not allow anything by that.
    refuse.current?.focus();
    return () => { if (before instanceof HTMLElement && before.isConnected) before.focus(); };
  }, []);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_800);
    return () => clearTimeout(timer);
  }, [copied]);

  const high = request.riskLevel === 'HIGH';
  const left = Math.max(0, request.expiresAt - now);
  const size = request.metadata?.fileSize;
  const facts: Array<[name: string, text: string]> = [
    ['What happens', request.consequences],
    ['Why', request.reason],
    ['Can it be undone?', request.isReversible ? 'Yes' : 'No, it cannot be undone.'],
    ['Where', request.component],
    ...(size ? [['Size', String(size)] as [string, string]] : []),
  ];

  return (
    <dialog
      ref={dialog}
      aria-labelledby="permission-title"
      onCancel={(event) => { event.preventDefault(); ApprovalService.denyByGui(request.id); }}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-stone-200 bg-white p-0 text-stone-800 shadow-2xl backdrop:bg-stone-950/50 backdrop:backdrop-blur-xs"
    >
      <ProgressBar value={(left / (request.expiresAt - request.createdAt)) * 100} label="Time left to answer" tone={high ? 'bg-rose-500' : 'bg-amber-500'} className="h-1 rounded-none" />
      <div className="space-y-4 p-5">
        <header className="flex items-start gap-3">
          <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${high ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-600'}`}><ShieldAlert className="h-5.5 w-5.5" aria-hidden /></span>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-stone-600">May SUSI do this?</p>
            <h2 id="permission-title" className="text-lg font-bold leading-tight text-stone-900">{actionWords(request.actionType)}</h2>
          </div>
          <span className={`rounded-full border px-2.5 text-2xs font-semibold leading-6 ${RISK[request.riskLevel].look}`}>{RISK[request.riskLevel].text}</span>
        </header>

        <div className="flex items-start gap-2 rounded-xl border border-stone-200 bg-stone-50 py-2 pl-3 pr-2">
          <code className="max-h-32 min-w-0 flex-1 select-text overflow-y-auto py-1 font-mono text-xs text-stone-900 [overflow-wrap:anywhere]">{request.target}</code>
          <button type="button" aria-label="Copy" title="Copy" onClick={() => void navigator.clipboard.writeText(request.target).then(() => setCopied(true), () => {})} className="btn btn-ghost btn-icon h-7.5 min-h-7.5 w-7.5 rounded-lg">
            {copied ? <Check className="h-4 w-4 text-emerald-600" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
          </button>
        </div>

        <dl className="divide-y divide-stone-100 text-xs">
          {facts.map(([name, text]) => (
            <div key={name} className="grid grid-cols-[8.5rem_1fr] gap-3 py-2">
              <dt className="text-stone-600">{name}</dt>
              <dd className={`[overflow-wrap:anywhere] ${name === 'Can it be undone?' && !request.isReversible ? 'font-semibold text-rose-700' : 'font-medium text-stone-900'}`}>
                {name === 'Can it be undone?' && request.isReversible && <RotateCcw className="mr-1.5 inline h-3.5 w-3.5 text-emerald-600" aria-hidden />}{text}
              </dd>
            </div>
          ))}
        </dl>

        <p className="flex items-center gap-2 text-[12px] text-stone-600">
          <Clock className="h-4 w-4 shrink-0" aria-hidden />
          <span>Without an answer SUSI does not do it. <span className="tabular-nums">{Math.ceil(left / 1_000)}</span> seconds left. You can also say {yesOrNo(language)}.</span>
        </p>

        <div className="grid grid-cols-2 gap-2.5">
          <button ref={refuse} type="button" onClick={() => ApprovalService.denyByGui(request.id)} className="btn btn-plain h-11 text-sm"><X className="h-4 w-4" aria-hidden /> Do not allow</button>
          <button type="button" onClick={() => ApprovalService.approveByGui(request.id)} className={`btn h-11 text-sm ${high ? 'btn-danger' : 'btn-primary'}`}><Check className="h-4 w-4" aria-hidden /> Allow</button>
        </div>
      </div>
    </dialog>
  );
}

/** Asks before SUSI changes something on this PC. The same question can be answered by voice. */
export default function PermissionModal() {
  const [request, setRequest] = useState<PermissionRequest | null>(null);
  useEffect(() => ApprovalService.onPermissionChange(setRequest), []);
  return request?.status === 'PENDING' ? <Question key={request.id} request={request} /> : null;
}
