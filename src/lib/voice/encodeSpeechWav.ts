'use client';

export function hasMicrophoneSignal(samples: Float32Array, sampleRate: number): boolean {
  const windowSize = Math.max(1, Math.floor(sampleRate * 0.05));
  let activeWindows = 0;
  for (let start = 0; start + windowSize <= samples.length; start += windowSize) {
    let energy = 0;
    for (let offset = start; offset < start + windowSize; offset++) {
      energy += samples[offset] ** 2;
    }
    if (energy / windowSize >= 0.005 ** 2 && ++activeWindows >= 3) return true;
  }
  return false;
}

export async function recordingHasSignal(recording: Blob): Promise<boolean> {
  if (!recording.size) return false;
  const context = new AudioContext();
  try {
    const audio = await context.decodeAudioData(await recording.arrayBuffer());
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      if (hasMicrophoneSignal(audio.getChannelData(channel), audio.sampleRate)) return true;
    }
    return false;
  } finally {
    await context.close();
  }
}

export function trimSpeechEdges(samples: Float32Array, sampleRate: number): Float32Array {
  const windowSize = Math.max(1, Math.floor(sampleRate * 0.05));
  const margin = Math.floor(sampleRate * 0.35);
  let first = samples.length;
  let last = 0;
  for (let start = 0; start < samples.length; start += windowSize) {
    const end = Math.min(samples.length, start + windowSize);
    let energy = 0;
    for (let offset = start; offset < end; offset++) energy += samples[offset] ** 2;
    if (energy / (end - start) >= 0.003 ** 2) {
      first = Math.min(first, start);
      last = end;
    }
  }
  return last ? samples.subarray(Math.max(0, first - margin), Math.min(samples.length, last + margin)) : samples;
}

/** Convert a short WebView2 recording to mono PCM for the local Whisper server. */
export async function encodeSpeechWav(recording: Blob): Promise<Blob> {
  const audioContext = new AudioContext();
  try {
    const input = await audioContext.decodeAudioData(await recording.arrayBuffer());
    const offline = new OfflineAudioContext(1, Math.ceil(input.duration * 16_000), 16_000);
    const source = offline.createBufferSource();
    source.buffer = input;
    source.connect(offline.destination);
    source.start();
    const audio = trimSpeechEdges((await offline.startRendering()).getChannelData(0), 16_000);
    const samples = audio.length;
    const wav = new DataView(new ArrayBuffer(44 + samples * 2));
    for (const [offset, label] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']] as const) {
      for (let index = 0; index < label.length; index++) wav.setUint8(offset + index, label.charCodeAt(index));
    }
    wav.setUint32(4, 36 + samples * 2, true);
    wav.setUint32(16, 16, true);
    wav.setUint16(20, 1, true);
    wav.setUint16(22, 1, true);
    wav.setUint32(24, 16_000, true);
    wav.setUint32(28, 32_000, true);
    wav.setUint16(32, 2, true);
    wav.setUint16(34, 16, true);
    wav.setUint32(40, samples * 2, true);
    for (let index = 0; index < samples; index++) {
      const sample = Math.max(-1, Math.min(1, audio[index]));
      wav.setInt16(44 + index * 2, sample * (sample < 0 ? 32768 : 32767), true);
    }
    return new Blob([wav.buffer], { type: 'audio/wav' });
  } finally {
    await audioContext.close();
  }
}
