'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CircleAlert, CircleCheck, RefreshCw, ShieldCheck } from 'lucide-react';
import { SPECIALISTS } from '@/data/specialists';
import { getStoredProviderConnections } from '@/lib/ai/providerVault';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import WindowFrame from './WindowFrame';

interface Result {
  /** How long the server of SUSI took to answer. Without an answer it is null. */
  milliseconds: number | null;
  ok: boolean;
  running: number;
  /** AI services that can answer: the user's own keys, and what this server has. */
  services: number;
}

async function check(): Promise<Result> {
  const start = performance.now();
  let services = getStoredProviderConnections().filter((connection) => connection.status === 'connected').length;
  try {
    const answer = await fetchWithDesktopAuth('/api/agents/runtime', { cache: 'no-store' });
    const milliseconds = Math.round(performance.now() - start);
    const { runs = [] } = (answer.ok ? await answer.json() : {}) as { runs?: Array<{ status: string }> };
    const found = await fetchWithDesktopAuth('/api/providers/discover', { cache: 'no-store' }).catch(() => null);
    if (found?.ok) {
      const { providers } = await found.json() as { providers: Array<{ available: boolean }> };
      services += providers.filter((provider) => provider.available).length;
    }
    return { milliseconds, ok: answer.ok, running: runs.filter(({ status }) => status === 'working' || status === 'running').length, services };
  } catch {
    return { milliseconds: null, ok: false, running: 0, services };
  }
}

function Line({ good, title, children }: { good: boolean; title: string; children: React.ReactNode }) {
  const Icon = good ? CircleCheck : CircleAlert;
  return (
    <li className="flex items-start gap-3 py-3">
      <Icon className={`mt-px h-5 w-5 shrink-0 ${good ? 'text-emerald-600' : 'text-amber-600'}`} aria-label={good ? 'Works' : 'Needs attention'} />
      <div>
        <p className="text-xs font-semibold text-stone-900">{title}</p>
        <p className="text-[12px] text-stone-600">{children}</p>
      </div>
    </li>
  );
}

/** Whether everything that SUSI needs is there. */
export default function DiagnosticsModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [result, setResult] = useState<Result | null>(null);
  const run = useCallback(() => {
    setResult(null);
    void check().then(setResult);
  }, []);
  useEffect(() => {
    if (isOpen) run();
  }, [isOpen, run]);
  if (!isOpen) return null;

  return (
    <WindowFrame
      icon={ShieldCheck}
      title="Is everything working?"
      onClose={onClose}
      footer={<button type="button" onClick={run} disabled={!result} className="btn btn-plain ml-auto"><RefreshCw className={`h-4 w-4 ${result ? '' : 'animate-spin'}`} aria-hidden /> {result ? 'Check again' : 'Checking'}</button>}
    >
      {result ? (
        <ul className="-my-3 divide-y divide-stone-100">
          <Line good={result.ok} title="SUSI">{result.milliseconds === null ? 'Does not answer. Close SUSI and open it again.' : result.ok ? `Answers in ${result.milliseconds} milliseconds.` : 'Answers, but with an error. Sign in again.'}</Line>
          <Line good={result.services > 0} title="AI">
            {result.services > 0 ? `${result.services} ${result.services === 1 ? 'service is' : 'services are'} ready.` : <>No service is connected. <Link href="/settings/ai-providers" onClick={onClose} className="font-semibold text-amber-800 underline underline-offset-2">Add a key</Link></>}
          </Line>
          <Line good={result.ok} title="Team">4 agents and {SPECIALISTS.length} specialists. {result.running ? `${result.running} ${result.running === 1 ? 'task is' : 'tasks are'} running.` : 'Nothing is running now.'}</Line>
        </ul>
      ) : <p role="status" className="py-8 text-center text-xs text-stone-600">This takes a moment.</p>}
    </WindowFrame>
  );
}
