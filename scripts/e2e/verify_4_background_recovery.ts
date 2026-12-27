import * as fs from 'fs';
import * as path from 'path';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST as recoveryPOST } from '../../src/app/api/agents/recovery/route';
import {
  createDesktopSession,
  getBootstrapToken,
  DESKTOP_AUTH_HEADER,
  DESKTOP_NONCE_HEADER,
  DESKTOP_TIMESTAMP_HEADER,
} from '../../src/lib/security/desktopAuth';
import { createTask, createTaskStep, deleteTask, getTaskSteps } from '../../src/backend/services/taskService';
import {
  createAgentRun,
  updateAgentRun,
  getAgentRun,
  recordAgentMessage,
  getAgentMessages,
  getRecentAgentRuns,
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
  console.log('=== VERIFICATION 4: BACKGROUND RECOVERY & CHECKPOINT RESUMPTION AUDIT ===\n');

  // 1. Establish genuine desktop session
  console.log('1. Establishing Desktop Authentication Session for Recovery Engine:');
  const bootstrapToken = getBootstrapToken();
  const sessionRes = createDesktopSession(bootstrapToken);
  if (!sessionRes.success || !sessionRes.session) {
    throw new Error('Failed to create desktop session: ' + sessionRes.error);
  }
  const session = sessionRes.session;
  console.log(' [PASS] Desktop session active. SessionId:', session.sessionId);

  function createAuthRequest(): NextRequest {
    const req = new NextRequest('http://localhost:3000/api/agents/recovery', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [DESKTOP_AUTH_HEADER]: session.token,
        [DESKTOP_TIMESTAMP_HEADER]: String(Date.now()),
        [DESKTOP_NONCE_HEADER]: crypto.randomBytes(16).toString('hex'),
      },
    });
    return req;
  }

  // 2. Create an interrupted task with completed checkpoints
  console.log('\n2. Creating Interrupted Task with Step Checkpoints (Simulating Crash at Stage 2):');
  const taskId = `task_crash_${Date.now()}`;
  const createdTask = await createTask({
    id: taskId,
    title: 'Interrupted Task Awaiting Checkpoint Recovery',
    assignedAgent: 'SUSI',
    priority: 'High',
    category: 'Engineering',
    userId: `desktop:${session.sessionId}`,
  });
  console.log(' - Created Task:', createdTask.id);

  // Checkpoint 0: SUSI Planning Completed
  const step0 = await createTaskStep({
    task_id: taskId,
    step_index: 0,
    action_type: 'plan',
    title: 'SUSI Task Decomposition',
    status: 'completed',
    result: { plan: 'Decomposed 4-agent execution directives from prior run' },
  });

  // Checkpoint 1: SPY Research Completed
  const step1 = await createTaskStep({
    task_id: taskId,
    step_index: 1,
    action_type: 'research',
    title: 'SPY Technical Retrieval',
    status: 'completed',
    result: {
      research: 'Comprehensive research findings preserved prior to server restart',
      sources: ['https://developer.mozilla.org/en-US/docs/Web/API'],
      retrievalStatus: 'retrieved',
    },
  });
  console.log(' - Persisted Checkpoint Step 0 (status: completed, id:', step0.id, ')');
  console.log(' - Persisted Checkpoint Step 1 (status: completed, id:', step1.id, ')');

  // Create an Agent Run that was in 'running' state when the server crashed 3 minutes ago
  const staleTimestamp = new Date(Date.now() - 180_000).toISOString();
  const runId = await createAgentRun(taskId, [], `desktop:${session.sessionId}`);
  await updateAgentRun(runId, { status: 'running' });

  // Manually backdate the run updated_at in the store so it qualifies as stale (>120s)
  const runs = await getRecentAgentRuns({ userId: `desktop:${session.sessionId}` });
  const theRun = runs.find((r) => r.id === runId);
  if (theRun) {
    theRun.updated_at = staleTimestamp;
  }
  console.log(' - Created Stale Agent Run:', runId, '(status: running, updated_at:', staleTimestamp, ')');

  // Record an initial agent message before crash
  const initialMsg = await recordAgentMessage({
    runId,
    taskId,
    fromAgent: 'SUSI',
    type: 'assignment',
    content: 'CRITICAL_INITIAL_MESSAGE_BEFORE_CRASH',
  });
  console.log(' - Recorded Initial Agent Message before crash:', initialMsg.id);

  // 3. Trigger Recovery Endpoint (First Time: Should Claim & Recover from Checkpoint)
  console.log('\n3. Triggering POST /api/agents/recovery (First Attempt — Resumption):');
  const req1 = createAuthRequest();
  const res1 = await recoveryPOST(req1);
  const data1 = await res1.json();
  console.log(' - Recovery Response Status:', res1.status);
  console.log(' - Recovery Response Payload:', data1);

  if (res1.status !== 200 || !data1.success) {
    throw new Error(`Recovery endpoint failed with status ${res1.status}: ${data1.error}`);
  }

  const recoveredItem = data1.recovery?.find((r: any) => r.taskId === taskId);
  if (!recoveredItem) {
    throw new Error(`Task ${taskId} was not recovered by recovery engine!`);
  }
  console.log(' - Recovered Task Details:', recoveredItem);
  if (recoveredItem.checkpointStep !== 1) {
    throw new Error(`Expected checkpointStep to be 1, got ${recoveredItem.checkpointStep}`);
  }
  console.log(' [PASS] Recovery engine detected stale run and resumed from checkpointStep 1 (SPY completed).');

  // 4. Verify Single-Winner Claim / No Duplicate Execution (Second Attempt)
  console.log('\n4. Triggering POST /api/agents/recovery a Second Time (Verifying Idempotency & No Duplicates):');
  const req2 = createAuthRequest();
  const res2 = await recoveryPOST(req2);
  const data2 = await res2.json();
  console.log(' - Second Recovery Response Payload:', data2);

  const duplicateItem = data2.recovery?.find((r: any) => r.taskId === taskId);
  if (duplicateItem) {
    throw new Error('Duplicate execution detected! Stale run was claimed a second time.');
  }
  console.log(' [PASS] Single-winner claim confirmed. No duplicate execution initiated on second recovery call.');

  // 5. Verify No Lost Messages
  console.log('\n5. Verifying Message Preservation (Zero Lost Task Messages):');
  const messages = await getAgentMessages(runId);
  const foundMsg = messages.find((m) => m.content.includes('CRITICAL_INITIAL_MESSAGE_BEFORE_CRASH'));
  if (!foundMsg) {
    throw new Error('Message loss detected! Initial message was wiped during recovery.');
  }
  console.log(' [PASS] Initial message preserved intact in message history (ID:', foundMsg.id, ')');

  // 6. Cleanup
  console.log('\n6. Cleaning Up Test Task:');
  await deleteTask(taskId);
  console.log(' [PASS] Test task cleaned up.');

  console.log('\n=== BACKGROUND RECOVERY VERIFICATION COMPLETE: ALL CHECKS PASSED ===');
}

run().catch((err) => {
  console.error('\n[VERIFICATION ERROR]', err);
  process.exit(1);
});

