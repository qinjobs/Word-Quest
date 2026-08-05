import {
  SherpaEngine,
  createSherpaOnlineRecognizer,
  type ClassicSherpaRecognizerFactory,
} from './sherpaEngine';
import {
  parseWorkerRequest,
  type WorkerEngineErrorCode,
  type WorkerResponse,
  type WorkerRuntimeArtifact,
} from './workerProtocol';

interface EmscriptenSherpaModule {
  readonly locateFile: (path: string) => string;
  readonly onRuntimeInitialized: () => void;
  readonly onAbort: () => void;
}

interface ClassicSherpaWorkerScope {
  Module?: EmscriptenSherpaModule;
  createOnlineRecognizer?: ClassicSherpaRecognizerFactory;
  importScripts(...urls: string[]): void;
  postMessage(message: WorkerResponse): void;
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
}

const workerScope = globalThis as unknown as ClassicSherpaWorkerScope;
const MAIN_RUNTIME_PATH = 'sherpa-onnx-wasm-main-asr.js' as const;
const WRAPPER_PATH = 'sherpa-onnx-asr.js' as const;
const DATA_PATH = 'sherpa-onnx-wasm-main-asr.data' as const;
const WASM_PATH = 'sherpa-onnx-wasm-main-asr.wasm' as const;
const INITIALIZATION_DEADLINE_MS = 30_000;

type RuntimeInitializationOutcome =
  | { readonly status: 'initialized' }
  | { readonly status: 'aborted'; readonly error: Error };

type WorkerDiagnosticCode =
  | 'POST_MESSAGE_FAILED'
  | 'ENGINE_RELEASE_FAILED'
  | 'SESSION_CLEANUP_FAILED'
  | 'INITIALIZATION_CLEANUP_FAILED'
  | 'UNHANDLED_MESSAGE_FAILURE';

interface InitializationGeneration {
  readonly token: number;
  active: boolean;
  failurePosted: boolean;
  abortRuntime?: (error: Error) => void;
}

let engine: SherpaEngine | undefined;
let initializationStarted = false;
let nextInitializationToken = 0;
let initializationGeneration: InitializationGeneration | undefined;
let activeInitialization: InitializationGeneration | undefined;
let phase: 'idle' | 'initializing' | 'ready' | 'failed' | 'fatal' = 'idle';

const recordDiagnostic = (code: WorkerDiagnosticCode): void => {
  console.error('WORD_QUEST_ASR_WORKER_DIAGNOSTIC', code);
};

const stopInitialization = (
  generation: InitializationGeneration,
  error: Error,
): void => {
  if (!generation.active) return;
  generation.active = false;
  if (activeInitialization?.token === generation.token) activeInitialization = undefined;
  generation.abortRuntime?.(error);
};

const releaseAndInvalidateEngine = (): void => {
  const current = engine;
  engine = undefined;
  if (!current) return;
  try {
    current.release();
  } catch {
    recordDiagnostic('ENGINE_RELEASE_FAILED');
    phase = 'fatal';
  }
};

const enterFatalState = (code: WorkerDiagnosticCode): void => {
  recordDiagnostic(code);
  const generation = activeInitialization;
  phase = 'fatal';
  if (generation) {
    stopInitialization(generation, new Error('Sherpa Worker entered a fatal state.'));
  }
  releaseAndInvalidateEngine();
};

const safePostMessage = (message: WorkerResponse): boolean => {
  try {
    workerScope.postMessage(message);
    return true;
  } catch {
    enterFatalState('POST_MESSAGE_FAILED');
    return false;
  }
};

const emitError = (code: WorkerEngineErrorCode, sessionId?: string): boolean => (
  safePostMessage(sessionId === undefined
    ? { type: 'error', code }
    : { type: 'error', code, sessionId })
);

const handleReadyRuntimeAbort = (): void => {
  if (phase !== 'ready') return;
  phase = 'failed';
  releaseAndInvalidateEngine();
  emitError('ENGINE_RUNTIME_ERROR');
};

const artifactUrl = (
  artifacts: readonly WorkerRuntimeArtifact[],
  path: WorkerRuntimeArtifact['path'],
): string => {
  const artifact = artifacts.find((candidate) => candidate.path === path);
  if (!artifact) throw new Error(`Verified runtime artifact is missing: ${path}`);
  return artifact.url;
};

const installRuntime = async (
  artifacts: readonly WorkerRuntimeArtifact[],
  generation: InitializationGeneration,
): Promise<SherpaEngine> => {
  const mainRuntimeUrl = artifactUrl(artifacts, MAIN_RUNTIME_PATH);
  const wrapperUrl = artifactUrl(artifacts, WRAPPER_PATH);
  const dataUrl = artifactUrl(artifacts, DATA_PATH);
  const wasmUrl = artifactUrl(artifacts, WASM_PATH);

  let resolveRuntimeOutcome!: (outcome: RuntimeInitializationOutcome) => void;
  let runtimeOutcomeSettled = false;
  let initializationAbort: Error | undefined;
  const runtimeOutcome = new Promise<RuntimeInitializationOutcome>((resolve) => {
    resolveRuntimeOutcome = resolve;
  });
  const settleRuntimeOutcome = (outcome: RuntimeInitializationOutcome): void => {
    if (runtimeOutcomeSettled) return;
    runtimeOutcomeSettled = true;
    resolveRuntimeOutcome(outcome);
  };
  generation.abortRuntime = (error) => {
    settleRuntimeOutcome({ status: 'aborted', error });
  };
  const failGeneration = (error: Error): void => {
    stopInitialization(generation, error);
    if (phase !== 'fatal') phase = 'failed';
    if (generation.failurePosted) return;
    generation.failurePosted = true;
    emitError('ENGINE_INIT_FAILED');
  };
  const module: EmscriptenSherpaModule = {
    locateFile(path): string {
      if (path === DATA_PATH) return dataUrl;
      if (path === WASM_PATH) return wasmUrl;
      throw new Error(`Unverified Emscripten runtime path: ${path}`);
    },
    onRuntimeInitialized: () => {
      if (!generation.active || activeInitialization?.token !== generation.token) return;
      settleRuntimeOutcome({ status: 'initialized' });
    },
    onAbort: () => {
      if (phase === 'ready') {
        handleReadyRuntimeAbort();
        return;
      }
      if (
        phase !== 'initializing'
        || initializationAbort
        || !generation.active
        || activeInitialization?.token !== generation.token
      ) return;
      initializationAbort = new Error('Sherpa Emscripten runtime aborted.');
      failGeneration(initializationAbort);
    },
  };

  const deadline = globalThis.setTimeout(() => {
    failGeneration(new Error('Sherpa runtime initialization timed out.'));
  }, INITIALIZATION_DEADLINE_MS);
  try {
    workerScope.Module = module;
    workerScope.importScripts(mainRuntimeUrl);
    if (!generation.active || initializationAbort) {
      throw initializationAbort ?? new Error('Sherpa initialization generation was stopped.');
    }
    workerScope.importScripts(wrapperUrl);
    const outcome = await runtimeOutcome;
    if (outcome.status === 'aborted') throw outcome.error;
    if (
      initializationAbort
      || !generation.active
      || activeInitialization?.token !== generation.token
    ) {
      throw initializationAbort ?? new Error('Sherpa initialization generation was stopped.');
    }

    const factory = workerScope.createOnlineRecognizer;
    if (typeof factory !== 'function') {
      throw new Error('Sherpa classic wrapper did not expose createOnlineRecognizer.');
    }
    const recognizer = createSherpaOnlineRecognizer(module, factory);
    if (
      initializationAbort
      || !generation.active
      || activeInitialization?.token !== generation.token
    ) {
      try {
        recognizer.release();
      } catch {
        enterFatalState('INITIALIZATION_CLEANUP_FAILED');
      }
      throw initializationAbort ?? new Error('Sherpa initialization generation was stopped.');
    }
    return new SherpaEngine(recognizer, (event) => {
      if (!safePostMessage(event)) {
        throw new Error('Sherpa Worker recognition event could not be posted.');
      }
    });
  } finally {
    globalThis.clearTimeout(deadline);
    generation.abortRuntime = undefined;
  }
};

const failInitialization = (
  generation: InitializationGeneration,
  failure: Error,
): void => {
  stopInitialization(generation, failure);
  if (phase !== 'fatal') phase = 'failed';
  if (generation.failurePosted) return;
  generation.failurePosted = true;
  emitError('ENGINE_INIT_FAILED');
};

const handleMessage = async (data: unknown): Promise<void> => {
  let request;
  try {
    request = parseWorkerRequest(data);
  } catch {
    emitError('ENGINE_RUNTIME_ERROR');
    return;
  }

  if (request.type === 'init') {
    if (initializationStarted) {
      const generation = activeInitialization ?? initializationGeneration;
      if (generation?.failurePosted) return;
      if (generation && phase === 'initializing') {
        failInitialization(generation, new Error(
          'Concurrent Sherpa initialization request was rejected.',
        ));
        return;
      }
      emitError('ENGINE_INIT_FAILED');
      return;
    }
    initializationStarted = true;
    phase = 'initializing';
    const generation: InitializationGeneration = {
      token: ++nextInitializationToken,
      active: true,
      failurePosted: false,
    };
    initializationGeneration = generation;
    activeInitialization = generation;
    try {
      const initializedEngine = await installRuntime(request.artifacts, generation);
      if (!generation.active || activeInitialization?.token !== generation.token) {
        try {
          initializedEngine.release();
        } catch {
          enterFatalState('INITIALIZATION_CLEANUP_FAILED');
        }
        return;
      }
      generation.active = false;
      activeInitialization = undefined;
      engine = initializedEngine;
      phase = 'ready';
      safePostMessage({ type: 'ready' });
    } catch {
      failInitialization(generation, new Error('Sherpa initialization failed.'));
    }
    return;
  }

  const currentEngine = engine;
  if (!currentEngine || phase !== 'ready') {
    emitError('ENGINE_RUNTIME_ERROR', request.sessionId);
    return;
  }

  try {
    switch (request.type) {
      case 'start':
        currentEngine.start(request.sessionId, request.sampleRate);
        break;
      case 'audio':
        currentEngine.acceptAudio(request.sessionId, request.samples);
        break;
      case 'finish':
        currentEngine.finish(request.sessionId);
        break;
      case 'cancel':
        currentEngine.cancel(request.sessionId);
        break;
    }
  } catch {
    let cleanupFailed = false;
    try {
      currentEngine.cancel(request.sessionId);
    } catch {
      recordDiagnostic('SESSION_CLEANUP_FAILED');
      cleanupFailed = true;
    }
    if (!currentEngine.isReusable()) {
      recordDiagnostic('SESSION_CLEANUP_FAILED');
      cleanupFailed = true;
    }
    if (cleanupFailed && engine === currentEngine) {
      phase = 'fatal';
      releaseAndInvalidateEngine();
    }
    emitError('ENGINE_RUNTIME_ERROR', request.sessionId);
  }
};

workerScope.onmessage = (event): void => {
  void handleMessage(event.data).catch(() => {
    enterFatalState('UNHANDLED_MESSAGE_FAILURE');
    emitError('ENGINE_RUNTIME_ERROR');
  });
};
