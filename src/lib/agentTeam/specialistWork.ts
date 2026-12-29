import { isFinished, type TeamRunSummary } from './types';

export interface SpecialistWork {
  taskId: string;
  title: string;
  activity: string;
}

/** What each called specialist does at this moment. */
export function specialistWork(runs: TeamRunSummary[]): Map<string, SpecialistWork> {
  const work = new Map<string, SpecialistWork>();
  for (const { taskId, title, status, helpers } of runs) {
    if (isFinished(status)) continue;
    for (const { specialist, status: state, activity } of helpers) {
      if (specialist && state === 'working') work.set(specialist, { taskId, title, activity });
    }
  }
  return work;
}
