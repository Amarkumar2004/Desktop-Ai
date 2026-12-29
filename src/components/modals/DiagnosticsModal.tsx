'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { X, ShieldCheck, CheckCircle2, AlertCircle, Server, Wifi, RefreshCw } from 'lucide-react';
import { SPECIALISTS } from '@/data/specialists';
import { getStoredProviderConnections } from '@/lib/ai/providerVault';
import { isNativeDesktop } from '@/lib/desktop/DesktopSetupGate';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import Overlay from './Overlay';

interface DiagnosticsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function DiagnosticsModal({ isOpen, onClose }: DiagnosticsModalProps) {
  const [runningTest, setRunningTest] = useState(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [workingTasks, setWorkingTasks] = useState(0);
  const [servicesReady, setServicesReady] = useState(0);
  const [healthStatus, setHealthStatus] = useState<'optimal' | 'degraded' | 'offline'>('optimal');
  const [lastProbed, setLastProbed] = useState<string | null>(null);

  const runRealDiagnostics = useCallback(async () => {
    setRunningTest(true);
    const start = performance.now();
    try {
      // 1. Probe local agent runtime API for genuine roundtrip latency
      const runtimeRes = await fetchWithDesktopAuth('/api/agents/runtime', { method: 'GET', cache: 'no-store' });
      const elapsed = Math.round(performance.now() - start);
      setLatencyMs(elapsed);

      let activeAgents = 0;
      if (runtimeRes.ok) {
        const data = await runtimeRes.json();
        if (data.runs && Array.isArray(data.runs)) {
          activeAgents = data.runs.filter((r: { status: string }) => r.status === 'working' || r.status === 'running').length;
        }
      }

      // 2. AI services that can answer: the user's own keys, plus keys and models of this server
      let ready = getStoredProviderConnections().filter((connection) => connection.status === 'connected').length;
      try {
        const provRes = await fetchWithDesktopAuth('/api/providers/discover', { method: 'GET', cache: 'no-store' });
        if (provRes.ok) {
          const { providers } = await provRes.json() as { providers: Array<{ available: boolean }> };
          ready += providers.filter((provider) => provider.available).length;
        }
      } catch {
        // Own keys are counted already.
      }

      setWorkingTasks(activeAgents);
      setServicesReady(ready);
      setHealthStatus(runtimeRes.ok ? 'optimal' : 'degraded');
      setLastProbed(new Date().toLocaleTimeString());
    } catch {
      setLatencyMs(null);
      setHealthStatus('offline');
      setLastProbed(new Date().toLocaleTimeString());
    } finally {
      setRunningTest(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      runRealDiagnostics();
    }
  }, [isOpen, runRealDiagnostics]);

  if (!isOpen) return null;

  return (
    <Overlay label="Diagnostics" onClose={onClose}>
      <div className="bg-white w-full max-w-md rounded-2xl border border-stone-200 shadow-2xl p-5 space-y-4 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-stone-100">
          <div className="flex items-center gap-2.5">
            <div className={`w-8 h-8 rounded-xl flex items-center justify-center border ${
              healthStatus === 'optimal'
                ? 'bg-emerald-100/80 border-emerald-200/80 text-emerald-800'
                : healthStatus === 'degraded'
                ? 'bg-amber-100/80 border-amber-200/80 text-amber-800'
                : 'bg-rose-100/80 border-rose-200/80 text-rose-800'
            }`}>
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-stone-900">Fleet Health & Network</h3>
              <p className="text-[11px] text-stone-500">Live runtime verification & telemetry</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Diagnostics Results */}
        <div className="space-y-2.5 text-xs">
          <div className={`p-3 border rounded-xl flex items-center justify-between ${
            healthStatus === 'optimal'
              ? 'bg-emerald-50/60 border-emerald-200/80'
              : healthStatus === 'degraded'
              ? 'bg-amber-50/60 border-amber-200/80'
              : 'bg-rose-50/60 border-rose-200/80'
          }`}>
            <div className="flex items-center gap-2">
              {healthStatus === 'optimal' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              ) : (
                <AlertCircle className="w-4 h-4 text-amber-600" />
              )}
              <div>
                <div className="font-bold text-stone-800">
                  Swarm Health: {healthStatus === 'optimal' ? '100% Operational' : healthStatus === 'degraded' ? 'Degraded' : 'Offline'}
                </div>
                <div className="text-[10px] text-stone-500">
                  4 agents and {SPECIALISTS.length} specialists ready • {workingTasks > 0 ? `${workingTasks} ${workingTasks === 1 ? 'task' : 'tasks'} running` : 'nothing running now'}
                </div>
              </div>
            </div>
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
              healthStatus === 'optimal'
                ? 'bg-emerald-100 text-emerald-800'
                : healthStatus === 'degraded'
                ? 'bg-amber-100 text-amber-800'
                : 'bg-rose-100 text-rose-800'
            }`}>
              {healthStatus === 'optimal' ? 'OPTIMAL' : healthStatus.toUpperCase()}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="p-2.5 bg-stone-50 border border-stone-200/60 rounded-xl space-y-1">
              <span className="text-[10px] text-stone-400 font-medium flex items-center gap-1">
                <Wifi className="w-3 h-3 text-emerald-500" /> Real Latency
              </span>
              <span className="font-bold text-stone-800 text-sm">
                {latencyMs !== null ? `${latencyMs} ms` : 'Measuring...'}
              </span>
            </div>
            <div className="p-2.5 bg-stone-50 border border-stone-200/60 rounded-xl space-y-1">
              <span className="text-[10px] text-stone-400 font-medium flex items-center gap-1">
                <Server className="w-3 h-3 text-blue-500" /> Environment
              </span>
              <span className="font-bold text-stone-800 text-xs truncate block" title={window.location.host}>
                {isNativeDesktop() ? 'SUSI for Windows' : 'Browser'}
              </span>
            </div>
          </div>

          {lastProbed && (
            <div className="px-1 text-[10px] text-stone-400 flex items-center justify-between">
              <span>Probed: {lastProbed}</span>
              <span>AI services ready: {servicesReady}</span>
            </div>
          )}

          {/* Test Action */}
          <div className="pt-2">
            <button
              onClick={runRealDiagnostics}
              disabled={runningTest}
              className="w-full py-2 bg-stone-100 hover:bg-stone-200 text-stone-800 font-bold rounded-xl flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${runningTest ? 'animate-spin text-amber-600' : ''}`} />
              {runningTest ? 'Auditing Real Network Nodes...' : 'Re-run Diagnostics Probe'}
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end pt-2 border-t border-stone-100">
          <button
            onClick={onClose}
            className="px-4 py-1.5 bg-stone-800 hover:bg-stone-900 text-white text-xs font-medium rounded-xl transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </Overlay>
  );
}
