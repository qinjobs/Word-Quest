import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  createRenameNoReplace,
  publishVerifiedWasmBuild,
  quarantineAndRemoveOwnedDirectory,
  quarantineAndUnlinkOwnedFile,
  recoverWasmPublication,
  restoreOwnedBackupDirectory,
  verifyWasmBuild,
} from './verify-wasm-build.mjs';

const RUNTIME_VERSION = '1.13.4';
const MODEL_VERSION = 'streaming-zipformer-zh-14m-int8-2023-02-23';
const VARIANT = 'simd';
const RUNTIME_FILES = [
  'sherpa-onnx-asr.js',
  'sherpa-onnx-wasm-main-asr.data',
  'sherpa-onnx-wasm-main-asr.js',
  'sherpa-onnx-wasm-main-asr.wasm',
];
const MANIFEST_NAME = 'runtime-manifest.json';
const VERIFIER_PATH = path.resolve(import.meta.dirname, 'verify-wasm-build.mjs');
const BUILD_SCRIPT_PATH = path.resolve(import.meta.dirname, 'build-wasm.sh');

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

const WASM_HEADER = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);

function wasmWithSections(...sections) {
  return Buffer.concat([WASM_HEADER, ...sections.map(({ id, payload }) => Buffer.from([
    id,
    payload.length,
    ...payload,
  ]))]);
}

function wasmWithDefinedMemory(flags) {
  const limits = flags & 0x01 ? [flags, 0x01, 0x01] : [flags, 0x01];
  return wasmWithSections({ id: 0x05, payload: [0x01, ...limits] });
}

function wasmWithImportedMemory(flags) {
  const limits = flags & 0x01 ? [flags, 0x01, 0x01] : [flags, 0x01];
  return wasmWithSections({
    id: 0x02,
    payload: [
      0x01,
      0x01, 0x6d,
      0x03, 0x6d, 0x65, 0x6d,
      0x02,
      ...limits,
    ],
  });
}

async function makeFixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-wasm-verify-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const outputDir = path.join(root, 'simd');
  await fs.mkdir(outputDir);

  const payloads = new Map();
  for (const name of RUNTIME_FILES) {
    let bytes = Buffer.from(`fixture:${name}\n`);
    if (name === 'sherpa-onnx-asr.js') {
      bytes = Buffer.from('const config = { numThreads: 1 };\n');
    } else if (name === 'sherpa-onnx-wasm-main-asr.js') {
      bytes = Buffer.from('var Module = {};\n');
    } else if (name === 'sherpa-onnx-wasm-main-asr.wasm') {
      bytes = wasmWithDefinedMemory(0x00);
    }
    payloads.set(name, bytes);
    await fs.writeFile(path.join(outputDir, name), bytes);
  }

  const manifest = {
    schemaVersion: 1,
    runtimeVersion: RUNTIME_VERSION,
    modelVersion: MODEL_VERSION,
    variant: VARIANT,
    files: RUNTIME_FILES.map((name) => ({
      name,
      sizeBytes: payloads.get(name).length,
      sha256: sha256(payloads.get(name)),
    })),
  };
  await writeManifest(outputDir, manifest);
  return { root, outputDir, manifest, payloads };
}

async function replaceArtifact(outputDir, manifest, name, bytes) {
  const payload = Buffer.from(bytes);
  await fs.writeFile(path.join(outputDir, name), payload);
  const artifact = manifest.files.find((entry) => entry.name === name);
  assert.ok(artifact, `missing fixture manifest entry: ${name}`);
  artifact.sizeBytes = payload.length;
  artifact.sha256 = sha256(payload);
  await writeManifest(outputDir, manifest);
}

async function writeManifest(outputDir, manifest) {
  await fs.writeFile(
    path.join(outputDir, MANIFEST_NAME),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
}

async function runCli(outputDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [VERIFIER_PATH, outputDir], {
      cwd: path.resolve(import.meta.dirname, '../..'),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}

async function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}

async function compileRenameNoReplaceHelper(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-rename-noreplace-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const buildScript = await fs.readFile(BUILD_SCRIPT_PATH, 'utf8');
  const match = buildScript.match(
    /<<'RENAME_NOREPLACE_C'\n([\s\S]*?)\nRENAME_NOREPLACE_C/,
  );
  assert.ok(match, 'build script must embed RENAME_NOREPLACE_C source');
  const sourcePath = path.join(root, 'rename-no-replace.c');
  const helperPath = path.join(root, 'rename-no-replace');
  await fs.writeFile(sourcePath, match[1]);
  const compile = await runProcess('cc', ['-std=c11', '-Wall', '-Wextra', '-Werror', sourcePath, '-o', helperPath]);
  assert.equal(compile.code, 0, compile.stderr);
  return { root, helperPath, renameNoReplace: await createRenameNoReplace(helperPath) };
}

async function testRenameNoReplace(source, destination) {
  try {
    await fs.lstat(destination);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      await fs.rename(source, destination);
      return;
    }
    throw error;
  }
  throw new Error(`atomic no-replace rename failed: destination exists: ${destination}`);
}

async function pathIdentity(filePath) {
  const stats = await fs.lstat(filePath);
  return `${stats.dev}:${stats.ino}`;
}

function extractShellFunction(source, name) {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => line === `${name}() {`);
  assert.notEqual(start, -1, `missing shell function: ${name}`);
  const endOffset = lines.slice(start + 1).findIndex((line) => line === '}');
  assert.notEqual(endOffset, -1, `unterminated shell function: ${name}`);
  return lines.slice(start, start + endOffset + 2).join('\n');
}

test('accepts the exact verified SIMD runtime artifact set', async (t) => {
  const { outputDir } = await makeFixture(t);

  const result = await verifyWasmBuild(outputDir);

  assert.equal(result.runtimeVersion, RUNTIME_VERSION);
  assert.equal(result.modelVersion, MODEL_VERSION);
  assert.equal(result.variant, VARIANT);
  assert.deepEqual(result.files.map(({ name }) => name), RUNTIME_FILES);
});

test('accepts a non-shared WebAssembly memory and ignores wrapper numThreads config', async (t) => {
  const { outputDir } = await makeFixture(t);

  await verifyWasmBuild(outputDir);
});

test('accepts the valid data-count section position before the code section', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  await replaceArtifact(
    outputDir,
    manifest,
    'sherpa-onnx-wasm-main-asr.wasm',
    wasmWithSections(
      { id: 0x05, payload: [0x01, 0x00, 0x01] },
      { id: 0x0c, payload: [0x00] },
      { id: 0x0a, payload: [0x00] },
    ),
  );

  await verifyWasmBuild(outputDir);
});

test('ignores pthread words in runtime JavaScript comments and strings', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  await replaceArtifact(
    outputDir,
    manifest,
    'sherpa-onnx-wasm-main-asr.js',
    [
      'var Module = {};',
      '// PThread, PTHREAD_POOL_SIZE, and new WebAssembly.Memory({shared:true}) are unsupported.',
      'const buildNote = "new WebAssembly.Memory({ initial: 1, shared: true }) is forbidden";',
    ].join('\n'),
  );

  await verifyWasmBuild(outputDir);
});

test('ignores executable-looking shared-memory JavaScript text when the Wasm memory is private', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  await replaceArtifact(
    outputDir,
    manifest,
    'sherpa-onnx-wasm-main-asr.js',
    'var Module = {};\nnew WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });\n',
  );

  await verifyWasmBuild(outputDir);
});

test('rejects an old pthread runtime fixture because its WebAssembly imports shared memory', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  await replaceArtifact(
    outputDir,
    manifest,
    'sherpa-onnx-wasm-main-asr.js',
    'var Module = {};\nPThread.init();\nconst PTHREAD_POOL_SIZE = 4;\n',
  );
  await replaceArtifact(
    outputDir,
    manifest,
    'sherpa-onnx-wasm-main-asr.wasm',
    wasmWithImportedMemory(0x03),
  );

  await assert.rejects(
    verifyWasmBuild(outputDir),
    /WebAssembly module imports shared memory/,
  );
});

test('rejects a defined shared WebAssembly memory', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  await replaceArtifact(
    outputDir,
    manifest,
    'sherpa-onnx-wasm-main-asr.wasm',
    wasmWithDefinedMemory(0x03),
  );

  await assert.rejects(
    verifyWasmBuild(outputDir),
    /WebAssembly module defines shared memory/,
  );
});

for (const [label, bytes] of [
  ['invalid magic', Buffer.from([0x00, 0x61, 0x73, 0x00, 0x01, 0x00, 0x00, 0x00])],
  ['unsupported version', Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x02, 0x00, 0x00, 0x00])],
  ['truncated section', Buffer.concat([WASM_HEADER, Buffer.from([0x05, 0x04, 0x01])])],
  ['overflowing section length', Buffer.concat([
    WASM_HEADER,
    Buffer.from([0x05, 0x80, 0x80, 0x80, 0x80, 0x10]),
  ])],
]) {
  test(`rejects malformed WebAssembly: ${label}`, async (t) => {
    const { outputDir, manifest } = await makeFixture(t);
    await replaceArtifact(outputDir, manifest, 'sherpa-onnx-wasm-main-asr.wasm', bytes);

    await assert.rejects(verifyWasmBuild(outputDir), /malformed WebAssembly module/);
  });
}

test('rejects a missing runtime file', async (t) => {
  const { outputDir } = await makeFixture(t);
  await fs.rm(path.join(outputDir, 'sherpa-onnx-wasm-main-asr.wasm'));

  await assert.rejects(verifyWasmBuild(outputDir), /missing file: sherpa-onnx-wasm-main-asr\.wasm/);
});

test('rejects an extra output file', async (t) => {
  const { outputDir } = await makeFixture(t);
  await fs.writeFile(path.join(outputDir, 'unexpected.txt'), 'unexpected');

  await assert.rejects(verifyWasmBuild(outputDir), /unexpected file: unexpected\.txt/);
});

test('rejects an unknown top-level manifest key', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  manifest.unexpected = true;
  await writeManifest(outputDir, manifest);

  await assert.rejects(verifyWasmBuild(outputDir), /runtime manifest has unknown key: unexpected/);
});

test('rejects a missing top-level manifest key', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  delete manifest.variant;
  await writeManifest(outputDir, manifest);

  await assert.rejects(verifyWasmBuild(outputDir), /runtime manifest is missing key: variant/);
});

test('rejects an unknown artifact-entry key', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  manifest.files[0].unexpected = true;
  await writeManifest(outputDir, manifest);

  await assert.rejects(verifyWasmBuild(outputDir), /runtime manifest\.files\[0\] has unknown key: unexpected/);
});

test('rejects a missing artifact-entry key', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  delete manifest.files[0].sha256;
  await writeManifest(outputDir, manifest);

  await assert.rejects(verifyWasmBuild(outputDir), /runtime manifest\.files\[0\] is missing key: sha256/);
});

test('rejects a wrong artifact size', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  manifest.files[0].sizeBytes += 1;
  await writeManifest(outputDir, manifest);

  await assert.rejects(verifyWasmBuild(outputDir), /size mismatch for sherpa-onnx-asr\.js/);
});

test('rejects a wrong artifact SHA-256', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  manifest.files[0].sha256 = '0'.repeat(64);
  await writeManifest(outputDir, manifest);

  await assert.rejects(verifyWasmBuild(outputDir), /sha256 mismatch for sherpa-onnx-asr\.js/);
});

test('rejects a symlinked runtime artifact', async (t) => {
  const { root, outputDir } = await makeFixture(t);
  const artifactPath = path.join(outputDir, 'sherpa-onnx-wasm-main-asr.wasm');
  const referentPath = path.join(root, 'outside.wasm');
  await fs.writeFile(referentPath, 'outside');
  await fs.rm(artifactPath);
  await fs.symlink(referentPath, artifactPath);

  await assert.rejects(
    verifyWasmBuild(outputDir),
    /runtime artifact must be a regular non-symlink file: sherpa-onnx-wasm-main-asr\.wasm/,
  );
});

test('rejects a non-regular runtime artifact', async (t) => {
  const { outputDir } = await makeFixture(t);
  const artifactPath = path.join(outputDir, 'sherpa-onnx-wasm-main-asr.data');
  await fs.rm(artifactPath);
  await fs.mkdir(artifactPath);

  await assert.rejects(
    verifyWasmBuild(outputDir),
    /runtime artifact must be a regular non-symlink file: sherpa-onnx-wasm-main-asr\.data/,
  );
});

test('rejects a runtime version that differs from the lock', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  manifest.runtimeVersion = '1.13.3';
  await writeManifest(outputDir, manifest);

  await assert.rejects(verifyWasmBuild(outputDir), /runtimeVersion must equal lock version 1\.13\.4/);
});

test('rejects a model version that differs from the lock', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  manifest.modelVersion = 'other-model';
  await writeManifest(outputDir, manifest);

  await assert.rejects(
    verifyWasmBuild(outputDir),
    /modelVersion must equal lock model streaming-zipformer-zh-14m-int8-2023-02-23/,
  );
});

test('rejects a non-SIMD variant', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  manifest.variant = 'baseline';
  await writeManifest(outputDir, manifest);

  await assert.rejects(verifyWasmBuild(outputDir), /variant must equal simd/);
});

test('rejects runtime-manifest.json as an artifact entry', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  const manifestBytes = await fs.readFile(path.join(outputDir, MANIFEST_NAME));
  manifest.files.push({
    name: MANIFEST_NAME,
    sizeBytes: manifestBytes.length,
    sha256: sha256(manifestBytes),
  });
  await writeManifest(outputDir, manifest);

  await assert.rejects(verifyWasmBuild(outputDir), /manifest files must list exactly the four runtime artifacts/);
});

test('rejects artifact entries that are not in stable name order', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  manifest.files.reverse();
  await writeManifest(outputDir, manifest);

  await assert.rejects(verifyWasmBuild(outputDir), /manifest files must be sorted by name/);
});

test('rejects a path traversal artifact entry', async (t) => {
  const { outputDir, manifest } = await makeFixture(t);
  manifest.files[0].name = '../outside.data';
  await writeManifest(outputDir, manifest);

  await assert.rejects(verifyWasmBuild(outputDir), /artifact name must be a safe file name/);
});

test('CLI exits nonzero for an invalid runtime directory', async (t) => {
  const { outputDir } = await makeFixture(t);
  await fs.rm(path.join(outputDir, 'sherpa-onnx-asr.js'));

  const result = await runCli(outputDir);

  assert.equal(result.signal, null);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /missing file: sherpa-onnx-asr\.js/);
});

test('publication verifies staging before touching an existing final directory', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  await fs.mkdir(finalDir);
  await fs.writeFile(path.join(finalDir, 'old-runtime.txt'), 'old');
  await fs.cp(fixture, stagingDir, { recursive: true });
  await fs.rm(path.join(stagingDir, 'sherpa-onnx-wasm-main-asr.wasm'));

  await assert.rejects(
    publishVerifiedWasmBuild({
      stagingDir,
      finalDir,
      backupDir,
      expectedStagingIdentity: await pathIdentity(stagingDir),
      renameNoReplace: testRenameNoReplace,
    }),
    /missing file: sherpa-onnx-wasm-main-asr\.wasm/,
  );

  assert.equal(await fs.readFile(path.join(finalDir, 'old-runtime.txt'), 'utf8'), 'old');
  await assert.rejects(fs.lstat(backupDir), { code: 'ENOENT' });
});

test('publication validates renameNoReplace before verifying or modifying transaction paths', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  await fs.mkdir(finalDir);
  await fs.writeFile(path.join(finalDir, 'old-runtime.txt'), 'old');
  await fs.cp(fixture, stagingDir, { recursive: true });
  let verifyCalls = 0;

  await assert.rejects(
    publishVerifiedWasmBuild({
      stagingDir,
      finalDir,
      backupDir,
      verify: async () => {
        verifyCalls += 1;
        return {};
      },
    }),
    /renameNoReplace atomic primitive is required/,
  );

  assert.equal(verifyCalls, 0);
  assert.equal(await fs.readFile(path.join(finalDir, 'old-runtime.txt'), 'utf8'), 'old');
  await verifyWasmBuild(stagingDir);
  await assert.rejects(fs.lstat(backupDir), { code: 'ENOENT' });
});

test('publication requires a recorded staging identity before verification', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  await fs.cp(fixture, stagingDir, { recursive: true });
  let verifyCalls = 0;

  await assert.rejects(
    publishVerifiedWasmBuild({
      stagingDir,
      finalDir,
      backupDir,
      expectedStagingIdentity: '',
      renameNoReplace: testRenameNoReplace,
      verify: async () => {
        verifyCalls += 1;
        return {};
      },
    }),
    /expectedStagingIdentity must be a non-empty string/,
  );

  assert.equal(verifyCalls, 0);
  await verifyWasmBuild(stagingDir);
  await assert.rejects(fs.lstat(finalDir), { code: 'ENOENT' });
  await assert.rejects(fs.lstat(backupDir), { code: 'ENOENT' });
});

test('publication rejects a valid foreign staging replacement before initial verification', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  await fs.cp(fixture, stagingDir, { recursive: true });
  const ownedStats = await fs.lstat(stagingDir);
  const expectedStagingIdentity = `${ownedStats.dev}:${ownedStats.ino}`;
  await fs.rm(stagingDir, { recursive: true });
  await fs.cp(fixture, stagingDir, { recursive: true });
  const foreignStats = await fs.lstat(stagingDir);
  assert.notEqual(`${foreignStats.dev}:${foreignStats.ino}`, expectedStagingIdentity);
  let verifyCalls = 0;

  await assert.rejects(
    publishVerifiedWasmBuild({
      stagingDir,
      finalDir,
      backupDir,
      expectedStagingIdentity,
      renameNoReplace: testRenameNoReplace,
      verify: async (directory) => {
        verifyCalls += 1;
        return verifyWasmBuild(directory);
      },
    }),
    /staging output identity differs from expected publication identity/,
  );

  assert.equal(verifyCalls, 0);
  await verifyWasmBuild(stagingDir);
  assert.equal(
    `${(await fs.lstat(stagingDir)).dev}:${(await fs.lstat(stagingDir)).ino}`,
    `${foreignStats.dev}:${foreignStats.ino}`,
  );
  await assert.rejects(fs.lstat(finalDir), { code: 'ENOENT' });
  await assert.rejects(fs.lstat(backupDir), { code: 'ENOENT' });
});

test('publication never moves or deletes a valid foreign staging replacement after verification', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  await fs.mkdir(finalDir);
  await fs.writeFile(path.join(finalDir, 'old-runtime.txt'), 'old');
  await fs.cp(fixture, stagingDir, { recursive: true });
  const ownedStats = await fs.lstat(stagingDir);
  const expectedStagingIdentity = `${ownedStats.dev}:${ownedStats.ino}`;
  let foreignIdentity;
  let finalVerifyCalls = 0;

  await assert.rejects(
    publishVerifiedWasmBuild({
      stagingDir,
      finalDir,
      backupDir,
      expectedStagingIdentity,
      renameNoReplace: testRenameNoReplace,
      logError: () => {},
      verify: async (directory) => {
        if (directory === finalDir) {
          finalVerifyCalls += 1;
          throw new Error('injected final verifier failure');
        }
        return verifyWasmBuild(directory);
      },
      beforeMoveStagingToFinal: async () => {
        await fs.rm(stagingDir, { recursive: true });
        await fs.cp(fixture, stagingDir, { recursive: true });
        const foreignStats = await fs.lstat(stagingDir);
        foreignIdentity = `${foreignStats.dev}:${foreignStats.ino}`;
        assert.notEqual(foreignIdentity, expectedStagingIdentity);
      },
    }),
    /staging output identity differs from expected publication identity/,
  );

  assert.equal(finalVerifyCalls, 0);
  assert.equal(await fs.readFile(path.join(finalDir, 'old-runtime.txt'), 'utf8'), 'old');
  await verifyWasmBuild(stagingDir);
  const retainedStats = await fs.lstat(stagingDir);
  assert.equal(`${retainedStats.dev}:${retainedStats.ino}`, foreignIdentity);
  await assert.rejects(fs.lstat(backupDir), { code: 'ENOENT' });
});

test('rollback never quarantines a foreign final installed during final verification failure', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  await fs.cp(fixture, stagingDir, { recursive: true });
  const ownedStats = await fs.lstat(stagingDir);
  const expectedStagingIdentity = `${ownedStats.dev}:${ownedStats.ino}`;
  const primaryError = new Error('injected final verifier failure');
  let foreignIdentity;

  await assert.rejects(
    publishVerifiedWasmBuild({
      stagingDir,
      finalDir,
      backupDir,
      expectedStagingIdentity,
      renameNoReplace: testRenameNoReplace,
      logError: () => {},
      verify: async (directory) => {
        if (directory === finalDir) {
          await fs.rm(finalDir, { recursive: true });
          await fs.cp(fixture, finalDir, { recursive: true });
          const foreignStats = await fs.lstat(finalDir);
          foreignIdentity = `${foreignStats.dev}:${foreignStats.ino}`;
          assert.notEqual(foreignIdentity, expectedStagingIdentity);
          throw primaryError;
        }
        return verifyWasmBuild(directory);
      },
    }),
    (error) => error === primaryError,
  );

  await verifyWasmBuild(finalDir);
  const retainedStats = await fs.lstat(finalDir);
  assert.equal(`${retainedStats.dev}:${retainedStats.ino}`, foreignIdentity);
});

for (const replacementType of ['directory', 'file']) {
  test(`publication never overwrites a foreign backup ${replacementType} created after checks`, async (t) => {
    const { root, outputDir: fixture } = await makeFixture(t);
    const { renameNoReplace } = await compileRenameNoReplaceHelper(t);
    const finalDir = path.join(root, 'published');
    const stagingDir = path.join(root, '.staging');
    const backupDir = path.join(root, '.backup');
    await fs.mkdir(finalDir);
    await fs.writeFile(path.join(finalDir, 'old-runtime.txt'), 'old');
    await fs.cp(fixture, stagingDir, { recursive: true });

    await assert.rejects(
      publishVerifiedWasmBuild({
        stagingDir,
        finalDir,
        backupDir,
        expectedStagingIdentity: await pathIdentity(stagingDir),
        renameNoReplace,
        beforeMoveExistingFinal: async () => {
          if (replacementType === 'directory') await fs.mkdir(backupDir);
          else await fs.writeFile(backupDir, 'foreign');
        },
      }),
      /atomic no-replace rename failed/,
    );

    assert.equal(await fs.readFile(path.join(finalDir, 'old-runtime.txt'), 'utf8'), 'old');
    await verifyWasmBuild(stagingDir);
    const backupStats = await fs.lstat(backupDir);
    assert.equal(backupStats.isDirectory(), replacementType === 'directory');
    assert.equal(backupStats.isFile(), replacementType === 'file');
    if (replacementType === 'directory') assert.deepEqual(await fs.readdir(backupDir), []);
    else assert.equal(await fs.readFile(backupDir, 'utf8'), 'foreign');
  });
}

for (const replacementType of ['directory', 'symlink']) {
  test(`publication never overwrites a foreign final ${replacementType} created after checks`, async (t) => {
    const { root, outputDir: fixture } = await makeFixture(t);
    const { renameNoReplace } = await compileRenameNoReplaceHelper(t);
    const finalDir = path.join(root, 'published');
    const stagingDir = path.join(root, '.staging');
    const backupDir = path.join(root, '.backup');
    const foreignTarget = path.join(root, 'foreign-target');
    await fs.cp(fixture, stagingDir, { recursive: true });
    if (replacementType === 'symlink') await fs.mkdir(foreignTarget);

    await assert.rejects(
      publishVerifiedWasmBuild({
        stagingDir,
        finalDir,
        backupDir,
        expectedStagingIdentity: await pathIdentity(stagingDir),
        renameNoReplace,
        beforeMoveStagingToFinal: async () => {
          if (replacementType === 'directory') await fs.mkdir(finalDir);
          else await fs.symlink(foreignTarget, finalDir);
        },
      }),
      /atomic no-replace rename failed/,
    );

    await verifyWasmBuild(stagingDir);
    const finalStats = await fs.lstat(finalDir);
    assert.equal(finalStats.isDirectory(), replacementType === 'directory');
    assert.equal(finalStats.isSymbolicLink(), replacementType === 'symlink');
    if (replacementType === 'directory') assert.deepEqual(await fs.readdir(finalDir), []);
    await assert.rejects(fs.lstat(backupDir), { code: 'ENOENT' });
  });
}

test('atomic publication installs staging when no final output exists', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const { renameNoReplace } = await compileRenameNoReplaceHelper(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  await fs.cp(fixture, stagingDir, { recursive: true });
  const stagingStats = await fs.lstat(stagingDir);

  await publishVerifiedWasmBuild({
    stagingDir,
    finalDir,
    backupDir,
    expectedStagingIdentity: `${stagingStats.dev}:${stagingStats.ino}`,
    renameNoReplace,
  });

  await verifyWasmBuild(finalDir);
  const finalStats = await fs.lstat(finalDir);
  assert.equal(`${finalStats.dev}:${finalStats.ino}`, `${stagingStats.dev}:${stagingStats.ino}`);
  await assert.rejects(fs.lstat(stagingDir), { code: 'ENOENT' });
  await assert.rejects(fs.lstat(backupDir), { code: 'ENOENT' });
});

test('publication removes backup only after the published final passes verification', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  await fs.mkdir(finalDir);
  await fs.writeFile(path.join(finalDir, 'old-runtime.txt'), 'old');
  await fs.cp(fixture, stagingDir, { recursive: true });
  const calls = [];
  const renameCalls = [];

  await publishVerifiedWasmBuild({
    stagingDir,
    finalDir,
    backupDir,
    expectedStagingIdentity: await pathIdentity(stagingDir),
    renameNoReplace: async (source, destination) => {
      renameCalls.push([source, destination]);
      await testRenameNoReplace(source, destination);
    },
    verify: async (directory) => {
      calls.push(directory);
      if (directory === finalDir) {
        assert.equal((await fs.lstat(backupDir)).isDirectory(), true);
      }
      return verifyWasmBuild(directory);
    },
  });

  assert.deepEqual(calls, [stagingDir, finalDir]);
  assert.deepEqual(renameCalls.slice(0, 2), [
    [finalDir, backupDir],
    [stagingDir, finalDir],
  ]);
  assert.equal(renameCalls.length, 3);
  assert.equal(renameCalls[2][0], backupDir);
  assert.match(renameCalls[2][1], /\.quarantine-/);
  await assert.rejects(fs.lstat(backupDir), { code: 'ENOENT' });
  await verifyWasmBuild(finalDir);
});

test('publication preserves the final verifier error and restores the previous final', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  await fs.mkdir(finalDir);
  await fs.writeFile(path.join(finalDir, 'old-runtime.txt'), 'old');
  await fs.cp(fixture, stagingDir, { recursive: true });
  const primaryError = new Error('injected final verifier failure');

  await assert.rejects(
    publishVerifiedWasmBuild({
      stagingDir,
      finalDir,
      backupDir,
      expectedStagingIdentity: await pathIdentity(stagingDir),
      renameNoReplace: testRenameNoReplace,
      logError: () => {},
      verify: async (directory) => {
        if (directory === finalDir) throw primaryError;
        return verifyWasmBuild(directory);
      },
    }),
    (error) => error === primaryError,
  );

  assert.equal(await fs.readFile(path.join(finalDir, 'old-runtime.txt'), 'utf8'), 'old');
  await assert.rejects(fs.lstat(stagingDir), { code: 'ENOENT' });
  await assert.rejects(fs.lstat(backupDir), { code: 'ENOENT' });
});

test('publication rejects a valid foreign final installed after final verification', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  const commitMarkerPath = path.join(root, '.commit.json');
  await fs.mkdir(finalDir);
  await fs.writeFile(path.join(finalDir, 'old-runtime.txt'), 'old');
  const backupIdentity = await pathIdentity(finalDir);
  await fs.cp(fixture, stagingDir, { recursive: true });
  const expectedStagingIdentity = await pathIdentity(stagingDir);
  let foreignIdentity;

  await assert.rejects(
    publishVerifiedWasmBuild({
      stagingDir,
      finalDir,
      backupDir,
      expectedStagingIdentity,
      commitMarkerPath,
      renameNoReplace: testRenameNoReplace,
      logError: () => {},
      verify: async (directory) => {
        const result = await verifyWasmBuild(directory);
        if (directory === finalDir) {
          await fs.rm(finalDir, { recursive: true });
          await fs.cp(fixture, finalDir, { recursive: true });
          foreignIdentity = await pathIdentity(finalDir);
          assert.notEqual(foreignIdentity, expectedStagingIdentity);
        }
        return result;
      },
    }),
    (error) => /published final output identity changed after verification/.test(error.message)
      && error.rollbackFailures.some((failure) => /not created by this transaction/.test(failure.message))
      && error.rollbackFailures.some((failure) => /refusing to overwrite final output/.test(failure.message)),
  );

  await verifyWasmBuild(finalDir);
  assert.equal(await pathIdentity(finalDir), foreignIdentity);
  assert.equal(await fs.readFile(path.join(backupDir, 'old-runtime.txt'), 'utf8'), 'old');
  assert.equal(await pathIdentity(backupDir), backupIdentity);
  await assert.rejects(fs.lstat(commitMarkerPath), { code: 'ENOENT' });
});

test('publication reports rollback cleanup failure without masking the verifier error', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  await fs.mkdir(finalDir);
  await fs.writeFile(path.join(finalDir, 'old-runtime.txt'), 'old');
  await fs.cp(fixture, stagingDir, { recursive: true });
  const primaryError = new Error('injected final verifier failure');
  const logs = [];

  await assert.rejects(
    publishVerifiedWasmBuild({
      stagingDir,
      finalDir,
      backupDir,
      expectedStagingIdentity: await pathIdentity(stagingDir),
      renameNoReplace: testRenameNoReplace,
      logError: (message) => logs.push(message),
      verify: async (directory) => {
        if (directory === finalDir) {
          await fs.rm(backupDir, { recursive: true });
          await fs.writeFile(backupDir, 'injected rollback obstruction');
          throw primaryError;
        }
        return verifyWasmBuild(directory);
      },
    }),
    (error) => error === primaryError && error.rollbackFailures.length === 1,
  );

  assert.match(logs.join('\n'), /ASR_WASM_PUBLISH_ROLLBACK_FAILED/);
  await assert.rejects(fs.lstat(finalDir), { code: 'ENOENT' });
});

test('publication detects a final directory replaced between lstat and rename', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  await fs.mkdir(finalDir);
  await fs.writeFile(path.join(finalDir, 'old-runtime.txt'), 'old');
  await fs.cp(fixture, stagingDir, { recursive: true });
  const logs = [];

  await assert.rejects(
    publishVerifiedWasmBuild({
      stagingDir,
      finalDir,
      backupDir,
      expectedStagingIdentity: await pathIdentity(stagingDir),
      renameNoReplace: testRenameNoReplace,
      logError: (message) => logs.push(message),
      beforeMoveExistingFinal: async () => {
        await fs.rm(finalDir, { recursive: true });
        await fs.mkdir(finalDir);
        await fs.writeFile(path.join(finalDir, 'replacement.txt'), 'replacement');
      },
    }),
    /identity changed before publication/,
  );

  await assert.rejects(fs.lstat(finalDir), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(backupDir, 'replacement.txt'), 'utf8'), 'replacement');
  assert.match(logs.join('\n'), /ASR_WASM_PUBLISH_ROLLBACK_FAILED/);
  await verifyWasmBuild(stagingDir);
});

test('publication rollback never installs a backup replaced before restore', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  await fs.mkdir(finalDir);
  await fs.writeFile(path.join(finalDir, 'old-runtime.txt'), 'old');
  await fs.cp(fixture, stagingDir, { recursive: true });
  const primaryError = new Error('injected final verifier failure');
  let restoreCandidate;

  await assert.rejects(
    publishVerifiedWasmBuild({
      stagingDir,
      finalDir,
      backupDir,
      expectedStagingIdentity: await pathIdentity(stagingDir),
      renameNoReplace: testRenameNoReplace,
      logError: () => {},
      verify: async (directory) => {
        if (directory === finalDir) throw primaryError;
        return verifyWasmBuild(directory);
      },
      beforeRestoreBackup: async (transaction) => {
        restoreCandidate = transaction.restoreCandidate;
        await fs.rm(backupDir, { recursive: true });
        await fs.mkdir(backupDir);
        await fs.writeFile(path.join(backupDir, 'foreign.txt'), 'foreign');
      },
    }),
    (error) => error === primaryError
      && error.rollbackFailures.some((failure) => /restore candidate ownership lost/.test(failure.message)),
  );

  await assert.rejects(fs.lstat(finalDir), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(restoreCandidate, 'foreign.txt'), 'utf8'), 'foreign');
});

test('backup cleanup failure after final verification preserves the committed final', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  const commitMarkerPath = path.join(root, '.commit.json');
  await fs.mkdir(finalDir);
  await fs.writeFile(path.join(finalDir, 'old-runtime.txt'), 'old');
  const oldFinalStats = await fs.lstat(finalDir);
  const backupIdentity = `${oldFinalStats.dev}:${oldFinalStats.ino}`;
  await fs.cp(fixture, stagingDir, { recursive: true });
  const stagingStats = await fs.lstat(stagingDir);
  const stagingIdentity = `${stagingStats.dev}:${stagingStats.ino}`;
  const logs = [];
  let cleanupError;

  await assert.rejects(
    publishVerifiedWasmBuild({
      stagingDir,
      finalDir,
      backupDir,
      expectedStagingIdentity: stagingIdentity,
      renameNoReplace: testRenameNoReplace,
      commitMarkerPath,
      logError: (message) => logs.push(message),
      afterBackupQuarantineRename: async ({ quarantinePath }) => {
        await fs.rm(path.join(quarantinePath, 'old-runtime.txt'));
        throw new Error('injected partial backup deletion');
      },
    }),
    (error) => {
      cleanupError = error;
      return error.code === 'ASR_WASM_PUBLISH_CLEANUP_FAILED' && error.committed === true;
    },
  );

  await verifyWasmBuild(finalDir);
  assert.equal(`${(await fs.lstat(finalDir)).dev}:${(await fs.lstat(finalDir)).ino}`, stagingIdentity);
  await assert.rejects(fs.lstat(backupDir), { code: 'ENOENT' });
  const tombstonePath = cleanupError.cause.tombstonePath;
  const tombstoneStats = await fs.lstat(tombstonePath);
  assert.equal(`${tombstoneStats.dev}:${tombstoneStats.ino}`, backupIdentity);
  assert.match(
    logs.join('\n'),
    /ASR_WASM_PUBLISH_CLEANUP_FAILED: post-commit cleanup failed;.*injected partial backup deletion/,
  );
  const markerStats = await fs.lstat(commitMarkerPath);
  assert.equal(markerStats.isFile(), true);
  const marker = JSON.parse(await fs.readFile(commitMarkerPath, 'utf8'));
  assert.equal(marker.markerIdentity, `${markerStats.dev}:${markerStats.ino}`);

  await recoverWasmPublication({
    stagingDir,
    finalDir,
    backupDir,
    stagingIdentity,
    backupIdentity,
    commitMarkerPath,
    renameNoReplace: testRenameNoReplace,
  });
  await verifyWasmBuild(finalDir);
  assert.equal((await fs.lstat(tombstonePath)).isDirectory(), true);
});

test('directory quarantine never overwrites a foreign quarantine directory', async (t) => {
  const { root, renameNoReplace } = await compileRenameNoReplaceHelper(t);
  const directory = path.join(root, 'owned');
  await fs.mkdir(directory);
  await fs.writeFile(path.join(directory, 'owned.txt'), 'owned');
  const stats = await fs.lstat(directory);
  const expectedIdentity = `${stats.dev}:${stats.ino}`;
  let quarantinePath;

  await assert.rejects(
    quarantineAndRemoveOwnedDirectory({
      directory,
      expectedIdentity,
      renameNoReplace,
      beforeQuarantineRename: async (transaction) => {
        quarantinePath = transaction.quarantinePath;
        await fs.mkdir(quarantinePath);
      },
    }),
    /atomic no-replace rename failed/,
  );

  assert.equal(await fs.readFile(path.join(directory, 'owned.txt'), 'utf8'), 'owned');
  assert.deepEqual(await fs.readdir(quarantinePath), []);
});

test('file quarantine never overwrites a foreign quarantine file', async (t) => {
  const { root, renameNoReplace } = await compileRenameNoReplaceHelper(t);
  const filePath = path.join(root, '.commit.json');
  await fs.writeFile(filePath, 'owned');
  const stats = await fs.lstat(filePath);
  const expectedIdentity = `${stats.dev}:${stats.ino}`;
  let quarantinePath;

  await assert.rejects(
    quarantineAndUnlinkOwnedFile({
      filePath,
      expectedIdentity,
      renameNoReplace,
      beforeQuarantineRename: async (transaction) => {
        quarantinePath = transaction.quarantinePath;
        await fs.writeFile(quarantinePath, 'foreign');
      },
    }),
    /atomic no-replace rename failed/,
  );

  assert.equal(await fs.readFile(filePath, 'utf8'), 'owned');
  assert.equal(await fs.readFile(quarantinePath, 'utf8'), 'foreign');
});

test('quarantine delete refuses a shared directory replaced after identity validation', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-dir-quarantine-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'owned');
  await fs.mkdir(directory);
  await fs.writeFile(path.join(directory, 'owned.txt'), 'owned');
  const stats = await fs.lstat(directory);
  const expectedIdentity = `${stats.dev}:${stats.ino}`;
  let quarantinePath;

  await assert.rejects(
    quarantineAndRemoveOwnedDirectory({
      directory,
      expectedIdentity,
      renameNoReplace: testRenameNoReplace,
      beforeQuarantineRename: async (transaction) => {
        quarantinePath = transaction.quarantinePath;
        await fs.rm(directory, { recursive: true });
        await fs.mkdir(directory);
        await fs.writeFile(path.join(directory, 'replacement.txt'), 'replacement');
      },
    }),
    /identity changed before quarantine/,
  );

  await assert.rejects(fs.lstat(directory), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(quarantinePath, 'replacement.txt'), 'utf8'), 'replacement');
});

test('quarantine delete never removes a shared directory recreated before recursive rm', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-dir-quarantine-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'owned');
  await fs.mkdir(directory);
  await fs.writeFile(path.join(directory, 'owned.txt'), 'owned');
  const stats = await fs.lstat(directory);
  const expectedIdentity = `${stats.dev}:${stats.ino}`;

  await assert.rejects(
    quarantineAndRemoveOwnedDirectory({
      directory,
      expectedIdentity,
      renameNoReplace: testRenameNoReplace,
      afterQuarantineRename: async () => {
        await fs.mkdir(directory);
        await fs.writeFile(path.join(directory, 'replacement.txt'), 'replacement');
      },
    }),
    /shared path was recreated during quarantine cleanup/,
  );

  assert.equal(await fs.readFile(path.join(directory, 'replacement.txt'), 'utf8'), 'replacement');
});

test('identity-bound marker unlink refuses a marker replaced before quarantine rename', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-marker-quarantine-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const markerPath = path.join(root, '.commit.json');
  await fs.writeFile(markerPath, 'owned');
  const stats = await fs.lstat(markerPath);
  const expectedIdentity = `${stats.dev}:${stats.ino}`;
  let quarantinePath;

  await assert.rejects(
    quarantineAndUnlinkOwnedFile({
      filePath: markerPath,
      expectedIdentity,
      renameNoReplace: testRenameNoReplace,
      beforeQuarantineRename: async (transaction) => {
        quarantinePath = transaction.quarantinePath;
        await fs.rm(markerPath);
        await fs.writeFile(markerPath, 'replacement');
      },
    }),
    /identity changed before quarantine/,
  );

  await assert.rejects(fs.lstat(markerPath), { code: 'ENOENT' });
  assert.equal(await fs.readFile(quarantinePath, 'utf8'), 'replacement');
});

test('directory quarantine ownership is rechecked immediately before recursive delete', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-dir-quarantine-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'owned');
  await fs.mkdir(directory);
  await fs.writeFile(path.join(directory, 'owned.txt'), 'owned');
  const stats = await fs.lstat(directory);
  const expectedIdentity = `${stats.dev}:${stats.ino}`;
  let quarantinePath;

  await assert.rejects(
    quarantineAndRemoveOwnedDirectory({
      directory,
      expectedIdentity,
      renameNoReplace: testRenameNoReplace,
      afterQuarantineRename: async (transaction) => {
        quarantinePath = transaction.quarantinePath;
        await fs.rm(quarantinePath, { recursive: true });
        await fs.mkdir(quarantinePath);
        await fs.writeFile(path.join(quarantinePath, 'foreign.txt'), 'foreign');
      },
    }),
    /quarantine ownership lost before recursive delete/,
  );

  assert.equal(await fs.readFile(path.join(quarantinePath, 'foreign.txt'), 'utf8'), 'foreign');
});

test('marker quarantine ownership is rechecked immediately before unlink', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-marker-quarantine-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const markerPath = path.join(root, '.commit.json');
  await fs.writeFile(markerPath, 'owned');
  const stats = await fs.lstat(markerPath);
  const expectedIdentity = `${stats.dev}:${stats.ino}`;
  let quarantinePath;

  await assert.rejects(
    quarantineAndUnlinkOwnedFile({
      filePath: markerPath,
      expectedIdentity,
      renameNoReplace: testRenameNoReplace,
      afterQuarantineRename: async (transaction) => {
        quarantinePath = transaction.quarantinePath;
        await fs.rm(quarantinePath);
        await fs.writeFile(quarantinePath, 'foreign');
      },
    }),
    /quarantine ownership lost before unlink/,
  );

  assert.equal(await fs.readFile(quarantinePath, 'utf8'), 'foreign');
});

test('EXIT publication recovery removes only the owned new final and restores backup', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  await fs.mkdir(finalDir);
  await fs.writeFile(path.join(finalDir, 'old-runtime.txt'), 'old');
  await fs.cp(fixture, stagingDir, { recursive: true });
  const stagingStats = await fs.lstat(stagingDir);
  const stagingIdentity = `${stagingStats.dev}:${stagingStats.ino}`;
  const oldFinalStats = await fs.lstat(finalDir);
  const backupIdentity = `${oldFinalStats.dev}:${oldFinalStats.ino}`;
  await fs.rename(finalDir, backupDir);
  await fs.rename(stagingDir, finalDir);

  await recoverWasmPublication({
    stagingDir,
    finalDir,
    backupDir,
    stagingIdentity,
    backupIdentity,
    renameNoReplace: testRenameNoReplace,
  });

  assert.equal(await fs.readFile(path.join(finalDir, 'old-runtime.txt'), 'utf8'), 'old');
  await assert.rejects(fs.lstat(stagingDir), { code: 'ENOENT' });
  await assert.rejects(fs.lstat(backupDir), { code: 'ENOENT' });
});

test('EXIT recovery validates renameNoReplace before deleting the current final', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  await fs.mkdir(backupDir);
  await fs.writeFile(path.join(backupDir, 'old-runtime.txt'), 'old');
  const backupStats = await fs.lstat(backupDir);
  const backupIdentity = `${backupStats.dev}:${backupStats.ino}`;
  await fs.cp(fixture, finalDir, { recursive: true });
  const finalStats = await fs.lstat(finalDir);
  const stagingIdentity = `${finalStats.dev}:${finalStats.ino}`;

  await assert.rejects(
    recoverWasmPublication({
      stagingDir,
      finalDir,
      backupDir,
      stagingIdentity,
      backupIdentity,
    }),
    /renameNoReplace atomic primitive is required/,
  );

  await verifyWasmBuild(finalDir);
  assert.equal(await fs.readFile(path.join(backupDir, 'old-runtime.txt'), 'utf8'), 'old');
});

test('EXIT recovery never claims a foreign staging directory without its recorded identity', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-foreign-staging-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const stagingDir = path.join(root, '.staging');
  const finalDir = path.join(root, 'simd');
  const backupDir = path.join(root, '.backup');
  await fs.mkdir(stagingDir);
  await fs.writeFile(path.join(stagingDir, 'foreign.txt'), 'foreign');

  await assert.rejects(
    recoverWasmPublication({
      stagingDir,
      finalDir,
      backupDir,
      stagingIdentity: '',
      backupIdentity: '',
      renameNoReplace: testRenameNoReplace,
    }),
    /staging identity is required.*refusing recovery/,
  );

  assert.equal(await fs.readFile(path.join(stagingDir, 'foreign.txt'), 'utf8'), 'foreign');
  await assert.rejects(fs.lstat(finalDir), { code: 'ENOENT' });
  await assert.rejects(fs.lstat(backupDir), { code: 'ENOENT' });
});

test('EXIT publication recovery refuses a backup whose identity changed', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  await fs.cp(fixture, stagingDir, { recursive: true });
  const stagingStats = await fs.lstat(stagingDir);
  const stagingIdentity = `${stagingStats.dev}:${stagingStats.ino}`;
  await fs.mkdir(backupDir);
  await fs.writeFile(path.join(backupDir, 'replacement.txt'), 'replacement');
  await fs.rename(stagingDir, finalDir);

  await assert.rejects(
    recoverWasmPublication({
      stagingDir,
      finalDir,
      backupDir,
      stagingIdentity,
      backupIdentity: '1:1',
      renameNoReplace: testRenameNoReplace,
    }),
    /backup identity changed/,
  );

  await verifyWasmBuild(finalDir);
  assert.equal(await fs.readFile(path.join(backupDir, 'replacement.txt'), 'utf8'), 'replacement');
});

test('EXIT recovery never installs a backup replaced during final cleanup', async (t) => {
  const { root, outputDir: fixture } = await makeFixture(t);
  const finalDir = path.join(root, 'published');
  const stagingDir = path.join(root, '.staging');
  const backupDir = path.join(root, '.backup');
  await fs.mkdir(finalDir);
  await fs.writeFile(path.join(finalDir, 'old-runtime.txt'), 'old');
  const backupStats = await fs.lstat(finalDir);
  const backupIdentity = `${backupStats.dev}:${backupStats.ino}`;
  await fs.cp(fixture, stagingDir, { recursive: true });
  const stagingStats = await fs.lstat(stagingDir);
  const stagingIdentity = `${stagingStats.dev}:${stagingStats.ino}`;
  await fs.rename(finalDir, backupDir);
  await fs.rename(stagingDir, finalDir);
  let restoreCandidate;

  await assert.rejects(
    recoverWasmPublication({
      stagingDir,
      finalDir,
      backupDir,
      stagingIdentity,
      backupIdentity,
      renameNoReplace: testRenameNoReplace,
      beforeRestoreBackup: async (transaction) => {
        restoreCandidate = transaction.restoreCandidate;
        await fs.rm(backupDir, { recursive: true });
        await fs.mkdir(backupDir);
        await fs.writeFile(path.join(backupDir, 'foreign.txt'), 'foreign');
      },
    }),
    /restore candidate ownership lost/,
  );

  await assert.rejects(fs.lstat(finalDir), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(restoreCandidate, 'foreign.txt'), 'utf8'), 'foreign');
});

test('restore candidate never overwrites a final path recreated before install', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-safe-restore-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const backupDir = path.join(root, '.backup');
  const finalDir = path.join(root, 'simd');
  await fs.mkdir(backupDir);
  await fs.writeFile(path.join(backupDir, 'old.txt'), 'old');
  const backupStats = await fs.lstat(backupDir);
  const backupIdentity = `${backupStats.dev}:${backupStats.ino}`;
  let restoreCandidate;

  await assert.rejects(
    restoreOwnedBackupDirectory({
      backupDir,
      finalDir,
      expectedIdentity: backupIdentity,
      renameNoReplace: testRenameNoReplace,
      beforeInstallRestoreCandidate: async (transaction) => {
        restoreCandidate = transaction.restoreCandidate;
        await fs.mkdir(finalDir);
        await fs.writeFile(path.join(finalDir, 'foreign.txt'), 'foreign');
      },
    }),
    /final path was recreated before restore install/,
  );

  assert.equal(await fs.readFile(path.join(finalDir, 'foreign.txt'), 'utf8'), 'foreign');
  assert.equal(await fs.readFile(path.join(restoreCandidate, 'old.txt'), 'utf8'), 'old');
});

test('restore isolation never overwrites a foreign restore candidate', async (t) => {
  const { root, renameNoReplace } = await compileRenameNoReplaceHelper(t);
  const backupDir = path.join(root, '.backup');
  const finalDir = path.join(root, 'simd');
  await fs.mkdir(backupDir);
  await fs.writeFile(path.join(backupDir, 'old.txt'), 'old');
  const backupStats = await fs.lstat(backupDir);
  const backupIdentity = `${backupStats.dev}:${backupStats.ino}`;
  let restoreCandidate;

  await assert.rejects(
    restoreOwnedBackupDirectory({
      backupDir,
      finalDir,
      expectedIdentity: backupIdentity,
      renameNoReplace,
      beforeRestoreBackup: async (transaction) => {
        restoreCandidate = transaction.restoreCandidate;
        await fs.mkdir(restoreCandidate);
      },
    }),
    /atomic no-replace rename failed/,
  );

  assert.equal(await fs.readFile(path.join(backupDir, 'old.txt'), 'utf8'), 'old');
  assert.deepEqual(await fs.readdir(restoreCandidate), []);
  await assert.rejects(fs.lstat(finalDir), { code: 'ENOENT' });
});

test('restore rechecks candidate ownership immediately before final install', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-safe-restore-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const backupDir = path.join(root, '.backup');
  const finalDir = path.join(root, 'simd');
  await fs.mkdir(backupDir);
  await fs.writeFile(path.join(backupDir, 'old.txt'), 'old');
  const backupStats = await fs.lstat(backupDir);
  const backupIdentity = `${backupStats.dev}:${backupStats.ino}`;
  let restoreCandidate;

  await assert.rejects(
    restoreOwnedBackupDirectory({
      backupDir,
      finalDir,
      expectedIdentity: backupIdentity,
      renameNoReplace: testRenameNoReplace,
      beforeInstallRestoreCandidate: async (transaction) => {
        restoreCandidate = transaction.restoreCandidate;
        await fs.rm(restoreCandidate, { recursive: true });
        await fs.mkdir(restoreCandidate);
        await fs.writeFile(path.join(restoreCandidate, 'foreign.txt'), 'foreign');
      },
    }),
    /restore candidate ownership lost before final install/,
  );

  await assert.rejects(fs.lstat(finalDir), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(restoreCandidate, 'foreign.txt'), 'utf8'), 'foreign');
});

test('restore verifies final identity after install and preserves a foreign replacement', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-safe-restore-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const backupDir = path.join(root, '.backup');
  const finalDir = path.join(root, 'simd');
  await fs.mkdir(backupDir);
  await fs.writeFile(path.join(backupDir, 'old.txt'), 'old');
  const backupStats = await fs.lstat(backupDir);
  const backupIdentity = `${backupStats.dev}:${backupStats.ino}`;

  await assert.rejects(
    restoreOwnedBackupDirectory({
      backupDir,
      finalDir,
      expectedIdentity: backupIdentity,
      renameNoReplace: testRenameNoReplace,
      afterInstallRestoreCandidate: async () => {
        await fs.rm(finalDir, { recursive: true });
        await fs.mkdir(finalDir);
        await fs.writeFile(path.join(finalDir, 'foreign.txt'), 'foreign');
      },
    }),
    /restored final ownership lost after install/,
  );

  assert.equal(await fs.readFile(path.join(finalDir, 'foreign.txt'), 'utf8'), 'foreign');
});

test('native no-replace helper preserves inode on success and refuses an existing destination', async (t) => {
  const { root, helperPath, renameNoReplace } = await compileRenameNoReplaceHelper(t);
  const source = path.join(root, 'source');
  const destination = path.join(root, 'destination');
  await fs.mkdir(source);
  const sourceStats = await fs.lstat(source);

  await assert.rejects(
    createRenameNoReplace(path.basename(helperPath)),
    /helper path must be absolute/,
  );
  await assert.rejects(
    renameNoReplace('relative-source', destination),
    /requires distinct absolute paths/,
  );

  await renameNoReplace(source, destination);

  const destinationStats = await fs.lstat(destination);
  assert.equal(`${destinationStats.dev}:${destinationStats.ino}`, `${sourceStats.dev}:${sourceStats.ino}`);
  await assert.rejects(fs.lstat(source), { code: 'ENOENT' });

  const blockedSource = path.join(root, 'blocked-source');
  const blockedDestination = path.join(root, 'blocked-destination');
  await fs.mkdir(blockedSource);
  await fs.mkdir(blockedDestination);
  const [blockedSourceStats, blockedDestinationStats] = await Promise.all([
    fs.lstat(blockedSource),
    fs.lstat(blockedDestination),
  ]);

  await assert.rejects(
    renameNoReplace(blockedSource, blockedDestination),
    /atomic no-replace rename failed/,
  );
  assert.equal(
    `${(await fs.lstat(blockedSource)).dev}:${(await fs.lstat(blockedSource)).ino}`,
    `${blockedSourceStats.dev}:${blockedSourceStats.ino}`,
  );
  assert.equal(
    `${(await fs.lstat(blockedDestination)).dev}:${(await fs.lstat(blockedDestination)).ino}`,
    `${blockedDestinationStats.dev}:${blockedDestinationStats.ino}`,
  );
});

for (const replacementType of ['directory', 'symlink']) {
  test(`atomic restore never overwrites a foreign ${replacementType} created after final check`, async (t) => {
    const { root, renameNoReplace } = await compileRenameNoReplaceHelper(t);
    const backupDir = path.join(root, '.backup');
    const finalDir = path.join(root, 'simd');
    await fs.mkdir(backupDir);
    await fs.writeFile(path.join(backupDir, 'old.txt'), 'old');
    const backupStats = await fs.lstat(backupDir);
    const backupIdentity = `${backupStats.dev}:${backupStats.ino}`;
    const foreignTarget = path.join(root, 'foreign-target');
    if (replacementType === 'symlink') await fs.mkdir(foreignTarget);

    await assert.rejects(
      restoreOwnedBackupDirectory({
        backupDir,
        finalDir,
        expectedIdentity: backupIdentity,
        renameNoReplace,
        beforeAtomicInstall: async () => {
          if (replacementType === 'directory') await fs.mkdir(finalDir);
          else await fs.symlink(foreignTarget, finalDir);
        },
      }),
      /atomic no-replace rename failed/,
    );

    const finalStats = await fs.lstat(finalDir);
    assert.equal(finalStats.isDirectory(), replacementType === 'directory');
    assert.equal(finalStats.isSymbolicLink(), replacementType === 'symlink');
    const candidates = (await fs.readdir(root)).filter((name) => name.includes('.restore-'));
    assert.equal(candidates.length, 1);
    assert.equal(await fs.readFile(path.join(root, candidates[0], 'old.txt'), 'utf8'), 'old');
  });
}

test('source EXIT cleanup resets and removes build outputs from the exact pinned checkout', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-source-cleanup-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const repository = path.join(root, 'source');
  await fs.mkdir(repository);
  for (const args of [
    ['init', '-q'],
    ['config', 'user.name', 'ASR Test'],
    ['config', 'user.email', 'asr-test@example.invalid'],
  ]) {
    assert.equal((await runProcess('git', args, { cwd: repository })).code, 0);
  }
  await fs.writeFile(path.join(repository, 'tracked.txt'), 'clean\n');
  assert.equal((await runProcess('git', ['add', 'tracked.txt'], { cwd: repository })).code, 0);
  assert.equal((await runProcess('git', ['commit', '-qm', 'fixture'], { cwd: repository })).code, 0);
  const commit = (await runProcess('git', ['rev-parse', 'HEAD'], { cwd: repository })).stdout.trim();
  await fs.writeFile(path.join(repository, 'tracked.txt'), 'dirty\n');
  await fs.mkdir(path.join(repository, 'build-output'));
  await fs.writeFile(path.join(repository, 'build-output', 'artifact.wasm'), 'dirty');

  const source = await fs.readFile(BUILD_SCRIPT_PATH, 'utf8');
  const sourceRootFunction = extractShellFunction(source, 'source_is_exact_git_root');
  const cleanupFunction = extractShellFunction(source, 'cleanup_source_checkout');
  const script = [
    'set -u',
    `SOURCE_ROOT=${JSON.stringify(repository)}`,
    `PINNED_SOURCE_COMMIT=${JSON.stringify(commit)}`,
    'SOURCE_CLEANUP_REQUIRED=1',
    sourceRootFunction,
    cleanupFunction,
    'cleanup_source_checkout',
  ].join('\n');
  const result = await runProcess('bash', ['-c', script]);

  assert.equal(result.code, 0, result.stderr);
  assert.equal(await fs.readFile(path.join(repository, 'tracked.txt'), 'utf8'), 'clean\n');
  await assert.rejects(fs.lstat(path.join(repository, 'build-output')), { code: 'ENOENT' });
});

test('source preparation replaces a directory that only inherits a parent worktree', async (t) => {
  const { helperPath } = await compileRenameNoReplaceHelper(t);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-inherited-worktree-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const parentRepository = path.join(root, 'parent');
  const cacheRoot = path.join(parentRepository, '.asr-cache');
  const sourceParent = path.join(cacheRoot, 'source');
  const sourceRoot = path.join(sourceParent, 'sherpa-onnx');
  await fs.mkdir(sourceRoot, { recursive: true });
  assert.equal((await runProcess('git', ['init', '-q'], { cwd: parentRepository })).code, 0);
  await fs.writeFile(path.join(sourceRoot, 'inherited-parent.txt'), 'unsafe');

  const source = await fs.readFile(BUILD_SCRIPT_PATH, 'utf8');
  const functions = [
    extractShellFunction(source, 'source_is_exact_git_root'),
    extractShellFunction(source, 'assert_exact_source_git_root'),
    extractShellFunction(source, 'remove_incomplete_source'),
    extractShellFunction(source, 'ensure_exact_source_checkout'),
  ];
  const script = [
    'set -u',
    `CACHE_ROOT=${JSON.stringify(cacheRoot)}`,
    `SOURCE_PARENT=${JSON.stringify(sourceParent)}`,
    `SOURCE_ROOT=${JSON.stringify(sourceRoot)}`,
    `SCRIPT_DIRECTORY=${JSON.stringify(path.dirname(BUILD_SCRIPT_PATH))}`,
    `RENAME_NOREPLACE_HELPER=${JSON.stringify(helperPath)}`,
    'log_stage() { :; }',
    'clone_source() { mkdir -p -- "$SOURCE_ROOT"; git -C "$SOURCE_ROOT" init -q; }',
    ...functions,
    'ensure_exact_source_checkout',
  ].join('\n');
  const result = await runProcess('bash', ['-c', script]);

  assert.equal(result.code, 0, result.stderr);
  await assert.rejects(fs.lstat(path.join(sourceRoot, 'inherited-parent.txt')), { code: 'ENOENT' });
  const gitRoot = (await runProcess('git', ['rev-parse', '--show-toplevel'], { cwd: sourceRoot }))
    .stdout.trim();
  assert.equal(await fs.realpath(gitRoot), await fs.realpath(sourceRoot));
});

test('source EXIT cleanup is armed immediately after pinned checkout HEAD is confirmed', async () => {
  const source = await fs.readFile(BUILD_SCRIPT_PATH, 'utf8');
  const checkoutIndex = source.indexOf('checkout_source_commit\n');
  const resetIndex = source.indexOf(
    'git -c http.version=HTTP/1.1 -C "$SOURCE_ROOT" reset --hard "$PINNED_SOURCE_COMMIT"',
    checkoutIndex,
  );
  const armIndex = source.indexOf('SOURCE_CLEANUP_REQUIRED=1', checkoutIndex);

  assert.notEqual(checkoutIndex, -1);
  assert.notEqual(resetIndex, -1);
  assert.ok(armIndex > checkoutIndex, 'cleanup must be armed after checkout');
  assert.ok(armIndex < resetIndex, 'cleanup must be armed before reset/clean can fail');
});

test('build applies the exact tracked single-thread patch after cleanup and before building', async () => {
  const source = await fs.readFile(BUILD_SCRIPT_PATH, 'utf8');
  const sourceCleanIndex = source.indexOf('CURRENT_STAGE="source-clean"');
  const patchStageIndex = source.indexOf('CURRENT_STAGE="source-single-thread-patch"');
  const verifiedApplyIndex = source.indexOf(
    'node "$SCRIPT_DIRECTORY/apply-single-thread-patch.mjs" "$SOURCE_ROOT"',
  );
  const modelDownloadIndex = source.indexOf('CURRENT_STAGE="model-download"');
  const dockerBuildIndex = source.indexOf('CURRENT_STAGE="docker-build"');

  assert.ok(sourceCleanIndex < patchStageIndex, 'patching must follow the exact pinned cleanup');
  assert.ok(patchStageIndex < verifiedApplyIndex, 'patch stage must precede verified application');
  assert.ok(verifiedApplyIndex < modelDownloadIndex, 'patch must be verified before model download');
  assert.ok(verifiedApplyIndex < dockerBuildIndex, 'patch must be verified before Docker build');
  assert.doesNotMatch(source, /git -C "\$SOURCE_ROOT" apply/);
});

test('build fails clearly before network access when cc is unavailable', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-no-cc-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const binDir = path.join(root, 'bin');
  await fs.mkdir(binDir);
  await fs.symlink('/usr/bin/dirname', path.join(binDir, 'dirname'));
  for (const command of ['git', 'docker', 'node', 'npm']) {
    const stub = path.join(binDir, command);
    await fs.writeFile(stub, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  }

  const result = await runProcess('/bin/bash', [BUILD_SCRIPT_PATH], {
    env: { ...process.env, PATH: binDir },
  });

  assert.equal(result.code, 127);
  assert.match(
    result.stderr,
    /required command not found: cc \(install Xcode Command Line Tools on macOS or build-essential on Linux\)/,
  );
  assert.doesNotMatch(result.stderr, /clone|pull|docker build/i);
});

test('production transaction code has no overwrite-capable fs.rename calls', async () => {
  const [verifierSource, buildSource] = await Promise.all([
    fs.readFile(VERIFIER_PATH, 'utf8'),
    fs.readFile(BUILD_SCRIPT_PATH, 'utf8'),
  ]);

  assert.doesNotMatch(verifierSource, /\bfs\.rename\s*\(/);
  assert.doesNotMatch(buildSource, /\bfs\.rename\s*\(/);
});

test('build script uses chmod syntax supported by both macOS and Linux', async () => {
  const source = await fs.readFile(BUILD_SCRIPT_PATH, 'utf8');

  assert.doesNotMatch(
    source,
    /\bchmod\s+[^\n]*\s--(?:\s|$)/,
    'BSD chmod treats GNU-style -- as a file name',
  );
});

test('build records lock and staging identities before arming their cleanup', async () => {
  const source = await fs.readFile(BUILD_SCRIPT_PATH, 'utf8');
  const helperIndex = source.indexOf('compile_rename_noreplace_helper\n');
  const lockCreateIndex = source.indexOf('mkdir -- "$BUILD_LOCK_DIRECTORY"');
  const lockIdentityIndex = source.indexOf('BUILD_LOCK_IDENTITY="$(', lockCreateIndex);
  const lockArmIndex = source.indexOf('BUILD_LOCK_HELD=1', lockCreateIndex);
  const stagingCreateIndex = source.indexOf('CURRENT_STAGE="runtime-staging-create"');
  const stagingIdentityIndex = source.indexOf('PUBLISH_STAGING_IDENTITY="$(', stagingCreateIndex);
  const publishArmIndex = source.indexOf('PUBLISH_CLEANUP_REQUIRED=1', stagingCreateIndex);

  assert.ok(helperIndex !== -1 && helperIndex < lockCreateIndex, 'random helper must exist before lock');
  assert.ok(lockIdentityIndex > lockCreateIndex, 'lock identity must be recorded after exclusive mkdir');
  assert.ok(lockArmIndex > lockIdentityIndex, 'lock cleanup must be armed after identity recording');
  assert.ok(stagingCreateIndex !== -1, 'staging must be created in an independent step');
  assert.ok(stagingIdentityIndex > stagingCreateIndex, 'staging identity must be recorded at creation');
  assert.ok(publishArmIndex > stagingIdentityIndex, 'publication cleanup must arm after staging identity');
  assert.equal((source.match(/await fs\.mkdir\(stagingOutput/g) ?? []).length, 1);
  assert.match(source, /ASR_EXPECTED_STAGING_IDENTITY="\$PUBLISH_STAGING_IDENTITY"/);
  assert.match(
    source,
    /expectedStagingIdentity: process\.env\.ASR_EXPECTED_STAGING_IDENTITY/,
  );
});

test('build lock release refuses a replacement directory and preserves it', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-build-lock-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const lockDirectory = path.join(root, 'build-wasm.lock');
  await fs.mkdir(lockDirectory);
  const ownedStats = await fs.lstat(lockDirectory);
  const ownedIdentity = `${ownedStats.dev}:${ownedStats.ino}`;
  await fs.rmdir(lockDirectory);
  await fs.mkdir(lockDirectory);
  const foreignStats = await fs.lstat(lockDirectory);

  const source = await fs.readFile(BUILD_SCRIPT_PATH, 'utf8');
  const releaseFunction = extractShellFunction(source, 'release_build_lock');
  const script = [
    'set -u',
    `BUILD_LOCK_DIRECTORY=${JSON.stringify(lockDirectory)}`,
    `BUILD_LOCK_IDENTITY=${JSON.stringify(ownedIdentity)}`,
    'BUILD_LOCK_HELD=1',
    'quarantine_owned_directory() { printf "%s|%s\\n" "$1" "$2"; return 1; }',
    releaseFunction,
    'release_build_lock',
  ].join('\n');
  const result = await runProcess('bash', ['-c', script]);

  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stdout, new RegExp(`${lockDirectory.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\|${ownedIdentity}`));
  const retainedStats = await fs.lstat(lockDirectory);
  assert.equal(`${retainedStats.dev}:${retainedStats.ino}`, `${foreignStats.dev}:${foreignStats.ino}`);
  assert.doesNotMatch(releaseFunction, /\brmdir\b/);
  assert.match(releaseFunction, /quarantine_owned_directory/);
});

test('identity-bound build lock cleanup preserves a pre-call replacement', async (t) => {
  const { root, renameNoReplace } = await compileRenameNoReplaceHelper(t);
  const lockDirectory = path.join(root, 'build-wasm.lock');
  await fs.mkdir(lockDirectory);
  const ownedStats = await fs.lstat(lockDirectory);
  const ownedIdentity = `${ownedStats.dev}:${ownedStats.ino}`;
  await fs.rmdir(lockDirectory);
  await fs.mkdir(lockDirectory);
  const foreignStats = await fs.lstat(lockDirectory);

  await assert.rejects(
    quarantineAndRemoveOwnedDirectory({
      directory: lockDirectory,
      expectedIdentity: ownedIdentity,
      renameNoReplace,
    }),
    /owned directory identity differs from expected identity/,
  );

  const retainedStats = await fs.lstat(lockDirectory);
  assert.equal(`${retainedStats.dev}:${retainedStats.ino}`, `${foreignStats.dev}:${foreignStats.ino}`);
});

test('cleanup helpers propagate failure without clearing ownership flags', async () => {
  const source = await fs.readFile(BUILD_SCRIPT_PATH, 'utf8');
  const helperCleanup = extractShellFunction(source, 'cleanup_rename_helper');
  const runtimeStart = source.indexOf('cleanup_runtime_publication() {');
  const runtimeEnd = source.indexOf('\ncleanup_rename_helper() {', runtimeStart);
  const runtimeCleanup = source.slice(runtimeStart, runtimeEnd);
  const script = [
    'set +e',
    'RENAME_HELPER_CLEANUP_REQUIRED=1',
    'RENAME_NOREPLACE_HELPER=/tmp/private-helper/rename-no-replace',
    'RENAME_HELPER_IDENTITY=1:2',
    'quarantine_owned_directory() { return 9; }',
    helperCleanup,
    'cleanup_rename_helper',
    'status=$?',
    'printf "%s|%s\\n" "$status" "$RENAME_HELPER_CLEANUP_REQUIRED"',
    'exit "$status"',
  ].join('\n');
  const result = await runProcess('bash', ['-c', script]);

  assert.equal(result.code, 9);
  assert.equal(result.stdout.trim(), '9|1');
  assert.match(runtimeCleanup, /node --input-type=module <<'NODE' \|\| return \$\?/);
});

test('EXIT cleanup preserves primary failure and releases shared lock before private helper cleanup', async () => {
  const source = await fs.readFile(BUILD_SCRIPT_PATH, 'utf8');
  const cleanupFunction = extractShellFunction(source, 'cleanup_on_exit');
  assert.match(source, /trap 'cleanup_on_exit "\$\?"' EXIT/);
  const harness = (primaryStatus) => [
    'set +e',
    'cleanup_runtime_publication() { echo runtime; return 7; }',
    'cleanup_source_checkout() { echo source; return 8; }',
    'cleanup_rename_helper() { echo helper; return 9; }',
    'release_build_lock() { echo lock; return 0; }',
    cleanupFunction,
    `cleanup_on_exit ${primaryStatus}`,
  ].join('\n');

  const primary = await runProcess('bash', ['-c', harness(23)]);
  assert.equal(primary.code, 23);
  assert.deepEqual(primary.stdout.trim().split('\n'), ['runtime', 'source', 'lock', 'helper']);

  const cleanupOnly = await runProcess('bash', ['-c', harness(0)]);
  assert.equal(cleanupOnly.code, 7);
  assert.deepEqual(cleanupOnly.stdout.trim().split('\n'), ['runtime', 'source', 'lock', 'helper']);
});
