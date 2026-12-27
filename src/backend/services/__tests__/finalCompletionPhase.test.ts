import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import path from 'path';
import fs from 'fs';
import os from 'os';
import * as aiProviderService from '../aiProviderService';
import { researchRetrievalService } from '../researchRetrievalService';
import { multiAgentOrchestrator } from '../multiAgentOrchestrator';
import * as agentRuntimeService from '../agentRuntimeService';
import * as taskService from '../taskService';
import { POST as orchestratePOST } from '@/app/api/agents/orchestrate/route';
import { POST as recoveryPOST } from '@/app/api/agents/recovery/route';
import { GET as runtimeGET } from '@/app/api/agents/runtime/route';
import {
  DESKTOP_AUTH_HEADER,
  DESKTOP_TIMESTAMP_HEADER,
  DESKTOP_NONCE_HEADER,
  createDesktopSession,
  getBootstrapToken,
} from '@/lib/security/desktopAuth';
import { isCallerAuthorizedForRecord } from '@/lib/security/agentApiAuth';

function makeAuthHeaders(token: string) {
  return {
    [DESKTOP_AUTH_HEADER]: token,
    [DESKTOP_TIMESTAMP_HEADER]: Date.now().toString(),
    [DESKTOP_NONCE_HEADER]: `nonce_${Math.random().toString(36).slice(2)}_${Date.now()}`,
  };
}

describe('SUSI AI — Final Completion Phase End-to-End Integration Suite', () => {
  const tempWorkspace = path.join(os.tmpdir(), `susi_final_phase_${Date.now()}`);

  beforeEach(() => {
    vi.restoreAllMocks();
    agentRuntimeService.resetLocalStoresForTesting();
    agentRuntimeService.setInstallationIdForTesting(null);
    aiProviderService.clearProviderDiscoveryCache();
    if (!fs.existsSync(tempWorkspace)) {
      fs.mkdirSync(tempWorkspace, { recursive: true });
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (fs.existsSync(tempWorkspace)) {
      fs.rmSync(tempWorkspace, { recursive: true, force: true });
    }
  });

  describe('1. Ollama Model Discovery & Per-Agent Provider Override Inference', () => {
    it('discovers Ollama /api/tags models and executes chat completion via /v1/chat/completions', async () => {
      const originalFetch = global.fetch;
      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/tags')) {
          return new Response(
            JSON.stringify({
              models: [{ name: 'qwen2.5-coder:7b' }, { name: 'llama3.2:latest' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.endsWith('/v1/chat/completions')) {
          const body = JSON.parse(String(init?.body || '{}'));
          expect(body.model).toBe('qwen2.5-coder:7b');
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: 'Ollama verified response content' } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return originalFetch(input, init);
      });
      vi.stubGlobal('fetch', fetchMock);

      const discovered = await aiProviderService.discoverAvailableProviders();
      const ollama = discovered.find((p) => p.id === 'ollama');
      expect(ollama?.available).toBe(true);
      expect(ollama?.models).toContain('qwen2.5-coder:7b');

      const result = await aiProviderService.executeAiInference({
        preferredProvider: 'ollama',
        modelOverride: 'qwen2.5-coder:7b',
        prompt: 'Verify Ollama completion routing',
      });
      expect(result.provider).toBe('ollama');
      expect(result.model).toBe('qwen2.5-coder:7b');
      expect(result.text).toBe('Ollama verified response content');
    });

    it('routes per-agent model overrides across initial, LEX correction, EURO re-review, and SUSI re-verification stages', async () => {
      vi.spyOn(researchRetrievalService, 'retrieveEvidence').mockResolvedValue({
        toolStatus: 'unavailable',
        query: 'TypeScript module',
        sources: [],
        diagnosticNotes: 'Offline test environment',
        retrievedAt: new Date().toISOString(),
      });

      const recordedCalls: Array<{
        stageHint: string;
        preferredProvider?: string;
        modelOverride?: string;
      }> = [];

      let lexAttempt = 0;
      let susiVerifyAttempt = 0;

      vi.spyOn(aiProviderService, 'executeAiInference').mockImplementation(async (req) => {
        if (req.prompt.includes('Research Directive for SPY')) {
          recordedCalls.push({
            stageHint: 'SUSI_PLAN',
            preferredProvider: req.preferredProvider,
            modelOverride: req.modelOverride,
          });
          return { text: '1. Research TS\n2. Risk\n3. Implement', provider: 'google_gemini', model: req.modelOverride || 'gemini-3.5-flash' };
        }
        if (req.prompt.includes('SPY, the Specialized Research')) {
          recordedCalls.push({
            stageHint: 'SPY_RESEARCH',
            preferredProvider: req.preferredProvider,
            modelOverride: req.modelOverride,
          });
          return { text: 'Live web retrieval unavailable; offline baseline verified.', provider: 'groq', model: req.modelOverride || 'llama-3.3-70b-versatile' };
        }
        if (req.prompt.includes('EURO, the Senior Research Analysis')) {
          recordedCalls.push({
            stageHint: 'EURO_ANALYSIS',
            preferredProvider: req.preferredProvider,
            modelOverride: req.modelOverride,
          });
          return { text: 'Blueprint: create src/helper.ts cleanly.', provider: 'ollama', model: req.modelOverride || 'qwen2.5-coder:7b' };
        }
        if (req.prompt.includes('LEX, the Lead Implementation')) {
          lexAttempt += 1;
          recordedCalls.push({
            stageHint: 'LEX_INITIAL',
            preferredProvider: req.preferredProvider,
            modelOverride: req.modelOverride,
          });
          return {
            text: '```ts\n// File: src/helper.ts\nexport function greet(name: string): string { return name; }\n```',
            provider: 'openai',
            model: req.modelOverride || 'gpt-4o-mini',
          };
        }
        if (req.prompt.includes('SUSI audit feedback:')) {
          lexAttempt += 1;
          recordedCalls.push({
            stageHint: 'LEX_CORRECTION',
            preferredProvider: req.preferredProvider,
            modelOverride: req.modelOverride,
          });
          return {
            text: '```ts\n// File: src/helper.ts\nexport function greet(name: string): string { return `Hello, ${name}`; }\n```',
            provider: 'openai',
            model: req.modelOverride || 'gpt-4o-mini',
          };
        }
        if (req.systemPrompt?.includes('independent implementation reviewer')) {
          recordedCalls.push({
            stageHint: 'EURO_RE_REVIEW',
            preferredProvider: req.preferredProvider,
            modelOverride: req.modelOverride,
          });
          return {
            text: '{"review":"PASS","findings":"Updated greeting matches audit feedback."}',
            provider: 'ollama',
            model: req.modelOverride || 'qwen2.5-coder:7b',
          };
        }
        susiVerifyAttempt += 1;
        recordedCalls.push({
          stageHint: `SUSI_VERIFY_${susiVerifyAttempt}`,
          preferredProvider: req.preferredProvider,
          modelOverride: req.modelOverride,
        });
        if (susiVerifyAttempt === 1) {
          return {
            text: JSON.stringify({
              verdict: 'VERIFIED_FAIL',
              acceptanceCriteriaMet: false,
              evidenceCredible: false,
              auditNotes: 'greet() must return a friendly greeting prefix.',
            }),
            provider: 'google_gemini',
            model: req.modelOverride || 'gemini-3.5-flash',
          };
        }
        return {
          text: JSON.stringify({
            verdict: 'VERIFIED_PASS',
            acceptanceCriteriaMet: true,
            evidenceCredible: true,
            fileOperationsVerified: true,
            auditNotes: 'Corrected artifact approved after EURO re-review.',
            executiveSummary: 'All acceptance criteria verified.',
          }),
          provider: 'google_gemini',
          model: req.modelOverride || 'gemini-3.5-flash',
        };
      });

      const task = await taskService.createTask({
        title: 'Multi-Agent Model Override Routing',
        assignedAgent: 'SUSI',
        priority: 'High',
        category: 'Engineering',
      });

      const result = await multiAgentOrchestrator.executePipeline({
        taskId: task.id,
        title: task.title,
        objective: 'Create greeting helper and correct on audit rejection',
        context: {
          agentModels: {
            SUSI: { preferredProvider: 'google_gemini', modelOverride: 'gemini-3.5-flash' },
            SPY: { preferredProvider: 'groq', modelOverride: 'llama-3.3-70b-versatile' },
            EURO: { preferredProvider: 'ollama', modelOverride: 'qwen2.5-coder:7b' },
            LEX: { preferredProvider: 'openai', modelOverride: 'gpt-4o-mini' },
          },
        },
      });

      expect(result.success).toBe(true);
      expect(lexAttempt).toBe(2);
      expect(recordedCalls.find((c) => c.stageHint === 'SUSI_PLAN')).toMatchObject({
        preferredProvider: 'google_gemini',
        modelOverride: 'gemini-3.5-flash',
      });
      expect(recordedCalls.find((c) => c.stageHint === 'SPY_RESEARCH')).toMatchObject({
        preferredProvider: 'groq',
        modelOverride: 'llama-3.3-70b-versatile',
      });
      expect(recordedCalls.find((c) => c.stageHint === 'EURO_ANALYSIS')).toMatchObject({
        preferredProvider: 'ollama',
        modelOverride: 'qwen2.5-coder:7b',
      });
      expect(recordedCalls.find((c) => c.stageHint === 'LEX_CORRECTION')).toMatchObject({
        preferredProvider: 'openai',
        modelOverride: 'gpt-4o-mini',
      });
      expect(recordedCalls.find((c) => c.stageHint === 'EURO_RE_REVIEW')).toMatchObject({
        preferredProvider: 'ollama',
        modelOverride: 'qwen2.5-coder:7b',
      });
      expect(recordedCalls.find((c) => c.stageHint === 'SUSI_VERIFY_2')).toMatchObject({
        preferredProvider: 'google_gemini',
        modelOverride: 'gemini-3.5-flash',
      });
    });
  });

  describe('2. Server-Issued Overwrite Approvals & Native Check EURO->LEX Remediation', () => {
    it('rejects overwriting existing file without explicitOverwriteConfirmed even if context.allowOverwrite is true, and succeeds when explicitOverwriteConfirmed is true', async () => {
      const targetFile = path.join(tempWorkspace, 'src', 'widget.ts');
      fs.mkdirSync(path.dirname(targetFile), { recursive: true });
      fs.writeFileSync(targetFile, '// original version\nexport const v = 1;\n', 'utf8');

      vi.spyOn(researchRetrievalService, 'retrieveEvidence').mockResolvedValue({
        toolStatus: 'unavailable',
        query: 'widget',
        sources: [],
        retrievedAt: new Date().toISOString(),
      });

      vi.spyOn(aiProviderService, 'executeAiInference').mockImplementation(async (req) => {
        if (req.prompt.includes('Research Directive for SPY')) return { text: 'Plan', provider: 'google_gemini', model: 'm' };
        if (req.prompt.includes('SPY, the Specialized Research')) return { text: 'Research', provider: 'google_gemini', model: 'm' };
        if (req.prompt.includes('EURO, the Senior Research Analysis')) return { text: 'Blueprint', provider: 'google_gemini', model: 'm' };
        if (req.prompt.includes('LEX, the Lead Implementation')) {
          return {
            text: '```ts\n// File: src/widget.ts\nexport const v = 2;\n```',
            provider: 'google_gemini',
            model: 'm',
          };
        }
        return {
          text: JSON.stringify({
            verdict: 'VERIFIED_PASS',
            acceptanceCriteriaMet: true,
            evidenceCredible: true,
            fileOperationsVerified: true,
            auditNotes: 'Verified.',
            executiveSummary: 'Done.',
          }),
          provider: 'google_gemini',
          model: 'm',
        };
      });

      const auth = createDesktopSession(getBootstrapToken());
      const token = auth.session!.token;

      // 1. Without explicitOverwriteConfirmed (forged allowOverwrite in context must be ignored)
      const rejectedReq = new NextRequest('http://localhost:3000/api/agents/orchestrate', {
        method: 'POST',
        headers: makeAuthHeaders(token),
        body: JSON.stringify({
          title: 'Attempt Unapproved Overwrite',
          objective: 'Update widget.ts',
          explicitOverwriteConfirmed: false,
          context: {
            workspaceRoot: tempWorkspace,
            applyChanges: true,
            allowOverwrite: true,
          },
        }),
      });
      const rejectedRes = await orchestratePOST(rejectedReq);
      expect(rejectedRes.status).toBe(500);
      expect(fs.readFileSync(targetFile, 'utf8')).toContain('export const v = 1;');

      // 2. With explicitOverwriteConfirmed: true issued by authenticated route
      const approvedReq = new NextRequest('http://localhost:3000/api/agents/orchestrate', {
        method: 'POST',
        headers: makeAuthHeaders(token),
        body: JSON.stringify({
          title: 'Approved Overwrite',
          objective: 'Update widget.ts',
          explicitOverwriteConfirmed: true,
          context: {
            workspaceRoot: tempWorkspace,
            applyChanges: true,
          },
        }),
      });
      const approvedRes = await orchestratePOST(approvedReq);
      const approvedJson = await approvedRes.json();
      expect(approvedRes.status).toBe(200);
      expect(approvedJson.success).toBe(true);
      expect(fs.readFileSync(targetFile, 'utf8')).toContain('export const v = 2;');
    });

    it('passes failing native check stdout/stderr/exit_code to EURO, invokes LEX fix, writes file, and completes EURO re-review', async () => {
      const targetFile = path.join(tempWorkspace, 'src', 'calc.ts');
      fs.mkdirSync(path.dirname(targetFile), { recursive: true });
      fs.writeFileSync(targetFile, 'export function add(a: number, b: number): number { return "bad"; }\n', 'utf8');

      const auth = createDesktopSession(getBootstrapToken());
      const callerId = `desktop:${auth.session!.sessionId}`;
      const task = await taskService.createTask({
        title: 'Fix TypeScript error in calc.ts',
        assignedAgent: 'LEX',
        priority: 'High',
        category: 'Engineering',
        userId: callerId,
      });

      const seenPrompts: string[] = [];
      vi.spyOn(aiProviderService, 'executeAiInference').mockImplementation(async (req) => {
        seenPrompts.push(req.prompt);
        if (req.prompt.includes('Actual command execution output:')) {
          return {
            text: 'Root cause: src/calc.ts returns string instead of number at line 1 (TS2322).',
            provider: 'google_gemini',
            model: 'gemini-3.5-flash',
          };
        }
        if (req.prompt.includes('Native check failure:')) {
          return {
            text: '```ts\n// File: src/calc.ts\nexport function add(a: number, b: number): number {\n  return a + b;\n}\n```',
            provider: 'google_gemini',
            model: 'gemini-3.5-flash',
          };
        }
        if (req.systemPrompt?.includes('independent reviewer')) {
          return {
            text: '{"review":"PASS","findings":"src/calc.ts now returns numeric sum a + b resolving TS2322."}',
            provider: 'google_gemini',
            model: 'gemini-3.5-flash',
          };
        }
        return {
          text: JSON.stringify({
            verdict: 'VERIFIED_PASS',
            auditNotes: 'Corrected src/calc.ts written and verified by EURO.',
          }),
          provider: 'google_gemini',
          model: 'gemini-3.5-flash',
        };
      });

      const req = new NextRequest('http://localhost:3000/api/agents/orchestrate', {
        method: 'POST',
        headers: makeAuthHeaders(auth.session!.token),
        body: JSON.stringify({
          action: 'review_check',
          taskId: task.id,
          title: task.title,
          objective: 'Fix TS2322 return type error',
          workspaceRoot: tempWorkspace,
          applyChanges: true,
          explicitOverwriteConfirmed: true,
          artifacts: [
            {
              filename: 'src/calc.ts',
              content: 'export function add(a: number, b: number): number { return "bad"; }',
              language: 'ts',
            },
          ],
          checkResult: {
            action: 'typecheck',
            exit_code: 2,
            stdout: 'Checking TypeScript files...',
            stderr: "src/calc.ts(1,52): error TS2322: Type 'string' is not assignable to type 'number'.",
            timed_out: false,
            duration_ms: 420,
          },
        }),
      });

      const res = await orchestratePOST(req);
      const data = await res.json();

      expect(res.status).toBe(200);
      expect(data.success).toBe(true);
      expect(data.verifiedFilesCount).toBe(1);
      expect(fs.readFileSync(targetFile, 'utf8')).toContain('return a + b;');
      expect(seenPrompts.some((p) => p.includes('TS2322'))).toBe(true);
      expect(data.reviewHistory.some((r: { stage: string; status: string }) => r.stage === 'EURO_AI_RE_REVIEW' && r.status === 'approved')).toBe(true);
    });
  });

  describe('3. Checkpoint Recovery Idempotency, Step Reuse & Desktop Restart Continuity', () => {
    it('atomically claims stale runs only once, reuses completed checkpoints without duplicate task_steps, and supports orphaned post-restart desktop continuity', async () => {
      const preRestartOwner = 'desktop:00000000-0000-4000-8000-000000000099';
      const installationId = agentRuntimeService.getVerifiedInstallationId();

      // Orphaned desktop session from prior server lifecycle should be authorized for a new desktop session
      // on the same installation, while active concurrent sessions remain strictly isolated.
      const currentAuth = createDesktopSession(getBootstrapToken());
      const currentCaller = {
        type: 'desktop_session' as const,
        id: `desktop:${currentAuth.session!.sessionId}`,
      };
      expect(isCallerAuthorizedForRecord(preRestartOwner, currentCaller, installationId)).toBe(true);

      const otherActiveAuth = createDesktopSession(getBootstrapToken());
      expect(
        isCallerAuthorizedForRecord(
          `desktop:${otherActiveAuth.session!.sessionId}`,
          currentCaller,
          installationId
        )
      ).toBe(false);

      const task = await taskService.createTask({
        title: 'Interrupted Multi-Stage Pipeline',
        assignedAgent: 'SUSI',
        priority: 'High',
        category: 'Operations',
        userId: preRestartOwner,
      });

      await taskService.createTaskStep({
        task_id: task.id,
        step_index: 1,
        action_type: 'MULTI_AGENT_PLAN',
        title: 'Stage 1 Plan',
        status: 'completed',
        result: { plan: 'Restored checkpoint plan' },
      });

      const oldTimestamp = new Date(Date.now() - 180_000).toISOString();
      const staleRunId = await agentRuntimeService.createAgentRun(
        task.id,
        [
          { step: 1, agent: 'SUSI', role: 'Plan' },
          {
            step: 0,
            meta: 'recovery_context',
            context: { objective: 'Recovered objective', applyChanges: false },
          },
        ],
        preRestartOwner
      );

      // Simulate stale timestamp on local store
      const runsBefore = await agentRuntimeService.getRecentAgentRuns({ userId: preRestartOwner, limit: 5 });
      expect(runsBefore.length).toBeGreaterThan(0);
      (runsBefore[0] as { updated_at: string }).updated_at = oldTimestamp;

      // Save agent memory and confirm valid UUID (not mem_...)
      await agentRuntimeService.saveAgentMemory('SPY', `mem_${task.id}`, { fact: 'clean' });
      const retrievedMem = await agentRuntimeService.getAgentMemory('SPY', `mem_${task.id}`);
      expect(retrievedMem.length).toBe(1);

      vi.spyOn(researchRetrievalService, 'retrieveEvidence').mockResolvedValue({
        toolStatus: 'unavailable',
        query: 'recover',
        sources: [],
        retrievedAt: new Date().toISOString(),
      });
      vi.spyOn(aiProviderService, 'executeAiInference').mockImplementation(async (req) => {
        if (req.prompt.includes('SPY, the Specialized Research')) return { text: 'Resumed SPY research', provider: 'google_gemini', model: 'm' };
        if (req.prompt.includes('EURO, the Senior Research Analysis')) return { text: 'Resumed EURO blueprint', provider: 'google_gemini', model: 'm' };
        if (req.prompt.includes('LEX, the Lead Implementation')) {
          return { text: '```ts\n// File: src/recovered.ts\nexport const ok = true;\n```', provider: 'google_gemini', model: 'm' };
        }
        return {
          text: JSON.stringify({
            verdict: 'VERIFIED_PASS',
            acceptanceCriteriaMet: true,
            evidenceCredible: true,
            auditNotes: 'Recovered cleanly.',
            executiveSummary: 'Recovered cleanly.',
          }),
          provider: 'google_gemini',
          model: 'm',
        };
      });

      // Concurrent recovery calls: single-winner claim allows only 1 recovery
      const req1 = new NextRequest('http://localhost:3000/api/agents/recovery', {
        method: 'POST',
        headers: makeAuthHeaders(currentAuth.session!.token),
      });
      const req2 = new NextRequest('http://localhost:3000/api/agents/recovery', {
        method: 'POST',
        headers: makeAuthHeaders(currentAuth.session!.token),
      });

      const [res1, res2] = await Promise.all([recoveryPOST(req1), recoveryPOST(req2)]);
      const [body1, body2] = await Promise.all([res1.json(), res2.json()]);

      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);
      expect(body1.recovered + body2.recovered).toBe(1);
      const recoveredBody = body1.recovered === 1 ? body1 : body2;
      expect(recoveredBody.recovery[0].previousRunId).toBe(staleRunId);
      expect(recoveredBody.recovery[0].checkpointStep).toBe(1);

      // Allow background resumed pipeline to settle briefly and inspect steps + runtime
      await new Promise((r) => setTimeout(r, 80));
      const stepsAfter = await taskService.getTaskSteps(task.id);
      const step1Rows = stepsAfter.filter((s) => s.step_index === 1);
      expect(step1Rows.length).toBe(1); // Reused existing Step 1 checkpoint without duplication

      const runtimeReq = new NextRequest('http://localhost:3000/api/agents/runtime', {
        method: 'GET',
        headers: makeAuthHeaders(currentAuth.session!.token),
      });
      const runtimeRes = await runtimeGET(runtimeReq);
      const runtimeJson = await runtimeRes.json();
      expect(runtimeRes.status).toBe(200);
      expect(runtimeJson.success).toBe(true);
      expect(Array.isArray(runtimeJson.agents)).toBe(true);
      expect(runtimeJson.agents.length).toBe(4);
    });
  });
});

