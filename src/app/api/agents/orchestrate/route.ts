import { NextRequest, NextResponse } from 'next/server';
import { withAiAccess } from '@/backend/services/aiProviderService';
import { multiAgentOrchestrator } from '@/backend/services/multiAgentOrchestrator';
import { aiAccessSchema } from '@/backend/services/providerCredentials';
import { workspaceFileWriter } from '@/backend/services/workspaceFileWriter';
import { createTask, getTaskSteps, getTasks } from '@/backend/services/taskService';
import {
  getAgentRun,
  getAgentRunsForTask,
  getAgentMessages,
  getAgentMemory,
  WorkforceAgentId,
} from '@/backend/services/agentRuntimeService';
import {
  resolveApiCaller,
  withCallerContext,
  isCallerAuthorizedForRecord,
  type ApiCallerIdentity,
} from '@/lib/security/agentApiAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Strictly verifies that the target task is owned by the authenticated caller.
 * Never allows unknown or missing owners to count as permission.
 */
async function verifyTaskOwnership(taskId: string, caller: ApiCallerIdentity): Promise<boolean> {
  if (!taskId || !caller.id) return false;
  const tasks = await getTasks();
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return false;
  return isCallerAuthorizedForRecord(task.userId, caller);
}

/**
 * POST /api/agents/orchestrate
 * Dispatches an autonomous multi-agent pipeline, reviews native workspace checks, or cancels an active pipeline.
 */
export async function POST(req: NextRequest) {
  try {
    const caller = await resolveApiCaller(req);
    if (!caller) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Valid Supabase session or authenticated desktop session required.' },
        { status: 401 }
      );
    }

    return await withCallerContext(caller, async () => {
      const body = await req.json().catch(() => ({}));

      // Explicit pipeline cancellation command
      if (body.action === 'cancel') {
        const targetTaskId = String(body.taskId || '').trim();
        if (!targetTaskId) {
          return NextResponse.json(
            { success: false, error: 'taskId is required for pipeline cancellation.' },
            { status: 400 }
          );
        }

        const isOwner = await verifyTaskOwnership(targetTaskId, caller);
        if (!isOwner) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: You do not have permission to cancel this task.' },
            { status: 403 }
          );
        }

        const cancelled = multiAgentOrchestrator.cancelPipeline(
          targetTaskId,
          (body.reason as string) || 'Cancellation requested via API.'
        );
        return NextResponse.json({
          success: true,
          cancelled,
          taskId: targetTaskId,
          message: cancelled
            ? `Pipeline for task ${targetTaskId} aborted.`
            : `No active in-flight pipeline found for task ${targetTaskId}.`,
        });
      }

      // Which AI the agents may use. Older callers do not say it and get the keys of this server.
      const parsedAccess = aiAccessSchema.optional().safeParse(body.access);
      if (!parsedAccess.success) {
        return NextResponse.json({ success: false, error: 'The AI settings in this request are not valid.' }, { status: 400 });
      }
      const access = parsedAccess.data;

      // Real native check stdout/stderr/exit_code -> EURO diagnosis -> LEX correction -> EURO re-review
      if (body.action === 'review_check') {
        const targetTaskId = String(body.taskId || '').trim();
        if (!targetTaskId) {
          return NextResponse.json(
            { success: false, error: 'taskId is required for native check review.' },
            { status: 400 }
          );
        }

        const isOwner = await verifyTaskOwnership(targetTaskId, caller);
        if (!isOwner) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: You do not have permission to review checks for this task.' },
            { status: 403 }
          );
        }

        const checkResult = body.checkResult;
        if (!checkResult || typeof checkResult !== 'object' || typeof checkResult.action !== 'string') {
          return NextResponse.json(
            { success: false, error: 'Valid native checkResult object (action, exit_code, stdout, stderr) is required.' },
            { status: 400 }
          );
        }

        const artifacts = Array.isArray(body.artifacts) ? body.artifacts : [];
        const workspaceRoot =
          typeof body.workspaceRoot === 'string' && body.workspaceRoot.trim()
            ? body.workspaceRoot.trim()
            : workspaceFileWriter.getDefaultWorkspaceRoot();
        const explicitOverwriteConfirmed = Boolean(body.explicitOverwriteConfirmed);

        const reviewResult = await withAiAccess(access, () => multiAgentOrchestrator.reviewWorkspaceCheckAndCorrect({
          taskId: targetTaskId,
          title: (body.title as string)?.trim() || 'Workspace Check Remediation',
          objective: (body.objective as string)?.trim() || 'Resolve native check diagnostics',
          userId: caller.id,
          workspaceRoot,
          checkResult: {
            action: String(checkResult.action),
            exit_code: typeof checkResult.exit_code === 'number' ? checkResult.exit_code : null,
            stdout: String(checkResult.stdout || ''),
            stderr: String(checkResult.stderr || ''),
            timed_out: Boolean(checkResult.timed_out),
            duration_ms: typeof checkResult.duration_ms === 'number' ? checkResult.duration_ms : undefined,
          },
          artifacts,
          applyChanges: body.applyChanges !== false,
          agentModels: body.agentModels,
          issueOverwriteApproval: explicitOverwriteConfirmed
            ? (filePath: string) =>
                workspaceFileWriter.issueExplicitUserConfirmationApproval({
                  userId: caller.id,
                  taskId: targetTaskId,
                  filePath,
                  explicitUserConfirmed: true,
                })
            : undefined,
          signal: req.signal,
        }));

        return NextResponse.json(reviewResult, { status: reviewResult.success ? 200 : 200 });
      }

      const title = (body.title as string)?.trim() || 'Autonomous Multi-Agent Task';
      const objective = (body.objective as string)?.trim() || title;
      const incomingContext =
        body.context && typeof body.context === 'object' ? { ...(body.context as Record<string, unknown>) } : {};
      // Never honor raw boolean overwrite flags from untrusted JSON context fields
      delete incomingContext.allowOverwrite;
      const explicitOverwriteConfirmed = Boolean(
        body.explicitOverwriteConfirmed ?? incomingContext.explicitOverwriteConfirmed
      );
      incomingContext.explicitOverwriteConfirmed = explicitOverwriteConfirmed;

      let taskId = (body.taskId as string)?.trim();

      // If existing taskId provided, verify caller owns it
      if (taskId) {
        const isOwner = await verifyTaskOwnership(taskId, caller);
        if (!isOwner) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: You do not have permission to execute this task.' },
            { status: 403 }
          );
        }
      } else {
        const created = await createTask({
          title,
          assignedAgent: 'SUSI',
          priority: (body.priority as 'Critical' | 'High' | 'Medium' | 'Low') || 'High',
          category: 'Operations',
          description: objective,
          userId: caller.id,
        });
        taskId = created.id;
      }

      const resolvedTaskId = taskId;
      const result = await withAiAccess(access, () => multiAgentOrchestrator.executePipeline({
        taskId: resolvedTaskId,
        title,
        objective,
        userId: caller.id,
        context: incomingContext,
        signal: req.signal,
        issueOverwriteApproval: explicitOverwriteConfirmed
          ? (filePath: string) =>
              workspaceFileWriter.issueExplicitUserConfirmationApproval({
                userId: caller.id,
                taskId: resolvedTaskId,
                filePath,
                explicitUserConfirmed: true,
              })
          : undefined,
      }));

      const statusCode = result.success ? 200 : result.status === 'cancelled' ? 499 : 500;
      return NextResponse.json(result, { status: statusCode });
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const isCancelled = req.signal.aborted || msg.toLowerCase().includes('cancel');
    return NextResponse.json(
      {
        success: false,
        status: isCancelled ? 'cancelled' : 'failed',
        error: `Multi-agent orchestration failed: ${msg}`,
      },
      { status: isCancelled ? 499 : 500 }
    );
  }
}

/**
 * DELETE /api/agents/orchestrate?taskId=...
 * Immediately aborts an in-flight pipeline for the specified task with mandatory ownership check.
 */
export async function DELETE(req: NextRequest) {
  try {
    const caller = await resolveApiCaller(req);
    if (!caller) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Authentication required.' },
        { status: 401 }
      );
    }

    return await withCallerContext(caller, async () => {
      const { searchParams } = new URL(req.url);
      const taskId = searchParams.get('taskId');
      if (!taskId) {
        return NextResponse.json(
          { success: false, error: 'taskId query parameter is required for cancellation.' },
          { status: 400 }
        );
      }

      const isOwner = await verifyTaskOwnership(taskId, caller);
      if (!isOwner) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: You do not have permission to cancel this task.' },
          { status: 403 }
        );
      }

      const cancelled = multiAgentOrchestrator.cancelPipeline(taskId, 'Pipeline cancelled via HTTP DELETE.');
      return NextResponse.json({
        success: true,
        cancelled,
        taskId,
        message: cancelled
          ? `Pipeline for task ${taskId} successfully cancelled.`
          : `No active pipeline was found for task ${taskId}.`,
      });
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { success: false, error: `Failed to cancel pipeline: ${msg}` },
      { status: 500 }
    );
  }
}

/**
 * GET /api/agents/orchestrate?taskId=... or ?runId=... or ?agentId=...
 * Inspects real backend agent runs, messages, memory, and task steps with ownership isolation.
 */
export async function GET(req: NextRequest) {
  try {
    const caller = await resolveApiCaller(req);
    if (!caller) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Valid authentication required.' },
        { status: 401 }
      );
    }

    return await withCallerContext(caller, async () => {
      const { searchParams } = new URL(req.url);
      const taskId = searchParams.get('taskId');
      const runId = searchParams.get('runId');
      const agentId = searchParams.get('agentId') as WorkforceAgentId | null;

      if (runId) {
        const run = await getAgentRun(runId);
        if (!run) {
          return NextResponse.json(
            { success: false, error: 'Agent run not found or access denied.' },
            { status: 404 }
          );
        }

        if (!isCallerAuthorizedForRecord(run.user_id, caller)) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: You do not have permission to view this run or its messages.' },
            { status: 403 }
          );
        }

        const messages = await getAgentMessages(runId);
        return NextResponse.json({
          run,
          messages,
        });
      }

      if (taskId) {
        const isOwner = await verifyTaskOwnership(taskId, caller);
        if (!isOwner) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: You do not have permission to view this task.' },
            { status: 403 }
          );
        }

        const runs = await getAgentRunsForTask(taskId);
        const steps = await getTaskSteps(taskId);
        const latestRunId = runs[0]?.id;
        const messages = latestRunId ? await getAgentMessages(latestRunId) : [];
        return NextResponse.json({
          taskId,
          runs,
          steps,
          messages,
        });
      }

      if (agentId) {
        const memory = await getAgentMemory(agentId);
        return NextResponse.json({
          agentId,
          memory,
        });
      }

      // Default: return recent tasks belonging to this caller (including post-restart continuity on desktop)
      const allTasks = await getTasks();
      const callerTasks = allTasks.filter((t) => isCallerAuthorizedForRecord(t.userId, caller));

      return NextResponse.json({
        activeTasksCount: callerTasks.length,
        tasks: callerTasks.slice(0, 10),
      });
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      {
        success: false,
        error: `Failed to retrieve agent orchestration data: ${msg}`,
      },
      { status: 500 }
    );
  }
}
