/**
 * Local Wake Word Detector
 * Detects "Hey SUSI", "SUSI", "हे सूसी", "Susi" trigger phrases.
 * Prepared with clean abstractions for future local ONNX / Tauri wake-word models.
 * Zero paid wake-word APIs required.
 */

import type { IWakeWordDetector } from '@/types/realtimeVoice';

export type WakeWordPattern = string | RegExp;

export class WakeWordDetector implements IWakeWordDetector {
  private isEnabled = true;
  private onWakeWordDetectedCallback: ((wakeWord: string) => void) | null = null;
  private patterns: RegExp[] = [
    /\b(?:hey|hay|ok|hello|hi|arre|suno)?\s*susi\b/i,
    /(?:^|\s|[.,!?])(?:हे|हि|हाय|अरे|नमस्ते|हैलो|सुनो)?\s*स[ूु]सी(?:$|\s|[.,!?।])/i,
    // Whisper usually writes the name as "Suzy" / "सूज़ी". Those are also ordinary
    // words (सूजी is semolina), so they only count after a greeting.
    /\b(?:hey|hay|ok|okay|hello|hi)[\s,]*(?:suz(?:y|ie|i)|sus(?:y|ie))\b/i,
    /(?:^|\s|[.,!?])(?:हे|हि|हाय|अरे|हैलो|सुनो)\s*स[ूु]ज\u093C?ी(?:$|\s|[.,!?।])/i,
  ];

  constructor(customPatterns?: RegExp[]) {
    if (customPatterns && customPatterns.length > 0) {
      this.patterns = customPatterns;
    }
  }

  public start(onWakeWordDetected: (wakeWord: string) => void): void {
    this.isEnabled = true;
    this.onWakeWordDetectedCallback = onWakeWordDetected;
  }

  public stop(): void {
    this.isEnabled = false;
  }

  public processTranscript(transcript: string): boolean {
    if (!this.isEnabled || !transcript) return false;

    const trimmed = transcript.trim();
    for (const pattern of this.patterns) {
      const match = trimmed.match(pattern);
      if (match) {
        const detected = match[0].trim();
        this.onWakeWordDetectedCallback?.(detected);
        return true;
      }
    }
    return false;
  }

  /**
   * On-device acoustic audio frame processor with Root Mean Square (RMS) energy thresholding
   */
  public processAudioFrame(audioData: Float32Array): boolean {
    if (!this.isEnabled || audioData.length === 0) return false;

    // Calculate RMS energy across the audio frame to detect acoustic speech presence
    let sumSquares = 0;
    for (let i = 0; i < audioData.length; i++) {
      sumSquares += audioData[i] * audioData[i];
    }
    const rms = Math.sqrt(sumSquares / audioData.length);

    // Acoustic energy threshold for active speech frame
    const SPEECH_ENERGY_THRESHOLD = 0.035;
    return rms >= SPEECH_ENERGY_THRESHOLD;
  }

  /**
   * Cleans wake word phrase from the prompt
   */
  public stripWakeWord(text: string): string {
    let result = text;
    for (const pattern of this.patterns) {
      result = result.replace(pattern, ' ').trim();
    }
    // "Hey Susi, open Chrome" must not become ", open Chrome".
    return result.replace(/\s+/g, ' ').replace(/^[\s,.!?;:।-]+/u, '').trim();
  }
}
