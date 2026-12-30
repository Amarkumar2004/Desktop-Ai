'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  AlertTriangle, ArrowRight, Check, CheckCircle2, ChevronDown, CircleDashed, Copy, FileCode, FolderCheck, Loader2, Play, RefreshCw, Shield, Sparkles, Square, Wrench, X,
} from 'lucide-react';
import WindowFrame from '@/components/modals/WindowFrame';
import { TeamAvatar } from '@/components/team/look';
import { teamAccess } from '@/lib/agentTeam/client';
import { useInApp } from '@/lib/hooks/useInApp';
import { getUnifiedModelsList, hydrateSecureCredentials } from '@/lib/ai/providerVault';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import type { AgentMessage, AgentRun } from '@/backend/types/database';
import type { TaskItem } from '@/types/dashboard';
import {
  runWorkspaceCheckWithConfirmation,
  NativeWorkspaceCheckAction,
  NativeWorkspaceCheckResult,
} from '@/lib/desktop/nativeExecution';
import type { FileWriteResult } from '@/backend/services/workspaceFileWriter';
import type {
  ReviewHistoryEntry,
  ArtifactVersionRecord,
  AgentModelSelection,
  MultiAgentPipelineResult,
} from '@/backend/services/multiAgentOrchestrator';

const SWARM_AGENTS = ['SUSI', 'SPY', 'EURO', 'LEX'] as const;

/** 'provider:model' as picked in the menu, or 'auto'. */
function asSelection(picked = 'auto'): AgentModelSelection {
  const at = picked.indexOf(':');
  return at < 0 ? { preferredProvider: 'auto' } : { preferredProvider: picked.slice(0, at), modelOverride: picked.slice(at + 1) };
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

/** What the server has saved about the runs of a task. */
interface SavedRuns {
  runs?: AgentRun[];
  messages?: AgentMessage[];
  steps?: Array<{
    step_index: number;
    status: string;
    error?: string | null;
    result?: {
      artifacts?: { filename: string; content: string; language?: string }[];
      fileOperations?: FileWriteResult[];
      auditNotes?: string;
      executiveSummary?: string;
    } | null;
  }>;
}

const STAGES: SwarmStageInfo[] = [
  { agent: 'SUSI', stage: 'PLANNING', label: 'Plan', role: 'Divides the task and tells the others what to do', status: 'pending' },
  { agent: 'SPY', stage: 'RESEARCH', label: 'Research', role: 'Looks up what is needed', status: 'pending' },
  { agent: 'EURO', stage: 'ANALYSIS', label: 'Analysis', role: 'Compares the ways and their risks', status: 'pending' },
  { agent: 'LEX', stage: 'EXECUTION', label: 'Build', role: 'Writes the files', status: 'pending' },
  { agent: 'SUSI', stage: 'VERIFICATION', label: 'Check', role: 'Compares the result with the task', status: 'pending' },
];
const STAGE_LOOK: Record<SwarmStageInfo['status'], { word: string; box: string }> = {
  pending: { word: 'Waiting', box: 'border-stone-200 bg-white' },
  running: { word: 'Working', box: 'border-amber-400 bg-amber-50' },
  completed: { word: 'Done', box: 'border-emerald-200 bg-emerald-50/70' },
  failed: { word: 'Interrupted', box: 'border-rose-300 bg-rose-50' },
  cancelled: { word: 'Stopped', box: 'border-stone-200 bg-stone-100' },
};
const MESSAGE_WORD: Record<AgentMessage['message_type'], string> = { assignment: 'Order', status: 'Status', result: 'Result', handoff: 'Handed over', error: 'Problem', note: 'Note' };
const FILE_LOOK: Record<FileWriteResult['operation'], { word: string; look: string }> = {
  created: { word: 'New', look: 'bg-emerald-100 text-emerald-800' },
  modified: { word: 'Changed', look: 'bg-blue-100 text-blue-800' },
  rejected: { word: 'Not written', look: 'bg-rose-100 text-rose-800' },
  failed: { word: 'Failed', look: 'bg-rose-100 text-rose-800' },
};
const CHECKS: Record<NativeWorkspaceCheckAction, string> = {
  typecheck: 'Types (tsc --noEmit)',
  test: 'Tests (npm test)',
  build: 'Build (npm run build)',
  cargo_check: 'Rust (cargo check)',
  lint: 'Code style (npm run lint)',
};

const STAGE_OF_STEP: Record<number, SwarmStageInfo['stage']> = { 1: 'PLANNING', 2: 'RESEARCH', 3: 'ANALYSIS', 4: 'EXECUTION', 5: 'VERIFICATION' };
const STATUS_OF_STEP: Record<string, SwarmStageInfo['status']> = {
  pending: 'pending', running: 'running', completed: 'completed', failed: 'failed', cancelled: 'cancelled', blocked: 'failed', requires_approval: 'pending',
};
const isActive = (run: AgentRun) => !['completed', 'failed', 'cancelled'].includes(run.status);
const verdictText = (verification: { executiveSummary?: string; auditNotes?: string } | null | undefined) =>
  [...new Set([verification?.executiveSummary, verification?.auditNotes].filter(Boolean))].join('\n\n') || null;

interface MultiAgentSwarmModalProps {
  isOpen: boolean;
  task: TaskItem | null;
  onClose: () => void;
  onTaskUpdated?: (updatedTask: TaskItem) => void;
}

export default function MultiAgentSwarmModal({
  isOpen,
  task,
  onClose,
  onTaskUpdated,
}: MultiAgentSwarmModalProps) {
  return isOpen && task ? <SwarmModalContent key={task.id} task={task} onClose={onClose} onTaskUpdated={onTaskUpdated} /> : null;
}

function SwarmModalContent({
  task,
  onClose,
  onTaskUpdated,
}: {
  task: TaskItem;
  onClose: () => void;
  onTaskUpdated?: (updatedTask: TaskItem) => void;
}) {
  const [isRunning, setIsRunning] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [picked, setPicked] = useState<'messages' | 'files' | 'checks' | 'result' | null>(null);
  const [stages, setStages] = useState<SwarmStageInfo[]>(STAGES);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [artifacts, setArtifacts] = useState<{ filename: string; content: string; language?: string }[]>([]);
  const [fileOperations, setFileOperations] = useState<FileWriteResult[]>([]);
  const [reviewHistory, setReviewHistory] = useState<ReviewHistoryEntry[]>([]);
  const [artifactVersions, setArtifactVersions] = useState<ArtifactVersionRecord[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<number>(1);
  const [verificationSummary, setVerificationSummary] = useState<string | null>(null);
  const [isVerified, setIsVerified] = useState<boolean | null>(null);
  // The messages as long as the agents work, then the result, until the user picks something else.
  const activeTab = picked ?? (isRunning || isVerified === null ? 'messages' : 'result');
  /** Only the Windows app reaches the folders of the user. */
  const inApp = useInApp();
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

  // Per-agent model: one of the user's own keys, or Ollama on this computer
  const [ownModels, setOwnModels] = useState(() => getUnifiedModelsList([]));
  const [localModels, setLocalModels] = useState<string[]>([]);
  const [pickedModels, setPickedModels] = useState<Record<string, string>>({});
  const agentModels = Object.fromEntries(SWARM_AGENTS.map((agent) => [agent, asSelection(pickedModels[agent])]));

  const abortControllerRef = useRef<AbortController | null>(null);
  /** The run that was there before "Launch". Until the new one exists, the server still answers with it. */
  const earlierRunRef = useRef<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  function showSaved({ runs, messages: savedMessages, steps }: SavedRuns) {
    const run = runs?.[0];
    if (!run || run.id === earlierRunRef.current) return;
    setRunId(run.id);
    setIsVerified(isActive(run) ? null : run.status === 'completed');
    // A run goes on when its window is closed, and is followed again when it is opened.
    if (isActive(run)) setIsRunning(true);
    else if (!abortControllerRef.current) setIsRunning(false);
    if (savedMessages) setMessages([...savedMessages].sort((left, right) => new Date(left.created_at).getTime() - new Date(right.created_at).getTime()));
    if (!steps) return;
    const stepOf = (stage: SwarmStageInfo['stage']) => steps.find((step) => STAGE_OF_STEP[step.step_index] === stage);
    setStages((previous) => previous.map((stage) => {
      const step = stepOf(stage.stage);
      return step ? { ...stage, status: STATUS_OF_STEP[step.status] || stage.status, summary: step.error || stage.summary } : stage;
    }));
    const execution = stepOf('EXECUTION')?.result;
    if (execution?.artifacts?.length) setArtifacts(execution.artifacts);
    if (execution?.fileOperations?.length) setFileOperations(execution.fileOperations);
    if (!isActive(run)) setVerificationSummary((shown) => verdictText(stepOf('VERIFICATION')?.result) ?? shown);
  }

  // Offer the models of the user's keys and of Ollama on this computer
  useEffect(() => {
    let mounted = true;
    hydrateSecureCredentials()
      .then((connections) => {
        if (mounted) setOwnModels(getUnifiedModelsList(connections.filter((connection) => connection.capabilities.code)));
      })
      .catch(() => {
        // "Auto" is still offered.
      });
    fetchWithDesktopAuth('/api/providers/discover')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const local = (data?.providers as Array<{ id: string; models?: string[] }> | undefined)?.find((provider) => provider.id === 'ollama');
        if (mounted && local?.models) setLocalModels(local.models);
      })
      .catch(() => {
        // Only the models of the user's keys are offered then.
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
      .then((data) => { if (isMounted && data) showSaved(data); })
      .catch((err) => {
        console.warn('[Swarm] The last run could not be loaded:', err);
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
        if (!disposed) showSaved(data);
      } catch (pollError) {
        console.warn('[Swarm] The state could not be loaded:', pollError);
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
      messagesEndRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [messages, activeTab]);

  const handleStartSwarm = async () => {
    if (isRunning) return;
    earlierRunRef.current = runId;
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

    setPicked(null);
    setStages(STAGES.map((stage, index) => (index ? stage : { ...stage, status: 'running' })));

    try {
      const explicitOverwriteConfirmed = Boolean(applyChanges && userConfirmedOverwrite);

      const res = await fetchWithDesktopAuth('/api/agents/orchestrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId: task.id,
          title: task.title,
          objective: task.description || task.title,
          access: await teamAccess(),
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

      const data: MultiAgentPipelineResult = await res.json();
      // SUSI can reject a result. The work and her reasons are worth reading all the same.
      if (!data.susiVerification) throw new Error(data.error || 'The team could not finish the task.');

      const verified = data.susiVerification.verified === true;
      setRunId(data.runId);
      setIsVerified(verified);
      setVerificationSummary(verdictText(data.susiVerification) ?? data.finalOutput ?? null);
      if (!verified) setError(data.susiVerification.auditNotes || 'The result does not meet the goal of the task.');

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
        prev.map((s) => {
          const step = data.steps?.find((item) => item.stage === s.stage);
          return { ...s, status: step?.status ?? 'completed', summary: step?.summary ?? s.summary };
        })
      );

      if (verified) {
        onTaskUpdated?.({
          ...task,
          progress: 100,
          completed: true,
        });
      }
    } catch (err: unknown) {
      if ((err as Error)?.name === 'AbortError') {
        setError('You have stopped it.');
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
      // The last messages are saved after the answer was on its way.
      window.setTimeout(() => {
        void fetchWithDesktopAuth(`/api/agents/orchestrate?taskId=${encodeURIComponent(task.id)}`)
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => { if (data) showSaved(data); })
          .catch(() => {});
      }, 600);
    }
  };

  const handleAbortSwarm = async () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      return;
    }
    // This run was started before the window was opened again.
    await fetchWithDesktopAuth(`/api/agents/orchestrate?taskId=${encodeURIComponent(task.id)}`, { method: 'DELETE' }).catch(() => null);
    setIsRunning(false);
    setStages((prev) => prev.map((s) => (s.status === 'running' ? { ...s, status: 'cancelled' } : s)));
  };

  const handleCopyCode = (filename: string, content: string) => {
    navigator.clipboard.writeText(content);
    setCopiedArtifact(filename);
    setTimeout(() => setCopiedArtifact(null), 2000);
  };

  const handleRunCheck = async () => {
    if (!workspaceRoot.trim()) {
      setCheckError('Write the folder of the project into the field above first.');
      return;
    }
    setIsChecking(true);
    setCheckError(null);
    setCheckReviewSummary(null);
    setCheckResult(null);

    try {
      const result = await runWorkspaceCheckWithConfirmation(workspaceRoot, checkAction);
      if ('cancelled' in result && result.cancelled) {
        setCheckError('The check was not started.');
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
          access: await teamAccess(),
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
        throw new Error(data.error || 'EURO and LEX could not repair it.');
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
          'EURO and LEX are done.'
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

  const tabs = [
    { id: 'messages' as const, label: 'Messages', count: messages.length },
    { id: 'files' as const, label: 'Files', count: displayedArtifacts.length },
    ...(inApp ? [{ id: 'checks' as const, label: 'Checks on this PC', count: 0 }] : []),
    { id: 'result' as const, label: 'Result', count: 0 },
  ];
  const empty = 'text-pretty py-12 text-center text-xs text-stone-600';

  return (
    <WindowFrame
      icon={Sparkles}
      title={task.title}
      text="SUSI, SPY, EURO and LEX work on it one after the other."
      width="max-w-4xl"
      onClose={onClose}
      actions={isRunning ? (
        <button type="button" onClick={handleAbortSwarm} className="btn btn-plain"><Square className="h-3 w-3 fill-current" aria-hidden /> Stop</button>
      ) : (
        <button type="button" onClick={handleStartSwarm} className="btn btn-primary"><Play className="h-3 w-3 fill-current" aria-hidden /> {runId ? 'Start again' : 'Start'}</button>
      )}
    >
      <ol aria-label="Steps" className="grid shrink-0 gap-2 sm:grid-cols-5">
        {stages.map((stage) => (
          <li key={stage.stage} className={`rounded-xl border p-2.5 transition-colors ${STAGE_LOOK[stage.status].box}`}>
            <p className="flex items-center gap-2 text-xs font-semibold text-stone-900">
              <TeamAvatar id={stage.agent} size="xs" /> {stage.label}
              <span className="ml-auto">
                {stage.status === 'running' ? <Loader2 className="h-4 w-4 animate-spin text-amber-600" aria-label="Working" />
                  : stage.status === 'completed' ? <Check className="h-4 w-4 text-emerald-600" aria-label="Done" />
                    : stage.status === 'failed' ? <AlertTriangle className="h-4 w-4 text-rose-600" aria-label="Interrupted" />
                      : <CircleDashed className="h-4 w-4 text-stone-400" aria-label={STAGE_LOOK[stage.status].word} />}
              </span>
            </p>
            <p className="mt-1 line-clamp-2 text-[12px] leading-snug text-stone-600" title={stage.summary}>{stage.summary || stage.role}</p>
          </li>
        ))}
      </ol>

      <details className="group mt-3 shrink-0 rounded-xl border border-stone-200 bg-stone-50/60">
        <summary className="flex list-none items-center gap-2 px-3.5 py-2.5 text-xs font-medium text-stone-700 hover:text-stone-900 [&::-webkit-details-marker]:hidden">
          <ChevronDown className="h-4 w-4 -rotate-90 transition-transform group-open:rotate-0" aria-hidden /> {inApp ? 'Folder and AI models' : 'AI models'}
          {workspaceRoot.trim() && <span className="ml-auto truncate font-mono text-[12px] text-stone-600">{workspaceRoot}</span>}
        </summary>
        <div className="space-y-3 border-t border-stone-200 p-3.5">
          {inApp && (
            <div className="space-y-2.5">
              <label className="block text-xs font-medium text-stone-800">
                Folder of the project on this PC
                <input value={workspaceRoot} onChange={(event) => setWorkspaceRoot(event.target.value)} placeholder="For example D:\projects\my-app" className="field mt-1 block w-full font-mono" />
              </label>
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-stone-800">
                <label className="flex items-center gap-2"><input type="checkbox" checked={applyChanges} onChange={(event) => setApplyChanges(event.target.checked)} className="h-4 w-4 accent-amber-600" /> Write the files into this folder</label>
                {applyChanges && <label className="flex items-center gap-2"><input type="checkbox" checked={userConfirmedOverwrite} onChange={(event) => setUserConfirmedOverwrite(event.target.checked)} className="h-4 w-4 accent-amber-600" /> Files that are already there may be replaced</label>}
              </div>
            </div>
          )}
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {SWARM_AGENTS.map((agent) => (
              <label key={agent} className="block text-xs font-medium text-stone-800">
                {agent}
                <select value={pickedModels[agent] ?? 'auto'} onChange={(event) => setPickedModels((before) => ({ ...before, [agent]: event.target.value }))} className="field mt-1 block w-full py-1.5">
                  {ownModels.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
                  {localModels.map((model) => <option key={`ollama:${model}`} value={`ollama:${model}`}>{model} (Ollama on this computer)</option>)}
                </select>
              </label>
            ))}
          </div>
        </div>
      </details>

      {error && (
        <div role="alert" className="mt-3 flex shrink-0 items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
          <AlertTriangle className="mt-px h-4 w-4 shrink-0 text-rose-600" aria-hidden />
          <p className="min-w-0 [overflow-wrap:anywhere]"><b className="block">{isVerified === false && artifacts.length ? 'SUSI is not satisfied with this result' : 'It did not work'}</b>{error}</p>
        </div>
      )}

      <div role="tablist" aria-label="Details" className="mt-4 flex shrink-0 gap-1 overflow-x-auto overflow-y-hidden border-b border-stone-200">
        {tabs.map(({ id, label, count }) => (
          <button key={id} type="button" role="tab" id={`swarm-tab-${id}`} aria-selected={activeTab === id} aria-controls="swarm-panel" onClick={() => setPicked(id)}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors ${activeTab === id ? 'border-amber-500 text-stone-900' : 'border-transparent text-stone-600 hover:border-stone-300 hover:text-stone-900'}`}>
            {label}{count > 0 && <span className="ml-1.5 rounded-full bg-stone-200 px-1.5 text-2xs tabular-nums text-stone-700">{count}</span>}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="swarm-panel" aria-labelledby={`swarm-tab-${activeTab}`} className="pt-4 text-xs text-stone-800">
        {activeTab === 'messages' && (messages.length ? (
          <ol className="space-y-2.5">
            {messages.map((message) => (
              <li key={message.id} className="flex items-start gap-2.5">
                <TeamAvatar id={message.from_agent} size="sm" />
                <div className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-white p-3">
                  <p className="flex flex-wrap items-center gap-1.5 text-[12px] text-stone-600">
                    <b className="text-stone-900">{message.from_agent}</b>
                    {message.to_agent && <><ArrowRight className="h-3 w-3" aria-label="to" /> {message.to_agent === 'ALL' ? 'everyone' : message.to_agent}</>}
                    <span className="rounded-full bg-stone-100 px-2 text-2xs leading-5">{MESSAGE_WORD[message.message_type] ?? message.message_type}</span>
                    {message.created_at && <time dateTime={message.created_at} className="ml-auto text-2xs tabular-nums">{new Date(message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>}
                  </p>
                  <p className="mt-1.5 select-text whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">{message.content}</p>
                </div>
              </li>
            ))}
          </ol>
        ) : <p className={empty}>{isRunning ? 'SUSI is getting ready.' : 'What the agents tell each other stands here after the start.'}</p>)}
        <div ref={messagesEndRef} />

        {activeTab === 'files' && (
          <div className="space-y-4">
            {fileOperations.length > 0 && (
              <section aria-labelledby="swarm-written" className="space-y-2">
                <h3 id="swarm-written" className="flex items-center gap-2 text-sm font-semibold text-stone-900"><FolderCheck className="h-4 w-4 text-emerald-600" aria-hidden /> Written into the folder</h3>
                <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white px-3">
                  {fileOperations.map((file) => (
                    <li key={file.path} className="flex flex-wrap items-center gap-2 py-2">
                      {file.verified ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-label="Written and read again" /> : <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" aria-label="Not written" />}
                      <span className="min-w-0 font-mono text-[12px] [overflow-wrap:anywhere]">{file.relativePath || file.path}</span>
                      <span className={`rounded-full px-2 text-2xs font-semibold leading-5 ${FILE_LOOK[file.operation].look}`}>{FILE_LOOK[file.operation].word}</span>
                      <span className="ml-auto text-[12px] tabular-nums text-stone-600">{file.bytesWritten} bytes</span>
                      {file.error && <span className="basis-full text-[12px] text-rose-700">{file.error}</span>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {artifactVersions.length > 1 && (
              <div role="group" aria-label="Versions" className="flex flex-wrap items-center gap-1.5">
                {artifactVersions.map(({ version }) => (
                  <button key={version} type="button" aria-pressed={selectedVersion === version} onClick={() => setSelectedVersion(version)}
                    className={`rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${selectedVersion === version ? 'border-amber-300 bg-amber-100 text-amber-950' : 'border-stone-200 bg-white text-stone-600 hover:border-amber-300 hover:bg-amber-50'}`}>Version {version}</button>
                ))}
              </div>
            )}
            {displayedArtifacts.map((file) => (
              <section key={file.filename} aria-label={file.filename} className="overflow-hidden rounded-xl border border-stone-800 bg-stone-900">
                <header className="flex items-center gap-2 border-b border-stone-700 px-3 py-1.5 text-[12px] text-stone-300">
                  <FileCode className="h-4 w-4 shrink-0 text-violet-300" aria-hidden />
                  <span className="truncate font-mono">{file.filename}</span>
                  <button type="button" onClick={() => handleCopyCode(file.filename, file.content)} className="ml-auto flex shrink-0 items-center gap-1 rounded-md px-2 py-1 font-semibold hover:bg-stone-800">
                    {copiedArtifact === file.filename ? <><Check className="h-3.5 w-3.5" aria-hidden /> Copied</> : <><Copy className="h-3.5 w-3.5" aria-hidden /> Copy</>}
                  </button>
                </header>
                <pre tabIndex={0} aria-label={`Contents of ${file.filename}`} className="max-h-80 select-text overflow-auto p-3 font-mono text-[12px] leading-relaxed text-stone-100">{file.content}</pre>
              </section>
            ))}
            {!displayedArtifacts.length && !fileOperations.length && <p className={empty}>LEX has not written any file yet.</p>}
          </div>
        )}

        {activeTab === 'checks' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 basis-56 text-xs font-medium text-stone-800">
                What SUSI checks in the folder of the project
                <select value={checkAction} onChange={(event) => setCheckAction(event.target.value as NativeWorkspaceCheckAction)} className="field mt-1 block w-full">
                  {(Object.keys(CHECKS) as NativeWorkspaceCheckAction[]).map((id) => <option key={id} value={id}>{CHECKS[id]}</option>)}
                </select>
              </label>
              <button type="button" onClick={handleRunCheck} disabled={isChecking} className="btn btn-primary">{isChecking ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RefreshCw className="h-4 w-4" aria-hidden />} Check</button>
            </div>
            <p className="text-[12px] text-stone-600">It runs only this one command, and only after you have agreed.</p>
            {checkError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-900">{checkError}</p>}
            {checkResult && (
              <div className="space-y-3 rounded-xl border border-stone-200 bg-white p-3.5">
                <p className="flex flex-wrap items-center gap-2 font-semibold text-stone-900">
                  {checkResult.success ? <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden /> : <AlertTriangle className="h-4 w-4 text-rose-600" aria-hidden />}
                  {CHECKS[checkResult.action]}: {checkResult.success ? 'everything is fine' : checkResult.timed_out ? 'it took too long' : 'there are problems'}
                  <span className="ml-auto text-[12px] font-normal tabular-nums text-stone-600">{(checkResult.duration_ms / 1_000).toFixed(1)} seconds</span>
                </p>
                {([['Output', checkResult.stdout], ['Problems', checkResult.stderr]] as const).map(([name, output]) => output && (
                  <div key={name}>
                    <h4 className="mb-1 text-[12px] font-semibold text-stone-700">{name}</h4>
                    <pre tabIndex={0} aria-label={name} className="max-h-48 select-text overflow-auto rounded-lg bg-stone-900 p-3 font-mono text-[12px] leading-relaxed text-stone-100">{output}</pre>
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" onClick={handleSendCheckToEuroAndLex} disabled={isReviewingCheck} className="btn btn-plain">
                    {isReviewingCheck ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Wrench className="h-4 w-4" aria-hidden />} {checkResult.success ? 'Show it to EURO' : 'Let EURO and LEX repair it'}
                  </button>
                  {checkReviewSummary && <p className="min-w-0 flex-1 text-stone-700 [overflow-wrap:anywhere]">{checkReviewSummary}</p>}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'result' && (isVerified === null ? <p className={empty}>{isRunning ? 'The result appears here when SUSI has checked it.' : 'There is no result yet.'}</p> : (
          <div className="space-y-3">
            <p className={`flex items-center gap-2.5 rounded-xl border p-3 text-sm font-semibold ${isVerified ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-rose-200 bg-rose-50 text-rose-900'}`}>
              {isVerified ? <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" aria-hidden /> : <X className="h-5 w-5 shrink-0 text-rose-600" aria-hidden />}
              {isVerified ? 'SUSI has checked the result. It does what the task asks for.' : 'SUSI has checked the result. It does not yet do what the task asks for.'}
            </p>
            {verificationSummary && <p className="select-text whitespace-pre-wrap rounded-xl border border-stone-200 bg-white p-4 leading-relaxed [overflow-wrap:anywhere]">{verificationSummary}</p>}
            {reviewHistory.length > 0 && (
              <section aria-labelledby="swarm-reviews" className="space-y-2">
                <h3 id="swarm-reviews" className="flex items-center gap-2 text-sm font-semibold text-stone-900"><Shield className="h-4 w-4 text-amber-600" aria-hidden /> All checks</h3>
                <ul className="space-y-2">
                  {reviewHistory.map((review, index) => (
                    <li key={index} className="rounded-xl border border-stone-200 bg-white p-3">
                      <p className="flex items-center gap-2 font-semibold text-stone-900">
                        <TeamAvatar id={review.reviewer} size="xs" /> {review.reviewer}, version {review.version}
                        <span className={`ml-auto rounded-full px-2 text-2xs leading-5 ${review.status === 'approved' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>{review.status === 'approved' ? 'Good' : 'Not good yet'}</span>
                      </p>
                      <p className="mt-1 text-[12px] text-stone-600 [overflow-wrap:anywhere]">{review.summary}</p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        ))}
      </div>
    </WindowFrame>
  );
}
