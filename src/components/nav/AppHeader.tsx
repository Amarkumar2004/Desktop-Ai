'use client';

import React from 'react';
import { Bell, Plus } from 'lucide-react';
import UserDropdown from '@/components/account/UserDropdown';
import { VoiceButton } from '@/components/voice/VoiceButton';
import type { VoiceAssistant } from '@/lib/voice/useVoiceAssistant';
import type { VoiceMode } from '@/types/realtimeVoice';
import AiModeMenu from './AiModeMenu';
import Brand from './Brand';

interface AppHeaderProps {
  mode: VoiceMode;
  onMode: (mode: VoiceMode) => void;
  /** The dashboard has its own big microphone. */
  voice?: VoiceAssistant;
  unread: number;
  onHome: () => void;
  onNewTask: () => void;
  onNotifications: () => void;
}

/** What is needed on every page: a new task, which AI answers, the microphone, the news and the account. */
export default function AppHeader({ mode, onMode, voice, unread, onHome, onNewTask, onNotifications }: AppHeaderProps) {
  return (
    <header className="sticky top-0 z-40 flex h-16 shrink-0 items-center justify-between gap-2 border-b border-stone-200/70 bg-white/85 px-3 backdrop-blur-md sm:px-5">
      <button type="button" onClick={onHome} aria-label="SUSI AI, open the dashboard" className="group rounded-xl">
        <Brand />
      </button>
      <div className="flex items-center gap-1.5 sm:gap-2">
        <button type="button" onClick={onNewTask} className="btn btn-primary h-10 max-sm:w-10 max-sm:px-0">
          <Plus className="h-4 w-4" strokeWidth={2.5} aria-hidden />
          <span className="max-sm:sr-only">New task</span>
        </button>
        <AiModeMenu mode={mode} onChange={onMode} />
        {voice && <VoiceButton voice={voice} />}
        <button
          type="button"
          onClick={onNotifications}
          aria-label={unread ? `Notifications: ${unread} unread` : 'Notifications'}
          title={unread ? `${unread} unread` : 'Notifications'}
          className="btn btn-plain relative h-10 w-10 px-0"
        >
          <Bell className="h-4 w-4" aria-hidden />
          {unread > 0 && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-white" aria-hidden />}
        </button>
        <UserDropdown onOpenNotifications={onNotifications} />
      </div>
    </header>
  );
}
