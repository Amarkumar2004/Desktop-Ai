/**
 * Recognizes simple PC commands without an AI: offline, without a key, or when no service answers.
 * With an AI the model decides what is meant, see voiceBrain.ts.
 */
import { normalizeSpokenCommand } from '@/lib/desktop/spokenCommands';
import { parseSpokenTask, type SpokenTask } from '@/lib/agentTeam/spokenTask';

type Agent = 'LEX' | 'SUSI' | 'SPY' | 'EURO';

export interface SpokenAction { type: string; payload?: Record<string, unknown> }

export interface SpokenCommands {
  /** At least one. A plain CHAT_REPLY means that nothing should be done. */
  actions: SpokenAction[];
  task: SpokenTask | null;
  assignedAgent: Agent;
}

function extractFilename(text: string): string {
  const fileMatch = text.match(/([a-zA-Z0-9_\-]+\.(?:tsx|ts|jsx|js|html|css|json|py|md|sql))/i);
  if (fileMatch && fileMatch[1]) return fileMatch[1];
  const words = text.split(/\s+/);
  const candidate = words.find((w) => w.includes('.'));
  if (candidate) return candidate.replace(/[^a-zA-Z0-9._-]/g, '');
  return 'component.tsx';
}

function parseSingleAction(clause: string, lastActionType?: string): { action: SpokenAction; assignedAgent: Agent } | null {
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

export function commandsIn(prompt: string): SpokenCommands {
  // Multi-clause conjunction splitting
  const conjunctRegex = /\b(?:aur\s+phir|aur\s+saath\s+mein|and\s+then|and\s+also|ke\s+baad)\b|[;,]|\b(?:aur|and)\b|\s(?:और फिर|और|फिर)\s/i;
  const rawParts = prompt.split(conjunctRegex).map((p: string) => p.trim()).filter((p: string) => p.length > 0);

  const actions: SpokenAction[] = [];
  let assignedAgent: Agent = 'SUSI';
  let task: SpokenTask | null = null;
  let lastType = "";
  let from = 0;

  for (const part of rawParts) {
    const start = prompt.indexOf(part, from);
    from = start + part.length;
    // 1. Task creation. It takes the rest of the sentence: "aur" and commas belong to what should be made.
    task = parseSpokenTask(prompt.slice(start));
    if (task) break;
    const res = parseSingleAction(part, lastType);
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
    const singleRes = task ? null : parseSingleAction(prompt);
    if (singleRes && singleRes.action) {
      actions.push(singleRes.action);
      assignedAgent = singleRes.assignedAgent;
    } else {
      actions.push({ type: "CHAT_REPLY" });
    }
  }

  return { actions, task, assignedAgent };
}
