import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODEL_REPOSITORY = 'csukuangfj/sherpa-onnx-streaming-zipformer-zh-14M-2023-02-23';
const APPROVED_LICENSE = 'Apache-2.0';
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
const PINNED_EMSCRIPTEN_IMAGE = 'emscripten/emsdk:4.0.23@sha256:86537645c51e44899812d29820ee3b64b96c321ebb2aba4416a04ceeb1bcde62';
const SCRIPT_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_LOCK_PATH = path.resolve(
  SCRIPT_DIRECTORY,
  '../../asr/sherpa-onnx.lock.json',
);
export const DEFAULT_CACHE_ROOT = path.resolve(SCRIPT_DIRECTORY, '../../.asr-cache');

function assertPlainObject(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object`);
  }
}

function assertExactKeys(value, expectedKeys, label) {
  assertPlainObject(value, label);
  const expected = new Set(expectedKeys);
  for (const key of Object.keys(value)) {
    if (!expected.has(key)) {
      throw new TypeError(`${label} has unknown key: ${key}`);
    }
  }
  for (const key of expectedKeys) {
    if (!Object.hasOwn(value, key)) {
      throw new TypeError(`${label} is missing key: ${key}`);
    }
  }
}

function assertNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
}

function assertPositiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${label} must be a positive integer`);
  }
}

function assertSha256(value, label) {
  if (typeof value !== 'string' || !SHA256_PATTERN.test(value)) {
    throw new TypeError(`${label} must be a lowercase 64-character sha256`);
  }
}

function assertCommit(value, label) {
  if (typeof value !== 'string' || !COMMIT_PATTERN.test(value)) {
    throw new TypeError(`${label} must be a lowercase 40-character commit hash`);
  }
}

function assertApprovedLicense(value, label) {
  if (value !== APPROVED_LICENSE) {
    throw new TypeError(`${label} license must be ${APPROVED_LICENSE}`);
  }
}

function assertHttpsUrl(value, label) {
  assertNonEmptyString(value, label);
  let parsed;
  try {
    parsed = new URL(value);
  } catch (cause) {
    throw new TypeError(`${label} must be a valid HTTPS URL`, { cause });
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new TypeError(`${label} must be a valid HTTPS URL without credentials`);
  }
}

function assertSafeSegment(value, label) {
  assertNonEmptyString(value, label);
  if (
    value === '.'
    || value === '..'
    || value.includes('/')
    || value.includes('\\')
    || value.includes('\0')
  ) {
    throw new TypeError(`${label} contains an unsafe path segment`);
  }
}

function sourcePathSegments(value, label) {
  assertNonEmptyString(value, label);
  if (value.includes('\\') || value.includes('\0') || value.startsWith('/')) {
    throw new TypeError(`${label} contains an unsafe path segment`);
  }
  const segments = value.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new TypeError(`${label} contains an unsafe path segment`);
  }
  return segments;
}

function assertArtifactShape(value, label, keys) {
  assertExactKeys(value, keys, label);
  assertPositiveInteger(value.sizeBytes, `${label}.sizeBytes`);
  assertSha256(value.sha256, `${label}.sha256`);
}

export function validateLock(lock) {
  assertExactKeys(lock, ['schemaVersion', 'runtime', 'model', 'build'], 'lock');
  if (lock.schemaVersion !== 1) {
    throw new TypeError('lock.schemaVersion must equal 1');
  }

  assertExactKeys(
    lock.runtime,
    ['version', 'sourceCommit', 'license', 'androidArchive'],
    'lock.runtime',
  );
  assertNonEmptyString(lock.runtime.version, 'lock.runtime.version');
  assertCommit(lock.runtime.sourceCommit, 'lock.runtime.sourceCommit');
  assertApprovedLicense(lock.runtime.license, 'lock.runtime');
  assertArtifactShape(
    lock.runtime.androidArchive,
    'lock.runtime.androidArchive',
    ['fileName', 'sizeBytes', 'sha256', 'urls'],
  );
  assertSafeSegment(
    lock.runtime.androidArchive.fileName,
    'lock.runtime.androidArchive.fileName',
  );
  if (!Array.isArray(lock.runtime.androidArchive.urls) || lock.runtime.androidArchive.urls.length === 0) {
    throw new TypeError('lock.runtime.androidArchive.urls must be a non-empty array');
  }
  lock.runtime.androidArchive.urls.forEach((url, index) => {
    assertHttpsUrl(url, `lock.runtime.androidArchive.urls[${index}]`);
  });

  assertExactKeys(
    lock.model,
    ['id', 'sourceRevision', 'license', 'language', 'sampleRate', 'files', 'selfTest'],
    'lock.model',
  );
  assertSafeSegment(lock.model.id, 'lock.model.id');
  assertCommit(lock.model.sourceRevision, 'lock.model.sourceRevision');
  assertApprovedLicense(lock.model.license, 'lock.model');
  if (!Array.isArray(lock.model.language) || lock.model.language.length === 0) {
    throw new TypeError('lock.model.language must be a non-empty array');
  }
  lock.model.language.forEach((language, index) => {
    assertNonEmptyString(language, `lock.model.language[${index}]`);
  });
  assertPositiveInteger(lock.model.sampleRate, 'lock.model.sampleRate');
  if (!Array.isArray(lock.model.files) || lock.model.files.length === 0) {
    throw new TypeError('lock.model.files must be a non-empty array');
  }
  const targetNames = new Set();
  lock.model.files.forEach((artifact, index) => {
    const label = `lock.model.files[${index}]`;
    assertArtifactShape(
      artifact,
      label,
      ['name', 'sourceName', 'sizeBytes', 'sha256'],
    );
    assertSafeSegment(artifact.name, `${label}.name`);
    sourcePathSegments(artifact.sourceName, `${label}.sourceName`);
    if (targetNames.has(artifact.name)) {
      throw new TypeError(`${label}.name must be unique`);
    }
    targetNames.add(artifact.name);
  });

  assertArtifactShape(
    lock.model.selfTest,
    'lock.model.selfTest',
    ['sourceName', 'sizeBytes', 'sha256', 'expectedTranscript'],
  );
  sourcePathSegments(lock.model.selfTest.sourceName, 'lock.model.selfTest.sourceName');
  assertNonEmptyString(
    lock.model.selfTest.expectedTranscript,
    'lock.model.selfTest.expectedTranscript',
  );

  assertExactKeys(lock.build, ['emscriptenImage'], 'lock.build');
  if (lock.build.emscriptenImage !== PINNED_EMSCRIPTEN_IMAGE) {
    throw new TypeError(
      `lock.build.emscriptenImage must equal ${PINNED_EMSCRIPTEN_IMAGE}`,
    );
  }
  return lock;
}

function encodedSourcePath(sourceName) {
  return sourcePathSegments(sourceName, 'sourceName')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function modelUrls(sourceRevision, sourceName) {
  const suffix = `${MODEL_REPOSITORY}/resolve/${encodeURIComponent(sourceRevision)}/${encodedSourcePath(sourceName)}`;
  return [
    `https://huggingface.co/${suffix}`,
    `https://hf-mirror.com/${suffix}`,
  ];
}

function targetInside(cacheRoot, ...segments) {
  const targetPath = path.resolve(cacheRoot, ...segments);
  const relative = path.relative(cacheRoot, targetPath);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new TypeError(`Artifact target escapes cache root: ${targetPath}`);
  }
  return targetPath;
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export function createManifest(lock, { cacheRoot = DEFAULT_CACHE_ROOT } = {}) {
  validateLock(lock);
  const resolvedCacheRoot = path.resolve(cacheRoot);
  const modelRoot = ['models', lock.model.id];
  const files = lock.model.files.map((artifact) => ({
    kind: 'model',
    name: artifact.name,
    sourceName: artifact.sourceName,
    sizeBytes: artifact.sizeBytes,
    sha256: artifact.sha256,
    license: lock.model.license,
    cacheRoot: resolvedCacheRoot,
    urls: modelUrls(lock.model.sourceRevision, artifact.sourceName),
    targetPath: targetInside(resolvedCacheRoot, ...modelRoot, artifact.name),
  }));
  const selfTest = {
    kind: 'self-test',
    name: 'self-test.wav',
    sourceName: lock.model.selfTest.sourceName,
    sizeBytes: lock.model.selfTest.sizeBytes,
    sha256: lock.model.selfTest.sha256,
    expectedTranscript: lock.model.selfTest.expectedTranscript,
    license: lock.model.license,
    cacheRoot: resolvedCacheRoot,
    urls: modelUrls(lock.model.sourceRevision, lock.model.selfTest.sourceName),
    targetPath: targetInside(resolvedCacheRoot, ...modelRoot, 'self-test.wav'),
  };
  const androidArchive = {
    kind: 'android-runtime',
    name: lock.runtime.androidArchive.fileName,
    sizeBytes: lock.runtime.androidArchive.sizeBytes,
    sha256: lock.runtime.androidArchive.sha256,
    license: lock.runtime.license,
    cacheRoot: resolvedCacheRoot,
    urls: [...lock.runtime.androidArchive.urls],
    targetPath: targetInside(
      resolvedCacheRoot,
      'runtime',
      lock.runtime.version,
      'android',
      lock.runtime.androidArchive.fileName,
    ),
  };

  return deepFreeze({
    schemaVersion: lock.schemaVersion,
    cacheRoot: resolvedCacheRoot,
    build: { ...lock.build },
    runtime: {
      version: lock.runtime.version,
      sourceCommit: lock.runtime.sourceCommit,
      license: lock.runtime.license,
      androidArchive,
    },
    model: {
      id: lock.model.id,
      sourceRevision: lock.model.sourceRevision,
      license: lock.model.license,
      language: [...lock.model.language],
      sampleRate: lock.model.sampleRate,
      files,
      selfTest,
    },
  });
}

export async function loadManifest({
  lockPath = DEFAULT_LOCK_PATH,
  cacheRoot = DEFAULT_CACHE_ROOT,
} = {}) {
  const contents = await fs.readFile(lockPath, 'utf8');
  let lock;
  try {
    lock = JSON.parse(contents);
  } catch (cause) {
    throw new SyntaxError(`Invalid ASR lock JSON: ${lockPath}`, { cause });
  }
  return createManifest(lock, { cacheRoot });
}
