'use client';

import React, { useState, useEffect } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Check,
  CheckCircle2,
  ExternalLink,
  Flame,
  Layers,
  MapPin,
  Plus,
  Search,
  Terminal,
  Users,
  Zap,
} from 'lucide-react';
import AgentAvatar from '@/components/common/AgentAvatar';
import SpecialistDirectory from '@/components/team/SpecialistDirectory';
import { AgentLog, agentTask, AgentWork, TaskTeamButton, TaskTeamLine, useTaskRuns } from '@/components/team/TaskTeam';
import { SPECIALISTS } from '@/data/specialists';
import { useTeam } from '@/lib/agentTeam/client';
import { isTeamAgentId } from '@/lib/agentTeam/types';
import { Agent, TaskItem, AgentId } from '@/types/dashboard';
import { ROOMS_DATA } from '@/data/initialData';

interface WorkforceAgentsViewProps {
  agents: Agent[];
  tasks: TaskItem[];
  onSelectAgent: (agent: Agent) => void;
  onDispatchTaskToAgent: (agentId: AgentId) => void;
  onBoostTask: (taskId: string) => void;
  onCompleteTask: (taskId: string) => void;
  onNavigateToTown: () => void;
}

export default function WorkforceAgentsView({
  agents,
  tasks,
  onSelectAgent,
  onDispatchTaskToAgent,
  onBoostTask,
  onCompleteTask,
  onNavigateToTown,
}: WorkforceAgentsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | 'Online' | 'Busy' | 'Idle'>('All');
  const [selectedStation, setSelectedStation] = useState<string>('All');
  const [activeTabPerAgent, setActiveTabPerAgent] = useState<Record<string, 'activity' | 'tasks' | 'logs' | 'specs'>>({
    lex: 'activity',
    susi: 'activity',
    spy: 'activity',
    euro: 'activity',
    yoru: 'activity',
  });

  const [realAgentLogs, setRealAgentLogs] = useState<Record<string, Array<{ time: string; text: string; from: string; to: string; type: string }>>>({});

  const { runs, locked } = useTeam();
  const taskRuns = useTaskRuns();
  const workingAgents = agents.filter((agent) => agent.status === 'Busy').length;
  const openTasks = tasks.filter((task) => !task.completed && task.progress < 100).length;
  const workingHelpers = runs.reduce((count, run) => count + run.helpers.filter((helper) => helper.status === 'working').length, 0);
  const testedResults = runs.filter((run) => run.verdict === 'passed').length;

  useEffect(() => {
    const handleMsg = (e: Event) => {
      const custom = e as CustomEvent<{
        runId: string;
        message: {
          from_agent?: string;
          fromAgent?: string;
          to_agent?: string;
          toAgent?: string;
          content: string;
          type?: string;
          created_at?: string;
        };
      }>;
      const msg = custom.detail?.message;
      if (!msg) return;
      const fromKey = String(msg.from_agent || msg.fromAgent || '').toLowerCase();
      const toKey = String(msg.to_agent || msg.toAgent || '').toLowerCase();
      const time = new Date(msg.created_at || Date.now()).toLocaleTimeString();
      const entry = {
        time,
        text: `[${msg.from_agent || msg.fromAgent} → ${msg.to_agent || msg.toAgent}] ${msg.content}`,
        from: String(msg.from_agent || msg.fromAgent || 'UNKNOWN'),
        to: String(msg.to_agent || msg.toAgent || 'ALL'),
        type: msg.type || 'info',
      };

      setRealAgentLogs((prev) => {
        const next = { ...prev };
        if (fromKey) {
          next[fromKey] = [entry, ...(next[fromKey] || []).slice(0, 19)];
        }
        if (toKey && toKey !== fromKey && toKey !== 'all') {
          next[toKey] = [entry, ...(next[toKey] || []).slice(0, 19)];
        }
        return next;
      });
    };

    window.addEventListener('susi-agent-message-added', handleMsg);
    return () => {
      window.removeEventListener('susi-agent-message-added', handleMsg);
    };
  }, []);

  // Filtered agents
  const filteredAgents = agents.filter((agent) => {
    const matchesSearch =
      agent.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      agent.role.toLowerCase().includes(searchQuery.toLowerCase()) ||
      agent.specialty.toLowerCase().includes(searchQuery.toLowerCase()) ||
      agent.currentTask.toLowerCase().includes(searchQuery.toLowerCase());

    const matchesStatus = statusFilter === 'All' || agent.status === statusFilter;
    const matchesStation = selectedStation === 'All' || agent.room === selectedStation;

    return matchesSearch && matchesStatus && matchesStation;
  });

  const setAgentTab = (agentId: string, tab: 'activity' | 'tasks' | 'logs' | 'specs') => {
    setActiveTabPerAgent((prev) => ({ ...prev, [agentId]: tab }));
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* ========================================================================= */}
      {/* 1. FLEET COMMAND MASTER HERO HEADER                                       */}
      {/* ========================================================================= */}
      <div className="bg-white rounded-2xl border border-stone-200/80 shadow-[0_4px_24px_rgba(0,0,0,0.03)] p-5 lg:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-stone-100">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shadow-xs">
                <Users className="w-5 h-5" />
              </div>
              <h1 className="text-xl lg:text-2xl font-black text-stone-900 tracking-tight">
                Autonomous Workforce Fleet
              </h1>
              <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border flex items-center gap-1.5 ${
                workingAgents ? 'bg-sky-100 text-sky-800 border-sky-300/80' : 'bg-stone-100 text-stone-700 border-stone-300/80'
              }`}>
                {workingAgents > 0 && <span className="w-2 h-2 rounded-full bg-sky-500 animate-pulse" />}
                {workingAgents ? `${workingAgents} of ${agents.length} working now` : locked ? 'Sign in to give the agents a task' : 'Ready for a task'}
              </span>
            </div>
            <p className="text-xs lg:text-sm text-stone-500 max-w-2xl">
              Agent assignments, recorded task progress, and runtime messages.
            </p>
          </div>

          {/* Quick Global Actions */}
          <div className="flex items-center gap-2.5 flex-wrap">
            <a
              href="#specialists"
              className="px-3.5 py-2 text-xs font-bold text-stone-700 bg-stone-100 hover:bg-stone-200 border border-stone-200 rounded-xl flex items-center gap-2 transition-all shadow-2xs active:scale-95"
            >
              <Users className="w-4 h-4 text-amber-500" />
              {SPECIALISTS.length} specialists
            </a>
            <button
              onClick={onNavigateToTown}
              className="px-3.5 py-2 text-xs font-bold text-stone-700 bg-stone-100 hover:bg-stone-200 border border-stone-200 rounded-xl flex items-center gap-2 transition-all shadow-2xs cursor-pointer active:scale-95"
            >
              <MapPin className="w-4 h-4 text-amber-500" />
              View Agent Town Map
            </button>
            <button
              onClick={() => onDispatchTaskToAgent('susi')}
              className="px-4 py-2 text-xs font-bold text-white bg-amber-500 hover:bg-amber-600 rounded-xl flex items-center gap-2 transition-all shadow-xs cursor-pointer active:scale-95"
            >
              <Plus className="w-4 h-4" />
              Dispatch Fleet Task
            </button>
          </div>
        </div>

        {/* Fleet KPI Quick Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4">
          <div className="p-3 rounded-xl bg-stone-50/80 border border-stone-100 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center font-bold text-xs">
              <Zap className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[11px] font-semibold text-stone-500">Agents working</div>
              <div className="text-base font-black text-stone-900 font-mono">{workingAgents} of {agents.length}</div>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-stone-50/80 border border-stone-100 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-xs">
              <Activity className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[11px] font-semibold text-stone-500">Open tasks</div>
              <div className="text-base font-black text-stone-900 font-mono">{openTasks}</div>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-stone-50/80 border border-stone-100 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center font-bold text-xs">
              <Users className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[11px] font-semibold text-stone-500">Specialists working</div>
              <div className="text-base font-black text-stone-900 font-mono">{workingHelpers} of {SPECIALISTS.length}</div>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-stone-50/80 border border-stone-100 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold text-xs">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[11px] font-semibold text-stone-500">Finished and tested</div>
              <div className="text-base font-black text-emerald-700 font-mono">{testedResults}</div>
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 2. SEARCH & FILTER TOOLBAR                                                */}
      {/* ========================================================================= */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white p-3.5 rounded-2xl border border-stone-200/70 shadow-xs">
        {/* Search Bar */}
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search agents"
            placeholder="Search agents by name, specialty, current task, or station..."
            className="w-full pl-9 pr-3.5 py-2 rounded-xl text-xs bg-stone-50 border border-stone-200/80 focus:bg-white focus:outline-none focus:border-amber-400 text-stone-800 placeholder-stone-400"
          />
          {searchQuery && (
            <button
              aria-label="Clear the search"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-stone-400 hover:text-stone-700"
            >
              ✕
            </button>
          )}
        </div>

        {/* Filter Buttons */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Status filter */}
          <div className="flex items-center bg-stone-100 p-0.5 rounded-xl border border-stone-200/60 text-xs">
            {(['All', 'Online', 'Busy', 'Idle'] as const).map((st) => (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1 font-bold rounded-lg transition-all ${
                  statusFilter === st
                    ? 'bg-white text-stone-900 shadow-2xs'
                    : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          {/* Station dropdown */}
          <select
            aria-label="Station"
            value={selectedStation}
            onChange={(e) => setSelectedStation(e.target.value)}
            className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-stone-50 border border-stone-200/80 text-stone-700 focus:outline-none focus:border-amber-400"
          >
            <option value="All">All Stations</option>
            <option value="research-lab">Research Lab (SEC-A1)</option>
            <option value="data-center">Data Center (SEC-B2)</option>
            <option value="strategy-room">Strategy Room (SEC-C3)</option>
            <option value="creative-studio">Creative Studio (SEC-D4)</option>
          </select>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 3. FULL AGENT CARDS GRID (Deep Detail & Sub-Activity Breakdown)            */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {filteredAgents.map((agent) => {
          const room = ROOMS_DATA[agent.room];
          const agentTasks = tasks.filter(
            (t) => String(t.assignedAgent).toLowerCase() === agent.id.toLowerCase()
          );
          const activeTab = activeTabPerAgent[agent.id] || 'activity';
          const agentLogs = realAgentLogs[agent.id.toLowerCase()] || [];
          const teamId = agent.id.toUpperCase();
          const team = isTeamAgentId(teamId) ? teamId : null;
          const current = team && agentTask(runs, team)?.agents[team];
          // Started by the older swarm, which only records a percentage.
          const swarmTask = agentTasks.find((task) => !taskRuns.has(task.id) && !task.completed && task.progress > 0 && task.progress < 100);

          return (
            <div
              key={agent.id}
              className="bg-white rounded-2xl border border-stone-200/80 shadow-[0_4px_24px_rgba(0,0,0,0.03)] overflow-hidden flex flex-col justify-between transition-all hover:border-amber-300 hover:shadow-md"
            >
              {/* Card Header: Agent Identity */}
              <div className="p-5 border-b border-stone-100 bg-gradient-to-r from-stone-50/80 via-white to-stone-50/30">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    {/* Large Avatar */}
                    <div className="relative cursor-pointer" onClick={() => onSelectAgent(agent)}>
                      <AgentAvatar id={agent.id} size="xl" showStatus status={agent.status} />
                    </div>

                    <div>
                      <div className="flex items-center gap-2">
                        <h3
                          onClick={() => onSelectAgent(agent)}
                          className="text-lg font-black text-stone-900 hover:text-amber-600 transition-colors cursor-pointer"
                        >
                          {agent.name}
                        </h3>
                      </div>
                      <p className="text-xs font-semibold text-stone-600 mt-0.5">{agent.title}</p>
                      <div className="flex items-center gap-2 mt-1 flex-wrap">
                        <span className="text-[11px] font-medium text-stone-500">
                          Station: <b className="text-stone-800">{room?.name || 'Central Plaza'}</b>
                        </span>
                        <span className="text-stone-300">•</span>
                        <span className="text-[11px] font-mono text-stone-500">{room?.code || 'SEC-00'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Status Pill & Inspector Trigger */}
                  <div className="flex flex-col items-end gap-1.5">
                    <span
                      className={`text-xs font-bold px-2.5 py-1 rounded-full border flex items-center gap-1.5 ${
                        agent.status === 'Online'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : agent.status === 'Busy'
                          ? 'bg-blue-50 text-blue-800 border-blue-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          agent.status === 'Online'
                            ? 'bg-emerald-500 animate-pulse'
                            : agent.status === 'Busy'
                            ? 'bg-blue-500 animate-spin'
                            : 'bg-amber-500'
                        }`}
                      />
                      {agent.status}
                    </span>
                    {current && <span className="text-[11px] font-mono font-bold text-stone-600">{Math.round(current.progress)}% done</span>}
                  </div>
                </div>

                {/* Sub-navigation Tabs for this Agent */}
                <div className="flex items-center gap-1.5 mt-4 pt-3 border-t border-stone-100">
                  {[
                    { key: 'activity', label: '⚡ Live Activity (Kya kr rha h)', icon: Flame },
                    { key: 'tasks', label: `📋 Tasks (${agentTasks.length})`, icon: CheckCircle2 },
                    { key: 'logs', label: '💻 Action Logs', icon: Terminal },
                    { key: 'specs', label: '📊 Specs & Skills', icon: BarChart3 },
                  ].map((tab) => {
                    const isActive = activeTab === tab.key;
                    return (
                      <button
                        key={tab.key}
                        onClick={() => setAgentTab(agent.id, tab.key as 'activity' | 'tasks' | 'logs' | 'specs')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                          isActive
                            ? 'bg-stone-900 text-white shadow-xs'
                            : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Card Body (Dynamic depending on selected sub-tab) */}
              <div className="p-5 flex-1 min-h-[260px] flex flex-col justify-between space-y-4">
                {/* ── TAB 1: LIVE ACTIVITY (KYA KAAM KAR RAHA HAI) ── */}
                {activeTab === 'activity' && (
                  <div className="space-y-3">
                    {team && <AgentWork agent={team} />}
                    {swarmTask && (
                      <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs">
                        <p className="font-bold text-stone-900">{swarmTask.title}</p>
                        <p className="mt-1 text-stone-600">Recorded progress: {swarmTask.progress}%</p>
                        <progress className="mt-2 h-2 w-full" max={100} value={swarmTask.progress} />
                      </div>
                    )}
                  </div>
                )}

                {/* ── TAB 2: TASKS QUEUE FOR THIS AGENT ── */}
                {activeTab === 'tasks' && (
                  <div className="space-y-3 animate-in fade-in duration-150">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-bold text-stone-800 uppercase tracking-wider">
                        Assigned Tasks Queue
                      </div>
                      <button
                        onClick={() => onDispatchTaskToAgent(agent.id)}
                        className="text-[10.5px] font-bold text-amber-700 hover:text-amber-900 bg-amber-50 hover:bg-amber-100 px-2.5 py-1 rounded-lg border border-amber-200 transition-colors flex items-center gap-1"
                      >
                        <Plus className="w-3 h-3" /> Add Task
                      </button>
                    </div>

                    <div className="space-y-2 max-h-[220px] overflow-y-auto pr-1">
                      {agentTasks.length === 0 ? (
                        <div className="text-center py-8 text-stone-400 text-xs">
                          No tasks currently queued for {agent.name}.
                        </div>
                      ) : (
                        agentTasks.map((t) => {
                          const isDone = t.progress >= 100 || t.completed;
                          const run = taskRuns.get(t.id);
                          return (
                            <div
                              key={t.id}
                              className={`p-2.5 rounded-xl border transition-all ${
                                isDone
                                  ? 'bg-emerald-50/40 border-emerald-200'
                                  : 'bg-stone-50/60 border-stone-200/80 hover:bg-white'
                              } space-y-1.5`}
                            >
                              <div className="flex items-center justify-between text-xs gap-2">
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <button
                                    onClick={() => onCompleteTask(t.id)}
                                    className={`w-4 h-4 rounded flex items-center justify-center transition-colors shrink-0 ${
                                      isDone
                                        ? 'bg-emerald-500 text-white'
                                        : 'border border-stone-300 hover:border-emerald-500 text-transparent'
                                    }`}
                                  >
                                    <Check className="w-3 h-3" />
                                  </button>
                                  <span
                                    className={`font-bold text-[12px] truncate ${
                                      isDone ? 'line-through text-stone-400' : 'text-stone-900'
                                    }`}
                                  >
                                    {t.title}
                                  </span>
                                </div>
                                <span
                                  className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded ${
                                    t.priority === 'Critical'
                                      ? 'bg-rose-100 text-rose-700'
                                      : t.priority === 'High'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-stone-100 text-stone-700'
                                  }`}
                                >
                                  {t.priority}
                                </span>
                              </div>

                              <p className="text-[11px] text-stone-500 line-clamp-1">{t.description}</p>

                              <div className="flex items-center justify-between gap-2 pt-1">
                                <div
                                  onClick={() => onBoostTask(t.id)}
                                  title="Increase task priority"
                                  className="flex-1 h-1.5 bg-stone-200 rounded-full overflow-hidden cursor-pointer"
                                >
                                  <div
                                    className={`h-full rounded-full transition-all ${
                                      isDone ? 'bg-emerald-500' : 'bg-amber-500'
                                    }`}
                                    style={{ width: `${t.progress}%` }}
                                  />
                                </div>
                                <span className="text-[10px] font-mono font-bold text-stone-600">
                                  {t.progress}%
                                </span>
                              </div>
                              {(run || !isDone) && (
                                <div className="flex items-center justify-between gap-2">
                                  <TaskTeamLine run={run} className="flex-1" />
                                  <TaskTeamButton task={t} run={run} className="ml-auto" />
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                {/* ── TAB 3: LIVE TERMINAL EXECUTION LOGS ── */}
                {activeTab === 'logs' && (
                  <div className="max-h-[220px] space-y-1.5 overflow-y-auto rounded-xl border border-stone-800 bg-stone-900 p-3 font-mono text-[11px] text-stone-200">
                    {agentLogs.map((log, index) => (
                      <div key={index} className="flex items-start gap-2 leading-relaxed">
                        <span className="text-stone-400">[{log.time}]</span>
                        <span>{log.text}</span>
                      </div>
                    ))}
                    {team && <AgentLog agent={team} empty={agentLogs.length === 0 && <p className="text-stone-400">{agent.name} has not worked on a task yet.</p>} />}
                  </div>
                )}

                {activeTab === 'specs' && (
                  <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs text-stone-700">
                    <p className="font-bold text-stone-900">{agent.role}</p>
                    <p className="mt-1">{agent.specialty}</p>
                    <p className="mt-2 text-stone-500">Per-agent hardware measurements are unavailable.</p>
                  </div>
                )}

                {/* Footer Action Strip */}
                <div className="flex items-center justify-between gap-3 pt-3 border-t border-stone-100">
                  <span className="text-xs text-stone-600">{agentTasks.length} assigned {agentTasks.length === 1 ? 'task' : 'tasks'}</span>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => onDispatchTaskToAgent(agent.id)}
                      className="px-3 py-1.5 text-xs font-bold text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-xl border border-amber-300/80 flex items-center gap-1 transition-all cursor-pointer active:scale-95 shadow-2xs"
                    >
                      <Plus className="w-3.5 h-3.5" /> Dispatch
                    </button>
                    <button
                      onClick={() => onSelectAgent(agent)}
                      className="px-3 py-1.5 text-xs font-bold text-stone-700 bg-stone-100 hover:bg-stone-200 rounded-xl border border-stone-200 flex items-center gap-1 transition-all cursor-pointer active:scale-95"
                    >
                      Inspect <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <SpecialistDirectory id="specialists" />

      {/* ========================================================================= */}
      {/* 4. WORKFORCE STATIONS & FACILITY OVERVIEW                                  */}
      {/* ========================================================================= */}
      <div className="bg-white rounded-2xl border border-stone-200/80 shadow-[0_4px_24px_rgba(0,0,0,0.03)] p-5 lg:p-6 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-stone-100">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center font-bold">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-stone-900">Workforce Stations & Specialized Rooms</h3>
              <p className="text-[11px] text-stone-500">
                Spatial rooms allocated for high-concurrency research, security, routing, and design
              </p>
            </div>
          </div>
          <button
            onClick={onNavigateToTown}
            className="text-xs font-bold text-amber-600 hover:text-amber-800 flex items-center gap-1"
          >
            Enter 2D Agent Town <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {Object.entries(ROOMS_DATA).map(([roomId, room]) => {
            const assignedAgent = agents.find((a) => a.id === room.assignedAgentId);
            return (
              <div
                key={roomId}
                className="p-3.5 rounded-xl border border-stone-200/80 bg-stone-50/50 hover:bg-white hover:border-amber-300 transition-all space-y-2.5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-stone-200 text-stone-700">
                      {room.code}
                    </span>
                  </div>
                  <div className="font-bold text-stone-900 text-xs mt-2">{room.name}</div>
                  <p className="text-[11px] text-stone-500 leading-snug mt-1 line-clamp-2">
                    {room.description}
                  </p>
                </div>

                <div className="pt-2 border-t border-stone-200/60 space-y-1 text-[11px]">
                  <div className="flex items-center justify-between text-stone-600">
                    <span>Assigned Lead:</span>
                    <span className="font-bold text-stone-900">{assignedAgent?.name || 'Unassigned'}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
