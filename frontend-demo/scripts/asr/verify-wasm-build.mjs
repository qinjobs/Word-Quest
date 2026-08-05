import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { loadManifest } from './manifest.mjs';

const MANIFEST_NAME = 'runtime-manifest.json';
const EXPECTED_RUNTIME_FILES = Object.freeze([
  'sherpa-onnx-asr.js',
  'sherpa-onnx-wasm-main-asr.data',
  'sherpa-onnx-wasm-main-asr.js',
  'sherpa-onnx-wasm-main-asr.wasm',
]);
const EXPECTED_OUTPUT_FILES = Object.freeze([...EXPECTED_RUNTIME_FILES, MANIFEST_NAME].sort());
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const READ_ONLY_NO_FOLLOW = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
const HASH_BUFFER_SIZE = 1024 * 1024;
const MAX_RUNTIME_WASM_BYTES = 256 * 1024 * 1024;
const WASM_MAGIC_AND_VERSION = Buffer.from([
  0x00, 0x61, 0x73, 0x6d,
  0x01, 0x00, 0x00, 0x00,
]);

export class WasmBuildVerificationError extends Error {
  constructor(message, options = {}) {
    super(`ASR_WASM_BUILD_INVALID: ${message}`, options);
    this.name = 'WasmBuildVerificationError';
    this.code = 'ASR_WASM_BUILD_INVALID';
  }
}

function invalid(message, cause) {
  return new WasmBuildVerificationError(message, cause ? { cause } : undefined);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertExactKeys(value, expectedKeys, label) {
  if (!isPlainObject(value)) throw invalid(`${label} must be an object`);
  const expected = new Set(expectedKeys);
  for (const key of Object.keys(value)) {
    if (!expected.has(key)) throw invalid(`${label} has unknown key: ${key}`);
  }
  for (const key of expectedKeys) {
    if (!Object.hasOwn(value, key)) throw invalid(`${label} is missing key: ${key}`);
  }
}

function identityOf(stats) {
  return `${stats.dev}:${stats.ino}`;
}

function assertSameRegularFile(pathStats, handleStats, label, name) {
  if (
    pathStats.isSymbolicLink()
    || !pathStats.isFile()
    || !handleStats.isFile()
    || identityOf(pathStats) !== identityOf(handleStats)
  ) {
    const suffix = name ? `: ${name}` : '';
    throw invalid(`${label} must be a regular non-symlink file${suffix}`);
  }
}

async function openRegularNoFollow(filePath, label, name) {
  let pathStats;
  try {
    pathStats = await fs.lstat(filePath);
  } catch (cause) {
    throw invalid(`cannot inspect ${label}`, cause);
  }
  if (pathStats.isSymbolicLink() || !pathStats.isFile()) {
    const suffix = name ? `: ${name}` : '';
    throw invalid(`${label} must be a regular non-symlink file${suffix}`);
  }

  let handle;
  try {
    handle = await fs.open(filePath, READ_ONLY_NO_FOLLOW);
    const handleStats = await handle.stat();
    assertSameRegularFile(pathStats, handleStats, label, name);
    return { handle, stats: handleStats };
  } catch (cause) {
    if (handle) {
      try {
        await handle.close();
      } catch {
        // Preserve the verification failure that prevented a trusted open handle.
      }
    }
    if (cause instanceof WasmBuildVerificationError) throw cause;
    throw invalid(`cannot safely open ${label}`, cause);
  }
}

async function readManifestNoFollow(manifestPath) {
  const label = 'runtime manifest';
  const { handle, stats: openedStats } = await openRegularNoFollow(manifestPath, label);
  try {
    const contents = await handle.readFile('utf8');
    const [finalHandleStats, finalPathStats] = await Promise.all([
      handle.stat(),
      fs.lstat(manifestPath),
    ]);
    assertSameRegularFile(finalPathStats, finalHandleStats, label);
    if (
      identityOf(openedStats) !== identityOf(finalHandleStats)
      || finalHandleStats.size !== Buffer.byteLength(contents)
    ) {
      throw invalid('runtime manifest changed while it was being read');
    }
    try {
      return JSON.parse(contents);
    } catch (cause) {
      throw invalid('runtime manifest is not valid JSON', cause);
    }
  } finally {
    await handle.close();
  }
}

function validateRuntimeManifest(runtimeManifest, lockManifest) {
  assertExactKeys(
    runtimeManifest,
    ['schemaVersion', 'runtimeVersion', 'modelVersion', 'variant', 'files'],
    'runtime manifest',
  );
  if (runtimeManifest.schemaVersion !== 1) {
    throw invalid('runtime manifest schemaVersion must equal 1');
  }
  if (runtimeManifest.runtimeVersion !== lockManifest.runtime.version) {
    throw invalid(`runtimeVersion must equal lock version ${lockManifest.runtime.version}`);
  }
  if (runtimeManifest.modelVersion !== lockManifest.model.id) {
    throw invalid(`modelVersion must equal lock model ${lockManifest.model.id}`);
  }
  if (runtimeManifest.variant !== 'simd') throw invalid('variant must equal simd');
  if (!Array.isArray(runtimeManifest.files)) {
    throw invalid('runtime manifest.files must be an array');
  }

  for (const [index, artifact] of runtimeManifest.files.entries()) {
    const label = `runtime manifest.files[${index}]`;
    assertExactKeys(artifact, ['name', 'sizeBytes', 'sha256'], label);
    if (
      typeof artifact.name !== 'string'
      || artifact.name.length === 0
      || artifact.name === '.'
      || artifact.name === '..'
      || artifact.name.includes('/')
      || artifact.name.includes('\\')
      || artifact.name.includes('\0')
    ) {
      throw invalid(`${label} artifact name must be a safe file name`);
    }
    if (!Number.isSafeInteger(artifact.sizeBytes) || artifact.sizeBytes <= 0) {
      throw invalid(`${label}.sizeBytes must be a positive integer`);
    }
    if (typeof artifact.sha256 !== 'string' || !SHA256_PATTERN.test(artifact.sha256)) {
      throw invalid(`${label}.sha256 must be a lowercase 64-character sha256`);
    }
  }

  const names = runtimeManifest.files.map(({ name }) => name);
  if (
    names.length !== EXPECTED_RUNTIME_FILES.length
    || names.some((name, index) => name !== EXPECTED_RUNTIME_FILES[index])
  ) {
    const sortedNames = [...names].sort();
    const hasExactSet = sortedNames.length === EXPECTED_RUNTIME_FILES.length
      && sortedNames.every((name, index) => name === EXPECTED_RUNTIME_FILES[index]);
    if (hasExactSet) throw invalid('manifest files must be sorted by name');
    throw invalid('manifest files must list exactly the four runtime artifacts');
  }

  return runtimeManifest;
}

function resolveContainedFile(outputRoot, name) {
  const filePath = path.resolve(outputRoot, name);
  const relative = path.relative(outputRoot, filePath);
  if (relative.length === 0 || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw invalid(`runtime artifact escapes output directory: ${name}`);
  }
  return filePath;
}

async function hashHandle(handle) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(HASH_BUFFER_SIZE);
  let position = 0;
  while (true) {
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
    if (bytesRead === 0) break;
    hash.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
  }
  return { sizeBytes: position, sha256: hash.digest('hex') };
}

async function readArtifactBounded(outputRoot, name, maximumBytes) {
  const filePath = resolveContainedFile(outputRoot, name);
  const { handle, stats: openedStats } = await openRegularNoFollow(
    filePath,
    'runtime artifact',
    name,
  );
  try {
    if (openedStats.size > maximumBytes) {
      throw invalid(`runtime artifact exceeds semantic verification limit: ${name}`);
    }
    const contents = await handle.readFile();
    const [finalHandleStats, finalPathStats] = await Promise.all([
      handle.stat(),
      fs.lstat(filePath),
    ]);
    assertSameRegularFile(finalPathStats, finalHandleStats, 'runtime artifact', name);
    if (
      identityOf(openedStats) !== identityOf(finalHandleStats)
      || finalHandleStats.size !== contents.length
    ) {
      throw invalid(`runtime artifact changed during semantic verification: ${name}`);
    }
    return contents;
  } finally {
    await handle.close();
  }
}

class WasmCursor {
  constructor(bytes, start = 0, end = bytes.length) {
    this.bytes = bytes;
    this.offset = start;
    this.end = end;
  }

  readByte() {
    if (this.offset >= this.end) throw new Error('unexpected end of module');
    return this.bytes[this.offset++];
  }

  readUnsignedLeb(maximumBytes, maximumValue) {
    let value = 0n;
    for (let index = 0; index < maximumBytes; index += 1) {
      const byte = this.readByte();
      value |= BigInt(byte & 0x7f) << BigInt(index * 7);
      if ((byte & 0x80) === 0) {
        if (value > maximumValue) throw new Error('unsigned LEB128 value overflow');
        return value;
      }
    }
    throw new Error('unterminated unsigned LEB128 value');
  }

  readU32() {
    return Number(this.readUnsignedLeb(5, 0xffff_ffffn));
  }

  readU64() {
    return this.readUnsignedLeb(10, 0xffff_ffff_ffff_ffffn);
  }

  skip(length) {
    if (!Number.isSafeInteger(length) || length < 0 || length > this.end - this.offset) {
      throw new Error('section payload exceeds module bounds');
    }
    this.offset += length;
  }

  readName() {
    this.skip(this.readU32());
  }

  section(length) {
    if (!Number.isSafeInteger(length) || length < 0 || length > this.end - this.offset) {
      throw new Error('section payload exceeds module bounds');
    }
    const section = new WasmCursor(this.bytes, this.offset, this.offset + length);
    this.offset += length;
    return section;
  }

  assertFinished(label) {
    if (this.offset !== this.end) throw new Error(`${label} has trailing bytes`);
  }
}

function readMemoryType(cursor) {
  const flags = cursor.readU32();
  if ((flags & ~0x07) !== 0) throw new Error('memory type has unknown flags');
  const hasMaximum = (flags & 0x01) !== 0;
  const shared = (flags & 0x02) !== 0;
  const memory64 = (flags & 0x04) !== 0;
  if (shared && !hasMaximum) throw new Error('shared memory requires a maximum');
  if (memory64) cursor.readU64();
  else cursor.readU32();
  if (hasMaximum) {
    if (memory64) cursor.readU64();
    else cursor.readU32();
  }
  return { shared };
}

function readTableType(cursor) {
  cursor.readByte();
  const flags = cursor.readU32();
  if (flags !== 0 && flags !== 1) throw new Error('table type has unknown flags');
  cursor.readU32();
  if (flags === 1) cursor.readU32();
}

function inspectImportSection(cursor) {
  const count = cursor.readU32();
  for (let index = 0; index < count; index += 1) {
    cursor.readName();
    cursor.readName();
    const kind = cursor.readByte();
    if (kind === 0x00) {
      cursor.readU32();
    } else if (kind === 0x01) {
      readTableType(cursor);
    } else if (kind === 0x02) {
      if (readMemoryType(cursor).shared) {
        throw invalid('WebAssembly module imports shared memory');
      }
    } else if (kind === 0x03) {
      cursor.readByte();
      const mutable = cursor.readByte();
      if (mutable !== 0 && mutable !== 1) throw new Error('global type has invalid mutability');
    } else if (kind === 0x04) {
      if (cursor.readByte() !== 0x00) throw new Error('tag type has invalid attribute');
      cursor.readU32();
    } else {
      throw new Error('import has unknown kind');
    }
  }
  cursor.assertFinished('import section');
}

function inspectMemorySection(cursor) {
  const count = cursor.readU32();
  for (let index = 0; index < count; index += 1) {
    if (readMemoryType(cursor).shared) {
      throw invalid('WebAssembly module defines shared memory');
    }
  }
  cursor.assertFinished('memory section');
}

function verifySingleThreadedWasm(bytes) {
  try {
    if (
      bytes.length < WASM_MAGIC_AND_VERSION.length
      || !bytes.subarray(0, WASM_MAGIC_AND_VERSION.length).equals(WASM_MAGIC_AND_VERSION)
    ) {
      throw new Error('invalid magic or version');
    }
    if (!WebAssembly.validate(bytes)) throw new Error('WebAssembly validation failed');

    const cursor = new WasmCursor(bytes, WASM_MAGIC_AND_VERSION.length);
    while (cursor.offset < cursor.end) {
      const sectionId = cursor.readByte();
      if (sectionId > 13) throw new Error('unknown section id');
      const section = cursor.section(cursor.readU32());
      if (sectionId === 0x02) inspectImportSection(section);
      else if (sectionId === 0x05) inspectMemorySection(section);
    }
  } catch (cause) {
    if (cause instanceof WasmBuildVerificationError) throw cause;
    throw invalid('malformed WebAssembly module', cause);
  }
}

async function verifySingleThreadedRuntime(outputRoot) {
  const wasm = await readArtifactBounded(
    outputRoot,
    'sherpa-onnx-wasm-main-asr.wasm',
    MAX_RUNTIME_WASM_BYTES,
  );
  verifySingleThreadedWasm(wasm);
}

async function verifyArtifact(outputRoot, artifact) {
  const filePath = resolveContainedFile(outputRoot, artifact.name);
  const label = 'runtime artifact';
  const { handle, stats: openedStats } = await openRegularNoFollow(
    filePath,
    label,
    artifact.name,
  );
  try {
    const actual = await hashHandle(handle);
    const [finalHandleStats, finalPathStats] = await Promise.all([
      handle.stat(),
      fs.lstat(filePath),
    ]);
    assertSameRegularFile(finalPathStats, finalHandleStats, label, artifact.name);
    if (identityOf(openedStats) !== identityOf(finalHandleStats)) {
      throw invalid(`runtime artifact changed while hashing: ${artifact.name}`);
    }
    if (actual.sizeBytes !== artifact.sizeBytes || finalHandleStats.size !== artifact.sizeBytes) {
      throw invalid(
        `size mismatch for ${artifact.name}: expected ${artifact.sizeBytes}, got ${actual.sizeBytes}`,
      );
    }
    if (actual.sha256 !== artifact.sha256) {
      throw invalid(
        `sha256 mismatch for ${artifact.name}: expected ${artifact.sha256}, got ${actual.sha256}`,
      );
    }
  } finally {
    await handle.close();
  }
}

async function inspectOutputDirectory(outputDir) {
  const resolvedOutput = path.resolve(outputDir);
  let stats;
  try {
    stats = await fs.lstat(resolvedOutput);
  } catch (cause) {
    throw invalid(`cannot inspect output directory: ${resolvedOutput}`, cause);
  }
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    throw invalid(`output directory must be a real directory: ${resolvedOutput}`);
  }
  const canonicalOutput = await fs.realpath(resolvedOutput);
  const names = (await fs.readdir(canonicalOutput)).sort();
  for (const expectedName of EXPECTED_OUTPUT_FILES) {
    if (!names.includes(expectedName)) throw invalid(`missing file: ${expectedName}`);
  }
  for (const name of names) {
    if (!EXPECTED_OUTPUT_FILES.includes(name)) throw invalid(`unexpected file: ${name}`);
  }
  return canonicalOutput;
}

export async function verifyWasmBuild(outputDir, { lockPath } = {}) {
  if (typeof outputDir !== 'string' || outputDir.length === 0) {
    throw new TypeError('outputDir must be a non-empty string');
  }
  const outputRoot = await inspectOutputDirectory(outputDir);
  const lockManifest = await loadManifest(lockPath ? { lockPath } : undefined);
  const runtimeManifest = validateRuntimeManifest(
    await readManifestNoFollow(path.join(outputRoot, MANIFEST_NAME)),
    lockManifest,
  );
  for (const artifact of runtimeManifest.files) {
    await verifyArtifact(outputRoot, artifact);
  }
  await verifySingleThreadedRuntime(outputRoot);
  return {
    outputDir: outputRoot,
    runtimeVersion: runtimeManifest.runtimeVersion,
    modelVersion: runtimeManifest.modelVersion,
    variant: runtimeManifest.variant,
    files: runtimeManifest.files.map((artifact) => ({ ...artifact })),
  };
}

async function lstatOrMissing(filePath) {
  try {
    return await fs.lstat(filePath);
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined;
    throw error;
  }
}

function assertSiblingTransactionPaths(stagingDir, finalDir, backupDir) {
  const resolved = [stagingDir, finalDir, backupDir].map((value) => {
    if (typeof value !== 'string' || value.length === 0) {
      throw new TypeError('publication paths must be non-empty strings');
    }
    return path.resolve(value);
  });
  if (new Set(resolved).size !== resolved.length) {
    throw new TypeError('publication paths must be distinct');
  }
  const parent = path.dirname(resolved[0]);
  if (resolved.some((value) => path.dirname(value) !== parent)) {
    throw new TypeError('publication paths must be siblings on the same filesystem');
  }
  return { staging: resolved[0], final: resolved[1], backup: resolved[2] };
}

async function assertRealDirectory(directory, label) {
  const stats = await fs.lstat(directory);
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    throw new Error(`${label} must be a real directory: ${directory}`);
  }
  return stats;
}

async function syncDirectory(directory) {
  const handle = await fs.open(directory, fsConstants.O_RDONLY);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function createRenameNoReplace(helperPath) {
  if (typeof helperPath !== 'string' || !path.isAbsolute(helperPath)) {
    throw new TypeError('rename-no-replace helper path must be absolute');
  }
  const helperStats = await fs.lstat(helperPath);
  if (helperStats.isSymbolicLink() || !helperStats.isFile()) {
    throw new Error(`rename-no-replace helper must be a regular non-symlink file: ${helperPath}`);
  }
  await fs.access(helperPath, fsConstants.X_OK);
  const helperIdentity = identityOf(helperStats);

  return async function renameNoReplace(sourcePath, destinationPath) {
    if (
      typeof sourcePath !== 'string'
      || !path.isAbsolute(sourcePath)
      || typeof destinationPath !== 'string'
      || !path.isAbsolute(destinationPath)
      || sourcePath === destinationPath
      || sourcePath.includes('\0')
      || destinationPath.includes('\0')
    ) {
      throw new TypeError('atomic no-replace rename requires distinct absolute paths');
    }
    const currentHelperStats = await fs.lstat(helperPath);
    if (
      currentHelperStats.isSymbolicLink()
      || !currentHelperStats.isFile()
      || identityOf(currentHelperStats) !== helperIdentity
    ) {
      throw new Error('rename-no-replace helper identity changed before execution');
    }

    await new Promise((resolve, reject) => {
      const child = spawn(helperPath, [sourcePath, destinationPath], {
        shell: false,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let stderr = '';
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 16 * 1024) stderr += chunk.slice(0, 16 * 1024 - stderr.length);
      });
      child.once('error', reject);
      child.once('close', (code, signal) => {
        if (code === 0 && signal === null) {
          resolve();
          return;
        }
        const detail = stderr.trim() || `exit=${code} signal=${signal ?? 'none'}`;
        const error = new Error(`atomic no-replace rename failed: ${detail}`);
        error.code = 'ASR_RENAME_NOREPLACE_FAILED';
        error.exitCode = code;
        error.signal = signal;
        reject(error);
      });
    });
  };
}

function attachTombstone(error, quarantinePath, expectedIdentity) {
  Object.defineProperty(error, 'tombstonePath', {
    configurable: true,
    enumerable: false,
    value: quarantinePath,
  });
  Object.defineProperty(error, 'tombstoneIdentity', {
    configurable: true,
    enumerable: false,
    value: expectedIdentity,
  });
  if (error instanceof Error) {
    error.message = `${error.message}; owned tombstone retained: ${quarantinePath} (${expectedIdentity})`;
  }
}

export async function quarantineAndRemoveOwnedDirectory({
  directory,
  expectedIdentity,
  renameNoReplace,
  beforeQuarantineRename = async () => {},
  afterQuarantineRename = async () => {},
} = {}) {
  if (typeof directory !== 'string' || directory.length === 0) {
    throw new TypeError('directory must be a non-empty string');
  }
  if (typeof beforeQuarantineRename !== 'function' || typeof afterQuarantineRename !== 'function') {
    throw new TypeError('quarantine hooks must be functions');
  }
  if (typeof renameNoReplace !== 'function') {
    throw new TypeError('renameNoReplace atomic primitive is required');
  }
  const originalPath = path.resolve(directory);
  const originalStats = await assertRealDirectory(originalPath, 'owned directory');
  const lockedIdentity = expectedIdentity || identityOf(originalStats);
  if (typeof lockedIdentity !== 'string' || identityOf(originalStats) !== lockedIdentity) {
    throw new Error('owned directory identity differs from expected identity');
  }
  const parent = path.dirname(originalPath);
  const quarantinePath = path.join(
    parent,
    `.${path.basename(originalPath)}.quarantine-${randomUUID()}`,
  );
  await beforeQuarantineRename({ originalPath, quarantinePath, expectedIdentity: lockedIdentity });
  await renameNoReplace(originalPath, quarantinePath);
  let movedStats;
  try {
    movedStats = await assertRealDirectory(quarantinePath, 'quarantined directory');
  } catch (cause) {
    const identityError = new Error('owned directory identity changed before quarantine rename; quarantine ownership lost', {
      cause,
    });
    throw identityError;
  }
  if (identityOf(movedStats) !== lockedIdentity) {
    throw new Error('owned directory identity changed before quarantine rename; quarantine ownership lost');
  }
  try {
    await afterQuarantineRename({ originalPath, quarantinePath, expectedIdentity: lockedIdentity });
  } catch (primaryError) {
    const tombstone = await lstatOrMissing(quarantinePath);
    if (tombstone?.isDirectory() && !tombstone.isSymbolicLink()
      && identityOf(tombstone) === lockedIdentity) {
      attachTombstone(primaryError, quarantinePath, lockedIdentity);
    }
    throw primaryError;
  }
  const deleteCandidate = await lstatOrMissing(quarantinePath);
  if (
    !deleteCandidate
    || deleteCandidate.isSymbolicLink()
    || !deleteCandidate.isDirectory()
    || identityOf(deleteCandidate) !== lockedIdentity
  ) {
    throw new Error('directory quarantine ownership lost before recursive delete');
  }
  try {
    await fs.rm(quarantinePath, { recursive: true, force: false });
  } catch (primaryError) {
    const tombstone = await lstatOrMissing(quarantinePath);
    if (tombstone) {
      if (
        tombstone.isSymbolicLink()
        || !tombstone.isDirectory()
        || identityOf(tombstone) !== lockedIdentity
      ) {
        throw new Error('directory quarantine ownership lost after recursive delete failed', {
          cause: primaryError,
        });
      }
      attachTombstone(primaryError, quarantinePath, lockedIdentity);
    }
    throw primaryError;
  }
  if (await lstatOrMissing(originalPath)) {
    throw new Error('shared path was recreated during quarantine cleanup');
  }
  await syncDirectory(parent);
  return { quarantinePath, identity: lockedIdentity };
}

export async function quarantineAndUnlinkOwnedFile({
  filePath,
  expectedIdentity,
  renameNoReplace,
  beforeQuarantineRename = async () => {},
  afterQuarantineRename = async () => {},
} = {}) {
  if (typeof filePath !== 'string' || filePath.length === 0) {
    throw new TypeError('filePath must be a non-empty string');
  }
  if (typeof beforeQuarantineRename !== 'function' || typeof afterQuarantineRename !== 'function') {
    throw new TypeError('quarantine hooks must be functions');
  }
  if (typeof renameNoReplace !== 'function') {
    throw new TypeError('renameNoReplace atomic primitive is required');
  }
  const originalPath = path.resolve(filePath);
  const originalStats = await fs.lstat(originalPath);
  if (originalStats.isSymbolicLink() || !originalStats.isFile()) {
    throw new Error(`owned file must be a regular non-symlink file: ${originalPath}`);
  }
  const lockedIdentity = expectedIdentity || identityOf(originalStats);
  if (typeof lockedIdentity !== 'string' || identityOf(originalStats) !== lockedIdentity) {
    throw new Error('owned file identity differs from expected identity');
  }
  const parent = path.dirname(originalPath);
  const quarantinePath = path.join(
    parent,
    `.${path.basename(originalPath)}.quarantine-${randomUUID()}`,
  );
  await beforeQuarantineRename({ originalPath, quarantinePath, expectedIdentity: lockedIdentity });
  await renameNoReplace(originalPath, quarantinePath);
  let movedStats;
  try {
    movedStats = await fs.lstat(quarantinePath);
  } catch (cause) {
    const identityError = new Error(
      'owned file identity changed before quarantine rename; quarantine ownership lost',
      { cause },
    );
    throw identityError;
  }
  if (movedStats.isSymbolicLink() || !movedStats.isFile() || identityOf(movedStats) !== lockedIdentity) {
    throw new Error('owned file identity changed before quarantine rename; quarantine ownership lost');
  }
  try {
    await afterQuarantineRename({ originalPath, quarantinePath, expectedIdentity: lockedIdentity });
  } catch (primaryError) {
    const tombstone = await lstatOrMissing(quarantinePath);
    if (tombstone?.isFile() && !tombstone.isSymbolicLink()
      && identityOf(tombstone) === lockedIdentity) {
      attachTombstone(primaryError, quarantinePath, lockedIdentity);
    }
    throw primaryError;
  }
  const unlinkCandidate = await lstatOrMissing(quarantinePath);
  if (
    !unlinkCandidate
    || unlinkCandidate.isSymbolicLink()
    || !unlinkCandidate.isFile()
    || identityOf(unlinkCandidate) !== lockedIdentity
  ) {
    throw new Error('file quarantine ownership lost before unlink');
  }
  try {
    await fs.unlink(quarantinePath);
  } catch (primaryError) {
    const tombstone = await lstatOrMissing(quarantinePath);
    if (tombstone) {
      if (
        tombstone.isSymbolicLink()
        || !tombstone.isFile()
        || identityOf(tombstone) !== lockedIdentity
      ) {
        throw new Error('file quarantine ownership lost after unlink failed', {
          cause: primaryError,
        });
      }
      attachTombstone(primaryError, quarantinePath, lockedIdentity);
    }
    throw primaryError;
  }
  if (await lstatOrMissing(originalPath)) {
    throw new Error('shared file path was recreated during quarantine cleanup');
  }
  await syncDirectory(parent);
  return { quarantinePath, identity: lockedIdentity };
}

export async function restoreOwnedBackupDirectory({
  backupDir,
  finalDir,
  expectedIdentity,
  renameNoReplace,
  beforeRestoreBackup = async () => {},
  beforeInstallRestoreCandidate = async () => {},
  beforeAtomicInstall = async () => {},
  afterInstallRestoreCandidate = async () => {},
} = {}) {
  if (
    typeof backupDir !== 'string'
    || backupDir.length === 0
    || typeof finalDir !== 'string'
    || finalDir.length === 0
  ) {
    throw new TypeError('backupDir and finalDir must be non-empty strings');
  }
  if (typeof expectedIdentity !== 'string' || expectedIdentity.length === 0) {
    throw new TypeError('expectedIdentity must be a non-empty string');
  }
  for (const [name, hook] of Object.entries({
    beforeRestoreBackup,
    beforeInstallRestoreCandidate,
    beforeAtomicInstall,
    afterInstallRestoreCandidate,
  })) {
    if (typeof hook !== 'function') throw new TypeError(`${name} must be a function`);
  }
  if (typeof renameNoReplace !== 'function') {
    throw new TypeError('renameNoReplace atomic primitive is required');
  }
  const backup = path.resolve(backupDir);
  const final = path.resolve(finalDir);
  const parent = path.dirname(backup);
  if (backup === final || path.dirname(final) !== parent) {
    throw new TypeError('backupDir and finalDir must be distinct siblings');
  }
  const restoreCandidate = path.join(
    parent,
    `.${path.basename(backup)}.restore-${randomUUID()}`,
  );
  const transaction = {
    backupDir: backup,
    finalDir: final,
    restoreCandidate,
    expectedIdentity,
  };

  await beforeRestoreBackup(transaction);
  await renameNoReplace(backup, restoreCandidate);
  let candidateStats = await lstatOrMissing(restoreCandidate);
  if (
    !candidateStats
    || candidateStats.isSymbolicLink()
    || !candidateStats.isDirectory()
    || identityOf(candidateStats) !== expectedIdentity
  ) {
    throw new Error(
      `restore candidate ownership lost after backup isolation: ${restoreCandidate}`,
    );
  }

  try {
    await beforeInstallRestoreCandidate(transaction);
  } catch (error) {
    const retained = await lstatOrMissing(restoreCandidate);
    if (retained?.isDirectory() && !retained.isSymbolicLink()
      && identityOf(retained) === expectedIdentity) {
      attachTombstone(error, restoreCandidate, expectedIdentity);
    }
    throw error;
  }
  candidateStats = await lstatOrMissing(restoreCandidate);
  if (
    !candidateStats
    || candidateStats.isSymbolicLink()
    || !candidateStats.isDirectory()
    || identityOf(candidateStats) !== expectedIdentity
  ) {
    throw new Error(
      `restore candidate ownership lost before final install: ${restoreCandidate}`,
    );
  }
  if (await lstatOrMissing(final)) {
    const conflictError = new Error(`final path was recreated before restore install: ${final}`);
    attachTombstone(conflictError, restoreCandidate, expectedIdentity);
    throw conflictError;
  }

  await beforeAtomicInstall(transaction);
  try {
    await renameNoReplace(restoreCandidate, final);
  } catch (error) {
    const retained = await lstatOrMissing(restoreCandidate);
    if (retained?.isDirectory() && !retained.isSymbolicLink()
      && identityOf(retained) === expectedIdentity) {
      attachTombstone(error, restoreCandidate, expectedIdentity);
    }
    throw error;
  }
  try {
    await afterInstallRestoreCandidate(transaction);
  } catch (error) {
    const retained = await lstatOrMissing(final);
    if (retained?.isDirectory() && !retained.isSymbolicLink()
      && identityOf(retained) === expectedIdentity) {
      attachTombstone(error, final, expectedIdentity);
    }
    throw error;
  }
  const restoredStats = await lstatOrMissing(final);
  if (
    !restoredStats
    || restoredStats.isSymbolicLink()
    || !restoredStats.isDirectory()
    || identityOf(restoredStats) !== expectedIdentity
  ) {
    throw new Error(`restored final ownership lost after install: ${final}`);
  }
  await syncDirectory(parent);
  return { finalDir: final, identity: expectedIdentity };
}

function reportRollbackFailures(primaryError, failures, logError) {
  if (failures.length === 0) return;
  Object.defineProperty(primaryError, 'rollbackFailures', {
    configurable: true,
    enumerable: false,
    value: failures,
  });
  for (const failure of failures) {
    logError(`ASR_WASM_PUBLISH_ROLLBACK_FAILED: ${failure?.stack ?? failure}`);
  }
}

export async function recoverWasmPublication({
  stagingDir,
  finalDir,
  backupDir,
  stagingIdentity = '',
  backupIdentity = '',
  commitMarkerPath,
  renameNoReplace,
  beforeRestoreBackup = async () => {},
  beforeInstallRestoreCandidate = async () => {},
  beforeAtomicInstall = async () => {},
  afterInstallRestoreCandidate = async () => {},
} = {}) {
  if (typeof renameNoReplace !== 'function') {
    throw new TypeError('renameNoReplace atomic primitive is required');
  }
  const transaction = assertSiblingTransactionPaths(stagingDir, finalDir, backupDir);
  const transactionParent = path.dirname(transaction.final);
  if (typeof stagingIdentity !== 'string' || typeof backupIdentity !== 'string') {
    throw new TypeError('publication identities must be strings');
  }
  let expectedIdentity = stagingIdentity;
  let committed = false;
  if (commitMarkerPath) {
    const resolvedMarker = path.resolve(commitMarkerPath);
    if (path.dirname(resolvedMarker) !== transactionParent) {
      throw new TypeError('commit marker must be a sibling of publication paths');
    }
    const markerStats = await lstatOrMissing(resolvedMarker);
    if (markerStats) {
      const { handle, stats: openedMarkerStats } = await openRegularNoFollow(
        resolvedMarker,
        'publication commit marker',
      );
      try {
        const marker = JSON.parse(await handle.readFile('utf8'));
        assertExactKeys(
          marker,
          [
            'schemaVersion',
            'markerIdentity',
            'stagingIdentity',
            'backupIdentity',
            'finalDir',
            'backupDir',
          ],
          'publication commit marker',
        );
        const [finalMarkerHandleStats, finalMarkerPathStats] = await Promise.all([
          handle.stat(),
          fs.lstat(resolvedMarker),
        ]);
        if (
          marker.schemaVersion !== 1
          || marker.markerIdentity !== identityOf(openedMarkerStats)
          || identityOf(finalMarkerHandleStats) !== identityOf(openedMarkerStats)
          || identityOf(finalMarkerPathStats) !== identityOf(openedMarkerStats)
          || marker.stagingIdentity !== stagingIdentity
          || marker.backupIdentity !== (backupIdentity || null)
          || marker.finalDir !== transaction.final
          || marker.backupDir !== transaction.backup
        ) {
          throw new Error('publication commit marker does not match this transaction');
        }
        committed = true;
      } finally {
        await handle.close();
      }
    }
  }
  const staging = await lstatOrMissing(transaction.staging);
  if (staging) {
    if (staging.isSymbolicLink() || !staging.isDirectory()) {
      throw new Error(`staging output must be a real directory: ${transaction.staging}`);
    }
    if (!expectedIdentity) {
      throw new Error('staging identity is required when staging exists; refusing recovery');
    }
    if (identityOf(staging) !== expectedIdentity) {
      throw new Error('refusing to remove staging output not owned by this transaction');
    }
  }

  const backup = await lstatOrMissing(transaction.backup);
  if (backup) {
    if (backup.isSymbolicLink() || !backup.isDirectory()) {
      throw new Error(`publication backup must be a real directory: ${transaction.backup}`);
    }
    if (!backupIdentity || identityOf(backup) !== backupIdentity) {
      throw new Error('publication backup identity changed; refusing recovery');
    }
  }

  if (committed) {
    const currentFinal = await assertRealDirectory(transaction.final, 'committed final output');
    if (!expectedIdentity || identityOf(currentFinal) !== expectedIdentity) {
      throw new Error('committed final output identity changed; refusing cleanup');
    }
    if (staging) {
      await quarantineAndRemoveOwnedDirectory({
        directory: transaction.staging,
        expectedIdentity,
        renameNoReplace,
      });
    }
    await syncDirectory(transactionParent);
    return { committed: true, backupRetained: Boolean(backup) };
  }

  if (backup) {
    const currentFinal = await lstatOrMissing(transaction.final);
    if (currentFinal) {
      if (
        currentFinal.isSymbolicLink()
        || !currentFinal.isDirectory()
        || !expectedIdentity
        || identityOf(currentFinal) !== expectedIdentity
      ) {
        throw new Error('refusing to remove final output not owned by this transaction');
      }
      await quarantineAndRemoveOwnedDirectory({
        directory: transaction.final,
        expectedIdentity,
        renameNoReplace,
      });
    }
    await restoreOwnedBackupDirectory({
      backupDir: transaction.backup,
      finalDir: transaction.final,
      expectedIdentity: backupIdentity,
      renameNoReplace,
      beforeRestoreBackup,
      beforeInstallRestoreCandidate,
      beforeAtomicInstall,
      afterInstallRestoreCandidate,
    });
  } else {
    const currentFinal = await lstatOrMissing(transaction.final);
    if (currentFinal && expectedIdentity && identityOf(currentFinal) === expectedIdentity) {
      if (currentFinal.isSymbolicLink() || !currentFinal.isDirectory()) {
        throw new Error(`new final output must be a real directory: ${transaction.final}`);
      }
      await quarantineAndRemoveOwnedDirectory({
        directory: transaction.final,
        expectedIdentity,
        renameNoReplace,
      });
    }
  }

  if (await lstatOrMissing(transaction.staging)) {
    await quarantineAndRemoveOwnedDirectory({
      directory: transaction.staging,
      expectedIdentity,
      renameNoReplace,
    });
  }
  await syncDirectory(transactionParent);
  return { committed: false, backupRetained: false };
}

export async function publishVerifiedWasmBuild({
  stagingDir,
  finalDir,
  backupDir,
  expectedStagingIdentity,
  verify = verifyWasmBuild,
  logError = (message) => process.stderr.write(`${message}\n`),
  expectedFinalIdentity,
  commitMarkerPath,
  beforeMoveExistingFinal = async () => {},
  beforeMoveStagingToFinal = async () => {},
  afterBackupQuarantineRename = async () => {},
  renameNoReplace,
  beforeRestoreBackup = async () => {},
  beforeInstallRestoreCandidate = async () => {},
  beforeAtomicInstall = async () => {},
  afterInstallRestoreCandidate = async () => {},
} = {}) {
  if (typeof verify !== 'function') throw new TypeError('verify must be a function');
  if (typeof logError !== 'function') throw new TypeError('logError must be a function');
  if (typeof beforeMoveExistingFinal !== 'function') {
    throw new TypeError('beforeMoveExistingFinal must be a function');
  }
  if (typeof beforeMoveStagingToFinal !== 'function') {
    throw new TypeError('beforeMoveStagingToFinal must be a function');
  }
  if (typeof afterBackupQuarantineRename !== 'function') {
    throw new TypeError('afterBackupQuarantineRename must be a function');
  }
  if (typeof renameNoReplace !== 'function') {
    throw new TypeError('renameNoReplace atomic primitive is required');
  }
  if (typeof expectedStagingIdentity !== 'string' || expectedStagingIdentity.length === 0) {
    throw new TypeError('expectedStagingIdentity must be a non-empty string');
  }
  if (expectedFinalIdentity !== undefined && typeof expectedFinalIdentity !== 'string') {
    throw new TypeError('expectedFinalIdentity must be a string when provided');
  }
  const transaction = assertSiblingTransactionPaths(stagingDir, finalDir, backupDir);
  const transactionParent = path.dirname(transaction.final);
  const resolvedCommitMarker = commitMarkerPath ? path.resolve(commitMarkerPath) : undefined;
  if (resolvedCommitMarker && path.dirname(resolvedCommitMarker) !== transactionParent) {
    throw new TypeError('commit marker must be a sibling of publication paths');
  }

  const assertExpectedStaging = async () => {
    const stats = await assertRealDirectory(transaction.staging, 'staging output');
    if (identityOf(stats) !== expectedStagingIdentity) {
      throw new Error('staging output identity differs from expected publication identity');
    }
  };

  // This is intentionally the first filesystem operation on the transaction.
  // An invalid staging tree must never move or replace the current final tree.
  await assertExpectedStaging();
  const verification = await verify(transaction.staging);
  await assertExpectedStaging();
  const existingBackup = await lstatOrMissing(transaction.backup);
  if (existingBackup) {
    throw new Error(`publication backup already exists: ${transaction.backup}`);
  }

  const existingFinal = await lstatOrMissing(transaction.final);
  if (existingFinal && (existingFinal.isSymbolicLink() || !existingFinal.isDirectory())) {
    throw new Error(`existing final output must be a real directory: ${transaction.final}`);
  }
  const backupIdentity = existingFinal ? identityOf(existingFinal) : '';
  if (expectedFinalIdentity !== undefined && expectedFinalIdentity !== backupIdentity) {
    throw new Error('existing final identity differs from the expected publication identity');
  }

  let backupMoved = false;
  let newFinalMoved = false;
  let finalVerification;
  let commitMarkerIdentity = '';
  try {
    if (existingFinal) {
      await beforeMoveExistingFinal({
        finalDir: transaction.final,
        backupDir: transaction.backup,
        expectedIdentity: backupIdentity,
      });
      await renameNoReplace(transaction.final, transaction.backup);
      backupMoved = true;
      const movedBackup = await assertRealDirectory(transaction.backup, 'publication backup');
      if (identityOf(movedBackup) !== backupIdentity) {
        throw new Error('existing final identity changed before publication');
      }
    }
    await beforeMoveStagingToFinal({
      stagingDir: transaction.staging,
      finalDir: transaction.final,
      expectedIdentity: expectedStagingIdentity,
    });
    await assertExpectedStaging();
    await renameNoReplace(transaction.staging, transaction.final);
    newFinalMoved = true;
    await syncDirectory(transactionParent);
    const publishedStats = await assertRealDirectory(transaction.final, 'published final output');
    if (identityOf(publishedStats) !== expectedStagingIdentity) {
      throw new Error('published final output identity differs from verified staging output');
    }

    finalVerification = await verify(transaction.final);
    const verifiedFinalStats = await assertRealDirectory(
      transaction.final,
      'verified final output',
    );
    if (identityOf(verifiedFinalStats) !== expectedStagingIdentity) {
      throw new Error('published final output identity changed after verification');
    }
  } catch (primaryError) {
    const rollbackFailures = [];
    if (newFinalMoved) {
      try {
        const currentFinal = await assertRealDirectory(transaction.final, 'rollback final output');
        if (identityOf(currentFinal) !== expectedStagingIdentity) {
          throw new Error('refusing to remove a final output not created by this transaction');
        }
        await quarantineAndRemoveOwnedDirectory({
          directory: transaction.final,
          expectedIdentity: expectedStagingIdentity,
          renameNoReplace,
        });
        newFinalMoved = false;
      } catch (error) {
        rollbackFailures.push(error);
      }
    }
    if (backupMoved) {
      try {
        if (await lstatOrMissing(transaction.final)) {
          throw new Error('refusing to overwrite final output while restoring publication backup');
        }
        const currentBackup = await assertRealDirectory(
          transaction.backup,
          'publication backup',
        );
        if (!backupIdentity || identityOf(currentBackup) !== backupIdentity) {
          throw new Error('publication backup identity changed; refusing rollback');
        }
        await restoreOwnedBackupDirectory({
          backupDir: transaction.backup,
          finalDir: transaction.final,
          expectedIdentity: backupIdentity,
          renameNoReplace,
          beforeRestoreBackup,
          beforeInstallRestoreCandidate,
          beforeAtomicInstall,
          afterInstallRestoreCandidate,
        });
        backupMoved = false;
      } catch (error) {
        rollbackFailures.push(error);
      }
    }
    try {
      await syncDirectory(transactionParent);
    } catch (error) {
      rollbackFailures.push(error);
    }
    reportRollbackFailures(primaryError, rollbackFailures, logError);
    throw primaryError;
  }

  // The second verification and its immediate identity recheck form the commit
  // point. Nothing below may remove the verified final or restore a backup that
  // cleanup may have partially deleted.
  try {
    if (resolvedCommitMarker) {
      const markerHandle = await fs.open(
        resolvedCommitMarker,
        fsConstants.O_WRONLY
          | fsConstants.O_CREAT
          | fsConstants.O_EXCL
          | (fsConstants.O_NOFOLLOW ?? 0),
        0o600,
      );
      try {
        const markerStats = await markerHandle.stat();
        if (!markerStats.isFile()) throw new Error('publication commit marker is not a file');
        commitMarkerIdentity = identityOf(markerStats);
        await markerHandle.writeFile(`${JSON.stringify({
          schemaVersion: 1,
          markerIdentity: commitMarkerIdentity,
          stagingIdentity: expectedStagingIdentity,
          backupIdentity: backupIdentity || null,
          finalDir: transaction.final,
          backupDir: transaction.backup,
        })}\n`, 'utf8');
        await markerHandle.sync();
      } finally {
        await markerHandle.close();
      }
      await syncDirectory(transactionParent);
    }
    if (backupMoved) {
      const currentBackup = await assertRealDirectory(transaction.backup, 'publication backup');
      if (identityOf(currentBackup) !== backupIdentity) {
        throw new Error('publication backup identity changed before cleanup');
      }
      await quarantineAndRemoveOwnedDirectory({
        directory: transaction.backup,
        expectedIdentity: backupIdentity,
        renameNoReplace,
        afterQuarantineRename: afterBackupQuarantineRename,
      });
      backupMoved = false;
    }
    if (resolvedCommitMarker) {
      await quarantineAndUnlinkOwnedFile({
        filePath: resolvedCommitMarker,
        expectedIdentity: commitMarkerIdentity,
        renameNoReplace,
      });
    }
  } catch (cause) {
    const cleanupError = new Error(
      `ASR_WASM_PUBLISH_CLEANUP_FAILED: post-commit cleanup failed; verified final retained; cause: ${cause.message}`,
      { cause },
    );
    cleanupError.code = 'ASR_WASM_PUBLISH_CLEANUP_FAILED';
    cleanupError.committed = true;
    cleanupError.stagingIdentity = expectedStagingIdentity;
    cleanupError.backupIdentity = backupIdentity;
    if (cause?.tombstonePath) {
      cleanupError.tombstonePath = cause.tombstonePath;
      cleanupError.tombstoneIdentity = cause.tombstoneIdentity;
    }
    logError(cleanupError.message);
    throw cleanupError;
  }
  return { stagingVerification: verification, finalVerification };
}

function usage() {
  return 'Usage: node scripts/asr/verify-wasm-build.mjs <output-directory>';
}

async function runCli() {
  const [outputDir, ...extra] = process.argv.slice(2);
  if (!outputDir || extra.length !== 0) {
    process.stderr.write(`${usage()}\n`);
    process.exitCode = 2;
    return;
  }
  try {
    const result = await verifyWasmBuild(outputDir);
    process.stdout.write(
      `verified SIMD WebAssembly runtime: ${result.outputDir} (${result.files.length} files)\n`,
    );
  } catch (error) {
    process.stderr.write(`${error?.stack ?? error}\n`);
    process.exitCode = 1;
  }
}

const isMain = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) await runCli();
