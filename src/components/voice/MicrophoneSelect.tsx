'use client';

import React from 'react';
import { isTalking, type VoiceAssistant } from '@/lib/voice/useVoiceAssistant';

/** Which microphone SUSI listens to. It stays the same during a talk. */
export default function MicrophoneSelect({ voice, className }: { voice: VoiceAssistant; className: string }) {
  const { microphones, microphoneId } = voice;
  return (
    <select aria-label="Microphone" value={microphoneId} disabled={isTalking(voice)} onChange={(event) => voice.setMicrophone(event.target.value)} className={className}>
      <option value="">{microphones.find((device) => device.deviceId === 'default')?.label || 'Windows default'}</option>
      {microphoneId && !microphones.some((device) => device.deviceId === microphoneId) && <option value={microphoneId}>Microphone from before</option>}
      {microphones.filter((device) => device.deviceId !== 'default' && device.deviceId !== 'communications').map((device, index) => (
        <option key={device.deviceId} value={device.deviceId}>{device.label || `Microphone ${index + 1}`}</option>
      ))}
    </select>
  );
}
