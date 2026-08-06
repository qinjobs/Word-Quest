import { describe, expect, it, vi } from 'vitest';
import { AsrError } from '../contract';
import { BrowserAudioCapture } from './audioCapture';

interface FakePort {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: unknown): void;
}

const createHarness = (options: {
  readonly permission?: 'denied' | 'granted' | 'prompt';
  readonly getUserMediaFailure?: Error;
  readonly addModuleFailure?: Error;
  readonly sampleRate?: number;
} = {}) => {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track] };
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const postWorkletMessage = vi.fn();
  const port: FakePort = { onmessage: null, postMessage: postWorkletMessage };
  const node = { connect: vi.fn(), disconnect: vi.fn(), port };
  const context = {
    sampleRate: options.sampleRate ?? 48_000,
    destination: { kind: 'audio-destination' },
    audioWorklet: {
      addModule: vi.fn(async () => {
        if (options.addModuleFailure) throw options.addModuleFailure;
      }),
    },
    createMediaStreamSource: vi.fn(() => source),
    resume: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  };
  const mediaDevices = {
    getUserMedia: vi.fn(async () => {
      if (options.getUserMediaFailure) throw options.getUserMediaFailure;
      return stream;
    }),
  };
  const capture = new BrowserAudioCapture({
    mediaDevices,
    getPermissionState: async () => options.permission,
    createAudioContext: () => context,
    createWorkletNode: () => node,
    workletUrl: 'https://word-quest.test/speech.worklet.js',
  });
  return {
    capture, context, mediaDevices, node, port, postWorkletMessage, source, stream, track,
  };
};

describe('BrowserAudioCapture', () => {
  it('requests a mono enhanced microphone only when start is called', async () => {
    const harness = createHarness();

    expect(harness.mediaDevices.getUserMedia).not.toHaveBeenCalled();
    await harness.capture.start(() => undefined);

    expect(harness.mediaDevices.getUserMedia).toHaveBeenCalledWith({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    expect(harness.context.audioWorklet.addModule).toHaveBeenCalledWith(
      'https://word-quest.test/speech.worklet.js',
    );
    expect(harness.source.connect).toHaveBeenCalledWith(harness.node);
    expect(harness.node.connect).toHaveBeenCalledWith(harness.context.destination);
    expect(harness.context.resume).toHaveBeenCalledOnce();
  });

  it('resamples one 100 ms mono worklet frame to a transferable 16 kHz block', async () => {
    const harness = createHarness({ sampleRate: 48_000 });
    const frames: Float32Array[] = [];
    await harness.capture.start((samples) => frames.push(samples));
    const sourceFrame = new Float32Array(4_800);
    sourceFrame[0] = -1;
    sourceFrame[sourceFrame.length - 1] = 1;

    harness.port.onmessage?.({ data: sourceFrame } as MessageEvent<unknown>);

    expect(frames).toHaveLength(1);
    expect(frames[0]).toHaveLength(1_600);
    expect(frames[0]).not.toBe(sourceFrame);
    expect(frames[0]?.[0]).toBe(-1);
    expect(frames[0]?.[1_599]).toBeCloseTo(1, 5);
  });

  it('stops tracks, disconnects nodes, closes the context, and drops later audio', async () => {
    const harness = createHarness();
    const onAudio = vi.fn();
    await harness.capture.start(onAudio);
    const onMessage = harness.port.onmessage;

    await harness.capture.stop();
    onMessage?.({ data: new Float32Array(4_800) } as MessageEvent<unknown>);

    expect(harness.track.stop).toHaveBeenCalledOnce();
    expect(harness.postWorkletMessage).toHaveBeenCalledWith({ type: 'stop' });
    expect(harness.node.disconnect).toHaveBeenCalledOnce();
    expect(harness.source.disconnect).toHaveBeenCalledOnce();
    expect(harness.context.close).toHaveBeenCalledOnce();
    expect(onAudio).not.toHaveBeenCalled();
    await expect(harness.capture.stop()).resolves.toBeUndefined();
  });

  it('maps a previously denied permission without requesting the microphone again', async () => {
    const harness = createHarness({ permission: 'denied' });

    await expect(harness.capture.start(() => undefined)).rejects.toMatchObject({
      code: 'MIC_PERMISSION_BLOCKED',
    } satisfies Partial<AsrError>);
    expect(harness.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  });

  it.each([
    ['permission rejection', new DOMException('denied', 'NotAllowedError'), 'MIC_PERMISSION_DENIED'],
    ['busy microphone', new DOMException('busy', 'NotReadableError'), 'MIC_IN_USE'],
  ] as const)('maps %s to a stable ASR error', async (_label, failure, code) => {
    const harness = createHarness({ getUserMediaFailure: failure });

    await expect(harness.capture.start(() => undefined)).rejects.toMatchObject({ code });
    expect(harness.context.close).not.toHaveBeenCalled();
  });

  it('cleans microphone resources if the worklet cannot load', async () => {
    const harness = createHarness({ addModuleFailure: new Error('module failed') });

    await expect(harness.capture.start(() => undefined)).rejects.toMatchObject({
      code: 'ENGINE_RUNTIME_ERROR',
    } satisfies Partial<AsrError>);
    expect(harness.track.stop).toHaveBeenCalledOnce();
    expect(harness.context.close).toHaveBeenCalledOnce();
  });
});
