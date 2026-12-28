'use client';

import React, { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import SessionsModal from '@/components/modals/SessionsModal';
import { useConversationSessions } from '@/lib/hooks/useConversationSessions';
import { useAuth } from '@/lib/auth/AuthContext';
import { requestAiText } from '@/lib/ai/requestAiText';
import { getStoredSelectedModel } from '@/lib/ai/providerVault';
import { scrollSpeedChange } from '@/lib/desktop/consolePcActions';
import { useToast } from '@/lib/toast/ToastContext';
import {
  createTask as apiCreateTask,
  getStoredTasks,
  getTasks,
  updateTask as apiUpdateTask,
  deleteTask as apiDeleteTask,
  toggleTaskCompleted as apiToggleTask,
} from '@/backend/services/taskService';
import { clearNotifications, markAllAsRead } from '@/backend/services/notificationService';
import { useNotifications } from '@/lib/hooks/useNotifications';
import { getAgents, getStoredAgents } from '@/backend/services/agentService';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import { isNativeDesktop } from '@/lib/desktop/DesktopSetupGate';
import { isPcCommand, isTerminalPcState, PcControlQueue, type PcCommand, type PcTaskEvent } from '@/lib/desktop/pcControlQueue';
import { chromeSongCommand, chromeSongRequest, executeNativePcAction, normalizePcCommand, parseNativePcAction } from '@/lib/desktop/consolePcActions';
import type { DesktopPermissions } from '@/backend/services/desktopPermissions';

// Dynamically import AgentTownEmbed with SSR disabled

const AgentTownEmbed = dynamic(() => import('@/components/AgentTownEmbed'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full min-h-[420px] bg-[#1a1814] rounded-xl flex items-center justify-center text-amber-400 font-mono text-xs">
      <div className="flex items-center gap-2">
        <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping" />
        Loading Agent Town Pixel Engine...
      </div>
    </div>
  ),
});

import VoiceCard from '@/components/cards/VoiceCard';
import { VoiceButton } from '@/components/voice/VoiceButton';
import { useVoiceAssistant } from '@/lib/voice/useVoiceAssistant';
import GlobalOverviewCard from '@/components/cards/GlobalOverviewCard';
import { useNewsMonitoring } from '@/lib/hooks/useNewsMonitoring';
import { useNewsUserPrefs } from '@/lib/hooks/useNewsUserPrefs';
import { formatTimeAgo } from '@/lib/countryDetection';
import ConsoleCard, { formatPcTaskLog } from '@/components/cards/ConsoleCard';
import WorkforceAgentsView from '@/components/views/WorkforceAgentsView';
import TaskQueueView from '@/components/views/TaskQueueView';
import AnalysisView from '@/components/views/AnalysisView';
import SettingsView from '@/components/views/SettingsView';
import CodeStudioView from '@/components/views/CodeStudioView';
import AllAgentsModal from '@/components/modals/AllAgentsModal';
import AgentDetailsModal from '@/components/modals/AgentDetailsModal';
import { ExternalLink } from '@/components/team/Markdown';
import { TaskTeamButton, TaskTeamLine, useTaskRuns, useTeamAgents } from '@/components/team/TaskTeam';
import { openTeamTask, removeTeamTask, startTeamTask } from '@/lib/agentTeam/client';
import { parseSpokenTask } from '@/lib/agentTeam/spokenTask';
import { isFinished, isTeamAgentId, taskDescription, titleFromPrompt } from '@/lib/agentTeam/types';
import NotificationsModal from '@/components/modals/NotificationsModal';
import AnalyticsModal from '@/components/modals/AnalyticsModal';
import Overlay from '@/components/modals/Overlay';
import MemoryModal from '@/components/modals/MemoryModal';
import SettingsModal, { STATUS_SECONDS } from '@/components/modals/SettingsModal';
import DiagnosticsModal from '@/components/modals/DiagnosticsModal';
import PermissionModal from '@/components/modals/PermissionModal';
import UserDropdown from '@/components/account/UserDropdown';

import { Agent, TaskItem } from '@/types/dashboard';

import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Bell,
  Check,
  CheckSquare,
  Clock,
  Cloud,
  Code2,
  Cpu,
  Layers,
  LayoutDashboard,
  MapPin,
  Menu,
  Plus,
  Radio,
  RotateCcw,
  Settings,
  Thermometer,
  Trash2,
  Users,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';

/** The agents' own state says who is busy. A task that nobody has started keeps nobody busy. */
const NO_TASKS: TaskItem[] = [];
const STATUS_KEY = 'susi-status-seconds';

function DashboardContent() {
  const { user, isLoading: authLoading } = useAuth();
  const sessions = useConversationSessions(user?.id);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const { success, error: toastError, info, warning } = useToast();

  // Global AI Mode: 'auto' | 'online' | 'offline'
  const [globalAiMode, setGlobalAiMode] = useState<'auto' | 'online' | 'offline'>('auto');
  useEffect(() => {
    if (authLoading) return;
    const mode = localStorage.getItem(`susi-ai-default-mode:${user?.id ?? 'guest'}`)
      ?? localStorage.getItem('susi-ai-default-mode');
    setGlobalAiMode(mode === 'offline' || mode === 'online' ? mode : 'auto');
  }, [authLoading, user?.id]);

  // Navigation & Mobile Drawer State
  const [activeNavTab, setActiveNavTab] = useState('Dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeSidebarIndex, setActiveSidebarIndex] = useState(0);

  // Modals state
  const [isAgentsModalOpen, setIsAgentsModalOpen] = useState(false);
  const [selectedAgent, setSelectedAgent] = useState<Agent | null>(null);
  const [isNotificationsModalOpen, setIsNotificationsModalOpen] = useState(false);
  const [notificationsModalTab, setNotificationsModalTab] = useState<'notifications' | 'news'>('notifications');
  const [isAnalyticsModalOpen, setIsAnalyticsModalOpen] = useState(false);
  const [isMemoryModalOpen, setIsMemoryModalOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [statusSeconds, setStatusSeconds] = useState(STATUS_SECONDS[0]);
  useEffect(() => {
    const saved = Number(localStorage.getItem(STATUS_KEY));
    if (STATUS_SECONDS.includes(saved)) setStatusSeconds(saved);
  }, []);
  const [isDiagnosticsModalOpen, setIsDiagnosticsModalOpen] = useState(false);
  const [isNewTaskModalOpen, setIsNewTaskModalOpen] = useState(false);

  // Live telemetry state
  const [cpuUsage, setCpuUsage] = useState(0);
  const [telemetryAvailable, setTelemetryAvailable] = useState(false);
  const [memoryUsage, setMemoryUsage] = useState(0);
  const [gpuUsage, setGpuUsage] = useState(0);
  const [vramUsage, setVramUsage] = useState(0);
  const [gpuTemp, setGpuTemp] = useState(0);
  const [uptimeStr, setUptimeStr] = useState('--');
  const [ramDetails, setRamDetails] = useState<{ used: number; total: number } | null>(null);
  const [vramDetails, setVramDetails] = useState<{ used: number; total: number } | null>(null);
  // A PC without an NVIDIA card reports zero for everything about it.
  const gpuAvailable = telemetryAvailable && ((vramDetails?.total ?? 0) > 0 || gpuTemp > 0);

  // Country-Aware Global News Monitoring
  const {
    articles: globalArticles,
    filteredArticles: filteredNewsArticlesRaw,
    countryHighlights,
    countryLinks,
    selectedCountryCode,
    selectCountry,
    selectedCategory,
    selectCategory,
    isLoading: isLoadingNews,
    isRateLimited: isNewsRateLimited,
    isStale: isNewsStale,
    newArticlesCount,
    refreshNews,
    activeMarkers,
  } = useNewsMonitoring({ accountCreatedAt: user?.createdAt, enabled: !authLoading });

  // Per-user read / deleted article preferences (localStorage only, never server cache)
  const {
    readIds,
    deletedIds,
    bookmarkedRecords,
    bookmarkedIds,
    markRead,
    markUnread,
    deleteArticle,
    restoreArticle,
    toggleBookmark,
  } = useNewsUserPrefs(user?.id);

  // Filter deleted articles out of the News Feed card view
  const filteredNewsArticles = filteredNewsArticlesRaw.filter(
    (a) => !deletedIds.has(a.id)
  );

  // Native Tauri Hardware Telemetry (CPU, RAM, GPU & Uptime)
  useEffect(() => {
    let timer: NodeJS.Timeout | null = null;

    async function fetchNativeHardwareMetrics() {
      if (typeof window === 'undefined') return;

      const isTauriEnv =
        '__TAURI__' in window ||
        '__TAURI_IPC__' in window ||
        '__TAURI_METADATA__' in window;

      if (!isTauriEnv) return;

      try {
        let invokeFn: ((cmd: string, args?: Record<string, unknown>) => Promise<any>) | null = null;
        const w = window as any;

        if (w.__TAURI__ && typeof w.__TAURI__.invoke === 'function') {
          invokeFn = w.__TAURI__.invoke;
        } else {
          try {
            const { invoke } = await import('@tauri-apps/api/tauri');
            invokeFn = invoke;
          } catch {
            // dynamic import fallback ignored
          }
        }

        if (typeof invokeFn === 'function') {
          const data = await invokeFn('get_system_metrics');
          if (data && typeof data === 'object') {
            setTelemetryAvailable(true);
            if (typeof data.cpu_percent === 'number' && !isNaN(data.cpu_percent)) {
              setCpuUsage(Math.min(100, Math.max(0, Math.round(data.cpu_percent))));
            }
            if (typeof data.memory_percent === 'number' && !isNaN(data.memory_percent)) {
              setMemoryUsage(Math.min(100, Math.max(0, Math.round(data.memory_percent))));
            }
            if (typeof data.uptime_str === 'string' && data.uptime_str.length > 0) {
              setUptimeStr(data.uptime_str);
            }
            if (typeof data.used_ram_gb === 'number' && typeof data.total_ram_gb === 'number') {
              setRamDetails({
                used: Number(data.used_ram_gb.toFixed(1)),
                total: Number(data.total_ram_gb.toFixed(1)),
              });
            }
            if (typeof data.vram_used_gb === 'number' && typeof data.vram_total_gb === 'number') {
              setVramDetails({
                used: Number(data.vram_used_gb.toFixed(1)),
                total: Number(data.vram_total_gb.toFixed(1)),
              });
            }
            if (typeof data.gpu_percent === 'number' && !isNaN(data.gpu_percent)) {
              setGpuUsage(Math.min(100, Math.max(0, Math.round(data.gpu_percent))));
            }
            if (typeof data.vram_percent === 'number' && !isNaN(data.vram_percent)) {
              setVramUsage(Math.min(100, Math.max(0, Math.round(data.vram_percent))));
            }
            if (typeof data.gpu_temp_celsius === 'number' && !isNaN(data.gpu_temp_celsius)) {
              setGpuTemp(Math.round(data.gpu_temp_celsius));
            }
          }
        }
      } catch (err) {
        setTelemetryAvailable(false);
        console.warn('[Tauri Telemetry] Native hardware metric error:', err);
      }
    }

    fetchNativeHardwareMetrics();
    timer = setInterval(fetchNativeHardwareMetrics, statusSeconds * 1000);

    return () => {
      if (timer) clearInterval(timer);
    };
  }, [statusSeconds]);

  // The account menu on other pages opens the bell this way.
  useEffect(() => {
    if (searchParams.get('panel') !== 'notifications') return;
    setNotificationsModalTab('notifications');
    setIsNotificationsModalOpen(true);
    router.replace('/');
  }, [router, searchParams]);

  // Sync tab with URL query parameter
  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam) {
      const lower = tabParam.toLowerCase();
      if (lower === 'agents') {
        setActiveNavTab('Agents');
        setActiveSidebarIndex(1);
      } else if (lower === 'tasks') {
        setActiveNavTab('Tasks');
        setActiveSidebarIndex(2);
      } else if (lower === 'analysis') {
        setActiveNavTab('Analysis');
        setActiveSidebarIndex(3);
      } else if (lower === 'code' || lower === 'code-assistant') {
        setActiveNavTab('Code');
        setActiveSidebarIndex(4);
      } else if (lower === 'settings') {
        setActiveNavTab('Settings');
        setActiveSidebarIndex(5);
      } else if (lower === 'dashboard') {
        setActiveNavTab('Dashboard');
        setActiveSidebarIndex(0);
      }
    }
  }, [searchParams]);

  const bell = useNotifications();

  // Load persistent tasks & agents on mount
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [agentRecords, setAgents] = useState<Agent[]>([]);
  const agents = useTeamAgents(agentRecords);
  const taskRuns = useTaskRuns();

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    setTasks(getStoredTasks());
    void getTasks().then((rows) => {
      if (!cancelled) setTasks(rows);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [authLoading, user?.id]);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    setAgents(getStoredAgents());
    void getAgents().then((rows) => {
      if (!cancelled) setAgents(rows);
    }).catch(() => { if (!cancelled) setAgents([]); });
    return () => { cancelled = true; };
  }, [authLoading, user?.id]);

  // Listen for agent updates across services & modals
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleAgentsSync = () => {
      setAgents(getStoredAgents());
    };
    const handleTasksSync = () => setTasks(getStoredTasks());
    window.addEventListener('susi-agents-updated', handleAgentsSync);
    window.addEventListener('susi-tasks-updated', handleTasksSync);
    return () => {
      window.removeEventListener('susi-agents-updated', handleAgentsSync);
      window.removeEventListener('susi-tasks-updated', handleTasksSync);
    };
  }, []);

  function getConsoleTimestamp() {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `[${hh}:${mm}:${ss}]`;
  }

  // Console State with timestamped records
  const [consoleLogs, setConsoleLogs] = useState<string[]>([]);
  const [activePcTask, setActivePcTask] = useState<PcTaskEvent | null>(null);
  const songReplyDeadline = useRef(0);
  const [pcQueue] = useState(() => new PcControlQueue({
    validateStep: (step) => { parseNativePcAction(step.label); },
    execute: (step, signal) => executeNativePcAction(step.label, signal),
    canRetry: (step) => /^(?:inspect window|read file|read clipboard)\b/i.test(step.label),
    async readPermissions(signal) {
      if (!isNativeDesktop()) throw new Error('PC Control is available in the SUSI Windows app.');
      const response = await fetchWithDesktopAuth('/api/desktop/setup?permissions=1', {
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      });
      if (!response.ok) throw new Error('Could not read PC Control permissions. Open Desktop Setup and try again.');
      const { permissions } = await response.json() as { permissions: DesktopPermissions };
      if (!permissions) throw new Error('PC Control permissions are unavailable.');
      return permissions;
    },
  }));
  useEffect(() => {
    const unsubscribe = pcQueue.subscribe((event) => {
      const log = formatPcTaskLog(getConsoleTimestamp(), event);
      setConsoleLogs((logs) => [...logs, log]);
      if (event.command.source === 'voice' && !event.command.awaited && (event.state === 'Finished' || event.state === 'Failed')) {
        window.dispatchEvent(new CustomEvent('susi-pc-voice-result', { detail: {
          message: event.state === 'Failed' ? `PC action failed: ${event.message}` : event.message || 'PC request processed.',
        } }));
      }
      if (event.state !== 'Received') {
        setActivePcTask(isTerminalPcState(event.state) ? null : event);
      }
    });
    return () => {
      unsubscribe();
      pcQueue.cancelAll();
    };
  }, [pcQueue]);

  const submitPcCommand = (command: PcCommand, recognized = isPcCommand(command.text)) => {
    const text = normalizePcCommand(command.text);
    const speed = scrollSpeedChange(text);
    if (speed) return pcQueue.changeScrollSpeed(speed, command.source) ? true : 'Pehle continuous scrolling start karo.';
    if (command.planText) {
      pcQueue.submit(command);
      return true;
    }
    if (/^(?:stop|cancel|stop all|cancel all|ruk jao|ruko|रुक जाओ|रुको)[.!?।]?$/iu.test(text)) {
      songReplyDeadline.current = 0;
      pcQueue.cancelAll();
      return 'Theek hai, PC tasks rok diye.';
    }
    const song = chromeSongRequest(command.text);
    if (song) {
      if (!song.query) {
        songReplyDeadline.current = Date.now() + 60_000;
        return 'Kaunsa gaana chalaun?';
      }
      songReplyDeadline.current = 0;
      pcQueue.submit({ ...command, planText: chromeSongCommand(song.query) });
      return true;
    }
    if (command.source === 'voice') {
      const opening = /^(?:please\s+)?((?:open|launch)\s+.+?)\s+(?:and then|and|then|&)\s+play\b/iu.exec(text)?.[1];
      if (opening) {
        try {
          parseNativePcAction(opening);
        } catch {
          return 'Browser ka naam clear nahi suna. Dobara batao kaunsa browser kholun aur kaunsa gaana chalaun.';
        }
      }
    }
    if (songReplyDeadline.current > Date.now()) {
      songReplyDeadline.current = 0;
      if (/^(?:stop|cancel|never mind|rehne do|रहने दो)[.!?।]?$/iu.test(text)) return 'Theek hai, cancel kar diya.';
      const namedSong = chromeSongRequest(`open Chrome and ${text}`);
      if (namedSong && !namedSong.query) {
        songReplyDeadline.current = Date.now() + 60_000;
        return 'Kaunsa gaana chalaun?';
      }
      const query = namedSong?.query || (!recognized && !/^(?:help|status|agents|tasks|ping)$/i.test(text)
        ? text.replace(/[.!?।]+$/u, '') : '');
      if (query) {
        pcQueue.submit({ ...command, planText: chromeSongCommand(query) });
        return true;
      }
    }
    if (/^(?:stop scrolling|scrolling band karo|स्क्रॉल बंद करो)[.!?]?$/iu.test(text)) {
      if (!pcQueue.stopCurrent()) {
        setConsoleLogs((logs) => [...logs, `${getConsoleTimestamp()} [PC Control] No active task to stop.`]);
      }
      return 'Scrolling rokne ki request bhej di.';
    }
    if (!recognized) return false;
    pcQueue.submit(command);
    return true;
  };
  useEffect(() => {
    const change = (event: Event) => {
      pcQueue.resetContext();
      songReplyDeadline.current = 0;
      const history = (event as CustomEvent<{ history: Array<{ role: string; content: string }> }>).detail.history;
      setConsoleLogs(history.map((message) => `[${message.role === 'assistant' ? 'SUSI' : 'USER'}] ${message.content}`));
    };
    window.addEventListener('susi-conversation-changed', change);
    return () => window.removeEventListener('susi-conversation-changed', change);
  }, [pcQueue]);

  const [commandInput, setCommandInput] = useState('');
  const [commandHistory, setCommandHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);

  // Task Queue State
  const [taskFilter, setTaskFilter] = useState<'All' | 'Active' | 'Done'>('All');

  // New Task Form State
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDetails, setNewTaskDetails] = useState('');
  const [newTaskAgent, setNewTaskAgent] = useState<TaskItem['assignedAgent']>('SUSI');
  const [savingNewTask, setSavingNewTask] = useState(false);
  const [newTaskPriority, setNewTaskPriority] = useState<'High' | 'Critical' | 'Medium' | 'Low'>('High');

  // News Feed Logs State
  const [newsLogs, setNewsLogs] = useState<{ id: number; text: string; time: string; dot: string }[]>([]);

  // Handle Tab Navigation Click with URL synchronization
  const handleNavClick = (tab: string) => {
    setActiveNavTab(tab);
    let tabSlug = 'dashboard';
    if (tab === 'Dashboard') {
      setActiveSidebarIndex(0);
      tabSlug = 'dashboard';
    } else if (tab === 'Agents') {
      setActiveSidebarIndex(1);
      tabSlug = 'agents';
    } else if (tab === 'Tasks') {
      setActiveSidebarIndex(2);
      tabSlug = 'tasks';
    } else if (tab === 'Analysis') {
      setActiveSidebarIndex(3);
      tabSlug = 'analysis';
    } else if (tab === 'Code') {
      setActiveSidebarIndex(4);
      tabSlug = 'code-assistant';
    } else if (tab === 'Settings') {
      setActiveSidebarIndex(5);
      tabSlug = 'settings';
    }

    if (typeof window !== 'undefined') {
      const newUrl = tabSlug === 'dashboard' ? window.location.pathname : `${window.location.pathname}?tab=${tabSlug}`;
      window.history.replaceState(null, '', newUrl);
    }
  };

  // Listen for Voice Assistant Tab Navigation events & AI Mode changes
  useEffect(() => {
    const handleVoiceNav = (e: any) => {
      const target = (e.detail?.tab || '').toLowerCase();
      if (target === 'code' || target === 'code-assistant') handleNavClick('Code');
      else if (target === 'tasks') handleNavClick('Tasks');
      else if (target === 'agents') handleNavClick('Agents');
      else if (target === 'analysis' || target === 'telemetry') handleNavClick('Analysis');
      else if (target === 'settings') handleNavClick('Settings');
      else if (target === 'dashboard') handleNavClick('Dashboard');
    };

    const handleModeSync = (e: any) => {
      const mode = e.detail?.mode;
      if (mode === 'online' || mode === 'offline' || mode === 'auto') {
        setGlobalAiMode(mode);
        localStorage.setItem(`susi-ai-default-mode:${user?.id ?? 'guest'}`, mode);
      }
    };

    const handleGivenTask = (event: Event) => {
      const { title, problem } = (event as CustomEvent<{ title: string; problem?: string }>).detail;
      if (problem) warning('Task saved, but not started', problem);
      else success('Task started', title);
    };

    window.addEventListener('dashboard-navigate-tab', handleVoiceNav);
    window.addEventListener('dashboard-set-ai-mode', handleModeSync);
    window.addEventListener('dashboard-task-given', handleGivenTask);
    return () => {
      window.removeEventListener('dashboard-navigate-tab', handleVoiceNav);
      window.removeEventListener('dashboard-set-ai-mode', handleModeSync);
      window.removeEventListener('dashboard-task-given', handleGivenTask);
    };
  }, [user?.id, success, warning]);

  const toggleGlobalAiMode = () => {
    const next = globalAiMode === 'auto' ? 'offline' : globalAiMode === 'offline' ? 'online' : 'auto';
    setGlobalAiMode(next);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('dashboard-set-ai-mode', { detail: { mode: next } })
      );
    }
    if (next === 'offline') {
      info('Offline mode selected', 'Voice answers use local Ollama when it is available.');
    } else if (next === 'online') {
      info('Online mode selected', 'Voice answers use a connected cloud provider.');
    } else {
      info('Auto mode selected', 'SUSI can use an available cloud or local AI provider.');
    }
  };

  const voice = useVoiceAssistant({
    mode: globalAiMode,
    onConsoleLine(speaker, text) {
      sessions.append(speaker === 'USER' ? 'user' : 'assistant', text);
      setConsoleLogs((logs) => [...logs, `${getConsoleTimestamp()} [VOICE: ${speaker}] ${text}`]);
    },
    onOpenPage: (page) => window.dispatchEvent(new CustomEvent('dashboard-navigate-tab', { detail: { tab: page } })),
    onPcCommand: (text, recognized, planText) => submitPcCommand({ source: 'voice', text, planText }, recognized),
    async runPcSteps(text, steps, onWaiting) {
      const { state, message } = await pcQueue.submitAndWait({ source: 'voice', text, steps }, (event) => {
        if (event.state === 'WaitingApproval') onWaiting(event.message ?? 'the next step');
      });
      return { done: state === 'Finished', message: message ?? (state === 'Stopped' ? 'It was stopped.' : '') };
    },
    stopPc: () => pcQueue.cancelAll(),
  });

  // Handle Sidebar Navigation Click
  const handleSidebarClick = (index: number) => {
    setActiveSidebarIndex(index);
    if (index === 0) {
      handleNavClick('Dashboard');
    } else if (index === 1) {
      handleNavClick('Agents');
    } else if (index === 2) {
      handleNavClick('Tasks');
    } else if (index === 3) {
      handleNavClick('Analysis');
    } else if (index === 4) {
      handleNavClick('Code');
    } else if (index === 5) {
      handleNavClick('Settings');
    }
  };

  // Task Actions
  const handleCompleteTask = async (id: string) => {
    const task = tasks.find((item) => item.id === id);
    if (!task) return;
    const run = taskRuns.get(id);
    if (run && !isFinished(run.status)) {
      openTeamTask(id);
      info('The team is still working on this task', 'Stop it first if it should end here.');
      return;
    }
    try {
      const updated = await apiToggleTask(id);
      if (!updated) throw new Error('The task is no longer in this queue.');
      const action = updated.completed ? 'Completed' : 'Reopened';
      info(`Task ${action.toLowerCase()}`, task.title);
      setConsoleLogs((current) => [...current, `${getConsoleTimestamp()} [TASK] ${action}: "${task.title}"`]);
    } catch (error) {
      toastError('Task status could not be changed', error instanceof Error ? error.message : 'Try again.');
    }
  };

  const handleBoostTask = async (id: string) => {
    const task = tasks.find((item) => item.id === id);
    if (!task || task.completed || task.priority === 'Critical') return;

    const priorities = ['Low', 'Medium', 'High', 'Critical'] as const;
    const priority = priorities[priorities.indexOf(task.priority) + 1];
    try {
      const updated = await apiUpdateTask(id, { priority });
      if (!updated) throw new Error('The task could not be updated.');
      setTasks((current) => current.map((item) => item.id === id ? { ...item, priority: updated.priority } : item));
      info('Task priority increased', `"${task.title}" is now ${priority} priority.`);
      setConsoleLogs((current) => [...current, `${getConsoleTimestamp()} [TASK] "${task.title}" priority changed to ${priority}.`]);
    } catch (error) {
      toastError('Task priority could not be changed', error instanceof Error ? error.message : 'Try again.');
    }
  };

  const handleDeleteTask = async (id: string) => {
    const title = tasks.find((task) => task.id === id)?.title || id;
    const run = taskRuns.get(id);
    if (run && (run.fileVersion > 0 || run.status === 'completed' || !isFinished(run.status))) {
      // The files or the answer would be gone too, so its window asks first.
      openTeamTask(id);
      if (isFinished(run.status)) info('This task holds work of the team', 'Use Delete in its window to remove the task and its result.');
      else info('The team is still working on this task', 'Stop it in its window first. Then you can delete it there.');
      return;
    }
    try {
      await removeTeamTask(id);
      if (!await apiDeleteTask(id)) throw new Error('The task is no longer in this queue.');
      info('Task removed', title);
      setConsoleLogs((current) => [...current, `${getConsoleTimestamp()} [TASK] Removed: "${title}"`]);
    } catch (error) {
      toastError('Task could not be removed', error instanceof Error ? error.message : 'Try again.');
    }
  };

  /** Gives a task to the agents. If it cannot be started, it is still kept in the list. */
  const dispatchTask = async (task: { title?: string; request: string; agent: TaskItem['assignedAgent']; priority: TaskItem['priority'] }): Promise<string> => {
    const { request, agent, priority } = task;
    const title = task.title ?? titleFromPrompt(request);
    try {
      await startTeamTask({ title: task.title, prompt: request, agent: isTeamAgentId(agent) ? agent : 'SUSI', priority, category: 'Operations' });
      success('Task started', title);
      return `${agent === 'SUSI' ? 'The team' : agent} started "${title}". Its progress is on the Tasks page and in Agent Town.`;
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Try again.';
      await apiCreateTask({ title, description: taskDescription({ title, prompt: request }), assignedAgent: agent, priority, category: 'Operations', userId: user?.id });
      warning('Task saved, but not started', reason);
      return `Saved "${title}", but it was not started: ${reason}`;
    }
  };

  // Handle Terminal Commands Execution
  const executeCommand = (cmd: string) => {
    const sessionVersion = sessions.captureVersion();
    sessions.append('user', cmd);
    // "A player with play and pause" in a task for the agents is not a command for this PC.
    const asked = parseSpokenTask(cmd);
    const pcResult = !asked && submitPcCommand({ source: 'typed', text: cmd });
    if (pcResult) {
      if (typeof pcResult === 'string') {
        const timestamp = getConsoleTimestamp();
        setConsoleLogs((logs) => [...logs, `${timestamp} [COMMAND] ${cmd}`, `${timestamp} [SUSI] ${pcResult}`]);
      }
      return;
    }
    const ts = getConsoleTimestamp();
    const lower = cmd.toLowerCase().trim();
    let reply: string;

    if (lower === 'help') {
      reply = `${ts} [RESULT] Available commands: status, agents, tasks, ping, help. Give the agents work with “LEX ko task do, ek calculator banao”. Try “play Tum Hi Ho on YouTube then song volume down then seek forward 10 seconds” or “open folder Projects then keep scrolling down”.`;
    } else if (lower === 'status') {
      reply = `${ts} [RESULT] ${agents.length} agent records loaded.`;
    } else if (lower === 'agents') {
      reply = `${ts} [RESULT] ${agents.map((agent) => `${agent.name} (${agent.status})`).join(', ') || 'No agent status available.'}`;
      handleNavClick('Agents');
    } else if (lower === 'tasks') {
      reply = `${ts} [RESULT] There are ${tasks.length} tasks in the queue.`;
      handleNavClick('Tasks');
    } else if (asked && !asked.text) {
      reply = `${ts} [RESULT] What should be done? For example: LEX ko task do, ek calculator banao.`;
    } else if (asked) {
      reply = `${ts} [TASK] Giving it to ${asked.agent === 'SUSI' ? 'the team' : asked.agent}…`;
      void dispatchTask({ request: asked.text, agent: asked.agent, priority: 'High' })
        .then((result) => setConsoleLogs((previous) => [...previous, `${getConsoleTimestamp()} [TASK] ${result}`]))
        .catch((error: unknown) => {
          const reason = error instanceof Error ? error.message : 'Could not save the task.';
          toastError('Task was not saved', reason);
          setConsoleLogs((previous) => [...previous, `${getConsoleTimestamp()} [ERROR] ${reason}`]);
        });
    } else if (lower === 'ping') {
      reply = `${ts} [RESULT] Console is responding.`;
    } else if (lower === 'analytics' || lower === 'telemetry') {
      setIsAnalyticsModalOpen(true);
      reply = `${ts} [RESULT] Opened the numbers of this PC.`;
    } else if (lower === 'memory' || lower === 'rag') {
      setIsMemoryModalOpen(true);
      reply = `${ts} [RESULT] Opened the memory of the agents.`;
    } else if (lower === 'diagnostics') {
      setIsDiagnosticsModalOpen(true);
      reply = `${ts} [RESULT] Started the checks.`;
    } else {
      setConsoleLogs((lines) => [...lines, `${ts} [COMMAND] ${cmd}`]);
      const logReply = (tag: string, message: string) =>
        setConsoleLogs((lines) => [...lines, `${getConsoleTimestamp()} [${tag}] ${message}`]);
      void requestAiText(cmd.trim(), getStoredSelectedModel(), globalAiMode, 'chat')
        .then((answer) => { sessions.append('assistant', answer, sessionVersion); logReply('SUSI', answer); })
        .catch((error: unknown) => logReply('ERROR', error instanceof Error ? error.message : 'The AI request failed.'));
      return;
    }

    setConsoleLogs((prev) => [...prev, `${ts} [COMMAND] ${cmd}`, reply]);
  };

  const handleCreateTask = async (start: boolean) => {
    const title = newTaskTitle.trim();
    const details = newTaskDetails.trim() || undefined;
    if (!title || savingNewTask) return;
    setSavingNewTask(true);
    try {
      if (start) {
        await dispatchTask({ title, request: details ? `${title}\n\n${details}` : title, agent: newTaskAgent, priority: newTaskPriority });
      } else {
        await apiCreateTask({
          title,
          description: details,
          assignedAgent: newTaskAgent,
          priority: newTaskPriority,
          category: 'Operations',
          userId: user?.id,
        });
        success('Task saved', `${title}. Press Start in the task list when the agents should begin.`);
      }
      setNewTaskTitle('');
      setNewTaskDetails('');
      setIsNewTaskModalOpen(false);
    } catch (error) {
      toastError('Task was not saved', error instanceof Error ? error.message : 'Unable to save the task.');
    } finally {
      setSavingNewTask(false);
    }
  };

  const filteredTasks = tasks.filter((t) => {
    if (taskFilter === 'Active') return t.progress < 100 && !t.completed;
    if (taskFilter === 'Done') return t.progress >= 100 || t.completed;
    return true;
  });

  return (
    <div className="min-h-screen w-full bg-[#FDFBF7] text-stone-800 flex flex-col font-sans antialiased selection:bg-amber-200">
      {/* ========================================================================= */}
      {/* 1. TOP NAVBAR (Sticky, Glassmorphic)                                       */}
      {/* ========================================================================= */}
      <header className="sticky top-0 z-40 h-16 w-full bg-white/70 backdrop-blur-md border-b border-stone-100 px-4 lg:px-6 flex items-center justify-between transition-colors shadow-2xs">
        {/* Left: Logo with Orange Star Icon */}
        <div
          onClick={() => setActiveNavTab('Dashboard')}
          className="flex items-center gap-3 cursor-pointer group select-none"
        >
          <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-amber-500 shadow-sm text-white font-bold group-hover:scale-105 transition-transform">
            <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current text-white">
              <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" />
            </svg>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-stone-900 tracking-tight text-base lg:text-lg">
                SUSI AI
              </span>
              <span className="hidden sm:inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100/70 text-amber-800 border border-amber-200/60">
                v{process.env.NEXT_PUBLIC_APP_VERSION}
              </span>
            </div>
            <p className="hidden sm:block text-[10px] font-medium text-stone-500 uppercase tracking-wider">
              Autonomous Workforce
            </p>
          </div>
        </div>

        {/* Center: Desktop Navigation Tabs */}
        <nav className="hidden md:flex items-center gap-1 bg-stone-100/80 p-1 rounded-xl border border-stone-200/50">
          {['Dashboard', 'Agents', 'Tasks', 'Analysis', 'Code', 'Settings'].map((tab) => {
            const isActive = activeNavTab === tab;
            return (
              <button
                key={tab}
                onClick={() => handleNavClick(tab)}
                className={`px-4 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${isActive
                  ? 'bg-white text-stone-900 shadow-xs border border-stone-200/70'
                  : 'text-stone-500 hover:text-stone-800 hover:bg-white/40'
                  }`}
              >
                {tab}
              </button>
            );
          })}
        </nav>

        {/* Right: AI Mode Toggle, Fleet Active Badge, Notifications, Avatar */}
        <div className="flex items-center gap-2 sm:gap-2.5">
          {/* AI Mode Selector: Online Cloud vs Offline Local Engine */}
          <button
            onClick={toggleGlobalAiMode}
            title={`AI mode: ${globalAiMode}. Click to cycle Auto, Offline, and Online.`}
            className={`flex items-center gap-2 px-3 py-1 rounded-full border text-xs font-bold transition-all cursor-pointer shadow-xs active:scale-95 ${
              globalAiMode === 'offline'
                ? 'bg-amber-50 hover:bg-amber-100/80 text-amber-900 border-amber-300'
                : 'bg-emerald-50 hover:bg-emerald-100/80 text-emerald-900 border-emerald-300'
            }`}
          >
            {globalAiMode === 'offline' ? (
              <>
                <WifiOff className="w-3.5 h-3.5 text-amber-600" />
                <div className="flex flex-col text-left leading-none">
                  <span className="text-[10.5px] font-extrabold text-amber-900 flex items-center gap-1">
                    OFFLINE
                  </span>
                  <span className="text-[8.5px] font-semibold text-amber-600">Local Engine</span>
                </div>
              </>
            ) : (
              <>
                <Cloud className="w-3.5 h-3.5 text-emerald-600" />
                <div className="flex flex-col text-left leading-none">
                  <span className="text-[10.5px] font-extrabold text-emerald-900 flex items-center gap-1">
                    {globalAiMode === 'online' ? 'ONLINE AI' : 'AUTO AI'}
                  </span>
                  <span className="text-[8.5px] font-semibold text-emerald-600">{globalAiMode === 'online' ? 'Cloud' : 'Cloud or local'}</span>
                </div>
              </>
            )}
          </button>

          {/* Fleet Active Pulsing Badge - Clickable for Diagnostics */}
          <button
            onClick={() => { setSessionsOpen(true); void sessions.refresh(); }}
            title="Open your conversation sessions"
            className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-50 hover:bg-emerald-100/70 border border-emerald-200/80 text-emerald-800 text-xs font-medium shadow-xs transition-all cursor-pointer active:scale-95"
          >
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
            </span>
            <span className="font-bold text-[11px]">My Sessions</span>
          </button>

          {activeNavTab !== 'Dashboard' && <VoiceButton voice={voice} />}

          {/* Notifications Bell */}
          <button
            onClick={() => {
              setNotificationsModalTab('notifications');
              setIsNotificationsModalOpen(true);
            }}
            title={bell.unread ? `Notifications: ${bell.unread} unread` : 'Notifications'}
            className="w-8 h-8 rounded-xl bg-stone-100/80 hover:bg-stone-200 border border-stone-200/60 flex items-center justify-center text-stone-600 transition-all relative cursor-pointer"
          >
            <Bell className="w-4 h-4" />
            {bell.unread > 0 && <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-amber-500" />}
          </button>

          {/* User Profile Avatar - Clickable Dropdown */}
          <UserDropdown
            onOpenNotifications={() => {
              setNotificationsModalTab('notifications');
              setIsNotificationsModalOpen(true);
            }}
          />

          {/* Mobile Hamburger Menu Toggle */}
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden p-2 rounded-xl text-stone-600 hover:text-stone-900 hover:bg-stone-100 transition-colors cursor-pointer"
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* Mobile Slide-out Menu */}
      {mobileMenuOpen && (
        <div className="md:hidden bg-white border-b border-stone-200 p-4 space-y-2 animate-in slide-in-from-top duration-200 z-30">
          {['Dashboard', 'Agents', 'Tasks', 'Analysis', 'Code', 'Settings'].map((tab) => (
            <button
              key={tab}
              onClick={() => {
                handleNavClick(tab);
                setMobileMenuOpen(false);
              }}
              className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold ${activeNavTab === tab ? 'bg-amber-50 text-amber-900' : 'text-stone-600'
                }`}
            >
              {tab}
            </button>
          ))}
        </div>
      )}

      {/* ========================================================================= */}
      {/* 2. MAIN BODY (Left Sidebar & Responsive Grid)                             */}
      {/* ========================================================================= */}
      <div className="flex flex-1 w-full min-h-0">
        {/* Left Sidebar */}
        <aside className="hidden md:flex w-16 flex-col items-center justify-between border-r border-stone-100 bg-white py-5 shrink-0 select-none">
          <div className="flex flex-col items-center gap-4 w-full">
            {[
              { icon: LayoutDashboard, label: 'Dashboard' },
              { icon: Users, label: 'Workforce Agents' },
              { icon: CheckSquare, label: 'Task Queue' },
              { icon: BarChart3, label: 'Analysis' },
              { icon: Code2, label: 'Code Assistant' },
              { icon: Settings, label: 'Settings' },
            ].map((item, idx) => {
              const Icon = item.icon;
              const isActive = activeSidebarIndex === idx;
              return (
                <button
                  key={idx}
                  onClick={() => handleSidebarClick(idx)}
                  title={item.label}
                  className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all cursor-pointer ${isActive
                    ? 'bg-amber-50 text-amber-800 border border-amber-200 shadow-xs'
                    : 'text-stone-400 hover:text-stone-700 hover:bg-stone-50'
                    }`}
                >
                  <Icon className="w-5 h-5" />
                </button>
              );
            })}
          </div>

          <div className="text-[10px] font-mono font-bold text-stone-300">
            AGY
          </div>
        </aside>

        {/* Dashboard Content Container */}
        <main className="flex-1 overflow-y-auto p-4 lg:p-6 w-full">
          {activeNavTab === 'Agents' ? (
            <div className="w-full max-w-[1600px] mx-auto">
              <WorkforceAgentsView
                agents={agents}
                tasks={tasks}
                onSelectAgent={(agent) => setSelectedAgent(agent)}
                onDispatchTaskToAgent={(agentId) => {
                  setNewTaskAgent(agentId.toUpperCase() as any);
                  setIsNewTaskModalOpen(true);
                }}
                onBoostTask={handleBoostTask}
                onCompleteTask={handleCompleteTask}
                onNavigateToTown={() => {
                  setActiveNavTab('Dashboard');
                  setActiveSidebarIndex(0);
                }}
              />
            </div>
          ) : activeNavTab === 'Tasks' ? (
            <div className="w-full max-w-[1600px] mx-auto">
              <TaskQueueView
                tasks={tasks as any}
                agents={agents}
                onCompleteTask={handleCompleteTask}
                onBoostTask={handleBoostTask}
                onDeleteTask={handleDeleteTask}
                onTaskUpdated={(updated) => {
                  setTasks((current) => current.map((task) => task.id === updated.id
                    ? { ...task, progress: updated.progress, completed: updated.completed }
                    : task));
                }}
                onOpenCreateTask={() => setIsNewTaskModalOpen(true)}
                onNavigateToAgents={() => {
                  setActiveNavTab('Agents');
                  setActiveSidebarIndex(1);
                }}
              />
            </div>
          ) : activeNavTab === 'Analysis' ? (
            <div className="w-full max-w-[1600px] mx-auto">
              <AnalysisView
                onNavigateToDashboard={() => {
                  setActiveNavTab('Dashboard');
                  setActiveSidebarIndex(0);
                }}
                onNavigateToTasks={() => {
                  setActiveNavTab('Tasks');
                  setActiveSidebarIndex(2);
                }}
                onNavigateToAgents={() => {
                  setActiveNavTab('Agents');
                  setActiveSidebarIndex(1);
                }}
              />
            </div>
          ) : activeNavTab === 'Code' ? (
            <div className="w-full max-w-[1600px] mx-auto">
              <CodeStudioView mode={globalAiMode} />
            </div>
          ) : activeNavTab === 'Settings' ? (
            <div className="w-full max-w-[1600px] mx-auto">
              <SettingsView
                onOpenSystemPreferences={() => setIsSettingsModalOpen(true)}
                onNavigateToDashboard={() => {
                  setActiveNavTab('Dashboard');
                  setActiveSidebarIndex(0);
                }}
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-4 lg:gap-6 w-full max-w-[1600px] mx-auto">
              {/* =================================================================== */}
              {/* COLUMN 1 (lg:col-span-3)                                            */}
              {/* =================================================================== */}
              <div className="lg:col-span-3 flex flex-col gap-4 w-full">
                {/* SYSTEM STATUS CARD */}
                <div className="bg-white border border-stone-100 rounded-2xl shadow-[0_4px_24px_rgba(0,0,0,0.03)] p-4 flex flex-col justify-between">
                  <div className="flex items-center justify-between pb-2 border-b border-stone-100">
                    <div className="flex items-center gap-2">
                      <Activity className="w-4 h-4 text-amber-500" />
                      <h2 className="text-xs font-bold text-stone-800 uppercase tracking-wider">
                        System Status
                      </h2>
                    </div>
                    <button
                      onClick={() => setIsAnalyticsModalOpen(true)}
                      title="Click for full telemetry"
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border transition-colors flex items-center gap-1 ${telemetryAvailable ? 'text-emerald-600 bg-emerald-50 border-emerald-200' : 'text-stone-500 bg-stone-50 border-stone-200'}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${telemetryAvailable ? 'bg-emerald-500 animate-pulse' : 'bg-stone-400'}`} />
                      {telemetryAvailable ? 'Live' : 'Unavailable'}
                    </button>
                  </div>

                  <div className="space-y-2.5 my-2">
                    {/* Uptime */}
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-stone-500 font-medium flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-stone-400" /> Uptime
                      </span>
                      <span className="font-bold text-stone-800 font-mono">{uptimeStr}</span>
                    </div>

                    {/* CPU Usage */}
                    <div
                      onClick={() => setIsAnalyticsModalOpen(true)}
                      className="cursor-pointer group"
                      title="Click to inspect compute cores"
                    >
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="text-stone-500 group-hover:text-amber-800 font-medium flex items-center gap-1.5 transition-colors">
                          <Cpu className="w-3.5 h-3.5 text-stone-400" /> CPU Usage
                        </span>
                        <span className="font-bold text-stone-800 font-mono">{telemetryAvailable ? `${cpuUsage}%` : '—'}</span>
                      </div>
                      <div className="w-full h-1.5 bg-stone-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-amber-500 rounded-full transition-all duration-700"
                          style={{ width: `${cpuUsage}%` }}
                        />
                      </div>
                    </div>

                    {/* Memory Usage */}
                    <div
                      onClick={() => setIsAnalyticsModalOpen(true)}
                      className="cursor-pointer group"
                      title="Click to inspect memory shards"
                    >
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="text-stone-500 group-hover:text-amber-800 font-medium flex items-center gap-1.5 transition-colors">
                          <Radio className="w-3.5 h-3.5 text-stone-400" /> Memory Usage
                        </span>
                        <span className="font-bold text-stone-800 font-mono">{telemetryAvailable ? `${memoryUsage}%` : '—'}</span>
                      </div>
                      <div className="w-full h-1.5 bg-stone-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-amber-600 rounded-full transition-all duration-700"
                          style={{ width: `${memoryUsage}%` }}
                        />
                      </div>
                    </div>

                    {/* GPU Usage */}
                    <div
                      onClick={() => setIsAnalyticsModalOpen(true)}
                      className="cursor-pointer group"
                      title="Click to inspect GPU accelerator"
                    >
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="text-stone-500 group-hover:text-purple-800 font-medium flex items-center gap-1.5 transition-colors">
                          <Zap className="w-3.5 h-3.5 text-purple-500" /> GPU Load
                        </span>
                        <span className="font-bold text-purple-700 font-mono">{gpuAvailable ? `${gpuUsage}%` : '—'}</span>
                      </div>
                      <div className="w-full h-1.5 bg-purple-50 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-purple-500 rounded-full transition-all duration-700"
                          style={{ width: `${gpuUsage}%` }}
                        />
                      </div>
                    </div>

                    {/* VRAM & GPU Temp */}
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <div
                        onClick={() => setIsAnalyticsModalOpen(true)}
                        className="flex items-center justify-between text-[11px] bg-stone-50 px-2 py-1 rounded-lg border border-stone-100 cursor-pointer hover:bg-stone-100 transition-colors"
                      >
                        <span className="text-stone-500 font-medium flex items-center gap-1">
                          <Layers className="w-3 h-3 text-indigo-500" /> VRAM
                        </span>
                        <span className="font-bold text-indigo-700 font-mono">{gpuAvailable ? `${vramUsage}%` : '—'}</span>
                      </div>
                      <div
                        onClick={() => setIsAnalyticsModalOpen(true)}
                        className="flex items-center justify-between text-[11px] bg-stone-50 px-2 py-1 rounded-lg border border-stone-100 cursor-pointer hover:bg-stone-100 transition-colors"
                      >
                        <span className="text-stone-500 font-medium flex items-center gap-1">
                          <Thermometer className="w-3 h-3 text-rose-500" /> Temp
                        </span>
                        <span className="font-bold text-rose-600 font-mono">{gpuAvailable ? `${gpuTemp}°C` : '—'}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* GLOBAL OVERVIEW CARD (Dotted World Map with Pins & Country Hotspots) */}
                <GlobalOverviewCard
                  agents={agents}
                  tasks={NO_TASKS}
                  // The team can also work with a local AI model.
                  isSystemOffline={globalAiMode === 'offline' && !agents.some((agent) => agent.status === 'Busy')}
                  highlightedCountries={countryHighlights}
                  countryLinks={countryLinks}
                  selectedCountryCode={selectedCountryCode}
                  onSelectCountry={selectCountry}
                  isLoadingNews={isLoadingNews}
                  isStaleNews={isNewsStale}
                  liveEventMarkers={activeMarkers}
                />

                {/* NEWS FEED CARD (Real GDELT DOC 2.0 Global News Feed) */}
                <div className="bg-white border border-stone-100 rounded-2xl shadow-[0_4px_24px_rgba(0,0,0,0.03)] p-4 flex flex-col">
                  <div className="flex items-center justify-between pb-2 border-b border-stone-100">
                    <div className="flex items-center gap-1.5">
                      <h2 className="text-xs font-bold text-stone-800 uppercase tracking-wider">
                        News Feed
                      </h2>
                      {filteredNewsArticles.length > 0 && (
                        <span className="text-[10px] font-bold text-stone-500 bg-stone-100 px-1.5 py-0.2 rounded-full border border-stone-200/60 font-mono">
                          {filteredNewsArticles.length}
                        </span>
                      )}
                      {newArticlesCount > 0 && (
                        <button
                          onClick={() => selectCategory(selectedCategory === 'NEW' ? null : 'NEW')}
                          title="Click to view new breaking news"
                          className={`px-1.5 py-0.5 text-[9px] font-bold rounded-full transition-all cursor-pointer ${
                            selectedCategory === 'NEW'
                              ? 'bg-amber-600 text-white ring-2 ring-amber-300'
                              : 'bg-amber-500 text-white hover:bg-amber-600 animate-pulse'
                          }`}
                        >
                          +{newArticlesCount} NEW
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => refreshNews()}
                        disabled={isLoadingNews}
                        title="Refresh live news"
                        className="text-stone-400 hover:text-stone-700 disabled:opacity-50 transition-colors p-0.5 rounded cursor-pointer"
                      >
                        <RotateCcw className={`w-3 h-3 ${isLoadingNews ? 'animate-spin text-amber-600' : ''}`} />
                      </button>
                      <button
                        onClick={() => {
                          setNotificationsModalTab('news');
                          setIsNotificationsModalOpen(true);
                        }}
                        className="text-[10px] font-semibold text-amber-600 hover:text-amber-800 hover:underline transition-colors cursor-pointer"
                      >
                        View All
                      </button>
                    </div>
                  </div>

                  {/* Category Filter Pills ("all news categories") */}
                  <div className="flex items-center gap-1 py-1.5 overflow-x-auto scrollbar-none border-b border-stone-100">
                    {['All', 'World', 'Politics', 'Technology', 'Finance', 'Science'].map((cat) => {
                      const isCatActive = cat === 'All' ? !selectedCategory : selectedCategory === cat;
                      return (
                        <button
                          key={cat}
                          onClick={() => selectCategory(cat === 'All' ? null : cat)}
                          className={`px-2 py-0.5 rounded-full text-[9.5px] font-medium whitespace-nowrap transition-colors cursor-pointer border ${
                            isCatActive
                              ? 'bg-amber-100 text-amber-900 border-amber-300 font-bold shadow-xs'
                              : 'bg-stone-50 text-stone-600 border-stone-200/80 hover:bg-stone-100 hover:text-stone-900'
                          }`}
                        >
                          {cat}
                        </button>
                      );
                    })}
                    {newArticlesCount > 0 && (
                      <button
                        onClick={() => selectCategory(selectedCategory === 'NEW' ? null : 'NEW')}
                        className={`px-2 py-0.5 rounded-full text-[9.5px] font-bold whitespace-nowrap transition-colors cursor-pointer border flex items-center gap-1 ${
                          selectedCategory === 'NEW'
                            ? 'bg-amber-500 text-white border-amber-600 shadow-xs'
                            : 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                        }`}
                      >
                        <span>🔥 New</span>
                        <span className="text-[8.5px] px-1 bg-white/40 rounded-full font-mono">{newArticlesCount}</span>
                      </button>
                    )}
                  </div>

                  {/* Active country filter banner */}
                  {selectedCountryCode && (
                    <div className="my-1.5 flex items-center justify-between text-[10px] bg-amber-50 text-amber-900 border border-amber-200/70 rounded-md px-2 py-0.5">
                      <span>Filtered by country: <strong>{selectedCountryCode}</strong></span>
                      <button
                        onClick={() => selectCountry(null)}
                        className="text-amber-700 hover:text-amber-950 font-bold ml-2 underline cursor-pointer"
                      >
                        Show All
                      </button>
                    </div>
                  )}

                  <div className="space-y-2.5 my-2 max-h-[280px] overflow-y-auto pr-0.5 flex-1 scrollbar-thin">
                    {filteredNewsArticles.length === 0 ? (
                      <div className="text-center py-4 space-y-1">
                        <p className="text-[11px] text-stone-400 italic">
                          {selectedCategory || selectedCountryCode
                            ? 'No articles match this filter.'
                            : isLoadingNews
                              ? 'Loading the news…'
                              : 'No news yet. New stories appear here as they come in.'}
                        </p>
                        {(selectedCategory || selectedCountryCode) && (
                          <button
                            onClick={() => {
                              selectCategory(null);
                              selectCountry(null);
                            }}
                            className="text-[10px] text-amber-600 font-semibold underline hover:text-amber-800 cursor-pointer"
                          >
                            Reset filters
                          </button>
                        )}
                      </div>
                    ) : (
                      filteredNewsArticles.map((article) => {
                        const hasCountry = article.countries.length > 0;
                        const dotColor = article.isNew
                          ? 'bg-amber-500'
                          : hasCountry
                          ? 'bg-emerald-500'
                          : 'bg-stone-400';

                        return (
                          <div
                            key={article.id}
                            className={`flex items-start gap-2 text-xs p-1.5 rounded-lg transition-colors group ${
                              article.isNew
                                ? 'bg-amber-50/60 border border-amber-200/70 shadow-xs'
                                : 'hover:bg-stone-50'
                            }`}
                          >
                            <span className={`w-2 h-2 rounded-full mt-1 shrink-0 ${dotColor} ${article.isNew ? 'animate-ping' : ''}`} />
                            <div className="flex-1 min-w-0">
                              <ExternalLink
                                href={article.url}
                                className="text-stone-700 hover:text-amber-700 text-[11px] leading-tight line-clamp-2 font-medium transition-colors"
                              >
                                {article.title}
                              </ExternalLink>
                              <div className="flex items-center gap-1.5 mt-1 text-[9px] text-stone-400 flex-wrap">
                                <span className="font-mono text-stone-500 tabular-nums shrink-0 min-w-[46px]">{formatTimeAgo(article.seendate) || article.timeAgo}</span>
                                <span className="text-stone-300 select-none">•</span>
                                <span className="text-stone-500 font-medium">{article.domain}</span>
                                {article.category && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      selectCategory(article.category as string);
                                    }}
                                    className={`px-1.5 py-0.2 rounded text-[8px] font-bold border transition-colors cursor-pointer ${
                                      article.category === 'Technology'
                                        ? 'bg-sky-50 text-sky-700 border-sky-200/70 hover:bg-sky-100'
                                        : article.category === 'Politics'
                                        ? 'bg-rose-50 text-rose-700 border-rose-200/70 hover:bg-rose-100'
                                        : article.category === 'Finance'
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200/70 hover:bg-emerald-100'
                                        : article.category === 'Science'
                                        ? 'bg-purple-50 text-purple-700 border-purple-200/70 hover:bg-purple-100'
                                        : 'bg-stone-100 text-stone-600 border-stone-200 hover:bg-stone-200'
                                    }`}
                                    title={`Filter by ${article.category}`}
                                  >
                                    {article.category}
                                  </button>
                                )}
                                {article.countries.map((c) => (
                                  <button
                                    key={c.code}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      selectCountry(c.code);
                                    }}
                                    className={`inline-flex items-center px-1.5 py-0.2 rounded text-[8.5px] font-mono font-bold border transition-colors cursor-pointer ${
                                      selectedCountryCode === c.code
                                        ? 'bg-amber-100 text-amber-900 border-amber-300'
                                        : 'bg-stone-100 text-stone-600 border-stone-200 hover:bg-amber-50 hover:text-amber-700'
                                    }`}
                                    title={`Filter map & feed by ${c.name}`}
                                  >
                                    {c.code}
                                  </button>
                                ))}
                                {article.isNew && (
                                  <span className="text-[8px] font-extrabold uppercase px-1.5 py-0.2 bg-amber-500 text-white rounded-full animate-pulse shadow-xs">
                                    New
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              {/* =================================================================== */}
              {/* COLUMN 2 (lg:col-span-6)                                            */}
              {/* =================================================================== */}
              <div className="lg:col-span-6 flex flex-col gap-4 w-full">
                {/* ORACLE VOICE INTELLIGENCE & AGENT STATUS */}
                <VoiceCard
                  agents={agents}
                  voice={voice}
                  onChangeMode={toggleGlobalAiMode}
                  onSelectAgent={(agentId) => {
                    const found = agents.find(
                      (ag: Agent) => ag.id.toLowerCase() === agentId.toLowerCase()
                    );
                    if (found) {
                      const ts = getConsoleTimestamp();
                      setSelectedAgent(found);
                      setConsoleLogs((prev) => [
                        ...prev,
                        `${ts} [AGENT] Selected ${found.name} (${found.role})`,
                      ]);
                      setNewsLogs((prev) => [
                        {
                          id: Date.now(),
                          text: `Agent ${found.name} inspected (${found.role})`,
                          time: 'Just now',
                          dot: 'bg-purple-500',
                        },
                        ...prev.slice(0, 5),
                      ]);
                    }
                  }}
                />

                {/* AGENT TOWN CARD (Simulation Engine with Mode Toggle) */}
                <div className="bg-white border border-stone-100 rounded-2xl shadow-[0_4px_24px_rgba(0,0,0,0.03)] p-4 flex flex-col flex-1">
                  <div className="flex items-center justify-between pb-2 mb-3 border-b border-stone-100 flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <MapPin className="w-4 h-4 text-amber-500" />
                      <h2 className="text-xs font-bold text-stone-800 uppercase tracking-wider">
                        Agent Town
                      </h2>
                      <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                        Pixel Sim Live
                      </span>
                    </div>
                  </div>

                  {/* Card Body: Pixel Town Embed */}
                  <div className="relative w-full flex-1 rounded-xl min-h-[450px] flex flex-col overflow-hidden">
                    <AgentTownEmbed />
                  </div>
                </div>
              </div>

              {/* =================================================================== */}
              {/* COLUMN 3 (lg:col-span-3)                                            */}
              {/* =================================================================== */}
              <div className="lg:col-span-3 flex flex-col gap-4 w-full">
                {/* CONSOLE CARD (Redesigned) */}
                <ConsoleCard
                  logs={consoleLogs}
                  onClear={() => setConsoleLogs(['> console buffer cleared // ready for commands'])}
                  onRunCommand={executeCommand}
                  activePcTask={activePcTask}
                  onStopPcTask={(taskId) => pcQueue.stop(taskId)}
                  onPcApproval={(taskId, approvalId, approved) => pcQueue.decide(taskId, approvalId, approved)}
                />

                {/* TASK QUEUE CARD */}
                <div className="bg-white border border-stone-100 rounded-2xl shadow-[0_4px_24px_rgba(0,0,0,0.03)] p-4 flex flex-col">
                  <div className="flex items-center justify-between pb-2 border-b border-stone-100">
                    <div
                      onClick={() => {
                        setActiveNavTab('Tasks');
                        setActiveSidebarIndex(2);
                      }}
                      className="flex items-center gap-2 cursor-pointer group select-none"
                      title="Click to open Full-Screen Task Management"
                    >
                      <CheckSquare className="w-4 h-4 text-amber-500" />
                      <h2 className="text-xs font-bold text-stone-800 uppercase tracking-wider group-hover:text-amber-800 transition-colors">
                        Task Queue
                      </h2>
                      <ArrowUpRight className="w-3.5 h-3.5 text-stone-400 opacity-0 group-hover:opacity-100 transition-opacity" />
                    </div>

                    {/* Filter Pills */}
                    <div className="flex items-center gap-1 bg-stone-100 p-0.5 rounded-lg text-[10px]">
                      {(['All', 'Active', 'Done'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setTaskFilter(f)}
                          className={`px-2 py-0.5 font-bold rounded-md transition-all ${taskFilter === f
                            ? 'bg-white text-stone-900 shadow-2xs'
                            : 'text-stone-500 hover:text-stone-800'
                            }`}
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Task List with Spacious Layout */}
                  <div className="space-y-2 my-2.5 max-h-[250px] overflow-y-auto pr-0.5">
                    {filteredTasks.length === 0 ? (
                      <div className="text-center py-6 text-stone-400 text-xs font-medium">
                        No tasks in this view
                      </div>
                    ) : (
                      filteredTasks.map((task) => {
                        const isDone = task.progress >= 100 || task.completed;
                        const run = taskRuns.get(task.id);
                        return (
                          <div
                            key={task.id}
                            className={`p-2 px-2.5 rounded-xl border transition-all ${isDone
                              ? 'bg-emerald-50/40 border-emerald-200/70'
                              : 'bg-stone-50/60 border-stone-100 hover:bg-white hover:border-stone-200'
                              } space-y-1.5 group`}
                          >
                            <div className="flex items-center justify-between text-xs gap-1.5">
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                {/* Complete Toggle Checkbox Button */}
                                <button
                                  type="button"
                                  onClick={() => handleCompleteTask(task.id)}
                                  title={isDone ? 'Mark Incomplete' : 'Mark as Complete'}
                                  className={`w-4 h-4 rounded flex items-center justify-center transition-colors shrink-0 ${isDone
                                    ? 'bg-emerald-500 text-white'
                                    : 'border border-stone-300 hover:border-emerald-500 hover:bg-emerald-50 text-transparent'
                                    }`}
                                >
                                  <Check className="w-3 h-3" />
                                </button>

                                <span
                                  className={`font-bold text-[11.5px] truncate ${isDone ? 'line-through text-stone-400' : 'text-stone-800'
                                    }`}
                                >
                                  {task.title}
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <span
                                  className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${task.priority === 'Critical'
                                    ? 'bg-rose-100 text-rose-700'
                                    : 'bg-amber-100 text-amber-800'
                                    }`}
                                >
                                  {task.priority}
                                </span>

                                {/* Delete Button */}
                                <button
                                  type="button"
                                  onClick={() => handleDeleteTask(task.id)}
                                  title="Delete Task"
                                  className="opacity-0 group-hover:opacity-100 p-0.5 text-stone-400 hover:text-rose-600 transition-opacity"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            {/* Progress Bar & Actions */}
                            <div className="flex items-center justify-between gap-2">
                              <div
                                onClick={() => handleBoostTask(task.id)}
                                title="Increase task priority"
                                className="flex-1 h-1.5 bg-stone-200 rounded-full overflow-hidden cursor-pointer"
                              >
                                <div
                                  className={`h-full transition-all duration-500 rounded-full ${isDone ? 'bg-emerald-500' : 'bg-amber-500'
                                    }`}
                                  style={{ width: `${task.progress}%` }}
                                />
                              </div>
                              <span className="text-[9.5px] font-mono font-semibold text-stone-500">
                                {task.progress}%
                              </span>
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-stone-200/70 text-stone-700">
                                {task.assignedAgent}
                              </span>
                            </div>
                            {(run || !isDone) && (
                              <div className="flex items-center justify-between gap-2">
                                <TaskTeamLine run={run} className="flex-1" />
                                <TaskTeamButton task={task} run={run} className="ml-auto" />
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* + Create New Task Button */}
                  <button
                    type="button"
                    onClick={() => setIsNewTaskModalOpen(true)}
                    className="w-full mt-1.5 py-2 text-xs font-bold text-amber-900 bg-amber-100/70 hover:bg-amber-100 border border-amber-200/80 rounded-xl flex items-center justify-center gap-1.5 transition-all shadow-xs active:scale-[0.99]"
                  >
                    <Plus className="w-3.5 h-3.5" /> Create New Task
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* ========================================================================= */}
      {/* 3. MODALS & POPUPS (Full Interactivity)                                   */}
      {/* ========================================================================= */}

      {sessionsOpen && <SessionsModal data={sessions} onClose={() => setSessionsOpen(false)} />}

      {/* CREATE NEW TASK MODAL */}
      {isNewTaskModalOpen && (
        <Overlay label="Create a new task" onClose={() => setIsNewTaskModalOpen(false)}>
          <div className="bg-white w-full max-w-md max-h-full overflow-y-auto rounded-2xl border border-stone-100 shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-stone-100">
              <h3 className="text-sm font-bold text-stone-900">Create New Fleet Task</h3>
              <button
                onClick={() => setIsNewTaskModalOpen(false)}
                aria-label="Close"
                className="p-1 rounded-lg text-stone-400 hover:text-stone-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(event) => {
                event.preventDefault();
                void handleCreateTask(true);
              }}
              className="space-y-3 text-xs"
            >
              <div>
                <label htmlFor="new-task-title" className="block font-semibold text-stone-700 mb-1">Task Title</label>
                <input
                  id="new-task-title"
                  type="text"
                  required
                  autoFocus
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="e.g. Website for my bakery"
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 focus:bg-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label htmlFor="new-task-details" className="block font-semibold text-stone-700 mb-1">
                  What should the agents do? <span className="font-normal text-stone-500">(optional)</span>
                </label>
                <textarea
                  id="new-task-details"
                  rows={4}
                  maxLength={39000}
                  value={newTaskDetails}
                  onChange={(e) => setNewTaskDetails(e.target.value)}
                  placeholder="e.g. One page with the menu, prices, opening hours and an order form"
                  className="w-full resize-y px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 focus:bg-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Assign Agent</label>
                  <select
                    value={newTaskAgent}
                    onChange={(e) => setNewTaskAgent(e.target.value as TaskItem['assignedAgent'])}
                    className="w-full px-2.5 py-1.5 rounded-xl border border-stone-200 bg-stone-50"
                  >
                    <option value="SUSI">SUSI (the whole team)</option>
                    <option value="SPY">SPY (Research)</option>
                    <option value="EURO">EURO (Analysis)</option>
                    <option value="LEX">LEX (Development)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Priority</label>
                  <select
                    value={newTaskPriority}
                    onChange={(e) => setNewTaskPriority(e.target.value as any)}
                    className="w-full px-2.5 py-1.5 rounded-xl border border-stone-200 bg-stone-50"
                  >
                    <option value="Critical">Critical</option>
                    <option value="High">High</option>
                    <option value="Medium">Medium</option>
                    <option value="Low">Low</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
                <button
                  type="button"
                  onClick={() => setIsNewTaskModalOpen(false)}
                  className="px-3 py-1.5 text-stone-600 hover:text-stone-900"
                >
                  Cancel
                </button>
                <button
                  type="button" disabled={savingNewTask || !newTaskTitle.trim()}
                  onClick={() => void handleCreateTask(false)}
                  className="px-3 py-1.5 border border-stone-200 bg-white hover:bg-stone-50 text-stone-700 font-semibold rounded-xl transition-colors disabled:opacity-50"
                >
                  Save for later
                </button>
                <button
                  type="submit" disabled={savingNewTask}
                  className="px-4 py-1.5 bg-amber-500 hover:bg-amber-600 text-white font-bold rounded-xl shadow-xs transition-colors disabled:opacity-60"
                >
                  {savingNewTask ? 'Starting' : 'Start Task'}
                </button>
              </div>
            </form>
          </div>
        </Overlay>
      )}

      {/* ALL AGENTS MODAL */}
      <AllAgentsModal
        isOpen={isAgentsModalOpen}
        onClose={() => setIsAgentsModalOpen(false)}
        agents={agents}
        onSelectAgent={(agent) => {
          setSelectedAgent(agent);
          setIsAgentsModalOpen(false);
        }}
      />

      {/* AGENT DETAILS MODAL */}
      <AgentDetailsModal
        tasks={tasks}
        agent={selectedAgent && (agents.find((agent) => agent.id === selectedAgent.id) ?? selectedAgent)}
        onClose={() => setSelectedAgent(null)}
      />

      {/* NOTIFICATIONS & NEWS FEED MODAL */}
      <NotificationsModal
        isOpen={isNotificationsModalOpen}
        onClose={() => setIsNotificationsModalOpen(false)}
        notifications={bell.items}
        onMarkAllAsRead={() => markAllAsRead(bell.owner)}
        onClearAll={() => clearNotifications(bell.owner)}
        onOpenTask={(taskId) => {
          setIsNotificationsModalOpen(false);
          openTeamTask(taskId);
        }}
        initialTab={notificationsModalTab}
        newsArticles={globalArticles}
        isLoadingNews={isLoadingNews}
        isStaleNews={isNewsStale}
        onRefreshNews={refreshNews}
        selectedCountryCode={selectedCountryCode}
        onSelectCountry={selectCountry}
        readIds={readIds}
        deletedIds={deletedIds}
        bookmarkedRecords={bookmarkedRecords}
        bookmarkedIds={bookmarkedIds}
        onMarkRead={markRead}
        onMarkUnread={markUnread}
        onDeleteArticle={deleteArticle}
        onRestoreArticle={restoreArticle}
        onToggleBookmark={toggleBookmark}
      />

      {/* ANALYTICS & TELEMETRY MODAL */}
      <AnalyticsModal
        isOpen={isAnalyticsModalOpen}
        onClose={() => setIsAnalyticsModalOpen(false)}
        available={telemetryAvailable}
        gpuAvailable={gpuAvailable}
        seconds={statusSeconds}
        metrics={{
          cpu: cpuUsage,
          memory: memoryUsage,
          gpu: gpuUsage,
          vram: vramUsage,
          gpuTemp: gpuTemp,
          uptime: uptimeStr,
          ramDetails: ramDetails,
          vramDetails: vramDetails,
        }}
      />

      {/* VECTOR MEMORY MODAL */}
      <MemoryModal
        isOpen={isMemoryModalOpen}
        onClose={() => setIsMemoryModalOpen(false)}
      />

      {/* PREFERENCES & SETTINGS MODAL */}
      <SettingsModal
        isOpen={isSettingsModalOpen}
        onClose={() => setIsSettingsModalOpen(false)}
        voice={voice}
        statusSeconds={statusSeconds}
        onStatusSeconds={(seconds) => {
          localStorage.setItem(STATUS_KEY, String(seconds));
          setStatusSeconds(seconds);
        }}
      />

      {/* DIAGNOSTICS PROBE MODAL */}
      <DiagnosticsModal
        isOpen={isDiagnosticsModalOpen}
        onClose={() => setIsDiagnosticsModalOpen(false)}
      />

      {/* TOP-LEVEL SECURITY PERMISSION MODAL */}
      <PermissionModal />
    </div>
  );
}

export default function SusiAiDashboard() {
  const { user, isLoading } = useAuth();
  return (
    <Suspense
      fallback={
        <div className="flex h-screen w-screen items-center justify-center bg-stone-950 text-amber-400 font-mono text-sm">
          <div className="flex items-center gap-3">
            <span className="h-3 w-3 rounded-full bg-amber-500 animate-ping" />
            Loading SUSI AI Core...
          </div>
        </div>
      }
    >
      <DashboardContent key={user?.id || (isLoading ? 'pending-account' : 'guest')} />
    </Suspense>
  );
}

