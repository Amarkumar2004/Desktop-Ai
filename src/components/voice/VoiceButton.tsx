'use client';

import { Loader2, Mic, MicOff, Square } from 'lucide-react';
import { isTalking, type VoiceAssistant } from '@/lib/voice/useVoiceAssistant';

const LOOK = {
  idle: { label: 'Talk to SUSI', className: 'border-stone-200 bg-stone-100 text-stone-700 hover:bg-stone-200', Icon: Mic },
  error: { label: 'Talk to SUSI', className: 'border-stone-200 bg-stone-100 text-stone-700 hover:bg-stone-200', Icon: Mic },
  listening: { label: 'SUSI is listening. Turn the microphone off', className: 'border-rose-300 bg-rose-600 text-white hover:bg-rose-700', Icon: MicOff },
  thinking: { label: 'SUSI is working on it. Turn the microphone off', className: 'border-amber-300 bg-amber-600 text-white hover:bg-amber-700', Icon: Loader2 },
  speaking: { label: 'SUSI is talking. Interrupt her', className: 'border-purple-300 bg-purple-600 text-white hover:bg-purple-700', Icon: Square },
} as const;

/**
 * The microphone in the header of every page but the dashboard, which has the big one.
 * It also shows what is being said, because nobody should be listened to without seeing it.
 */
export function VoiceButton({ voice }: { voice: VoiceAssistant }) {
  const { label, className, Icon } = LOOK[voice.state];
  const words = voice.caption || voice.heard;
  return (
    <div className="relative">
      <button
        type="button"
        onClick={voice.press}
        disabled={voice.state === 'thinking' && !voice.live}
        aria-label={label}
        title={label}
        className={`flex h-8 w-8 items-center justify-center rounded-xl border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${className}`}
      >
        <Icon className={`h-4 w-4 ${voice.state === 'thinking' ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden />
      </button>
      {isTalking(voice) && words && (
        <p
          className={`absolute right-0 top-full z-50 mt-2 line-clamp-4 w-72 max-w-[80vw] rounded-xl border px-3 py-2 text-xs font-semibold shadow-lg ${
            voice.caption ? 'border-blue-200 bg-blue-50 text-blue-950' : 'border-stone-200 bg-white text-stone-800'
          }`}
        >
          {voice.caption || `“${voice.heard}”`}
        </p>
      )}
    </div>
  );
}
