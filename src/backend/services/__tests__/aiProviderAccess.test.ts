import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/agents/orchestrate/route';
import {
  DESKTOP_AUTH_HEADER, DESKTOP_NONCE_HEADER, DESKTOP_TIMESTAMP_HEADER, createDesktopSession, getBootstrapToken,
} from '@/lib/security/desktopAuth';
import { getAgentRunsForTask } from '../agentRuntimeService';
import * as aiProviderService from '../aiProviderService';
import { busyModels } from '../refusals';
import { researchRetrievalService } from '../researchRetrievalService';

const { executeAiInference, withAiAccess } = aiProviderService;

vi.mock('../localOllama', () => ({ getLocalOllamaModels: async () => null, localOllamaUrl: () => 'http://127.0.0.1:11434' }));

const OWN_KEY = 'gsk_own_key_of_the_user_0123456789';
const access = { selectedModel: 'auto', userProviders: { groq: { apiKey: OWN_KEY } } };
const answer = (text: string) => new Response(
  `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
  { headers: { 'content-type': 'text/event-stream' } },
);

let calls: Array<{ url: string; key: string | null; model: string }> = [];
beforeEach(() => {
  calls = [];
  busyModels.forget();
  for (const name of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY', 'GROQ_API_KEY', 'OPENAI_API_KEY', 'OPENROUTER_API_KEY']) vi.stubEnv(name, '');
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), key: new Headers(init?.headers).get('authorization'), model: JSON.parse(String(init?.body ?? '{}')).model });
    return answer('Done.');
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('the AI that the agents of a task may use', () => {
  it('uses the key that came with the request, and only for this request', async () => {
    const reply = await withAiAccess(access, () => executeAiInference({ systemPrompt: 'You are LEX.', prompt: 'Build it' }));
    expect(reply).toMatchObject({ text: 'Done.', provider: 'groq' });
    expect(calls).toEqual([{ url: 'https://api.groq.com/openai/v1/chat/completions', key: `Bearer ${OWN_KEY}`, model: reply.model }]);
    expect((await withAiAccess(undefined, () => executeAiInference({ prompt: 'Build it' })).catch((error: Error) => error.message))).toMatch(/providers failed/);
  });

  it('uses the model that was picked for one agent', async () => {
    const reply = await withAiAccess(access, () => executeAiInference({ prompt: 'Build it', preferredProvider: 'groq', modelOverride: 'openai/gpt-oss-20b' }));
    expect(reply.model).toBe('openai/gpt-oss-20b');
    expect(calls[0].model).toBe('openai/gpt-oss-20b');
  });
});

describe('POST /api/agents/orchestrate', () => {
  const post = (body: object) => POST(new NextRequest('http://localhost:3000/api/agents/orchestrate', {
    method: 'POST',
    headers: {
      [DESKTOP_AUTH_HEADER]: createDesktopSession(getBootstrapToken()).session!.token,
      [DESKTOP_TIMESTAMP_HEADER]: Date.now().toString(),
      [DESKTOP_NONCE_HEADER]: `nonce_${Math.random().toString(36).slice(2)}_${Date.now()}`,
    },
    body: JSON.stringify(body),
  }));

  it('gives the agents the key of the user and saves it nowhere', async () => {
    vi.spyOn(researchRetrievalService, 'retrieveEvidence').mockResolvedValue({ toolStatus: 'unavailable', query: '', sources: [], retrievedAt: new Date().toISOString() });
    const infer = vi.spyOn(aiProviderService, 'executeAiInference');
    const result = await (await post({ title: 'Counter', access })).json();
    expect(infer).toHaveBeenCalled();
    expect(calls.length).toBeGreaterThan(3);
    expect(new Set(calls.map((call) => call.key))).toEqual(new Set([`Bearer ${OWN_KEY}`]));
    expect(JSON.stringify(result)).not.toContain(OWN_KEY);
    const runs = await getAgentRunsForTask(result.taskId);
    expect(runs).toHaveLength(1);
    expect(JSON.stringify(runs)).not.toContain(OWN_KEY);
    expect(JSON.stringify(infer.mock.calls)).not.toContain(OWN_KEY);
  });

  it('refuses AI settings of the wrong shape', async () => {
    const response = await post({ title: 'Counter', access: { userProviders: { groq: 'key' } } });
    expect(response.status).toBe(400);
    expect(calls).toEqual([]);
  });
});
