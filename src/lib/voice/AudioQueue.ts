/**
 * Dedicated Asynchronous Audio Queue
 * Handles ordered, gapless playback of streaming TTS chunks with instant barge-in cancellation.
 * Prevents overlapping speech, duplicate playback, and recovers automatically from failed items.
 */

import { hasDevanagari, romanizeHindi } from './romanizeHindi';

export interface AudioQueueItem {
  id: string;
  text: string;
  language?: string;
  localVoiceOnly?: boolean;
  audioBuffer?: ArrayBuffer;
  synthesizer: () => Promise<ArrayBuffer | Blob | null>;
  onStart?: () => void;
  onEnd?: () => void;
}

export class AudioQueue {
  private queue: AudioQueueItem[] = [];
  private isProcessing = false;
  private generation = 0;
  private cancelPlayback: (() => void) | null = null;
  private cancelSynthesis: (() => void) | null = null;
  private currentSourceNode: AudioBufferSourceNode | null = null;
  private currentAudioElement: HTMLAudioElement | null = null;
  private audioContext: AudioContext | null = null;
  private activeSynthUtterance: SpeechSynthesisUtterance | null = null;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private readonly inAdvance = new WeakMap<AudioQueueItem, Promise<ArrayBuffer | Blob | null>>();

  private onPlaybackStateChangeCallback?: (isPlaying: boolean) => void;
  private onQueueEmptyCallback?: () => void;

  constructor() {
    if (typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.audioContext = new AudioCtx();
      }
    }
  }

  public onPlaybackStateChange(cb: (isPlaying: boolean) => void): void {
    this.onPlaybackStateChangeCallback = cb;
  }

  public onQueueEmpty(cb: () => void): void {
    this.onQueueEmptyCallback = cb;
  }

  public enqueue(item: AudioQueueItem): void {
    this.queue.push(item);
    if (!this.isProcessing) {
      this.processNext();
    } else {
      this.prepareNext();
    }
  }

  /** Speech takes a second or two to make. So the next phrase is made while this one is heard. */
  private prepareNext(): void {
    const next = this.queue[0];
    if (!next || next.audioBuffer || this.inAdvance.has(next)) return;
    this.inAdvance.set(next, Promise.resolve().then(next.synthesizer).catch(() => null));
  }

  public isBusy(): boolean {
    return this.isProcessing || this.queue.length > 0;
  }

  public async processNext(): Promise<void> {
    const generation = this.generation;
    if (this.queue.length === 0) {
      this.isProcessing = false;
      this.onPlaybackStateChangeCallback?.(false);
      this.onQueueEmptyCallback?.();
      return;
    }

    this.isProcessing = true;
    this.onPlaybackStateChangeCallback?.(true);

    const item = this.queue.shift()!;
    item.onStart?.();

    try {
      // 1. Synthesize audio buffer if not already pre-synthesized
      let audioBuffer: ArrayBuffer | null = item.audioBuffer || null;
      if (!audioBuffer) {
        const synthResult = await new Promise<ArrayBuffer | Blob | null>((resolve) => {
          const finish = (result: ArrayBuffer | Blob | null) => {
            clearTimeout(timer);
            if (this.cancelSynthesis === cancel) this.cancelSynthesis = null;
            resolve(result);
          };
          const cancel = () => finish(null);
          const timer = setTimeout(cancel, 10_000);
          this.cancelSynthesis = cancel;
          (this.inAdvance.get(item) ?? Promise.resolve().then(item.synthesizer)).then(finish, () => finish(null));
        });
        if (generation !== this.generation) return;
        if (synthResult) {
          audioBuffer = synthResult instanceof Blob ? await synthResult.arrayBuffer() : synthResult;
        }
      }

      if (generation !== this.generation) return;
      this.prepareNext();

      // 2. Play synthesized buffer via Web Audio API or fallback to browser speech
      if (audioBuffer && audioBuffer.byteLength > 0) {
        await this.playBuffer(audioBuffer, generation);
      } else if (item.text.trim()) {
        await this.playSpeechSynthFallback(item);
      }

      if (generation === this.generation) item.onEnd?.();
    } catch (err) {
      console.warn(`AudioQueue chunk playback note for item "${item.id}":`, err);
    }

    if (generation === this.generation) {
      void this.processNext();
    }
  }

  private async playBuffer(buffer: ArrayBuffer, generation: number): Promise<void> {
    return new Promise<void>((resolve) => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (this.cancelPlayback === finish) this.cancelPlayback = null;
        resolve();
      };
      const timer = setTimeout(() => {
        try { this.currentSourceNode?.stop(); } catch {}
        finish();
      }, 45_000);
      this.cancelPlayback = finish;
      try {
        if (!this.audioContext || this.audioContext.state === 'closed') {
          const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx) this.audioContext = new AudioCtx();
        }

        if (this.audioContext && this.audioContext.state === 'suspended') {
          this.audioContext.resume().catch(() => {});
        }

        if (!this.audioContext) {
          return finish();
        }

        this.audioContext.decodeAudioData(
          buffer.slice(0),
          (decoded) => {
            if (finished || generation !== this.generation || !this.audioContext) return finish();

            const source = this.audioContext.createBufferSource();
            source.buffer = decoded;
            source.connect(this.audioContext.destination);

            source.onended = () => {
              if (this.currentSourceNode === source) {
                this.currentSourceNode = null;
              }
              finish();
            };

            this.currentSourceNode = source;
            source.start(0);
          },
          () => {
            // Decoding failed, resolve smoothly
            finish();
          }
        );
      } catch {
        finish();
      }
    });
  }

  private async playSpeechSynthFallback({ text, language, localVoiceOnly }: AudioQueueItem): Promise<void> {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;

    return new Promise<void>((resolve) => {
      try {
        const synth = window.speechSynthesis;
        if (synth.paused) {
          synth.resume();
        }

        const utterance = new SpeechSynthesisUtterance(text);
        utterance.rate = 1.05;
        utterance.pitch = 1.0;
        utterance.volume = 1.0;

        const isHindiScript = hasDevanagari(text);
        utterance.lang = isHindiScript ? 'hi-IN' : language ?? 'en-IN';
        const voices = synth.getVoices().filter((voice) => !localVoiceOnly || voice.localService);
        const languagePrefix = utterance.lang.split('-')[0].toLowerCase();
        const matchingVoice = voices.find((item) => item.lang.toLowerCase() === utterance.lang.toLowerCase())
          || voices.find((item) => item.lang.toLowerCase().split('-')[0] === languagePrefix);
        const englishVoice = voices.find((item) => item.lang.toLowerCase() === 'en-in')
          || voices.find((item) => item.lang.toLowerCase().startsWith('en-'));
        const voice = matchingVoice || (isHindiScript || localVoiceOnly ? englishVoice : undefined);
        if (voice) {
          utterance.voice = voice;
          if (localVoiceOnly || !matchingVoice) utterance.lang = voice.lang;
          // An English voice is silent for Devanagari, so give it Roman Hindi.
          if (isHindiScript && !matchingVoice) utterance.text = romanizeHindi(text);
        }
        else if (localVoiceOnly) return resolve();

        let finished = false;
        const finish = (isSuccess = true, reason = 'completed') => {
          if (finished) return;
          finished = true;
          if (this.watchdogTimer) {
            clearTimeout(this.watchdogTimer);
            this.watchdogTimer = null;
          }
          this.activeSynthUtterance = null;
          if (this.cancelPlayback === cancel) this.cancelPlayback = null;
          if (isSuccess) {
            console.log('[VoiceEngine] Text-to-speech completed for phrase.');
          } else {
            console.warn(`[AudioQueue] Text-to-speech phrase interrupted/failed (${reason}).`);
          }
          resolve();
        };
        const cancel = () => finish(false, 'cancelled');
        this.cancelPlayback = cancel;

        utterance.onend = () => finish(true, 'ended');
        utterance.onerror = (e: SpeechSynthesisErrorEvent) => {
          const errType = e?.error || 'unknown';
          finish(false, errType);
        };

        // Safety Watchdog. Windows voices need up to 95 ms per letter, and up to 670 ms
        // per digit, symbol or capital ("₹1,25,000" and "CPU" are read out in full). A
        // shorter limit cuts replies off, so measure the text that is really spoken.
        const symbolCount = utterance.text.replace(/[\p{Ll}\p{Lo}\p{M}\s]/gu, '').length;
        const limitMs = Math.min(45_000, Math.max(2000, utterance.text.length * 120 + symbolCount * 600 + 1500));
        const startWatchdog = () => {
          if (finished) return;
          if (this.watchdogTimer) clearTimeout(this.watchdogTimer);
          this.watchdogTimer = setTimeout(() => {
            finish(false, 'timeout');
            synth.cancel();
          }, limitMs);
        };
        startWatchdog();
        // Count again from the first word: Windows waits while another app is speaking.
        utterance.onstart = startWatchdog;
        this.activeSynthUtterance = utterance;

        console.log('[VoiceEngine] Text-to-speech started for phrase:', text.slice(0, 40));

        synth.speak(utterance);
        if (synth.paused) {
          synth.resume();
        }
      } catch (err) {
        console.warn('[VoiceEngine] SpeechSynthesis error:', err);
        this.cancelPlayback?.();
        resolve();
      }
    });
  }

  /**
   * Immediately halts current audio playback and purges all queued chunks
   */
  public clear(reason = 'Explicit cancellation / User barge-in'): void {
    console.log(`[AudioQueue] Clearing queue & stopping playback. Reason: ${reason}`);
    this.generation++;
    this.queue = [];
    this.cancelSynthesis?.();
    this.cancelPlayback?.();

    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }

    if (this.currentSourceNode) {
      try {
        this.currentSourceNode.stop();
        this.currentSourceNode.disconnect();
      } catch {}
      this.currentSourceNode = null;
    }

    if (this.currentAudioElement) {
      try {
        this.currentAudioElement.pause();
        this.currentAudioElement.currentTime = 0;
      } catch {}
      this.currentAudioElement = null;
    }

    if (typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
      this.activeSynthUtterance = null;
    }

    this.isProcessing = false;
    this.onPlaybackStateChangeCallback?.(false);
  }
}
