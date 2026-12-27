'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Sparkles,
  Shield,
  FileCode,
  CheckCircle2,
  AlertTriangle,
  Play,
  Square,
  Loader2,
  X,
  Copy,
  Check,
  Terminal,
  ArrowRight,
  Folder,
  FileCheck,
  RefreshCw,
  Cpu,
  Layers,
  History,
} from 'lucide-react';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import type { AgentMessage, AgentRun } from '@/backend/types/database';
import {
  runWorkspaceCheckWithConfirmation,
  NativeWorkspaceCheckAction,
  NativeWorkspaceCheckResult,
} from '@/lib/desktop/nativeExecution';
import type { FileWriteResult } from '@/backend/services/workspaceFileWriter';
import type {
  ReviewHistoryEntry,
  ArtifactVersionRecord,
  AgentProviderChoice,
  AgentModelSelection,
} from '@/backend/services/multiAgentOrchestrator';

interface DiscoveredProviderInfo {
  provider: Exclude<AgentProviderChoice, 'auto'>;
  name: string;
  available: boolean;
  defaultModel: string;
  discoveredModels?: string[];
  reason?: string;
}

const SWARM_AGENTS = ['SUSI', 'SPY', 'EURO', 'LEX'] as const;

export interface ExtendedTaskItem {
  id: string;
  title: string;
  description?: string;
  assignedAgent: 'LEX' | 'SUSI' | 'SPY' | 'EURO' | 'lex' | 'susi' | 'spy' | 'euro';
  progress: number;
  priority: 'Critical' | 'High' | 'Medium' | 'Low';
  category: string;
  status?: 'Active' | 'Scheduled' | 'Completed';
  createdAt?: string;
  eta?: string;
  completed?: boolean;
}

export interface SwarmStageInfo {
  agent: 'SUSI' | 'SPY' | 'EURO' | 'LEX';
  stage: 'PLANNING' | 'RESEARCH' | 'ANALYSIS' | 'EXECUTION' | 'VERIFICATION';
  label: string;
  role: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  summary?: string;
  durationMs?: number;
}

interface MultiAgentSwarmModalProps {
  isOpen: boolean;
  task: ExtendedTaskItem | null;
  onClose: () => void;
  onTaskUpdated?: (updatedTask: ExtendedTaskItem) => void;
}

export default function MultiAgentSwarmModal({
  isOpen,
  task,
  onClose,
  onTaskUpdated,
}: MultiAgentSwarmModalProps) {
  if (!isOpen || !task) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/60 backdrop-blur-sm animate-in fade-in duration-200">
      <SwarmModalContent key={task.id} task={task} onClose={onClose} onTaskUpdated={onTaskUpdated} />
    </div>
  );
}

function SwarmModalContent({
  task,
  onClose,
  onTaskUpdated,
}: {
  task: ExtendedTaskItem;
  onClose: () => void;
  onTaskUpdated?: (updatedTask: ExtendedTaskItem) => void;
}) {
  const [isRunning, setIsRunning] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    'pipeline' | 'messages' | 'artifacts' | 'files' | 'checks' | 'verification'
  >('pipeline');
  const [stages, setStages] = useState<SwarmStageInfo[]>([
    { agent: 'SUSI', stage: 'PLANNING', label: '1. SUSI — Manager', role: 'Decomposes task & issues directives', status: 'pending' },
    { agent: 'SPY', stage: 'RESEARCH', label: '2. SPY — Research', role: 'Real technical intelligence & evidence', status: 'pending' },
    { agent: 'EURO', stage: 'ANALYSIS', label: '3. EURO — Analysis', role: 'Risk analysis & architecture blueprint', status: 'pending' },
    { agent: 'LEX', stage: 'EXECUTION', label: '4. LEX — Execution', role: 'Concrete implementation & code deliverables', status: 'pending' },
    { agent: 'SUSI', stage: 'VERIFICATION', label: '5. SUSI — Verification', role: 'Audit & final executive sign-off', status: 'pending' },
  ]);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [artifacts, setArtifacts] = useState<{ filename: string; content: string; language?: string }[]>([]);
  const [fileOperations, setFileOperations] = useState<FileWriteResult[]>([]);
  const [reviewHistory, setReviewHistory] = useState<ReviewHistoryEntry[]>([]);
  const [artifactVersions, setArtifactVersions] = useState<ArtifactVersionRecord[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<number>(1);
  const [verificationSummary, setVerificationSummary] = useState<string | null>(null);
  const [isVerified, setIsVerified] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedArtifact, setCopiedArtifact] = useState<string | null>(null);

  // Workspace configuration & Overwrite approval
  const [workspaceRoot, setWorkspaceRoot] = useState<string>('');
  const [applyChanges, setApplyChanges] = useState<boolean>(false);
  const [userConfirmedOverwrite, setUserConfirmedOverwrite] = useState<boolean>(false);

  // Native workspace check execution
  const [checkAction, setCheckAction] = useState<NativeWorkspaceCheckAction>('typecheck');
  const [isChecking, setIsChecking] = useState<boolean>(false);
  const [checkResult, setCheckResult] = useState<NativeWorkspaceCheckResult | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [isReviewingCheck, setIsReviewingCheck] = useState<boolean>(false);
  const [checkReviewSummary, setCheckReviewSummary] = useState<string | null>(null);

  // Per-agent provider/model selection (discovered live from /api/providers/discover)
  const [discoveredProviders, setDiscoveredProviders] = useState<DiscoveredProviderInfo[]>([]);
  const [showModelRouting, setShowModelRouting] = useState<boolean>(false);
  const [agentModels, setAgentModels] = useState<Record<string, AgentModelSelection>>({
    SUSI: { preferredProvider: 'auto' },
    SPY: { preferredProvider: 'auto' },
    EURO: { preferredProvider: 'auto' },
    LEX: { preferredProvider: 'auto' },
  });

  const abortControllerRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Discover configured & local (Ollama) providers for per-agent routing
  useEffect(() => {
    let mounted = true;
    fetchWithDesktopAuth('/api/providers/discover')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!mounted || !data?.providers) return;
        setDiscoveredProviders(data.providers as DiscoveredProviderInfo[]);
      })
      .catch(() => {
        // Provider discovery remains empty if server is unreachable
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Fetch past run & messages on mount
  useEffect(() => {
    let isMounted = true;
    fetchWithDesktopAuth(`/api/agents/orchestrate?taskId=${encodeURIComponent(task.id)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!isMounted || !data) return;
        if (data.runs && data.runs.length > 0) {
          const latestRun: AgentRun = data.runs[0];
          setRunId(latestRun.id);
          if (latestRun.status === 'completed') {
            setIsVerified(true);
            setStages((prev) => prev.map((s) => ({ ...s, status: 'completed' })));
          } else if (latestRun.status === 'failed') {
            setIsVerified(false);
          }
        }
        if (data.messages && data.messages.length > 0) {
          setMessages(data.messages);
        }
        if (Array.isArray(data.steps)) {
          const stageByIndex: Record<number, SwarmStageInfo['stage']> = {
            1: 'PLANNING',
            2: 'RESEARCH',
            3: 'ANALYSIS',
            4: 'EXECUTION',
            5: 'VERIFICATION',
          };
          const statusMap: Record<string, SwarmStageInfo['status']> = {
            pending: 'pending',
            running: 'running',
            completed: 'completed',
            failed: 'failed',
            cancelled: 'cancelled',
            blocked: 'failed',
            requires_approval: 'pending',
          };
          setStages((previous) =>
            previous.map((stage) => {
              const persisted = (
                data.steps as Array<{ step_index: number; status: string; error?: string | null }>
              ).find((step) => stageByIndex[step.step_index] === stage.stage);
              return persisted
                ? {
                    ...stage,
                    status: statusMap[persisted.status] || stage.status,
                    summary: persisted.error || stage.summary,
                  }
                : stage;
            })
          );
        }
      })
      .catch((err) => {
        console.warn('[MultiAgentSwarmModal] Past run fetch failed:', err);
      });

    return () => {
      isMounted = false;
    };
  }, [task.id]);

  // Real-time custom event listeners from AgentRuntimeService
  useEffect(() => {
    const handleMessageAdded = (e: Event) => {
      const custom = e as CustomEvent<{ runId: string; message: AgentMessage }>;
      if (custom.detail?.message) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === custom.detail.message.id)) return prev;
          return [...prev, custom.detail.message];
        });
      }
    };

    const handleRunUpdated = (e: Event) => {
      const custom = e as CustomEvent<AgentRun>;
      if (custom.detail) {
        const run = custom.detail;
        if (run.id && (!runId || runId === run.id)) {
          setRunId(run.id);
          if (run.status === 'completed') {
            setIsVerified(true);
            setStages((prev) => prev.map((s) => ({ ...s, status: 'completed' })));
          } else if (run.status === 'failed') {
            setIsVerified(false);
          }
        }
      }
    };

    window.addEventListener('susi-agent-message-added', handleMessageAdded);
    window.addEventListener('susi-agent-run-updated', handleRunUpdated);
    return () => {
      window.removeEventListener('susi-agent-message-added', handleMessageAdded);
      window.removeEventListener('susi-agent-run-updated', handleRunUpdated);
    };
  }, [runId]);

  // Poll persisted backend state while pipeline is running
  useEffect(() => {
    if (!isRunning) return;

    let disposed = false;
    const syncRuntimeState = async () => {
      try {
        const response = await fetchWithDesktopAuth(
          `/api/agents/orchestrate?taskId=${encodeURIComponent(task.id)}`
        );
        if (!response.ok) return;
        const data = await response.json();
        if (disposed) return;

        if (Array.isArray(data.runs) && data.runs.length > 0) {
          const latestRun = data.runs[0] as AgentRun;
          setRunId(latestRun.id);
          if (latestRun.status === 'completed') setIsVerified(true);
          if (latestRun.status === 'failed' || latestRun.status === 'cancelled') setIsVerified(false);
        }

        if (Array.isArray(data.messages)) {
          setMessages((previous) => {
            const byId = new Map(previous.map((message) => [message.id, message]));
            for (const message of data.messages as AgentMessage[]) byId.set(message.id, message);
            return Array.from(byId.values()).sort(
              (left, right) => new Date(left.created_at).getTime() - new Date(right.created_at).getTime()
            );
          });
        }

        if (Array.isArray(data.steps)) {
          const stageByIndex: Record<number, SwarmStageInfo['stage']> = {
            1: 'PLANNING',
            2: 'RESEARCH',
            3: 'ANALYSIS',
            4: 'EXECUTION',
            5: 'VERIFICATION',
          };
          const statusMap: Record<string, SwarmStageInfo['status']> = {
            pending: 'pending',
            running: 'running',
            completed: 'completed',
            failed: 'failed',
            cancelled: 'cancelled',
            blocked: 'failed',
            requires_approval: 'pending',
          };
          setStages((previous) =>
            previous.map((stage) => {
              const persisted = (
                data.steps as Array<{
                  step_index: number;
                  status: string;
                  title?: string | null;
                  error?: string | null;
                }>
              ).find((step) => stageByIndex[step.step_index] === stage.stage);
              if (!persisted) return stage;
              return {
                ...stage,
                status: statusMap[persisted.status] || stage.status,
                summary: persisted.error || stage.summary,
              };
            })
          );
        }
      } catch (pollError) {
        console.warn('[MultiAgentSwarmModal] Runtime state sync failed:', pollError);
      }
    };

    void syncRuntimeState();
    const timer = window.setInterval(() => void syncRuntimeState(), 1200);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [isRunning, task.id]);

  // Auto-scroll messages
  useEffect(() => {
    if (activeTab === 'messages') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, activeTab]);

  const handleStartSwarm = async () => {
    if (isRunning) return;
    setError(null);
    setIsRunning(true);
    setVerificationSummary(null);
    setIsVerified(null);
    setArtifacts([]);
    setFileOperations([]);
    setReviewHistory([]);
    setArtifactVersions([]);
    setMessages([]);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setStages([
      { agent: 'SUSI', stage: 'PLANNING', label: '1. SUSI — Manager', role: 'Decomposes task & issues directives', status: 'running' },
      { agent: 'SPY', stage: 'RESEARCH', label: '2. SPY — Research', role: 'Real technical intelligence & evidence', status: 'pending' },
      { agent: 'EURO', stage: 'ANALYSIS', label: '3. EURO — Analysis', role: 'Risk analysis & architecture blueprint', status: 'pending' },
      { agent: 'LEX', stage: 'EXECUTION', label: '4. LEX — Execution', role: 'Concrete implementation & code deliverables', status: 'pending' },
      { agent: 'SUSI', stage: 'VERIFICATION', label: '5. SUSI — Verification', role: 'Audit & final executive sign-off', status: 'pending' },
    ]);

    try {
      const explicitOverwriteConfirmed = Boolean(applyChanges && userConfirmedOverwrite);

      const res = await fetchWithDesktopAuth('/api/agents/orchestrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId: task.id,
          title: task.title,
          objective: task.description || task.title,
          explicitOverwriteConfirmed,
          context: {
            priority: task.priority,
            category: task.category,
            workspaceRoot: workspaceRoot.trim() || undefined,
            applyChanges,
            writeToDisk: applyChanges,
            explicitOverwriteConfirmed,
            agentModels,
          },
        }),
        signal: controller.signal,
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Pipeline execution failed.');
      }

      setRunId(data.runId);
      setIsVerified(data.susiVerification?.verified ?? true);
      setVerificationSummary(data.susiVerification?.executiveSummary || data.finalOutput || null);

      if (data.lexExecution?.artifacts) {
        setArtifacts(data.lexExecution.artifacts);
      }
      if (data.lexExecution?.fileOperations) {
        setFileOperations(data.lexExecution.fileOperations);
      }
      if (data.reviewHistory) {
        setReviewHistory(data.reviewHistory);
      }
      if (data.artifactVersions) {
        setArtifactVersions(data.artifactVersions);
        if (data.artifactVersions.length > 0) {
          setSelectedVersion(data.artifactVersions.length);
        }
      }

      setStages((prev) =>
        prev.map((s) => ({
          ...s,
          status: 'completed',
        }))
      );

      onTaskUpdated?.({
        ...task,
        progress: 100,
        completed: true,
        status: 'Completed',
      });
    } catch (err: unknown) {
      if ((err as Error)?.name === 'AbortError') {
        setError('Pipeline execution aborted by user.');
        setStages((prev) =>
          prev.map((s) => (s.status === 'running' ? { ...s, status: 'cancelled' } : s))
        );
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setStages((prev) =>
          prev.map((s) => (s.status === 'running' ? { ...s, status: 'failed', summary: msg } : s))
        );
      }
    } finally {
      setIsRunning(false);
      abortControllerRef.current = null;
    }
  };

  const handleAbortSwarm = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
  };

  const handleCopyCode = (filename: string, content: string) => {
    navigator.clipboard.writeText(content);
    setCopiedArtifact(filename);
    setTimeout(() => setCopiedArtifact(null), 2000);
  };

  const handleRunCheck = async () => {
    if (!workspaceRoot.trim()) {
      setCheckError('Please provide a valid workspace root path before running checks.');
      return;
    }
    setIsChecking(true);
    setCheckError(null);
    setCheckReviewSummary(null);
    setCheckResult(null);

    try {
      const result = await runWorkspaceCheckWithConfirmation(workspaceRoot, checkAction);
      if ('cancelled' in result && result.cancelled) {
        setCheckError('Workspace check was cancelled by user confirmation.');
      } else {
        setCheckResult(result as NativeWorkspaceCheckResult);
      }
    } catch (err) {
      setCheckError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsChecking(false);
    }
  };

  const handleSendCheckToEuroAndLex = async () => {
    if (!checkResult || isReviewingCheck) return;
    setIsReviewingCheck(true);
    setCheckError(null);
    setCheckReviewSummary(null);

    try {
      const res = await fetchWithDesktopAuth('/api/agents/orchestrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'review_check',
          taskId: task.id,
          title: task.title,
          objective: task.description || task.title,
          workspaceRoot: workspaceRoot.trim() || undefined,
          applyChanges,
          explicitOverwriteConfirmed: Boolean(applyChanges && userConfirmedOverwrite),
          agentModels,
          artifacts: displayedArtifacts,
          checkResult: {
            action: checkResult.action,
            exit_code: checkResult.exit_code,
            stdout: checkResult.stdout,
            stderr: checkResult.stderr,
            timed_out: checkResult.timed_out,
            duration_ms: checkResult.duration_ms,
          },
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'EURO/LEX remediation request failed.');
      }

      if (Array.isArray(data.artifacts) && data.artifacts.length > 0) {
        setArtifacts(data.artifacts);
        const nextVersion = artifactVersions.length + 1;
        setArtifactVersions((prev) => [
          ...prev,
          {
            version: nextVersion,
            artifacts: data.artifacts,
            createdBy: 'LEX',
            createdAt: new Date().toISOString(),
          },
        ]);
        setSelectedVersion(nextVersion);
      }
      if (Array.isArray(data.fileOperations)) {
        setFileOperations(data.fileOperations);
      }
      if (Array.isArray(data.reviewHistory)) {
        setReviewHistory((prev) => [...prev, ...data.reviewHistory]);
      }
      if (data.susiVerification) {
        setIsVerified(Boolean(data.susiVerification.verified));
        setVerificationSummary(String(data.susiVerification.auditNotes || ''));
      }
      setCheckReviewSummary(
        data.susiVerification?.auditNotes ||
          data.euroReReview ||
          data.euroDiagnosis ||
          'EURO & LEX completed check remediation.'
      );
    } catch (err) {
      setCheckError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsReviewingCheck(false);
    }
  };

  const displayedArtifacts =
    artifactVersions.length > 0 && selectedVersion
      ? artifactVersions.find((v) => v.version === selectedVersion)?.artifacts || artifacts
      : artifacts;

  return (
    <div className="bg-white w-full max-w-4xl rounded-2xl shadow-2xl border border-stone-200 overflow-hidden flex flex-col max-h-[92vh]">
      {/* Header */}
      <div className="px-6 py-4 bg-stone-900 text-white flex items-center justify-between border-b border-stone-800">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-500 text-stone-950 flex items-center justify-center font-black shadow-sm">
            <Sparkles className="w-5 h-5 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-base tracking-tight">SUSI Multi-Agent Autonomous Swarm</h3>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/30">
                SUSI → SPY → EURO → LEX → VERIFIED
              </span>
            </div>
            <p className="text-xs text-stone-400 truncate max-w-xl">
              Task: <span className="text-stone-200 font-semibold">{task.title}</span>
            </p>
          </div>
        </div>

        <button
          onClick={onClose}
          className="p-1.5 rounded-lg text-stone-400 hover:text-white hover:bg-stone-800 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Stepper Visualization */}
      <div className="bg-stone-50 px-6 py-3 border-b border-stone-200">
        <div className="grid grid-cols-5 gap-2">
          {stages.map((st, idx) => {
            const isCurrent = st.status === 'running';
            const isDone = st.status === 'completed';
            const isFailed = st.status === 'failed';
            const isCancelled = st.status === 'cancelled';

            return (
              <div
                key={idx}
                className={`p-2.5 rounded-xl border text-left transition-all ${
                  isCurrent
                    ? 'bg-amber-50 border-amber-400 shadow-xs'
                    : isDone
                    ? 'bg-emerald-50/70 border-emerald-300'
                    : isFailed
                    ? 'bg-rose-50 border-rose-300'
                    : isCancelled
                    ? 'bg-stone-100 border-stone-300 opacity-60'
                    : 'bg-white border-stone-200'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-bold">
                  <span
                    className={`${
                      isCurrent
                        ? 'text-amber-900'
                        : isDone
                        ? 'text-emerald-800'
                        : isFailed
                        ? 'text-rose-800'
                        : 'text-stone-700'
                    }`}
                  >
                    {st.agent}
                  </span>
                  {isCurrent ? (
                    <Loader2 className="w-3.5 h-3.5 text-amber-600 animate-spin" />
                  ) : isDone ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  ) : isFailed ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                  ) : (
                    <span className="w-2 h-2 rounded-full bg-stone-300" />
                  )}
                </div>
                <div className="text-[10px] font-semibold text-stone-800 mt-1 truncate">
                  {st.stage}
                </div>
                <div className="text-[9px] text-stone-500 line-clamp-1 mt-0.5">{st.role}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Workspace & Approval Bar */}
      <div className="px-6 py-2.5 bg-stone-100/70 border-b border-stone-200 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 flex-1 min-w-[280px]">
          <Folder className="w-4 h-4 text-stone-500 shrink-0" />
          <input
            type="text"
            value={workspaceRoot}
            onChange={(e) => setWorkspaceRoot(e.target.value)}
            placeholder="Workspace Root (e.g. D:\projects\my-app)"
            className="flex-1 px-2.5 py-1 text-xs font-mono bg-white border border-stone-300 rounded-lg text-stone-800 focus:outline-none focus:ring-1 focus:ring-amber-500"
          />
        </div>

        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 cursor-pointer text-stone-700 font-medium">
            <input
              type="checkbox"
              checked={applyChanges}
              onChange={(e) => setApplyChanges(e.target.checked)}
              className="rounded border-stone-300 text-amber-600 focus:ring-amber-500"
            />
            <span>Apply files to workspace</span>
          </label>

          {applyChanges && (
            <label className="flex items-center gap-1.5 cursor-pointer text-amber-800 font-bold bg-amber-50 px-2 py-0.5 rounded border border-amber-200 animate-in fade-in">
              <input
                type="checkbox"
                checked={userConfirmedOverwrite}
                onChange={(e) => setUserConfirmedOverwrite(e.target.checked)}
                className="rounded border-amber-400 text-amber-600 focus:ring-amber-500"
              />
              <span>Explicit Overwrite Approval</span>
            </label>
          )}

          <button
            type="button"
            onClick={() => setShowModelRouting((prev) => !prev)}
            className="px-2.5 py-1 rounded-lg border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5 text-amber-600" />
            <span>Models</span>
          </button>
        </div>

        {showModelRouting && (
          <div className="w-full pt-2 mt-1 border-t border-stone-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {SWARM_AGENTS.map((agent) => {
              const current = agentModels[agent] || { preferredProvider: 'auto' };
              const selectedProviderInfo = discoveredProviders.find(
                (p) => p.provider === current.preferredProvider
              );
              const modelOptions = selectedProviderInfo?.discoveredModels?.length
                ? selectedProviderInfo.discoveredModels
                : selectedProviderInfo?.defaultModel
                ? [selectedProviderInfo.defaultModel]
                : [];

              return (
                <div
                  key={agent}
                  className="bg-white border border-stone-200 rounded-lg p-2 space-y-1"
                >
                  <div className="flex items-center justify-between text-[10px] font-bold text-stone-700">
                    <span>{agent}</span>
                    {selectedProviderInfo && (
                      <span
                        className={
                          selectedProviderInfo.available
                            ? 'text-emerald-600'
                            : 'text-amber-600'
                        }
                      >
                        {selectedProviderInfo.available ? 'Ready' : 'Unavailable'}
                      </span>
                    )}
                  </div>
                  <select
                    aria-label={`${agent} provider`}
                    value={current.preferredProvider || 'auto'}
                    onChange={(e) => {
                      const nextProvider = e.target.value as AgentProviderChoice;
                      const matched = discoveredProviders.find((p) => p.provider === nextProvider);
                      setAgentModels((prev) => ({
                        ...prev,
                        [agent]: {
                          preferredProvider: nextProvider,
                          modelOverride:
                            nextProvider === 'auto'
                              ? undefined
                              : matched?.discoveredModels?.[0] || matched?.defaultModel,
                        },
                      }));
                    }}
                    className="w-full px-1.5 py-1 text-[11px] bg-stone-50 border border-stone-300 rounded text-stone-800"
                  >
                    <option value="auto">Auto (Configured Priority)</option>
                    {discoveredProviders.map((prov) => (
                      <option key={prov.provider} value={prov.provider}>
                        {prov.name} {prov.available ? '●' : '(Not configured)'}
                      </option>
                    ))}
                  </select>
                  {current.preferredProvider && current.preferredProvider !== 'auto' && (
                    <input
                      type="text"
                      list={`models-${agent}`}
                      value={current.modelOverride || ''}
                      onChange={(e) =>
                        setAgentModels((prev) => ({
                          ...prev,
                          [agent]: {
                            ...prev[agent],
                            modelOverride: e.target.value || undefined,
                          },
                        }))
                      }
                      placeholder="Model name"
                      className="w-full px-1.5 py-1 text-[11px] font-mono bg-white border border-stone-300 rounded text-stone-800"
                    />
                  )}
                  <datalist id={`models-${agent}`}>
                    {modelOptions.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Tab Navigation & Controls */}
      <div className="px-6 pt-2 bg-white border-b border-stone-200 flex items-center justify-between">
        <div className="flex items-center gap-1 overflow-x-auto">
          {[
            { id: 'pipeline' as const, label: 'Stages', icon: ArrowRight },
            { id: 'messages' as const, label: `Messages (${messages.length})`, icon: Terminal },
            { id: 'artifacts' as const, label: `Deliverables (${displayedArtifacts.length})`, icon: FileCode },
            { id: 'files' as const, label: `Workspace Files (${fileOperations.length})`, icon: FileCheck },
            { id: 'checks' as const, label: 'Native Checks', icon: Cpu },
            { id: 'verification' as const, label: 'Verification & Reviews', icon: Shield },
          ].map((tab) => {
            const active = activeTab === tab.id;
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-2 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 cursor-pointer ${
                  active
                    ? 'border-amber-500 text-stone-900'
                    : 'border-transparent text-stone-500 hover:text-stone-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Action Button */}
        <div className="flex items-center gap-2 pb-2">
          {isRunning ? (
            <button
              onClick={handleAbortSwarm}
              className="px-3 py-1.5 rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Abort
            </button>
          ) : (
            <button
              onClick={handleStartSwarm}
              className="px-4 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer active:scale-95"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              {runId ? 'Re-Run Swarm' : 'Launch Swarm'}
            </button>
          )}
        </div>
      </div>

      {/* Body Content */}
      <div className="flex-1 overflow-y-auto p-6 space-y-4 bg-stone-50/50">
        {error && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">Execution Error</div>
              <div>{error}</div>
            </div>
          </div>
        )}

        {/* TAB 1: PIPELINE STAGES DETAIL */}
        {activeTab === 'pipeline' && (
          <div className="space-y-3">
            {stages.map((st, idx) => (
              <div
                key={idx}
                className="p-4 bg-white rounded-xl border border-stone-200 shadow-2xs space-y-2"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-xs text-stone-900">{st.label}</span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-stone-100 text-stone-600 font-semibold">
                      {st.stage}
                    </span>
                  </div>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${
                      st.status === 'completed'
                        ? 'bg-emerald-100 text-emerald-800'
                        : st.status === 'running'
                        ? 'bg-amber-100 text-amber-800 animate-pulse'
                        : st.status === 'failed'
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-stone-100 text-stone-600'
                    }`}
                  >
                    {st.status}
                  </span>
                </div>
                <div className="text-xs text-stone-600">{st.role}</div>
                {st.summary && (
                  <div className="text-xs font-mono text-stone-700 bg-stone-50 p-2 rounded-lg border border-stone-150">
                    {st.summary}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* TAB 2: INTER-AGENT MESSAGES */}
        {activeTab === 'messages' && (
          <div className="space-y-2.5">
            {messages.length === 0 ? (
              <div className="text-center py-12 text-stone-400 text-xs">
                No inter-agent messages recorded yet.
              </div>
            ) : (
              messages.map((msg, idx) => {
                const timeString = msg.created_at ? new Date(msg.created_at).toLocaleTimeString() : '';
                return (
                  <div
                    key={idx}
                    className="p-3.5 bg-white rounded-xl border border-stone-200/80 shadow-2xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-stone-900">{msg.from_agent}</span>
                        <ArrowRight className="w-3 h-3 text-stone-400" />
                        <span className="font-semibold text-stone-600">{msg.to_agent}</span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-stone-100 text-stone-600 uppercase">
                          {msg.message_type}
                        </span>
                      </div>
                      {timeString && (
                        <span className="text-[10px] font-mono text-stone-400">{timeString}</span>
                      )}
                    </div>
                    <div className="text-xs text-stone-700 whitespace-pre-wrap font-sans leading-relaxed">
                      {msg.content}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={messagesEndRef} />
          </div>
        )}

        {/* TAB 3: DELIVERABLES & CODE ARTIFACTS */}
        {activeTab === 'artifacts' && (
          <div className="space-y-4">
            {artifactVersions.length > 1 && (
              <div className="p-3 bg-white rounded-xl border border-stone-200 flex items-center justify-between text-xs">
                <span className="font-bold text-stone-700 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-purple-600" />
                  Artifact Version History:
                </span>
                <div className="flex items-center gap-1.5">
                  {artifactVersions.map((v) => (
                    <button
                      key={v.version}
                      onClick={() => setSelectedVersion(v.version)}
                      className={`px-2.5 py-1 text-xs font-mono font-bold rounded-lg border transition-all ${
                        selectedVersion === v.version
                          ? 'bg-purple-600 text-white border-purple-600'
                          : 'bg-stone-50 text-stone-600 border-stone-200 hover:bg-stone-100'
                      }`}
                    >
                      v{v.version} ({v.artifacts.length} files)
                    </button>
                  ))}
                </div>
              </div>
            )}

            {displayedArtifacts.length === 0 ? (
              <div className="text-center py-12 text-stone-400 text-xs">
                No implementation deliverables produced yet. Launch LEX execution stage to generate code.
              </div>
            ) : (
              displayedArtifacts.map((art, idx) => (
                <div
                  key={idx}
                  className="bg-white rounded-xl border border-stone-200 overflow-hidden shadow-2xs"
                >
                  <div className="px-4 py-2.5 bg-stone-100 flex items-center justify-between border-b border-stone-200">
                    <div className="flex items-center gap-2">
                      <FileCode className="w-4 h-4 text-purple-600" />
                      <span className="text-xs font-mono font-bold text-stone-800">{art.filename}</span>
                      {art.language && (
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-stone-200 text-stone-600">
                          {art.language}
                        </span>
                      )}
                    </div>
                    <button
                      onClick={() => handleCopyCode(art.filename, art.content)}
                      className="px-2 py-1 text-xs font-medium text-stone-600 hover:text-stone-900 bg-white border border-stone-300 rounded-lg flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      {copiedArtifact === art.filename ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-600" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" /> Copy
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="p-4 text-xs font-mono bg-stone-950 text-stone-200 overflow-x-auto max-h-80 leading-relaxed">
                    <code>{art.content}</code>
                  </pre>
                </div>
              ))
            )}
          </div>
        )}

        {/* TAB 4: WORKSPACE FILES & MODIFICATIONS */}
        {activeTab === 'files' && (
          <div className="space-y-4">
            <div className="p-3.5 bg-white rounded-xl border border-stone-200 text-xs space-y-1">
              <div className="font-bold text-stone-800 flex items-center gap-2">
                <FileCheck className="w-4 h-4 text-emerald-600" />
                Workspace Target Directory
              </div>
              <div className="font-mono text-stone-600">
                {workspaceRoot.trim() || 'Default project root (process working directory)'}
              </div>
            </div>

            {fileOperations.length === 0 ? (
              <div className="text-center py-12 text-stone-400 text-xs">
                No workspace file operations recorded. Enable &quot;Apply files to workspace&quot; before running to modify disk files.
              </div>
            ) : (
              <div className="space-y-2.5">
                {fileOperations.map((file, idx) => (
                  <div
                    key={idx}
                    className="p-3.5 bg-white rounded-xl border border-stone-200 shadow-2xs flex items-center justify-between text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 font-mono font-bold text-stone-900">
                        <span>{file.relativePath || file.path}</span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded font-sans uppercase font-bold ${
                            file.operation === 'created'
                              ? 'bg-emerald-100 text-emerald-800'
                              : file.operation === 'modified'
                              ? 'bg-blue-100 text-blue-800'
                              : file.operation === 'rejected'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-stone-100 text-stone-700'
                          }`}
                        >
                          {file.operation}
                        </span>
                      </div>
                      <div className="text-[11px] text-stone-500 font-mono">
                        {file.bytesWritten} bytes written
                        {file.error && ` · Error: ${file.error}`}
                      </div>
                    </div>

                    <div>
                      {file.verified ? (
                        <span className="flex items-center gap-1 text-[11px] font-bold text-emerald-600 bg-emerald-50 px-2 py-1 rounded border border-emerald-200">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Read-Back Verified
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 text-[11px] font-bold text-rose-600 bg-rose-50 px-2 py-1 rounded border border-rose-200">
                          <AlertTriangle className="w-3.5 h-3.5" /> Unverified / Rejected
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 5: NATIVE PROJECT CHECKS */}
        {activeTab === 'checks' && (
          <div className="space-y-4">
            <div className="p-4 bg-white rounded-xl border border-stone-200 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-bold text-xs text-stone-900 flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-amber-600" />
                    Approved Native Project Checks (Tauri IPC)
                  </h4>
                  <p className="text-[11px] text-stone-500 mt-0.5">
                    Executes allowlisted, fixed commands (test, typecheck, build, cargo check) with explicit user approval.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={checkAction}
                    onChange={(e) => setCheckAction(e.target.value as NativeWorkspaceCheckAction)}
                    className="text-xs font-mono font-medium bg-stone-50 border border-stone-300 rounded-lg px-2.5 py-1 text-stone-800"
                  >
                    <option value="typecheck">typecheck (tsc --noEmit)</option>
                    <option value="test">test (npm test / vitest)</option>
                    <option value="build">build (npm run build)</option>
                    <option value="cargo_check">cargo_check (cargo check)</option>
                    <option value="lint">lint (npm run lint)</option>
                  </select>

                  <button
                    onClick={handleRunCheck}
                    disabled={isChecking}
                    className="px-3 py-1 bg-amber-500 hover:bg-amber-600 disabled:bg-stone-300 text-white font-bold text-xs rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    {isChecking ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    Run Check
                  </button>
                </div>
              </div>

              {checkError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 font-medium">
                  {checkError}
                </div>
              )}

              {checkResult && (
                <div className="space-y-2 mt-3 pt-3 border-t border-stone-200">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-stone-800 flex items-center gap-1.5">
                      {checkResult.success ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-rose-600" />
                      )}
                      Result: {checkResult.action} (Exit Code: {checkResult.exit_code ?? 'None'}, {checkResult.duration_ms}ms)
                    </span>
                    <span
                      className={`font-bold px-2 py-0.5 rounded uppercase text-[10px] ${
                        checkResult.success
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {checkResult.success ? 'PASSED' : 'FAILED'}
                    </span>
                  </div>

                  {checkResult.stdout && (
                    <div className="space-y-1">
                      <div className="text-[10px] font-bold text-stone-500 uppercase">Stdout</div>
                      <pre className="p-3 text-[11px] font-mono bg-stone-900 text-stone-200 rounded-lg overflow-x-auto max-h-48 leading-relaxed">
                        <code>{checkResult.stdout}</code>
                      </pre>
                    </div>
                  )}

                  {checkResult.stderr && (
                    <div className="space-y-1">
                      <div className="text-[10px] font-bold text-rose-500 uppercase">Stderr</div>
                      <pre className="p-3 text-[11px] font-mono bg-rose-950/80 text-rose-200 rounded-lg overflow-x-auto max-h-48 leading-relaxed">
                        <code>{checkResult.stderr}</code>
                      </pre>
                    </div>
                  )}

                  <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={handleSendCheckToEuroAndLex}
                      disabled={isReviewingCheck}
                      className="px-3 py-1.5 bg-stone-900 hover:bg-stone-800 disabled:bg-stone-300 text-white font-bold text-xs rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      {isReviewingCheck ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <History className="w-3.5 h-3.5 text-amber-400" />
                      )}
                      {checkResult.success
                        ? 'Send Passing Check to EURO'
                        : 'Send Failure Output to EURO & LEX for Fix'}
                    </button>

                    {checkReviewSummary && (
                      <span className="text-[11px] text-stone-700 font-medium flex-1 text-right">
                        {checkReviewSummary}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 6: EXECUTIVE VERIFICATION & REVIEW HISTORY */}
        {activeTab === 'verification' && (
          <div className="space-y-4">
            <div
              className={`p-4 rounded-xl border flex items-start gap-3 ${
                isVerified
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : isVerified === false
                  ? 'bg-rose-50 border-rose-300 text-rose-900'
                  : 'bg-stone-100 border-stone-200 text-stone-700'
              }`}
            >
              {isVerified ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              ) : isVerified === false ? (
                <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              ) : (
                <Shield className="w-5 h-5 text-stone-400 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-bold text-sm">
                  {isVerified
                    ? 'SUSI Executive Verification Passed'
                    : isVerified === false
                    ? 'SUSI Executive Verification Rejected'
                    : 'Verification Pending'}
                </div>
                <p className="text-xs mt-1">
                  {isVerified
                    ? 'All research evidence, architectural blueprints, and implementation deliverables were audited and meet project criteria.'
                    : isVerified === false
                    ? 'Deliverables failed to satisfy criteria or required security constraints.'
                    : 'Launch the multi-agent pipeline to generate and verify deliverables.'}
                </p>
              </div>
            </div>

            {verificationSummary && (
              <div className="p-5 bg-white rounded-xl border border-stone-200 shadow-2xs space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-stone-700">
                  Executive Summary & Audit Notes
                </div>
                <div className="text-xs text-stone-800 whitespace-pre-wrap font-sans leading-relaxed">
                  {verificationSummary}
                </div>
              </div>
            )}

            {reviewHistory.length > 0 && (
              <div className="p-4 bg-white rounded-xl border border-stone-200 space-y-3">
                <div className="font-bold text-xs text-stone-800 flex items-center gap-2">
                  <History className="w-4 h-4 text-purple-600" />
                  Full Multi-Agent Review & Diagnostic History
                </div>
                <div className="space-y-2">
                  {reviewHistory.map((rev, idx) => (
                    <div
                      key={idx}
                      className="p-3 bg-stone-50 rounded-lg border border-stone-200 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between font-bold">
                        <span className="text-stone-800">
                          [{rev.reviewer}] {rev.stage} (v{rev.version})
                        </span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded uppercase ${
                            rev.status === 'approved'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {rev.status}
                        </span>
                      </div>
                      <div className="text-stone-600 text-[11px]">{rev.summary}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="px-6 py-3 bg-stone-100 border-t border-stone-200 flex items-center justify-between text-xs text-stone-500">
        <span>Durable Persistence: Supabase agent_runs, task_steps &amp; local .susi store</span>
        <button
          onClick={onClose}
          className="px-4 py-1.5 text-xs font-bold text-stone-700 hover:text-stone-900 bg-white border border-stone-300 rounded-xl hover:bg-stone-50 transition-colors cursor-pointer"
        >
          Close
        </button>
      </div>
    </div>
  );
}
