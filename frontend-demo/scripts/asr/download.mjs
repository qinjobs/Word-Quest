import { createHash, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { loadManifest } from './manifest.mjs';

const NO_FOLLOW = fsConstants.O_NOFOLLOW ?? 0;
const READ_ONLY_NO_FOLLOW = fsConstants.O_RDONLY | NO_FOLLOW;
const CREATE_EXCLUSIVE_NO_FOLLOW = fsConstants.O_RDWR
  | fsConstants.O_CREAT
  | fsConstants.O_EXCL
  | NO_FOLLOW;
const HASH_BUFFER_SIZE = 64 * 1024;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SCRIPT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ANDROID_APP_ROOT = path.join(SCRIPT_ROOT, 'android', 'app');
const ANDROID_ASSET_ROOT = path.join(ANDROID_APP_ROOT, 'src', 'main', 'assets', 'asr', 'model');
const ANDROID_RUNTIME_LOCK_PATH = path.join(SCRIPT_ROOT, 'asr', 'android-runtime.lock.json');
const execFileAsync = promisify(execFile);

export class ArtifactDownloadError extends Error {
  constructor(code, message, cause) {
    super(`${code}: ${message}`, cause === undefined ? undefined : { cause });
    this.name = 'ArtifactDownloadError';
    this.code = code;
  }
}

function isAbort(error, signal) {
  return Boolean(
    signal?.aborted
    || error?.name === 'AbortError'
    || error?.code === 'ABORT_ERR',
  );
}

function cancellationError(cause, signal) {
  const originalCause = cause ?? signal?.reason ?? new Error('Download cancelled');
  return new ArtifactDownloadError(
    'SESSION_CANCELLED',
    'ASR artifact download was cancelled',
    originalCause,
  );
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw cancellationError(signal.reason, signal);
}

function integrityError(artifact, detail, cause) {
  return new ArtifactDownloadError(
    'MODEL_INTEGRITY_FAILED',
    `${artifact.name ?? 'artifact'} ${detail}`,
    cause,
  );
}

function downloadError(artifact, detail, cause) {
  return new ArtifactDownloadError(
    'MODEL_DOWNLOAD_FAILED',
    `${artifact.name ?? 'artifact'} ${detail}`,
    cause,
  );
}

function causeWithCode(message, code) {
  return Object.assign(new Error(message), { code });
}

function combineCleanupCauses(previous, cleanupCause) {
  if (!previous) return cleanupCause;
  const causes = previous instanceof AggregateError
    ? [...previous.errors, cleanupCause]
    : [previous, cleanupCause];
  return new AggregateError(
    causes,
    'Multiple download cleanup operations failed',
  );
}

function attachCleanupCause(primaryError, cleanupCause) {
  primaryError.cleanupCause = combineCleanupCauses(
    primaryError.cleanupCause,
    cleanupCause,
  );
}

function identityOf(stats) {
  return { dev: stats.dev, ino: stats.ino };
}

function sameIdentity(left, right) {
  return Boolean(left && right && left.dev === right.dev && left.ino === right.ino);
}

function isWithin(rootPath, candidatePath) {
  const relative = path.relative(rootPath, candidatePath);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function isLoopbackHostname(hostname) {
  return hostname === 'localhost'
    || hostname === '127.0.0.1'
    || hostname === '::1'
    || hostname === '[::1]';
}

function validateArtifactUrl(value, label) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch (cause) {
    throw new TypeError(`${label} must be a valid URL`, { cause });
  }
  if (parsed.username || parsed.password) {
    throw new TypeError(`${label} must not contain credentials`);
  }
  if (parsed.protocol === 'https:') return parsed;
  if (parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname)) return parsed;
  throw new TypeError(`${label} must use HTTPS (HTTP is allowed only for loopback tests)`);
}

function validateUrlForRedirectPolicy(value, label, allowLoopbackHttp) {
  const parsed = validateArtifactUrl(value, label);
  if (!allowLoopbackHttp && parsed.protocol !== 'https:') {
    throw new TypeError(`${label} must remain HTTPS; redirect downgrade is forbidden`);
  }
  return parsed;
}

function responseLocation(response) {
  if (typeof response?.headers?.get === 'function') {
    return response.headers.get('location');
  }
  const headers = response?.headers;
  if (!headers || typeof headers !== 'object') return undefined;
  return headers.location ?? headers.Location;
}

async function fetchWithRedirectPolicy(fetchImpl, initialUrl, signal) {
  const initial = validateArtifactUrl(initialUrl, 'initial artifact URL');
  const allowLoopbackHttp = initial.protocol === 'http:';
  const visited = new Set([initial.href]);
  let current = initial;
  let redirectCount = 0;

  while (true) {
    throwIfAborted(signal);
    const response = await fetchImpl(current.href, { signal, redirect: 'manual' });
    throwIfAborted(signal);
    if (!response || !REDIRECT_STATUSES.has(response.status)) {
      if (response?.url) {
        validateUrlForRedirectPolicy(
          response.url,
          'final response URL',
          allowLoopbackHttp,
        );
      }
      return response;
    }

    const location = responseLocation(response);
    if (typeof location !== 'string' || location.length === 0) {
      throw causeWithCode('Redirect response is missing Location', 'ERR_INVALID_REDIRECT');
    }
    if (redirectCount >= MAX_REDIRECTS) {
      throw causeWithCode(`Redirect limit exceeded (${MAX_REDIRECTS})`, 'ERR_TOO_MANY_REDIRECTS');
    }

    let next;
    try {
      next = new URL(location, current);
    } catch (cause) {
      throw new TypeError('Redirect Location must resolve to a valid URL', { cause });
    }
    next = validateUrlForRedirectPolicy(next.href, 'redirect URL', allowLoopbackHttp);
    if (visited.has(next.href)) {
      throw causeWithCode(`Redirect loop detected at ${next.href}`, 'ERR_REDIRECT_LOOP');
    }
    visited.add(next.href);
    redirectCount += 1;
    current = next;
  }
}

function validateDownloadDescriptor(artifact) {
  if (
    artifact === null
    || typeof artifact !== 'object'
    || !Number.isSafeInteger(artifact.sizeBytes)
    || artifact.sizeBytes <= 0
    || typeof artifact.sha256 !== 'string'
    || !/^[0-9a-f]{64}$/.test(artifact.sha256)
    || !Array.isArray(artifact.urls)
    || artifact.urls.length === 0
    || typeof artifact.cacheRoot !== 'string'
    || !path.isAbsolute(artifact.cacheRoot)
  ) {
    throw new TypeError('Invalid ASR artifact descriptor');
  }
  artifact.urls.forEach((url, index) => {
    if (typeof url !== 'string' || url.length === 0) {
      throw new TypeError(`artifact.urls[${index}] must be a non-empty URL`);
    }
    validateArtifactUrl(url, `artifact.urls[${index}]`);
  });
}

function snapshotDownloadDescriptor(artifact) {
  return Object.freeze({
    name: artifact.name,
    kind: artifact.kind,
    sizeBytes: artifact.sizeBytes,
    sha256: artifact.sha256,
    cacheRoot: artifact.cacheRoot,
    urls: Object.freeze([...artifact.urls]),
  });
}

async function lstatOrMissing(filePath) {
  try {
    return await fs.lstat(filePath);
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined;
    throw error;
  }
}

async function ensureSafeTargetParent(artifact, cacheRoot, targetPath) {
  const resolvedRoot = path.resolve(cacheRoot);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget === resolvedRoot || !isWithin(resolvedRoot, resolvedTarget)) {
    throw downloadError(
      artifact,
      `target is outside cache root: ${resolvedTarget}`,
      causeWithCode('Target escapes cache root', 'EACCES'),
    );
  }

  let rootStats = await lstatOrMissing(resolvedRoot);
  if (!rootStats) {
    try {
      await fs.mkdir(resolvedRoot, { recursive: true, mode: 0o700 });
      rootStats = await fs.lstat(resolvedRoot);
    } catch (cause) {
      throw downloadError(artifact, `cannot create cache root ${resolvedRoot}`, cause);
    }
  }
  if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
    throw downloadError(
      artifact,
      `cache root must be a real directory: ${resolvedRoot}`,
      causeWithCode('Cache root is not a real directory', 'ENOTDIR'),
    );
  }

  let canonicalRoot;
  try {
    canonicalRoot = await fs.realpath(resolvedRoot);
  } catch (cause) {
    throw downloadError(artifact, `cannot resolve cache root ${resolvedRoot}`, cause);
  }

  const targetParent = path.dirname(resolvedTarget);
  const relativeParent = path.relative(resolvedRoot, targetParent);
  if (relativeParent.startsWith('..') || path.isAbsolute(relativeParent)) {
    throw downloadError(
      artifact,
      `target parent is outside cache root: ${targetParent}`,
      causeWithCode('Target parent escapes cache root', 'EACCES'),
    );
  }

  let current = resolvedRoot;
  const components = relativeParent === '' ? [] : relativeParent.split(path.sep);
  for (const component of components) {
    current = path.join(current, component);
    let stats = await lstatOrMissing(current);
    if (!stats) {
      try {
        await fs.mkdir(current, { mode: 0o700 });
      } catch (cause) {
        if (cause?.code !== 'EEXIST') {
          throw downloadError(artifact, `cannot create cache directory ${current}`, cause);
        }
      }
      try {
        stats = await fs.lstat(current);
      } catch (cause) {
        throw downloadError(artifact, `cannot inspect cache directory ${current}`, cause);
      }
    }
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      throw downloadError(
        artifact,
        `cache path component must be a real directory: ${current}`,
        causeWithCode('Cache path component is not a directory', 'ENOTDIR'),
      );
    }
    let canonicalCurrent;
    try {
      canonicalCurrent = await fs.realpath(current);
    } catch (cause) {
      throw downloadError(artifact, `cannot resolve cache directory ${current}`, cause);
    }
    if (!isWithin(canonicalRoot, canonicalCurrent)) {
      throw downloadError(
        artifact,
        `canonical cache directory escapes root: ${canonicalCurrent}`,
        causeWithCode('Canonical cache path escapes root', 'EACCES'),
      );
    }
  }

  return { cacheRoot: canonicalRoot, targetParent: current };
}

async function hashHandle(handle, signal) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(HASH_BUFFER_SIZE);
  let position = 0;
  while (true) {
    throwIfAborted(signal);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
    throwIfAborted(signal);
    if (bytesRead === 0) break;
    hash.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
  }
  return { sha256: hash.digest('hex'), sizeBytes: position };
}

async function openNoFollow(
  filePath,
  flags,
  mode,
  closeHandle = async (handle) => handle.close(),
) {
  const handle = await fs.open(filePath, flags, mode);
  try {
    const [pathStats, handleStats] = await Promise.all([
      fs.lstat(filePath),
      handle.stat(),
    ]);
    if (
      pathStats.isSymbolicLink()
      || !pathStats.isFile()
      || !handleStats.isFile()
      || !sameIdentity(identityOf(pathStats), identityOf(handleStats))
    ) {
      throw causeWithCode('Path is not the opened regular file', 'ELOOP');
    }
    return { handle, identity: identityOf(handleStats), stats: handleStats };
  } catch (error) {
    try {
      await closeHandle(handle);
    } catch (cleanupCause) {
      attachCleanupCause(error, cleanupCause);
    }
    throw error;
  }
}

async function inspectExistingTarget(
  artifact,
  targetPath,
  signal,
  closeHandle = async (handle) => handle.close(),
) {
  throwIfAborted(signal);
  let pathStats;
  try {
    pathStats = await fs.lstat(targetPath);
  } catch (error) {
    if (error?.code === 'ENOENT') return { state: 'missing' };
    throw downloadError(artifact, `cannot inspect existing target ${targetPath}`, error);
  }
  if (pathStats.isSymbolicLink() || !pathStats.isFile()) {
    throw downloadError(
      artifact,
      `existing target must be a regular non-symlink file: ${targetPath}`,
      causeWithCode('Existing target is not a regular file', 'ELOOP'),
    );
  }

  let opened;
  let operationError;
  try {
    opened = await openNoFollow(targetPath, READ_ONLY_NO_FOLLOW, undefined, closeHandle);
    if (opened.stats.size !== artifact.sizeBytes) {
      return { state: 'invalid', identity: opened.identity };
    }
    const actual = await hashHandle(opened.handle, signal);
    throwIfAborted(signal);
    return {
      state: actual.sizeBytes === artifact.sizeBytes && actual.sha256 === artifact.sha256
        ? 'verified'
        : 'invalid',
      identity: opened.identity,
    };
  } catch (error) {
    operationError = error instanceof ArtifactDownloadError
      ? error
      : downloadError(artifact, `cannot verify existing target ${targetPath}`, error);
    if (operationError !== error && error?.cleanupCause) {
      attachCleanupCause(operationError, error.cleanupCause);
    }
    throw operationError;
  } finally {
    if (opened) {
      try {
        await closeHandle(opened.handle);
      } catch (cleanupCause) {
        if (operationError) attachCleanupCause(operationError, cleanupCause);
        else {
          throw downloadError(
            artifact,
            `cannot close existing target ${targetPath}`,
            cleanupCause,
          );
        }
      }
    }
  }
}

async function unlinkIfIdentity(filePath, expectedIdentity) {
  let stats;
  try {
    stats = await fs.lstat(filePath);
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
  if (!sameIdentity(identityOf(stats), expectedIdentity)) return false;
  await fs.unlink(filePath);
  return true;
}

async function removeInvalidExistingTarget(artifact, targetPath, identity) {
  try {
    const removed = await unlinkIfIdentity(targetPath, identity);
    if (!removed) {
      throw causeWithCode('Existing target changed before removal', 'ESTALE');
    }
  } catch (cause) {
    throw downloadError(artifact, `cannot remove corrupt target ${targetPath}`, cause);
  }
}

async function openOwnedPartial(
  artifact,
  targetPath,
  closeHandle = async (handle) => handle.close(),
) {
  const partialPath = `${targetPath}.partial-${randomBytes(16).toString('hex')}`;
  try {
    const opened = await openNoFollow(
      partialPath,
      CREATE_EXCLUSIVE_NO_FOLLOW,
      0o600,
      closeHandle,
    );
    return { partialPath, ...opened };
  } catch (cause) {
    throw downloadError(artifact, `cannot claim partial file ${partialPath}`, cause);
  }
}

async function assertOwnedPartialPath(artifact, partialPath, expectedIdentity) {
  let stats;
  try {
    stats = await fs.lstat(partialPath);
  } catch (cause) {
    throw integrityError(artifact, `cannot inspect owned partial ${partialPath}`, cause);
  }
  if (
    stats.isSymbolicLink()
    || !stats.isFile()
    || !sameIdentity(identityOf(stats), expectedIdentity)
  ) {
    throw integrityError(
      artifact,
      `partial path no longer names the owned inode: ${partialPath}`,
      causeWithCode('Partial inode identity changed', 'ESTALE'),
    );
  }
}

async function verifyFinalPartialHandle(artifact, handle, expectedIdentity, signal) {
  let stats;
  try {
    stats = await handle.stat();
  } catch (cause) {
    throw integrityError(artifact, 'cannot stat final partial handle', cause);
  }
  if (!stats.isFile() || !sameIdentity(identityOf(stats), expectedIdentity)) {
    throw integrityError(
      artifact,
      'final partial handle identity changed',
      causeWithCode('Partial handle identity changed', 'ESTALE'),
    );
  }
  if (stats.size !== artifact.sizeBytes) {
    throw integrityError(
      artifact,
      'final partial size mismatch',
      new Error(`expected ${artifact.sizeBytes} bytes but found ${stats.size}`),
    );
  }
  let actual;
  try {
    actual = await hashHandle(handle, signal);
  } catch (cause) {
    if (cause instanceof ArtifactDownloadError) throw cause;
    throw integrityError(artifact, 'cannot hash final partial handle', cause);
  }
  if (actual.sizeBytes !== artifact.sizeBytes || actual.sha256 !== artifact.sha256) {
    throw integrityError(
      artifact,
      'final partial sha256 mismatch',
      new Error(`expected sha256 ${artifact.sha256} but found ${actual.sha256}`),
    );
  }
}

export async function writeAll(handle, bytes, position) {
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesWritten } = await handle.write(
      bytes,
      offset,
      bytes.length - offset,
      position + offset,
    );
    if (!Number.isInteger(bytesWritten) || bytesWritten <= 0) {
      throw new Error('File write made no forward progress');
    }
    offset += bytesWritten;
  }
}

async function writeAndVerifyResponse(artifact, response, handle, signal) {
  if (!response.body) throw new Error('HTTP response did not contain a body');
  await handle.truncate(0);
  const hash = createHash('sha256');
  let sizeBytes = 0;
  for await (const chunk of response.body) {
    throwIfAborted(signal);
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (sizeBytes + bytes.length > artifact.sizeBytes) {
      throw integrityError(
        artifact,
        'size mismatch',
        new Error(`expected ${artifact.sizeBytes} bytes but received more than that`),
      );
    }
    await writeAll(handle, bytes, sizeBytes);
    hash.update(bytes);
    sizeBytes += bytes.length;
  }
  throwIfAborted(signal);
  await handle.sync();
  throwIfAborted(signal);
  if (sizeBytes !== artifact.sizeBytes) {
    throw integrityError(
      artifact,
      'size mismatch',
      new Error(`expected ${artifact.sizeBytes} bytes but received ${sizeBytes}`),
    );
  }
  const actualHash = hash.digest('hex');
  if (actualHash !== artifact.sha256) {
    throw integrityError(
      artifact,
      'sha256 mismatch',
      new Error(`expected sha256 ${artifact.sha256} but received ${actualHash}`),
    );
  }
}

async function verifyPublishedTarget(artifact, targetPath, ownedIdentity) {
  let targetStats;
  try {
    targetStats = await fs.lstat(targetPath);
  } catch (cause) {
    throw integrityError(artifact, `cannot inspect published target ${targetPath}`, cause);
  }
  const targetIdentity = identityOf(targetStats);
  if (targetStats.isFile() && sameIdentity(targetIdentity, ownedIdentity)) return;

  throw integrityError(
    artifact,
    `published target does not match owned partial inode: ${targetPath}`,
    causeWithCode('Published inode identity mismatch', 'ESTALE'),
  );
}

export async function downloadArtifact(
  artifact,
  targetPath,
  {
    fetchImpl = globalThis.fetch,
    signal,
    cacheRoot = artifact?.cacheRoot,
    // Test/lifecycle injection only. The downloader keeps the owned handle,
    // re-hashes it, verifies partialPath inode identity, and rechecks the cache
    // parent after this hook; CLI exposes no hook or verification bypass.
    beforePublish = async () => {},
    // Deterministic lifecycle and cleanup injection for adversarial tests. The
    // post-link hook is followed by content and inode re-verification through
    // the owned FileHandle. CLI exposes none of these hooks, and production
    // defaults retain inode-identity checks before unlinking.
    afterLink = async () => {},
    closeOwnedHandle = async (handle) => handle.close(),
    removeOwnedPartial = unlinkIfIdentity,
  } = {},
) {
  validateDownloadDescriptor(artifact);
  const expected = snapshotDownloadDescriptor(artifact);
  if (cacheRoot !== expected.cacheRoot) {
    throw new TypeError('cacheRoot must match the artifact descriptor cacheRoot');
  }
  if (typeof targetPath !== 'string' || targetPath.length === 0) {
    throw new TypeError('targetPath must be a non-empty string');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl must be a function');
  if (typeof beforePublish !== 'function') {
    throw new TypeError('beforePublish must be a function');
  }
  if (typeof afterLink !== 'function') throw new TypeError('afterLink must be a function');
  if (typeof closeOwnedHandle !== 'function') {
    throw new TypeError('closeOwnedHandle must be a function');
  }
  if (typeof removeOwnedPartial !== 'function') {
    throw new TypeError('removeOwnedPartial must be a function');
  }
  throwIfAborted(signal);

  await ensureSafeTargetParent(expected, cacheRoot, targetPath);
  const existing = await inspectExistingTarget(
    expected,
    targetPath,
    signal,
    closeOwnedHandle,
  );
  throwIfAborted(signal);
  if (existing.state === 'verified') return { status: 'verified', targetPath };
  if (existing.state === 'invalid') {
    await removeInvalidExistingTarget(expected, targetPath, existing.identity);
  }

  let handle;
  let partialPath;
  let ownedIdentity;
  let operationError;
  let linkedTargetIdentity;
  try {
    const opened = await openOwnedPartial(expected, targetPath, closeOwnedHandle);
    ({ handle, partialPath, identity: ownedIdentity } = opened);

    let lastFailure;
    let lastIntegrityFailure;
    let verifiedUrl;
    for (const url of expected.urls) {
      throwIfAborted(signal);
      try {
        const response = await fetchWithRedirectPolicy(fetchImpl, url, signal);
        if (!response || response.ok !== true) {
          const status = response ? `${response.status} ${response.statusText}`.trim() : 'no response';
          throw new Error(`HTTP request failed: ${status}`);
        }
        await writeAndVerifyResponse(expected, response, handle, signal);
        verifiedUrl = url;
        break;
      } catch (error) {
        if (isAbort(error, signal) || error?.code === 'SESSION_CANCELLED') {
          throw error?.code === 'SESSION_CANCELLED' ? error : cancellationError(error, signal);
        }
        if (error?.code === 'MODEL_INTEGRITY_FAILED') lastIntegrityFailure = error;
        else lastFailure = error;
      }
    }
    if (!verifiedUrl) {
      if (lastIntegrityFailure) throw lastIntegrityFailure;
      throw downloadError(expected, 'all download URLs failed', lastFailure);
    }

    await beforePublish({ artifact: expected, targetPath, partialPath, signal });
    throwIfAborted(signal);
    await verifyFinalPartialHandle(expected, handle, ownedIdentity, signal);
    await assertOwnedPartialPath(expected, partialPath, ownedIdentity);
    await ensureSafeTargetParent(expected, cacheRoot, targetPath);
    throwIfAborted(signal);

    try {
      await fs.link(partialPath, targetPath);
      linkedTargetIdentity = ownedIdentity;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      const concurrent = await inspectExistingTarget(
        expected,
        targetPath,
        signal,
        closeOwnedHandle,
      );
      throwIfAborted(signal);
      if (concurrent.state !== 'verified') {
        throw downloadError(
          expected,
          `concurrent target is ${concurrent.state}; refusing to overwrite ${targetPath}`,
          error,
        );
      }
      throwIfAborted(signal);
      return { status: 'verified', targetPath, url: verifiedUrl };
    }

    await afterLink({ artifact: expected, targetPath, partialPath, signal });
    throwIfAborted(signal);
    await verifyFinalPartialHandle(expected, handle, ownedIdentity, signal);
    await verifyPublishedTarget(expected, targetPath, ownedIdentity);
    throwIfAborted(signal);
    return { status: 'downloaded', targetPath, url: verifiedUrl };
  } catch (error) {
    if (isAbort(error, signal) && error?.code !== 'SESSION_CANCELLED') {
      operationError = cancellationError(error, signal);
    } else if (error instanceof ArtifactDownloadError) {
      operationError = error;
    } else {
      operationError = downloadError(expected, `cannot finalize target ${targetPath}`, error);
    }
    if (linkedTargetIdentity) {
      try {
        await removeOwnedPartial(targetPath, linkedTargetIdentity);
      } catch (cleanupCause) {
        attachCleanupCause(operationError, cleanupCause);
      }
      linkedTargetIdentity = undefined;
    }
    throw operationError;
  } finally {
    let cleanupFailure;
    if (handle) {
      try {
        await closeOwnedHandle(handle);
      } catch (cleanupCause) {
        cleanupFailure = combineCleanupCauses(cleanupFailure, cleanupCause);
        if (operationError) attachCleanupCause(operationError, cleanupCause);
      }
    }
    if (partialPath && ownedIdentity) {
      try {
        await removeOwnedPartial(partialPath, ownedIdentity);
      } catch (cleanupCause) {
        cleanupFailure = combineCleanupCauses(cleanupFailure, cleanupCause);
        if (operationError) attachCleanupCause(operationError, cleanupCause);
      }
    }
    if (!operationError && cleanupFailure) {
      throw downloadError(
        expected,
        `cannot clean up download state for ${targetPath}`,
        cleanupFailure,
      );
    }
  }
}

export async function verifyArtifactFile(artifact, targetPath, { signal } = {}) {
  const result = await inspectExistingTarget(artifact, targetPath, signal);
  if (result.state === 'verified') return { status: 'verified', targetPath };
  if (result.state === 'missing') {
    throw integrityError(artifact, `is missing: ${targetPath}`);
  }
  throw integrityError(artifact, `failed integrity verification: ${targetPath}`);
}

function assertAndroidRuntimeLock(lock) {
  if (!lock || typeof lock !== 'object' || Array.isArray(lock) || lock.schemaVersion !== 1) {
    throw new TypeError('Android runtime lock must have schemaVersion 1');
  }
  if (typeof lock.runtimeVersion !== 'string' || !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(lock.runtimeVersion)) {
    throw new TypeError('Android runtime lock has an invalid runtimeVersion');
  }
  const extraction = lock.manualExtraction;
  if (!extraction || typeof extraction !== 'object' || Array.isArray(extraction)) {
    throw new TypeError('Android runtime lock is missing manualExtraction');
  }
  const archive = extraction.expectedArchive;
  if (!archive || typeof archive !== 'object' || !/^[a-zA-Z0-9._-]+$/.test(archive.fileName ?? '')) {
    throw new TypeError('Android runtime lock has an invalid expectedArchive');
  }
  if (!Number.isSafeInteger(archive.sizeBytes) || archive.sizeBytes <= 0 || !/^[0-9a-f]{64}$/.test(archive.sha256 ?? '')) {
    throw new TypeError('Android runtime lock has an invalid expectedArchive integrity record');
  }
  if (!Array.isArray(extraction.libraries) || extraction.libraries.length === 0) {
    throw new TypeError('Android runtime lock is missing native libraries');
  }
  for (const library of extraction.libraries) {
    if (
      !library || typeof library !== 'object'
      || !/^(arm64-v8a|armeabi-v7a|x86_64)$/.test(library.abi ?? '')
      || !/^lib[a-z0-9-]+\.so$/.test(library.name ?? '')
      || !Number.isSafeInteger(library.sizeBytes) || library.sizeBytes <= 0
      || !/^[0-9a-f]{64}$/.test(library.sha256 ?? '')
    ) {
      throw new TypeError('Android runtime lock contains an invalid native library record');
    }
  }
  return lock;
}

async function loadAndroidRuntimeLock() {
  let parsed;
  try {
    parsed = JSON.parse(await fs.readFile(ANDROID_RUNTIME_LOCK_PATH, 'utf8'));
  } catch (cause) {
    throw new Error(`Cannot read Android runtime lock: ${ANDROID_RUNTIME_LOCK_PATH}`, { cause });
  }
  return assertAndroidRuntimeLock(parsed);
}

function nativeArtifact(library) {
  return {
    kind: 'android-native-library',
    name: `${library.abi}/${library.name}`,
    sizeBytes: library.sizeBytes,
    sha256: library.sha256,
  };
}

function nativeLibraryTarget(library) {
  const flavor = {
    'arm64-v8a': 'arm64v8a',
    'armeabi-v7a': 'armeabiv7a',
    x86_64: 'x8664',
  }[library.abi];
  if (!flavor) throw new TypeError(`Unsupported Android ABI: ${library.abi}`);
  return path.join(ANDROID_APP_ROOT, 'src', flavor, 'jniLibs', library.abi, library.name);
}

async function assertRegularDestination(targetPath) {
  try {
    const stats = await fs.lstat(targetPath);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new Error(`Target must be a regular non-symlink file: ${targetPath}`);
    }
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    throw error;
  }
}

async function copyVerifiedArtifact(artifact, sourcePath, targetPath) {
  await verifyArtifactFile(artifact, sourcePath);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await assertRegularDestination(targetPath);
  await fs.copyFile(sourcePath, targetPath);
  await verifyArtifactFile(artifact, targetPath);
}

function modelManifest(manifest) {
  return JSON.stringify({
    schemaVersion: 1,
    runtimeVersion: manifest.runtime.version,
    modelId: manifest.model.id,
    sourceRevision: manifest.model.sourceRevision,
    license: manifest.model.license,
    sampleRate: manifest.model.sampleRate,
    files: manifest.model.files.map(({ name, sizeBytes, sha256 }) => ({ name, sizeBytes, sha256 })),
    selfTest: {
      name: 'self-test.wav',
      sizeBytes: manifest.model.selfTest.sizeBytes,
      sha256: manifest.model.selfTest.sha256,
      expectedTranscript: manifest.model.selfTest.expectedTranscript,
    },
  }, null, 2).concat('\n');
}

async function prepareModelAssets(manifest, { allowDownload }) {
  const artifacts = [...manifest.model.files, manifest.model.selfTest];
  for (const artifact of artifacts) {
    if (allowDownload) {
      await downloadArtifact(artifact, artifact.targetPath, { cacheRoot: manifest.cacheRoot });
    } else {
      await verifyArtifactFile(artifact, artifact.targetPath);
    }
  }
  for (const artifact of manifest.model.files) {
    await copyVerifiedArtifact(artifact, artifact.targetPath, path.join(ANDROID_ASSET_ROOT, artifact.name));
  }
  const selfTest = { ...manifest.model.selfTest, name: 'self-test.wav' };
  await copyVerifiedArtifact(selfTest, manifest.model.selfTest.targetPath, path.join(ANDROID_ASSET_ROOT, selfTest.name));
  await fs.writeFile(path.join(ANDROID_ASSET_ROOT, 'model-manifest.json'), modelManifest(manifest), 'utf8');
}

async function libraryPathsFromArchive(archivePath, runtimeLock) {
  const listed = await execFileAsync('tar', ['-tjf', archivePath], { maxBuffer: 4 * 1024 * 1024 });
  const entries = listed.stdout.split('\n').filter(Boolean);
  const selection = runtimeLock.manualExtraction.libraries.map((library) => {
    const suffix = `/${library.abi}/${library.name}`;
    const matches = entries.filter((entry) => entry.endsWith(suffix));
    if (matches.length !== 1 || matches[0].includes('..') || path.isAbsolute(matches[0])) {
      throw new Error(`Android archive does not contain exactly one safe entry for ${library.abi}/${library.name}`);
    }
    return { library, entry: matches[0] };
  });
  return selection;
}

async function copyLibrariesFromArchive(archivePath, runtimeLock) {
  const extractionRoot = await fs.mkdtemp(path.join(path.dirname(archivePath), 'extract-'));
  try {
    const selected = await libraryPathsFromArchive(archivePath, runtimeLock);
    await execFileAsync('tar', [
      '-xjf', archivePath,
      '-C', extractionRoot,
      ...selected.map(({ entry }) => entry),
    ]);
    for (const { library, entry } of selected) {
      await copyVerifiedArtifact(
        nativeArtifact(library),
        path.join(extractionRoot, entry),
        nativeLibraryTarget(library),
      );
    }
  } finally {
    await fs.rm(extractionRoot, { recursive: true, force: true });
  }
}

async function prepareNativeLibraries(manifest, runtimeLock, { allowDownload }) {
  const manualDirectory = process.env.WORD_QUEST_ANDROID_RUNTIME_DIR;
  if (manualDirectory) {
    const resolvedDirectory = path.resolve(manualDirectory);
    for (const library of runtimeLock.manualExtraction.libraries) {
      await copyVerifiedArtifact(
        nativeArtifact(library),
        path.join(resolvedDirectory, library.abi, library.name),
        nativeLibraryTarget(library),
      );
    }
    process.stdout.write('verified operator-supplied JNI libraries; original archive checksum was not available for verification\n');
    return;
  }

  const archive = manifest.runtime.androidArchive;
  if (allowDownload) {
    await downloadArtifact(archive, archive.targetPath, { cacheRoot: manifest.cacheRoot });
  } else {
    await verifyArtifactFile(archive, archive.targetPath);
  }
  await copyLibrariesFromArchive(archive.targetPath, runtimeLock);
}

async function prepareAndroidArtifacts({ allowDownload }) {
  const [manifest, runtimeLock] = await Promise.all([loadManifest(), loadAndroidRuntimeLock()]);
  if (runtimeLock.runtimeVersion !== manifest.runtime.version) {
    throw new Error('Android runtime lock version does not match the ASR manifest');
  }
  await prepareModelAssets(manifest, { allowDownload });
  await prepareNativeLibraries(manifest, runtimeLock, { allowDownload });
  await verifyAndroidArtifacts(manifest, runtimeLock);
}

async function verifyAndroidArtifacts(manifest, runtimeLock) {
  for (const artifact of manifest.model.files) {
    await verifyArtifactFile(artifact, path.join(ANDROID_ASSET_ROOT, artifact.name));
  }
  await verifyArtifactFile(
    { ...manifest.model.selfTest, name: 'self-test.wav' },
    path.join(ANDROID_ASSET_ROOT, 'self-test.wav'),
  );
  const expectedManifest = modelManifest(manifest);
  const actualManifest = await fs.readFile(path.join(ANDROID_ASSET_ROOT, 'model-manifest.json'), 'utf8');
  if (actualManifest !== expectedManifest) {
    throw new ArtifactDownloadError('MODEL_INTEGRITY_FAILED', 'Android model manifest does not match the pinned manifest');
  }
  for (const library of runtimeLock.manualExtraction.libraries) {
    await verifyArtifactFile(
      nativeArtifact(library),
      nativeLibraryTarget(library),
    );
  }
}

async function downloadSelection(selection) {
  const manifest = await loadManifest();
  if (selection === 'android') {
    await prepareAndroidArtifacts({ allowDownload: true });
    return;
  }
  const artifacts = [...manifest.model.files, manifest.model.selfTest];
  for (const artifact of artifacts) {
    const result = await downloadArtifact(artifact, artifact.targetPath, {
      cacheRoot: manifest.cacheRoot,
    });
    process.stdout.write(`${result.status}: ${result.targetPath}\n`);
  }
}

function usage() {
  return 'Usage: node scripts/asr/download.mjs <model|android|prepare-android|verify-android>';
}

async function runCli() {
  const [selection, ...extra] = process.argv.slice(2);
  if (extra.length !== 0 || !['model', 'android', 'prepare-android', 'verify-android'].includes(selection)) {
    process.stderr.write(`${usage()}\n`);
    process.exitCode = 2;
    return;
  }
  try {
    if (selection === 'prepare-android') {
      await prepareAndroidArtifacts({ allowDownload: false });
    } else if (selection === 'verify-android') {
      const [manifest, runtimeLock] = await Promise.all([loadManifest(), loadAndroidRuntimeLock()]);
      await verifyAndroidArtifacts(manifest, runtimeLock);
      process.stdout.write('verified Android ASR assets and JNI libraries\n');
    } else {
      await downloadSelection(selection);
    }
  } catch (error) {
    process.stderr.write(`${error?.stack ?? error}\n`);
    process.exitCode = 1;
  }
}

const isMain = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) await runCli();
