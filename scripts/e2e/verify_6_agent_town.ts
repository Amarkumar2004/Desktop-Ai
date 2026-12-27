import * as fs from 'fs';
import * as path from 'path';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { GET as runtimeGET } from '../../src/app/api/agents/runtime/route';
import {
  createDesktopSession,
  getBootstrapToken,
  DESKTOP_AUTH_HEADER,
  DESKTOP_NONCE_HEADER,
  DESKTOP_TIMESTAMP_HEADER,
} from '../../src/lib/security/desktopAuth';
import {
  createTask,
  createTaskStep,
  updateTaskStep,
  deleteTask,
} from '../../src/backend/services/taskService';
import {
  createAgentRun,
  updateAgentRun,
  recordAgentMessage,
  resetLocalStoresForTesting,
} from '../../src/backend/services/agentRuntimeService';

function loadLocalEnv(): void {
  const root = process.cwd();
  for (const filename of ['.env.local', '.env']) {
    const fullPath = path.join(root, filename);
    if (fs.existsSync(fullPath)) {
      const content = fs.readFileSync(fullPath, 'utf8');
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx > 0) {
          const key = line.slice(0, eqIdx).trim();
          let val = line.slice(eqIdx + 1).trim();
          if (
            (val.startsWith('"') && val.endsWith('"')) ||
            (val.startsWith("'") && val.endsWith("'"))
          ) {
            val = val.slice(1, -1);
          }
          if (!process.env[key]) {
            process.env[key] = val;
          }
        }
      }
    }
  }
}

loadLocalEnv();

async function run() {
  console.log('=== VERIFICATION 6: REAL AGENT TOWN LIFECYCLE & STATE TRANSITIONS ===\n');

  // 1. Establish Desktop Auth Session
  console.log('1. Establishing Desktop Authentication Session for Agent Town:');
  const bootstrapToken = getBootstrapToken();
  const sessionRes = createDesktopSession(bootstrapToken);
  if (!sessionRes.success || !sessionRes.session) {
    throw new Error('Failed to create desktop session');
  }
  const session = sessionRes.session;
  console.log(' [PASS] Authenticated Session ID:', session.sessionId);

  function createAuthGetRequest(): NextRequest {
    return new NextRequest('http://localhost:3000/api/agents/runtime', {
      method: 'GET',
      headers: {
        [DESKTOP_AUTH_HEADER]: session.token,
        [DESKTOP_TIMESTAMP_HEADER]: String(Date.now()),
        [DESKTOP_NONCE_HEADER]: crypto.randomBytes(16).toString('hex'),
      },
    });
  }

  // Helper to query runtime API
  async function getAgentStates() {
    const res = await runtimeGET(createAuthGetRequest());
    const data = await res.json();
    if (!data.success) throw new Error('Runtime query failed: ' + data.error);
    const agentMap: Record<string, string> = {};
    for (const a of data.agents) {
      agentMap[a.id] = a.status;
    }
    return { data, agentMap };
  }

  // 2. Initial Idle State Check
  console.log('\n2. Testing Initial Idle State:');
  resetLocalStoresForTesting();
  const initial = await getAgentStates();
  console.log(' - Agent States:', initial.agentMap);
  for (const agent of ['SUSI', 'SPY', 'EURO', 'LEX']) {
    if (initial.agentMap[agent] !== 'idle') {
      throw new Error(`Expected agent ${agent} to be idle, got ${initial.agentMap[agent]}`);
    }
  }
  console.log(' [PASS] All agents correctly start in "idle" state when no runs exist.');

  // 3. Queued State Check
  console.log('\n3. Testing "queued" State Transition:');
  const taskId = `task_town_${Date.now()}`;
  await createTask({ id: taskId, title: 'Agent Town Real Task', assignedAgent: 'SUSI', priority: 'High', category: 'Operations' });
  const runId = await createAgentRun(taskId, [], `desktop:${session.sessionId}`);
  // Run status is queued by default
  const queuedState = await getAgentStates();
  console.log(' - Queued Agent States:', queuedState.agentMap);
  if (queuedState.agentMap.SUSI !== 'queued') {
    throw new Error(`Expected SUSI to be queued, got ${queuedState.agentMap.SUSI}`);
  }
  if (queuedState.agentMap.SPY !== 'waiting' || queuedState.agentMap.EURO !== 'waiting' || queuedState.agentMap.LEX !== 'waiting') {
    throw new Error('Expected SPY, EURO, LEX to be waiting in queued phase');
  }
  console.log(' [PASS] SUSI correctly transitioned to "queued", SPY/EURO/LEX transitioned to "waiting".');

  // 4. Step 2 (SPY Research Working) State Check
  console.log('\n4. Testing Stage 2 Transition (SPY: "working", SUSI: "waiting"):');
  await updateAgentRun(runId, { status: 'running' });
  const step2 = await createTaskStep({
    task_id: taskId,
    step_index: 2,
    action_type: 'research',
    title: 'SPY Researching',
    status: 'running',
  });
  await recordAgentMessage({ runId, taskId, fromAgent: 'SPY', type: 'status', content: 'SPY searching documentation...' });
  const step2State = await getAgentStates();
  console.log(' - Step 2 Agent States:', step2State.agentMap);
  if (step2State.agentMap.SPY !== 'working') {
    throw new Error(`Expected SPY to be working, got ${step2State.agentMap.SPY}`);
  }
  if (step2State.agentMap.SUSI !== 'waiting') {
    throw new Error(`Expected SUSI to be waiting, got ${step2State.agentMap.SUSI}`);
  }
  console.log(' [PASS] SPY is "working", SUSI is "waiting".');

  // 5. Stage 3 (EURO Analysis Reviewing) State Check
  console.log('\n5. Testing Stage 3 Transition (EURO: "reviewing", SPY: "completed"):');
  await updateTaskStep(step2.id, { status: 'completed' });
  const step3 = await createTaskStep({
    task_id: taskId,
    step_index: 3,
    action_type: 'analysis',
    title: 'EURO Architecture Review',
    status: 'running',
  });
  await recordAgentMessage({ runId, taskId, fromAgent: 'EURO', type: 'status', content: 'EURO analyzing architecture...' });
  const step3State = await getAgentStates();
  console.log(' - Step 3 Agent States:', step3State.agentMap);
  if (step3State.agentMap.EURO !== 'reviewing') {
    throw new Error(`Expected EURO to be reviewing, got ${step3State.agentMap.EURO}`);
  }
  if (step3State.agentMap.SPY !== 'completed') {
    throw new Error(`Expected SPY to be completed, got ${step3State.agentMap.SPY}`);
  }
  console.log(' [PASS] EURO transitioned to "reviewing", SPY transitioned to "completed".');

  // 6. Stage 4 (LEX Code Implementation Working) State Check
  console.log('\n6. Testing Stage 4 Transition (LEX: "working", EURO: "reviewing"):');
  await updateTaskStep(step3.id, { status: 'completed' });
  const step4 = await createTaskStep({
    task_id: taskId,
    step_index: 4,
    action_type: 'execution',
    title: 'LEX Implementing',
    status: 'running',
  });
  await recordAgentMessage({ runId, taskId, fromAgent: 'LEX', type: 'status', content: 'LEX writing production code...' });
  const step4State = await getAgentStates();
  console.log(' - Step 4 Agent States:', step4State.agentMap);
  if (step4State.agentMap.LEX !== 'working') {
    throw new Error(`Expected LEX to be working, got ${step4State.agentMap.LEX}`);
  }
  console.log(' [PASS] LEX transitioned to "working".');

  // 7. Terminal State: SUCCESS (Completed)
  console.log('\n7. Testing Terminal State: SUCCESS ("completed"):');
  await updateTaskStep(step4.id, { status: 'completed' });
  await updateAgentRun(runId, { status: 'completed', completed: true });
  const successState = await getAgentStates();
  console.log(' - Terminal Success Agent States:', successState.agentMap);
  for (const agent of ['SUSI', 'SPY', 'EURO', 'LEX']) {
    if (successState.agentMap[agent] !== 'completed') {
      throw new Error(`Expected agent ${agent} to be completed, got ${successState.agentMap[agent]}`);
    }
  }
  console.log(' [PASS] All 4 agents transitioned to terminal "completed" state (no lingering "working").');

  // 8. Terminal State: FAILURE ("failed")
  console.log('\n8. Testing Terminal State: FAILURE ("failed"):');
  const taskFailId = `task_fail_${Date.now()}`;
  await createTask({ id: taskFailId, title: 'Failed Task', assignedAgent: 'LEX', priority: 'High', category: 'Operations' });
  const runFailId = await createAgentRun(taskFailId, [], `desktop:${session.sessionId}`);
  const failStep = await createTaskStep({
    task_id: taskFailId,
    step_index: 4,
    action_type: 'execution',
    title: 'LEX Failure Step',
    status: 'failed',
    error: 'Compiler error TS2322',
  });
  await updateAgentRun(runFailId, { status: 'failed', completed: true });
  const failState = await getAgentStates();
  console.log(' - Terminal Failure Agent States:', failState.agentMap);
  if (failState.agentMap.LEX !== 'failed') {
    throw new Error(`Expected LEX to be marked failed, got ${failState.agentMap.LEX}`);
  }
  console.log(' [PASS] Failing agent correctly marked as "failed".');

  // 9. Terminal State: INTERRUPTED ("interrupted")
  console.log('\n9. Testing Terminal State: CANCELLED / INTERRUPTED ("interrupted"):');
  const taskCancelId = `task_cancel_${Date.now()}`;
  await createTask({ id: taskCancelId, title: 'Cancelled Task', assignedAgent: 'SUSI', priority: 'High', category: 'Operations' });
  const runCancelId = await createAgentRun(taskCancelId, [], `desktop:${session.sessionId}`);
  await updateAgentRun(runCancelId, { status: 'cancelled', completed: true });
  const cancelState = await getAgentStates();
  console.log(' - Terminal Interrupted Agent States:', cancelState.agentMap);
  for (const agent of ['SUSI', 'SPY', 'EURO', 'LEX']) {
    if (cancelState.agentMap[agent] !== 'interrupted') {
      throw new Error(`Expected agent ${agent} to be interrupted, got ${cancelState.agentMap[agent]}`);
    }
  }
  console.log(' [PASS] All agents correctly transitioned to terminal "interrupted" state.');

  // Clean up
  console.log('\n10. Cleaning up test tasks:');
  await deleteTask(taskId);
  await deleteTask(taskFailId);
  await deleteTask(taskCancelId);
  console.log(' [PASS] Cleaned up test tasks.');

  console.log('\n=== AGENT TOWN LIFECYCLE VERIFICATION COMPLETE: ALL CHECKS PASSED ===');
}

run().catch((err) => {
  console.error('\n[VERIFICATION ERROR]', err);
  process.exit(1);
});

