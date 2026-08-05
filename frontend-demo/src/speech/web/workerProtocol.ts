export const WORKER_SAMPLE_RATE = 16_000 as const;
export const WORKER_AUDIO_BLOCK_SAMPLES = 1_600 as const;

export const WORKER_RUNTIME_ARTIFACT_PATHS = Object.freeze([
  'sherpa-onnx-asr.js',
  'sherpa-onnx-wasm-main-asr.data',
  'sherpa-onnx-wasm-main-asr.js',
  'sherpa-onnx-wasm-main-asr.wasm',
] as const);

export type WorkerRuntimeArtifactPath = typeof WORKER_RUNTIME_ARTIFACT_PATHS[number];

export interface WorkerRuntimeArtifact {
  readonly path: WorkerRuntimeArtifactPath;
  readonly url: string;
}

export type WorkerRequest =
  | { readonly type: 'init'; readonly artifacts: readonly WorkerRuntimeArtifact[] }
  | { readonly type: 'start'; readonly sessionId: string; readonly sampleRate: 16_000 }
  | { readonly type: 'audio'; readonly sessionId: string; readonly samples: Float32Array }
  | { readonly type: 'finish'; readonly sessionId: string }
  | { readonly type: 'cancel'; readonly sessionId: string };

export type WorkerEngineErrorCode = 'ENGINE_INIT_FAILED' | 'ENGINE_RUNTIME_ERROR';

export type WorkerResponse =
  | { readonly type: 'ready' }
  | { readonly type: 'partial'; readonly sessionId: string; readonly transcript: string }
  | { readonly type: 'final'; readonly sessionId: string; readonly transcript: string }
  | { readonly type: 'no-speech'; readonly sessionId: string }
  | {
    readonly type: 'error';
    readonly code: WorkerEngineErrorCode;
    readonly sessionId?: string;
  };

export type WorkerSessionResponse = Extract<
  WorkerResponse,
  { readonly sessionId: string }
>;

const protocolErrors = new WeakSet<object>();

export class WorkerProtocolError extends Error {
  readonly code = 'WORKER_PROTOCOL_INVALID' as const;

  constructor(message: string) {
    super(`WORKER_PROTOCOL_INVALID: ${message}`);
    this.name = 'WorkerProtocolError';
    protocolErrors.add(this);
  }
}

const invalid = (message: string): WorkerProtocolError => new WorkerProtocolError(message);
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

const exactRecord = (
  value: unknown,
  expectedKeys: readonly string[],
  label: string,
): Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid(`${label} must be a plain object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw invalid(`${label} must have a plain object prototype`);
  }
  const ownKeys = Reflect.ownKeys(value);
  if (
    ownKeys.length !== expectedKeys.length
    || ownKeys.some((key) => typeof key !== 'string' || !expectedKeys.includes(key))
  ) {
    throw invalid(`${label} must contain exactly: ${expectedKeys.join(', ')}`);
  }
  const snapshot: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of expectedKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
      throw invalid(`${label}.${key} must be an enumerable data property`);
    }
    snapshot[key] = descriptor.value;
  }
  return snapshot;
};

const sessionId = (value: unknown, label = 'sessionId'): string => {
  if (typeof value !== 'string' || !SESSION_ID_PATTERN.test(value)) {
    throw invalid(`${label} must be a non-empty safe identifier`);
  }
  return value;
};

const transcript = (value: unknown): string => {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw invalid('transcript must be a non-empty string');
  }
  return value;
};

const blobUrl = (value: unknown, label: string): string => {
  if (typeof value !== 'string') throw invalid(`${label} must be a Blob URL`);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch (urlFailure) {
    void urlFailure;
    throw invalid(`${label} must be a Blob URL`);
  }
  if (parsed.protocol !== 'blob:') throw invalid(`${label} must be a Blob URL`);
  return value;
};

const parseRuntimeArtifacts = (value: unknown): readonly WorkerRuntimeArtifact[] => {
  if (!Array.isArray(value) || value.length !== WORKER_RUNTIME_ARTIFACT_PATHS.length) {
    throw invalid('init.artifacts must contain exactly four verified runtime artifacts');
  }
  const artifacts = value.map((candidate, index): WorkerRuntimeArtifact => {
    const record = exactRecord(candidate, ['path', 'url'], `init.artifacts[${index}]`);
    const expectedPath = WORKER_RUNTIME_ARTIFACT_PATHS[index];
    if (record.path !== expectedPath) {
      throw invalid(`init.artifacts[${index}].path must equal ${expectedPath}`);
    }
    return Object.freeze({
      path: expectedPath,
      url: blobUrl(record.url, `init.artifacts[${index}].url`),
    });
  });
  return Object.freeze(artifacts);
};

const parseWorkerRequestUnsafe = (value: unknown): WorkerRequest => {
  const typeRecord = exactRecordWithKnownType(value, 'worker request');
  switch (typeRecord.type) {
    case 'init': {
      const record = exactRecord(value, ['type', 'artifacts'], 'init request');
      return Object.freeze({ type: 'init', artifacts: parseRuntimeArtifacts(record.artifacts) });
    }
    case 'start': {
      const record = exactRecord(value, ['type', 'sessionId', 'sampleRate'], 'start request');
      if (record.sampleRate !== WORKER_SAMPLE_RATE) {
        throw invalid(`start.sampleRate must equal ${WORKER_SAMPLE_RATE}`);
      }
      return Object.freeze({
        type: 'start',
        sessionId: sessionId(record.sessionId),
        sampleRate: WORKER_SAMPLE_RATE,
      });
    }
    case 'audio': {
      const record = exactRecord(value, ['type', 'sessionId', 'samples'], 'audio request');
      if (
        !(record.samples instanceof Float32Array)
        || record.samples.length !== WORKER_AUDIO_BLOCK_SAMPLES
      ) {
        throw invalid(`audio.samples must be a ${WORKER_AUDIO_BLOCK_SAMPLES}-sample Float32Array`);
      }
      if (
        typeof SharedArrayBuffer !== 'undefined'
        && record.samples.buffer instanceof SharedArrayBuffer
      ) {
        throw invalid('audio.samples must use a transferable ArrayBuffer');
      }
      for (const sample of record.samples) {
        if (!Number.isFinite(sample) || sample < -1 || sample > 1) {
          throw invalid('audio.samples must contain only finite values between -1 and 1');
        }
      }
      return Object.freeze({
        type: 'audio',
        sessionId: sessionId(record.sessionId),
        samples: record.samples,
      });
    }
    case 'finish':
    case 'cancel': {
      const record = exactRecord(value, ['type', 'sessionId'], `${typeRecord.type} request`);
      return Object.freeze({
        type: typeRecord.type,
        sessionId: sessionId(record.sessionId),
      });
    }
    default:
      throw invalid(`unknown request type: ${String(typeRecord.type)}`);
  }
};

const parseWorkerResponseUnsafe = (value: unknown): WorkerResponse => {
  const typeRecord = exactRecordWithKnownType(value, 'worker response');
  switch (typeRecord.type) {
    case 'ready':
      exactRecord(value, ['type'], 'ready response');
      return Object.freeze({ type: 'ready' });
    case 'partial':
    case 'final': {
      const record = exactRecord(
        value,
        ['type', 'sessionId', 'transcript'],
        `${typeRecord.type} response`,
      );
      return Object.freeze({
        type: typeRecord.type,
        sessionId: sessionId(record.sessionId),
        transcript: transcript(record.transcript),
      });
    }
    case 'no-speech': {
      const record = exactRecord(value, ['type', 'sessionId'], 'no-speech response');
      return Object.freeze({ type: 'no-speech', sessionId: sessionId(record.sessionId) });
    }
    case 'error': {
      const initial = exactRecordWithOptionalSessionId(value, 'error response');
      if (initial.code !== 'ENGINE_INIT_FAILED' && initial.code !== 'ENGINE_RUNTIME_ERROR') {
        throw invalid('error.code must be an approved worker engine error code');
      }
      return Object.freeze(initial.sessionId === undefined
        ? { type: 'error', code: initial.code }
        : {
          type: 'error',
          sessionId: sessionId(initial.sessionId),
          code: initial.code,
        });
    }
    default:
      throw invalid(`unknown response type: ${String(typeRecord.type)}`);
  }
};

const normalizeProtocolFailure = <Result>(parse: () => Result): Result => {
  try {
    return parse();
  } catch (cause) {
    if (typeof cause === 'object' && cause !== null && protocolErrors.has(cause)) throw cause;
    throw invalid('message could not be safely inspected');
  }
};

export const parseWorkerRequest = (value: unknown): WorkerRequest => (
  normalizeProtocolFailure(() => parseWorkerRequestUnsafe(value))
);

export const parseWorkerResponse = (value: unknown): WorkerResponse => (
  normalizeProtocolFailure(() => parseWorkerResponseUnsafe(value))
);

const exactRecordWithKnownType = (
  value: unknown,
  label: string,
): Readonly<{ type: unknown }> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid(`${label} must be a plain object`);
  }
  const descriptor = Object.getOwnPropertyDescriptor(value, 'type');
  if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
    throw invalid(`${label}.type must be an enumerable data property`);
  }
  return { type: descriptor.value };
};

const exactRecordWithOptionalSessionId = (
  value: unknown,
  label: string,
): Readonly<{
  type: 'error';
  code: unknown;
  sessionId?: unknown;
}> => {
  const hasSessionId = typeof value === 'object'
    && value !== null
    && Object.prototype.hasOwnProperty.call(value, 'sessionId');
  const record = exactRecord(
    value,
    hasSessionId ? ['type', 'sessionId', 'code'] : ['type', 'code'],
    label,
  );
  return hasSessionId
    ? { type: 'error', sessionId: record.sessionId, code: record.code }
    : { type: 'error', code: record.code };
};

export const isResponseForSession = (
  response: WorkerResponse,
  activeSessionId: string,
): boolean => !('sessionId' in response) || response.sessionId === activeSessionId;
