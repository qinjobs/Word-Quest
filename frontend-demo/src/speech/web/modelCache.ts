import {
  EXPECTED_RUNTIME_ARTIFACT_PATHS,
  RuntimeManifestError,
  parseRuntimeManifest,
  type RuntimeArtifact,
  type RuntimeManifest,
} from './runtimeManifest';

export const MODEL_CACHE_STAGING_PREFIX = 'word-quest-asr-staging:';
export const MODEL_CACHE_ACTIVE_PREFIX = 'word-quest-asr-active:';
export const MODEL_CACHE_BACKUP_PREFIX = 'word-quest-asr-backup:';
export const MODEL_CACHE_GLOBAL_LOCK = 'word-quest-asr-global';
export const ACTIVE_RUNTIME_METADATA_CACHE = 'word-quest-asr-metadata';
export const ACTIVE_RUNTIME_METADATA_KEY = 'https://word-quest.invalid/__asr__/active-runtime.json';

const METADATA_RESERVE_BYTES = 1024 * 1024;
const METADATA_SCHEMA_VERSION = 1;
const SHA256_ALGORITHM = 'SHA-256';
const TRANSACTION_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const METADATA_REWRITE_REQUIRED = Symbol('metadataRewriteRequired');

export type ModelCacheErrorCode =
  | 'STORAGE_QUOTA_EXCEEDED'
  | 'MODEL_DOWNLOAD_FAILED'
  | 'MODEL_INTEGRITY_FAILED'
  | 'MODEL_ACTIVATION_FAILED'
  | 'ABORTED';

export class ModelCacheError extends Error {
  constructor(
    readonly code: ModelCacheErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(`${code}: ${message}`, options);
    this.name = 'ModelCacheError';
  }
}

class DeterministicIntegrityError extends ModelCacheError {
  constructor(message: string, cause?: unknown) {
    super(
      'MODEL_INTEGRITY_FAILED',
      message,
      cause === undefined ? undefined : { cause },
    );
    this.name = 'DeterministicIntegrityError';
  }
}

class UnknownMetadataCommitStateError extends ModelCacheError {
  readonly preserveCandidateActive = true;

  constructor(primary: ModelCacheError, failures: readonly unknown[], message: string) {
    super(primary.code, message, {
      cause: new AggregateError([primary, ...failures]),
    });
    this.name = 'ModelCacheError';
  }
}

export interface BrowserCache {
  match(input: RequestInfo | URL): Promise<Response | undefined>;
  put(input: RequestInfo | URL, response: Response): Promise<void>;
  delete(input: RequestInfo | URL): Promise<boolean>;
  keys(): Promise<readonly Request[]>;
}

export interface BrowserCacheStorage {
  open(cacheName: string): Promise<BrowserCache>;
  delete(cacheName: string): Promise<boolean>;
  keys(): Promise<string[]>;
}

export type ExclusiveModelCacheLock = <T>(
  name: string,
  signal: AbortSignal | undefined,
  operation: () => Promise<T>,
) => Promise<T>;

export interface ModelCacheDependencies {
  readonly fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  readonly cacheStorage: BrowserCacheStorage;
  readonly digest: (
    algorithm: AlgorithmIdentifier,
    data: BufferSource,
  ) => Promise<ArrayBuffer>;
  readonly estimateStorage: () => Promise<StorageEstimate>;
  readonly createObjectURL: (blob: Blob) => string;
  readonly revokeObjectURL: (url: string) => void;
  readonly now: () => number;
  readonly withExclusiveLock: ExclusiveModelCacheLock;
  readonly createTransactionId: () => string;
}

export interface RuntimeArtifactUrl {
  readonly path: string;
  readonly url: string;
}

export interface VerifiedBrowserRuntime {
  readonly runtimeVersion: string;
  readonly modelVersion: string;
  readonly variant: string;
  readonly artifacts: readonly RuntimeArtifactUrl[];
  dispose(): void;
}

export type RuntimeSelfTest = (
  runtime: VerifiedBrowserRuntime,
  signal?: AbortSignal,
) => Promise<void>;

export interface InstallVerifiedBrowserRuntimeOptions {
  /** JSON decoded from runtime-manifest.json; the manifest is not one of its own artifacts. */
  readonly manifest: unknown;
  readonly baseUrl: string | URL;
  readonly selfTest: RuntimeSelfTest;
  readonly signal?: AbortSignal;
  readonly dependencies?: Partial<ModelCacheDependencies>;
}

export interface RuntimeCacheNames {
  readonly versionKey: string;
  readonly staging: string;
  readonly active: string;
}

interface ArtifactIdentity {
  readonly path: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

interface ActiveVersionRecord {
  readonly versionKey: string;
  readonly runtimeVersion: string;
  readonly modelVersion: string;
  readonly variant: string;
  readonly cacheName: string;
  readonly activatedAt: number;
  readonly baseUrl: string;
  readonly artifacts: readonly ArtifactIdentity[];
}

interface ActiveRuntimeMetadata {
  readonly schemaVersion: 1;
  readonly currentVersionKey: string;
  readonly currentCacheName: string;
  readonly versions: readonly ActiveVersionRecord[];
  readonly [METADATA_REWRITE_REQUIRED]?: true;
}

interface InstallContext {
  readonly manifest: RuntimeManifest;
  readonly baseUrl: URL;
  readonly selfTest: RuntimeSelfTest;
  readonly signal?: AbortSignal;
  readonly dependencies: ModelCacheDependencies;
}

interface VerifiedArtifactBody {
  readonly artifact: ArtifactIdentity;
  readonly bytes: ArrayBuffer;
  readonly contentType: string;
}

type CacheVerification =
  | { readonly status: 'missing' | 'corrupt' }
  | { readonly status: 'verified'; readonly bodies: readonly VerifiedArtifactBody[] };

const deferredCleanupErrors = new WeakMap<object, readonly ModelCacheError[]>();

const error = (
  code: ModelCacheErrorCode,
  message: string,
  cause?: unknown,
): ModelCacheError => new ModelCacheError(
  code,
  message,
  cause === undefined ? undefined : { cause },
);

const integrityError = (message: string, cause?: unknown): DeterministicIntegrityError => (
  new DeterministicIntegrityError(message, cause)
);

const readCause = (value: unknown): unknown => {
  if (typeof value !== 'object' || value === null) return undefined;
  try {
    return Reflect.get(value, 'cause');
  } catch {
    return undefined;
  }
};

const errorName = (value: unknown): unknown => {
  if (typeof value !== 'object' || value === null) return undefined;
  try {
    return Reflect.get(value, 'name');
  } catch {
    return undefined;
  }
};

const isAbortError = (cause: unknown): boolean => errorName(cause) === 'AbortError';

const findNestedCause = (
  cause: unknown,
  predicate: (candidate: unknown) => boolean,
): unknown => {
  const seen = new Set<unknown>();
  let candidate: unknown = cause;
  while (candidate !== undefined && candidate !== null && !seen.has(candidate)) {
    if (predicate(candidate)) return candidate;
    seen.add(candidate);
    candidate = readCause(candidate);
  }
  return undefined;
};

const throwIfAborted = (signal?: AbortSignal): void => {
  if (signal?.aborted) {
    throw error('ABORTED', 'runtime installation was aborted', signal.reason);
  }
};

const normalizeError = (
  cause: unknown,
  fallbackCode: ModelCacheErrorCode,
  message: string,
  signal?: AbortSignal,
): ModelCacheError => {
  const abortCause = findNestedCause(cause, isAbortError);
  if (signal?.aborted || abortCause !== undefined) {
    if (cause instanceof ModelCacheError && cause.code === 'ABORTED') return cause;
    return error(
      'ABORTED',
      'runtime installation was aborted',
      abortCause ?? signal?.reason ?? cause,
    );
  }
  if (cause instanceof ModelCacheError) return cause;
  return error(fallbackCode, message, cause);
};

const normalizeCacheStorageError = (
  cause: unknown,
  action: string,
  signal?: AbortSignal,
): ModelCacheError => {
  if (signal?.aborted || findNestedCause(cause, isAbortError) !== undefined) {
    return normalizeError(cause, 'MODEL_ACTIVATION_FAILED', `CacheStorage ${action} failed`, signal);
  }
  const quotaCause = findNestedCause(cause, (candidate) => errorName(candidate) === 'QuotaExceededError');
  if (quotaCause !== undefined) {
    return error('STORAGE_QUOTA_EXCEEDED', `CacheStorage ${action} exceeded quota`, quotaCause);
  }
  return cause instanceof ModelCacheError
    ? cause
    : error('MODEL_ACTIVATION_FAILED', `CacheStorage ${action} failed`, cause);
};

const openCache = async (
  dependencies: ModelCacheDependencies,
  cacheName: string,
): Promise<BrowserCache> => {
  try {
    return await dependencies.cacheStorage.open(cacheName);
  } catch (cause) {
    throw normalizeCacheStorageError(cause, `open for ${cacheName}`);
  }
};

const deleteCache = async (
  dependencies: ModelCacheDependencies,
  cacheName: string,
): Promise<boolean> => {
  try {
    return await dependencies.cacheStorage.delete(cacheName);
  } catch (cause) {
    throw normalizeCacheStorageError(cause, `delete for ${cacheName}`);
  }
};

const listCacheNames = async (
  dependencies: ModelCacheDependencies,
): Promise<string[]> => {
  try {
    return await dependencies.cacheStorage.keys();
  } catch (cause) {
    throw normalizeCacheStorageError(cause, 'keys');
  }
};

const listCacheEntries = async (
  cache: BrowserCache,
  label: string,
): Promise<readonly Request[]> => {
  try {
    return await cache.keys();
  } catch (cause) {
    throw normalizeCacheStorageError(cause, `entry keys for ${label}`);
  }
};

const matchCacheEntry = async (
  cache: BrowserCache,
  input: RequestInfo | URL,
  label: string,
): Promise<Response | undefined> => {
  try {
    return await cache.match(input);
  } catch (cause) {
    throw normalizeCacheStorageError(cause, `match for ${label}`);
  }
};

const putCacheEntry = async (
  cache: BrowserCache,
  input: RequestInfo | URL,
  response: Response,
  label: string,
  signal?: AbortSignal,
): Promise<void> => {
  try {
    await cache.put(input, response);
  } catch (cause) {
    throw normalizeCacheStorageError(cause, `put for ${label}`, signal);
  }
};

const deleteCacheEntry = async (
  cache: BrowserCache,
  input: RequestInfo | URL,
  label: string,
): Promise<boolean> => {
  try {
    return await cache.delete(input);
  } catch (cause) {
    throw normalizeCacheStorageError(cause, `entry delete for ${label}`);
  }
};

/** Diagnostics for best-effort post-commit cleanup; correctness never depends on this map. */
export const getDeferredModelCacheCleanupErrors = (
  cacheStorage: BrowserCacheStorage,
): readonly ModelCacheError[] => deferredCleanupErrors.get(cacheStorage) ?? [];

interface LockManagerLike {
  request<T>(
    name: string,
    options: { mode: 'exclusive'; signal?: AbortSignal },
    callback: () => Promise<T>,
  ): Promise<T>;
}

const defaultExclusiveLock = (): ExclusiveModelCacheLock | undefined => {
  const navigatorWithLocks = globalThis.navigator as (Navigator & { locks?: LockManagerLike }) | undefined;
  const lockManager = navigatorWithLocks?.locks;
  if (!lockManager?.request) return undefined;
  return <T>(name: string, signal: AbortSignal | undefined, operation: () => Promise<T>) => (
    lockManager.request(name, signal === undefined
      ? { mode: 'exclusive' }
      : { mode: 'exclusive', signal }, operation)
  );
};

const defaultTransactionId = (): string => {
  const randomUUID = globalThis.crypto?.randomUUID?.bind(globalThis.crypto);
  if (randomUUID) return randomUUID();
  const getRandomValues = globalThis.crypto?.getRandomValues?.bind(globalThis.crypto);
  if (!getRandomValues) {
    throw error('MODEL_ACTIVATION_FAILED', 'secure transaction ID generation is unavailable');
  }
  const bytes = getRandomValues(new Uint8Array(16));
  return [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
};

const resolveDependencies = (
  overrides: Partial<ModelCacheDependencies> | undefined,
): ModelCacheDependencies => {
  const fetchImplementation = overrides?.fetch ?? globalThis.fetch?.bind(globalThis);
  const cacheStorage = overrides?.cacheStorage ?? globalThis.caches;
  const digest = overrides?.digest
    ?? globalThis.crypto?.subtle?.digest.bind(globalThis.crypto.subtle);
  const estimateStorage = overrides?.estimateStorage
    ?? globalThis.navigator?.storage?.estimate.bind(globalThis.navigator.storage);
  const createObjectURL = overrides?.createObjectURL ?? URL.createObjectURL?.bind(URL);
  const revokeObjectURL = overrides?.revokeObjectURL ?? URL.revokeObjectURL?.bind(URL);
  const withExclusiveLock = overrides?.withExclusiveLock ?? defaultExclusiveLock();

  if (
    !fetchImplementation
    || !cacheStorage
    || !digest
    || !estimateStorage
    || !createObjectURL
    || !revokeObjectURL
    || !withExclusiveLock
  ) {
    throw error(
      'MODEL_ACTIVATION_FAILED',
      'required browser runtime storage or locking APIs are unavailable',
    );
  }

  return {
    fetch: fetchImplementation,
    cacheStorage,
    digest,
    estimateStorage,
    createObjectURL,
    revokeObjectURL,
    now: overrides?.now ?? Date.now,
    withExclusiveLock,
    createTransactionId: overrides?.createTransactionId ?? defaultTransactionId,
  };
};

const normalizeBaseUrl = (value: string | URL): URL => {
  let parsed: URL;
  try {
    parsed = new URL(value.toString());
  } catch (cause) {
    throw error('MODEL_INTEGRITY_FAILED', 'runtime base URL must be absolute', cause);
  }
  if (
    (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
    || parsed.username.length > 0
    || parsed.password.length > 0
    || parsed.search.length > 0
    || parsed.hash.length > 0
  ) {
    throw error(
      'MODEL_INTEGRITY_FAILED',
      'runtime base URL must be an HTTP(S) URL without credentials, query, or fragment',
    );
  }
  if (!parsed.pathname.endsWith('/')) parsed.pathname = `${parsed.pathname}/`;
  return parsed;
};

const safeArtifactPath = (path: string): boolean => (
  path.length > 0
  && path !== '.'
  && path !== '..'
  && !path.includes('/')
  && !path.includes('\\')
  && !path.includes('\0')
);

const artifactUrlFromIdentity = (baseUrl: URL, artifact: ArtifactIdentity): string => {
  const encodedPath = encodeURIComponent(artifact.path);
  const url = new URL(encodedPath, baseUrl);
  if (
    url.origin !== baseUrl.origin
    || url.pathname !== `${baseUrl.pathname}${encodedPath}`
    || url.search.length > 0
    || url.hash.length > 0
  ) {
    throw integrityError(`artifact path escapes runtime base URL: ${artifact.path}`);
  }
  return url.href;
};

const versionKeyForManifest = (manifest: RuntimeManifest): string => (
  `${manifest.runtimeVersion}:${manifest.modelVersion}:${manifest.variant}`
);

export const cacheNamesForManifest = (
  manifest: RuntimeManifest,
  transactionId: string,
): RuntimeCacheNames => {
  if (typeof transactionId !== 'string' || !TRANSACTION_ID_PATTERN.test(transactionId)) {
    throw error('MODEL_ACTIVATION_FAILED', 'transaction ID is invalid');
  }
  const versionKey = versionKeyForManifest(manifest);
  return Object.freeze({
    versionKey,
    staging: `${MODEL_CACHE_STAGING_PREFIX}${versionKey}:${transactionId}`,
    active: `${MODEL_CACHE_ACTIVE_PREFIX}${versionKey}:${transactionId}`,
  });
};

export const requiredTemporaryStorageBytes = (manifest: RuntimeManifest): number => {
  const totalSize = manifest.artifacts.reduce((total, artifact) => {
    const next = total + artifact.sizeBytes;
    if (!Number.isSafeInteger(next)) {
      throw error('STORAGE_QUOTA_EXCEEDED', 'runtime artifact total exceeds safe storage accounting');
    }
    return next;
  }, 0);
  const required = (totalSize * 2) + METADATA_RESERVE_BYTES;
  if (!Number.isSafeInteger(required)) {
    throw error('STORAGE_QUOTA_EXCEEDED', 'runtime transaction exceeds safe storage accounting');
  }
  return required;
};

const verifyQuota = async (context: InstallContext): Promise<void> => {
  const required = requiredTemporaryStorageBytes(context.manifest);
  let estimate: StorageEstimate;
  try {
    estimate = await context.dependencies.estimateStorage();
  } catch (cause) {
    throw error('STORAGE_QUOTA_EXCEEDED', 'storage quota could not be estimated', cause);
  }
  throwIfAborted(context.signal);
  const usage = estimate.usage ?? 0;
  const quota = estimate.quota;
  if (
    !Number.isSafeInteger(usage)
    || (usage as number) < 0
    || !Number.isSafeInteger(quota)
    || (quota as number) < 0
    || ((quota as number) - (usage as number)) < required
  ) {
    throw error(
      'STORAGE_QUOTA_EXCEEDED',
      `runtime transaction requires ${required} bytes of available storage`,
    );
  }
};

const bytesToHex = (buffer: ArrayBuffer): string => [...new Uint8Array(buffer)]
  .map((value) => value.toString(16).padStart(2, '0'))
  .join('');

const assertContentLength = (response: Response, artifact: ArtifactIdentity): void => {
  const contentEncoding = response.headers.get('Content-Encoding')?.trim().toLowerCase();
  if (contentEncoding === 'gzip' || contentEncoding === 'br') return;
  if (contentEncoding && contentEncoding !== 'identity') {
    throw integrityError(`unsupported Content-Encoding for ${artifact.path}`);
  }
  const contentLength = response.headers.get('Content-Length');
  if (contentLength === null) return;
  if (!/^\d+$/.test(contentLength)) {
    throw integrityError(`invalid Content-Length for ${artifact.path}`);
  }
  const parsed = Number(contentLength);
  if (!Number.isSafeInteger(parsed) || parsed !== artifact.sizeBytes) {
    throw integrityError(`Content-Length mismatch for ${artifact.path}`);
  }
};

const readBoundedBody = async (
  response: Response,
  artifact: ArtifactIdentity,
  failureCode: 'MODEL_DOWNLOAD_FAILED' | 'MODEL_ACTIVATION_FAILED',
  signal?: AbortSignal,
): Promise<ArrayBuffer> => {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    reader = response.body?.getReader();
  } catch (cause) {
    throw normalizeError(cause, failureCode, `could not read ${artifact.path}`, signal);
  }
  if (!reader) throw integrityError(`size mismatch for ${artifact.path}`);
  const bytes = new Uint8Array(artifact.sizeBytes);
  let offset = 0;
  let cancelPromise: Promise<unknown> | undefined;
  const cancelReader = (reason?: unknown): void => {
    if (!cancelPromise) cancelPromise = reader.cancel(reason).catch(() => undefined);
  };
  const onAbort = (): void => cancelReader(signal?.reason);
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    throwIfAborted(signal);
    while (true) {
      let result: ReadableStreamReadResult<Uint8Array>;
      try {
        result = await reader.read();
      } catch (cause) {
        throw normalizeError(cause, failureCode, `could not read ${artifact.path}`, signal);
      }
      throwIfAborted(signal);
      if (result.done) break;
      const chunk = result.value;
      if (!(chunk instanceof Uint8Array)) {
        throw error(failureCode, `invalid byte stream for ${artifact.path}`);
      }
      const remaining = artifact.sizeBytes - offset;
      if (chunk.byteLength > remaining) {
        if (remaining > 0) bytes.set(chunk.subarray(0, remaining), offset);
        cancelReader(integrityError(`size mismatch for ${artifact.path}`));
        await cancelPromise;
        throw integrityError(`size mismatch for ${artifact.path}`);
      }
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    if (offset !== artifact.sizeBytes) {
      throw integrityError(`size mismatch for ${artifact.path}`);
    }
    return bytes.buffer;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
};

const verifyResponse = async (
  response: Response,
  artifact: ArtifactIdentity,
  dependencies: ModelCacheDependencies,
  failureCode: 'MODEL_DOWNLOAD_FAILED' | 'MODEL_ACTIVATION_FAILED',
  signal?: AbortSignal,
): Promise<VerifiedArtifactBody> => {
  throwIfAborted(signal);
  assertContentLength(response, artifact);
  const bytes = await readBoundedBody(response, artifact, failureCode, signal);
  let digest: ArrayBuffer;
  try {
    digest = await dependencies.digest(SHA256_ALGORITHM, bytes);
  } catch (cause) {
    throw normalizeError(
      cause,
      'MODEL_INTEGRITY_FAILED',
      `could not hash ${artifact.path}`,
      signal,
    );
  }
  throwIfAborted(signal);
  if (bytesToHex(digest) !== artifact.sha256) {
    throw integrityError(`sha256 mismatch for ${artifact.path}`);
  }
  return {
    artifact,
    bytes,
    contentType: response.headers.get('Content-Type') ?? 'application/octet-stream',
  };
};

const verifiedResponse = (body: VerifiedArtifactBody): Response => new Response(body.bytes.slice(0), {
  headers: {
    'Content-Length': String(body.bytes.byteLength),
    'Content-Type': body.contentType,
    'Content-Encoding': 'identity',
  },
});

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

const hasExactKeys = (value: Record<string, unknown>, expected: readonly string[]): boolean => {
  const keys = Object.keys(value);
  return keys.length === expected.length && keys.every((key) => expected.includes(key));
};

const isArtifactIdentity = (value: unknown): value is ArtifactIdentity => (
  isRecord(value)
  && hasExactKeys(value, ['path', 'sizeBytes', 'sha256'])
  && typeof value.path === 'string'
  && safeArtifactPath(value.path)
  && Number.isSafeInteger(value.sizeBytes)
  && (value.sizeBytes as number) > 0
  && typeof value.sha256 === 'string'
  && /^[0-9a-f]{64}$/.test(value.sha256)
);

const isMetadataRecord = (value: unknown): value is ActiveVersionRecord => {
  if (!isRecord(value) || !hasExactKeys(value, [
    'versionKey',
    'runtimeVersion',
    'modelVersion',
    'variant',
    'cacheName',
    'activatedAt',
    'baseUrl',
    'artifacts',
  ])) return false;
  if (
    typeof value.versionKey !== 'string'
    || typeof value.runtimeVersion !== 'string'
    || typeof value.modelVersion !== 'string'
    || typeof value.variant !== 'string'
    || typeof value.cacheName !== 'string'
    || !Number.isSafeInteger(value.activatedAt)
    || (value.activatedAt as number) < 0
    || typeof value.baseUrl !== 'string'
    || !Array.isArray(value.artifacts)
    || value.artifacts.length !== EXPECTED_RUNTIME_ARTIFACT_PATHS.length
    || !value.artifacts.every(isArtifactIdentity)
    || value.artifacts.some(
      (artifact, index) => artifact.path !== EXPECTED_RUNTIME_ARTIFACT_PATHS[index],
    )
  ) return false;
  const expectedVersionKey = `${value.runtimeVersion}:${value.modelVersion}:${value.variant}`;
  const cacheNamePrefix = `${MODEL_CACHE_ACTIVE_PREFIX}${expectedVersionKey}:`;
  if (
    value.versionKey !== expectedVersionKey
    || !value.cacheName.startsWith(cacheNamePrefix)
    || !TRANSACTION_ID_PATTERN.test(value.cacheName.slice(cacheNamePrefix.length))
  ) return false;
  try {
    if (normalizeBaseUrl(value.baseUrl).href !== value.baseUrl) return false;
  } catch {
    return false;
  }
  const paths = new Set(value.artifacts.map((artifact) => artifact.path));
  return paths.size === value.artifacts.length;
};

const cloneMetadataRecord = (record: ActiveVersionRecord): ActiveVersionRecord => ({
  ...record,
  artifacts: record.artifacts.map((artifact) => ({ ...artifact })),
});

const parseMetadata = (value: unknown): ActiveRuntimeMetadata | undefined => {
  if (!isRecord(value) || !hasExactKeys(value, [
    'schemaVersion',
    'currentVersionKey',
    'currentCacheName',
    'versions',
  ])) return undefined;
  if (
    value.schemaVersion !== METADATA_SCHEMA_VERSION
    || typeof value.currentVersionKey !== 'string'
    || typeof value.currentCacheName !== 'string'
    || !Array.isArray(value.versions)
  ) return undefined;

  const rawCurrentCandidates = value.versions.filter((candidate) => (
    isRecord(candidate) && candidate.cacheName === value.currentCacheName
  ));
  if (rawCurrentCandidates.length !== 1) return undefined;
  const rawCurrent = rawCurrentCandidates[0];
  if (
    !isMetadataRecord(rawCurrent)
    || rawCurrent.versionKey !== value.currentVersionKey
  ) return undefined;

  const seenCacheNames = new Set<string>([rawCurrent.cacheName]);
  const recentCandidates: ActiveVersionRecord[] = [];
  const sortedCandidates = value.versions
    .map((candidate, originalIndex) => ({ candidate, originalIndex }))
    .filter((entry): entry is { candidate: ActiveVersionRecord; originalIndex: number } => (
      entry.candidate !== rawCurrent && isMetadataRecord(entry.candidate)
    ))
    .sort((left, right) => (
      (right.candidate.activatedAt - left.candidate.activatedAt)
      || (left.originalIndex - right.originalIndex)
    ));
  for (const { candidate } of sortedCandidates) {
    if (
      candidate.versionKey === rawCurrent.versionKey
      || seenCacheNames.has(candidate.cacheName)
    ) continue;
    seenCacheNames.add(candidate.cacheName);
    recentCandidates.push(cloneMetadataRecord(candidate));
  }
  const current = cloneMetadataRecord(rawCurrent);
  const versions = [...recentCandidates, current];
  if (
    current.cacheName !== value.currentCacheName
    || current.versionKey !== value.currentVersionKey
  ) return undefined;
  const metadata: ActiveRuntimeMetadata = {
    schemaVersion: 1,
    currentVersionKey: value.currentVersionKey,
    currentCacheName: value.currentCacheName,
    versions,
  };
  if (versions.length > 2 || JSON.stringify(metadata) !== JSON.stringify(value)) {
    Object.defineProperty(metadata, METADATA_REWRITE_REQUIRED, { value: true });
  }
  return metadata;
};

const loadMetadata = async (
  dependencies: ModelCacheDependencies,
): Promise<ActiveRuntimeMetadata | undefined> => {
  const cache = await openCache(dependencies, ACTIVE_RUNTIME_METADATA_CACHE);
  const response = await matchCacheEntry(cache, ACTIVE_RUNTIME_METADATA_KEY, 'active runtime metadata');
  if (!response) return undefined;
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    await deleteCacheEntry(cache, ACTIVE_RUNTIME_METADATA_KEY, 'invalid active runtime metadata');
    return undefined;
  }
  const metadata = parseMetadata(value);
  if (!metadata) {
    await deleteCacheEntry(cache, ACTIVE_RUNTIME_METADATA_KEY, 'invalid active runtime metadata');
  }
  return metadata;
};

const currentRecord = (metadata: ActiveRuntimeMetadata | undefined): ActiveVersionRecord | undefined => (
  metadata?.versions.find((record) => record.cacheName === metadata.currentCacheName)
);

const recordMatchesContext = (record: ActiveVersionRecord, context: InstallContext): boolean => (
  record.versionKey === versionKeyForManifest(context.manifest)
  && record.runtimeVersion === context.manifest.runtimeVersion
  && record.modelVersion === context.manifest.modelVersion
  && record.variant === context.manifest.variant
  && record.baseUrl === context.baseUrl.href
  && record.artifacts.length === context.manifest.artifacts.length
  && record.artifacts.every((artifact, index) => {
    const expected = context.manifest.artifacts[index];
    return artifact.path === expected?.path
      && artifact.sizeBytes === expected.sizeBytes
      && artifact.sha256 === expected.sha256;
  })
);

const verifyRecordCache = async (
  record: ActiveVersionRecord,
  dependencies: ModelCacheDependencies,
  signal?: AbortSignal,
): Promise<CacheVerification> => {
  const cache = await openCache(dependencies, record.cacheName);
  const baseUrl = normalizeBaseUrl(record.baseUrl);
  const expectedUrls = record.artifacts.map((artifact) => artifactUrlFromIdentity(baseUrl, artifact));
  const requests = await listCacheEntries(cache, record.cacheName);
  const actualUrls = requests.map((request) => request.url);
  if (actualUrls.length === 0) return { status: 'missing' };
  if (
    actualUrls.length !== expectedUrls.length
    || new Set(actualUrls).size !== actualUrls.length
    || actualUrls.some((url) => !expectedUrls.includes(url))
  ) {
    return { status: 'corrupt' };
  }

  const bodies: VerifiedArtifactBody[] = [];
  try {
    for (let index = 0; index < record.artifacts.length; index += 1) {
      throwIfAborted(signal);
      const artifact = record.artifacts[index]!;
      const url = expectedUrls[index]!;
      const response = await matchCacheEntry(cache, url, `active artifact ${artifact.path}`);
      if (!response) return { status: 'missing' };
      bodies.push(await verifyResponse(
        response,
        artifact,
        dependencies,
        'MODEL_ACTIVATION_FAILED',
        signal,
      ));
    }
  } catch (cause) {
    if (cause instanceof DeterministicIntegrityError) return { status: 'corrupt' };
    throw cause;
  }
  return { status: 'verified', bodies };
};

const createRuntimeFromBodies = (
  record: ActiveVersionRecord,
  bodies: readonly VerifiedArtifactBody[],
  dependencies: ModelCacheDependencies,
  signal?: AbortSignal,
): VerifiedBrowserRuntime => {
  const artifacts: RuntimeArtifactUrl[] = [];
  const createdUrls: string[] = [];
  try {
    for (const body of bodies) {
      throwIfAborted(signal);
      const url = dependencies.createObjectURL(new Blob(
        [body.bytes],
        { type: body.contentType },
      ));
      createdUrls.push(url);
      artifacts.push(Object.freeze({ path: body.artifact.path, url }));
    }
    throwIfAborted(signal);
  } catch (cause) {
    for (const url of createdUrls) dependencies.revokeObjectURL(url);
    throw normalizeError(
      cause,
      'MODEL_ACTIVATION_FAILED',
      'could not create runtime Blob URLs',
      signal,
    );
  }

  let disposed = false;
  return Object.freeze({
    runtimeVersion: record.runtimeVersion,
    modelVersion: record.modelVersion,
    variant: record.variant,
    artifacts: Object.freeze(artifacts),
    dispose: (): void => {
      if (disposed) return;
      disposed = true;
      for (const url of createdUrls) dependencies.revokeObjectURL(url);
    },
  });
};

const runSelfTest = async (
  context: InstallContext,
  runtime: VerifiedBrowserRuntime,
): Promise<void> => {
  try {
    await context.selfTest(runtime, context.signal);
    throwIfAborted(context.signal);
  } catch (cause) {
    throw normalizeError(cause, 'MODEL_ACTIVATION_FAILED', 'runtime selfTest failed', context.signal);
  }
};

const downloadToStaging = async (
  context: InstallContext,
  staging: BrowserCache,
): Promise<void> => {
  for (const artifact of context.manifest.artifacts) {
    throwIfAborted(context.signal);
    const url = artifactUrlFromIdentity(context.baseUrl, artifact);
    let response: Response;
    try {
      response = await context.dependencies.fetch(url, {
        signal: context.signal,
        cache: 'no-store',
        credentials: 'same-origin',
      });
    } catch (cause) {
      throw normalizeError(cause, 'MODEL_DOWNLOAD_FAILED', `download failed for ${artifact.path}`, context.signal);
    }
    throwIfAborted(context.signal);
    if (!response.ok) {
      throw error(
        'MODEL_DOWNLOAD_FAILED',
        `download failed for ${artifact.path}`,
        new Error(`HTTP ${response.status}`),
      );
    }
    const verified = await verifyResponse(
      response,
      artifact,
      context.dependencies,
      'MODEL_DOWNLOAD_FAILED',
      context.signal,
    );
    await putCacheEntry(staging, url, verifiedResponse(verified), `staged artifact ${artifact.path}`, context.signal);
    throwIfAborted(context.signal);
  }
};

const copyStagingToActive = async (
  context: InstallContext,
  staging: BrowserCache,
  active: BrowserCache,
): Promise<void> => {
  for (const artifact of context.manifest.artifacts) {
    throwIfAborted(context.signal);
    const url = artifactUrlFromIdentity(context.baseUrl, artifact);
    const response = await matchCacheEntry(staging, url, `staged artifact ${artifact.path}`);
    if (!response) {
      throw error('MODEL_ACTIVATION_FAILED', `staged artifact is missing: ${artifact.path}`);
    }
    const verified = await verifyResponse(
      response,
      artifact,
      context.dependencies,
      'MODEL_ACTIVATION_FAILED',
      context.signal,
    );
    await putCacheEntry(active, url, verifiedResponse(verified), `active artifact ${artifact.path}`, context.signal);
  }
};

const createRecord = (
  context: InstallContext,
  names: RuntimeCacheNames,
): ActiveVersionRecord => {
  const activatedAt = context.dependencies.now();
  if (!Number.isSafeInteger(activatedAt) || activatedAt < 0) {
    throw error('MODEL_ACTIVATION_FAILED', 'activation timestamp must be a nonnegative safe integer');
  }
  return {
    versionKey: names.versionKey,
    runtimeVersion: context.manifest.runtimeVersion,
    modelVersion: context.manifest.modelVersion,
    variant: context.manifest.variant,
    cacheName: names.active,
    activatedAt,
    baseUrl: context.baseUrl.href,
    artifacts: context.manifest.artifacts.map((artifact) => ({
      path: artifact.path,
      sizeBytes: artifact.sizeBytes,
      sha256: artifact.sha256,
    })),
  };
};

const metadataFor = (
  current: ActiveVersionRecord,
  recent?: ActiveVersionRecord,
): ActiveRuntimeMetadata => ({
  schemaVersion: 1,
  currentVersionKey: current.versionKey,
  currentCacheName: current.cacheName,
  versions: recent ? [recent, current] : [current],
});

const writeMetadata = async (
  dependencies: ModelCacheDependencies,
  metadata: ActiveRuntimeMetadata,
  signal?: AbortSignal,
): Promise<void> => {
  const cache = await openCache(dependencies, ACTIVE_RUNTIME_METADATA_CACHE);
  await putCacheEntry(
    cache,
    ACTIVE_RUNTIME_METADATA_KEY,
    new Response(JSON.stringify(metadata), { headers: { 'Content-Type': 'application/json' } }),
    'active runtime metadata',
    signal,
  );
};

const restorePreviousMetadata = async (
  dependencies: ModelCacheDependencies,
  previousMetadata: ActiveRuntimeMetadata | undefined,
): Promise<void> => {
  if (previousMetadata) {
    const previousCurrent = currentRecord(previousMetadata);
    const safePreviousMetadata = previousMetadata.versions.length > 2 && previousCurrent
      ? metadataFor(previousCurrent)
      : previousMetadata;
    await writeMetadata(dependencies, safePreviousMetadata);
    return;
  }
  const cache = await openCache(dependencies, ACTIVE_RUNTIME_METADATA_CACHE);
  await deleteCacheEntry(cache, ACTIVE_RUNTIME_METADATA_KEY, 'aborted active runtime metadata');
};

const withRollbackFailures = (
  primary: ModelCacheError,
  failures: readonly unknown[],
  message: string,
): ModelCacheError => failures.length === 0
  ? primary
  : new ModelCacheError(primary.code, message, {
    cause: new AggregateError([primary, ...failures]),
  });

const commitMetadataWithCompensation = async (
  context: InstallContext,
  metadata: ActiveRuntimeMetadata,
  previousMetadata: ActiveRuntimeMetadata | undefined,
): Promise<void> => {
  try {
    await writeMetadata(context.dependencies, metadata, context.signal);
    throwIfAborted(context.signal);
  } catch (cause) {
    const primary = normalizeError(
      cause,
      'MODEL_ACTIVATION_FAILED',
      'runtime metadata commit failed',
      context.signal,
    );
    const restorationFailures: unknown[] = [];
    try {
      await restorePreviousMetadata(context.dependencies, previousMetadata);
    } catch (restorationCause) {
      restorationFailures.push(normalizeCacheStorageError(
        restorationCause,
        'metadata commit compensation',
      ));
    }
    if (restorationFailures.length > 0) {
      throw new UnknownMetadataCommitStateError(
        primary,
        restorationFailures,
        primary.code === 'ABORTED'
          ? 'runtime abort marker restoration was incomplete'
          : 'runtime marker restoration was incomplete',
      );
    }
    throw primary;
  }
};

const cleanupTransaction = async (
  dependencies: ModelCacheDependencies,
  names: readonly string[],
): Promise<unknown[]> => {
  const results = await Promise.allSettled(names.map((name) => deleteCache(dependencies, name)));
  return results
    .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
    .map((result) => result.reason);
};

const cleanupAbandonedTransactionCaches = async (
  dependencies: ModelCacheDependencies,
): Promise<readonly ModelCacheError[]> => {
  const failures: ModelCacheError[] = [];
  let names: string[] = [];
  try {
    names = await listCacheNames(dependencies);
  } catch (cause) {
    failures.push(normalizeCacheStorageError(cause, 'abandoned transaction listing'));
  }
  for (const name of names) {
    if (name.startsWith(MODEL_CACHE_STAGING_PREFIX) || name.startsWith(MODEL_CACHE_BACKUP_PREFIX)) {
      try {
        await deleteCache(dependencies, name);
      } catch (cause) {
        failures.push(normalizeCacheStorageError(cause, `abandoned transaction delete for ${name}`));
      }
    }
  }
  if (failures.length > 0) {
    deferredCleanupErrors.set(dependencies.cacheStorage, Object.freeze(failures));
  }
  return failures;
};

const runMaintenance = async (
  dependencies: ModelCacheDependencies,
  retainedActiveNames: ReadonlySet<string>,
  priorFailures: readonly ModelCacheError[] = [],
): Promise<void> => {
  const failures: ModelCacheError[] = [...priorFailures];
  let names: string[] = [];
  try {
    names = await listCacheNames(dependencies);
  } catch (cause) {
    failures.push(normalizeCacheStorageError(cause, 'maintenance listing'));
  }
  for (const name of names) {
    const shouldDelete = name.startsWith(MODEL_CACHE_STAGING_PREFIX)
      || name.startsWith(MODEL_CACHE_BACKUP_PREFIX)
      || (name.startsWith(MODEL_CACHE_ACTIVE_PREFIX) && !retainedActiveNames.has(name));
    if (!shouldDelete) continue;
    try {
      await deleteCache(dependencies, name);
    } catch (cause) {
      failures.push(normalizeCacheStorageError(cause, `maintenance delete for ${name}`));
    }
  }
  if (failures.length > 0) {
    deferredCleanupErrors.set(dependencies.cacheStorage, Object.freeze(failures));
  } else {
    deferredCleanupErrors.delete(dependencies.cacheStorage);
  }
};

const findVerifiedRecent = async (
  context: InstallContext,
  metadata: ActiveRuntimeMetadata | undefined,
  excluded: ActiveVersionRecord,
): Promise<ActiveVersionRecord | undefined> => {
  const candidates = (metadata?.versions ?? [])
    .map((record, originalIndex) => ({ record, originalIndex }))
    .filter(({ record }) => (
      record.cacheName !== excluded.cacheName && record.versionKey !== excluded.versionKey
    ))
    .sort((left, right) => (
      (right.record.activatedAt - left.record.activatedAt)
      || (left.originalIndex - right.originalIndex)
    ));
  for (const { record: candidate } of candidates) {
    const verification = await verifyRecordCache(candidate, context.dependencies, context.signal);
    if (verification.status === 'verified') return candidate;
  }
  return undefined;
};

const retainedNames = (metadata: ActiveRuntimeMetadata): Set<string> => (
  new Set(metadata.versions.map((record) => record.cacheName))
);

const installFromVerifiedCache = async (
  context: InstallContext,
  previousMetadata: ActiveRuntimeMetadata,
  record: ActiveVersionRecord,
  bodies: readonly VerifiedArtifactBody[],
  priorCleanupFailures: readonly ModelCacheError[],
): Promise<VerifiedBrowserRuntime> => {
  const selfTestRuntime = createRuntimeFromBodies(
    record,
    bodies,
    context.dependencies,
    context.signal,
  );
  try {
    await runSelfTest(context, selfTestRuntime);
  } finally {
    selfTestRuntime.dispose();
  }
  try {
    const recent = await findVerifiedRecent(context, previousMetadata, record);
    const compacted = metadataFor(record, recent);
    if (
      previousMetadata[METADATA_REWRITE_REQUIRED]
      || JSON.stringify(compacted) !== JSON.stringify(previousMetadata)
    ) {
      await commitMetadataWithCompensation(context, compacted, previousMetadata);
    }
    await runMaintenance(
      context.dependencies,
      retainedNames(compacted),
      priorCleanupFailures,
    );
    return createRuntimeFromBodies(record, bodies, context.dependencies, context.signal);
  } catch (cause) {
    throw normalizeError(
      cause,
      'MODEL_ACTIVATION_FAILED',
      'cached runtime activation failed',
      context.signal,
    );
  }
};

const installFresh = async (
  context: InstallContext,
  previousMetadata: ActiveRuntimeMetadata | undefined,
  priorCleanupFailures: readonly ModelCacheError[],
): Promise<VerifiedBrowserRuntime> => {
  await verifyQuota(context);
  let transactionId: string;
  try {
    transactionId = context.dependencies.createTransactionId();
  } catch (cause) {
    throw normalizeError(cause, 'MODEL_ACTIVATION_FAILED', 'transaction ID creation failed', context.signal);
  }
  const names = cacheNamesForManifest(context.manifest, transactionId);
  const existingNames = await listCacheNames(context.dependencies);
  if (existingNames.includes(names.staging) || existingNames.includes(names.active)) {
    throw error('MODEL_ACTIVATION_FAILED', 'transaction cache name collision');
  }

  let committed = false;
  let returnedRuntime: VerifiedBrowserRuntime | undefined;
  try {
    const staging = await openCache(context.dependencies, names.staging);
    await downloadToStaging(context, staging);
    const active = await openCache(context.dependencies, names.active);
    await copyStagingToActive(context, staging, active);
    const record = createRecord(context, names);
    const activeVerification = await verifyRecordCache(record, context.dependencies, context.signal);
    if (activeVerification.status !== 'verified') {
      throw error('MODEL_ACTIVATION_FAILED', 'new active generation could not be verified');
    }

    const selfTestRuntime = createRuntimeFromBodies(
      record,
      activeVerification.bodies,
      context.dependencies,
      context.signal,
    );
    try {
      await runSelfTest(context, selfTestRuntime);
    } finally {
      selfTestRuntime.dispose();
    }
    throwIfAborted(context.signal);

    returnedRuntime = createRuntimeFromBodies(
      record,
      activeVerification.bodies,
      context.dependencies,
      context.signal,
    );
    const recent = await findVerifiedRecent(context, previousMetadata, record);
    const nextMetadata = metadataFor(record, recent);
    await commitMetadataWithCompensation(context, nextMetadata, previousMetadata);
    committed = true;
    await runMaintenance(
      context.dependencies,
      retainedNames(nextMetadata),
      priorCleanupFailures,
    );
    return returnedRuntime;
  } catch (cause) {
    returnedRuntime?.dispose();
    if (committed) throw cause;
    const preserveCandidateActive = cause instanceof UnknownMetadataCommitStateError
      && cause.preserveCandidateActive;
    const failure = normalizeError(
      cause,
      'MODEL_ACTIVATION_FAILED',
      'runtime activation failed',
      context.signal,
    );
    const cleanupErrors = await cleanupTransaction(
      context.dependencies,
      preserveCandidateActive ? [names.staging] : [names.staging, names.active],
    );
    throw withRollbackFailures(
      failure,
      cleanupErrors,
      failure.code === 'ABORTED'
        ? 'runtime abort rollback was incomplete'
        : 'runtime rollback was incomplete',
    );
  }
};

const installUnderLock = async (context: InstallContext): Promise<VerifiedBrowserRuntime> => {
  throwIfAborted(context.signal);
  const previousMetadata = await loadMetadata(context.dependencies);
  const cleanupFailures = await cleanupAbandonedTransactionCaches(context.dependencies);
  throwIfAborted(context.signal);

  const previousCurrent = currentRecord(previousMetadata);
  if (previousMetadata && previousCurrent && recordMatchesContext(previousCurrent, context)) {
    const verification = await verifyRecordCache(
      previousCurrent,
      context.dependencies,
      context.signal,
    );
    if (verification.status === 'verified') {
      return installFromVerifiedCache(
        context,
        previousMetadata,
        previousCurrent,
        verification.bodies,
        cleanupFailures,
      );
    }
  }
  return installFresh(context, previousMetadata, cleanupFailures);
};

export const installVerifiedBrowserRuntime = async (
  options: InstallVerifiedBrowserRuntimeOptions,
): Promise<VerifiedBrowserRuntime> => {
  let manifest: RuntimeManifest;
  try {
    manifest = parseRuntimeManifest(options.manifest);
  } catch (cause) {
    if (cause instanceof RuntimeManifestError) {
      throw error('MODEL_INTEGRITY_FAILED', 'runtime manifest is invalid', cause);
    }
    throw cause;
  }
  const dependencies = resolveDependencies(options.dependencies);
  const context: InstallContext = {
    manifest,
    baseUrl: normalizeBaseUrl(options.baseUrl),
    selfTest: options.selfTest,
    signal: options.signal,
    dependencies,
  };

  try {
    return await dependencies.withExclusiveLock(
      MODEL_CACHE_GLOBAL_LOCK,
      context.signal,
      () => installUnderLock(context),
    );
  } catch (cause) {
    throw normalizeError(
      cause,
      'MODEL_ACTIVATION_FAILED',
      'exclusive runtime activation failed',
      context.signal,
    );
  }
};
