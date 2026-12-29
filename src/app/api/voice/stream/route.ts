import { NextRequest } from 'next/server';
import { z } from 'zod';
import { AiProviderError, streamAiText } from '@/backend/services/aiTextStream';
import { aiAccessSchema, providersForRequest, type RequestProvider } from '@/backend/services/providerCredentials';
import { busyModels } from '@/backend/services/refusals';
import { readThought, speakable, thinkingInstructions, thoughtTurns } from '@/backend/services/voiceBrain';
import { commandsIn } from '@/backend/services/voiceCommands';
import type { SpokenTask } from '@/lib/agentTeam/spokenTask';
import { authorizeVoiceRequest } from '@/lib/security/voiceApiAuth';
import { APP_LINE, DEFAULT_LIVE_VOICE, isLiveVoice } from '@/lib/voice/live/shared';
import { VOICE_LANGUAGES, type VoiceLang } from '@/types/realtimeVoice';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** More rounds than this never lead anywhere. */
const MOST_ROUNDS = 5;

const wish = z.object({
  prompt: z.string().trim().min(1).max(12_000),
  mode: z.enum(['auto', 'online', 'offline']).catch('auto'),
  language: z.enum(Object.keys(VOICE_LANGUAGES) as [VoiceLang, ...VoiceLang[]]).catch('hi-IN'),
  voice: z.string().refine(isLiveVoice).catch(DEFAULT_LIVE_VOICE),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(12_000) })).max(40).catch([]),
  /** What the model asked for before, and what came of it. */
  rounds: z.array(z.object({
    said: z.string().max(4_000),
    calls: z.array(z.object({ name: z.string().max(40), args: z.record(z.string(), z.unknown()), result: z.string().max(6_000) })).max(8),
  })).max(MOST_ROUNDS).catch([]),
  notes: z.array(z.string().max(300)).max(40).optional().catch(undefined),
  now: z.string().max(120).regex(/^[^\r\n]*$/).optional().catch(undefined),
  /** Whoever asks can run the functions of the voice. */
  functions: z.boolean().catch(false),
  localModel: z.string().max(200).optional().catch(undefined),
  selectedModel: aiAccessSchema.shape.selectedModel.catch('auto'),
  userProviders: aiAccessSchema.shape.userProviders.catch(undefined),
});

/** For small models on this PC, which lose the thread in long instructions. */
function shortStyle(language: VoiceLang): string {
  if (language === 'hi-IN') {
    return 'You are SUSI, a friendly assistant from India. Answer in simple, correct Hindi in Devanagari letters. Common English words may stay in English. One or two short sentences, plain text for speech. When you do not know something for sure, say so. Answer an English question in English.';
  }
  return `You are SUSI, a friendly desktop assistant. Answer in ${VOICE_LANGUAGES[language]}, or in the language of the question. One or two short sentences, plain text for speech. When you do not know something for sure, say so.`;
}

/** What SUSI says when a task was given, or when nobody said what should be done. */
function taskReply({ agent, text }: SpokenTask, language: VoiceLang): string {
  const hindi = language === 'hi-IN';
  if (!text) {
    return hindi
      ? 'क्या काम करना है? ऐसे बोलिए: LEX को task दो, एक calculator बनाओ।'
      : 'What should be done? Say it like this: Give LEX a task to build a calculator.';
  }
  return hindi
    ? `ठीक है, यह task ${agent === 'SUSI' ? 'पूरी team' : agent} के लिए है। Progress Tasks page और Agent Town में दिखेगी।`
    : `OK, this task goes to ${agent === 'SUSI' ? 'the whole team' : agent}. Its progress is on the Tasks page and in Agent Town.`;
}

/** POST /api/voice/stream: what SUSI says to a sentence, as it is written, and what should be done. */
export async function POST(req: NextRequest) {
  const denied = await authorizeVoiceRequest(req);
  if (denied) return denied;
  const body: unknown = await req.json().catch(() => undefined);
  if (body === undefined) return Response.json({ error: 'Invalid JSON' }, { status: 400 });
  const parsed = wish.safeParse(body);
  if (!parsed.success) return Response.json({ error: 'Prompt is required' }, { status: 400 });
  const { prompt, mode, language, voice, history, rounds, notes, now, functions, localModel, selectedModel = 'auto', userProviders } = parsed.data;

  const pickedLocal = selectedModel.startsWith('ollama:');
  const local = mode === 'offline' || (pickedLocal && mode === 'auto');
  const fromApp = prompt.startsWith(APP_LINE);
  const commands = fromApp || rounds.length ? { actions: [{ type: 'CHAT_REPLY' }], task: null, assignedAgent: 'SUSI' as const } : commandsIn(prompt);
  const recognized = Boolean(commands.task) || commands.actions[0].type !== 'CHAT_REPLY';
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const write = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          // The page has gone on to something else.
          closed = true;
        }
      };
      const send = (type: string, data: unknown) => write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
      // The voice gives up when it hears nothing for a while. A model that is still being loaded may take longer.
      const pulse = setInterval(() => write(': still working\n\n'), 10_000);
      const announce = (actions: unknown[], assignedAgent = 'SUSI') =>
        send('metadata', { assignedAgent, action: actions[0], actions, timestamp: new Date().toISOString() });
      /** Does what was recognized without an AI. */
      const obey = () => {
        announce(commands.actions, commands.assignedAgent);
        send('token', {
          token: commands.task ? taskReply(commands.task, language)
            : language === 'hi-IN' ? 'Command मिल गया। नतीजा task console में देखें।' : 'Command received. Check the task console for the result.',
        });
        send('done', { sourceProvider: 'local_smart', modelName: 'Local command parser', modeUsed: 'offline' });
      };

      /** Answers with one model. False when the next one should try. */
      let problem = '';
      const answer = async (provider: RequestProvider, model: string): Promise<boolean> => {
        const onThisPc = provider.id === 'ollama';
        const thinks = functions && !onThisPc;
        const turns = [...history.slice(onThisPc ? -4 : -8), ...thoughtTurns(prompt, rounds)];
        let sent = 0;
        try {
          const { text } = await streamAiText(provider, {
            model,
            system: thinks ? thinkingInstructions({ language, voice, notes, now: now || new Date().toLocaleString('en-IN', { dateStyle: 'full', timeStyle: 'short' }) }) : shortStyle(language),
            history: turns.slice(0, -1),
            prompt: turns.at(-1)!.content,
            temperature: onThisPc ? 0.2 : 0.4,
            maxTokens: onThisPc ? 200 : undefined,
            signal: req.signal,
            // A model on this PC may first have to be loaded from the disk.
            ...(onThisPc ? { firstTextMs: 100_000, totalMs: 120_000 } : { firstTextMs: 10_000, totalMs: 30_000, hurry: true }),
            // The words go to the voice as they are written, so it starts to speak early.
            onText: (soFar) => {
              const words = thinks ? speakable(soFar) : soFar;
              if (words.length <= sent) return;
              send('token', { token: words.slice(sent) });
              sent = words.length;
            },
          });
          const { speech, calls } = thinks ? readThought(text) : { speech: text, calls: [] };
          if (!speech && !calls.length) {
            problem ||= `${provider.name} gave an answer that could not be understood.`;
            return false;
          }
          if (speech.length > sent) send('token', { token: speech.slice(sent) });
          if (calls.length) send('calls', { said: speech, calls });
          send('done', {
            fullReply: speech,
            sourceProvider: onThisPc ? 'ollama' : provider.id === 'google_gemini' ? 'gemini' : 'cloud_api',
            modelName: `${onThisPc ? 'Ollama' : provider.name} (${model})`,
            modeUsed: onThisPc ? 'offline' : 'online',
          });
          return true;
        } catch (error) {
          if (req.signal.aborted) return true;
          problem ||= error instanceof AiProviderError ? error.message : `${provider.name} could not answer.`;
          console.warn(`[Voice AI] ${provider.id}:${model}: ${error instanceof AiProviderError ? error.message : 'request failed'}`);
          if (error instanceof AiProviderError && error.kind === 'busy') busyModels.remember(`${provider.id}:${model}`, provider.apiKey, error.retryAfterMs ?? 60_000);
          // What was already spoken cannot be taken back, so no other model starts again from the beginning.
          if (sent) send('done', { modeUsed: onThisPc ? 'offline' : 'online' });
          return sent > 0;
        }
      };
      const answerOnThisPc = async (): Promise<boolean> => {
        const [provider] = await providersForRequest({ selectedModel: `ollama:${pickedLocal ? selectedModel.slice('ollama:'.length) : localModel ?? ''}`, localOnly: true });
        return provider ? answer(provider, provider.quickModels[0]) : false;
      };

      try {
        const providers = local ? [] : await providersForRequest({ selectedModel: pickedLocal ? 'auto' : selectedModel, userProviders, onlineOnly: true });
        const candidates = providers
          .flatMap((provider) => provider.quickModels.map((model) => ({ provider, model, rests: busyModels.rests(`${provider.id}:${model}`, provider.apiKey) })))
          .sort((a, b) => Number(a.rests) - Number(b.rests));

        // A task for a named agent is clear without an AI. Everything else is better understood by one.
        if (commands.task || (recognized && !(functions && candidates.length))) return obey();
        if (!recognized) announce([{ type: 'CHAT_REPLY' }]);
        for (const { provider, model } of candidates) {
          if (await answer(provider, model)) return;
        }
        if (recognized) return obey();
        if (mode !== 'online' && await answerOnThisPc()) return;

        send('error', {
          error: mode === 'offline'
            ? 'Ollama is unavailable. Start Ollama and install a local model for offline answers.'
            : mode === 'online'
              ? `The online provider is unavailable. ${problem || 'Check its API key and model in AI Providers.'}`
              : problem || 'No AI provider is available. Add an API key in AI Providers, or start Ollama with a local model.',
        });
        send('done', { modeUsed: mode, available: false });
      } finally {
        clearInterval(pulse);
        if (!closed) controller.close();
        closed = true;
      }
    },
  });

  return new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' },
  });
}
