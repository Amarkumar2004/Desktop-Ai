/** The microphone as a stream of short 16 kHz pieces. */

export class MicrophoneProblem extends Error {
  constructor(message: string, readonly denied: boolean) {
    super(message);
    this.name = 'MicrophoneProblem';
  }
}

function explain(error: unknown): MicrophoneProblem {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new MicrophoneProblem('Microphone permission denied. Please allow microphone access.', true);
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return new MicrophoneProblem('The selected microphone is unavailable. Choose a different microphone input.', false);
  }
  if (name === 'NotReadableError') {
    return new MicrophoneProblem('Another program is using the microphone. Close it and try again.', false);
  }
  return new MicrophoneProblem(error instanceof Error && error.message ? error.message : 'The microphone could not be opened.', false);
}

export class LiveMicrophone {
  private constructor(private readonly stream: MediaStream, private readonly context: AudioContext, private readonly node: AudioWorkletNode) {}

  static async open(deviceId: string, onSound: (samples: Int16Array) => void, onLost: () => void): Promise<LiveMicrophone> {
    if (!navigator.mediaDevices?.getUserMedia) throw new MicrophoneProblem('This browser offers no microphone here.', false);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          // Without echo cancellation SUSI would hear and answer herself.
          echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1,
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        },
      });
    } catch (error) {
      throw explain(error);
    }
    let context: AudioContext | undefined;
    try {
      let source: MediaStreamAudioSourceNode;
      try {
        context = new AudioContext({ sampleRate: 16_000 });
        source = context.createMediaStreamSource(stream);
      } catch {
        // Firefox connects a microphone only at the rate of the device. The worklet converts it.
        void context?.close();
        context = new AudioContext();
        source = context.createMediaStreamSource(stream);
      }
      await context.audioWorklet.addModule('/voice/microphone.js');
      const node = new AudioWorkletNode(context, 'susi-microphone');
      node.port.onmessage = ({ data }: MessageEvent<Int16Array>) => onSound(data);
      source.connect(node);
      if (context.state === 'suspended') await context.resume();
      stream.getAudioTracks()[0]?.addEventListener('ended', onLost, { once: true });
      return new LiveMicrophone(stream, context, node);
    } catch (error) {
      stream.getTracks().forEach((track) => track.stop());
      void context?.close().catch(() => { /* It is already closed. */ });
      throw explain(error);
    }
  }

  close(): void {
    this.node.port.onmessage = null;
    this.stream.getTracks().forEach((track) => track.stop());
    void this.context.close().catch(() => { /* It is already closed. */ });
  }
}
