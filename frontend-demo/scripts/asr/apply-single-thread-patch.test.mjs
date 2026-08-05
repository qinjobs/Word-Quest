import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const HELPER_PATH = path.resolve(import.meta.dirname, 'apply-single-thread-patch.mjs');
const helperModule = await import(HELPER_PATH).catch(() => ({}));

const {
  applySingleThreadPatch,
  SINGLE_THREAD_CANONICAL_DIFF,
  SINGLE_THREAD_CANONICAL_DIFF_SHA256,
  SINGLE_THREAD_PATCH_SHA256,
} = helperModule;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function runGit(cwd, args) {
  const { spawn } = await import('node:child_process');
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, {
      cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({
      code,
      signal,
      stdout: Buffer.concat(stdout),
      stderr: Buffer.concat(stderr).toString('utf8'),
    }));
  });
}

async function runProcess(command, args, cwd) {
  const { spawn } = await import('node:child_process');
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({
      code,
      signal,
      stdout: Buffer.concat(stdout).toString('utf8'),
      stderr: Buffer.concat(stderr).toString('utf8'),
    }));
  });
}

async function initRepository(directory) {
  await fs.mkdir(directory, { recursive: true });
  for (const args of [
    ['init', '-q'],
    ['config', 'user.name', 'ASR Test'],
    ['config', 'user.email', 'asr-test@example.invalid'],
  ]) {
    const result = await runGit(directory, args);
    assert.equal(result.code, 0, result.stderr);
  }
}

async function commitAll(directory, message) {
  assert.equal((await runGit(directory, ['add', '.'])).code, 0);
  const commit = await runGit(directory, ['commit', '-qm', message]);
  assert.equal(commit.code, 0, commit.stderr);
  return (await runGit(directory, ['rev-parse', 'HEAD'])).stdout.toString('utf8').trim();
}

async function makePatchFixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-patch-helper-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const patchRepositoryRoot = path.join(root, 'controller');
  const sourceRoot = path.join(root, 'source');
  await Promise.all([initRepository(patchRepositoryRoot), initRepository(sourceRoot)]);

  const originalFiles = new Map([
    ['.gitignore', 'IGNORED_INJECTION\n'],
    ['CMakeLists.txt', [
      'if(SHERPA_ONNX_ENABLE_WASM)',
      '  add_definitions(-DSHERPA_ONNX_ENABLE_WASM=1)',
      '  string(APPEND CMAKE_C_FLAGS " -pthread")',
      '  string(APPEND CMAKE_CXX_FLAGS " -pthread -fexceptions")',
      'endif()',
      '',
    ].join('\n')],
    ['wasm/asr/CMakeLists.txt', [
      'set(MY_FLAGS " -s FORCE_FILESYSTEM=1")',
      'string(APPEND MY_FLAGS " -pthread -sPTHREAD_POOL_SIZE=4 ")',
      'string(APPEND MY_FLAGS " -sEXPORTED_FUNCTIONS=[] ")',
      '',
    ].join('\n')],
  ]);
  const patchedFiles = new Map([
    ['CMakeLists.txt', [
      'if(SHERPA_ONNX_ENABLE_WASM)',
      '  add_definitions(-DSHERPA_ONNX_ENABLE_WASM=1)',
      '  string(APPEND CMAKE_CXX_FLAGS " -fexceptions")',
      'endif()',
      '',
    ].join('\n')],
    ['wasm/asr/CMakeLists.txt', [
      'set(MY_FLAGS " -s FORCE_FILESYSTEM=1")',
      'string(APPEND MY_FLAGS " -sEXPORTED_FUNCTIONS=[] ")',
      '',
    ].join('\n')],
  ]);

  for (const [name, contents] of originalFiles) {
    const target = path.join(sourceRoot, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, contents);
  }
  const expectedSourceCommit = await commitAll(sourceRoot, 'source fixture');

  for (const [name, contents] of patchedFiles) {
    await fs.writeFile(path.join(sourceRoot, name), contents);
  }
  const diff = await runGit(sourceRoot, [
    'diff',
    '--binary',
    '--no-ext-diff',
    '--no-textconv',
  ]);
  assert.equal(diff.code, 0, diff.stderr);
  for (const [name, contents] of originalFiles) {
    await fs.writeFile(path.join(sourceRoot, name), contents);
  }
  assert.equal((await runGit(sourceRoot, ['status', '--porcelain=v1', '--untracked-files=all']))
    .stdout.toString('utf8'), '');

  const trackedPatchRelativePath = 'scripts/asr/single-thread.patch';
  const patchPath = path.join(patchRepositoryRoot, trackedPatchRelativePath);
  await fs.mkdir(path.dirname(patchPath), { recursive: true });
  await fs.writeFile(patchPath, diff.stdout);
  await commitAll(patchRepositoryRoot, 'patch fixture');

  const policy = {
    expectedSourceCommit,
    patchPath,
    patchRepositoryRoot,
    trackedPatchRelativePath,
    expectedPatchSha256: sha256(diff.stdout),
    expectedCanonicalDiff: diff.stdout,
    expectedCanonicalDiffSha256: sha256(diff.stdout),
    expectedChangedFiles: ['CMakeLists.txt', 'wasm/asr/CMakeLists.txt'],
  };
  return {
    diff: diff.stdout,
    originalFiles,
    patchPath,
    patchRepositoryRoot,
    policy,
    sourceRoot,
  };
}

function requireHelper() {
  assert.equal(
    typeof applySingleThreadPatch,
    'function',
    'applySingleThreadPatch must be exported by the patch helper',
  );
}

test('locks the reviewed production patch and canonical diff digests', () => {
  assert.equal(
    SINGLE_THREAD_PATCH_SHA256,
    '0b70d003a640c86892352a8d04dcdc1b35b543d0b38117a5b5be1b033f48a494',
  );
  assert.equal(
    SINGLE_THREAD_CANONICAL_DIFF_SHA256,
    'edd2644a1b9c1ade8883dcdef0a2764a9824424ab494e6b022723339bd7e0a79',
  );
  assert.ok(Buffer.isBuffer(SINGLE_THREAD_CANONICAL_DIFF));
  assert.equal(SINGLE_THREAD_CANONICAL_DIFF.length, 1580);
  assert.equal(sha256(SINGLE_THREAD_CANONICAL_DIFF), SINGLE_THREAD_CANONICAL_DIFF_SHA256);
});

test('applies a tracked reviewed patch and verifies its exact canonical diff', async (t) => {
  requireHelper();
  const fixture = await makePatchFixture(t);

  const result = await applySingleThreadPatch({
    sourceRoot: fixture.sourceRoot,
    policy: fixture.policy,
  });

  assert.equal(result.patchSha256, fixture.policy.expectedPatchSha256);
  assert.equal(result.canonicalDiffSha256, fixture.policy.expectedCanonicalDiffSha256);
  assert.deepEqual(result.changedFiles, fixture.policy.expectedChangedFiles);
});

test('rejects a same-file patch with an unreviewed injection before applying it', async (t) => {
  requireHelper();
  const fixture = await makePatchFixture(t);
  await fs.appendFile(fixture.patchPath, [
    'diff --git a/CMakeLists.txt b/CMakeLists.txt',
    '--- a/CMakeLists.txt',
    '+++ b/CMakeLists.txt',
    '@@ -1,1 +1,2 @@',
    ' if(SHERPA_ONNX_ENABLE_WASM)',
    '+UNREVIEWED_INJECTION',
    'diff --git a/wasm/asr/CMakeLists.txt b/wasm/asr/CMakeLists.txt',
    '+UNREVIEWED_INJECTION',
    '',
  ].join('\n'));

  await assert.rejects(
    applySingleThreadPatch({ sourceRoot: fixture.sourceRoot, policy: fixture.policy }),
    /reviewed patch SHA-256 mismatch/,
  );
  assert.equal((await runGit(fixture.sourceRoot, ['status', '--porcelain=v1', '--untracked-files=all']))
    .stdout.toString('utf8'), '');
});

test('rejects a stale expected patch digest', async (t) => {
  requireHelper();
  const fixture = await makePatchFixture(t);

  await assert.rejects(
    applySingleThreadPatch({
      sourceRoot: fixture.sourceRoot,
      policy: { ...fixture.policy, expectedPatchSha256: '0'.repeat(64) },
    }),
    /reviewed patch SHA-256 mismatch/,
  );
});

test('rejects a symlink at the tracked patch path', async (t) => {
  requireHelper();
  const fixture = await makePatchFixture(t);
  const target = path.join(path.dirname(fixture.patchPath), 'foreign.patch');
  await fs.writeFile(target, fixture.diff);
  await fs.rm(fixture.patchPath);
  await fs.symlink(target, fixture.patchPath);

  await assert.rejects(
    applySingleThreadPatch({ sourceRoot: fixture.sourceRoot, policy: fixture.policy }),
    /reviewed patch must be a regular non-symlink file/,
  );
});

test('rejects a reviewed patch larger than the bounded one-MiB limit', async (t) => {
  requireHelper();
  const fixture = await makePatchFixture(t);
  await fs.writeFile(fixture.patchPath, Buffer.alloc((1024 * 1024) + 1, 0x41));

  await assert.rejects(
    applySingleThreadPatch({ sourceRoot: fixture.sourceRoot, policy: fixture.policy }),
    /reviewed patch size is outside the bounded verification limit/,
  );
});

test('uses the locked in-memory bytes when the original patch path is swapped after check', async (t) => {
  requireHelper();
  const fixture = await makePatchFixture(t);
  let hookContext;

  await applySingleThreadPatch({
    sourceRoot: fixture.sourceRoot,
    policy: fixture.policy,
    hooks: {
      afterCheck: async (context) => {
        hookContext = context;
        await fs.rm(fixture.patchPath);
        await fs.writeFile(fixture.patchPath, 'UNREVIEWED_INJECTION\n');
      },
    },
  });

  const actualDiff = await runGit(fixture.sourceRoot, [
    'diff', '--binary', '--no-ext-diff', '--no-textconv',
  ]);
  assert.equal(hookContext.snapshotPath, undefined);
  assert.deepEqual(actualDiff.stdout, fixture.diff);
});

test('has no filesystem snapshot cleanup surface and never deletes a foreign file', async (t) => {
  requireHelper();
  const fixture = await makePatchFixture(t);
  const foreignPath = path.join(fixture.sourceRoot, '.word-quest-reviewer-foreign.patch');
  let hookContext;

  await assert.rejects(
    applySingleThreadPatch({
      sourceRoot: fixture.sourceRoot,
      policy: fixture.policy,
      hooks: {
        afterCheck: async (context) => {
          hookContext = context;
          await fs.writeFile(foreignPath, 'FOREIGN_REPLACEMENT\n');
        },
      },
    }),
    /patched source worktree contains unexpected entries/,
  );
  assert.equal(hookContext.snapshotPath, undefined);
  assert.equal(await fs.readFile(foreignPath, 'utf8'), 'FOREIGN_REPLACEMENT\n');
  const helperSource = await fs.readFile(HELPER_PATH, 'utf8');
  assert.doesNotMatch(helperSource, /fs\.unlink|createPrivateSnapshot|snapshotPath/);
  assert.match(helperSource, /\['apply', '--check', '-'\]/u);
  assert.match(helperSource, /\['apply', '-'\]/u);
});

test('production CLI rejects any hook argument before touching the source checkout', async (t) => {
  const fixture = await makePatchFixture(t);

  const result = await runProcess(
    process.execPath,
    [HELPER_PATH, fixture.sourceRoot, '--after-check-hook=untrusted'],
    fixture.patchRepositoryRoot,
  );

  assert.equal(result.code, 64);
  assert.equal(result.signal, null);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /^usage: node apply-single-thread-patch\.mjs SOURCE_ROOT\n$/u);
  assert.equal((await runGit(fixture.sourceRoot, [
    'status', '--porcelain=v1', '--untracked-files=all',
  ])).stdout.toString('utf8'), '');
});

test('rejects additional post-apply edits even when they touch only reviewed files', async (t) => {
  requireHelper();
  const fixture = await makePatchFixture(t);

  await assert.rejects(
    applySingleThreadPatch({
      sourceRoot: fixture.sourceRoot,
      policy: fixture.policy,
      hooks: {
        postApply: async () => {
          await fs.appendFile(
            path.join(fixture.sourceRoot, 'CMakeLists.txt'),
            'UNREVIEWED_INJECTION\n',
          );
        },
      },
    }),
    /canonical source diff does not match the reviewed patch/,
  );
});

test('rejects an additional untracked file created after patch application', async (t) => {
  requireHelper();
  const fixture = await makePatchFixture(t);

  await assert.rejects(
    applySingleThreadPatch({
      sourceRoot: fixture.sourceRoot,
      policy: fixture.policy,
      hooks: {
        postApply: async () => {
          await fs.writeFile(
            path.join(fixture.sourceRoot, 'UNREVIEWED_INJECTION'),
            'unreviewed\n',
          );
        },
      },
    }),
    /patched source worktree contains unexpected entries/,
  );
});

test('rejects an additional ignored file created after patch application', async (t) => {
  requireHelper();
  const fixture = await makePatchFixture(t);

  await assert.rejects(
    applySingleThreadPatch({
      sourceRoot: fixture.sourceRoot,
      policy: fixture.policy,
      hooks: {
        postApply: async () => {
          await fs.writeFile(
            path.join(fixture.sourceRoot, 'IGNORED_INJECTION'),
            'unreviewed\n',
          );
        },
      },
    }),
    /patched source worktree contains unexpected entries/,
  );
});

test('the production tracked patch passes against the available pinned checkout', async (t) => {
  requireHelper();
  const sourceRoot = path.resolve(import.meta.dirname, '../../.asr-cache/source/sherpa-onnx');
  try {
    const stats = await fs.lstat(path.join(sourceRoot, '.git'));
    if (!stats.isDirectory()) throw new Error('not a repository');
  } catch {
    t.skip('pinned sherpa-onnx checkout is not available in this environment');
    return;
  }
  const originals = await Promise.all([
    fs.readFile(path.join(sourceRoot, 'CMakeLists.txt')),
    fs.readFile(path.join(sourceRoot, 'wasm/asr/CMakeLists.txt')),
  ]);
  t.after(async () => {
    await fs.writeFile(path.join(sourceRoot, 'CMakeLists.txt'), originals[0]);
    await fs.writeFile(path.join(sourceRoot, 'wasm/asr/CMakeLists.txt'), originals[1]);
  });

  const result = await applySingleThreadPatch({ sourceRoot });

  assert.equal(result.patchSha256, SINGLE_THREAD_PATCH_SHA256);
  assert.equal(result.canonicalDiffSha256, SINGLE_THREAD_CANONICAL_DIFF_SHA256);
});
