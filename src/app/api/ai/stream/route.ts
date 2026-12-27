import { AiProviderError, streamAiText } from '@/backend/services/aiTextStream';
import { providersForRequest, type AiAccess, type ProviderPayload } from '@/backend/services/providerCredentials';
import { restFor } from '@/backend/services/agentTeam/teamAi';
import { busyModels } from '@/backend/services/refusals';
import { aiProvider } from '@/data/aiProviders';
import { NextRequest } from 'next/server';
import {
  resolveApiCaller,
  withCallerContext,
} from '@/lib/security/agentApiAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// -----------------------------------------------------------------------------
// Rate Limiting & Origin Security Guards
// -----------------------------------------------------------------------------

interface RateLimitBucket {
  count: number;
  resetAt: number;
}
const rateLimitMap = new Map<string, RateLimitBucket>();
const MAX_STREAM_REQUESTS_PER_MINUTE = 60;
const WINDOW_MS = 60 * 1000;

function checkRateLimit(identifier: string): boolean {
  const now = Date.now();
  const bucket = rateLimitMap.get(identifier);
  if (!bucket || now > bucket.resetAt) {
    rateLimitMap.set(identifier, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  if (bucket.count >= MAX_STREAM_REQUESTS_PER_MINUTE) {
    return false;
  }
  bucket.count++;
  return true;
}

function validateOrigin(req: NextRequest): { valid: boolean; reason?: string } {
  const fetchSite = req.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite === 'cross-site') {
    return { valid: false, reason: 'Cross-site request blocked by security policy.' };
  }
  return { valid: true };
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface StreamRequestBody {
  prompt?: string;
  systemPrompt?: string;
  history?: ChatMessage[];
  mode?: 'code' | 'chat' | 'voice';
  localOnly?: boolean;
  selectedModel?: string; // 'auto' or '${providerId}:${modelName}'
  userProviders?: Record<string, ProviderPayload>;
}

// System prompts tailored for SUSI AI Code Assistant & Chat
const DEFAULT_CODE_SYSTEM_PROMPT = `You are SUSI AI Code Assistant, an expert senior full-stack software engineer and UI architect.
The user's project stack is:
- Framework: Next.js 16 (App Router), React 19
- Styling: Tailwind CSS v4, Lucide React icons
- Architecture: Modular, accessible, clean, responsive, production-ready.

When asked to generate code:
1. Provide a brief 1-2 sentence architectural summary.
2. Provide clean, modern, fully functional code in markdown code blocks.
3. For multi-file implementations, prefix code blocks with file path comments (e.g., // File: components/Card.tsx).
4. Always prioritize React 19 best practices, Tailwind v4 utility classes, and avoid outdated packages.`;

const DEFAULT_CHAT_SYSTEM_PROMPT = `You are SUSI AI, an advanced, intelligent, and helpful autonomous AI assistant.
Respond clearly, concisely, and helpfully. Adapt to user language (English, Hindi, Hinglish, etc.).`;

export async function POST(req: NextRequest) {
  // 1. Origin / CSRF protection
  const originCheck = validateOrigin(req);
  if (!originCheck.valid) {
    return new Response(JSON.stringify({ error: originCheck.reason }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // 2. Authentication verification (Supabase SSR cookie/Bearer JWT or Desktop session)
  const caller = await resolveApiCaller(req);
  if (!caller) {
    return new Response(
      JSON.stringify({
        error: 'Unauthorized: Valid Supabase session or authenticated desktop session required.',
      }),
      {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }

  // 3. Sliding-window rate limiting per verified caller
  if (!checkRateLimit(caller.id)) {
    return new Response(
      JSON.stringify({
        error: 'Too Many Requests: Streaming rate limit exceeded (maximum 60 requests/minute). Please wait.',
      }),
      {
        status: 429,
        headers: {
          'Content-Type': 'application/json',
          'Retry-After': '60',
        },
      }
    );
  }

  return await withCallerContext(caller, async () => {
    let body: StreamRequestBody;
    try {
      body = await req.json();
    } catch {
      return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      return new Response(JSON.stringify({ error: 'Prompt is required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const mode = body.mode || 'code';
    const systemPrompt =
      body.systemPrompt ||
      (mode === 'code' ? DEFAULT_CODE_SYSTEM_PROMPT : DEFAULT_CHAT_SYSTEM_PROMPT);
    const history = (Array.isArray(body.history) ? body.history : []).flatMap((entry) =>
      (entry?.role === 'user' || entry?.role === 'assistant') && typeof entry.content === 'string' && entry.content.trim()
        ? [{ role: entry.role, content: entry.content }]
        : []);

    const selectedModel = typeof body.selectedModel === 'string' && body.selectedModel ? body.selectedModel : 'auto';
    const localOnly = body.localOnly === true || selectedModel.startsWith('ollama:');
    const access = { selectedModel, userProviders: body.userProviders };
    // A model that was just busy comes last, so that nobody waits for it twice.
    const modelsOf = async (choice: AiAccess) => (await providersForRequest(choice))
      .flatMap((provider) => (mode === 'code' ? provider.carefulModels : provider.quickModels)
        .map((model) => ({ provider, model, key: `${provider.id}:${model}`, label: `${provider.name} (${model})` })))
      .sort((a, b) => Number(busyModels.rests(a.key, a.provider.apiKey)) - Number(busyModels.rests(b.key, b.provider.apiKey)));
    const candidates = await modelsOf({ ...access, localOnly, onlineOnly: true });
    if (localOnly && !candidates.length) {
      return Response.json({ error: 'Start Ollama and install a model to use the Code Assistant offline.' }, { status: 503 });
    }
    let mayTryLocal = selectedModel === 'auto' && !localOnly;

    // Set up SSE Response stream
    const responseStream = new TransformStream();
    const writer = responseStream.writable.getWriter();
    const encoder = new TextEncoder();
    // A closed page ends the work, so that no quota is used for nobody.
    const send = (data: object) => writer.write(encoder.encode(`data: ${JSON.stringify(data)}\n\n`)).catch(() => {});

    // Process candidates in background with automatic failover
    (async () => {
      let problem = '';
      let sent = 0;
      let answered = false;

      for (let index = 0; !req.signal.aborted; index++) {
        if (index === candidates.length && mayTryLocal) {
          mayTryLocal = false;
          candidates.push(...await modelsOf({ ...access, localOnly: true }));
        }
        if (index >= candidates.length) break;
        const { provider, model, key, label } = candidates[index];
        if (index > 0) void send({ status: `${problem} Trying ${label}.` });
        void send({ meta: { provider: provider.id, model, label, isFailover: index > 0 } });
        try {
          await streamAiText(provider, {
            model,
            system: systemPrompt,
            history,
            prompt,
            temperature: 0.4,
            signal: req.signal,
            firstTextMs: index < candidates.length - 1 ? 30_000 : 90_000,
            totalMs: 300_000,
            onText: (text) => {
              void send({ token: text.slice(sent) });
              sent = text.length;
            },
          });
          answered = true;
          break;
        } catch (error) {
          if (req.signal.aborted) break;
          problem = error instanceof AiProviderError ? error.message : 'The AI service could not answer.';
          console.warn(`[AI Stream] ${label}: ${problem}`);
          if (error instanceof AiProviderError && error.kind === 'busy') busyModels.remember(key, provider.apiKey, restFor(error));
          // Half an answer cannot be continued by another model.
          if (sent) break;
        }
      }

      if (!answered) {
        const picked = aiProvider(selectedModel.split(':', 1)[0]);
        await send({ error: problem || (picked
          ? `Add ${/^[AEIOU]/i.test(picked.name) ? 'an' : 'a'} ${picked.name} API key in AI Providers.`
          : 'No AI provider is connected. Add a key in AI Providers, or start Ollama on this computer.') });
      }

      // Done signal
      await send({ done: true });
      await writer.close().catch(() => {});
    })();

    return new Response(responseStream.readable, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  });
}
