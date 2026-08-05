import { afterEach, describe, expect, it, vi } from 'vitest';
import { WORKER_RUNTIME_ARTIFACT_PATHS } from './workerProtocol';

interface TestModule {
  onRuntimeInitialized(): void;
  onAbort(): void;
}

interface TestWorkerScope {
  Module?: TestModule;
  createOnlineRecognizer?: () => NativeRecognizer;
  importScripts?: (...urls: string[]) => void;
  postMessage?: (message: unknown) => void;
  onmessage?: (event: MessageEvent<unknown>) => void;
}

interface TestProcess {
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): void;
  off(event: 'unhandledRejection', listener: (reason: unknown) => void): void;
}

interface NativeStream {
  acceptWaveform(sampleRate: number, samples: Float32Array): void;
  inputFinished(): void;
  free(): void;
}

interface NativeRecognizer {
  createStream(): NativeStream;
  isReady(stream: NativeStream): boolean;
  decode(stream: NativeStream): void;
  isEndpoint(stream: NativeStream): boolean;
  getResult(stream: NativeStream): { text: string };
  reset(stream: NativeStream): void;
  free(): void;
}

const scope = globalThis as unknown as TestWorkerScope;
const testProcess = (globalThis as unknown as { process: TestProcess }).process;
const originalDescriptors = new Map(
  ['Module', 'createOnlineRecognizer', 'importScripts', 'postMessage', 'onmessage'].map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ] as const),
);

const artifacts = WORKER_RUNTIME_ARTIFACT_PATHS.map((path) => ({
  path,
  url: `blob:https://word-quest.test/${path}`,
}));

const flushMessages = async (): Promise<void> => {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
};

const dispatch = (data: unknown): void => {
  if (!scope.onmessage) throw new Error('Worker message handler is not installed.');
  scope.onmessage({ data } as MessageEvent<unknown>);
};

const makeNativeRecognizer = (options: {
  readonly acceptFailure?: Error;
  readonly partialText?: string;
  readonly streamFreeFailure?: Error;
  readonly recognizerFreeFailure?: Error;
} = {}) => {
  const streams: NativeStream[] = [];
  const streamFree = vi.fn(() => {
    if (options.streamFreeFailure) throw options.streamFreeFailure;
  });
  const recognizerFree = vi.fn(() => {
    if (options.recognizerFreeFailure) throw options.recognizerFreeFailure;
  });
  let resultReady = options.partialText !== undefined;
  const recognizer: NativeRecognizer = {
    createStream: vi.fn(() => {
      const stream: NativeStream = {
        acceptWaveform: () => {
          if (options.acceptFailure) throw options.acceptFailure;
        },
        inputFinished: vi.fn(),
        free: streamFree,
      };
      streams.push(stream);
      return stream;
    }),
    isReady: vi.fn(() => {
      if (!resultReady) return false;
      resultReady = false;
      return true;
    }),
    decode: vi.fn(),
    isEndpoint: vi.fn(() => false),
    getResult: vi.fn(() => ({ text: options.partialText ?? '' })),
    reset: vi.fn(),
    free: recognizerFree,
  };
  return { recognizer, recognizerFree, streamFree, streams };
};

const installWorker = async (
  native: ReturnType<typeof makeNativeRecognizer>,
  mainRuntime: (module: TestModule) => void = (module) => module.onRuntimeInitialized(),
  beforeFactoryReturn?: (module: TestModule) => void,
) => {
  const worker = await prepareWorker(native, mainRuntime, beforeFactoryReturn);
  dispatch({ type: 'init', artifacts });
  await flushMessages();
  return worker;
};

const prepareWorker = async (
  native: ReturnType<typeof makeNativeRecognizer>,
  mainRuntime: (module: TestModule) => void = (module) => module.onRuntimeInitialized(),
  beforeFactoryReturn?: (module: TestModule) => void,
) => {
  const posted: unknown[] = [];
  let module: TestModule | undefined;
  scope.postMessage = vi.fn((message: unknown) => posted.push(message));
  scope.importScripts = vi.fn((url: string) => {
    if (url.includes('sherpa-onnx-wasm-main-asr.js')) {
      module = scope.Module;
      if (!module) throw new Error('Module was not installed before the main runtime.');
      mainRuntime(module);
    } else if (url.includes('sherpa-onnx-asr.js')) {
      scope.createOnlineRecognizer = () => {
        if (!module) throw new Error('Module was not captured before recognizer creation.');
        beforeFactoryReturn?.(module);
        return native.recognizer;
      };
    }
  });
  vi.resetModules();
  await import('./sherpa.worker');
  return {
    get module(): TestModule | undefined {
      return module;
    },
    posted,
  };
};

afterEach(() => {
  vi.useRealTimers();
  vi.resetModules();
  for (const [key, descriptor] of originalDescriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

describe('sherpa Worker lifecycle', () => {
  it('fails a never-ready runtime after 30 seconds and ignores late ready', async () => {
    vi.useFakeTimers();
    const native = makeNativeRecognizer();
    const worker = await prepareWorker(native, () => undefined);

    dispatch({ type: 'init', artifacts });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(worker.posted).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(worker.posted).toEqual([{ type: 'error', code: 'ENGINE_INIT_FAILED' }]);
    expect(native.recognizer.createStream).not.toHaveBeenCalled();

    worker.module?.onRuntimeInitialized();
    await vi.advanceTimersByTimeAsync(0);
    expect(worker.posted).toEqual([{ type: 'error', code: 'ENGINE_INIT_FAILED' }]);
    expect(native.recognizerFree).not.toHaveBeenCalled();
  });

  it('fails a concurrent duplicate init once and invalidates the current generation', async () => {
    vi.useFakeTimers();
    const native = makeNativeRecognizer();
    const worker = await prepareWorker(native, () => undefined);

    dispatch({ type: 'init', artifacts });
    dispatch({ type: 'init', artifacts });
    dispatch({ type: 'init', artifacts });
    await vi.advanceTimersByTimeAsync(0);

    expect(worker.posted).toEqual([{ type: 'error', code: 'ENGINE_INIT_FAILED' }]);
    worker.module?.onRuntimeInitialized();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(worker.posted).toEqual([{ type: 'error', code: 'ENGINE_INIT_FAILED' }]);
    expect(native.recognizer.createStream).not.toHaveBeenCalled();
    expect(native.recognizerFree).not.toHaveBeenCalled();
  });

  it('clears the initialization deadline after a successful ready', async () => {
    vi.useFakeTimers();
    const native = makeNativeRecognizer();
    const worker = await prepareWorker(native);

    dispatch({ type: 'init', artifacts });
    await vi.advanceTimersByTimeAsync(0);
    expect(worker.posted).toEqual([{ type: 'ready' }]);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(worker.posted).toEqual([{ type: 'ready' }]);
  });

  it('defensively cleans a failed session and accepts a new session', async () => {
    const native = makeNativeRecognizer({ acceptFailure: new Error('accept failed') });
    const { posted } = await installWorker(native);

    dispatch({ type: 'start', sessionId: 'first', sampleRate: 16_000 });
    dispatch({ type: 'audio', sessionId: 'first', samples: new Float32Array(1_600) });
    dispatch({ type: 'start', sessionId: 'second', sampleRate: 16_000 });

    expect(posted).toContainEqual({
      type: 'error', code: 'ENGINE_RUNTIME_ERROR', sessionId: 'first',
    });
    expect(native.streamFree).toHaveBeenCalledOnce();
    expect(native.recognizer.createStream).toHaveBeenCalledTimes(2);
  });

  it('releases and invalidates the engine when failed-session cleanup also fails', async () => {
    const native = makeNativeRecognizer({
      acceptFailure: new Error('accept failed'),
      streamFreeFailure: new Error('stream free failed'),
    });
    const { posted } = await installWorker(native);

    dispatch({ type: 'start', sessionId: 'first', sampleRate: 16_000 });
    dispatch({ type: 'audio', sessionId: 'first', samples: new Float32Array(1_600) });
    dispatch({ type: 'start', sessionId: 'second', sampleRate: 16_000 });

    expect(native.streamFree).toHaveBeenCalledOnce();
    expect(native.recognizerFree).toHaveBeenCalledOnce();
    expect(native.recognizer.createStream).toHaveBeenCalledOnce();
    expect(posted).toContainEqual({
      type: 'error', code: 'ENGINE_RUNTIME_ERROR', sessionId: 'second',
    });
  });

  it('maps an abort before ready to ENGINE_INIT_FAILED', async () => {
    const native = makeNativeRecognizer();
    const { posted } = await installWorker(native, (module) => module.onAbort());

    expect(posted).toEqual([{ type: 'error', code: 'ENGINE_INIT_FAILED' }]);
    expect(native.recognizer.createStream).not.toHaveBeenCalled();
  });

  it('contains abort plus a synchronous main-runtime throw without an unhandled rejection', async () => {
    const native = makeNativeRecognizer();
    const unhandledRejections: unknown[] = [];
    const captureUnhandledRejection = (reason: unknown): void => {
      unhandledRejections.push(reason);
    };
    testProcess.on('unhandledRejection', captureUnhandledRejection);
    try {
      const { posted } = await installWorker(native, (module) => {
        module.onAbort();
        throw new WebAssembly.RuntimeError('main runtime failed after abort');
      });
      await flushMessages();

      expect(posted).toEqual([{ type: 'error', code: 'ENGINE_INIT_FAILED' }]);
      expect(unhandledRejections).toEqual([]);
      expect(scope.importScripts).toHaveBeenCalledOnce();
      expect(scope.createOnlineRecognizer).toBeUndefined();
      expect(native.recognizer.createStream).not.toHaveBeenCalled();
      expect(native.recognizerFree).not.toHaveBeenCalled();
    } finally {
      testProcess.off('unhandledRejection', captureUnhandledRejection);
    }
  });

  it('maps an abort during recognizer creation to init failure and releases the recognizer', async () => {
    const native = makeNativeRecognizer();
    const { posted } = await installWorker(
      native,
      (module) => module.onRuntimeInitialized(),
      (module) => module.onAbort(),
    );

    expect(posted).toEqual([{ type: 'error', code: 'ENGINE_INIT_FAILED' }]);
    expect(native.recognizerFree).toHaveBeenCalledOnce();
  });

  it('handles an asynchronous abort after ready exactly once and invalidates the engine', async () => {
    const native = makeNativeRecognizer();
    const { module, posted } = await installWorker(native);
    dispatch({ type: 'start', sessionId: 'first', sampleRate: 16_000 });

    expect(() => module?.onAbort()).not.toThrow();
    expect(() => module?.onAbort()).not.toThrow();
    dispatch({ type: 'start', sessionId: 'second', sampleRate: 16_000 });

    expect(native.streamFree).toHaveBeenCalledOnce();
    expect(native.recognizerFree).toHaveBeenCalledOnce();
    expect(posted.filter((message) => (
      (message as { type?: string; code?: string }).type === 'error'
      && (message as { code?: string }).code === 'ENGINE_RUNTIME_ERROR'
    ))).toHaveLength(2);
  });

  it('contains release and postMessage failures during asynchronous abort', async () => {
    const native = makeNativeRecognizer({
      streamFreeFailure: new Error('stream free failed'),
      recognizerFreeFailure: new Error('recognizer free failed'),
    });
    const { module } = await installWorker(native);
    dispatch({ type: 'start', sessionId: 'first', sampleRate: 16_000 });
    scope.postMessage = () => { throw new Error('postMessage failed'); };

    expect(() => module?.onAbort()).not.toThrow();
    expect(native.streamFree).toHaveBeenCalledOnce();
    expect(native.recognizerFree).toHaveBeenCalledOnce();
  });

  it('invalidates the engine when posting an error response fails', async () => {
    const native = makeNativeRecognizer({ acceptFailure: new Error('accept failed') });
    await installWorker(native);
    dispatch({ type: 'start', sessionId: 'first', sampleRate: 16_000 });
    scope.postMessage = () => { throw new Error('postMessage failed'); };

    expect(() => {
      dispatch({ type: 'audio', sessionId: 'first', samples: new Float32Array(1_600) });
    }).not.toThrow();
    scope.postMessage = vi.fn();
    dispatch({ type: 'start', sessionId: 'second', sampleRate: 16_000 });

    expect(native.streamFree).toHaveBeenCalledOnce();
    expect(native.recognizerFree).toHaveBeenCalledOnce();
    expect(native.recognizer.createStream).toHaveBeenCalledOnce();
    expect(scope.postMessage).toHaveBeenCalledWith({
      type: 'error', code: 'ENGINE_RUNTIME_ERROR', sessionId: 'second',
    });
  });

  it('records a stable diagnostic without exposing the postMessage failure', async () => {
    const native = makeNativeRecognizer({ acceptFailure: new Error('accept failed') });
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await installWorker(native);
    dispatch({ type: 'start', sessionId: 'first', sampleRate: 16_000 });
    scope.postMessage = () => { throw new Error('raw postMessage failure'); };

    dispatch({ type: 'audio', sessionId: 'first', samples: new Float32Array(1_600) });

    expect(diagnostic).toHaveBeenCalledWith(
      'WORD_QUEST_ASR_WORKER_DIAGNOSTIC',
      'POST_MESSAGE_FAILED',
    );
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain('raw postMessage failure');
    diagnostic.mockRestore();
  });

  it('invalidates the engine when posting a recognition event fails', async () => {
    const native = makeNativeRecognizer({ partialText: 'partial' });
    await installWorker(native);
    dispatch({ type: 'start', sessionId: 'first', sampleRate: 16_000 });
    const stableResponses: unknown[] = [];
    scope.postMessage = vi.fn((message: unknown) => {
      if ((message as { type?: string }).type === 'partial') {
        throw new Error('partial postMessage failed');
      }
      stableResponses.push(message);
    });

    dispatch({ type: 'audio', sessionId: 'first', samples: new Float32Array(1_600) });
    dispatch({ type: 'start', sessionId: 'second', sampleRate: 16_000 });

    expect(native.streamFree).toHaveBeenCalledOnce();
    expect(native.recognizerFree).toHaveBeenCalledOnce();
    expect(native.recognizer.createStream).toHaveBeenCalledOnce();
    expect(stableResponses).toEqual([
      { type: 'error', code: 'ENGINE_RUNTIME_ERROR', sessionId: 'first' },
      { type: 'error', code: 'ENGINE_RUNTIME_ERROR', sessionId: 'second' },
    ]);
  });
});
