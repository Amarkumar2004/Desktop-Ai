import { NextRequest, NextResponse } from 'next/server';
import { isSupabaseConfigured } from '@/backend/supabase/client';
import {
  getRecentAgentRuns,
  getAgentMessages,
  WorkforceAgentId,
} from '@/backend/services/agentRuntimeService';
import { getTaskSteps, getTasks } from '@/backend/services/taskService';
import { teamEngine } from '@/backend/services/agentTeam/teamEngine';
import { isTeamPlan } from '@/backend/services/agentTeam/teamStore';
import type { AgentRuntimeState } from '@/lib/agentTeam/types';
import {
  resolveApiCaller,
  withCallerContext,
  isCallerAuthorizedForRecord,
  type ApiCallerIdentity,
} from '@/lib/security/agentApiAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export type AgentRichStatus = AgentRuntimeState['status'];

/** A finished run stays visible for this long. After that the agents are idle again. */
const SHOW_FINISHED_MS = 60_000;

const TEAM_STATUS = { working: 'working', waiting: 'waiting', done: 'completed', failed: 'failed' } as const;

/** Puts the tasks of the agent team over the state of the older pipeline. */
function withTeamWork(agents: AgentRuntimeState[], caller: ApiCallerIdentity): AgentRuntimeState[] {
  const work = teamEngine().agentWork(caller);
  return agents.map((agent) => {
    const task = work[agent.id];
    const busy = agent.status === 'working' || agent.status === 'reviewing';
    if (!task || (busy && task.status !== 'working')) return agent;
    return {
      id: agent.id,
      status: TEAM_STATUS[task.status],
      taskSnippet: task.activity,
      progress: Math.round(task.progress),
      updatedAt: task.updatedAt,
      runId: task.runId,
      taskId: task.taskId,
      title: task.title,
      place: task.place,
      helpers: task.helpers.map(({ id, name, job, status, activity, specialist, role }) => ({ id, name, job, status, activity, specialist, role })),
    };
  });
}

export async function GET(req: NextRequest) {
  try {
    const caller = await resolveApiCaller(req);
    if (!caller) {
      return NextResponse.json(
        {
          success: false,
          error: 'Unauthorized: Valid Supabase session or authenticated desktop session required.',
        },
        { status: 401 }
      );
    }

    return await withCallerContext(caller, async () => {
      let runs: Array<{
        id: string;
        task_id: string;
        status: string;
        created_at: string;
        updated_at: string;
        completed_at?: string | null;
      }> = [];

      const isSupabase = caller.type === 'supabase_user' && isSupabaseConfigured() && Boolean(caller.supabaseCtx);
      const supabase = caller.supabaseCtx?.supabase ?? null;

      if (supabase) {
        const { data, error } = await supabase
          .from('agent_runs')
          .select('id, task_id, status, created_at, updated_at, completed_at, kind:plan->>kind')
          .eq('user_id', caller.id)
          .order('created_at', { ascending: false })
          .limit(20);
        if (error) throw error;
        runs = (data || []).filter((r) => r.kind !== 'team-run');
      } else {
        const recent = await getRecentAgentRuns({
          userId: caller.id,
          limit: 20,
          matchesOwner: (ownerId, installationId) =>
            isCallerAuthorizedForRecord(ownerId, caller, installationId),
        });
        runs = recent.filter((r) => !isTeamPlan(r.plan)).map((r) => ({
          id: r.id,
          task_id: r.task_id,
          status: r.status,
          created_at: r.created_at,
          updated_at: r.updated_at,
          completed_at: r.completed_at,
        }));
      }

      const activeRun = runs.find((run) => ['queued', 'planning', 'running', 'reviewing'].includes(run.status)) || null;
    const lastRun = runs[0] || null;
    const lastEndedAt = lastRun ? Date.parse(lastRun.completed_at || lastRun.updated_at) : 0;
    const shownRun = activeRun || (Date.now() - lastEndedAt < SHOW_FINISHED_MS ? lastRun : null);
    const handoff = teamEngine().latestHandoff(caller);

    if (!shownRun) {
      const idleAgents = (['SUSI', 'SPY', 'EURO', 'LEX'] as WorkforceAgentId[]).map((id) => ({
        id,
        status: 'idle' as AgentRichStatus,
        taskSnippet: '',
        progress: 0,
        updatedAt: null,
        runId: null,
      }));

      return NextResponse.json(
        {
          success: true,
          source: isSupabase ? 'supabase' : 'desktop_disk',
          checkedAt: new Date().toISOString(),
          activeRun: null,
          agents: withTeamWork(idleAgents, caller),
          handoff,
        },
        { headers: { 'Cache-Control': 'no-store, max-age=0' } }
      );
    }

    const displayRun = shownRun;

    // Load task steps, messages, and task details for the display run
    let steps: Array<{
      step_index: number;
      action_type: string;
      title?: string | null;
      status: string;
      started_at?: string | null;
      completed_at?: string | null;
    }> = [];

    let messages: Array<{
      from_agent: string;
      message_type: string;
      content: string;
      created_at: string;
    }> = [];

    let taskProgress = 0;

    if (supabase) {
      const [stepsRes, msgsRes, taskRes] = await Promise.all([
        supabase
          .from('task_steps')
          .select('step_index, action_type, title, status, started_at, completed_at')
          .eq('task_id', displayRun.task_id)
          .order('step_index', { ascending: true }),
        supabase
          .from('agent_messages')
          .select('from_agent, message_type, content, created_at')
          .eq('run_id', displayRun.id)
          .order('created_at', { ascending: true })
          .limit(200),
        supabase
          .from('tasks')
          .select('progress')
          .eq('id', displayRun.task_id)
          .single(),
      ]);
      steps = stepsRes.data || [];
      messages = msgsRes.data || [];
      if (taskRes.data && typeof taskRes.data.progress === 'number') {
        taskProgress = taskRes.data.progress;
      }
    } else {
      const [stepsData, msgsData, allTasksData] = await Promise.all([
        getTaskSteps(displayRun.task_id),
        getAgentMessages(displayRun.id),
        getTasks(),
      ]);
      const tasksData = allTasksData.filter((t) => isCallerAuthorizedForRecord(t.userId, caller));
      steps = stepsData.map((s) => ({
        step_index: s.step_index,
        action_type: s.action_type,
        title: s.title,
        status: s.status,
        started_at: s.started_at,
        completed_at: s.completed_at,
      }));
      messages = msgsData.map((m) => ({
        from_agent: m.from_agent,
        message_type: m.message_type,
        content: m.content,
        created_at: m.created_at,
      }));
      const foundTask = tasksData.find((t) => t.id === displayRun.task_id);
      if (foundTask && typeof foundTask.progress === 'number') {
        taskProgress = foundTask.progress;
      }
    }

    const agentsList: WorkforceAgentId[] = ['SUSI', 'SPY', 'EURO', 'LEX'];

    // Map latest message per agent
    const latestByAgent = new Map<
      WorkforceAgentId,
      { type: string; content: string; createdAt: string }
    >();
    for (const msg of messages) {
      const agent = msg.from_agent as WorkforceAgentId;
      if (agentsList.includes(agent)) {
        latestByAgent.set(agent, {
          type: msg.message_type,
          content: String(msg.content || ''),
          createdAt: msg.created_at,
        });
      }
    }

    // Step mapping:
    // Step 1: SUSI (PLAN)
    // Step 2: SPY (RESEARCH)
    // Step 3: EURO (ANALYSIS)
    // Step 4: LEX (EXECUTION)
    // Step 5: SUSI (VERIFICATION)
    const runningStep = steps.find((s) => s.status === 'running') || null;
    const failedStep = steps.find((s) => s.status === 'failed') || null;

    function deriveAgentState(agent: WorkforceAgentId): {
      status: AgentRichStatus;
      taskSnippet: string;
      updatedAt: string | null;
    } {
      const latestMsg = latestByAgent.get(agent);
      const msgSnippet = latestMsg?.content ? latestMsg.content.slice(0, 80) : '';
      const updatedAt = latestMsg?.createdAt || displayRun.updated_at || displayRun.created_at;

      // Rule 6: Terminal runs CANNOT leave any agent marked working or reviewing
      if (displayRun.status === 'completed') {
        return {
          status: 'completed',
          taskSnippet: msgSnippet || `${agent} deliverables accepted and verified.`,
          updatedAt,
        };
      }

      if (displayRun.status === 'cancelled') {
        return {
          status: 'interrupted',
          taskSnippet: msgSnippet || 'Task was interrupted or cancelled.',
          updatedAt,
        };
      }

      if (displayRun.status === 'failed') {
        const isFailingAgent =
          (failedStep &&
            ((failedStep.step_index === 1 && agent === 'SUSI') ||
              (failedStep.step_index === 2 && agent === 'SPY') ||
              (failedStep.step_index === 3 && agent === 'EURO') ||
              (failedStep.step_index === 4 && agent === 'LEX') ||
              (failedStep.step_index === 5 && agent === 'SUSI'))) ||
          latestMsg?.type === 'error';

        if (isFailingAgent) {
          return {
            status: 'failed',
            taskSnippet: msgSnippet || `${agent} step encountered an error.`,
            updatedAt,
          };
        }

        // Agents that already completed their step
        return {
          status: 'completed',
          taskSnippet: msgSnippet || `${agent} completed their assignment.`,
          updatedAt,
        };
      }

      if (displayRun.status === 'queued') {
        if (agent === 'SUSI') {
          return {
            status: 'queued',
            taskSnippet: msgSnippet || 'Queued for multi-agent planning.',
            updatedAt,
          };
        }
        return {
          status: 'waiting',
          taskSnippet: 'Waiting for SUSI execution plan.',
          updatedAt,
        };
      }

      // Active run: 'planning' or 'running'
      const activeStepIndex = runningStep ? runningStep.step_index : 1;

      if (activeStepIndex === 1) {
        // Planning: SUSI active
        if (agent === 'SUSI') {
          return { status: 'working', taskSnippet: msgSnippet || 'Decomposing task and directives...', updatedAt };
        }
        return { status: 'waiting', taskSnippet: 'Waiting for task directives.', updatedAt };
      }

      if (activeStepIndex === 2) {
        // Research: SPY active
        if (agent === 'SPY') {
          return { status: 'working', taskSnippet: msgSnippet || 'Conducting technical research & retrieval...', updatedAt };
        }
        if (agent === 'SUSI') {
          return { status: 'waiting', taskSnippet: 'Monitoring research findings.', updatedAt };
        }
        return { status: 'waiting', taskSnippet: 'Waiting for research handoff.', updatedAt };
      }

      if (activeStepIndex === 3) {
        // Analysis: EURO active
        if (agent === 'EURO') {
          return { status: 'reviewing', taskSnippet: msgSnippet || 'Analyzing risks and formulating blueprint...', updatedAt };
        }
        if (agent === 'SPY') {
          return { status: 'completed', taskSnippet: msgSnippet || 'Research completed and handed off.', updatedAt };
        }
        if (agent === 'SUSI') {
          return { status: 'waiting', taskSnippet: 'Awaiting architectural blueprint.', updatedAt };
        }
        return { status: 'waiting', taskSnippet: 'Awaiting execution instructions.', updatedAt };
      }

      if (activeStepIndex === 4) {
        // Execution: LEX active, EURO reviewing if in static analysis
        if (agent === 'LEX') {
          return { status: 'working', taskSnippet: msgSnippet || 'Building production deliverables...', updatedAt };
        }
        if (agent === 'EURO') {
          return { status: 'reviewing', taskSnippet: msgSnippet || 'Static analysis and code gate review.', updatedAt };
        }
        if (agent === 'SPY') {
          return { status: 'completed', taskSnippet: 'Research completed.', updatedAt };
        }
        return { status: 'waiting', taskSnippet: 'Awaiting deliverables for verification.', updatedAt };
      }

      if (activeStepIndex === 5) {
        // Verification: SUSI active
        if (agent === 'SUSI') {
          return { status: 'reviewing', taskSnippet: msgSnippet || 'Auditing outputs against acceptance criteria...', updatedAt };
        }
        if (agent === 'LEX') {
          return { status: 'waiting', taskSnippet: msgSnippet || 'Deliverables submitted for review.', updatedAt };
        }
        if (agent === 'EURO') {
          return { status: 'waiting', taskSnippet: 'Review gate complete.', updatedAt };
        }
        return { status: 'completed', taskSnippet: 'Research completed.', updatedAt };
      }

      return {
        status: 'idle',
        taskSnippet: msgSnippet,
        updatedAt,
      };
    }

    const agents = agentsList.map((id) => {
      const state = deriveAgentState(id);
      return {
        id,
        status: state.status,
        taskSnippet: state.taskSnippet,
        updatedAt: state.updatedAt,
        progress: state.status === 'completed' ? 100 : ['working', 'reviewing'].includes(state.status) ? taskProgress : 0,
        runId: displayRun.id,
        taskId: displayRun.task_id,
      };
    });

    return NextResponse.json(
      {
        success: true,
        source: isSupabase ? 'supabase' : 'desktop_disk',
        checkedAt: new Date().toISOString(),
        activeRun: activeRun ? { id: activeRun.id, status: activeRun.status } : null,
        agents: withTeamWork(agents, caller),
        handoff,
      },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to load agent runtime.';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
