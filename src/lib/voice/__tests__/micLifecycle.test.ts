import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { VoiceEngine } from '../VoiceEngine';
import { SpeechToText } from '../SpeechToText';
import { VoiceActivityDetection } from '../VoiceActivityDetection';

class MockAudioContext {
  state = 'running';
  createMediaStreamSource() {
    return { connect: vi.fn(), disconnect: vi.fn() };
  }
  createAnalyser() {
    return { connect: vi.fn(), disconnect: vi.fn(), fftSize: 512, smoothingTimeConstant: 0.3 };
  }
  resume() {
    return Promise.resolve();
  }
}

describe('Voice Assistant Lifecycle & Mic Toggle Safeguards', () => {
  it('does not restart the microphone between streamed phrases while the AI is still responding', async () => {
    const engine = new VoiceEngine();
    engine.setMode('offline');
    const stt = (engine as unknown as { stt: SpeechToText }).stt;
    const start = vi.spyOn(stt, 'startListening').mockResolvedValue(undefined);
    vi.spyOn(stt, 'stopListening').mockResolvedValue('Tell me a story');
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream<Uint8Array>({ start(controller) {
      stream = controller;
      controller.enqueue(new TextEncoder().encode('event: token\ndata: {"token":"Hello there."}\n\n'));
    } }))));
    vi.stubGlobal('window', { speechSynthesis: { getVoices: () => [{ lang: 'en-IN', localService: true }], cancel() {}, speak(utterance: SpeechSynthesisUtterance) {
      utterance.onend?.call(utterance, {} as SpeechSynthesisEvent);
    } } });
    vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} });
    try {
      await engine.startListening();
      const pending = engine.finishListening();
      await vi.advanceTimersByTimeAsync(2000);
      expect(engine.getState()).toBe('thinking');
      expect(start).toHaveBeenCalledOnce();
      stream.close();
      await pending;
      await vi.advanceTimersByTimeAsync(400);
      expect(start).toHaveBeenCalledTimes(2);
      expect(engine.getState()).toBe('listening');
    } finally { engine.cleanup(); }
  });

  it('pauses capture for a PC result announcement and resumes after its speech completes', async () => {
    const engine = new VoiceEngine();
    engine.setMode('offline');
    const stt = (engine as unknown as { stt: SpeechToText }).stt;
    vi.spyOn(stt, 'startListening').mockResolvedValue(undefined);
    const stop = vi.spyOn(stt, 'stopListening').mockResolvedValue('');
    let spoken!: SpeechSynthesisUtterance;
    vi.stubGlobal('window', { speechSynthesis: { getVoices: () => [{ lang: 'en-IN', localService: true }], cancel() {}, speak(utterance: SpeechSynthesisUtterance) { spoken = utterance; } } });
    vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} });
    try {
      await engine.startListening();
      engine.announcePcResult('Chrome opened.');
      await vi.advanceTimersByTimeAsync(0);
      expect(stop).toHaveBeenCalledWith({ transcribe: false });
      expect(engine.getState()).toBe('speaking');
      spoken.onend?.call(spoken, {} as SpeechSynthesisEvent);
      await vi.advanceTimersByTimeAsync(500);
      expect(engine.getState()).toBe('listening');
    } finally { engine.cleanup(); }
  });
  it('returns to listening after a reply is interrupted by the browser speech engine', async () => {
    const engine = new VoiceEngine(() => 'Chrome khol diya.');
    const stt = (engine as unknown as { stt: SpeechToText }).stt;
    vi.spyOn(stt, 'startListening').mockResolvedValue(undefined);
    vi.spyOn(stt, 'stopListening').mockResolvedValue('open Chrome');
    vi.stubGlobal('window', { speechSynthesis: { getVoices: () => [{ lang: 'en-IN', localService: true }], cancel() {}, speak(utterance: SpeechSynthesisUtterance) {
      utterance.onerror?.call(utterance, { error: 'interrupted' } as SpeechSynthesisErrorEvent);
    } } });
    vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} });
    engine.setMode('offline');
    try {
      await engine.startListening();
      await engine.finishListening();
      await vi.advanceTimersByTimeAsync(500);
      expect(engine.getState()).toBe('listening');
    } finally { engine.cleanup(); }
  });

  it('recovers processing and reports an error when the AI stream stalls', async () => {
    const engine = new VoiceEngine();
    engine.setMode('offline');
    const errors = vi.fn();
    engine.onError(errors);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({ start() {} }))));
    try {
      const pending = engine.processCommandStreaming('Tell me a story');
      await vi.advanceTimersByTimeAsync(45_000);
      await pending;
      expect(errors).toHaveBeenCalledWith(expect.stringContaining('timed out'));
      expect(engine.getState()).toBe('idle');
    } finally { engine.cleanup(); }
  });

  it('recovers from a failed STT completion instead of remaining in processing', async () => {
    const engine = new VoiceEngine();
    const stt = (engine as unknown as { stt: SpeechToText }).stt;
    vi.spyOn(stt, 'startListening').mockResolvedValue(undefined);
    vi.spyOn(stt, 'stopListening').mockRejectedValue(new Error('Recorder failed'));
    try {
      await engine.startListening();
      await engine.finishListening();
      expect(engine.getState()).toBe('idle');
      await vi.advanceTimersByTimeAsync(1200);
      expect(engine.getState()).toBe('listening');
    } finally { engine.cleanup(); }
  });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      AudioContext: MockAudioContext,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('1. ON -> OFF: sets micEnabled = false and stops STT & VAD', async () => {
    const engine = new VoiceEngine();
    expect(engine.isMicEnabled()).toBe(false);

    const stt = (engine as any).stt as SpeechToText;
    vi.spyOn(stt, 'startListening').mockResolvedValue(undefined as any);
    vi.spyOn(stt, 'stopListening').mockResolvedValue('Hello SUSI');

    // Turn ON
    await engine.startListening();
    expect(engine.isMicEnabled()).toBe(true);
    expect(engine.getState()).toBe('listening');

    // Turn OFF
    await engine.stopListening();
    expect(engine.isMicEnabled()).toBe(false);
    expect(engine.getState()).toBe('idle');
  });

  it('2. ON -> OFF -> wait 10 seconds: no automatic listening or restart occurs', async () => {
    const engine = new VoiceEngine();
    const stt = (engine as any).stt as SpeechToText;
    vi.spyOn(stt, 'startListening').mockResolvedValue(undefined as any);
    vi.spyOn(stt, 'stopListening').mockResolvedValue('');

    await engine.startListening();
    await engine.stopListening();

    expect(engine.isMicEnabled()).toBe(false);
    expect(engine.getState()).toBe('idle');

    // Advance 10 seconds
    vi.advanceTimersByTime(10000);

    // Should remain OFF and idle
    expect(engine.isMicEnabled()).toBe(false);
    expect(engine.getState()).toBe('idle');
  });

  it('3. Deduplicates repeated final transcript submissions within 3 seconds', async () => {
    const engine = new VoiceEngine();
    const transcript = vi.fn();
    engine.onUserTurn(transcript);
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('event: token\ndata: {"token":"Haan "}\n\n'));
          controller.close();
        }
      });
      return new Response(stream, { status: 200 });
    }));

    // First processing call
    const res1 = await engine.processCommandStreaming('Namaste aap kaise hain');
    expect(res1).not.toBeNull();

    // Immediate duplicate call within 3s
    const res2 = await engine.processCommandStreaming('Namaste aap kaise hain');
    expect(res2).toBeNull();
    expect(transcript).toHaveBeenCalledExactlyOnceWith('Namaste aap kaise hain');
  });

  it('releases the mic and surfaces recorder startup failure in offline mode', async () => {
    const stt = new SpeechToText();
    stt.setOffline(true);
    const stopTrack = vi.fn();
    const stream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } });
    vi.stubGlobal('MediaRecorder', { isTypeSupported: () => { throw new Error('Recorder unavailable'); } });

    await expect(stt.startListening()).rejects.toThrow('Could not start the microphone recorder.');
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(stt.isMicEnabled()).toBe(false);
  });

  it.each([false, true])('converts a Windows microphone recording to PCM WAV (offline: %s)', async (offline) => {
    vi.stubGlobal('window', { __TAURI__: { invoke: vi.fn().mockResolvedValue(null) } });
    const samples = new Float32Array(1600).fill(0.03);
    vi.stubGlobal('AudioContext', class {
      async decodeAudioData() { return { duration: 0.1 }; }
      async close() {}
    });
    vi.stubGlobal('OfflineAudioContext', class {
      destination = {};
      createBufferSource() { return { connect() {}, start() {} }; }
      async startRendering() { return { getChannelData: () => samples }; }
    });
    vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
      expect(url).toBe('/api/voice/stt');
      const audio = (options.body as FormData).get('audio') as File;
      expect(audio.name).toBe('speech.wav');
      expect(audio.type).toBe('audio/wav');
      const header = new DataView(await audio.arrayBuffer());
      expect(header.getUint32(0)).toBe(0x52494646);
      expect(header.getUint16(22, true)).toBe(1);
      expect(header.getUint32(24, true)).toBe(16_000);
      const form = options.body as FormData;
      expect(form.get('offline')).toBe(offline ? 'true' : null);
      expect(form.has('keys')).toBe(!offline);
      return Response.json({ text: 'Mujhe ek short tip do.' });
    }));

    const stt = new SpeechToText();
    stt.setOffline(offline);
    const result = await stt.transcribe(new Blob(['fake WebM'], { type: 'audio/webm' }));
    expect(result.text).toBe('Mujhe ek short tip do.');
  });

  it('opens the selected microphone instead of the Windows default', async () => {
    const stream = {} as MediaStream;
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    const stt = new SpeechToText();
    stt.setMicrophone('built-in-array');
    await expect(stt.getMicrophoneStream()).resolves.toBe(stream);
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({ deviceId: { exact: 'built-in-array' } }),
    });
  });

  it('4. ON -> OFF -> ON: creates fresh session and invalidates previous session callbacks', async () => {
    const stt = new SpeechToText();
    expect(stt.isMicEnabled()).toBe(false);

    // Start session 1
    const p1 = stt.startListening().catch(() => {});
    expect(stt.isMicEnabled()).toBe(true);

    // Stop session 1
    await stt.stopListening();
    expect(stt.isMicEnabled()).toBe(false);

    // Start session 2
    stt.startListening().catch(() => {});
    expect(stt.isMicEnabled()).toBe(true);

    stt.cleanup();
    expect(stt.isMicEnabled()).toBe(false);
  });

  it('releases a late microphone stream when capture was cancelled', async () => {
    const stt = new SpeechToText();
    const stopTrack = vi.fn();
    let deliverStream!: (stream: MediaStream) => void;
    const pendingStream = new Promise<MediaStream>((resolve) => { deliverStream = resolve; });
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => pendingStream } });
    const start = stt.startListening();
    await stt.stopListening({ transcribe: false });
    deliverStream({ getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream);
    await start;
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(stt.isMicEnabled()).toBe(false);
  });

  it('shows listening only after capture is ready', async () => {
    const engine = new VoiceEngine();
    const stt = (engine as unknown as { stt: SpeechToText }).stt;
    let markReady!: () => void;
    vi.spyOn(stt, 'startListening').mockReturnValue(new Promise<void>((resolve) => { markReady = resolve; }));
    try {
      const starting = engine.startListening();
      expect(engine.getState()).toBe('idle');
      markReady();
      await starting;
      expect(engine.getState()).toBe('listening');
    } finally {
      engine.cleanup();
    }
  });

  it('submits the recorded voice command when the user sends it without waiting for silence', async () => {
    const submit = vi.fn(() => true);
    const engine = new VoiceEngine(submit);
    const stt = (engine as unknown as { stt: SpeechToText }).stt;
    vi.spyOn(stt, 'startListening').mockResolvedValue(undefined);
    const finish = vi.spyOn(stt, 'stopListening').mockResolvedValue('Open Chrome and play Believer on YouTube.');
    try {
      await engine.startListening();
      await engine.finishListening();
      expect(finish).toHaveBeenCalledOnce();
      expect(submit).toHaveBeenCalledExactlyOnceWith('Open Chrome and play Believer on YouTube.');
    } finally {
      engine.cleanup();
    }
  });

  it('keeps listening through short pauses and ends a turn under continuous noise', () => {
    let rms = 0;
    const animationFrame = vi.fn(); // Simulate an occluded WebView that never paints.
    vi.stubGlobal('requestAnimationFrame', animationFrame);
    class VoiceAudioContext extends MockAudioContext {
      createAnalyser() {
        return { ...super.createAnalyser(), getFloatTimeDomainData: (buffer: Float32Array) => buffer.fill(rms) };
      }
    }
    vi.stubGlobal('window', { AudioContext: VoiceAudioContext });
    const vad = new VoiceActivityDetection({ energyThreshold: 0.008, silenceDelayMs: 1500, speechHoldMs: 100, maxSpeechMs: 15_000 });
    const speechStart = vi.fn();
    const speechEnd = vi.fn();
    vad.attachStream({} as MediaStream);
    vad.start(speechStart, speechEnd);
    const step = (level: number, delay: number) => {
      rms = level;
      vi.advanceTimersByTime(delay);
    };
    step(0.02, 120);
    step(0, 40);
    step(0.02, 80);
    expect(speechStart).toHaveBeenCalledOnce();
    step(0, 1000);
    expect(speechEnd).not.toHaveBeenCalled();
    step(0.02, 40);
    step(0, 1480);
    expect(speechEnd).not.toHaveBeenCalled();
    step(0, 40);
    expect(speechEnd).toHaveBeenCalledOnce();
    step(0.02, 200);
    step(0.02, 15_040);
    expect(speechEnd).toHaveBeenCalledTimes(2);
    expect(animationFrame).not.toHaveBeenCalled();
    vad.stop();
    step(0.02, 20_000);
    expect(speechEnd).toHaveBeenCalledTimes(2);
  });

  it('resumes listening when speech completion drops a duplicate PC command', async () => {
    const submit = vi.fn(() => true);
    const engine = new VoiceEngine(submit);
    const stt = (engine as unknown as { stt: SpeechToText }).stt;
    vi.spyOn(stt, 'startListening').mockResolvedValue(undefined);
    vi.spyOn(stt, 'stopListening').mockResolvedValue('open Chrome');
    const completeSpeech = engine as unknown as { handleSpeechComplete(): Promise<void> };
    try {
      await engine.startListening();
      await completeSpeech.handleSpeechComplete();
      await vi.advanceTimersByTimeAsync(1200);
      expect(engine.getState()).toBe('listening');
      await completeSpeech.handleSpeechComplete();
      expect(submit).toHaveBeenCalledTimes(1);
      expect(engine.getState()).toBe('idle');
      await vi.advanceTimersByTimeAsync(1200);
      expect(engine.getState()).toBe('listening');
    } finally {
      engine.cleanup();
    }
  });

  it('5. OFF while speaking: prevents microphone auto-restart after playback completes', () => {
    const engine = new VoiceEngine();
    const audioQueue = (engine as any).audioQueue;

    // Simulate speaking state with mic OFF
    (engine as any).setState('speaking');
    (engine as any).micEnabled = false;

    // Trigger queue empty event (speech completed)
    audioQueue.onQueueEmptyCallback?.();

    // Advance timers
    vi.advanceTimersByTime(2000);

    // Engine should transition to idle and NOT start listening
    expect(engine.getState()).toBe('idle');
    expect(engine.isMicEnabled()).toBe(false);
  });

  it('6. Cleanup is safe and idempotent', () => {
    const engine = new VoiceEngine();
    expect(() => {
      engine.cleanup();
      engine.cleanup();
      engine.cleanup();
    }).not.toThrow();
    expect(engine.isMicEnabled()).toBe(false);
    expect(engine.getState()).toBe('idle');
  });
});
