import {
  AsrError,
  type AsrErrorCode,
  type OfflineSpeechRecognizer,
  type OfflineSpeechResult,
  type PrepareProgress,
  type RecognizeOptions,
} from '../contract';
import { type AudioCapture, BrowserAudioCapture } from './audioCapture';
import {
  installVerifiedBrowserRuntime,
  type InstallVerifiedBrowserRuntimeOptions,
  type VerifiedBrowserRuntime,
} from './modelCache';
import { parseRuntimeManifest } from './runtimeManifest';
import {
  parseWorkerResponse,
  type WorkerEngineErrorCode,
  type WorkerResponse,
} from './workerProtocol';

const RUNTIME_PATH = 'asr/1.13.4/streaming-zipformer-zh-14m-int8-2023-02-23/simd/' as const;

const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0,
  1, 4, 1, 96, 0, 0,
  3, 2, 1, 0,
  10, 9, 1, 7, 0, 65, 0, 253, 15, 26, 11,
]);

interface WorkerLike {
  onmessage: ((event: MessageEvent<unknown>) => unknown) | null;
  onerror: ((event: Event) => void) | null;
  postMessage(message: unknown, transfer?: readonly Transferable[]): void;
  terminate(): void;
}

interface VisibilityDocument {
  readonly hidden: boolean;
  addEventListener(type: 'visibilitychange', listener: EventListener): void;
  removeEventListener(type: 'visibilitychange', listener: EventListener): void;
}

type RuntimeInstaller = (
  options: InstallVerifiedBrowserRuntimeOptions,
) => Promise<VerifiedBrowserRuntime>;

export interface WebSherpaOnnxRecognizerDependencies {
  readonly runtimeBaseUrl?: string | URL;
  readonly createWorker?: () => WorkerLike;
  readonly createAudioCapture?: () => AudioCapture;
  readonly document?: VisibilityDocument;
  readonly validateSimd?: (probe: BufferSource) => boolean;
  readonly loadRuntimeManifest?: (signal: AbortSignal) => Promise<unknown>;
  readonly installRuntime?: RuntimeInstaller;
}

interface ActiveRecognition {
  readonly sessionId: string;
  readonly options: RecognizeOptions;
  readonly resolve: (result: OfflineSpeechResult) => void;
  readonly reject: (reason: unknown) => void;
  readonly abortListener: EventListener;
  readonly visibilityListener: EventListener;
  settled: boolean;
}

const abortError = (): DOMException => new DOMException('Recognition cancelled.', 'AbortError');

const isAbortError = (cause: unknown): boolean => (
  typeof cause === 'object' && cause !== null && (cause as { name?: unknown }).name === 'AbortError'
);

const codeFromCause = (cause: unknown): AsrErrorCode | undefined => {
  if (cause instanceof AsrError) return cause.code;
  if (typeof cause !== 'object' || cause === null) return undefined;
  const code = (cause as { code?: unknown }).code;
  return typeof code === 'string' ? code as AsrErrorCode : undefined;
};

const workerCode = (code: WorkerEngineErrorCode): AsrError => new AsrError(
  code,
  code === 'ENGINE_INIT_FAILED' ? '离线语音引擎初始化失败。' : '离线语音识别发生错误。',
  { retryable: true },
);

const asrError = (cause: unknown, fallback: AsrErrorCode): AsrError => {
  if (cause instanceof AsrError) return cause;
  const code = codeFromCause(cause) ?? fallback;
  return new AsrError(code, '离线语音服务暂不可用。', {
    retryable: code !== 'PLATFORM_UNSUPPORTED' && code !== 'MIC_PERMISSION_BLOCKED',
    cause,
  });
};

const unavailable = (code: AsrErrorCode): OfflineSpeechResult => ({
  kind: 'unavailable',
  code: code === 'NO_SPEECH' || code === 'SESSION_CANCELLED'
    ? 'ENGINE_RUNTIME_ERROR'
    : code,
});

const recordDiagnostic = (
  code: 'AUDIO_CLEANUP_FAILED' | 'WORKER_CANCEL_FAILED' | 'CALLBACK_FAILED',
): void => {
  console.error('WORD_QUEST_WEB_ASR_DIAGNOSTIC', code);
};

const defaultRuntimeBaseUrl = (): URL => new URL(
  `${import.meta.env.BASE_URL}${RUNTIME_PATH}`,
  globalThis.location?.href ?? 'https://word-quest.invalid/',
);

const loadDefaultRuntimeManifest = async (baseUrl: URL, signal: AbortSignal): Promise<unknown> => {
  const response = await fetch(new URL('runtime-manifest.json', baseUrl), {
    signal,
    cache: 'no-store',
    credentials: 'same-origin',
  });
  if (!response.ok) {
    throw new AsrError('MODEL_DOWNLOAD_FAILED', '离线语音资源清单下载失败。', {
      retryable: true,
      cause: new Error(`HTTP ${response.status}`),
    });
  }
  return response.json();
};

const defaultWorker = (): WorkerLike => new Worker(
  new URL(
    `${import.meta.env.BASE_URL}workers/word-quest-sherpa.worker.js`,
    globalThis.location?.href ?? 'https://word-quest.invalid/',
  ),
  { type: 'classic' },
) as unknown as WorkerLike;

export class WebSherpaOnnxRecognizer implements OfflineSpeechRecognizer {
  private readonly runtimeBaseUrl: URL;
  private readonly createWorker: () => WorkerLike;
  private readonly createAudioCapture: () => AudioCapture;
  private readonly document: VisibilityDocument | undefined;
  private readonly validateSimd: (probe: BufferSource) => boolean;
  private readonly loadRuntimeManifest: (signal: AbortSignal) => Promise<unknown>;
  private readonly installRuntime: RuntimeInstaller;
  private preparation: Promise<void> | undefined;
  private runtime: VerifiedBrowserRuntime | undefined;
  private worker: WorkerLike | undefined;
  private capture: AudioCapture | undefined;
  private active: ActiveRecognition | undefined;
  private totalRuntimeBytes = 0;
  private nextSessionId = 0;
  private disposed = false;

  constructor(dependencies: WebSherpaOnnxRecognizerDependencies = {}) {
    this.runtimeBaseUrl = new URL(dependencies.runtimeBaseUrl ?? defaultRuntimeBaseUrl());
    this.createWorker = dependencies.createWorker ?? defaultWorker;
    this.createAudioCapture = dependencies.createAudioCapture ?? (() => new BrowserAudioCapture());
    this.document = dependencies.document ?? (
      typeof document === 'undefined' ? undefined : document as unknown as VisibilityDocument
    );
    this.validateSimd = dependencies.validateSimd ?? ((probe) => WebAssembly.validate(probe));
    this.loadRuntimeManifest = dependencies.loadRuntimeManifest
      ?? ((signal) => loadDefaultRuntimeManifest(this.runtimeBaseUrl, signal));
    this.installRuntime = dependencies.installRuntime ?? installVerifiedBrowserRuntime;
  }

  async prepare(signal: AbortSignal, onProgress?: (progress: PrepareProgress) => void): Promise<void> {
    if (this.disposed) {
      throw new AsrError('PLATFORM_UNSUPPORTED', '语音识别器已经释放。', { retryable: false });
    }
    if (signal.aborted) throw abortError();
    if (this.runtime && this.worker) {
      onProgress?.({ downloadedBytes: this.totalRuntimeBytes, totalBytes: this.totalRuntimeBytes });
      return;
    }
    if (this.preparation) return this.preparation;

    const preparation = this.prepareRuntime(signal, onProgress);
    this.preparation = preparation;
    try {
      await preparation;
    } finally {
      if (this.preparation === preparation) this.preparation = undefined;
    }
  }

  recognize(options: RecognizeOptions): Promise<OfflineSpeechResult> {
    if (options.signal.aborted) return Promise.reject(abortError());
    if (!this.runtime || !this.worker || this.disposed || this.active) {
      this.notifyStatus(options, 'unavailable');
      return Promise.resolve(unavailable('MODEL_NOT_READY'));
    }

    const worker = this.worker;
    const capture = this.capture ?? (this.capture = this.createAudioCapture());
    const sessionId = `session-${++this.nextSessionId}`;
    return new Promise<OfflineSpeechResult>((resolve, reject) => {
      const active: ActiveRecognition = {
        sessionId,
        options,
        resolve,
        reject,
        abortListener: () => { void this.finishAbort(active); },
        visibilityListener: () => {
          if (this.document?.hidden) void this.finishAbort(active);
        },
        settled: false,
      };
      this.active = active;
      options.signal.addEventListener('abort', active.abortListener, { once: true });
      this.document?.addEventListener('visibilitychange', active.visibilityListener);
      try {
        worker.postMessage({ type: 'start', sessionId, sampleRate: 16_000 });
        this.notifyStatus(options, 'requesting-permission');
      } catch (cause) {
        void this.finishUnavailable(active, asrError(cause, 'ENGINE_RUNTIME_ERROR'));
        return;
      }

      void capture.start((samples) => {
        if (this.active !== active || active.settled) return;
        try {
          worker.postMessage(
            { type: 'audio', sessionId, samples },
            [samples.buffer as ArrayBuffer],
          );
        } catch (cause) {
          void this.finishUnavailable(active, asrError(cause, 'ENGINE_RUNTIME_ERROR'));
        }
      }).then(() => {
        if (this.active === active && !active.settled) this.notifyStatus(options, 'listening');
      }).catch((cause) => {
        void this.finishUnavailable(active, asrError(cause, 'ENGINE_RUNTIME_ERROR'));
      });
    });
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const active = this.active;
    if (active) await this.finishAbort(active);
    this.worker?.terminate();
    this.worker = undefined;
    this.runtime?.dispose();
    this.runtime = undefined;
    this.capture = undefined;
  }

  async playLastAttempt(): Promise<{ durationMs: number }> {
    throw new AsrError('PLATFORM_UNSUPPORTED', '浏览器模式不保留本题作答录音。', { retryable: false });
  }

  async clearLastAttempt(): Promise<void> {}

  private async prepareRuntime(
    signal: AbortSignal,
    onProgress?: (progress: PrepareProgress) => void,
  ): Promise<void> {
    if (!this.validateSimd(SIMD_PROBE)) {
      throw new AsrError('PLATFORM_UNSUPPORTED', '当前浏览器不支持本地语音识别所需的 SIMD。', {
        retryable: false,
      });
    }
    try {
      const manifest = await this.loadRuntimeManifest(signal);
      if (signal.aborted) throw abortError();
      const parsed = parseRuntimeManifest(manifest);
      this.totalRuntimeBytes = parsed.artifacts.reduce((total, artifact) => total + artifact.sizeBytes, 0);
      onProgress?.({ downloadedBytes: 0, totalBytes: this.totalRuntimeBytes });
      const runtime = await this.installRuntime({
        manifest,
        baseUrl: this.runtimeBaseUrl,
        signal,
        selfTest: async (candidate, testSignal) => {
          const worker = this.createWorker();
          try {
            await this.initializeWorker(worker, candidate, testSignal ?? signal);
          } finally {
            worker.terminate();
          }
        },
      });
      if (signal.aborted) {
        runtime.dispose();
        throw abortError();
      }
      let worker: WorkerLike | undefined;
      try {
        worker = this.createWorker();
        await this.initializeWorker(worker, runtime, signal);
        this.runtime = runtime;
        this.worker = worker;
        worker.onmessage = (event) => this.handleWorkerMessage(event.data);
        worker.onerror = () => {
          const active = this.active;
          if (active) void this.finishUnavailable(active, workerCode('ENGINE_RUNTIME_ERROR'));
        };
      } catch (cause) {
        worker?.terminate();
        runtime.dispose();
        throw cause;
      }
      onProgress?.({ downloadedBytes: this.totalRuntimeBytes, totalBytes: this.totalRuntimeBytes });
    } catch (cause) {
      if (isAbortError(cause)) throw abortError();
      throw asrError(cause, 'MODEL_DOWNLOAD_FAILED');
    }
  }

  private initializeWorker(
    worker: WorkerLike,
    runtime: VerifiedBrowserRuntime,
    signal: AbortSignal,
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = (): void => {
        worker.onmessage = null;
        worker.onerror = null;
        signal.removeEventListener('abort', onAbort);
      };
      const settle = (callback: () => void): void => {
        if (settled) return;
        settled = true;
        cleanup();
        callback();
      };
      const onAbort = (): void => settle(() => reject(abortError()));
      if (signal.aborted) {
        onAbort();
        return;
      }
      worker.onmessage = (event) => {
        let response: WorkerResponse;
        try {
          response = parseWorkerResponse(event.data);
        } catch {
          settle(() => reject(workerCode('ENGINE_INIT_FAILED')));
          return;
        }
        if (response.type === 'ready') {
          settle(resolve);
        } else if (response.type === 'error') {
          settle(() => reject(workerCode(response.code)));
        }
      };
      worker.onerror = () => settle(() => reject(workerCode('ENGINE_INIT_FAILED')));
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        worker.postMessage({ type: 'init', artifacts: runtime.artifacts });
      } catch (cause) {
        settle(() => reject(asrError(cause, 'ENGINE_INIT_FAILED')));
      }
    });
  }

  private handleWorkerMessage(data: unknown): void {
    const active = this.active;
    if (!active || active.settled) return;
    let response: WorkerResponse;
    try {
      response = parseWorkerResponse(data);
    } catch {
      void this.finishUnavailable(active, workerCode('ENGINE_RUNTIME_ERROR'));
      return;
    }
    if ('sessionId' in response && response.sessionId !== active.sessionId) return;
    switch (response.type) {
      case 'partial':
        this.notifyStatus(active.options, 'transcribing');
        if (!this.notifyPartial(active.options, response.transcript)) {
          void this.finishUnavailable(active, workerCode('ENGINE_RUNTIME_ERROR'));
        }
        return;
      case 'final':
        void this.finishResult(active, { kind: 'success', transcript: response.transcript });
        return;
      case 'no-speech':
        this.notifyStatus(active.options, 'no-speech');
        void this.finishResult(active, { kind: 'no-speech' });
        return;
      case 'error':
        void this.finishUnavailable(active, workerCode(response.code));
        return;
      case 'ready':
        return;
    }
  }

  private async finishResult(active: ActiveRecognition, result: OfflineSpeechResult): Promise<void> {
    if (!this.claim(active)) return;
    try {
      await this.capture?.stop();
      active.resolve(result);
    } catch (cause) {
      recordDiagnostic('AUDIO_CLEANUP_FAILED');
      this.notifyStatus(active.options, 'unavailable');
      active.resolve(unavailable(asrError(cause, 'ENGINE_RUNTIME_ERROR').code));
    }
  }

  private async finishUnavailable(active: ActiveRecognition, failure: AsrError): Promise<void> {
    if (!this.claim(active)) return;
    this.cancelWorker(active.sessionId);
    try {
      await this.capture?.stop();
    } catch {
      recordDiagnostic('AUDIO_CLEANUP_FAILED');
      failure = asrError(failure, 'ENGINE_RUNTIME_ERROR');
    }
    this.notifyStatus(
      active.options,
      failure.code === 'MIC_PERMISSION_DENIED' || failure.code === 'MIC_PERMISSION_BLOCKED'
        ? 'permission-denied'
        : 'unavailable',
    );
    active.resolve(unavailable(failure.code));
  }

  private async finishAbort(active: ActiveRecognition): Promise<void> {
    if (!this.claim(active)) return;
    this.cancelWorker(active.sessionId);
    try {
      await this.capture?.stop();
    } catch {
      recordDiagnostic('AUDIO_CLEANUP_FAILED');
    }
    this.notifyStatus(active.options, 'cancelled');
    active.reject(abortError());
  }

  private claim(active: ActiveRecognition): boolean {
    if (active.settled || this.active !== active) return false;
    active.settled = true;
    this.active = undefined;
    active.options.signal.removeEventListener('abort', active.abortListener);
    this.document?.removeEventListener('visibilitychange', active.visibilityListener);
    return true;
  }

  private cancelWorker(sessionId: string): void {
    try {
      this.worker?.postMessage({ type: 'cancel', sessionId });
    } catch {
      recordDiagnostic('WORKER_CANCEL_FAILED');
    }
  }

  private notifyStatus(options: RecognizeOptions, status: Parameters<RecognizeOptions['onStatus']>[0]): void {
    try {
      options.onStatus(status);
    } catch {
      recordDiagnostic('CALLBACK_FAILED');
    }
  }

  private notifyPartial(options: RecognizeOptions, transcript: string): boolean {
    if (!options.onPartial) return true;
    try {
      options.onPartial(transcript);
      return true;
    } catch {
      recordDiagnostic('CALLBACK_FAILED');
      return false;
    }
  }
}

export { SIMD_PROBE };
