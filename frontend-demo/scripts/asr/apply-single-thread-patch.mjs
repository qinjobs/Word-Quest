import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PINNED_SOURCE_COMMIT = '142807252687d81b40d6315f23470a1512a00de3';
const PATCH_FILE_NAME = 'sherpa-onnx-wasm-single-thread.patch';
const TRACKED_PATCH_RELATIVE_PATH = `frontend-demo/scripts/asr/${PATCH_FILE_NAME}`;
const MAX_PATCH_BYTES = 1024 * 1024;
const MAX_GIT_OUTPUT_BYTES = 4 * 1024 * 1024;
const GIT_STATUS_ARGS = Object.freeze([
  'status',
  '--porcelain=v1',
  '-z',
  '--untracked-files=all',
  '--ignored=matching',
]);
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;
const READ_NO_FOLLOW = constants.O_RDONLY | NO_FOLLOW;
const EXPECTED_CHANGED_FILES = Object.freeze([
  'CMakeLists.txt',
  'wasm/asr/CMakeLists.txt',
]);
const CANONICAL_DIFF_BASE64 = 'ZGlmZiAtLWdpdCBhL0NNYWtlTGlzdHMudHh0IGIvQ01ha2VMaXN0cy50eHQKaW5kZXggZWM4Zjc4NGEuLjhjNzhmNGM4IDEwMDY0NAotLS0gYS9DTWFrZUxpc3RzLnR4dAorKysgYi9DTWFrZUxpc3RzLnR4dApAQCAtMzMyLDEyICszMzIsNyBAQCBlbmRpZigpCiAKIGlmKFNIRVJQQV9PTk5YX0VOQUJMRV9XQVNNKQogICBhZGRfZGVmaW5pdGlvbnMoLURTSEVSUEFfT05OWF9FTkFCTEVfV0FTTT0xKQotICAjIEJ1aWxkIGV2ZXJ5IHdhc20gYXJ0aWZhY3Qgd2l0aCBwdGhyZWFkL2F0b21pY3Mgc3VwcG9ydCBzbyB0aGUgLmEgZmlsZXMKLSAgIyBjYW4gYmUgbGlua2VkIHdpdGggdGhlIHRocmVhZGVkIE9OTlggUnVudGltZSBwcmVidWlsZCBhbmQgYSB3YXNtIG1vZHVsZQotICAjIHRoYXQgcHJlLXNwYXducyBhIHdvcmtlciBwb29sLiBCcm93c2VycyByZXF1aXJlIENPT1AvQ09FUCBoZWFkZXJzIHRvCi0gICMgZXhwb3NlIFNoYXJlZEFycmF5QnVmZmVyOyB3YXNtL3NlcnZlLnB5IGlzIHByb3ZpZGVkIGZvciB0aGF0LgotICBzdHJpbmcoQVBQRU5EIENNQUtFX0NfRkxBR1MgIiAtcHRocmVhZCIpCi0gIHN0cmluZyhBUFBFTkQgQ01BS0VfQ1hYX0ZMQUdTICIgLXB0aHJlYWQgLWZleGNlcHRpb25zIikKKyAgc3RyaW5nKEFQUEVORCBDTUFLRV9DWFhfRkxBR1MgIiAtZmV4Y2VwdGlvbnMiKQogZW5kaWYoKQogCiBpZihTSEVSUEFfT05OWF9FTkFCTEVfV0FTTV9LV1MpCmRpZmYgLS1naXQgYS93YXNtL2Fzci9DTWFrZUxpc3RzLnR4dCBiL3dhc20vYXNyL0NNYWtlTGlzdHMudHh0CmluZGV4IGYyNDYyNzhjLi41YjBiMzA3NCAxMDA2NDQKLS0tIGEvd2FzbS9hc3IvQ01ha2VMaXN0cy50eHQKKysrIGIvd2FzbS9hc3IvQ01ha2VMaXN0cy50eHQKQEAgLTM5LDcgKzM5LDYgQEAgbGlzdChKT0lOIG1hbmdsZWRfZXhwb3J0ZWRfZnVuY3Rpb25zICIsIiBhbGxfZXhwb3J0ZWRfZnVuY3Rpb25zKQogaW5jbHVkZV9kaXJlY3Rvcmllcygke0NNQUtFX1NPVVJDRV9ESVJ9KQogc2V0KE1ZX0ZMQUdTICIgLXMgRk9SQ0VfRklMRVNZU1RFTT0xIC1zIElOSVRJQUxfTUVNT1JZPTUxMk1CIC1zIEFMTE9XX01FTU9SWV9HUk9XVEg9MSIpCiBzdHJpbmcoQVBQRU5EIE1ZX0ZMQUdTICIgLXNTVEFDS19TSVpFPTEwNDg1NzYwICIpICMgMTBNQgotc3RyaW5nKEFQUEVORCBNWV9GTEFHUyAiIC1wdGhyZWFkIC1zUFRIUkVBRF9QT09MX1NJWkU9NCAiKQogc3RyaW5nKEFQUEVORCBNWV9GTEFHUyAiIC1zRVhQT1JURURfRlVOQ1RJT05TPVtfQ29weUhlYXAsX21hbGxvYyxfZnJlZSwke2FsbF9leHBvcnRlZF9mdW5jdGlvbnN9XSAiKQogc3RyaW5nKEFQUEVORCBNWV9GTEFHUyAiLS1wcmVsb2FkLWZpbGUgJHtDTUFLRV9DVVJSRU5UX1NPVVJDRV9ESVJ9L2Fzc2V0c0AuICIpCiBzdHJpbmcoQVBQRU5EIE1ZX0ZMQUdTICIgLXNFWFBPUlRFRF9SVU5USU1FX01FVEhPRFM9WydjY2FsbCcsJ3N0cmluZ1RvVVRGOCcsJ3NldFZhbHVlJywnZ2V0VmFsdWUnLCdsZW5ndGhCeXRlc1VURjgnLCdVVEY4VG9TdHJpbmcnLCdIRUFQVTgnLCdIRUFQMTYnLCdIRUFQMzInLCdIRUFQVTMyJywnSEVBUEYzMicsJ0hFQVBGNjQnXSAiKQo=';

export const SINGLE_THREAD_PATCH_SHA256 = '0b70d003a640c86892352a8d04dcdc1b35b543d0b38117a5b5be1b033f48a494';
export const SINGLE_THREAD_CANONICAL_DIFF_SHA256 = 'edd2644a1b9c1ade8883dcdef0a2764a9824424ab494e6b022723339bd7e0a79';
export const SINGLE_THREAD_CANONICAL_DIFF = Buffer.from(CANONICAL_DIFF_BASE64, 'base64');

export class SingleThreadPatchError extends Error {
  constructor(message, options = {}) {
    super(`ASR_SINGLE_THREAD_PATCH_INVALID: ${message}`, options);
    this.name = 'SingleThreadPatchError';
    this.code = 'ASR_SINGLE_THREAD_PATCH_INVALID';
  }
}

const invalid = (message, cause) => new SingleThreadPatchError(
  message,
  cause ? { cause } : undefined,
);
const identityOf = (stats) => `${stats.dev}:${stats.ino}`;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function sameRegularIdentity(pathStats, handleStats) {
  return !pathStats.isSymbolicLink()
    && pathStats.isFile()
    && handleStats.isFile()
    && identityOf(pathStats) === identityOf(handleStats);
}

async function runGit(cwd, args, { stdin } = {}) {
  if (stdin !== undefined && !Buffer.isBuffer(stdin)) {
    throw new TypeError('git stdin must be a Buffer');
  }
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, {
      cwd,
      shell: false,
      stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    const stdout = [];
    const stderr = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let processError;
    const collect = (chunks, isStdout) => (chunk) => {
      const nextSize = (isStdout ? stdoutBytes : stderrBytes) + chunk.length;
      if (isStdout) stdoutBytes = nextSize;
      else stderrBytes = nextSize;
      if (nextSize > MAX_GIT_OUTPUT_BYTES) {
        processError = invalid('git output exceeded the bounded verification limit');
        child.kill('SIGKILL');
        return;
      }
      chunks.push(chunk);
    };
    child.stdout.on('data', collect(stdout, true));
    child.stderr.on('data', collect(stderr, false));
    child.once('error', reject);
    if (stdin !== undefined) {
      child.stdin.once('error', (error) => {
        processError ??= invalid(`git ${args.join(' ')} stdin failed`, error);
        child.kill('SIGKILL');
      });
      child.stdin.end(stdin);
    }
    child.once('close', (code, signal) => {
      if (processError) {
        reject(processError);
        return;
      }
      const stderrText = Buffer.concat(stderr).toString('utf8').trim();
      if (code !== 0 || signal !== null) {
        reject(invalid(
          `git ${args.join(' ')} failed: ${stderrText || `exit=${code} signal=${signal ?? 'none'}`}`,
        ));
        return;
      }
      resolve(Buffer.concat(stdout));
    });
  });
}

async function verifyRepositoryRoot(directory, label) {
  const resolved = path.resolve(directory);
  const stats = await fs.lstat(resolved);
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    throw invalid(`${label} must be a real directory`);
  }
  const canonical = await fs.realpath(resolved);
  const gitRoot = (await runGit(canonical, ['rev-parse', '--show-toplevel']))
    .toString('utf8').trim();
  if (await fs.realpath(gitRoot) !== canonical) {
    throw invalid(`${label} must be the exact Git top-level`);
  }
  return canonical;
}

async function readBounded(handle, maximumBytes, label) {
  const chunks = [];
  let totalBytes = 0;
  while (true) {
    const capacity = Math.min(64 * 1024, maximumBytes + 1 - totalBytes);
    if (capacity <= 0) throw invalid(`${label} exceeded the bounded verification limit`);
    const buffer = Buffer.allocUnsafe(capacity);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
    if (bytesRead === 0) return Buffer.concat(chunks, totalBytes);
    totalBytes += bytesRead;
    if (totalBytes > maximumBytes) {
      throw invalid(`${label} exceeded the bounded verification limit`);
    }
    chunks.push(buffer.subarray(0, bytesRead));
  }
}

async function readReviewedPatch(policy) {
  const patchPath = path.resolve(policy.patchPath);
  const expectedPath = path.resolve(
    policy.patchRepositoryRoot,
    policy.trackedPatchRelativePath,
  );
  if (patchPath !== expectedPath) throw invalid('reviewed patch path is not the tracked expected path');

  const repositoryRoot = await verifyRepositoryRoot(
    policy.patchRepositoryRoot,
    'patch repository root',
  );
  const tracked = (await runGit(repositoryRoot, [
    'ls-files', '--error-unmatch', '--', policy.trackedPatchRelativePath,
  ])).toString('utf8').trim();
  if (tracked !== policy.trackedPatchRelativePath) {
    throw invalid('reviewed patch is not tracked at the expected repository path');
  }

  const pathStats = await fs.lstat(patchPath);
  if (pathStats.isSymbolicLink() || !pathStats.isFile()) {
    throw invalid('reviewed patch must be a regular non-symlink file');
  }
  if (pathStats.size <= 0 || pathStats.size > MAX_PATCH_BYTES) {
    throw invalid('reviewed patch size is outside the bounded verification limit');
  }

  const handle = await fs.open(patchPath, READ_NO_FOLLOW);
  try {
    const openedStats = await handle.stat();
    if (!sameRegularIdentity(pathStats, openedStats)) {
      throw invalid('reviewed patch identity changed while opening');
    }
    const bytes = await readBounded(handle, MAX_PATCH_BYTES, 'reviewed patch');
    const [finalHandleStats, finalPathStats] = await Promise.all([
      handle.stat(),
      fs.lstat(patchPath),
    ]);
    if (
      !sameRegularIdentity(finalPathStats, finalHandleStats)
      || identityOf(openedStats) !== identityOf(finalHandleStats)
      || finalHandleStats.size !== bytes.length
    ) {
      throw invalid('reviewed patch changed while reading');
    }
    const digest = sha256(bytes);
    if (digest !== policy.expectedPatchSha256) {
      throw invalid(
        `reviewed patch SHA-256 mismatch: expected ${policy.expectedPatchSha256}, got ${digest}`,
      );
    }
    return { bytes, digest };
  } finally {
    await handle.close();
  }
}

function verifyLockedPatchBytes(reviewedPatch) {
  if (sha256(reviewedPatch.bytes) !== reviewedPatch.digest) {
    throw invalid('locked in-memory patch bytes changed');
  }
}

async function runGitWithLockedPatch(cwd, args, reviewedPatch) {
  verifyLockedPatchBytes(reviewedPatch);
  try {
    return await runGit(cwd, args, { stdin: reviewedPatch.bytes });
  } finally {
    verifyLockedPatchBytes(reviewedPatch);
  }
}

function validatePolicy(policy) {
  if (!policy || typeof policy !== 'object') throw new TypeError('patch policy is required');
  for (const key of [
    'expectedSourceCommit',
    'patchPath',
    'patchRepositoryRoot',
    'trackedPatchRelativePath',
    'expectedPatchSha256',
    'expectedCanonicalDiffSha256',
  ]) {
    if (typeof policy[key] !== 'string' || policy[key].length === 0) {
      throw new TypeError(`patch policy.${key} must be a non-empty string`);
    }
  }
  if (!Buffer.isBuffer(policy.expectedCanonicalDiff)) {
    throw new TypeError('patch policy.expectedCanonicalDiff must be a Buffer');
  }
  if (!Array.isArray(policy.expectedChangedFiles) || policy.expectedChangedFiles.length === 0) {
    throw new TypeError('patch policy.expectedChangedFiles must be a non-empty array');
  }
}

async function verifyPatchedWorktree(sourceRoot, expectedChangedFiles) {
  const expectedRecords = new Set(
    expectedChangedFiles.map((name) => ` M ${name}`),
  );
  const actualRecords = (await runGit(sourceRoot, [...GIT_STATUS_ARGS]))
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
  if (
    actualRecords.length !== expectedRecords.size
    || actualRecords.some((record) => !expectedRecords.has(record))
  ) {
    throw invalid('patched source worktree contains unexpected entries');
  }
}

function productionPolicy() {
  const repositoryRoot = path.resolve(import.meta.dirname, '../../..');
  return {
    expectedSourceCommit: PINNED_SOURCE_COMMIT,
    patchPath: path.join(import.meta.dirname, PATCH_FILE_NAME),
    patchRepositoryRoot: repositoryRoot,
    trackedPatchRelativePath: TRACKED_PATCH_RELATIVE_PATH,
    expectedPatchSha256: SINGLE_THREAD_PATCH_SHA256,
    expectedCanonicalDiff: Buffer.from(CANONICAL_DIFF_BASE64, 'base64'),
    expectedCanonicalDiffSha256: SINGLE_THREAD_CANONICAL_DIFF_SHA256,
    expectedChangedFiles: [...EXPECTED_CHANGED_FILES],
  };
}

export async function applySingleThreadPatch({
  sourceRoot,
  policy = productionPolicy(),
  hooks = {},
}) {
  if (typeof sourceRoot !== 'string' || sourceRoot.length === 0) {
    throw new TypeError('sourceRoot must be a non-empty string');
  }
  validatePolicy(policy);
  const canonicalSource = await verifyRepositoryRoot(sourceRoot, 'pinned source root');
  const sourceHead = (await runGit(canonicalSource, ['rev-parse', 'HEAD']))
    .toString('utf8').trim();
  if (sourceHead !== policy.expectedSourceCommit) {
    throw invalid(
      `pinned source HEAD mismatch: expected ${policy.expectedSourceCommit}, got ${sourceHead}`,
    );
  }
  const initialStatus = await runGit(canonicalSource, [...GIT_STATUS_ARGS]);
  if (initialStatus.length !== 0) throw invalid('pinned source must be clean before patching');

  const reviewedPatch = await readReviewedPatch(policy);
  await runGitWithLockedPatch(canonicalSource, ['apply', '--check', '-'], reviewedPatch);
  await hooks.afterCheck?.({ patchPath: policy.patchPath });
  await runGitWithLockedPatch(canonicalSource, ['apply', '-'], reviewedPatch);
  await hooks.postApply?.({});
  verifyLockedPatchBytes(reviewedPatch);

  const canonicalDiff = await runGit(canonicalSource, [
    'diff', '--binary', '--no-ext-diff', '--no-textconv',
  ]);
  const canonicalDiffSha256 = sha256(canonicalDiff);
  if (
    canonicalDiffSha256 !== policy.expectedCanonicalDiffSha256
    || !canonicalDiff.equals(policy.expectedCanonicalDiff)
  ) {
    throw invalid('canonical source diff does not match the reviewed patch');
  }
  const changedFilesBytes = await runGit(canonicalSource, [
    'diff', '--name-only', '-z', '--no-ext-diff', '--no-textconv',
  ]);
  const changedFiles = changedFilesBytes
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
  if (
    changedFiles.length !== policy.expectedChangedFiles.length
    || changedFiles.some((name, index) => name !== policy.expectedChangedFiles[index])
  ) {
    throw invalid('patched source changed files outside the reviewed set');
  }
  await verifyPatchedWorktree(canonicalSource, policy.expectedChangedFiles);
  return {
    canonicalDiffSha256,
    changedFiles,
    patchSha256: reviewedPatch.digest,
  };
}

async function runCli() {
  const [sourceRoot, ...extra] = process.argv.slice(2);
  if (!sourceRoot || extra.length !== 0) {
    process.stderr.write('usage: node apply-single-thread-patch.mjs SOURCE_ROOT\n');
    process.exitCode = 64;
    return;
  }
  try {
    const result = await applySingleThreadPatch({ sourceRoot });
    process.stdout.write(
      `applied reviewed single-thread patch (${result.canonicalDiffSha256})\n`,
    );
  } catch (error) {
    process.stderr.write(`${error?.stack ?? error}\n`);
    process.exitCode = 1;
  }
}

const isMain = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) await runCli();
