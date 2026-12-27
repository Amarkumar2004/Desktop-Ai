'use client';

import React from 'react';
import { X } from 'lucide-react';
import type { Agent, TaskItem } from '@/types/dashboard';
import AgentAvatar from '@/components/common/AgentAvatar';
import { AgentWork } from '@/components/team/TaskTeam';
import { isTeamAgentId } from '@/lib/agentTeam/types';

interface AgentDetailsModalProps {
  agent: Agent | null;
  tasks: TaskItem[];
  onClose: () => void;
}

export default function AgentDetailsModal({ agent, tasks, onClose }: AgentDetailsModalProps) {
  if (!agent) return null;
  const teamId = agent.id.toUpperCase();
  const openTasks = tasks.filter((task) =>
    task.assignedAgent.toLowerCase() === agent.id && !task.completed && task.progress < 100
  );

  return (
    <div className="fixed inset-0 z-50 bg-stone-900/40 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-200">
      <div className="bg-white w-full max-w-md rounded-2xl border border-stone-200 shadow-2xl p-5 space-y-4 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-stone-100">
          <div className="flex items-center gap-3">
            <AgentAvatar id={agent.id} size="lg" showStatus status={agent.status} />
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-stone-900">{agent.name}</h3>
              </div>
              <p className="text-xs text-stone-500 font-medium">{agent.role}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Current Workload */}
        <div className="space-y-1.5 text-xs">
          <div className="flex items-center justify-between text-stone-500 font-medium">
            <span>Current Assignment</span>
            <span className={`font-semibold ${agent.status === 'Busy' ? 'text-sky-700' : 'text-stone-600'}`}>{agent.status}</span>
          </div>
          {isTeamAgentId(teamId) && <AgentWork agent={teamId} />}
        </div>

        <p className="text-xs text-stone-600">{openTasks.length} open {openTasks.length === 1 ? 'task' : 'tasks'} assigned</p>

        {/* Specialty Capabilities */}
        <div className="space-y-1.5 text-xs">
          <span className="font-bold text-stone-800">Specialty Neural Domain:</span>
          <p className="text-stone-600 bg-stone-50/70 p-2.5 rounded-xl border border-stone-200/60 leading-relaxed">
            {agent.specialty}
          </p>
        </div>

        {/* Close Button */}
        <button
          onClick={onClose}
          className="w-full py-2 bg-stone-800 hover:bg-stone-900 text-white text-xs font-semibold rounded-xl transition-all shadow-xs"
        >
          Close Inspector
        </button>
      </div>
    </div>
  );
}
