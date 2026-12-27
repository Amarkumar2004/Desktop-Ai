import { AiProviderError, streamAiText } from '@/backend/services/aiTextStream';
import { providersForRequest } from '@/backend/services/providerCredentials';
import { busyModels } from '@/backend/services/refusals';
import { authorizeVoiceRequest } from '@/lib/security/voiceApiAuth';
import { NextRequest } from 'next/server';
import { getLocalOllamaModels, localOllamaUrl } from '@/backend/services/localOllama';
import { normalizeSpokenCommand } from '@/lib/desktop/spokenCommands';
import { parseSpokenTask, type SpokenTask } from '@/lib/agentTeam/spokenTask';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function voiceStyle(language: string): string {
  return `You are SUSI, a friendly desktop assistant. Give a direct answer in one or two short sentences. Match the user's language and script. Reply in English for an English question and in simple everyday Hinglish for mixed Hindi and English. Use ${language} if unclear. Write plain text for speech and avoid repetition.`;
}

/** What SUSI says when a task was given, or when nobody said what should be done. */
function taskReply({ agent, text }: SpokenTask, language: string): string {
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

function extractFilename(text: string): string {
  const fileMatch = text.match(/([a-zA-Z0-9_\-]+\.(?:tsx|ts|jsx|js|html|css|json|py|md|sql))/i);
  if (fileMatch && fileMatch[1]) return fileMatch[1];
  const words = text.split(/\s+/);
  const candidate = words.find((w) => w.includes('.'));
  if (candidate) return candidate.replace(/[^a-zA-Z0-9._-]/g, '');
  return 'component.tsx';
}

async function tryOllamaReply(
  prompt: string,
  history: Array<{ role: string; content: string }>,
  language: string,
  requestedModel: unknown,
  sendEvent: (type: string, data: unknown) => void,
): Promise<boolean> {
  try {
    const models = await getLocalOllamaModels();
    if (!models?.length) return false;
    const configuredModel = typeof requestedModel === 'string' ? requestedModel : process.env.OLLAMA_MODEL;
    const preferredModel = models.find((name) => name === configuredModel)
      || models.find((name) => name.split(':')[0] === configuredModel)
      || models.find((name) => /^qwen|^llama|^mistral/i.test(name))
      || models[0];

    const localInstructions = language === 'hi-IN'
      ? 'You are SUSI, a friendly Indian assistant. Give one practical answer in everyday Hinglish, using Hindi words written in Roman letters and common English words. Be concise. Do not repeat the question.'
      : voiceStyle(language);

    const chatRes = await fetch(`${localOllamaUrl()}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: preferredModel,
        messages: [
          { role: 'system', content: localInstructions },
          ...history.slice(-4).map((m) => ({
            role: m.role === 'assistant' ? 'assistant' : 'user',
            content: m.content,
          })),
          { role: 'user', content: prompt },
        ],
        options: { temperature: 0.2, repeat_penalty: 1.15, num_predict: 96 },
        stream: true,
      }),
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    });

    if (!chatRes.ok || !chatRes.body) return false;

    const reader = chatRes.body.getReader();
    const decoder = new TextDecoder();
    let fullReply = '';
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line.trim());
          const token = parsed.message?.content || parsed.response || '';
          if (token) {
            fullReply += token;
            sendEvent('token', { token });
          }
        } catch {}
      }
    }

    if (buffer.trim()) {
      try {
        const parsed = JSON.parse(buffer.trim());
        const token = parsed.message?.content || parsed.response || '';
        if (token) {
          fullReply += token;
          sendEvent('token', { token });
        }
      } catch {}
    }

    if (fullReply.trim()) {
      console.log(`[Ollama AI] Completed successfully. Length: ${fullReply.length}`);
      sendEvent('done', {
        fullReply,
        sourceProvider: 'ollama',
        modelName: `Ollama (${preferredModel})`,
        modeUsed: 'offline',
      });
      return true;
    }
  } catch (error) {
    console.warn('[Ollama AI] Request failed:', error instanceof Error ? error.message : '');
  }
  return false;
}

export async function POST(req: NextRequest) {
  const denied = await authorizeVoiceRequest(req);
  if (denied) return denied;

  const encoder = new TextEncoder();

  let body: any;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400 });
  }

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) return Response.json({ error: 'Prompt is required' }, { status: 400 });
  const mode = body.mode === 'offline' || body.mode === 'online' ? body.mode : 'auto';
  const language = typeof body.language === 'string' && /^[a-z]{2}-[A-Z]{2}$/.test(body.language)
    ? body.language
    : 'hi-IN';
  const history: Array<{ role: string; content: string }> = Array.isArray(body.history) ? body.history : [];

  // -------------------------------------------------------------------------
  // Multi-Command Extraction Engine (Parallel & Sequential Clause Analysis)
  // -------------------------------------------------------------------------
  function parseSingleAction(
    clause: string,
    fullText: string,
    lastActionType?: string
  ): { action: any; assignedAgent: "LEX" | "SUSI" | "SPY" | "EURO" } | null {
    const spoken = normalizeSpokenCommand(clause);
    const clLower = spoken.toLowerCase().trim();
    if (!clLower) return null;
    const has = (words: string) => new RegExp(`\\b(?:${words})\\b`).test(clLower);
    const request = clLower.replace(/^(?:(?:hey|ok|please|plz|bhai|susi|kripya|zara|ab|now|then|and|(?:can|could|would|will) you)[\s,]+)+/, "");

    // System information is the one topic where a question is also a request.
    if (
      has("telemetry|system info(?:rmation)?|cpu usage|memory (?:info|usage)") ||
      (has("ram") && has("usage|used|free|available|how much|kitni|bachi|khali")) // Ram is also a common name
    ) {
      return { assignedAgent: "LEX", action: { type: "SYSTEM_INFO", payload: {} } };
    }

    // "How do I create a file?" is conversation, not a command.
    if (/^(?:what|why|how|who|when|where|which)\b/.test(request)) return null;

    const website = /^open "(https:\/\/[^"]+)"$/.exec(spoken);
    if (website) {
      return { assignedAgent: "SUSI", action: { type: "OPEN_URL", payload: { url: website[1] } } };
    }
    const spokenFolder = /^open folder (\w+)$/.exec(spoken);
    if (spokenFolder) {
      return { assignedAgent: "SUSI", action: { type: "OPEN_SPECIAL_FOLDER", payload: { folder: spokenFolder[1] } } };
    }
    if (spoken === "play" || spoken === "pause") {
      return { assignedAgent: "SUSI", action: { type: "MEDIA_CONTROL", payload: { action: "play_pause" } } };
    }

    // 2. File creation
    if ((clLower.includes("file") || clLower.includes("component")) && (clLower.includes("create") || clLower.includes("banao") || clLower.includes("make"))) {
      const filename = extractFilename(clause);
      return {
        assignedAgent: "LEX",
        action: {
          type: "CREATE_FILE",
          payload: {
            filename,
            content: `// Autonomously created by SUSI AI\nexport default function Module() {\n  return <div>${filename} Ready</div>;\n}\n`,
          },
        },
      };
    }

    // 3. Tab navigation
    if (has("code") && !/\bvs ?code\b|visual studio/.test(clLower) && (clLower.includes("tab") || clLower.includes("kholo") || clLower.includes("open"))) {
      return { assignedAgent: "LEX", action: { type: "NAVIGATE_TAB", payload: { tab: "code" } } };
    }
    if (clLower.includes("task") && !has("task manager") && (clLower.includes("tab") || clLower.includes("kholo") || clLower.includes("open") || clLower.includes("board"))) {
      return { assignedAgent: "SUSI", action: { type: "NAVIGATE_TAB", payload: { tab: "tasks" } } };
    }
    if (clLower.includes("agent") && (clLower.includes("tab") || clLower.includes("kholo") || clLower.includes("open"))) {
      return { assignedAgent: "LEX", action: { type: "NAVIGATE_TAB", payload: { tab: "agents" } } };
    }

    // 4. Clipboard ("clipboard mein kya hai" is a request, "clipboard kya hai" is a question)
    if (has("clipboard") && has("read|show|open|padho|dikhao|clipboard mein|clipboard me")) {
      return { assignedAgent: "SUSI", action: { type: "CLIPBOARD_ACTION", payload: { action: "read" } } };
    }

    // Hindi questions carry the question word anywhere in the sentence.
    if (
      has("kya (?:hai|hain|hota|hoti|hote)|kaise|kyun|kyu|kyon|kaun|matlab|meaning|kahan|kab") ||
      /(?:^|\s)(?:क्या (?:है|हैं|होता|होती|होते)|कैसे|क्यों|कौन|मतलब|कहां|कहाँ|कब)(?=[\s,.?!।]|$)/u.test(clLower)
    ) {
      return null;
    }

    // 5. Screenshot
    if (clLower.includes("screenshot") || clLower.includes("screen capture") || clLower.includes("screen photo")) {
      return { assignedAgent: "SUSI", action: { type: "TAKE_SCREENSHOT", payload: {} } };
    }

    // 6. Window control / Desktop
    if (clLower.includes("desktop dikhao") || clLower.includes("show desktop") || clLower.includes("minimize all") || clLower.includes("sab minimize") || clLower === "desktop") {
      return { assignedAgent: "SUSI", action: { type: "WINDOW_CONTROL", payload: { action: "show_desktop" } } };
    }

    // 7. Volume
    const volAction = has("mute|unmute") ? "mute"
      : !has("volume|sound|aa?waa?z") ? undefined
        : has("up|badhao|badha do|tez|zyada|increase|raise") ? "up"
          : has("down|kam|dheere|dheemi|dheema|ghatao|ghata do|decrease|lower|reduce") ? "down"
            : has("off|band (?:karo|kar do|kr do|kardo|kijiye)") ? "mute" : undefined;
    if (volAction) {
      return { assignedAgent: "SUSI", action: { type: "VOLUME_CONTROL", payload: { action: volAction } } };
    }

    // 8. Media
    if (
      has("music|songs?|gaa?na|gaa?ne|tracks?") &&
      has("play|pause|roko|rok do|chalao|chala do|bajao|next|agla|prev|previous|pichla")
    ) {
      let mediaAction = "play_pause";
      if (clLower.includes("next") || clLower.includes("agla")) mediaAction = "next";
      else if (clLower.includes("prev") || clLower.includes("previous") || clLower.includes("pichla")) mediaAction = "prev";
      return { assignedAgent: "SUSI", action: { type: "MEDIA_CONTROL", payload: { action: mediaAction } } };
    }

    // 9. Power
    if (
      has("pc|computer|laptop|system|screen") &&
      has("lock|sleep|restart|shut ?down")
    ) {
      let pwrAction = "lock";
      if (clLower.includes("sleep")) pwrAction = "sleep";
      else if (clLower.includes("restart")) pwrAction = "restart";
      else if (has("shut ?down")) pwrAction = "shutdown";
      return { assignedAgent: "SUSI", action: { type: "POWER_CONTROL", payload: { action: pwrAction } } };
    }

    // 10. Special folder
    if (
      clLower.includes("downloads folder") ||
      clLower.includes("download folder") ||
      clLower.includes("desktop folder") ||
      clLower.includes("recycle bin") ||
      clLower.includes("recyclebin")
    ) {
      let folder = "downloads";
      if (clLower.includes("recycle") && (clLower.includes("khali") || clLower.includes("empty") || clLower.includes("clean"))) {
        folder = "empty_recycle_bin";
      } else if (clLower.includes("recycle")) {
        folder = "recycle_bin";
      } else if (clLower.includes("desktop")) {
        folder = "desktop";
      }
      return { assignedAgent: "SUSI", action: { type: "OPEN_SPECIAL_FOLDER", payload: { folder } } };
    }

    // 11. Close App
    if (
      (/^(?:close|kill)\b/.test(request) || has("(?:close|band|kill) (?:karo|kar do|kr do|kardo|kijiye)|hatao")) &&
      !clLower.includes("tab") &&
      !clLower.includes("task")
    ) {
      let targetApp = "chrome";
      if (clLower.includes("notepad") || clLower.includes("note")) targetApp = "notepad";
      else if (clLower.includes("calc") || clLower.includes("calculator")) targetApp = "calculator";
      else if (clLower.includes("spotify")) targetApp = "spotify";
      else if (clLower.includes("vlc")) targetApp = "vlc";
      else if (clLower.includes("discord")) targetApp = "discord";
      else if (clLower.includes("word") || clLower.includes("winword")) targetApp = "word";
      else if (clLower.includes("excel")) targetApp = "excel";
      else if (clLower.includes("code") || clLower.includes("vscode")) targetApp = "code";
      else if (clLower.includes("paint")) targetApp = "paint";
      else if (clLower.includes("chrome") || clLower.includes("browser")) targetApp = "chrome";
      else {
        const cleaned = clLower
          .replace(/\b(please|plz|bhai|susi|assistant|kripya|zara|ab|abb|mujhe)\b/gi, "")
          .replace(/\b(close\s+kar\s+do|close\s+karo|close|band\s+kar\s+do|band\s+karo|band|kill|hatao)\b/gi, "")
          .replace(/\b(application|app)\b/gi, "")
          .replace(/[?!.,]/g, "")
          .trim();
        targetApp = cleaned || "chrome";
      }
      return { assignedAgent: "SUSI", action: { type: "CLOSE_APP", payload: { appName: targetApp, target: targetApp } } };
    }

    // 12. Open App
    if (
      !has("tabs?") &&
      (/^(?:open(?! source\b)|launch)\b/.test(request) ||
        /^start (?:the |up )?(?:google |ms |microsoft )?(?:chrome|edge|browser|notepad|calc|calculator|settings?|vs ?code|explorer|paint|cmd|terminal|task manager|spotify|discord|whatsapp|telegram|steam|vlc|word|excel|powerpoint|zoom)\b/.test(request) ||
        has("(?:open|start|launch) (?:karo|kar do|kr do|kardo|kijiye|kr|karna|krna)|kholo|khol do|kholdo|kholiye|kholna|khol|chalao|chala do")) &&
      !clLower.includes("create task") &&
      !clLower.includes("task add") &&
      !clLower.includes("create file")
    ) {
      let targetApp = "chrome";
      if (clLower.includes("notepad") || clLower.includes("note")) targetApp = "notepad";
      else if (clLower.includes("calc") || clLower.includes("calculator")) targetApp = "calculator";
      else if (clLower.includes("setting")) targetApp = "settings";
      else if (clLower.includes("vs code") || clLower.includes("vscode") || clLower.includes("code")) targetApp = "code";
      else if (clLower.includes("explorer") || clLower.includes("file manager")) targetApp = "explorer";
      else if (clLower.includes("paint")) targetApp = "paint";
      else if (clLower.includes("cmd") || clLower.includes("terminal")) targetApp = "cmd";
      else if (clLower.includes("task manager") || clLower.includes("taskmgr")) targetApp = "task manager";
      else if (clLower.includes("spotify")) targetApp = "spotify";
      else if (clLower.includes("discord")) targetApp = "discord";
      else if (clLower.includes("whatsapp")) targetApp = "whatsapp";
      else if (clLower.includes("telegram")) targetApp = "telegram";
      else if (clLower.includes("steam")) targetApp = "steam";
      else if (clLower.includes("vlc")) targetApp = "vlc";
      else if (clLower.includes("word") || clLower.includes("winword") || clLower.includes("ms word")) targetApp = "word";
      else if (clLower.includes("excel") || clLower.includes("sheet") || clLower.includes("ms excel")) targetApp = "excel";
      else if (clLower.includes("powerpoint") || clLower.includes("ppt") || clLower.includes("slide")) targetApp = "powerpoint";
      else if (clLower.includes("zoom")) targetApp = "zoom";
      else if (clLower.includes("chrome") || clLower.includes("browser") || clLower.includes("google") || clLower.includes("application") || clLower.includes("app")) targetApp = "chrome";
      else {
        const cleaned = clLower
          .replace(/\b(please|plz|bhai|susi|assistant|kripya|zara|ab|abb|mujhe|mera|meri)\b/gi, "")
          .replace(/\b(open\s+kar\s+do|open\s+karo|open\s+kijiye|open\s+kr|open\s+krna|open)\b/gi, "")
          .replace(/\b(khol\s+do|kholo|kholiye|kholna|khol)\b/gi, "")
          .replace(/\b(launch\s+kar\s+do|launch\s+karo|launch|start\s+kar\s+do|start\s+karo|start|chalao)\b/gi, "")
          .replace(/\b(application|app)\b/gi, "")
          .replace(/[?!.,]/g, "")
          .trim();
        targetApp = cleaned || "chrome";
      }
      return { assignedAgent: "SUSI", action: { type: "OPEN_APP", payload: { appName: targetApp, target: targetApp } } };
    }

    // 13. Chained OPEN_APP continuation (e.g. "open chrome and notepad")
    if (lastActionType === "OPEN_APP") {
      const knownApps = ["chrome", "notepad", "calc", "calculator", "settings", "code", "vscode", "paint", "spotify", "vlc", "discord", "word", "excel", "powerpoint", "zoom", "steam", "whatsapp", "telegram"];
      const matched = knownApps.find((a) => clLower.includes(a));
      if (matched) {
        const targetApp = matched === "calc" ? "calculator" : matched;
        return { assignedAgent: "SUSI", action: { type: "OPEN_APP", payload: { appName: targetApp, target: targetApp } } };
      }
    }

    // 14. Chained CLOSE_APP continuation
    if (lastActionType === "CLOSE_APP") {
      const knownApps = ["chrome", "notepad", "calc", "calculator", "settings", "code", "vscode", "paint", "spotify", "vlc", "discord", "word", "excel", "powerpoint", "zoom", "steam", "whatsapp", "telegram"];
      const matched = knownApps.find((a) => clLower.includes(a));
      if (matched) {
        const targetApp = matched === "calc" ? "calculator" : matched;
        return { assignedAgent: "SUSI", action: { type: "CLOSE_APP", payload: { appName: targetApp, target: targetApp } } };
      }
    }

    return null;
  }

  // Multi-clause conjunction splitting
  const conjunctRegex = /\b(?:aur\s+phir|aur\s+saath\s+mein|and\s+then|and\s+also|ke\s+baad)\b|[;,]|\b(?:aur|and)\b|\s(?:और फिर|और|फिर)\s/i;
  const rawParts = prompt.split(conjunctRegex).map((p: string) => p.trim()).filter((p: string) => p.length > 0);

  const actions: any[] = [];
  let assignedAgent: "LEX" | "SUSI" | "SPY" | "EURO" = "SUSI";
  let task: SpokenTask | null = null;
  let lastType = "";
  let from = 0;

  for (const part of rawParts) {
    const start = prompt.indexOf(part, from);
    from = start + part.length;
    // 1. Task creation. It takes the rest of the sentence: "aur" and commas belong to what should be made.
    task = parseSpokenTask(prompt.slice(start));
    if (task) break;
    const res = parseSingleAction(part, prompt, lastType);
    if (res && res.action && res.action.type !== "CHAT_REPLY") {
      actions.push(res.action);
      assignedAgent = res.assignedAgent;
      lastType = res.action.type;
    }
  }

  if (task?.text) {
    const priority = /\b(?:urgent|critical)\b|अर्जेंट/iu.test(prompt) ? "Critical" : "High";
    actions.push({ type: "CREATE_TASK", payload: { title: task.text, priority, agent: task.agent } });
    assignedAgent = task.agent;
  }

  // Fallback to single action if no multi-clause or no sub-actions detected
  if (actions.length === 0) {
    const singleRes = task ? null : parseSingleAction(prompt, prompt);
    if (singleRes && singleRes.action) {
      actions.push(singleRes.action);
      assignedAgent = singleRes.assignedAgent;
    } else {
      actions.push({ type: "CHAT_REPLY" });
    }
  }

  const action = actions[0] || { type: "CHAT_REPLY" };
  const stream = new ReadableStream({
    async start(controller) {
      let isClosed = false;

      const sendEvent = (type: string, data: any) => {
        if (isClosed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch (err: any) {
          isClosed = true;
          console.warn(`[AI Router] Send event skipped (${type}): ${err?.message || err}`);
        }
      };

      const closeController = () => {
        if (isClosed) return;
        isClosed = true;
        try {
          controller.close();
        } catch (err: any) {
          console.warn(`[AI Router] Controller close skipped: ${err?.message || err}`);
        }
      };

      // Emit metadata first
      sendEvent('metadata', {
        assignedAgent,
        action,
        actions,
        timestamp: new Date().toISOString(),
      });

      if (task || action.type !== 'CHAT_REPLY') {
        const reply = task ? taskReply(task, language)
          : language === 'hi-IN' ? 'Command मिल गया। नतीजा task console में देखें।' : 'Command received. Check the task console for the result.';
        sendEvent('token', { token: reply });
        sendEvent('done', {
          sourceProvider: 'local_smart',
          modelName: 'Local command parser',
          modeUsed: 'offline',
        });
        closeController();
        return;
      }

      const picked = typeof body.selectedModel === 'string' ? body.selectedModel : 'auto';
      const pickedLocal = picked.startsWith('ollama:');
      const localModel = pickedLocal ? picked.slice('ollama:'.length) : body.localModel;
      if (pickedLocal && mode === 'auto' && await tryOllamaReply(prompt, history, language, localModel, sendEvent)) {
        closeController();
        return;
      }

      const providers = mode === 'offline' ? [] : await providersForRequest({
        selectedModel: pickedLocal ? 'auto' : picked,
        userProviders: typeof body.userProviders === 'object' && body.userProviders ? body.userProviders : undefined,
        onlineOnly: true,
      });
      const candidates = providers
        .flatMap((provider) => provider.quickModels.map((model) => ({ provider, model, key: `${provider.id}:${model}` })))
        .sort((a, b) => Number(busyModels.rests(a.key, a.provider.apiKey)) - Number(busyModels.rests(b.key, b.provider.apiKey)));
      let problem = '';
      for (const { provider, model, key } of candidates) {
        if (req.signal.aborted) break;
        let sent = 0;
        try {
          const { text } = await streamAiText(provider, {
            model,
            system: voiceStyle(language),
            history: history.slice(-4).map(({ role, content }) => ({ role: role === 'assistant' ? 'assistant' : 'user', content })),
            prompt,
            temperature: 0.4,
            signal: req.signal,
            firstTextMs: 10_000,
            totalMs: 30_000,
            hurry: true,
            // The words go to the voice as they are written, so it starts to speak early.
            onText: (soFar) => {
              sendEvent('token', { token: soFar.slice(sent) });
              sent = soFar.length;
            },
          });
          sendEvent('done', {
            fullReply: text,
            sourceProvider: provider.id === 'google_gemini' ? 'gemini' : 'cloud_api',
            modelName: `${provider.name} (${model})`,
            modeUsed: 'online',
          });
          closeController();
          return;
        } catch (error) {
          if (req.signal.aborted) break;
          problem ||= error instanceof AiProviderError ? error.message : `${provider.name} could not answer.`;
          console.warn(`[Voice AI] ${key}: ${error instanceof AiProviderError ? error.message : 'request failed'}`);
          if (error instanceof AiProviderError && error.kind === 'busy') busyModels.remember(key, provider.apiKey, error.retryAfterMs ?? 60_000);
          // What was already spoken cannot be taken back, so no other model starts again from the beginning.
          if (sent) {
            sendEvent('done', { modeUsed: 'online' });
            closeController();
            return;
          }
        }
      }

      if (mode !== 'online' && !pickedLocal && await tryOllamaReply(prompt, history, language, localModel, sendEvent)) {
        closeController();
        return;
      }

      const unavailable = mode === 'offline'
        ? 'Ollama is unavailable. Start Ollama and install a local model for offline answers.'
        : mode === 'online'
          ? `The online provider is unavailable. ${problem || 'Check its API key and model in AI Providers.'}`
          : problem || 'No AI provider is available. Add an API key in AI Providers, or start Ollama with a local model.';
      sendEvent('error', { error: unavailable });
      sendEvent('done', { modeUsed: mode, available: false });
      closeController();
    },
    cancel() {
      // Client disconnect / stream abort handler
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
}


