'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { getAgents, getStoredAgents } from '@/backend/services/agentService';
import type { DesktopPermissions } from '@/backend/services/desktopPermissions';
import { clearNotifications, markAllAsRead } from '@/backend/services/notificationService';
import {
  createTask as apiCreateTask,
  deleteTask as apiDeleteTask,
  getStoredTasks,
  getTasks,
  toggleTaskCompleted as apiToggleTask,
  updateTask as apiUpdateTask,
} from '@/backend/services/taskService';
import type { Message } from '@/backend/types/database';
import ChatCard from '@/components/cards/ChatCard';
import GlobalOverviewCard from '@/components/cards/GlobalOverviewCard';
import NewsFeed from '@/components/cards/NewsFeed';
import TasksCard from '@/components/cards/TasksCard';
import ThisPcCard from '@/components/cards/ThisPcCard';
import VoiceCard from '@/components/cards/VoiceCard';
import AgentDetailsModal from '@/components/modals/AgentDetailsModal';
import AnalyticsModal from '@/components/modals/AnalyticsModal';
import DiagnosticsModal from '@/components/modals/DiagnosticsModal';
import OfflineAiModal from '@/components/modals/OfflineAiModal';
import MemoryModal from '@/components/modals/MemoryModal';
import NewsModal from '@/components/modals/NewsModal';
import NewTaskModal, { type NewTask } from '@/components/modals/NewTaskModal';
import NotificationsModal from '@/components/modals/NotificationsModal';
import PermissionModal from '@/components/modals/PermissionModal';
import SessionsModal from '@/components/modals/SessionsModal';
import AppHeader from '@/components/nav/AppHeader';
import AppNav from '@/components/nav/AppNav';
import Brand from '@/components/nav/Brand';
import { pageAddress, pageOf, type PageId } from '@/components/nav/pages';
import { useAgentsAtWork, useTaskRuns, useTeamAgents } from '@/components/team/TaskTeam';
import AnalysisView from '@/components/views/AnalysisView';
import CodeStudioView from '@/components/views/CodeStudioView';
import SettingsView from '@/components/views/SettingsView';
import TaskQueueView from '@/components/views/TaskQueueView';
import WorkforceAgentsView from '@/components/views/WorkforceAgentsView';
import { openTeamTask, removeTeamTask, startTeamTask } from '@/lib/agentTeam/client';
import { parseSpokenTask } from '@/lib/agentTeam/spokenTask';
import { isFinished, isTeamAgentId, taskDescription, titleFromPrompt, type TeamAgentId } from '@/lib/agentTeam/types';
import { getStoredSelectedModel } from '@/lib/ai/providerVault';
import { requestAiText } from '@/lib/ai/requestAiText';
import { useAuth } from '@/lib/auth/AuthContext';
import { chatItem, talkBefore, withAnswer, withPcStep, type ChatItem } from '@/lib/chat/chat';
import { desktopSetupEnabled, isNativeDesktop } from '@/lib/desktop/DesktopSetupGate';
import { chromeSongCommand, chromeSongRequest, executeNativePcAction, normalizePcCommand, parseNativePcAction, scrollSpeedChange } from '@/lib/desktop/consolePcActions';
import { suggestOfflineAi, wakeLocalAi } from '@/lib/desktop/localAi';
import { PC_STOP, isPcCommand, isTerminalPcState, PcControlQueue, type PcCommand, type PcTaskEvent } from '@/lib/desktop/pcControlQueue';
import { useSmallSusi } from '@/lib/desktop/smallSusi';
import { useConversationSessions } from '@/lib/hooks/useConversationSessions';
import { useInApp } from '@/lib/hooks/useInApp';
import { useNewsMonitoring } from '@/lib/hooks/useNewsMonitoring';
import { useNewsUserPrefs } from '@/lib/hooks/useNewsUserPrefs';
import { useNotifications } from '@/lib/hooks/useNotifications';
import { STATUS_SECONDS, usePcMetrics } from '@/lib/hooks/usePcMetrics';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import { useToast } from '@/lib/toast/ToastContext';
import { useVoiceAssistant } from '@/lib/voice/useVoiceAssistant';
import { useLanguage } from '@/lib/voice/voiceChoice';
import { pcWords, taskExample } from '@/lib/voice/words';
import type { Agent, TaskItem } from '@/types/dashboard';
import type { VoiceMode } from '@/types/realtimeVoice';

const AgentTownEmbed = dynamic(() => import('@/components/AgentTownEmbed'), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center rounded-xl bg-[#1a1814] text-xs text-amber-300">Loading the map…</div>,
});

/** The windows over the page. One is open at a time. */
type WindowId = 'notifications' | 'news' | 'chats' | 'pc' | 'memory' | 'checks' | 'offline-ai';

const STATUS_KEY = 'susi-status-seconds';
/** So often an answer that is being written is drawn again, in milliseconds. */
const ANSWER_STEP = 80;

const reasonOf = (error: unknown, otherwise = 'Try again.') => (error instanceof Error ? error.message : otherwise);

function DashboardContent() {
  const { user, isLoading: authLoading } = useAuth();
  const sessions = useConversationSessions(user?.id);
  const router = useRouter();
  const searchParams = useSearchParams();
  const { success, error: toastError, info, warning } = useToast();
  const inApp = useInApp();
  const language = useLanguage();

  // The address says which page is open, so the Back button also works between the pages.
  const page = pageOf(searchParams.get('tab')) ?? 'dashboard';
  const openPage = useCallback((next: PageId) => {
    const address = pageAddress(next);
    if (address !== window.location.pathname + window.location.search) window.history.pushState(null, '', address);
    window.scrollTo(0, 0);
  }, []);

  const [openWindow, setOpenWindow] = useState<WindowId | null>(null);
  const closeWindow = () => setOpenWindow(null);
  const [selectedAgent, setSelectedAgent] = useState<Agent | null>(null);
  /** Who gets the new task. Its window is open as long as somebody stands here. */
  const [newTaskFor, setNewTaskFor] = useState<TeamAgentId | null>(null);

  // Which AI answers
  const userId = user?.id;
  const modeKey = `susi-ai-default-mode:${userId ?? 'guest'}`;
  const [aiMode, setAiMode] = useState<VoiceMode>('auto');
  useEffect(() => {
    if (authLoading) return;
    const saved = localStorage.getItem(modeKey) ?? localStorage.getItem('susi-ai-default-mode');
    setAiMode(saved === 'offline' || saved === 'online' ? saved : 'auto');
    if (!desktopSetupEnabled || !isNativeDesktop()) return;
    if (saved === 'offline') void wakeLocalAi().catch(() => { /* The first question tells what is missing. */ });
    else if (userId) void suggestOfflineAi(userId).catch(() => { /* It is only a suggestion. */ });
  }, [authLoading, modeKey, userId]);
  const changeMode = (mode: VoiceMode) => {
    const save = () => {
      localStorage.setItem(modeKey, mode);
      setAiMode(mode);
    };
    if (mode !== 'offline' || !desktopSetupEnabled || !isNativeDesktop()) return save();
    // Without a model on this PC nobody would answer. Then SUSI offers one that fits.
    void wakeLocalAi().catch(() => false).then((ready) => (ready ? save() : setOpenWindow('offline-ai')));
  };

  const [statusSeconds, setStatusSeconds] = useState(STATUS_SECONDS[0]);
  useEffect(() => {
    const saved = Number(localStorage.getItem(STATUS_KEY));
    if (STATUS_SECONDS.includes(saved)) setStatusSeconds(saved);
  }, []);
  const pc = usePcMetrics(statusSeconds);

  const news = useNewsMonitoring({ accountCreatedAt: user?.createdAt, enabled: !authLoading });
  // What the user has read, kept or deleted stays on this device.
  const newsPrefs = useNewsUserPrefs(user?.id);
  const stories = news.filteredArticles.filter(({ id }) => !newsPrefs.deletedIds.has(id));

  // The account menu on other pages opens the bell this way.
  useEffect(() => {
    if (searchParams.get('panel') !== 'notifications') return;
    setOpenWindow('notifications');
    router.replace('/');
  }, [router, searchParams]);
  const bell = useNotifications();

  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [agentRecords, setAgents] = useState<Agent[]>([]);
  const agents = useTeamAgents(agentRecords);
  const atWork = useAgentsAtWork();
  const taskRuns = useTaskRuns();
  const running = [...taskRuns.values()].filter((run) => !isFinished(run.status)).length;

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
    const handleAgentsSync = () => setAgents(getStoredAgents());
    const handleTasksSync = () => setTasks(getStoredTasks());
    window.addEventListener('susi-agents-updated', handleAgentsSync);
    window.addEventListener('susi-tasks-updated', handleTasksSync);
    return () => {
      window.removeEventListener('susi-agents-updated', handleAgentsSync);
      window.removeEventListener('susi-tasks-updated', handleTasksSync);
    };
  }, []);

  // The talk with SUSI, and the commands for this PC in it
  const [chat, setChat] = useState<ChatItem[]>([]);
  /** Answers that have not begun yet. */
  const [waiting, setWaiting] = useState(0);
  /** Answers that are not complete yet. */
  const [answering, setAnswering] = useState(0);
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
      setChat((items) => withPcStep(items, event));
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

  /** True when the PC has got something to do, words when SUSI only answers, false when it was no command for the PC. */
  const submitPcCommand = (command: PcCommand, recognized = isPcCommand(command.text)): boolean | string => {
    const words = pcWords(language);
    const text = normalizePcCommand(command.text);
    const speed = scrollSpeedChange(text);
    if (speed) {
      if (!pcQueue.changeScrollSpeed(speed, command.source)) return words.notScrolling;
      if (command.source === 'typed') setChat((items) => [...items, chatItem('you', command.text)]);
      return true;
    }
    if (command.planText) {
      pcQueue.submit(command);
      return true;
    }
    if (PC_STOP.test(text)) {
      songReplyDeadline.current = 0;
      pcQueue.cancelAll();
      return words.stopped;
    }
    const song = chromeSongRequest(command.text);
    if (song) {
      if (!song.query) {
        songReplyDeadline.current = Date.now() + 60_000;
        return words.whichSong;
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
          return words.whichBrowser;
        }
      }
    }
    if (songReplyDeadline.current > Date.now()) {
      songReplyDeadline.current = 0;
      if (/^(?:stop|cancel|never mind|rehne do|रहने दो)[.!?।]?$/iu.test(text)) return words.noSong;
      const namedSong = chromeSongRequest(`open Chrome and ${text}`);
      if (namedSong && !namedSong.query) {
        songReplyDeadline.current = Date.now() + 60_000;
        return words.whichSong;
      }
      const query = namedSong?.query || (!recognized && !/^(?:help|status|agents|tasks|ping)$/i.test(text)
        ? text.replace(/[.!?।]+$/u, '') : '');
      if (query) {
        pcQueue.submit({ ...command, planText: chromeSongCommand(query) });
        return true;
      }
    }
    if (/^(?:stop scrolling|scrolling band karo|स्क्रॉल बंद करो)[.!?]?$/iu.test(text)) {
      return pcQueue.stopCurrent() ? words.scrollingStopped : words.nothingRuns;
    }
    if (!recognized) return false;
    pcQueue.submit(command);
    return true;
  };

  useEffect(() => {
    const changeTalk = (event: Event) => {
      pcQueue.resetContext();
      songReplyDeadline.current = 0;
      const { history } = (event as CustomEvent<{ history: Message[] }>).detail;
      setChat(history.map(({ role, content, created_at }) =>
        chatItem(role === 'assistant' ? 'susi' : 'you', content, { at: Date.parse(created_at) || Date.now() })));
    };
    window.addEventListener('susi-conversation-changed', changeTalk);
    return () => window.removeEventListener('susi-conversation-changed', changeTalk);
  }, [pcQueue]);

  // The voice opens pages and gives tasks from its own part of the app.
  useEffect(() => {
    const goToPage = (event: Event) => {
      const target = pageOf((event as CustomEvent<{ tab?: string }>).detail?.tab);
      if (target) openPage(target);
    };
    const showGivenTask = (event: Event) => {
      const { title, problem } = (event as CustomEvent<{ title: string; problem?: string }>).detail;
      if (problem) warning('Task saved, but not started', problem);
      else success('Task started', title);
    };
    window.addEventListener('dashboard-navigate-tab', goToPage);
    window.addEventListener('dashboard-task-given', showGivenTask);
    return () => {
      window.removeEventListener('dashboard-navigate-tab', goToPage);
      window.removeEventListener('dashboard-task-given', showGivenTask);
    };
  }, [openPage, success, warning]);

  const voice = useVoiceAssistant({
    mode: aiMode,
    onConsoleLine(speaker, text) {
      sessions.append(speaker === 'USER' ? 'user' : 'assistant', text);
      setChat((items) => [...items, chatItem(speaker === 'USER' ? 'you' : 'susi', text, { spoken: true })]);
    },
    onOpenPage: (name) => {
      const target = pageOf(name);
      if (target) openPage(target);
    },
    onPcCommand: (text, recognized, planText) => submitPcCommand({ source: 'voice', text, planText }, recognized),
    async runPcSteps(text, steps, onWaiting) {
      const { state, message } = await pcQueue.submitAndWait({ source: 'voice', text, steps }, (event) => {
        if (event.state === 'WaitingApproval') onWaiting(event.message ?? 'the next step');
      });
      return { done: state === 'Finished', message: message ?? (state === 'Stopped' ? 'It was stopped.' : '') };
    },
    stopPc: () => pcQueue.cancelAll(),
    // From the dashboard the Code page opens, where every part of the work can be followed. Other pages are left alone.
    onProject: () => { if (page === 'dashboard') openPage('code'); },
  });
  useSmallSusi(voice);

  const completeTask = async (id: string) => {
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
      if (!updated) throw new Error('The task is no longer in this list.');
      info(updated.completed ? 'Task finished' : 'Task is open again', task.title);
    } catch (error) {
      toastError('The task could not be changed', reasonOf(error));
    }
  };

  const raisePriority = async (id: string) => {
    const task = tasks.find((item) => item.id === id);
    if (!task || task.completed || task.priority === 'Critical') return;
    const priorities = ['Low', 'Medium', 'High', 'Critical'] as const;
    const priority = priorities[priorities.indexOf(task.priority) + 1];
    try {
      const updated = await apiUpdateTask(id, { priority });
      if (!updated) throw new Error('The task is no longer in this list.');
      setTasks((current) => current.map((item) => item.id === id ? { ...item, priority: updated.priority } : item));
      info(`Priority is now ${priority}`, task.title);
    } catch (error) {
      toastError('The priority could not be changed', reasonOf(error));
    }
  };

  const deleteTask = async (id: string) => {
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
      if (!await apiDeleteTask(id)) throw new Error('The task is no longer in this list.');
      info('Task deleted', title);
    } catch (error) {
      toastError('The task could not be deleted', reasonOf(error));
    }
  };

  const keepTask = ({ request, agent, priority, title = titleFromPrompt(request) }: NewTask) => apiCreateTask({
    title, description: taskDescription({ title, prompt: request }), assignedAgent: agent, priority, category: 'Operations', userId: user?.id,
  });

  /** Gives a task to the agents. If it cannot be started, it is still kept in the list. */
  const giveTask = async (task: NewTask): Promise<{ started: boolean; text: string }> => {
    const { request, agent, priority } = task;
    const title = task.title ?? titleFromPrompt(request);
    try {
      await startTeamTask({ title: task.title, prompt: request, agent, priority, category: 'Operations' });
      success('Task started', title);
      return { started: true, text: `${agent === 'SUSI' ? 'The team' : agent} has started “${title}”. The Tasks page shows how far it is.` };
    } catch (error) {
      const reason = reasonOf(error);
      await keepTask(task);
      warning('Task saved, but not started', reason);
      return { started: false, text: `“${title}” is saved, but it was not started: ${reason}` };
    }
  };

  const saveNewTask = async (task: NewTask, start: boolean) => {
    if (start) {
      await giveTask(task);
      return;
    }
    await keepTask(task);
    success('Task saved', 'Press Start in the task list when the agents should begin.');
  };

  /** What was typed into the chat: a command for this PC, a task for the team, a word that opens something, or a question. */
  const writeToSusi = (text: string) => {
    const version = sessions.captureVersion();
    sessions.append('user', text);
    /** What comes after "New chat" does not belong into the new one. */
    const change = (next: (items: ChatItem[]) => ChatItem[]) => {
      if (sessions.captureVersion() === version) setChat(next);
    };
    const add = (from: ChatItem['from'], words: string) => change((items) => [...items, chatItem(from, words)]);

    // "A player with play and pause" in a task for the agents is not a command for this PC.
    const asked = parseSpokenTask(text);
    const pcResult = !asked && submitPcCommand({ source: 'typed', text });
    if (pcResult === true) return;
    add('you', text);
    if (pcResult) return add('susi', pcResult);

    if (asked) {
      if (!asked.text) return add('susi', `What should be done? For example: ${taskExample(language)}.`);
      setWaiting((count) => count + 1);
      void giveTask({ request: asked.text, agent: asked.agent, priority: 'High' })
        .then((result) => add(result.started ? 'note' : 'error', result.text))
        .catch((error) => add('error', reasonOf(error, 'The task could not be saved.')))
        .finally(() => setWaiting((count) => count - 1));
      return;
    }

    switch (text.toLowerCase()) {
      case 'help':
        return add('susi', [
          'Write to me as to a person. For example:',
          '- “What is 18% GST on 2,500?”',
          `- ${taskExample(language)} gives the team a task`,
          ...(inApp ? ['- “Open Chrome” or “play Tum Hi Ho on YouTube then song volume down” does it on this PC'] : []),
          '- “status”, “tasks”, “agents” or “analytics” shows how things stand',
        ].join('\n'));
      case 'status':
        return add('susi', `${running ? `The team is working on ${running} ${running === 1 ? 'task' : 'tasks'}` : 'The team is free'}. ${tasks.filter((task) => !task.completed && task.progress < 100).length} of ${tasks.length} tasks are open.`);
      case 'agents':
        openPage('agents');
        return add('susi', agents.map(({ name, status }) => `${name}: ${status === 'Busy' ? 'working' : status === 'Offline' ? 'offline' : 'ready'}`).join(', '));
      case 'tasks':
        openPage('tasks');
        return add('susi', `There ${tasks.length === 1 ? 'is 1 task' : `are ${tasks.length} tasks`} in the list.`);
      case 'ping':
        return add('susi', 'I am here.');
      case 'analytics':
      case 'telemetry':
        setOpenWindow('pc');
        return add('susi', 'Here are the numbers of this PC.');
      case 'memory':
      case 'rag':
        setOpenWindow('memory');
        return add('susi', 'Here is what the agents remember.');
      case 'diagnostics':
        setOpenWindow('checks');
        return add('susi', 'I have started the checks.');
    }

    const line = chatItem('susi', '');
    let begun = false;
    let drawnAt = 0;
    const begin = () => {
      if (!begun) setWaiting((count) => count - 1);
      begun = true;
    };
    const show = (words: string) => {
      begin();
      change((items) => withAnswer(items, line, words));
    };
    setWaiting((count) => count + 1);
    setAnswering((count) => count + 1);
    void requestAiText(text, getStoredSelectedModel(), aiMode, 'chat', undefined, {
      history: talkBefore(chat),
      onText: (words) => {
        if (Date.now() - drawnAt < ANSWER_STEP) return;
        drawnAt = Date.now();
        show(words);
      },
    }).then((answer) => {
      sessions.append('assistant', answer, version);
      show(answer);
    }).catch((error) => {
      begin();
      add('error', reasonOf(error, 'The AI did not answer.'));
    }).finally(() => setAnswering((count) => count - 1));
  };

  const openPastChats = () => {
    setOpenWindow('chats');
    void sessions.refresh();
  };

  return (
    <div className="page-bg flex min-h-dvh flex-col text-stone-800 selection:bg-amber-200">
      <AppHeader
        mode={aiMode}
        onMode={changeMode}
        voice={page === 'dashboard' ? undefined : voice}
        unread={bell.unread}
        onHome={() => openPage('dashboard')}
        onNewTask={() => setNewTaskFor('SUSI')}
        onNotifications={() => setOpenWindow('notifications')}
      />
      <div className="flex flex-1">
        <AppNav page={page} running={running} onOpen={openPage} />
        <main className={`min-w-0 flex-1 p-3 pb-24 sm:p-4 sm:pb-24 md:p-5 md:pb-8 ${page === 'dashboard' ? 'wide:p-4' : 'lg:p-6'}`}>
          <div className={`mx-auto w-full ${page === 'dashboard' ? 'max-w-[160rem]' : 'max-w-[112rem]'}`}>
            {page === 'agents' ? (
              <WorkforceAgentsView
                agents={agents}
                tasks={tasks}
                onGiveTask={(agentId) => {
                  const id = agentId.toUpperCase();
                  setNewTaskFor(isTeamAgentId(id) ? id : 'SUSI');
                }}
                onToggleTask={completeTask}
              />
            ) : page === 'tasks' ? (
              <TaskQueueView
                tasks={tasks}
                agents={agents}
                onToggleTask={completeTask}
                onRaisePriority={raisePriority}
                onDeleteTask={deleteTask}
                onTaskUpdated={(updated) => {
                  setTasks((current) => current.map((task) => task.id === updated.id
                    ? { ...task, progress: updated.progress, completed: updated.completed }
                    : task));
                }}
                onNewTask={() => setNewTaskFor('SUSI')}
              />
            ) : page === 'analysis' ? (
              <AnalysisView tasks={tasks} />
            ) : page === 'code' ? (
              <CodeStudioView mode={aiMode} />
            ) : page === 'settings' ? (
              <SettingsView
                voice={voice}
                mode={aiMode}
                onMode={changeMode}
                onOfflineAi={() => setOpenWindow('offline-ai')}
                statusSeconds={statusSeconds}
                onStatusSeconds={(seconds) => {
                  localStorage.setItem(STATUS_KEY, String(seconds));
                  setStatusSeconds(seconds);
                }}
              />
            ) : (
              /* From a laptop on everything is on one screen and only the lists scroll: this PC and the news on the left, the team and Agent Town in the middle, the chat and the tasks on the right. In a smaller window the team and Agent Town come first, and on a phone everything stands below each other. */
              <div className="flex flex-col gap-4 sm:grid sm:grid-cols-2 wide:h-[calc(100dvh-6rem)] wide:min-h-[34rem] wide:grid-cols-[minmax(16.5rem,1fr)_minmax(0,2fr)_minmax(16.5rem,1fr)] wide:grid-rows-[minmax(0,1fr)]">
                <div className="flex min-w-0 flex-col gap-4 sm:col-span-2 wide:col-span-1 wide:col-start-2 wide:row-start-1 wide:min-h-0">
                  <VoiceCard
                    agents={agents}
                    atWork={atWork}
                    susiDoes={activePcTask ? 'Working on this PC' : waiting || answering ? 'Answering you' : undefined}
                    voice={voice}
                    name={user?.fullName.split(' ')[0]}
                    offline={aiMode === 'offline'}
                    onSelectAgent={setSelectedAgent}
                  />
                  {/* Only the map. No parent of it may be a container, or its full screen would end at the edge of the card. */}
                  <section aria-label="Agent Town" className="card flex aspect-[5/3] max-h-[calc(100dvh-28.5rem)] min-h-75 flex-col p-2 wide:max-h-none wide:min-h-54 wide:flex-[2_1_auto]">
                    <div className="min-h-0 flex-1"><AgentTownEmbed /></div>
                  </section>
                </div>
                <div className="flex min-w-0 flex-col gap-4 sm:col-start-2 sm:row-start-2 wide:col-start-3 wide:row-start-1 wide:min-h-0">
                  <ChatCard
                    items={chat}
                    thinking={waiting > 0}
                    onSend={writeToSusi}
                    onNewChat={() => void sessions.newSession()}
                    onPastChats={openPastChats}
                    activePcTask={activePcTask}
                    onStopPcTask={(taskId) => pcQueue.stop(taskId)}
                    onPcApproval={(taskId, approvalId, approved) => pcQueue.decide(taskId, approvalId, approved)}
                  />
                  <TasksCard tasks={tasks} runs={taskRuns} onToggle={completeTask} onDelete={deleteTask} onNew={() => setNewTaskFor('SUSI')} onOpenAll={() => openPage('tasks')} />
                </div>
                <div className="flex min-w-0 flex-col gap-4 sm:col-start-1 sm:row-start-2 wide:row-start-1 wide:min-h-0">
                  <ThisPcCard inApp={inApp} available={pc.available} gpuAvailable={pc.gpuAvailable} metrics={pc.metrics} onOpen={() => setOpenWindow('pc')} />
                  <GlobalOverviewCard
                    highlightedCountries={news.countryHighlights}
                    selectedCountryCode={news.selectedCountryCode}
                    onSelectCountry={news.selectCountry}
                    isLoadingNews={news.isLoading}
                    isStaleNews={news.isStale}
                    liveEventMarkers={news.activeMarkers}
                    onRefresh={() => void news.refreshNews()}
                    onOpenAll={() => setOpenWindow('news')}
                  >
                    <NewsFeed
                      articles={stories}
                      loading={news.isLoading}
                      fresh={news.newArticlesCount}
                      category={news.selectedCategory}
                      onCategory={news.selectCategory}
                      country={news.selectedCountryCode}
                      onCountry={news.selectCountry}
                    />
                  </GlobalOverviewCard>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>

      {openWindow === 'chats' && <SessionsModal data={sessions} guest={!user} onClose={closeWindow} />}
      <NewTaskModal openFor={newTaskFor} onClose={() => setNewTaskFor(null)} onSave={saveNewTask} />
      <AgentDetailsModal
        tasks={tasks}
        agent={selectedAgent && (agents.find((agent) => agent.id === selectedAgent.id) ?? selectedAgent)}
        onClose={() => setSelectedAgent(null)}
        onGiveTask={(agent) => {
          setSelectedAgent(null);
          setNewTaskFor(agent);
        }}
        onOpenTasks={() => {
          setSelectedAgent(null);
          openPage('tasks');
        }}
      />
      <NotificationsModal
        isOpen={openWindow === 'notifications'}
        items={bell.items}
        onClose={closeWindow}
        onReadAll={() => markAllAsRead(bell.owner)}
        onClear={() => clearNotifications(bell.owner)}
        onOpenTask={(taskId) => {
          closeWindow();
          openTeamTask(taskId);
        }}
      />
      <NewsModal
        isOpen={openWindow === 'news'}
        onClose={closeWindow}
        articles={news.articles}
        loading={news.isLoading}
        older={news.isStale}
        onReload={() => void news.refreshNews()}
        country={news.selectedCountryCode}
        onCountry={news.selectCountry}
        own={newsPrefs}
      />
      <AnalyticsModal
        isOpen={openWindow === 'pc'}
        onClose={closeWindow}
        available={pc.available}
        gpuAvailable={pc.gpuAvailable}
        seconds={statusSeconds}
        metrics={pc.metrics}
      />
      <MemoryModal isOpen={openWindow === 'memory'} onClose={closeWindow} />
      {openWindow === 'offline-ai' && <OfflineAiModal mode={aiMode} onMode={changeMode} onClose={closeWindow} />}
      <DiagnosticsModal isOpen={openWindow === 'checks'} onClose={closeWindow} />
      <PermissionModal />
    </div>
  );
}

function Loading() {
  return (
    <div role="status" aria-label="SUSI is loading" className="page-bg grid min-h-dvh place-items-center">
      <span className="animate-pulse"><Brand /></span>
    </div>
  );
}

export default function SusiAiDashboard() {
  const { user, isLoading } = useAuth();
  return (
    <Suspense fallback={<Loading />}>
      <DashboardContent key={user?.id || (isLoading ? 'pending-account' : 'guest')} />
    </Suspense>
  );
}
