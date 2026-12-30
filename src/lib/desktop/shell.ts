/** What the page asks of the desktop program around it. In a browser nothing of it happens. */
import type { VoiceState } from '@/types/realtimeVoice';
import { isNativeDesktop } from './DesktopSetupGate';

/** False in a browser, and for commands that an older desktop program does not know. */
async function ask(command: string, args: Record<string, unknown>): Promise<boolean> {
  if (!isNativeDesktop()) return false;
  try {
    const { invoke } = await import('@tauri-apps/api/tauri');
    await invoke(command, args);
    return true;
  } catch {
    return false;
  }
}

/** Opens a website: from the desktop app in the browser that is set in Windows, otherwise in a new tab. */
export async function openLink(url: string): Promise<void> {
  if (!await ask('open_link', { url })) window.open(url, '_blank', 'noopener,noreferrer');
}

/** Windows shows the news while another window is in front. */
export const showNews = (title: string, text: string) => ask('show_news', { title, text });

/** The desktop program asks before it closes while the team works. */
export const setRunningTasks = (count: number) => ask('set_running_tasks', { count });

/** What the voice does, for the small window at the top of the screen. Without a state there is none. */
export const showVoice = (state: VoiceState | null, level = 0) => ask('show_voice', { state, level });
