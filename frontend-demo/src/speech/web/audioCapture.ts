import { AsrError } from '../contract';

const TARGET_SAMPLE_RATE = 16_000;
const TARGET_FRAME_SAMPLES = 1_600;

export interface AudioCapture {
  start(onAudio: (samples: Float32Array) => void): Promise<void>;
  stop(): Promise<void>;
}

interface MediaTrackLike {
  stop(): void;
}

interface MediaStreamLike {
  getTracks(): readonly MediaTrackLike[];
}

interface AudioNodeLike {
  connect(destination: unknown): unknown;
  disconnect(): void;
}

interface WorkletPortLike {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: unknown): void;
}

interface WorkletNodeLike extends AudioNodeLike {
  readonly port: WorkletPortLike;
}

interface AudioContextLike {
  readonly sampleRate: number;
  readonly destination: unknown;
  readonly audioWorklet: { addModule(url: string | URL): Promise<void> };
  createMediaStreamSource(stream: MediaStreamLike): AudioNodeLike;
  resume(): Promise<void>;
  close(): Promise<void>;
}

export interface BrowserAudioCaptureDependencies {
  readonly mediaDevices: {
    getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStreamLike>;
  };
  readonly getPermissionState: () => Promise<PermissionState | undefined>;
  readonly createAudioContext: () => AudioContextLike;
  readonly createWorkletNode: (context: AudioContextLike) => WorkletNodeLike;
  readonly workletUrl: string | URL;
}

interface ActiveCapture {
  readonly stream: MediaStreamLike;
  context?: AudioContextLike;
  source?: AudioNodeLike;
  node?: WorkletNodeLike;
}

const isNamedError = (cause: unknown, name: string): boolean => (
  typeof cause === 'object'
  && cause !== null
  && (cause as { name?: unknown }).name === name
);

const mapCaptureError = (cause: unknown): AsrError => {
  if (cause instanceof AsrError) return cause;
  if (isNamedError(cause, 'NotAllowedError') || isNamedError(cause, 'SecurityError')) {
    return new AsrError('MIC_PERMISSION_DENIED', '麦克风权限被拒绝。', {
      retryable: true,
      cause,
    });
  }
  if (isNamedError(cause, 'NotReadableError') || isNamedError(cause, 'TrackStartError')) {
    return new AsrError('MIC_IN_USE', '麦克风正在被其他应用占用。', {
      retryable: true,
      cause,
    });
  }
  if (isNamedError(cause, 'NotFoundError') || isNamedError(cause, 'TypeError')) {
    return new AsrError('PLATFORM_UNSUPPORTED', '当前设备无法使用离线语音识别。', {
      retryable: false,
      cause,
    });
  }
  return new AsrError('ENGINE_RUNTIME_ERROR', '音频采集启动失败，请重试。', {
    retryable: true,
    cause,
  });
};

const clampPcm = (sample: number): number => {
  if (!Number.isFinite(sample)) return 0;
  return Math.max(-1, Math.min(1, sample));
};

const resampleMono = (samples: Float32Array, sourceRate: number): Float32Array => {
  if (!Number.isFinite(sourceRate) || sourceRate <= 0) {
    throw new AsrError('ENGINE_RUNTIME_ERROR', '浏览器音频采样率无效。', {
      retryable: true,
    });
  }
  if (samples.length === 0) return new Float32Array();
  if (sourceRate === TARGET_SAMPLE_RATE) {
    return Float32Array.from(samples, clampPcm);
  }
  const outputLength = Math.max(1, Math.round(samples.length * TARGET_SAMPLE_RATE / sourceRate));
  const output = new Float32Array(outputLength);
  const ratio = output.length === 1 ? 0 : (samples.length - 1) / (output.length - 1);
  for (let index = 0; index < output.length; index += 1) {
    const position = index * ratio;
    const left = Math.min(samples.length - 1, Math.floor(position));
    const right = Math.min(samples.length - 1, left + 1);
    const fraction = position - left;
    output[index] = clampPcm(
      samples[left]! + (samples[right]! - samples[left]!) * fraction,
    );
  }
  return output;
};

const defaultDependencies = (): BrowserAudioCaptureDependencies => {
  if (
    typeof navigator === 'undefined'
    || !navigator.mediaDevices
    || typeof AudioContext === 'undefined'
    || typeof AudioWorkletNode === 'undefined'
  ) {
    throw new AsrError('PLATFORM_UNSUPPORTED', '当前浏览器不支持本地语音采集。', {
      retryable: false,
    });
  }
  return {
    mediaDevices: navigator.mediaDevices,
    getPermissionState: async () => {
      if (!navigator.permissions?.query) return undefined;
      try {
        return (await navigator.permissions.query({ name: 'microphone' as PermissionName })).state;
      } catch {
        // Safari may not implement the microphone PermissionDescriptor; getUserMedia remains authoritative.
        return undefined;
      }
    },
    createAudioContext: () => new AudioContext({ sampleRate: TARGET_SAMPLE_RATE }),
    createWorkletNode: (context) => new AudioWorkletNode(
      context as unknown as AudioContext,
      'word-quest-speech-frame',
    ) as unknown as WorkletNodeLike,
    workletUrl: new URL('./speech.worklet.ts', import.meta.url),
  };
};

export class BrowserAudioCapture implements AudioCapture {
  private readonly dependencies: BrowserAudioCaptureDependencies;
  private active: ActiveCapture | undefined;
  private onAudio: ((samples: Float32Array) => void) | undefined;
  private pending = new Float32Array();

  constructor(dependencies?: BrowserAudioCaptureDependencies) {
    this.dependencies = dependencies ?? defaultDependencies();
  }

  async start(onAudio: (samples: Float32Array) => void): Promise<void> {
    if (this.active) {
      throw new AsrError('ENGINE_RUNTIME_ERROR', '音频采集已在进行中。', { retryable: true });
    }
    const permission = await this.dependencies.getPermissionState();
    if (permission === 'denied') {
      throw new AsrError('MIC_PERMISSION_BLOCKED', '麦克风权限已被系统阻止。', {
        retryable: false,
      });
    }

    let active: ActiveCapture | undefined;
    try {
      const stream = await this.dependencies.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      active = { stream };
      this.active = active;
      this.onAudio = onAudio;
      const context = this.dependencies.createAudioContext();
      active.context = context;
      await context.audioWorklet.addModule(this.dependencies.workletUrl);
      const source = context.createMediaStreamSource(stream);
      active.source = source;
      const node = this.dependencies.createWorkletNode(context);
      active.node = node;
      node.port.onmessage = (event) => this.handleWorkletFrame(event.data, context.sampleRate);
      source.connect(node);
      node.connect(context.destination);
      await context.resume();
    } catch (cause) {
      const mapped = mapCaptureError(cause);
      try {
        await this.stop();
      } catch (cleanupFailure) {
        throw new AsrError(mapped.code, mapped.message, {
          retryable: mapped.retryable,
          cause: new AggregateError([mapped.cause, cleanupFailure]),
        });
      }
      throw mapped;
    }
  }

  async stop(): Promise<void> {
    const active = this.active;
    this.active = undefined;
    this.onAudio = undefined;
    this.pending = new Float32Array();
    if (!active) return;

    const failures: unknown[] = [];
    if (active.node) {
      try {
        active.node.port.postMessage({ type: 'stop' });
      } catch (cause) {
        failures.push(cause);
      }
      active.node.port.onmessage = null;
      try {
        active.node.disconnect();
      } catch (cause) {
        failures.push(cause);
      }
    }
    if (active.source) {
      try {
        active.source.disconnect();
      } catch (cause) {
        failures.push(cause);
      }
    }
    for (const track of active.stream.getTracks()) {
      try {
        track.stop();
      } catch (cause) {
        failures.push(cause);
      }
    }
    if (active.context) {
      try {
        await active.context.close();
      } catch (cause) {
        failures.push(cause);
      }
    }
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) {
      throw new AggregateError(failures, 'Audio capture cleanup failed.', { cause: failures[0] });
    }
  }

  private handleWorkletFrame(value: unknown, sourceRate: number): void {
    if (!this.active || !this.onAudio || !(value instanceof Float32Array)) return;
    const resampled = resampleMono(value, sourceRate);
    if (resampled.length === 0) return;
    const joined = new Float32Array(this.pending.length + resampled.length);
    joined.set(this.pending);
    joined.set(resampled, this.pending.length);
    let offset = 0;
    while (joined.length - offset >= TARGET_FRAME_SAMPLES) {
      this.onAudio(joined.slice(offset, offset + TARGET_FRAME_SAMPLES));
      offset += TARGET_FRAME_SAMPLES;
    }
    this.pending = joined.slice(offset);
  }
}

export { TARGET_FRAME_SAMPLES, TARGET_SAMPLE_RATE };
