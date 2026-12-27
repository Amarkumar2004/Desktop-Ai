/**
 * Runs beside the page and hands over the sound of the microphone in pieces of 40 ms,
 * as 16-bit samples at 16,000 per second.
 */
const RATE = 16000;
const SIZE = 640;

class SusiMicrophone extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / RATE;
    this.piece = new Int16Array(SIZE);
    this.filled = 0;
    // For browsers that only offer the rate of the device: every output sample is the mean of its input samples.
    this.sum = 0;
    this.count = 0;
    this.next = this.step;
    this.position = 0;
  }

  write(value) {
    this.piece[this.filled++] = Math.max(-32768, Math.min(32767, Math.round(value * 32767)));
    if (this.filled < SIZE) return;
    this.port.postMessage(this.piece, [this.piece.buffer]);
    this.piece = new Int16Array(SIZE);
    this.filled = 0;
  }

  process([input]) {
    const samples = input && input[0];
    if (!samples) return true;
    if (this.step === 1) {
      for (const sample of samples) this.write(sample);
      return true;
    }
    for (const sample of samples) {
      this.sum += sample;
      this.count++;
      if (++this.position < this.next) continue;
      this.write(this.sum / this.count);
      this.sum = 0;
      this.count = 0;
      this.next += this.step;
      if (this.position >= sampleRate) {
        this.position -= sampleRate;
        this.next -= sampleRate;
      }
    }
    return true;
  }
}

registerProcessor('susi-microphone', SusiMicrophone);
