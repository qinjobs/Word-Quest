declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
}

declare const sampleRate: number;
declare function registerProcessor(
  name: string,
  processor: new () => AudioWorkletProcessor,
): void;

class SpeechFrameProcessor extends AudioWorkletProcessor {
  private pending = new Float32Array();

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<unknown>) => {
      if (
        typeof event.data === 'object'
        && event.data !== null
        && (event.data as { type?: unknown }).type === 'stop'
      ) {
        this.pending = new Float32Array();
      }
    };
  }

  process(inputs: Float32Array[][]): boolean {
    const channelZero = inputs[0]?.[0];
    if (!channelZero || channelZero.length === 0) return true;

    const copied = new Float32Array(channelZero);
    const joined = new Float32Array(this.pending.length + copied.length);
    joined.set(this.pending);
    joined.set(copied, this.pending.length);
    const frameSize = Math.max(1, Math.round(sampleRate / 10));
    let offset = 0;
    while (joined.length - offset >= frameSize) {
      const frame = joined.slice(offset, offset + frameSize);
      this.port.postMessage(frame, [frame.buffer]);
      offset += frameSize;
    }
    this.pending = joined.slice(offset);
    return true;
  }
}

registerProcessor('word-quest-speech-frame', SpeechFrameProcessor);
