import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACTIVE_RUNTIME_METADATA_CACHE,
  ACTIVE_RUNTIME_METADATA_KEY,
  MODEL_CACHE_ACTIVE_PREFIX,
  MODEL_CACHE_GLOBAL_LOCK,
  MODEL_CACHE_STAGING_PREFIX,
  ModelCacheError,
  cacheNamesForManifest,
  getDeferredModelCacheCleanupErrors,
  installVerifiedBrowserRuntime,
  requiredTemporaryStorageBytes,
  type ModelCacheDependencies,
  type RuntimeSelfTest,
} from './modelCache';
import { parseRuntimeManifest, type RuntimeManifest } from './runtimeManifest';

const BASE_URL = 'https://assets.example.test/asr/runtime/';
const ONE_MEBIBYTE = 1024 * 1024;
const ARTIFACT_BYTES = new Map<string, Uint8Array>([
  ['sherpa-onnx-asr.js', new TextEncoder().encode('loader-js')],
  ['sherpa-onnx-wasm-main-asr.data', new Uint8Array([1, 2, 3, 4, 5, 6])],
  ['sherpa-onnx-wasm-main-asr.js', new TextEncoder().encode('worker-js')],
  ['sherpa-onnx-wasm-main-asr.wasm', new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])],
]);

const VERIFIED_ARTIFACT_IDENTITIES = Object.freeze([
  {
    path: 'sherpa-onnx-asr.js',
    sizeBytes: 9,
    sha256: 'dd2b9bf298a586610db29b4b795326efd6a12b2086802bd019332ad8c6357c69',
  },
  {
    path: 'sherpa-onnx-wasm-main-asr.data',
    sizeBytes: 6,
    sha256: '7192385c3c0605de55bb9476ce1d90748190ecb32a8eed7f5207b30cf6a1fe89',
  },
  {
    path: 'sherpa-onnx-wasm-main-asr.js',
    sizeBytes: 9,
    sha256: '1515aafb79b8cf0ca1236ceb8225247ab7da00678dec0fa0635d134cf1ee0c70',
  },
  {
    path: 'sherpa-onnx-wasm-main-asr.wasm',
    sizeBytes: 8,
    sha256: '93a44bbb96c751218e4c00d479e4c14358122a389acca16205b1e4d0dc5f9476',
  },
] as const);

const inputUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
};

class MemoryCache {
  readonly entries = new Map<string, Response>();

  async match(input: RequestInfo | URL): Promise<Response | undefined> {
    return this.entries.get(inputUrl(input))?.clone();
  }

  async put(input: RequestInfo | URL, response: Response): Promise<void> {
    this.entries.set(inputUrl(input), response.clone());
  }

  async delete(input: RequestInfo | URL): Promise<boolean> {
    return this.entries.delete(inputUrl(input));
  }

  async keys(): Promise<Request[]> {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
}

class MemoryCacheStorage {
  readonly stores = new Map<string, MemoryCache>();

  async open(cacheName: string): Promise<MemoryCache> {
    let cache = this.stores.get(cacheName);
    if (!cache) {
      cache = new MemoryCache();
      this.stores.set(cacheName, cache);
    }
    return cache;
  }

  async delete(cacheName: string): Promise<boolean> {
    return this.stores.delete(cacheName);
  }

  async keys(): Promise<string[]> {
    return [...this.stores.keys()];
  }
}

const arrayBufferOf = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer;

const sha256 = async (bytes: Uint8Array): Promise<string> => {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', arrayBufferOf(bytes));
  return [...new Uint8Array(digest)]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('');
};

const rawManifest = async (): Promise<Record<string, unknown>> => ({
  schemaVersion: 1,
  runtimeVersion: '1.13.4',
  modelVersion: 'streaming-zipformer-zh-14m-int8-2023-02-23',
  variant: 'simd',
  files: await Promise.all([...ARTIFACT_BYTES].map(async ([name, bytes]) => ({
    name,
    sizeBytes: bytes.byteLength,
    sha256: await sha256(bytes),
  }))),
});

const artifactUrl = (path: string): string => new URL(path, BASE_URL).href;

const artifactNameFromRequest = (input: RequestInfo | URL): string => {
  const pathName = new URL(inputUrl(input)).pathname.split('/').at(-1);
  if (!pathName) throw new Error('Expected an artifact URL.');
  return decodeURIComponent(pathName);
};

type ExclusiveLock = <T>(
  name: string,
  signal: AbortSignal | undefined,
  operation: () => Promise<T>,
) => Promise<T>;

interface FutureModelCacheDependencies extends ModelCacheDependencies {
  readonly withExclusiveLock: ExclusiveLock;
  readonly createTransactionId: () => string;
}

class FakeGlobalExclusiveLock {
  private tail: Promise<void> = Promise.resolve();
  activeCount = 0;
  maxActiveCount = 0;
  readonly names: string[] = [];

  readonly run: ExclusiveLock = async <T>(
    name: string,
    signal: AbortSignal | undefined,
    operation: () => Promise<T>,
  ): Promise<T> => {
    this.names.push(name);
    let release!: () => void;
    const previous = this.tail;
    this.tail = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    if (signal?.aborted) {
      release();
      throw signal.reason ?? new DOMException('Aborted', 'AbortError');
    }
    this.activeCount += 1;
    this.maxActiveCount = Math.max(this.maxActiveCount, this.activeCount);
    try {
      return await operation();
    } finally {
      this.activeCount -= 1;
      release();
    }
  };
}

interface Harness {
  readonly cacheStorage: MemoryCacheStorage;
  readonly createObjectURL: ReturnType<typeof vi.fn<(blob: Blob) => string>>;
  readonly dependencies: FutureModelCacheDependencies;
  readonly fetchRuntime: ReturnType<typeof vi.fn<ModelCacheDependencies['fetch']>>;
  readonly revokeObjectURL: ReturnType<typeof vi.fn<(url: string) => void>>;
  readonly selfTest: ReturnType<typeof vi.fn<RuntimeSelfTest>>;
}

let nextHarnessId = 0;

const createHarness = (
  overrides: Partial<FutureModelCacheDependencies> = {},
  selfTestImplementation: RuntimeSelfTest = async (runtime) => {
    expect(runtime.artifacts).toHaveLength(4);
  },
): Harness => {
  const harnessId = nextHarnessId += 1;
  const cacheStorage = new MemoryCacheStorage();
  const fetchRuntime = vi.fn<ModelCacheDependencies['fetch']>(async (input) => {
    const bytes = ARTIFACT_BYTES.get(artifactNameFromRequest(input));
    if (!bytes) return new Response('not found', { status: 404 });
    return new Response(arrayBufferOf(bytes), {
      status: 200,
      headers: {
        'Content-Length': String(bytes.byteLength),
        'Content-Type': 'application/octet-stream',
      },
    });
  });
  let nextBlobUrl = 0;
  const createObjectURL = vi.fn<(blob: Blob) => string>(
    () => `blob:runtime-${harnessId}-${nextBlobUrl += 1}`,
  );
  const revokeObjectURL = vi.fn<(url: string) => void>();
  const selfTest = vi.fn<RuntimeSelfTest>(selfTestImplementation);
  let transactionSequence = 0;
  const exclusiveLock = new FakeGlobalExclusiveLock();
  const dependencies: FutureModelCacheDependencies = {
    fetch: fetchRuntime,
    cacheStorage,
    digest: (algorithm, data) => globalThis.crypto.subtle.digest(algorithm, data),
    estimateStorage: async () => ({ usage: 0, quota: Number.MAX_SAFE_INTEGER }),
    createObjectURL,
    revokeObjectURL,
    now: () => 1_000,
    withExclusiveLock: exclusiveLock.run,
    createTransactionId: () => `txn-${transactionSequence += 1}`,
    ...overrides,
  };

  return {
    cacheStorage,
    createObjectURL,
    dependencies,
    fetchRuntime,
    revokeObjectURL,
    selfTest,
  };
};

const install = (
  manifest: unknown,
  harness: Harness,
  options: { signal?: AbortSignal } = {},
) => installAt(BASE_URL, manifest, harness, options);

const installAt = (
  baseUrl: string,
  manifest: unknown,
  harness: Harness,
  options: { signal?: AbortSignal } = {},
) => installVerifiedBrowserRuntime({
  manifest,
  baseUrl,
  selfTest: harness.selfTest,
  signal: options.signal,
  dependencies: harness.dependencies,
});

interface MetadataRecord {
  readonly versionKey: string;
  readonly runtimeVersion: string;
  readonly modelVersion: string;
  readonly variant: string;
  readonly cacheName: string;
  readonly activatedAt: number;
  readonly baseUrl: string;
  readonly artifacts: readonly {
    readonly path: string;
    readonly sizeBytes: number;
    readonly sha256: string;
  }[];
}

interface ActiveMetadata {
  readonly schemaVersion: 1;
  readonly currentVersionKey: string;
  readonly currentCacheName: string;
  readonly versions: readonly MetadataRecord[];
}

const metadataFor = (versions: readonly MetadataRecord[]): ActiveMetadata => ({
  schemaVersion: 1,
  currentVersionKey: versions.at(-1)?.versionKey ?? '',
  currentCacheName: versions.at(-1)?.cacheName ?? '',
  versions,
});

const seedMetadata = async (
  cacheStorage: MemoryCacheStorage,
  metadata: ActiveMetadata,
): Promise<void> => {
  const cache = await cacheStorage.open(ACTIVE_RUNTIME_METADATA_CACHE);
  await cache.put(ACTIVE_RUNTIME_METADATA_KEY, new Response(JSON.stringify(metadata), {
    headers: { 'Content-Type': 'application/json' },
  }));
};

const readMetadata = async (cacheStorage: MemoryCacheStorage): Promise<ActiveMetadata | undefined> => {
  const cache = cacheStorage.stores.get(ACTIVE_RUNTIME_METADATA_CACHE);
  const response = await cache?.match(ACTIVE_RUNTIME_METADATA_KEY);
  return response ? response.json() as Promise<ActiveMetadata> : undefined;
};

const historicalRecord = (id: string, activatedAt: number): MetadataRecord => {
  const runtimeVersion = `1.12.${id}`;
  const modelVersion = `historical-model-${id}`;
  const variant = 'simd';
  const versionKey = `${runtimeVersion}:${modelVersion}:${variant}`;
  return {
    versionKey,
    runtimeVersion,
    modelVersion,
    variant,
    cacheName: `${MODEL_CACHE_ACTIVE_PREFIX}${versionKey}:history-${id}`,
    activatedAt,
    baseUrl: `https://historical.invalid/${id}/`,
    artifacts: VERIFIED_ARTIFACT_IDENTITIES.map((artifact) => ({ ...artifact })),
  };
};

const seedActiveRecordCaches = async (
  cacheStorage: MemoryCacheStorage,
  records: readonly MetadataRecord[],
): Promise<void> => {
  for (const record of records) {
    const cache = await cacheStorage.open(record.cacheName);
    for (const artifact of record.artifacts) {
      const reference = VERIFIED_ARTIFACT_IDENTITIES.find(
        (candidate) => candidate.sha256 === artifact.sha256,
      );
      if (!reference) throw new Error(`Missing bytes for test artifact ${artifact.path}`);
      await cache.put(
        new URL(artifact.path, record.baseUrl),
        new Response(arrayBufferOf(ARTIFACT_BYTES.get(reference.path)!)),
      );
    }
  }
};

const seedHistoricalActive = async (
  cacheStorage: MemoryCacheStorage,
  records: readonly MetadataRecord[],
): Promise<ActiveMetadata> => {
  await seedActiveRecordCaches(cacheStorage, records);
  const metadata = metadataFor(records);
  await seedMetadata(cacheStorage, metadata);
  return metadata;
};

const expectCode = async (
  promise: Promise<unknown>,
  code: ModelCacheError['code'],
): Promise<ModelCacheError> => {
  const error = await promise.catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(ModelCacheError);
  expect(error).toMatchObject({ code });
  return error as ModelCacheError;
};

beforeEach(() => {
  vi.restoreAllMocks();
  nextHarnessId = 0;
});

describe('verified browser model storage', () => {
  it('rejects insufficient quota before any fetch using the 2x transaction plus metadata reserve formula', async () => {
    const raw = await rawManifest();
    const parsed = parseRuntimeManifest(raw);
    const totalSize = parsed.artifacts.reduce((total, artifact) => total + artifact.sizeBytes, 0);
    const required = requiredTemporaryStorageBytes(parsed);
    expect(required).toBe((totalSize * 2) + ONE_MEBIBYTE);

    const harness = createHarness({
      estimateStorage: vi.fn(async () => ({ usage: 100, quota: required + 99 })),
    });

    await expectCode(install(raw, harness), 'STORAGE_QUOTA_EXCEEDED');

    expect(harness.fetchRuntime).not.toHaveBeenCalled();
    expect(await harness.cacheStorage.keys()).not.toContain(
      cacheNamesForManifest(parsed, 'txn-1').staging,
    );
  });

  it.each([
    ['negative usage', { usage: -1, quota: Number.MAX_SAFE_INTEGER }],
    ['fractional usage', { usage: 1.5, quota: Number.MAX_SAFE_INTEGER }],
    ['unsafe usage', { usage: Number.MAX_SAFE_INTEGER + 1, quota: Number.MAX_SAFE_INTEGER }],
    ['negative quota', { usage: 0, quota: -1 }],
    ['fractional quota', { usage: 0, quota: 1.5 }],
    ['unsafe quota', { usage: 0, quota: Number.MAX_SAFE_INTEGER + 1 }],
  ])('fails closed for %s in StorageEstimate', async (_label, estimate) => {
    const raw = await rawManifest();
    const harness = createHarness({ estimateStorage: async () => estimate });

    await expectCode(install(raw, harness), 'STORAGE_QUOTA_EXCEEDED');

    expect(harness.fetchRuntime).not.toHaveBeenCalled();
  });

  it('fails closed when a cross-Realm exclusive lock is unavailable', async () => {
    const raw = await rawManifest();
    const harness = createHarness();
    const { withExclusiveLock: _unused, ...dependenciesWithoutLock } = harness.dependencies;
    vi.stubGlobal('navigator', {});
    try {
      await expectCode(installVerifiedBrowserRuntime({
        manifest: raw,
        baseUrl: BASE_URL,
        selfTest: harness.selfTest,
        dependencies: dependenciesWithoutLock,
      }), 'MODEL_ACTIVATION_FAILED');
    } finally {
      vi.unstubAllGlobals();
    }

    expect(harness.fetchRuntime).not.toHaveBeenCalled();
  });

  it('caches verified downloads, writes metadata last, and returns disposable Blob URLs', async () => {
    const raw = await rawManifest();
    const parsed = parseRuntimeManifest(raw);
    const names = cacheNamesForManifest(parsed, 'txn-1');
    const harness = createHarness();

    const runtime = await install(raw, harness);

    expect(harness.fetchRuntime).toHaveBeenCalledTimes(4);
    expect(harness.selfTest).toHaveBeenCalledTimes(1);
    expect(runtime.artifacts.map(({ path }) => path)).toEqual(
      parsed.artifacts.map(({ path }) => path),
    );
    expect(new Set(runtime.artifacts.map(({ url }) => url)).size).toBe(4);
    const active = harness.cacheStorage.stores.get(names.active);
    expect(active).toBeDefined();
    for (const artifact of parsed.artifacts) {
      const response = await active?.match(artifactUrl(artifact.path));
      expect(new Uint8Array(await response!.arrayBuffer())).toEqual(
        ARTIFACT_BYTES.get(artifact.path),
      );
    }
    expect(await harness.cacheStorage.keys()).not.toContain(names.staging);
    expect(await readMetadata(harness.cacheStorage)).toMatchObject({
      currentVersionKey: names.versionKey,
      currentCacheName: names.active,
      versions: [{
        versionKey: names.versionKey,
        cacheName: names.active,
        activatedAt: 1_000,
        baseUrl: BASE_URL,
        artifacts: parsed.artifacts,
      }],
    });

    const returnedUrls = runtime.artifacts.map(({ url }) => url);
    runtime.dispose();
    runtime.dispose();
    for (const url of returnedUrls) {
      expect(harness.revokeObjectURL).toHaveBeenCalledWith(url);
    }
    expect(harness.revokeObjectURL).toHaveBeenCalledTimes(8);
  });

  it('revalidates a cached verified active version and skips fetch', async () => {
    const raw = await rawManifest();
    const harness = createHarness();
    const first = await install(raw, harness);
    first.dispose();

    const second = await install(raw, harness);

    expect(harness.fetchRuntime).toHaveBeenCalledTimes(4);
    expect(harness.selfTest).toHaveBeenCalledTimes(2);
    second.dispose();
  });

  it('keeps fresh and cached caller leases isolated when selfTest disposes its lease', async () => {
    const raw = await rawManifest();
    const harness = createHarness({}, async (runtime) => {
      runtime.dispose();
    });
    const revokeCount = (url: string): number => harness.revokeObjectURL.mock.calls
      .filter(([revokedUrl]) => revokedUrl === url)
      .length;

    const fresh = await install(raw, harness);
    const freshUrls = fresh.artifacts.map(({ url }) => url);
    expect(freshUrls.every((url) => revokeCount(url) === 0)).toBe(true);
    fresh.dispose();
    fresh.dispose();
    expect(freshUrls.every((url) => revokeCount(url) === 1)).toBe(true);

    const cached = await install(raw, harness);
    const cachedUrls = cached.artifacts.map(({ url }) => url);
    expect(cachedUrls.every((url) => revokeCount(url) === 0)).toBe(true);
    cached.dispose();
    cached.dispose();
    expect(cachedUrls.every((url) => revokeCount(url) === 1)).toBe(true);
    expect(harness.fetchRuntime).toHaveBeenCalledTimes(4);
    expect(harness.selfTest).toHaveBeenCalledTimes(2);
  });

  it('evicts corrupt active bytes and redownloads every artifact', async () => {
    const raw = await rawManifest();
    const parsed = parseRuntimeManifest(raw);
    const names = cacheNamesForManifest(parsed, 'txn-1');
    const harness = createHarness();
    const first = await install(raw, harness);
    first.dispose();
    const active = await harness.cacheStorage.open(names.active);
    const corruptPath = parsed.artifacts[0].path;
    const original = ARTIFACT_BYTES.get(corruptPath)!;
    const corrupt = original.map((value, index) => index === 0 ? value ^ 0xff : value);
    await active.put(artifactUrl(corruptPath), new Response(arrayBufferOf(corrupt)));

    const second = await install(raw, harness);

    expect(harness.fetchRuntime).toHaveBeenCalledTimes(8);
    expect(harness.selfTest).toHaveBeenCalledTimes(2);
    const repairedMetadata = await readMetadata(harness.cacheStorage);
    const repairedRecord = repairedMetadata?.versions.find(
      (record) => record.cacheName === repairedMetadata.currentCacheName,
    );
    expect(repairedRecord?.cacheName).not.toBe(names.active);
    const repairedActive = await harness.cacheStorage.open(repairedRecord!.cacheName);
    const repaired = await repairedActive.match(artifactUrl(corruptPath));
    expect(new Uint8Array(await repaired!.arrayBuffer())).toEqual(original);
    second.dispose();
  });

  it('leaves the old active version and metadata untouched when a new download fails', async () => {
    const raw = await rawManifest();
    const old = historicalRecord('1', 100);
    const networkFailure = new TypeError('network unavailable');
    const harness = createHarness({
      fetch: vi.fn(async () => { throw networkFailure; }),
    });
    const oldMetadata = await seedHistoricalActive(harness.cacheStorage, [old]);

    const error = await expectCode(install(raw, harness), 'MODEL_DOWNLOAD_FAILED');

    expect(error.cause).toBe(networkFailure);
    expect(await readMetadata(harness.cacheStorage)).toEqual(oldMetadata);
    expect(await harness.cacheStorage.keys()).toContain(old.cacheName);
    const currentNames = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');
    expect(await harness.cacheStorage.keys()).not.toContain(currentNames.active);
    expect(await harness.cacheStorage.keys()).not.toContain(currentNames.staging);
  });

  it('retains only the current and most recently activated verified active caches', async () => {
    const raw = await rawManifest();
    const oldest = historicalRecord('1', 100);
    const newest = historicalRecord('2', 200);
    const harness = createHarness({ now: () => 300 });
    await seedHistoricalActive(harness.cacheStorage, [oldest, newest]);

    const runtime = await install(raw, harness);

    const current = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');
    const activeNames = (await harness.cacheStorage.keys())
      .filter((name) => name.startsWith(MODEL_CACHE_ACTIVE_PREFIX))
      .sort();
    expect(activeNames).toEqual([current.active, newest.cacheName].sort());
    expect(await readMetadata(harness.cacheStorage)).toEqual({
      schemaVersion: 1,
      currentVersionKey: current.versionKey,
      currentCacheName: current.active,
      versions: [
        newest,
        {
          versionKey: current.versionKey,
          runtimeVersion: '1.13.4',
          modelVersion: 'streaming-zipformer-zh-14m-int8-2023-02-23',
          variant: 'simd',
          cacheName: current.active,
          activatedAt: 300,
          baseUrl: BASE_URL,
          artifacts: parseRuntimeManifest(raw).artifacts.map((artifact) => ({ ...artifact })),
        },
      ],
    });
    runtime.dispose();
  });

  it('writes no active marker and clears staging when a download is aborted', async () => {
    const raw = await rawManifest();
    const controller = new AbortController();
    let calls = 0;
    const fetchRuntime = vi.fn<ModelCacheDependencies['fetch']>(async (input) => {
      calls += 1;
      if (calls === 2) {
        controller.abort();
        throw new DOMException('The operation was aborted', 'AbortError');
      }
      const bytes = ARTIFACT_BYTES.get(artifactNameFromRequest(input))!;
      return new Response(arrayBufferOf(bytes), {
        headers: { 'Content-Length': String(bytes.byteLength) },
      });
    });
    const harness = createHarness({ fetch: fetchRuntime });
    const names = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');

    await expectCode(install(raw, harness, { signal: controller.signal }), 'ABORTED');

    expect(fetchRuntime).toHaveBeenCalledTimes(2);
    expect(await readMetadata(harness.cacheStorage)).toBeUndefined();
    expect(await harness.cacheStorage.keys()).not.toContain(names.staging);
    expect(await harness.cacheStorage.keys()).not.toContain(names.active);
  });

  it('does not activate after selfTest failure and preserves the old active marker', async () => {
    const raw = await rawManifest();
    const old = historicalRecord('1', 100);
    const selfTestFailure = new Error('decoder rejected fixture');
    const harness = createHarness({}, async () => { throw selfTestFailure; });
    const oldMetadata = await seedHistoricalActive(harness.cacheStorage, [old]);
    const names = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');

    const error = await expectCode(install(raw, harness), 'MODEL_ACTIVATION_FAILED');

    expect(error.cause).toBe(selfTestFailure);
    expect(await readMetadata(harness.cacheStorage)).toEqual(oldMetadata);
    expect(await harness.cacheStorage.keys()).toContain(old.cacheName);
    expect(await harness.cacheStorage.keys()).not.toContain(names.active);
    expect(await harness.cacheStorage.keys()).not.toContain(names.staging);
    expect(harness.createObjectURL).toHaveBeenCalledTimes(4);
    expect(harness.revokeObjectURL).toHaveBeenCalledTimes(4);
  });

  it('rolls back a new install aborted during final Blob URL materialization', async () => {
    const raw = await rawManifest();
    const old = historicalRecord('1', 100);
    const controller = new AbortController();
    let createCalls = 0;
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => {
      createCalls += 1;
      const url = `blob:late-abort-${createCalls}`;
      if (createCalls === 5) {
        controller.abort(new DOMException('cancelled during materialization', 'AbortError'));
      }
      return url;
    });
    const harness = createHarness({ createObjectURL });
    const oldMetadata = await seedHistoricalActive(harness.cacheStorage, [old]);
    const oldStore = harness.cacheStorage.stores.get(old.cacheName)!;
    const oldEntries = new Map(oldStore.entries);
    const names = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');

    await expectCode(
      install(raw, harness, { signal: controller.signal }),
      'ABORTED',
    );

    expect(createObjectURL).toHaveBeenCalledTimes(5);
    expect(await readMetadata(harness.cacheStorage)).toEqual(oldMetadata);
    expect(harness.cacheStorage.stores.get(old.cacheName)).toBe(oldStore);
    expect([...oldStore.entries.entries()]).toEqual([...oldEntries.entries()]);
    expect(await harness.cacheStorage.keys()).not.toContain(names.active);
    expect(await harness.cacheStorage.keys()).not.toContain(names.staging);
    expect(harness.revokeObjectURL).toHaveBeenCalledWith('blob:late-abort-5');
  });

  it('restores the old marker when abort fires inside the committing metadata put', async () => {
    const raw = await rawManifest();
    const old = historicalRecord('1', 100);
    const controller = new AbortController();
    const abortReason = new DOMException('cancelled inside metadata put', 'AbortError');
    const harness = createHarness();
    const oldMetadata = await seedHistoricalActive(harness.cacheStorage, [old]);
    const oldStore = harness.cacheStorage.stores.get(old.cacheName)!;
    const oldEntries = new Map(oldStore.entries);
    const metadataCache = harness.cacheStorage.stores.get(ACTIVE_RUNTIME_METADATA_CACHE)!;
    const originalPut = metadataCache.put.bind(metadataCache);
    let metadataPuts = 0;
    vi.spyOn(metadataCache, 'put').mockImplementation(async (input, response) => {
      metadataPuts += 1;
      await originalPut(input, response);
      if (metadataPuts === 1) controller.abort(abortReason);
    });
    const names = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');

    const abortError = await expectCode(
      install(raw, harness, { signal: controller.signal }),
      'ABORTED',
    );

    expect(abortError.cause).toBe(abortReason);
    expect(metadataPuts).toBe(2);
    expect(await readMetadata(harness.cacheStorage)).toEqual(oldMetadata);
    expect(harness.cacheStorage.stores.get(old.cacheName)).toBe(oldStore);
    expect([...oldStore.entries.entries()]).toEqual([...oldEntries.entries()]);
    expect(await harness.cacheStorage.keys()).not.toContain(names.active);
    expect(await harness.cacheStorage.keys()).not.toContain(names.staging);
    expect(harness.revokeObjectURL).toHaveBeenCalledTimes(8);
  });

  it('restores the old marker when metadata put writes then rejects AbortError', async () => {
    const raw = await rawManifest();
    const old = historicalRecord('1', 100);
    const controller = new AbortController();
    const abortError = new DOMException('metadata put aborted after write', 'AbortError');
    const harness = createHarness();
    const oldMetadata = await seedHistoricalActive(harness.cacheStorage, [old]);
    const oldStore = harness.cacheStorage.stores.get(old.cacheName)!;
    const metadataCache = harness.cacheStorage.stores.get(ACTIVE_RUNTIME_METADATA_CACHE)!;
    const originalPut = metadataCache.put.bind(metadataCache);
    let metadataPuts = 0;
    vi.spyOn(metadataCache, 'put').mockImplementation(async (input, response) => {
      metadataPuts += 1;
      await originalPut(input, response);
      if (metadataPuts === 1) {
        controller.abort(abortError);
        throw abortError;
      }
    });
    const names = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');

    const result = await expectCode(
      install(raw, harness, { signal: controller.signal }),
      'ABORTED',
    );

    expect(result.cause).toBe(abortError);
    expect(metadataPuts).toBe(2);
    expect(await readMetadata(harness.cacheStorage)).toEqual(oldMetadata);
    expect(harness.cacheStorage.stores.get(old.cacheName)).toBe(oldStore);
    expect(await harness.cacheStorage.keys()).not.toContain(names.active);
    expect(await harness.cacheStorage.keys()).not.toContain(names.staging);
    expect(harness.revokeObjectURL).toHaveBeenCalledTimes(8);
  });

  it('removes a newly written marker when metadata put aborts without a previous marker', async () => {
    const raw = await rawManifest();
    const controller = new AbortController();
    const abortReason = new DOMException('cancelled inside first metadata put', 'AbortError');
    const harness = createHarness();
    const metadataCache = await harness.cacheStorage.open(ACTIVE_RUNTIME_METADATA_CACHE);
    const originalPut = metadataCache.put.bind(metadataCache);
    vi.spyOn(metadataCache, 'put').mockImplementation(async (input, response) => {
      await originalPut(input, response);
      controller.abort(abortReason);
    });
    const names = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');

    const abortError = await expectCode(
      install(raw, harness, { signal: controller.signal }),
      'ABORTED',
    );

    expect(abortError.cause).toBe(abortReason);
    expect(await readMetadata(harness.cacheStorage)).toBeUndefined();
    expect(await harness.cacheStorage.keys()).not.toContain(names.active);
    expect(await harness.cacheStorage.keys()).not.toContain(names.staging);
    expect(harness.revokeObjectURL).toHaveBeenCalledTimes(8);
  });

  it('keeps the candidate generation when a write-after-quota marker cannot be compensated', async () => {
    const raw = await rawManifest();
    const harness = createHarness();
    const metadataCache = await harness.cacheStorage.open(ACTIVE_RUNTIME_METADATA_CACHE);
    const originalPut = metadataCache.put.bind(metadataCache);
    const quotaFailure = new DOMException('metadata quota exhausted', 'QuotaExceededError');
    const compensationFailure = new Error('marker compensation delete failed');
    const putSpy = vi.spyOn(metadataCache, 'put').mockImplementation(async (input, response) => {
      await originalPut(input, response);
      throw quotaFailure;
    });
    const deleteSpy = vi.spyOn(metadataCache, 'delete').mockRejectedValue(compensationFailure);
    const names = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');

    const failure = await expectCode(install(raw, harness), 'STORAGE_QUOTA_EXCEEDED');
    const committedMarker = await readMetadata(harness.cacheStorage);

    expect(failure.cause).toBeInstanceOf(AggregateError);
    const failures = (failure.cause as AggregateError).errors;
    expect(failures[0]).toMatchObject({
      code: 'STORAGE_QUOTA_EXCEEDED',
      cause: quotaFailure,
    });
    expect(failures[1]).toMatchObject({
      code: 'MODEL_ACTIVATION_FAILED',
      cause: compensationFailure,
    });
    expect(committedMarker?.currentCacheName).toBe(names.active);
    expect(await harness.cacheStorage.keys()).toContain(names.active);
    expect(await harness.cacheStorage.keys()).not.toContain(names.staging);

    putSpy.mockRestore();
    deleteSpy.mockRestore();
    const recovered = await install(raw, harness);

    expect(harness.fetchRuntime).toHaveBeenCalledTimes(4);
    expect(harness.selfTest).toHaveBeenCalledTimes(2);
    expect((await readMetadata(harness.cacheStorage))?.currentCacheName).toBe(names.active);
    expect(await harness.cacheStorage.keys()).toContain(names.active);
    recovered.dispose();
  });

  it('keeps no marker when metadata put aborts and rejects before writing', async () => {
    const raw = await rawManifest();
    const controller = new AbortController();
    const abortError = new DOMException('metadata put aborted before write', 'AbortError');
    const harness = createHarness();
    const metadataCache = await harness.cacheStorage.open(ACTIVE_RUNTIME_METADATA_CACHE);
    vi.spyOn(metadataCache, 'put').mockImplementation(async () => {
      controller.abort(abortError);
      throw abortError;
    });
    const names = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');

    const result = await expectCode(
      install(raw, harness, { signal: controller.signal }),
      'ABORTED',
    );

    expect(result.cause).toBe(abortError);
    expect(await readMetadata(harness.cacheStorage)).toBeUndefined();
    expect(await harness.cacheStorage.keys()).not.toContain(names.active);
    expect(await harness.cacheStorage.keys()).not.toContain(names.staging);
    expect(harness.revokeObjectURL).toHaveBeenCalledTimes(8);
  });

  it('keeps ABORTED primary when CacheStorage cleanup fails during abort rollback', async () => {
    const raw = await rawManifest();
    const old = historicalRecord('1', 100);
    const controller = new AbortController();
    const abortReason = new DOMException('cancelled inside metadata put', 'AbortError');
    const deleteFailure = new Error('active rollback delete failed');
    const harness = createHarness();
    const oldMetadata = await seedHistoricalActive(harness.cacheStorage, [old]);
    const metadataCache = harness.cacheStorage.stores.get(ACTIVE_RUNTIME_METADATA_CACHE)!;
    const originalPut = metadataCache.put.bind(metadataCache);
    let metadataPuts = 0;
    vi.spyOn(metadataCache, 'put').mockImplementation(async (input, response) => {
      metadataPuts += 1;
      await originalPut(input, response);
      if (metadataPuts === 1) controller.abort(abortReason);
    });
    const names = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');
    const originalDelete = harness.cacheStorage.delete.bind(harness.cacheStorage);
    vi.spyOn(harness.cacheStorage, 'delete').mockImplementation(async (cacheName) => {
      if (controller.signal.aborted && cacheName === names.active) throw deleteFailure;
      return originalDelete(cacheName);
    });

    const abortError = await expectCode(
      install(raw, harness, { signal: controller.signal }),
      'ABORTED',
    );

    expect(await readMetadata(harness.cacheStorage)).toEqual(oldMetadata);
    expect(await harness.cacheStorage.keys()).toContain(old.cacheName);
    expect(await harness.cacheStorage.keys()).toContain(names.active);
    expect(await harness.cacheStorage.keys()).not.toContain(names.staging);
    expect(abortError.cause).toBeInstanceOf(AggregateError);
    const rollbackErrors = (abortError.cause as AggregateError).errors;
    expect(rollbackErrors[0]).toMatchObject({ code: 'ABORTED', cause: abortReason });
    expect(rollbackErrors[1]).toMatchObject({
      code: 'MODEL_ACTIVATION_FAILED',
      cause: deleteFailure,
    });
  });

  it('keeps ABORTED primary when restoring the previous marker fails', async () => {
    const raw = await rawManifest();
    const old = historicalRecord('1', 100);
    const controller = new AbortController();
    const abortReason = new DOMException('cancelled inside metadata put', 'AbortError');
    const restoreFailure = new Error('old marker restore put failed');
    const harness = createHarness();
    await seedHistoricalActive(harness.cacheStorage, [old]);
    const metadataCache = harness.cacheStorage.stores.get(ACTIVE_RUNTIME_METADATA_CACHE)!;
    const originalPut = metadataCache.put.bind(metadataCache);
    let metadataPuts = 0;
    vi.spyOn(metadataCache, 'put').mockImplementation(async (input, response) => {
      metadataPuts += 1;
      if (metadataPuts === 2) throw restoreFailure;
      await originalPut(input, response);
      controller.abort(abortReason);
    });

    const abortError = await expectCode(
      install(raw, harness, { signal: controller.signal }),
      'ABORTED',
    );

    expect(abortError.cause).toBeInstanceOf(AggregateError);
    const restorationErrors = (abortError.cause as AggregateError).errors;
    expect(restorationErrors[0]).toMatchObject({ code: 'ABORTED', cause: abortReason });
    expect(restorationErrors[1]).toMatchObject({
      code: 'MODEL_ACTIVATION_FAILED',
      cause: restoreFailure,
    });
    expect(await harness.cacheStorage.keys()).toContain(old.cacheName);
    expect(harness.revokeObjectURL).toHaveBeenCalledTimes(8);
  });

  it('preserves every old active cache and marker when metadata put fails', async () => {
    const raw = await rawManifest();
    const oldest = historicalRecord('1', 100);
    const newest = historicalRecord('2', 200);
    const harness = createHarness();
    const oldMetadata = await seedHistoricalActive(harness.cacheStorage, [oldest, newest]);
    const oldStores = [oldest, newest].map((record) => {
      const store = harness.cacheStorage.stores.get(record.cacheName)!;
      return { record, store, entries: new Map(store.entries) };
    });
    const metadataCache = harness.cacheStorage.stores.get(ACTIVE_RUNTIME_METADATA_CACHE)!;
    const metadataFailure = new Error('metadata put failed');
    vi.spyOn(metadataCache, 'put').mockRejectedValueOnce(metadataFailure);
    const names = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');

    const activationError = await expectCode(
      install(raw, harness),
      'MODEL_ACTIVATION_FAILED',
    );

    expect(activationError.cause).toBe(metadataFailure);
    expect(await readMetadata(harness.cacheStorage)).toEqual(oldMetadata);
    for (const { record, store, entries } of oldStores) {
      expect(harness.cacheStorage.stores.get(record.cacheName)).toBe(store);
      expect([...store.entries.entries()]).toEqual([...entries.entries()]);
    }
    expect(await harness.cacheStorage.keys()).not.toContain(names.active);
    expect(await harness.cacheStorage.keys()).not.toContain(names.staging);
  });

  it('rolls back without a marker when abort is observed at the selfTest boundary', async () => {
    const raw = await rawManifest();
    const controller = new AbortController();
    const harness = createHarness({}, async () => {
      controller.abort(new DOMException('cancelled', 'AbortError'));
    });
    const names = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');

    await expectCode(
      install(raw, harness, { signal: controller.signal }),
      'ABORTED',
    );

    expect(await readMetadata(harness.cacheStorage)).toBeUndefined();
    expect(await harness.cacheStorage.keys()).not.toContain(names.active);
    expect(await harness.cacheStorage.keys()).not.toContain(names.staging);
    expect(harness.revokeObjectURL).toHaveBeenCalledTimes(4);
  });

  it('rejects Content-Length that differs from manifest size', async () => {
    const raw = await rawManifest();
    const harness = createHarness({
      fetch: vi.fn(async (input) => {
        const bytes = ARTIFACT_BYTES.get(artifactNameFromRequest(input))!;
        return new Response(arrayBufferOf(bytes), {
          headers: { 'Content-Length': String(bytes.byteLength + 1) },
        });
      }),
    });
    const names = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');

    await expectCode(install(raw, harness), 'MODEL_INTEGRITY_FAILED');

    expect(await harness.cacheStorage.keys()).not.toContain(names.active);
    expect(await harness.cacheStorage.keys()).not.toContain(names.staging);
    expect(await readMetadata(harness.cacheStorage)).toBeUndefined();
  });

  it('normalizes a locked download body as MODEL_DOWNLOAD_FAILED with its cause', async () => {
    const raw = await rawManifest();
    const lockedFailure = new TypeError('download response body is locked');
    const harness = createHarness({
      fetch: vi.fn(async (input) => {
        const bytes = ARTIFACT_BYTES.get(artifactNameFromRequest(input))!;
        const response = new Response(arrayBufferOf(bytes));
        Object.defineProperty(response.body!, 'getReader', {
          value: () => { throw lockedFailure; },
        });
        return response;
      }),
    });

    const failure = await expectCode(install(raw, harness), 'MODEL_DOWNLOAD_FAILED');

    expect(failure.cause).toBe(lockedFailure);
    expect(await readMetadata(harness.cacheStorage)).toBeUndefined();
  });

  it('normalizes a locked cached body as operational and preserves its marker', async () => {
    const raw = await rawManifest();
    const harness = createHarness();
    const first = await install(raw, harness);
    first.dispose();
    const marker = await readMetadata(harness.cacheStorage);
    const active = harness.cacheStorage.stores.get(marker!.currentCacheName)!;
    const originalMatch = active.match.bind(active);
    const lockedFailure = new TypeError('cached response body is locked');
    vi.spyOn(active, 'match').mockImplementation(async (input) => {
      if (inputUrl(input) !== artifactUrl('sherpa-onnx-asr.js')) return originalMatch(input);
      const response = new Response(arrayBufferOf(ARTIFACT_BYTES.get('sherpa-onnx-asr.js')!));
      Object.defineProperty(response.body!, 'getReader', {
        value: () => { throw lockedFailure; },
      });
      return response;
    });

    const failure = await expectCode(install(raw, harness), 'MODEL_ACTIVATION_FAILED');

    expect(failure.cause).toBe(lockedFailure);
    expect(await readMetadata(harness.cacheStorage)).toEqual(marker);
    expect(await harness.cacheStorage.keys()).toContain(marker!.currentCacheName);
    expect(harness.fetchRuntime).toHaveBeenCalledTimes(4);
  });

  it.each(['size', 'hash'] as const)('does not activate a downloaded %s mismatch', async (kind) => {
    const raw = await rawManifest();
    const harness = createHarness({
      fetch: vi.fn(async (input) => {
        const name = artifactNameFromRequest(input);
        const expected = ARTIFACT_BYTES.get(name)!;
        if (name !== 'sherpa-onnx-asr.js') {
          return new Response(arrayBufferOf(expected));
        }
        const corrupt = kind === 'size'
          ? new Uint8Array([...expected, 0xff])
          : expected.map((value, index) => index === 0 ? value ^ 0xff : value);
        return new Response(arrayBufferOf(corrupt));
      }),
    });
    const names = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');

    await expectCode(install(raw, harness), 'MODEL_INTEGRITY_FAILED');

    expect(await harness.cacheStorage.keys()).not.toContain(names.active);
    expect(await harness.cacheStorage.keys()).not.toContain(names.staging);
    expect(await readMetadata(harness.cacheStorage)).toBeUndefined();
  });

  it('revokes Blob URLs already created when URL creation fails during selfTest setup', async () => {
    const raw = await rawManifest();
    const urlFailure = new Error('Blob URL unavailable');
    let created = 0;
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => {
      created += 1;
      if (created === 3) throw urlFailure;
      return `blob:partial-${created}`;
    });
    const harness = createHarness({ createObjectURL });
    const names = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');

    const error = await expectCode(install(raw, harness), 'MODEL_ACTIVATION_FAILED');

    expect(error.cause).toBe(urlFailure);
    expect(harness.revokeObjectURL.mock.calls).toEqual([
      ['blob:partial-1'],
      ['blob:partial-2'],
    ]);
    expect(await harness.cacheStorage.keys()).not.toContain(names.active);
    expect(await readMetadata(harness.cacheStorage)).toBeUndefined();
  });

  it('serializes concurrent installs without sharing disposable URLs', async () => {
    const raw = await rawManifest();
    const harness = createHarness();

    const [first, second] = await Promise.all([
      install(raw, harness),
      install(raw, harness),
    ]);

    expect(harness.fetchRuntime).toHaveBeenCalledTimes(4);
    expect(harness.selfTest).toHaveBeenCalledTimes(2);
    const firstUrls = first.artifacts.map(({ url }) => url);
    const secondUrls = second.artifacts.map(({ url }) => url);
    expect(new Set([...firstUrls, ...secondUrls]).size).toBe(8);
    first.dispose();
    second.dispose();
    expect(harness.revokeObjectURL).toHaveBeenCalledTimes(16);
  });

  it('never removes caches outside the module prefixes during retention cleanup', async () => {
    const raw = await rawManifest();
    const harness = createHarness();
    await harness.cacheStorage.open('app-shell-v7');
    await seedHistoricalActive(harness.cacheStorage, [
      historicalRecord('1', 100),
      historicalRecord('2', 200),
    ]);

    const runtime = await install(raw, harness);

    expect(await harness.cacheStorage.keys()).toContain('app-shell-v7');
    runtime.dispose();
  });

  it('removes orphan active-prefix caches not referenced by retained metadata', async () => {
    const raw = await rawManifest();
    const orphanName = `${MODEL_CACHE_ACTIVE_PREFIX}0.9.0:orphan-model:simd`;
    const harness = createHarness();
    await harness.cacheStorage.open('app-shell-v7');
    const orphan = await harness.cacheStorage.open(orphanName);
    await orphan.put('https://orphan.invalid/runtime', new Response('orphan'));
    const oldest = historicalRecord('1', 100);
    const newest = historicalRecord('2', 200);
    await seedHistoricalActive(harness.cacheStorage, [oldest, newest]);

    const runtime = await install(raw, harness);

    const current = cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1');
    const activeNames = (await harness.cacheStorage.keys())
      .filter((name) => name.startsWith(MODEL_CACHE_ACTIVE_PREFIX));
    expect(activeNames).toHaveLength(2);
    expect(activeNames).toContain(current.active);
    expect(activeNames).toContain(newest.cacheName);
    expect(activeNames).not.toContain(oldest.cacheName);
    expect(activeNames).not.toContain(orphanName);
    expect(await harness.cacheStorage.keys()).not.toContain(current.staging);
    expect(await harness.cacheStorage.keys()).toContain('app-shell-v7');
    runtime.dispose();
  });

  it('keeps abandoned staging delete failures deferred across cached installs', async () => {
    const raw = await rawManifest();
    const harness = createHarness();
    const deleteFailure = new Error('CacheStorage delete denied');
    const originalDelete = harness.cacheStorage.delete.bind(harness.cacheStorage);
    vi.spyOn(harness.cacheStorage, 'delete').mockImplementation(async (cacheName) => {
      if (cacheName.startsWith(MODEL_CACHE_STAGING_PREFIX)) throw deleteFailure;
      return originalDelete(cacheName);
    });

    const first = await install(raw, harness);
    const marker = await readMetadata(harness.cacheStorage);
    const activeName = marker!.currentCacheName;

    expect(getDeferredModelCacheCleanupErrors(harness.cacheStorage).some(
      (cleanupError) => cleanupError.cause === deleteFailure,
    )).toBe(true);
    first.dispose();

    const second = await install(raw, harness);

    expect(harness.fetchRuntime).toHaveBeenCalledTimes(4);
    expect(harness.selfTest).toHaveBeenCalledTimes(2);
    expect(await harness.cacheStorage.keys()).toContain(activeName);
    expect(getDeferredModelCacheCleanupErrors(harness.cacheStorage).some(
      (cleanupError) => cleanupError.cause === deleteFailure,
    )).toBe(true);
    second.dispose();
  });

  it('keeps abandoned cleanup listing failures deferred while using the cached runtime', async () => {
    const raw = await rawManifest();
    const harness = createHarness();
    const first = await install(raw, harness);
    first.dispose();
    const marker = await readMetadata(harness.cacheStorage);
    const listingFailure = new Error('CacheStorage keys temporarily unavailable');
    vi.spyOn(harness.cacheStorage, 'keys').mockRejectedValue(listingFailure);

    const second = await install(raw, harness);

    expect(harness.fetchRuntime).toHaveBeenCalledTimes(4);
    expect(harness.selfTest).toHaveBeenCalledTimes(2);
    expect(getDeferredModelCacheCleanupErrors(harness.cacheStorage).some(
      (cleanupError) => cleanupError.cause === listingFailure,
    )).toBe(true);
    expect(harness.cacheStorage.stores.has(marker!.currentCacheName)).toBe(true);
    expect(await readMetadata(harness.cacheStorage)).toEqual(marker);
    second.dispose();
  });

  it('keeps a committed activation successful and retries deferred retention cleanup', async () => {
    const raw = await rawManifest();
    const orphanName = `${MODEL_CACHE_ACTIVE_PREFIX}0.8.0:deferred-orphan:simd`;
    const harness = createHarness();
    await harness.cacheStorage.open(orphanName);
    const deleteFailure = new Error('temporary retention delete failure');
    const originalDelete = harness.cacheStorage.delete.bind(harness.cacheStorage);
    let failOnce = true;
    vi.spyOn(harness.cacheStorage, 'delete').mockImplementation(async (cacheName) => {
      if (cacheName === orphanName && failOnce) {
        failOnce = false;
        throw deleteFailure;
      }
      return originalDelete(cacheName);
    });

    const first = await install(raw, harness);

    expect(await readMetadata(harness.cacheStorage)).toMatchObject({
      currentVersionKey: cacheNamesForManifest(parseRuntimeManifest(raw), 'txn-1').versionKey,
    });
    expect(await harness.cacheStorage.keys()).toContain(orphanName);
    expect(getDeferredModelCacheCleanupErrors(harness.cacheStorage)).toHaveLength(1);
    expect(getDeferredModelCacheCleanupErrors(harness.cacheStorage)[0]?.cause).toBe(deleteFailure);
    first.dispose();

    const second = await install(raw, harness);

    expect(await harness.cacheStorage.keys()).not.toContain(orphanName);
    expect(getDeferredModelCacheCleanupErrors(harness.cacheStorage)).toEqual([]);
    expect(harness.fetchRuntime).toHaveBeenCalledTimes(4);
    second.dispose();
  });
});

describe('cross-Realm and hostile browser boundaries', () => {
  it('serializes callers globally so an aborted transaction cannot delete a waiting commit', async () => {
    const raw = await rawManifest();
    const cacheStorage = new MemoryCacheStorage();
    const globalLock = new FakeGlobalExclusiveLock();
    const controllerA = new AbortController();
    let enterSelfTestA!: () => void;
    let releaseSelfTestA!: () => void;
    const selfTestEntered = new Promise<void>((resolve) => { enterSelfTestA = resolve; });
    const selfTestRelease = new Promise<void>((resolve) => { releaseSelfTestA = resolve; });
    const harnessA = createHarness({
      cacheStorage,
      withExclusiveLock: globalLock.run,
      createTransactionId: () => 'realm-a',
    }, async () => {
      enterSelfTestA();
      await selfTestRelease;
      if (controllerA.signal.aborted) throw controllerA.signal.reason;
    });
    const harnessB = createHarness({
      cacheStorage,
      withExclusiveLock: globalLock.run,
      createTransactionId: () => 'realm-b',
    });

    const installA = install(raw, harnessA, { signal: controllerA.signal });
    await selfTestEntered;
    const installB = install(raw, harnessB);
    controllerA.abort(new DOMException('realm A cancelled', 'AbortError'));
    releaseSelfTestA();

    await expectCode(installA, 'ABORTED');
    const runtimeB = await installB;
    const metadata = await readMetadata(cacheStorage);
    const current = metadata?.versions.find(
      (record) => record.versionKey === metadata.currentVersionKey,
    );

    expect(globalLock.maxActiveCount).toBe(1);
    expect(new Set(globalLock.names)).toEqual(new Set([MODEL_CACHE_GLOBAL_LOCK]));
    expect(harnessA.selfTest).toHaveBeenCalledTimes(1);
    expect(harnessB.selfTest).toHaveBeenCalledTimes(1);
    expect(current).toBeDefined();
    expect(cacheStorage.stores.has(current!.cacheName)).toBe(true);
    runtimeB.dispose();
  });

  it('keeps each locked caller baseUrl, selfTest, signal, and disposable lease independent', async () => {
    const raw = await rawManifest();
    const cacheStorage = new MemoryCacheStorage();
    const globalLock = new FakeGlobalExclusiveLock();
    const baseA = 'https://realm-a.example.test/runtime/';
    const baseB = 'https://realm-b.example.test/runtime/';
    const harnessA = createHarness({
      cacheStorage,
      withExclusiveLock: globalLock.run,
      createTransactionId: () => 'success-a',
    });
    const harnessB = createHarness({
      cacheStorage,
      withExclusiveLock: globalLock.run,
      createTransactionId: () => 'success-b',
    });

    const [runtimeA, runtimeB] = await Promise.all([
      installAt(baseA, raw, harnessA),
      installAt(baseB, raw, harnessB),
    ]);
    const metadata = await readMetadata(cacheStorage) as ActiveMetadata & {
      versions: Array<MetadataRecord & { baseUrl?: string }>;
    };
    const current = metadata.versions.find(
      (record) => record.versionKey === metadata.currentVersionKey,
    );

    expect(harnessA.selfTest).toHaveBeenCalledTimes(1);
    expect(harnessB.selfTest).toHaveBeenCalledTimes(1);
    expect(harnessA.fetchRuntime).toHaveBeenCalledTimes(4);
    expect(harnessB.fetchRuntime).toHaveBeenCalledTimes(4);
    expect(current?.baseUrl).toBe(baseB);
    expect(new Set([
      ...runtimeA.artifacts.map(({ url }) => url),
      ...runtimeB.artifacts.map(({ url }) => url),
    ]).size).toBe(8);
    runtimeA.dispose();
    runtimeB.dispose();
  });

  it('preserves the old marker and active cache on transient digest failure before quota', async () => {
    const raw = await rawManifest();
    const cacheStorage = new MemoryCacheStorage();
    const globalLock = new FakeGlobalExclusiveLock();
    const firstHarness = createHarness({
      cacheStorage,
      withExclusiveLock: globalLock.run,
      createTransactionId: () => 'digest-seed',
    });
    const first = await install(raw, firstHarness);
    first.dispose();
    const oldMetadata = await readMetadata(cacheStorage);
    const oldRecord = oldMetadata?.versions.find(
      (record) => record.versionKey === oldMetadata.currentVersionKey,
    );
    const oldStore = cacheStorage.stores.get(oldRecord!.cacheName);
    const transientFailure = new Error('crypto service temporarily unavailable');
    const estimateStorage = vi.fn(async () => ({ usage: 100, quota: 100 }));
    const secondHarness = createHarness({
      cacheStorage,
      withExclusiveLock: globalLock.run,
      createTransactionId: () => 'digest-retry',
      digest: async () => { throw transientFailure; },
      estimateStorage,
    });

    const failure = await expectCode(install(raw, secondHarness), 'MODEL_INTEGRITY_FAILED');

    expect(failure.cause).toBe(transientFailure);
    expect(estimateStorage).not.toHaveBeenCalled();
    expect(await readMetadata(cacheStorage)).toEqual(oldMetadata);
    expect(cacheStorage.stores.get(oldRecord!.cacheName)).toBe(oldStore);
  });

  it('preserves the old marker and active cache on transient cache read failure before quota', async () => {
    const raw = await rawManifest();
    const cacheStorage = new MemoryCacheStorage();
    const globalLock = new FakeGlobalExclusiveLock();
    const firstHarness = createHarness({
      cacheStorage,
      withExclusiveLock: globalLock.run,
      createTransactionId: () => 'read-seed',
    });
    const first = await install(raw, firstHarness);
    first.dispose();
    const oldMetadata = await readMetadata(cacheStorage);
    const oldRecord = oldMetadata?.versions.find(
      (record) => record.cacheName === oldMetadata.currentCacheName,
    );
    const oldStore = cacheStorage.stores.get(oldRecord!.cacheName)!;
    const transientFailure = new Error('Cache.match temporarily unavailable');
    vi.spyOn(oldStore, 'match').mockRejectedValue(transientFailure);
    const estimateStorage = vi.fn(async () => ({ usage: 100, quota: 100 }));
    const secondHarness = createHarness({
      cacheStorage,
      withExclusiveLock: globalLock.run,
      createTransactionId: () => 'read-retry',
      estimateStorage,
    });

    const failure = await expectCode(install(raw, secondHarness), 'MODEL_ACTIVATION_FAILED');

    expect(failure.cause).toBe(transientFailure);
    expect(estimateStorage).not.toHaveBeenCalled();
    expect(await readMetadata(cacheStorage)).toEqual(oldMetadata);
    expect(cacheStorage.stores.get(oldRecord!.cacheName)).toBe(oldStore);
  });

  it('ignores wire Content-Length for gzip/br decoded bodies', async () => {
    const raw = await rawManifest();
    const harness = createHarness({
      fetch: vi.fn(async (input) => {
        const bytes = ARTIFACT_BYTES.get(artifactNameFromRequest(input))!;
        return new Response(arrayBufferOf(bytes), {
          headers: {
            'Content-Encoding': artifactNameFromRequest(input).endsWith('.wasm') ? 'br' : 'gzip',
            'Content-Length': String(bytes.byteLength + 1_000),
          },
        });
      }),
    });

    const runtime = await install(raw, harness);

    expect(harness.selfTest).toHaveBeenCalledTimes(1);
    runtime.dispose();
  });

  it('cancels a no-length stream immediately after expectedSize + 1 bytes', async () => {
    const raw = await rawManifest();
    const firstName = 'sherpa-onnx-asr.js';
    const expected = ARTIFACT_BYTES.get(firstName)!;
    let producedBytes = 0;
    let cancelled = false;
    const chunks = [expected, new Uint8Array([0xff]), new Uint8Array(4_096)];
    const harness = createHarness({
      fetch: vi.fn(async (input) => {
        if (artifactNameFromRequest(input) !== firstName) throw new Error('unexpected fetch');
        let index = 0;
        return new Response(new ReadableStream<Uint8Array>({
          pull(controller) {
            const chunk = chunks[index];
            index += 1;
            if (!chunk) {
              controller.close();
              return;
            }
            producedBytes += chunk.byteLength;
            controller.enqueue(chunk);
          },
          cancel() {
            cancelled = true;
          },
        }, { highWaterMark: 0 }));
      }),
    });

    await expectCode(install(raw, harness), 'MODEL_INTEGRITY_FAILED');

    expect(producedBytes).toBe(expected.byteLength + 1);
    expect(cancelled).toBe(true);
  });

  it.each([
    ['direct', new DOMException('quota exhausted', 'QuotaExceededError')],
    ['nested', new Error('cache put failed', {
      cause: new DOMException('quota exhausted', 'QuotaExceededError'),
    })],
  ])('maps %s Cache.put quota failure', async (_label, quotaFailure) => {
    const raw = await rawManifest();
    const harness = createHarness();
    const originalOpen = harness.cacheStorage.open.bind(harness.cacheStorage);
    vi.spyOn(harness.cacheStorage, 'open').mockImplementation(async (cacheName) => {
      const cache = await originalOpen(cacheName);
      if (cacheName.startsWith('word-quest-asr-staging:')) {
        vi.spyOn(cache, 'put').mockRejectedValue(quotaFailure);
      }
      return cache;
    });

    const failure = await expectCode(install(raw, harness), 'STORAGE_QUOTA_EXCEEDED');

    expect(failure.cause).toBe(quotaFailure instanceof DOMException
      ? quotaFailure
      : quotaFailure.cause);
  });

  it('drops a fake recent cache instead of retaining an unverified metadata record', async () => {
    const raw = await rawManifest();
    const fakeRecent = historicalRecord('9', 900);
    const harness = createHarness();
    await harness.cacheStorage.open(fakeRecent.cacheName);
    await seedMetadata(harness.cacheStorage, metadataFor([fakeRecent]));

    const runtime = await install(raw, harness);
    const metadata = await readMetadata(harness.cacheStorage);

    expect(metadata?.versions).toHaveLength(1);
    expect(metadata?.versions[0]?.cacheName).not.toBe(fakeRecent.cacheName);
    expect(await harness.cacheStorage.keys()).not.toContain(fakeRecent.cacheName);
    runtime.dispose();
  });

  it.each([
    ['single evil name', 'evil', [
      { ...VERIFIED_ARTIFACT_IDENTITIES[0], path: 'evil.bin' },
    ]],
    ['missing artifact', 'missing', VERIFIED_ARTIFACT_IDENTITIES.slice(0, 3)],
    ['extra artifact', 'extra', [
      ...VERIFIED_ARTIFACT_IDENTITIES,
      { ...VERIFIED_ARTIFACT_IDENTITIES[0], path: 'extra.bin' },
    ]],
    ['reordered artifacts', 'reordered', [
      VERIFIED_ARTIFACT_IDENTITIES[1],
      VERIFIED_ARTIFACT_IDENTITIES[0],
      VERIFIED_ARTIFACT_IDENTITIES[2],
      VERIFIED_ARTIFACT_IDENTITIES[3],
    ]],
    ['legal but wrong name', 'wrong-name', VERIFIED_ARTIFACT_IDENTITIES.map(
      (artifact, index) => index === 0 ? { ...artifact, path: 'renamed-loader.js' } : artifact,
    )],
  ])('salvages current and verified recent while dropping a bad non-current with %s', async (
    _label,
    id,
    artifacts,
  ) => {
    const raw = await rawManifest();
    const harness = createHarness();
    const seededCurrent = await install(raw, harness);
    seededCurrent.dispose();
    const originalMarker = await readMetadata(harness.cacheStorage);
    const current = originalMarker!.versions.find(
      (record) => record.cacheName === originalMarker!.currentCacheName,
    )!;
    const verifiedRecent = historicalRecord(`${id}-verified`, 800);
    const invalidRecent: MetadataRecord = {
      ...historicalRecord(`${id}-invalid`, 900),
      artifacts: artifacts.map((artifact) => ({ ...artifact })),
    };
    await seedActiveRecordCaches(harness.cacheStorage, [verifiedRecent, invalidRecent]);
    await seedMetadata(harness.cacheStorage, {
      schemaVersion: 1,
      currentVersionKey: current.versionKey,
      currentCacheName: current.cacheName,
      versions: [verifiedRecent, invalidRecent, current],
    });
    const metadataCache = harness.cacheStorage.stores.get(ACTIVE_RUNTIME_METADATA_CACHE)!;
    const markerDeleteSpy = vi.spyOn(metadataCache, 'delete');
    harness.fetchRuntime.mockClear();
    harness.selfTest.mockClear();

    const runtime = await install(raw, harness);
    const metadata = await readMetadata(harness.cacheStorage);

    expect(harness.fetchRuntime).not.toHaveBeenCalled();
    expect(harness.selfTest).toHaveBeenCalledTimes(1);
    expect(metadata?.currentCacheName).toBe(current.cacheName);
    expect(metadata?.versions.map(({ cacheName }) => cacheName)).toEqual([
      verifiedRecent.cacheName,
      current.cacheName,
    ]);
    expect(markerDeleteSpy).not.toHaveBeenCalled();
    expect(await harness.cacheStorage.keys()).toContain(current.cacheName);
    expect(await harness.cacheStorage.keys()).toContain(verifiedRecent.cacheName);
    expect(await harness.cacheStorage.keys()).not.toContain(invalidRecent.cacheName);
    runtime.dispose();
  });

  it('invalidates an ambiguous marker with duplicate raw current pointers', async () => {
    const raw = await rawManifest();
    const harness = createHarness();
    const seededCurrent = await install(raw, harness);
    seededCurrent.dispose();
    const originalMarker = await readMetadata(harness.cacheStorage);
    const current = originalMarker!.versions.find(
      (record) => record.cacheName === originalMarker!.currentCacheName,
    )!;
    const duplicateCurrent: MetadataRecord = {
      ...current,
      activatedAt: current.activatedAt + 1,
    };
    await seedMetadata(harness.cacheStorage, {
      schemaVersion: 1,
      currentVersionKey: current.versionKey,
      currentCacheName: current.cacheName,
      versions: [current, duplicateCurrent],
    });
    harness.fetchRuntime.mockClear();
    harness.selfTest.mockClear();

    const repaired = await install(raw, harness);
    const repairedMarker = await readMetadata(harness.cacheStorage);

    expect(harness.fetchRuntime).toHaveBeenCalledTimes(4);
    expect(harness.selfTest).toHaveBeenCalledTimes(1);
    expect(repairedMarker?.currentCacheName).not.toBe(current.cacheName);
    expect(await harness.cacheStorage.keys()).not.toContain(current.cacheName);
    repaired.dispose();
  });

  it('retains only the newest eligible verified non-current record', async () => {
    const raw = await rawManifest();
    const harness = createHarness();
    const seededCurrent = await install(raw, harness);
    seededCurrent.dispose();
    const originalMarker = await readMetadata(harness.cacheStorage);
    const current = originalMarker!.versions.find(
      (record) => record.cacheName === originalMarker!.currentCacheName,
    )!;
    const older = historicalRecord('eligible-older', 700);
    const newest = historicalRecord('eligible-newest', 900);
    await seedActiveRecordCaches(harness.cacheStorage, [older, newest]);
    await seedMetadata(harness.cacheStorage, {
      schemaVersion: 1,
      currentVersionKey: current.versionKey,
      currentCacheName: current.cacheName,
      versions: [older, newest, current],
    });
    harness.fetchRuntime.mockClear();
    harness.selfTest.mockClear();

    const runtime = await install(raw, harness);
    const metadata = await readMetadata(harness.cacheStorage);

    expect(harness.fetchRuntime).not.toHaveBeenCalled();
    expect(harness.selfTest).toHaveBeenCalledTimes(1);
    expect(metadata?.versions.map(({ cacheName }) => cacheName)).toEqual([
      newest.cacheName,
      current.cacheName,
    ]);
    expect(await harness.cacheStorage.keys()).not.toContain(older.cacheName);
    expect(await harness.cacheStorage.keys()).toContain(newest.cacheName);
    expect(await harness.cacheStorage.keys()).toContain(current.cacheName);
    runtime.dispose();
  });

  it.each(['missing', 'corrupt'] as const)(
    'falls back to an older verified recent when the newer cache is %s',
    async (newerState) => {
      const raw = await rawManifest();
      const harness = createHarness();
      const seededCurrent = await install(raw, harness);
      seededCurrent.dispose();
      const originalMarker = await readMetadata(harness.cacheStorage);
      const current = originalMarker!.versions.find(
        (record) => record.cacheName === originalMarker!.currentCacheName,
      )!;
      const older = historicalRecord(`fallback-older-${newerState}`, 800);
      const newer = historicalRecord(`fallback-newer-${newerState}`, 900);
      await seedActiveRecordCaches(
        harness.cacheStorage,
        newerState === 'missing' ? [older] : [older, newer],
      );
      if (newerState === 'corrupt') {
        const newerCache = harness.cacheStorage.stores.get(newer.cacheName)!;
        const artifact = newer.artifacts[0]!;
        const original = ARTIFACT_BYTES.get(artifact.path)!;
        const corrupt = original.map((value, index) => index === 0 ? value ^ 0xff : value);
        await newerCache.put(
          new URL(artifact.path, newer.baseUrl),
          new Response(arrayBufferOf(corrupt)),
        );
      }
      await seedMetadata(harness.cacheStorage, {
        schemaVersion: 1,
        currentVersionKey: current.versionKey,
        currentCacheName: current.cacheName,
        versions: [older, newer, current],
      });
      harness.fetchRuntime.mockClear();
      harness.selfTest.mockClear();

      const runtime = await install(raw, harness);
      const metadata = await readMetadata(harness.cacheStorage);

      expect(harness.fetchRuntime).not.toHaveBeenCalled();
      expect(harness.selfTest).toHaveBeenCalledTimes(1);
      expect(metadata?.currentCacheName).toBe(current.cacheName);
      expect(metadata?.versions.map(({ cacheName }) => cacheName)).toEqual([
        older.cacheName,
        current.cacheName,
      ]);
      expect(await harness.cacheStorage.keys()).toContain(current.cacheName);
      expect(await harness.cacheStorage.keys()).toContain(older.cacheName);
      expect(await harness.cacheStorage.keys()).not.toContain(newer.cacheName);
      runtime.dispose();
    },
  );

  it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid metadata activatedAt %s',
    async (activatedAt) => {
      const raw = await rawManifest();
      const parsed = parseRuntimeManifest(raw);
      const harness = createHarness();
      const names = cacheNamesForManifest(parsed, 'bad-old');
      const active = await harness.cacheStorage.open(names.active);
      for (const artifact of parsed.artifacts) {
        await active.put(
          artifactUrl(artifact.path),
          new Response(arrayBufferOf(ARTIFACT_BYTES.get(artifact.path)!)),
        );
      }
      await seedMetadata(harness.cacheStorage, metadataFor([{
        versionKey: names.versionKey,
        runtimeVersion: parsed.runtimeVersion,
        modelVersion: parsed.modelVersion,
        variant: parsed.variant,
        cacheName: names.active,
        activatedAt,
        baseUrl: BASE_URL,
        artifacts: parsed.artifacts.map((artifact) => ({ ...artifact })),
      }]));

      const runtime = await install(raw, harness);

      expect(harness.fetchRuntime).toHaveBeenCalledTimes(4);
      expect((await readMetadata(harness.cacheStorage))?.versions[0]?.activatedAt).toBe(1_000);
      runtime.dispose();
    },
  );

  it('cleans orphan staging and backup caches while holding the global lock', async () => {
    const raw = await rawManifest();
    const harness = createHarness();
    await harness.cacheStorage.open('word-quest-asr-staging:old-version:old-txn');
    await harness.cacheStorage.open('word-quest-asr-backup:old-version:old-txn');
    await harness.cacheStorage.open('app-shell-v7');

    const runtime = await install(raw, harness);
    const cacheNames = await harness.cacheStorage.keys();

    expect(cacheNames.some((name) => name.startsWith('word-quest-asr-staging:'))).toBe(false);
    expect(cacheNames.some((name) => name.startsWith('word-quest-asr-backup:'))).toBe(false);
    expect(cacheNames).toContain('app-shell-v7');
    runtime.dispose();
  });

  it('treats extra active entries as corrupt and repairs with a clean generation', async () => {
    const raw = await rawManifest();
    const harness = createHarness();
    const first = await install(raw, harness);
    first.dispose();
    const firstMetadata = await readMetadata(harness.cacheStorage);
    const firstRecord = firstMetadata?.versions.find(
      (record) => record.versionKey === firstMetadata.currentVersionKey,
    );
    const firstActive = harness.cacheStorage.stores.get(firstRecord!.cacheName)!;
    await firstActive.put('https://assets.example.test/asr/runtime/extra.bin', new Response('junk'));

    const second = await install(raw, harness);
    const secondMetadata = await readMetadata(harness.cacheStorage);
    const secondRecord = secondMetadata?.versions.find(
      (record) => record.versionKey === secondMetadata.currentVersionKey,
    );
    const secondActive = harness.cacheStorage.stores.get(secondRecord!.cacheName)!;

    expect(harness.fetchRuntime).toHaveBeenCalledTimes(8);
    expect(secondRecord?.cacheName).not.toBe(firstRecord?.cacheName);
    expect(await secondActive.keys()).toHaveLength(4);
    second.dispose();
  });
});
