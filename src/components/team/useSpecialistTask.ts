'use client';

import { useState } from 'react';
import { openTeamTask, startTeamTask, useTeam } from '@/lib/agentTeam/client';
import { useToast } from '@/lib/toast/ToastContext';

/** A task for one specialist alone: the text field, and what happens when it is sent. */
export function useSpecialistTask(id: string) {
  const { locked } = useTeam();
  const { error } = useToast();
  const [text, setText] = useState('');
  const [starting, setStarting] = useState(false);
  const start = async (): Promise<boolean> => {
    const prompt = text.trim();
    if (!prompt || starting) return false;
    setStarting(true);
    try {
      const run = await startTeamTask({ prompt, specialist: id });
      setText('');
      openTeamTask(run.taskId);
      return true;
    } catch (problem) {
      error('The task could not be started', problem instanceof Error ? problem.message : 'Try again.');
      return false;
    } finally {
      setStarting(false);
    }
  };
  return { text, setText, start, starting, locked };
}
