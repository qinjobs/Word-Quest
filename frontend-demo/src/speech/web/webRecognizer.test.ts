import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerifiedBrowserRuntime } from './modelCache';
import { WebSherpaOnnxRecognizer } from './webRecognizer';

class FakeWorker {
  onmessage: ((event: MessageEvent<unknown>) => unknown) | null = null;
  onerror: ((event: Event) => void) | null = null;
  readonly postMessage = vi.fn((message: unknown) => this.onPostMessage?.(message));
  readonly terminate = vi.fn();
  onPostMessage?: (message: unknown) => void;

  emit(data: unknown): void {
    this.onmessage?.({ data } as MessageEvent<unknown>);
  }
}

class FakeCapture {
  onAudio: ((samples: Float32Array) => void) | undefined;
  readonly start = vi.fn(async (onAudio: (samples: Float32Array) => void) => {
    this.onAudio = onAudio;
  });
  readonly stop = vi.fn(async () => {
    this.onAudio = undefined;
  });

  emit(samples = new Float32Array(1_600)): void {
    this.onAudio?.(samples);
  }
}

class FakeDocument {
  hidden = false;
  private readonly listeners = new Set<EventListener>();

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    if (type === 'visibilitychange' && typeof listener === 'function') this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    if (type === 'visibilitychange' && typeof listener === 'function') this.listeners.delete(listener);
  }

  hide(): void {
    this.hidden = true;
    for (const listener of this.listeners) listener(new Event('visibilitychange'));
  }
}

const runtime = (): VerifiedBrowserRuntime => ({
  runtimeVersion: '1.13.4',
  modelVersion: 'streaming-zipformer-zh-14m-int8-2023-02-23',
  variant: 'simd',
  artifacts: [
    { path: 'sherpa-onnx-asr.js', url: 'blob:https://word-quest.test/wrapper' },
    { path: 'sherpa-onnx-wasm-main-asr.data', url: 'blob:https://word-quest.test/data' },
    { path: 'sherpa-onnx-wasm-main-asr.js', url: 'blob:https://word-quest.test/main' },
    { path: 'sherpa-onnx-wasm-main-asr.wasm', url: 'blob:https://word-quest.test/wasm' },
  ],
  dispose: vi.fn(),
});

const manifest = {
  schemaVersion: 1,
  runtimeVersion: '1.13.4',
  modelVersion: 'streaming-zipformer-zh-14m-int8-2023-02-23',
  variant: 'simd',
  files: [
    { name: 'sherpa-onnx-asr.js', sizeBytes: 1, sha256: 'a'.repeat(64) },
    { name: 'sherpa-onnx-wasm-main-asr.data', sizeBytes: 2, sha256: 'b'.repeat(64) },
    { name: 'sherpa-onnx-wasm-main-asr.js', sizeBytes: 3, sha256: 'c'.repeat(64) },
    { name: 'sherpa-onnx-wasm-main-asr.wasm', sizeBytes: 4, sha256: 'd'.repeat(64) },
  ],
};

const createHarness = (options: {
  readonly captureFailure?: Error;
  readonly captureStopFailure?: Error;
  readonly persistentWorkerNeverReady?: boolean;
} = {}) => {
  const workers: FakeWorker[] = [];
  const capture = new FakeCapture();
  if (options.captureFailure) {
    capture.start.mockRejectedValue(options.captureFailure);
  }
  if (options.captureStopFailure) {
    capture.stop.mockRejectedValue(options.captureStopFailure);
  }
  const document = new FakeDocument();
  const installedRuntime = runtime();
  const recognizer = new WebSherpaOnnxRecognizer({
    createWorker: () => {
      const worker = new FakeWorker();
      const isPersistentWorker = workers.length === 1;
      if (!options.persistentWorkerNeverReady || !isPersistentWorker) {
        worker.onPostMessage = (message) => {
          if ((message as { type?: string }).type === 'init') worker.emit({ type: 'ready' });
        };
      }
      workers.push(worker);
      return worker;
    },
    createAudioCapture: () => capture,
    document,
    validateSimd: () => true,
    loadRuntimeManifest: vi.fn(async () => manifest),
    installRuntime: vi.fn(async ({ selfTest }) => {
      await selfTest(installedRuntime);
      return installedRuntime;
    }),
  });
  return { capture, document, installedRuntime, recognizer, workers };
};

const prepare = async (recognizer: WebSherpaOnnxRecognizer): Promise<void> => {
  await recognizer.prepare(new AbortController().signal);
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('WebSherpaOnnxRecognizer', () => {
  it('verifies the SIMD runtime, reports download progress, and reaches ready without using the microphone', async () => {
    const { capture, recognizer } = createHarness();
    const progress = vi.fn();

    await recognizer.prepare(new AbortController().signal, progress);

    expect(progress).toHaveBeenCalledWith({ downloadedBytes: 0, totalBytes: 10 });
    expect(progress).toHaveBeenLastCalledWith({ downloadedBytes: 10, totalBytes: 10 });
    expect(capture.start).not.toHaveBeenCalled();
  });

  it('terminates a persistent Worker and disposes runtime URLs if prepare is aborted', async () => {
    const { installedRuntime, recognizer, workers } = createHarness({
      persistentWorkerNeverReady: true,
    });
    const controller = new AbortController();
    const pending = recognizer.prepare(controller.signal);
    for (let turn = 0; turn < 8 && workers.length < 2; turn += 1) await Promise.resolve();
    expect(workers).toHaveLength(2);
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(workers[1]?.terminate).toHaveBeenCalledOnce();
    expect(installedRuntime.dispose).toHaveBeenCalledOnce();
  });

  it('starts the Worker before forwarding captured audio and resolves the final transcript once', async () => {
    const { capture, recognizer, workers } = createHarness();
    await prepare(recognizer);
    const worker = workers.at(-1);
    if (!worker) throw new Error('Expected recognition Worker.');
    const statuses: string[] = [];
    const partials: string[] = [];
    const pending = recognizer.recognize({
      signal: new AbortController().signal,
      onStatus: (status) => statuses.push(status),
      onPartial: (transcript) => partials.push(transcript),
    });
    await Promise.resolve();
    capture.emit();
    worker.emit({ type: 'partial', sessionId: 'session-1', transcript: '范' });
    worker.emit({ type: 'final', sessionId: 'session-1', transcript: '范围' });

    await expect(pending).resolves.toEqual({ kind: 'success', transcript: '范围' });
    expect(worker.postMessage.mock.calls.map(([message]) => (message as { type: string }).type))
      .toEqual(['init', 'start', 'audio']);
    expect(partials).toEqual(['范']);
    expect(statuses).toEqual(['requesting-permission', 'listening', 'transcribing']);
    expect(capture.stop).toHaveBeenCalledOnce();
  });

  it('ignores stale Worker events and returns no-speech only for the active session', async () => {
    const { recognizer, workers } = createHarness();
    await prepare(recognizer);
    const worker = workers.at(-1);
    if (!worker) throw new Error('Expected recognition Worker.');
    const pending = recognizer.recognize({
      signal: new AbortController().signal,
      onStatus: () => undefined,
    });
    worker.emit({ type: 'final', sessionId: 'stale-session', transcript: '错误' });
    worker.emit({ type: 'no-speech', sessionId: 'session-1' });

    await expect(pending).resolves.toEqual({ kind: 'no-speech' });
  });

  it('contains a partial callback failure, cleans up, and returns a stable unavailable result', async () => {
    const { capture, recognizer, workers } = createHarness();
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await prepare(recognizer);
    const worker = workers.at(-1);
    if (!worker) throw new Error('Expected recognition Worker.');
    const pending = recognizer.recognize({
      signal: new AbortController().signal,
      onStatus: () => undefined,
      onPartial: () => { throw new Error('raw UI callback failure'); },
    });
    await Promise.resolve();

    expect(() => worker.emit({ type: 'partial', sessionId: 'session-1', transcript: '范' })).not.toThrow();
    await expect(pending).resolves.toEqual({ kind: 'unavailable', code: 'ENGINE_RUNTIME_ERROR' });
    expect(capture.stop).toHaveBeenCalledOnce();
    expect(diagnostic).toHaveBeenCalledWith(
      'WORD_QUEST_WEB_ASR_DIAGNOSTIC',
      'CALLBACK_FAILED',
    );
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain('raw UI callback failure');
    diagnostic.mockRestore();
  });

  it('maps microphone denial to an unavailable result without leaving a Worker session active', async () => {
    const { capture, recognizer, workers } = createHarness({
      captureFailure: new (class extends Error { readonly code = 'MIC_PERMISSION_DENIED' })(),
    });
    await prepare(recognizer);
    const worker = workers.at(-1);
    if (!worker) throw new Error('Expected recognition Worker.');
    const statuses: string[] = [];

    await expect(recognizer.recognize({
      signal: new AbortController().signal,
      onStatus: (status) => statuses.push(status),
    })).resolves.toEqual({ kind: 'unavailable', code: 'MIC_PERMISSION_DENIED' });

    expect(statuses).toEqual(['requesting-permission', 'permission-denied']);
    expect(worker.postMessage.mock.calls.map(([message]) => (message as { type: string }).type))
      .toEqual(['init', 'start', 'cancel']);
    expect(capture.stop).toHaveBeenCalledOnce();
  });

  it('cancels audio and Worker work on AbortSignal and rejects AbortError', async () => {
    const { capture, recognizer, workers } = createHarness();
    await prepare(recognizer);
    const worker = workers.at(-1);
    if (!worker) throw new Error('Expected recognition Worker.');
    const controller = new AbortController();
    const pending = recognizer.recognize({ signal: controller.signal, onStatus: () => undefined });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(capture.stop).toHaveBeenCalledOnce();
    expect(worker.postMessage.mock.calls.map(([message]) => (message as { type: string }).type))
      .toEqual(['init', 'start', 'cancel']);
  });

  it('cancels when visibility becomes hidden without returning a wrong transcript', async () => {
    const { capture, document, recognizer } = createHarness();
    await prepare(recognizer);
    const pending = recognizer.recognize({ signal: new AbortController().signal, onStatus: () => undefined });
    document.hide();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(capture.stop).toHaveBeenCalledOnce();
  });

  it('records a stable diagnostic when cancellation cleanup fails without exposing the cause', async () => {
    const { recognizer } = createHarness({
      captureStopFailure: new Error('raw microphone cleanup failure'),
    });
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await prepare(recognizer);
    const controller = new AbortController();
    const pending = recognizer.recognize({ signal: controller.signal, onStatus: () => undefined });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(diagnostic).toHaveBeenCalledWith(
      'WORD_QUEST_WEB_ASR_DIAGNOSTIC',
      'AUDIO_CLEANUP_FAILED',
    );
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain('raw microphone cleanup failure');
    diagnostic.mockRestore();
  });

  it('returns unavailable and records a stable diagnostic if final-result cleanup fails', async () => {
    const { recognizer, workers } = createHarness({
      captureStopFailure: new Error('raw final cleanup failure'),
    });
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await prepare(recognizer);
    const worker = workers.at(-1);
    if (!worker) throw new Error('Expected recognition Worker.');
    const pending = recognizer.recognize({ signal: new AbortController().signal, onStatus: () => undefined });
    await Promise.resolve();
    worker.emit({ type: 'final', sessionId: 'session-1', transcript: '范围' });

    await expect(pending).resolves.toEqual({ kind: 'unavailable', code: 'ENGINE_RUNTIME_ERROR' });
    expect(diagnostic).toHaveBeenCalledWith(
      'WORD_QUEST_WEB_ASR_DIAGNOSTIC',
      'AUDIO_CLEANUP_FAILED',
    );
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain('raw final cleanup failure');
    diagnostic.mockRestore();
  });

  it('terminates the Worker, closes active audio, and releases runtime URLs on dispose', async () => {
    const { capture, installedRuntime, recognizer, workers } = createHarness();
    await prepare(recognizer);
    const pending = recognizer.recognize({ signal: new AbortController().signal, onStatus: () => undefined });

    await recognizer.dispose();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(capture.stop).toHaveBeenCalledOnce();
    expect(workers.at(-1)?.terminate).toHaveBeenCalledOnce();
    expect(installedRuntime.dispose).toHaveBeenCalledOnce();
  });
});
