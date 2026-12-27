import { NextRequest, NextResponse } from 'next/server';
import { isSupabaseConfigured } from '@/backend/supabase/client';
import { multiAgentOrchestrator } from '@/backend/services/multiAgentOrchestrator';
import { workspaceFileWriter } from '@/backend/services/workspaceFileWriter';
import {
  getRecentAgentRuns,
  claimStaleAgentRun,
  getVerifiedInstallationId,
} from '@/backend/services/agentRuntimeService';
import { getTasks, getTaskSteps } from '@/backend/services/taskService';
import { isTeamPlan } from '@/backend/services/agentTeam/teamStore';
import {
  resolveApiCaller,
  withCallerContext,
  isCallerAuthorizedForRecord,
} from '@/lib/security/agentApiAuth';
import type { Json } from '@/backend/types/database';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function extractRecoveryContextFromPlan(plan: Json | undefined): Record<string, unknown> {
  if (!Array.isArray(plan)) return {};
  for (const item of plan) {
    if (
      item &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      (item as Record<string, unknown>).meta === 'recovery_context' &&
      typeof (item as Record<string, unknown>).context === 'object'
    ) {
      return { ...((item as Record<string, unknown>).context as Record<string, unknown>) };
    }
  }
  return {};
}

/**
 * Re-queues tasks whose last persisted run heartbeat is older than two minutes.
 * Single-winner recovery claim (`claimStaleAgentRun`) prevents duplicate worker execution.
 * Checkpoint recovery resumes from the last completed stage rather than restarting from scratch.
 */
export async function POST(req: NextRequest) {
  try {
    const caller = await resolveApiCaller(req);
    if (!caller) {
      return NextResponse.json(
        { success: false, error: 'Authentication required for recovery.' },
        { status: 401 }
      );
    }

    return await withCallerContext(caller, async () => {
      const staleBeforeMs = Date.now() - 120_000;
      const staleBefore = new Date(staleBeforeMs).toISOString();

      const isSupabase = caller.type === 'supabase_user' && isSupabaseConfigured() && Boolean(caller.supabaseCtx);
      const supabase = caller.supabaseCtx?.supabase ?? null;

      interface StaleRunItem {
        id: string;
        task_id: string;
        status: string;
        updated_at: string;
        plan?: Json;
      }

      let staleRuns: StaleRunItem[] = [];

      if (supabase) {
        const { data, error } = await supabase
          .from('agent_runs')
          .select('id, task_id, status, updated_at, plan')
          .eq('user_id', caller.id)
          .in('status', ['queued', 'planning', 'running'])
          .lt('updated_at', staleBefore)
          .order('updated_at', { ascending: true })
          .limit(20);

        if (error) {
          return NextResponse.json(
            { success: false, error: `Failed to inspect stale runs: ${error.message}` },
            { status: 500 }
          );
        }
        // Team tasks are continued by the team engine when the user presses Continue.
        staleRuns = ((data || []) as StaleRunItem[]).filter((r) => !isTeamPlan(r.plan)).slice(0, 5);
      } else {
        const allRecent = await getRecentAgentRuns({
          userId: caller.id,
          limit: 30,
          matchesOwner: (ownerId, installationId) =>
            isCallerAuthorizedForRecord(ownerId, caller, installationId),
        });
        staleRuns = allRecent
          .filter(
            (r) =>
              !isTeamPlan(r.plan) &&
              ['queued', 'planning', 'running', 'interrupted'].includes(r.status) &&
              new Date(r.updated_at).getTime() < staleBeforeMs
          )
          .slice(0, 5)
          .map((r) => ({
            id: r.id,
            task_id: r.task_id,
            status: r.status,
            updated_at: r.updated_at,
            plan: r.plan,
          }));
      }

      const recovery: Array<{
        taskId: string;
        previousRunId: string;
        status: string;
        checkpointStep?: number;
      }> = [];

      const localTasks = !supabase ? await getTasks() : [];
      const currentInstallation = getVerifiedInstallationId();

      for (const run of staleRuns) {
        let task: { id: string; title: string; description?: string | null; status?: string; userId?: string | null } | null = null;

        if (supabase) {
          const { data: t } = await supabase
            .from('tasks')
            .select('id, title, description, user_id, status')
            .eq('id', run.task_id)
            .eq('user_id', caller.id)
            .maybeSingle();
          task = t ? { ...t, userId: t.user_id } : null;
        } else {
          const found = localTasks.find(
            (t) => t.id === run.task_id && isCallerAuthorizedForRecord(t.userId, caller, currentInstallation)
          );
          task = found
            ? {
                id: found.id,
                title: found.title,
                description: null,
                status: found.completed ? 'completed' : 'in_progress',
                userId: found.userId,
              }
            : null;
        }

        if (!task || ['completed', 'cancelled'].includes(String(task.status))) continue;

        // Atomic single-winner claim of stale run (Postgres & local disk safe)
        const claimed = await claimStaleAgentRun(run.id, staleBefore, 'failed');
        if (!claimed) continue;

        const steps = await getTaskSteps(task.id);
        const lastCompletedStep = [...steps]
          .filter((s) => s.status === 'completed')
          .sort((a, b) => b.step_index - a.step_index)[0];

        const checkpointStep = lastCompletedStep ? lastCompletedStep.step_index : 0;
        const savedContext = extractRecoveryContextFromPlan(run.plan);
        const explicitOverwriteConfirmed = Boolean(savedContext.explicitOverwriteConfirmed);

        recovery.push({
          taskId: String(task.id),
          previousRunId: String(run.id),
          status: 'requeued_from_checkpoint',
          checkpointStep,
        });

        const recoveredTaskId = String(task.id);
        void multiAgentOrchestrator
          .executePipeline({
            taskId: recoveredTaskId,
            title: String(task.title || 'Recovered task'),
            objective: String(
              savedContext.objective ||
                task.description ||
                task.title ||
                'Resume interrupted task from checkpoint.'
            ),
            userId: caller.id,
            context: {
              ...savedContext,
              recoveredFromRunId: run.id,
              recovery: true,
              checkpointStep,
            },
            issueOverwriteApproval: explicitOverwriteConfirmed
              ? (filePath: string) =>
                  workspaceFileWriter.issueExplicitUserConfirmationApproval({
                    userId: caller.id,
                    taskId: recoveredTaskId,
                    filePath,
                    explicitUserConfirmed: true,
                  })
              : undefined,
          })
          .catch((error) => {
            console.error('[AgentRecovery] Failed to resume stale task:', error);
          });
      }

      return NextResponse.json({
        success: true,
        source: isSupabase ? 'supabase' : 'desktop_disk',
        checkedAt: new Date().toISOString(),
        staleRunCount: staleRuns.length,
        recovered: recovery.length,
        recovery,
      });
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: `Recovery inspection failed: ${msg}` }, { status: 500 });
  }
}
