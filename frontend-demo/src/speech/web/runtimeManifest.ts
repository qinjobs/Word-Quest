export const SUPPORTED_RUNTIME_VERSION = '1.13.4' as const;
export const SUPPORTED_MODEL_VERSION = 'streaming-zipformer-zh-14m-int8-2023-02-23' as const;
export const SUPPORTED_RUNTIME_VARIANT = 'simd' as const;

export const EXPECTED_RUNTIME_ARTIFACT_PATHS = Object.freeze([
  'sherpa-onnx-asr.js',
  'sherpa-onnx-wasm-main-asr.data',
  'sherpa-onnx-wasm-main-asr.js',
  'sherpa-onnx-wasm-main-asr.wasm',
] as const);

const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const MANIFEST_KEYS = [
  'schemaVersion',
  'runtimeVersion',
  'modelVersion',
  'variant',
  'files',
] as const;
const FILE_KEYS = ['name', 'sizeBytes', 'sha256'] as const;

export interface RuntimeArtifact {
  readonly path: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface RuntimeManifest {
  readonly schemaVersion: 1;
  readonly runtimeVersion: typeof SUPPORTED_RUNTIME_VERSION;
  readonly modelVersion: typeof SUPPORTED_MODEL_VERSION;
  readonly variant: typeof SUPPORTED_RUNTIME_VARIANT;
  readonly artifacts: readonly RuntimeArtifact[];
}

export class RuntimeManifestError extends Error {
  readonly code = 'MODEL_INTEGRITY_FAILED' as const;

  constructor(message: string, options?: ErrorOptions) {
    super(`MODEL_INTEGRITY_FAILED: ${message}`, options);
    this.name = 'RuntimeManifestError';
  }
}

const invalid = (message: string, cause?: unknown): RuntimeManifestError => (
  new RuntimeManifestError(message, cause === undefined ? undefined : { cause })
);

type DataSnapshot = Readonly<Record<string, unknown>>;

const snapshotPlainRecord = (
  value: unknown,
  expectedKeys: readonly string[],
  label: string,
): DataSnapshot => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid(`${label} must be a plain object`);
  }

  let prototype: object | null;
  let ownKeys: readonly (string | symbol)[];
  try {
    prototype = Object.getPrototypeOf(value);
    ownKeys = Reflect.ownKeys(value);
  } catch (cause) {
    throw invalid(`could not inspect ${label}`, cause);
  }
  if (prototype !== Object.prototype && prototype !== null) {
    throw invalid(`${label} must have a plain object prototype`);
  }

  const expected = new Set(expectedKeys);
  for (const key of ownKeys) {
    if (typeof key === 'symbol') {
      throw invalid(`${label} must not contain symbol properties`);
    }
    if (!expected.has(key)) {
      throw invalid(`${label} has unknown key: ${key}`);
    }
  }
  for (const key of expectedKeys) {
    if (!ownKeys.includes(key)) {
      throw invalid(`${label} is missing key: ${key}`);
    }
  }

  const snapshot: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of expectedKeys) {
    let descriptor: PropertyDescriptor | undefined;
    try {
      descriptor = Object.getOwnPropertyDescriptor(value, key);
    } catch (cause) {
      throw invalid(`could not inspect ${label}.${key}`, cause);
    }
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
      throw invalid(`${label}.${key} must be an enumerable data property`);
    }
    snapshot[key] = descriptor.value;
  }
  return snapshot;
};

const snapshotPlainArray = (value: unknown, label: string): readonly unknown[] => {
  if (!Array.isArray(value)) {
    throw invalid(`${label} must be an array`);
  }

  let prototype: object | null;
  let ownKeys: readonly (string | symbol)[];
  let lengthDescriptor: PropertyDescriptor | undefined;
  try {
    prototype = Object.getPrototypeOf(value);
    ownKeys = Reflect.ownKeys(value);
    lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  } catch (cause) {
    throw invalid(`could not inspect ${label}`, cause);
  }
  if (prototype !== Array.prototype) {
    throw invalid(`${label} must have a plain array prototype`);
  }
  if (
    !lengthDescriptor
    || lengthDescriptor.enumerable
    || !('value' in lengthDescriptor)
    || !Number.isSafeInteger(lengthDescriptor.value)
    || (lengthDescriptor.value as number) < 0
  ) {
    throw invalid(`${label}.length must be a non-enumerable data property`);
  }

  const length = lengthDescriptor.value as number;
  const allowedKeys = new Set<PropertyKey>(['length']);
  for (let index = 0; index < length; index += 1) allowedKeys.add(String(index));
  for (const key of ownKeys) {
    if (typeof key === 'symbol') {
      throw invalid(`${label} must not contain symbol properties`);
    }
    if (!allowedKeys.has(key)) {
      throw invalid(`${label} has an unsupported property: ${key}`);
    }
  }

  const snapshot: unknown[] = new Array(length);
  for (let index = 0; index < length; index += 1) {
    const key = String(index);
    let descriptor: PropertyDescriptor | undefined;
    try {
      descriptor = Object.getOwnPropertyDescriptor(value, key);
    } catch (cause) {
      throw invalid(`could not inspect ${label}[${index}]`, cause);
    }
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
      throw invalid(`${label}[${index}] must be an enumerable data property`);
    }
    snapshot[index] = descriptor.value;
  }
  return Object.freeze(snapshot);
};

function assertSafeFileName(value: unknown, label: string): asserts value is string {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value === '.'
    || value === '..'
    || value.includes('/')
    || value.includes('\\')
    || value.includes('\0')
  ) {
    throw invalid(`${label} must be a safe file name`);
  }
}

function assertPositiveSafeInteger(value: unknown, label: string): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) {
    throw invalid(`${label} must be a positive safe integer`);
  }
}

function assertSha256(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !SHA256_PATTERN.test(value)) {
    throw invalid(`${label} must be a lowercase 64-character sha256`);
  }
}

const parseRuntimeManifestSnapshot = (value: unknown): RuntimeManifest => {
  const manifest = snapshotPlainRecord(value, MANIFEST_KEYS, 'runtime manifest');

  if (manifest.schemaVersion !== 1) {
    throw invalid('runtime manifest schemaVersion must equal 1');
  }
  if (manifest.runtimeVersion !== SUPPORTED_RUNTIME_VERSION) {
    throw invalid(`runtime manifest runtimeVersion must equal ${SUPPORTED_RUNTIME_VERSION}`);
  }
  if (manifest.modelVersion !== SUPPORTED_MODEL_VERSION) {
    throw invalid(`runtime manifest modelVersion must equal ${SUPPORTED_MODEL_VERSION}`);
  }
  if (manifest.variant !== SUPPORTED_RUNTIME_VARIANT) {
    throw invalid(`runtime manifest variant must equal ${SUPPORTED_RUNTIME_VARIANT}`);
  }
  const files = snapshotPlainArray(manifest.files, 'runtime manifest files');

  const seenNames = new Set<string>();
  const artifacts = files.map((file, index): RuntimeArtifact => {
    const label = `runtime manifest files[${index}]`;
    const fileSnapshot = snapshotPlainRecord(file, FILE_KEYS, label);
    assertSafeFileName(fileSnapshot.name, `${label}.name`);
    if (seenNames.has(fileSnapshot.name)) {
      throw invalid(`${label}.name must be unique`);
    }
    seenNames.add(fileSnapshot.name);
    assertPositiveSafeInteger(fileSnapshot.sizeBytes, `${label}.sizeBytes`);
    assertSha256(fileSnapshot.sha256, `${label}.sha256`);
    return Object.freeze({
      path: fileSnapshot.name,
      sizeBytes: fileSnapshot.sizeBytes,
      sha256: fileSnapshot.sha256,
    });
  });

  if (artifacts.length !== EXPECTED_RUNTIME_ARTIFACT_PATHS.length) {
    throw invalid('runtime manifest files must list exactly the four runtime artifacts');
  }
  const hasExactSet = [...artifacts]
    .map(({ path }) => path)
    .sort()
    .every((path, index) => path === EXPECTED_RUNTIME_ARTIFACT_PATHS[index]);
  if (!hasExactSet) {
    throw invalid('runtime manifest files must list exactly the four runtime artifacts');
  }
  if (artifacts.some(({ path }, index) => path !== EXPECTED_RUNTIME_ARTIFACT_PATHS[index])) {
    throw invalid('runtime manifest files must use the stable order');
  }

  return Object.freeze({
    schemaVersion: 1,
    runtimeVersion: SUPPORTED_RUNTIME_VERSION,
    modelVersion: SUPPORTED_MODEL_VERSION,
    variant: SUPPORTED_RUNTIME_VARIANT,
    artifacts: Object.freeze(artifacts),
  });
};

export const parseRuntimeManifest = (value: unknown): RuntimeManifest => {
  try {
    return parseRuntimeManifestSnapshot(value);
  } catch (cause) {
    if (cause instanceof RuntimeManifestError) throw cause;
    throw invalid('could not inspect runtime manifest', cause);
  }
};
