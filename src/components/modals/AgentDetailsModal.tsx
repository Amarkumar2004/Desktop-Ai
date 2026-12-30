'use client';

import React from 'react';
import { ListChecks, Plus } from 'lucide-react';
import AgentAvatar from '@/components/common/AgentAvatar';
import { isDone } from '@/components/team/TaskRow';
import { AgentWork } from '@/components/team/TaskTeam';
import { isTeamAgentId, TEAM_AGENTS, type TeamAgentId } from '@/lib/agentTeam/types';
import type { Agent, TaskItem } from '@/types/dashboard';
import WindowFrame from './WindowFrame';

interface AgentDetailsModalProps {
  agent: Agent | null;
  tasks: TaskItem[];
  onClose: () => void;
  onGiveTask: (agent: TeamAgentId) => void;
  onOpenTasks: () => void;
}

/** One agent: what it is for, what it does now, and the way to give it something to do. */
export default function AgentDetailsModal({ agent, tasks, onClose, onGiveTask, onOpenTasks }: AgentDetailsModalProps) {
  const id = agent?.id.toUpperCase();
  if (!agent || !id || !isTeamAgentId(id)) return null;
  const open = tasks.filter((task) => task.assignedAgent === id && !isDone(task)).length;
  return (
    <WindowFrame
      title={`${agent.name}, ${TEAM_AGENTS[id].role}`}
      text={TEAM_AGENTS[id].does}
      picture={<AgentAvatar id={agent.id} size="lg" />}
      width="max-w-md"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onOpenTasks} className="btn btn-ghost"><ListChecks className="h-4 w-4" aria-hidden /> {open ? `${open} open ${open === 1 ? 'task' : 'tasks'}` : 'All tasks'}</button>
          <button type="button" onClick={() => onGiveTask(id)} className="btn btn-primary ml-auto"><Plus className="h-4 w-4" aria-hidden /> Give a task</button>
        </>
      }
    >
      <AgentWork agent={id} />
    </WindowFrame>
  );
}
