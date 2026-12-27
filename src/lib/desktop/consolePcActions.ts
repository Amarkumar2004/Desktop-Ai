import { normalizeSpokenCommand } from './spokenCommands';

type WindowControl = { window: string; control: string };
export type WindowOperation = 'close' | 'minimize' | 'maximize' | 'show';

export type NativeConsoleAction =
  | { kind: 'launch'; app: string }
  | { kind: 'open_url'; url: string; chrome: boolean }
  | { kind: 'youtube_play'; query: string }
  | { kind: 'seek'; seconds: number }
  | { kind: 'open_folder'; path: string }
  | { kind: 'list_windows' }
  | { kind: 'window'; operation: WindowOperation; window: string }
  | { kind: 'inspect_window'; window: string }
  | { kind: 'screenshot' }
  | ({ kind: 'click' } & WindowControl)
  | ({ kind: 'type'; text: string } & WindowControl)
  | { kind: 'scroll'; down: boolean; window?: string; control?: string; repeat?: number; continuous?: true; intervalMs?: number }
  | { kind: 'read_file'; path: string }
  | { kind: 'chrome_volume'; operation: string; percent?: number }
  | { kind: 'media' | 'volume' | 'clipboard'; operation: string };

const quotedArgument = String.raw`("(?:[^"\\]|\\.)*"|“[^”]*”|.+?)`;
const typeCommand = new RegExp(`^type ${quotedArgument} into ${quotedArgument} in (.+)$`, 'i');
const controlCommand = new RegExp(`^click ${quotedArgument} in (.+)$`, 'i');
/** Any app of the Start menu, as opposed to the few names that work without the word "app". */
const installedApp = new RegExp(`^(?:open|launch|start) app ${quotedArgument}[.!?।]?$`, 'i');
export const windowCommand = new RegExp(`^(close|minimi[sz]e|maximi[sz]e|show) window ${quotedArgument}[.!?।]?$`, 'i');
/** Apps that are known by their name alone. Other names could be anything, so they need the word "app". */
const appName = String.raw`((?:google )?chrome|(?:microsoft )?edge|firefox|brave|notepad|calculator|calc|mspaint|paint|file explorer|explorer|settings|camera|whatsapp|telegram|discord|zoom|(?:microsoft )?teams|spotify|vlc|(?:(?:ms|microsoft) )?(?:word|excel|powerpoint|outlook|onenote)|vs ?code|visual studio code)`;
const knownApp = new RegExp(`^${appName}(?: app)?[.!?।]?$`, 'i');
const knownAppWindow = new RegExp(`^(close|minimi[sz]e|maximi[sz]e) (?:the )?${appName}(?: (?:app|window))?[.!?।]?$`, 'i');
const chromeVolumePrefix = String.raw`(?:chrome|song(?:\s+(?:ki|ka))?|gaa?ne\s+(?:ki|ka))\s+volume`;
export const volumeCommandStart = new RegExp(String.raw`^(?:set\s+)?(?:${chromeVolumePrefix}|volume)\b`, 'i');
const relativeChromeVolume = new RegExp(String.raw`^${chromeVolumePrefix}(?:\s+ko)?\s+(up|down|kam|badhao)(?:\s+(?:karo|kar do|kr do))?[.!?]?$`, 'i');
const exactChromeVolume = new RegExp(String.raw`^(?:set\s+)?(?:${chromeVolumePrefix}|volume)(?:\s+(?:to|ko))?\s+(\d+)(?:\s*%|\s+percent)(?:\s+(?:kr do|kar do|karo))?[.!?]?$`, 'i');

function argument(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('“') && trimmed.endsWith('”')) return trimmed.slice(1, -1);
  return trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1).replace(/\\(["\\])/g, '$1')
    : trimmed;
}

const websiteAliases: Record<string, string> = {
  amazon: 'https://www.amazon.in/',
  youtube: 'https://www.youtube.com/',
  google: 'https://www.google.com/',
  gmail: 'https://mail.google.com/',
  github: 'https://github.com/',
  wikipedia: 'https://www.wikipedia.org/',
  instagram: 'https://www.instagram.com/',
  facebook: 'https://www.facebook.com/',
  flipkart: 'https://www.flipkart.com/',
  linkedin: 'https://www.linkedin.com/',
  netflix: 'https://www.netflix.com/',
  chatgpt: 'https://chatgpt.com/',
};
const websiteTarget = String.raw`(${Object.keys(websiteAliases).join('|')}|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63})`;
const websitePrefix = String.raw`(?:(?:please|and|then|aur|phir|और|फिर)\s+)*`;
const openWebsite = new RegExp(`^${websitePrefix}(?:(?:open|visit|launch)\\s+)+(?:the\\s+)?${websiteTarget}(?:\\s+(?:website|site))?[.!?।]?$`, 'iu');
const namedWebsite = new RegExp(`^${websitePrefix}${websiteTarget}\\s+(?:website|site)(?:\\s+(?:ko\\s+)?(?:open(?:\\s+karo)?|kholo|खोलो))?[.!?।]?$`, 'iu');

const shortCommand = /^(?:(?:volume )?(?:up|down|mute)|(?:play|pause)(?: (?:music|media|video))?|(?:next|previous) track|(?:read|show) (?:the )?clipboard)[\s.!?।]+$/iu;

export function normalizePcCommand(value: string): string {
  const text = value.trim();
  let command = text;
  if (text.startsWith('“')) {
    // An unmatched opening quote is common when a suggested command is copied.
    // Keep a closing quote that belongs to a quoted argument inside the command.
    const opens = text.match(/“/g)?.length ?? 0;
    const closes = text.match(/”/g)?.length ?? 0;
    command = text.slice(1, text.endsWith('”') && opens === closes ? -1 : undefined).trim();
  } else if (text.startsWith('"')) {
    const quotes = text.match(/\\.|"/g)?.filter((token) => token === '"').length ?? 0;
    command = text.slice(1, text.endsWith('"') && quotes % 2 === 0 ? -1 : undefined).trim();
  }
  const normalized = command.replace(/^(?:(?:like(?:\s+an?)?|and(?:\s+then)?|then|aur|phir|फिर|और)[\s,]+)+(?=(?:please\s+)?(?:open|launch|play|search|scroll|stop)\b)/iu, '')
    .replace(/^(?:i mean|i said|mera matlab|मेरा मतलब)[\s,]+(?=(?:please\s+)?(?:open|launch|play|search|stop)\b)/iu, '')
    .replace(/^(?:can|could|would) you (?:please )?(?=(?:open|launch|play|search|scroll|take|read|inspect)\b)/i, '');
  const spoken = normalizeSpokenCommand(normalized);
  if (spoken !== normalized) return spoken;
  // Speech recognizers end every phrase with punctuation: "Volume up."
  if (shortCommand.test(normalized)) return normalized.replace(/[\s.!?।]+$/u, '');
  const website = openWebsite.exec(normalized) ?? namedWebsite.exec(normalized);
  if (!website) return normalized;
  const target = website[1].toLowerCase();
  return `open ${JSON.stringify(websiteAliases[target] ?? `https://${target}/`)}`;
}

const openChromeThen = /^(?:please\s+)?(?:(?:open|launch)\s+(?:the\s+)?(?:google\s+)?chrome|(?:(?:google|गूगल)\s+)?(?:chrome|क्रोम)\s+(?:kholo|खोलो))\s*,?\s+(?:and then|and|then|aur|phir|और|फिर|&)\s+(.+)$/iu;
const unspecifiedSong = /^(?:a|any|the|that|this|some)?\s*(?:song|music|gaana|gana|गाना)?$/iu;

export function chromeSongRequest(label: string): { query: string } | undefined {
  const tail = openChromeThen.exec(normalizePcCommand(label))?.[1]?.replace(/[.!?।]+$/u, '').trim();
  if (!tail) return;
  const english = /^play(?:\s*,?\s+(.+))?$/iu.exec(tail);
  const hinglish = /^(?:(.+?)\s+)?(?:chala(?:\s+do|o)|चलाओ|चला दो|play karo|प्ले करो)$/iu.exec(tail);
  const match = english ?? hinglish;
  if (!match) return;
  const query = (match[1] ?? '').replace(/\s+(?:on|par|pe|पर|पे)\s+(?:youtube|yt|यूट्यूब|यू ट्यूब)$/iu, '')
    .replace(/^(?:youtube|yt|यूट्यूब|यू ट्यूब)\s+(?:par|pe|पर|पे)\s+/iu, '').trim();
  return { query: unspecifiedSong.test(query) ? '' : argument(query) };
}

export function chromeSongCommand(query: string): string {
  return `open Chrome then play ${JSON.stringify(query)} on YouTube`;
}

/** Normalize only complete scrolling requests, never quoted text or other actions. */
export function normalizeScrollCommand(value: string): string {
  const text = value.trim().replace(/^(?:please|zara|kripya)\s+/i, '').replace(/[.!?।]+$/u, '')
    .replace(/^(?:is|iss|ye|yeh|इस)\s+(?:website|page|window|वेबसाइट)\s+(?:ko\s+)?(dheere(?: dheere)?|slowly|धीरे(?: धीरे)?)\s+(?:scroll|स्क्रॉल)\s+(?:karo|kar do|करो)$/iu, 'scroll $1');
  const match = /^(?:(keep)\s+)?(?:scroll(?:ing)?|स्क्रॉल)\s+(.+)$/iu.exec(text);
  if (!match) return value;
  let body = match[2];
  const target = /\s+in\s+(.+)$/i.exec(body);
  if (target) body = body.slice(0, target.index);
  body = body.replace(/^(?:(?:this|the|current|isi)\s+)?(?:website|page|window)(?:\s+ko)?\s*/i, '');
  const speed = /\b(very slowly|slowly|slow|fast|quickly)\b|dheere(?:\s+dheere)?|धीरे(?:\s+धीरे)?|तेज|tez/iu.exec(body);
  let interval: number | undefined;
  if (speed) {
    interval = /very slowly|dheere dheere|धीरे धीरे/iu.test(speed[0]) ? 2000 : /fast|quickly|तेज|tez/iu.test(speed[0]) ? 250 : 1200;
    body = body.replace(speed[0], '');
  }
  body = body.replace(/\s*(?:kar do|karo|करो|कर दो)\s*$/iu, '').trim();
  if (!/^(?:up|down|neeche|niche|upar|नीचे|ऊपर)?$/iu.test(body)) return value;
  if (!body && !speed) return value;
  const direction = /^(?:up|upar|ऊपर)$/iu.test(body) ? 'up' : 'down';
  const continuous = !!match[1] || !!speed;
  return `${continuous ? 'keep scrolling' : 'scroll'} ${direction}${interval ? ` every ${interval} ms` : ''}${target ? ` in ${target[1]}` : ''}`;
}

export function scrollSpeedChange(text: string): 'slower' | 'faster' | undefined {
  if (/^(?:scroll (?:more slowly|slower)|(?:thoda aur |aur )?dheere(?: karo)?|थोड़ा धीरे करो|slower)[.!?।]?$/iu.test(text.trim())) return 'slower';
  if (/^(?:scroll faster|(?:thoda |aur )?tez(?: karo)?|तेज करो|faster)[.!?।]?$/iu.test(text.trim())) return 'faster';
}

export function parseNativePcAction(label: string): NativeConsoleAction {
  let text = normalizeScrollCommand(normalizePcCommand(label))
    .replace(/^(?:open|launch)\s+(?:the\s+)?(downloads|documents|desktop|pictures|videos|music)(?:\s+folder)?[.!?।]?$/i, 'open folder $1')
    .replace(/^(downloads|documents|desktop|pictures|videos|music)\s+(?:folder\s+)?(?:kholo|खोलो)[.!?।]?$/iu, 'open folder $1')
    .replace(/^(?:keep )?scroll(?:ing)?(?:\s+(?:this|the|current|isi)\s+(?:website|page|window))?\s+(?:slowly|dheere(?: dheere)?|धीरे(?: धीरे)?)(?:\s+(?:down|neeche|नीचे))?[.!?।]?$/iu, 'keep scrolling down')
    .replace(/^scroll\s+(?:neeche|niche|नीचे)(?:\s+(?:karo|करो))?[.!?।]?$/iu, 'scroll down')
    .replace(/^scroll\s+(?:upar|ऊपर)(?:\s+(?:karo|करो))?[.!?।]?$/iu, 'scroll up')
    .replace(/^(pause|play)(?:\s+(?:the\s+)?(?:song|gaana|gana|गाना))?[.!?।]?$/iu, '$1');
  const speed = /\s+every (\d+) ms(?=\s+in\s+|$)/i.exec(text);
  const intervalMs = speed ? Number(speed[1]) : undefined;
  if (intervalMs !== undefined && (intervalMs < 100 || intervalMs > 5000)) throw new Error('Scroll interval must be between 100 and 5000 ms.');
  if (speed) text = text.replace(speed[0], '');
  if (speed && !/^(?:keep )?scroll(?:ing)?\s/i.test(text)) throw new Error('Speed applies only to scrolling.');
  const app = installedApp.exec(text);
  if (app) return { kind: 'launch', app: argument(app[1]) };
  const windowMatch = windowCommand.exec(text) ?? knownAppWindow.exec(text);
  if (windowMatch) {
    const operation = windowMatch[1].toLowerCase().replace(/ise$/, 'ize') as WindowOperation;
    return { kind: 'window', operation, window: argument(windowMatch[2]) };
  }
  const typed = typeCommand.exec(text);
  if (typed) return { kind: 'type', text: argument(typed[1]), control: argument(typed[2]), window: argument(typed[3]) };
  const control = controlCommand.exec(text);
  if (control) return { kind: 'click', control: argument(control[1]), window: argument(control[2]) };
  const scroll = /^(keep )?scroll(?:ing)? (up|down)(?: (\d+) times?)?(?: (.+?))? in (.+)$/i.exec(text)
    ?? /^(keep )?scroll(?:ing)? (up|down)(?: (\d+) times?)? in (.+)$/i.exec(text);
  if (scroll) {
    const window = argument(scroll[5] ?? scroll[4]);
    const controlName = scroll[5] && scroll[4] ? argument(scroll[4]) : undefined;
    const repeat = scroll[3] ? Number(scroll[3]) : undefined;
    if (repeat !== undefined && (repeat < 1 || repeat > 50)) throw new Error('Choose 1 to 50 scroll steps.');
    if (scroll[1] && repeat !== undefined) throw new Error('Say either “keep scrolling” or give a repeat count.');
    if (scroll[1]) return { kind: 'scroll', down: /^down$/i.test(scroll[2]), window, ...(controlName ? { control: controlName } : {}), continuous: true, ...(intervalMs ? { intervalMs } : {}) };
    return { kind: 'scroll', down: /^down$/i.test(scroll[2]), window, ...(controlName ? { control: controlName } : {}), ...(repeat ? { repeat } : {}) };
  }
  const folderScroll = /^(keep )?scroll(?:ing)? (up|down)(?: (\d+) times?)?[.!?]?$/i.exec(text);
  if (folderScroll) {
    const repeat = Number(folderScroll[3] ?? 1);
    if (repeat < 1 || repeat > 50) throw new Error('Choose 1 to 50 scroll steps.');
    if (folderScroll[1] && folderScroll[3]) throw new Error('Say either “keep scrolling” or give a repeat count.');
    if (folderScroll[1]) return { kind: 'scroll', down: /^down$/i.test(folderScroll[2]), continuous: true, ...(intervalMs ? { intervalMs } : {}) };
    return { kind: 'scroll', down: /^down$/i.test(folderScroll[2]), repeat };
  }
  const window = /^inspect windows? (.+)$/i.exec(text);
  if (window) return { kind: 'inspect_window', window: argument(window[1]) };
  if (/^list windows[.!?]?$/i.test(text)) return { kind: 'list_windows' };
  if (/^(?:(?:take(?: a)?|capture(?: a)?)\s+)?(?:screenshot|screen capture)[.!?]?$/i.test(text)) {
    return { kind: 'screenshot' };
  }
  const file = /^(?:read|inspect|view) (?:the )?file (.+)$/i.exec(text);
  if (file) return { kind: 'read_file', path: argument(file[1]) };

  const folder = /^open folder (.+)$/i.exec(text);
  if (folder) return { kind: 'open_folder', path: argument(folder[1]) };
  const video = /^play (.+?) on (?:youtube|yt)[.!?]?$/i.exec(text);
  if (video) return { kind: 'youtube_play', query: argument(video[1]) };
  const seek = /^(?:seek|skip|go)?\s*(?:(forward|ahead|back|backward)\s+(\d+|ten)\s*(?:seconds?|secs?|s)|(\d+|ten|दस)\s*(?:seconds?|secs?|s|सेकंड)\s+(forward|ahead|back|backward|aage|peeche|आगे|पीछे))(?:\s+(?:karo|करो))?[.!?]?$/iu.exec(text);
  if (seek) {
    const duration = seek[2] ?? seek[3];
    const seconds = /^(?:ten|दस)$/iu.test(duration) ? 10 : Number(duration);
    if (seconds < 1 || seconds > 600) throw new Error('Choose between 1 and 600 seconds.');
    return { kind: 'seek', seconds: /^(?:back|backward|peeche|पीछे)$/iu.test(seek[1] ?? seek[4]) ? -seconds : seconds };
  }
  const search = /^search(?: for)? (.+?)(?: in chrome)?$/i.exec(text);
  if (search) return { kind: 'open_url', url: `https://www.google.com/search?q=${encodeURIComponent(argument(search[1]))}`, chrome: / in chrome$/i.test(text) };
  const hindiSearch = /^(?:(chrome)\s+(?:me|mein|में)\s+)?(.+?)\s+(?:search karo|सर्च करो)[.!?]?$/iu.exec(text);
  if (hindiSearch) {
    return { kind: 'open_url', url: `https://www.google.com/search?q=${encodeURIComponent(argument(hindiSearch[2]))}`, chrome: !!hindiSearch[1] };
  }
  const chromeUrl = new RegExp(`^open ${quotedArgument} in chrome[.!?]?$`, 'i').exec(text);
  if (chromeUrl && /^https?:\/\//i.test(argument(chromeUrl[1]))) {
    return { kind: 'open_url', url: argument(chromeUrl[1]), chrome: true };
  }
  const destination = argument(/^(?:open|launch) (?:the )?(.+)$/i.exec(text)?.[1] ?? /^(.+?)\s+(?:kholo|खोलो)[.!?]?$/iu.exec(text)?.[1] ?? text);
  if (/^https?:\/\//i.test(destination)) return { kind: 'open_url', url: destination, chrome: false };
  const known = knownApp.exec(destination);
  if (known) return { kind: 'launch', app: known[1] };
  const volume = /^(?:volume )?(up|down|mute)$/i.exec(text);
  if (volume) return { kind: 'volume', operation: volume[1].toLowerCase() };
  const songVolume = relativeChromeVolume.exec(text);
  if (songVolume) return { kind: 'chrome_volume', operation: /^(?:down|kam)$/i.test(songVolume[1]) ? 'down' : 'up' };
  const songVolumePercent = exactChromeVolume.exec(text);
  if (songVolumePercent) {
    const percent = Number(songVolumePercent[1]);
    if (percent > 100) throw new Error('Choose a volume between 0 and 100%.');
    return { kind: 'chrome_volume', operation: 'set', percent };
  }
  if (/^(?:volume (?:kam|lower|ghatao)(?: karo)?|(?:lower|decrease) (?:the )?volume)[.!?]?$/i.test(text)) return { kind: 'volume', operation: 'down' };
  if (/^(?:volume (?:badhao|zyada)(?: karo)?|(?:raise|increase) (?:the )?volume)[.!?]?$/i.test(text)) return { kind: 'volume', operation: 'up' };
  if (/^(?:play|pause)(?: (?:music|media|video))?$/i.test(text)) return { kind: 'media', operation: 'play_pause' };
  if (/^(next|previous) track$/i.test(text)) return { kind: 'media', operation: /^next/i.test(text) ? 'next' : 'previous' };
  if (/^(?:read|show) (?:the )?clipboard$/i.test(text)) return { kind: 'clipboard', operation: 'read' };
  throw new Error('Unsupported command. For controls, use “inspect window TITLE”, “click NAME in TITLE”, or “type TEXT into NAME in TITLE”.');
}

export async function executeNativePcAction(label: string, signal: AbortSignal): Promise<string> {
  const action = parseNativePcAction(label);
  const { invoke } = await import('@tauri-apps/api/tauri');
  signal.throwIfAborted();
  const requestId = crypto.randomUUID();
  const stop = () => { void invoke('cancel_console_pc_action', { requestId }).catch(() => {}); };
  signal.addEventListener('abort', stop, { once: true });
  try {
    return await invoke<string>('run_console_pc_action', { action, requestId });
  } catch (error) {
    if (typeof error === 'string') throw new Error(error);
    throw error;
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
