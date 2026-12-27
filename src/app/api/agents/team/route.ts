import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { TeamRequestError, teamEngine } from '@/backend/services/agentTeam/teamEngine';
import { TEAM_AGENT_IDS } from '@/lib/agentTeam/types';
import { resolveApiCaller, withCallerContext, type ApiCallerIdentity } from '@/lib/security/agentApiAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const taskId = z.string().min(3).max(80);
const jobId = z.string().min(8).max(80);
const windowId = z.string().min(8).max(80);

const access = z.object({
  selectedModel: z.string().max(200).optional(),
  userProviders: z.record(z.string().max(40), z.object({
    apiKey: z.string().max(4_000).optional(),
    baseUrl: z.string().max(500).optional(),
    selectedModel: z.string().max(200).optional(),
  })).optional(),
  localOnly: z.boolean().optional(),
}).default({});

const command = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('start'),
    taskId: taskId.optional(),
    title: z.string().max(200).optional(),
    prompt: z.string().max(40_000),
    agent: z.enum(TEAM_AGENT_IDS).default('SUSI'),
    priority: z.enum(['Critical', 'High', 'Medium', 'Low']).optional(),
    category: z.string().max(60).optional(),
    chooseDesign: z.boolean().optional(),
    access,
  }),
  z.object({ action: z.literal('resume'), taskId, access }),
  z.object({ action: z.literal('cancel'), taskId }),
  z.object({ action: z.literal('remove'), taskId }),
  z.object({ action: z.literal('choose'), taskId, optionId: z.string().max(4), access }),
  z.object({ action: z.literal('build_option'), taskId, optionId: z.string().max(4), access }),
  z.object({ action: z.literal('revise'), taskId, request: z.string().max(6_000), access }),
  z.object({ action: z.literal('retest'), taskId, access }),
  z.object({ action: z.literal('claim_test'), taskId, jobId, windowId }),
  z.object({ action: z.literal('leave_test'), taskId, jobId, windowId }),
  z.object({ action: z.literal('testing'), taskId, jobId, windowId, share: z.number().min(0).max(1), label: z.string().max(300) }),
  z.object({
    action: z.literal('finish_test'), taskId, jobId, windowId,
    checks: z.array(z.object({
      id: z.string().max(80),
      title: z.string().max(300),
      source: z.enum(['page', 'requirement']),
      status: z.enum(['passed', 'failed', 'skipped']),
      severity: z.enum(['error', 'warning']),
      detail: z.string().max(1_200).optional(),
      requirementId: z.string().max(10).optional(),
    })).max(80),
    screens: z.array(z.object({ name: z.string().max(200), text: z.string().max(2_000) })).max(16).default([]),
  }),
]);

const noStore = { headers: { 'Cache-Control': 'no-store, max-age=0' } };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, ...noStore });

async function answer(req: NextRequest, work: (caller: ApiCallerIdentity) => Promise<unknown>) {
  try {
    if (req.headers.get('sec-fetch-site') === 'cross-site') return fail('Requests from other websites are not allowed.', 403);
    const caller = await resolveApiCaller(req);
    if (!caller) return fail('Sign in, or open this page in the SUSI Windows app, to use the agent team.', 401);
    return await withCallerContext(caller, async () => NextResponse.json({ success: true, ...(await work(caller)) as object }, noStore));
  } catch (error) {
    if (error instanceof TeamRequestError) return fail(error.message, error.status);
    console.error('[AgentTeam] Request failed:', error instanceof Error ? error.message : error);
    return fail('The agent team could not answer. Try again.', 500);
  }
}

/** No taskId: every team task. With taskId: the full state, or the file contents with `files=1`. */
export async function GET(req: NextRequest) {
  return answer(req, async (caller) => {
    const id = req.nextUrl.searchParams.get('taskId');
    if (!id) return { account: caller.type === 'supabase_user' ? caller.id : null, runs: await teamEngine().list(caller) };
    if (req.nextUrl.searchParams.get('files') === '1') return teamEngine().files(id, caller);
    return { run: await teamEngine().get(id, caller) };
  });
}

export async function POST(req: NextRequest) {
  return answer(req, async (caller) => {
    const parsed = command.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new TeamRequestError('This request is not complete.');
    const input = parsed.data;
    const team = teamEngine();
    switch (input.action) {
      case 'start': return { run: await team.start({ ...input, caller }) };
      case 'resume': return { run: await team.resume({ ...input, caller }) };
      case 'cancel': return { run: await team.cancel(input.taskId, caller) };
      case 'remove': await team.remove(input.taskId, caller); return {};
      case 'choose': return { run: await team.choose({ ...input, caller }) };
      case 'build_option': return { run: await team.buildOption({ ...input, caller }) };
      case 'revise': return { run: await team.revise({ ...input, caller }) };
      case 'retest': return { run: await team.retest({ ...input, caller }) };
      case 'claim_test': return { job: await team.claimTest({ ...input, caller }) };
      case 'leave_test': return { accepted: team.leaveTest({ ...input, caller }) };
      case 'testing': return { accepted: team.testing({ ...input, caller }) };
      case 'finish_test': return { accepted: team.finishTest({ ...input, caller }) };
    }
  });
}
