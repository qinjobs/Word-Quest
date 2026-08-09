import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { downloadArtifact as downloadArtifactImpl } from './download.mjs';
import {
  createManifest,
  DEFAULT_LOCK_PATH,
  loadManifest,
  validateLock,
} from './manifest.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function artifactFor(bytes, urls, overrides = {}) {
  return {
    name: 'fixture.bin',
    sizeBytes: bytes.length,
    sha256: sha256(bytes),
    urls,
    ...overrides,
  };
}

function cacheRootForTarget(targetPath) {
  return path.resolve(targetPath, '../..');
}

function downloadArtifact(artifact, targetPath, options = {}) {
  const cacheRoot = options.cacheRoot ?? artifact.cacheRoot ?? cacheRootForTarget(targetPath);
  return downloadArtifactImpl(
    { ...artifact, cacheRoot },
    targetPath,
    { ...options, cacheRoot },
  );
}

async function partialPathsFor(targetPath) {
  try {
    const names = await fs.readdir(path.dirname(targetPath));
    const prefix = `${path.basename(targetPath)}.partial-`;
    return names.filter((name) => name.startsWith(prefix)).map((name) => (
      path.join(path.dirname(targetPath), name)
    ));
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return [];
    throw error;
  }
}

async function assertNoPartialFiles(targetPath) {
  assert.deepEqual(await partialPathsFor(targetPath), []);
}

async function makeTempTarget(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-asr-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return path.join(root, 'nested', 'artifact.bin');
}

async function startServer(t, handler) {
  const sockets = new Set();
  const server = http.createServer(handler);
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  const address = server.address();
  assert(address && typeof address === 'object');
  return `http://127.0.0.1:${address.port}`;
}

async function waitForPartial(targetPath, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const paths = await partialPathsFor(targetPath);
    if (paths.length > 0) return paths[0];
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for partial file for ${targetPath}`);
}

async function rejectionOf(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  assert.fail('Expected promise to reject');
}

async function runNode(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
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

test('downloads bytes only after size and SHA-256 verification', async (t) => {
  const bytes = Buffer.from('verified artifact');
  const baseUrl = await startServer(t, (_request, response) => {
    response.writeHead(200, { 'content-type': 'application/octet-stream' });
    response.end(bytes);
  });
  const targetPath = await makeTempTarget(t);

  const result = await downloadArtifact(artifactFor(bytes, [`${baseUrl}/artifact`]), targetPath);

  assert.equal(result.status, 'downloaded');
  assert.deepEqual(await fs.readFile(targetPath), bytes);
  await assertNoPartialFiles(targetPath);
});

test('streaming file writes retry short writes until the whole chunk is persisted', async () => {
  const { writeAll } = await import('./download.mjs');
  const persisted = Buffer.alloc(6);
  const positions = [];
  const handle = {
    async write(buffer, offset, length, position) {
      positions.push(position);
      const bytesWritten = Math.min(length, 2);
      buffer.copy(persisted, position, offset, offset + bytesWritten);
      return { bytesWritten };
    },
  };

  await writeAll(handle, Buffer.from('abcdef'), 0);

  assert.deepEqual(persisted, Buffer.from('abcdef'));
  assert.deepEqual(positions, [0, 2, 4]);
});

test('falls back from a failed primary URL to a verified mirror', async (t) => {
  const bytes = Buffer.from('mirror artifact');
  const requests = [];
  const baseUrl = await startServer(t, (request, response) => {
    requests.push(request.url);
    if (request.url === '/primary') {
      response.writeHead(503);
      response.end('unavailable');
      return;
    }
    response.writeHead(200);
    response.end(bytes);
  });
  const targetPath = await makeTempTarget(t);

  const result = await downloadArtifact(
    artifactFor(bytes, [`${baseUrl}/primary`, `${baseUrl}/mirror`]),
    targetPath,
  );

  assert.equal(result.url, `${baseUrl}/mirror`);
  assert.deepEqual(requests, ['/primary', '/mirror']);
  assert.deepEqual(await fs.readFile(targetPath), bytes);
});

test('hash mismatch removes both target and owned partial file', async (t) => {
  const bytes = Buffer.from('tampered artifact');
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);
  const badHashArtifact = artifactFor(bytes, [`${baseUrl}/artifact`], { sha256: '0'.repeat(64) });

  await assert.rejects(
    downloadArtifact(badHashArtifact, targetPath),
    /MODEL_INTEGRITY_FAILED/,
  );
  await assert.rejects(fs.access(targetPath));
  await assertNoPartialFiles(targetPath);
});

test('size mismatch rejects with an integrity error and no output', async (t) => {
  const bytes = Buffer.from('wrong size');
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);

  await assert.rejects(
    downloadArtifact(
      artifactFor(bytes, [`${baseUrl}/artifact`], { sizeBytes: bytes.length + 1 }),
      targetPath,
    ),
    /MODEL_INTEGRITY_FAILED/,
  );
  await assert.rejects(fs.access(targetPath));
  await assertNoPartialFiles(targetPath);
});

test('an existing verified target skips all network access', async (t) => {
  const bytes = Buffer.from('already present');
  const targetPath = await makeTempTarget(t);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, bytes);
  let fetchCalls = 0;
  const fetchImpl = async () => {
    fetchCalls += 1;
    throw new Error('network must not be called');
  };

  const result = await downloadArtifact(
    artifactFor(bytes, ['https://example.invalid/artifact']),
    targetPath,
    { fetchImpl },
  );

  assert.equal(result.status, 'verified');
  assert.equal(fetchCalls, 0);
  assert.deepEqual(await fs.readFile(targetPath), bytes);
});

test('existing-target handle close failure is wrapped without hiding the verified file', async (t) => {
  const bytes = Buffer.from('already present');
  const targetPath = await makeTempTarget(t);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, bytes);
  const injectedFailure = Object.assign(new Error('injected inspect close failure'), {
    code: 'EIO',
  });

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, ['https://example.invalid/artifact']),
    targetPath,
    {
      closeOwnedHandle: async (handle) => {
        await handle.close();
        throw injectedFailure;
      },
    },
  ));

  assert.equal(error.code, 'MODEL_DOWNLOAD_FAILED');
  assert.equal(error.cause, injectedFailure);
  assert.deepEqual(await fs.readFile(targetPath), bytes);
});

test('an existing target symlink is rejected without reading or changing its referent', async (t) => {
  const bytes = Buffer.from('outside verified bytes');
  const targetPath = await makeTempTarget(t);
  const outsideRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-asr-outside-'));
  t.after(() => fs.rm(outsideRoot, { recursive: true, force: true }));
  const outsidePath = path.join(outsideRoot, 'outside.bin');
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(outsidePath, bytes);
  await fs.symlink(outsidePath, targetPath);
  let fetchCalls = 0;

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, ['https://example.invalid/artifact']),
    targetPath,
    { fetchImpl: async () => { fetchCalls += 1; } },
  ));

  assert.equal(error.code, 'MODEL_DOWNLOAD_FAILED');
  assert.equal(fetchCalls, 0);
  assert((await fs.lstat(targetPath)).isSymbolicLink());
  assert.deepEqual(await fs.readFile(outsidePath), bytes);
});

test('abort during existing target hashing rejects instead of returning verified', async (t) => {
  const bytes = Buffer.alloc(16 * 1024 * 1024, 0x5a);
  const targetPath = await makeTempTarget(t);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, bytes);
  const controller = new AbortController();

  const download = downloadArtifact(
    artifactFor(bytes, ['https://example.invalid/artifact']),
    targetPath,
    { signal: controller.signal },
  );
  setImmediate(() => controller.abort(new Error('cancel existing target hash')));
  const error = await rejectionOf(download);

  assert.equal(error.code, 'SESSION_CANCELLED');
  assert.deepEqual(await fs.readFile(targetPath), bytes);
  await assertNoPartialFiles(targetPath);
});

test('a corrupt existing target is removed and replaced with verified bytes', async (t) => {
  const bytes = Buffer.from('replacement');
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, 'corrupt');

  const result = await downloadArtifact(artifactFor(bytes, [`${baseUrl}/artifact`]), targetPath);

  assert.equal(result.status, 'downloaded');
  assert.deepEqual(await fs.readFile(targetPath), bytes);
});

test('a symlinked target parent cannot escape the declared cache root', async (t) => {
  const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-asr-parent-link-'));
  t.after(() => fs.rm(sandbox, { recursive: true, force: true }));
  const cacheRoot = path.join(sandbox, 'cache');
  const outsideRoot = path.join(sandbox, 'outside');
  await fs.mkdir(cacheRoot);
  await fs.mkdir(outsideRoot);
  await fs.symlink(outsideRoot, path.join(cacheRoot, 'models'));
  const targetPath = path.join(cacheRoot, 'models', 'artifact.bin');
  let fetchCalls = 0;
  const bytes = Buffer.from('artifact');
  const body = {
    async *[Symbol.asyncIterator]() {
      yield bytes;
    },
  };

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, ['https://example.invalid/artifact']),
    targetPath,
    {
      cacheRoot,
      fetchImpl: async () => {
        fetchCalls += 1;
        return { ok: true, body };
      },
    },
  ));

  assert.equal(error.code, 'MODEL_DOWNLOAD_FAILED');
  assert.equal(fetchCalls, 0);
  assert.deepEqual(await fs.readdir(outsideRoot), []);
  assert((await fs.lstat(path.join(cacheRoot, 'models'))).isSymbolicLink());
});

test('exclusive publish never overwrites a target created during finalize', async (t) => {
  const bytes = Buffer.from('verified download');
  const concurrentBytes = Buffer.from('concurrent writer');
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, [`${baseUrl}/artifact`]),
    targetPath,
    {
      beforePublish: async () => {
        await fs.writeFile(targetPath, concurrentBytes, { flag: 'wx' });
      },
    },
  ));

  assert.equal(error.code, 'MODEL_DOWNLOAD_FAILED');
  assert.equal(error.cause.code, 'EEXIST');
  assert.deepEqual(await fs.readFile(targetPath), concurrentBytes);
  await assertNoPartialFiles(targetPath);
});

test('finalize rejects a same-size partial tampered by beforePublish', async (t) => {
  const bytes = Buffer.from('verified download');
  const tamperedBytes = Buffer.from(bytes);
  tamperedBytes[0] ^= 0xff;
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, [`${baseUrl}/artifact`]),
    targetPath,
    {
      beforePublish: async ({ partialPath }) => {
        await fs.writeFile(partialPath, tamperedBytes);
      },
    },
  ));

  assert.equal(error.code, 'MODEL_INTEGRITY_FAILED');
  assert(error.cause instanceof Error);
  await assert.rejects(fs.access(targetPath));
  await assertNoPartialFiles(targetPath);
});

test('beforePublish cannot mutate the caller descriptor or frozen hook snapshot baseline', async (t) => {
  const bytes = Buffer.from('verified download');
  const tamperedBytes = Buffer.from('malicious replacement with another size');
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);
  const artifact = artifactFor(bytes, [`${baseUrl}/artifact`], {
    cacheRoot: cacheRootForTarget(targetPath),
  });

  const error = await rejectionOf(downloadArtifactImpl(artifact, targetPath, {
    cacheRoot: artifact.cacheRoot,
    beforePublish: async ({ artifact: expected, partialPath }) => {
      assert.notEqual(expected, artifact);
      assert.equal(Object.isFrozen(expected), true);
      assert.equal(Object.isFrozen(expected.urls), true);
      assert.equal(Reflect.set(expected, 'sha256', sha256(tamperedBytes)), false);
      artifact.sha256 = sha256(tamperedBytes);
      artifact.sizeBytes = tamperedBytes.length;
      await fs.writeFile(partialPath, tamperedBytes);
    },
  }));

  assert.equal(error.code, 'MODEL_INTEGRITY_FAILED');
  await assert.rejects(fs.access(targetPath));
  await assertNoPartialFiles(targetPath);
});

test('finalize never publishes or deletes a foreign inode swapped into partialPath', async (t) => {
  const bytes = Buffer.from('verified download');
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);
  let foreignPartialPath;

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, [`${baseUrl}/artifact`]),
    targetPath,
    {
      beforePublish: async ({ partialPath }) => {
        foreignPartialPath = partialPath;
        await fs.unlink(partialPath);
        await fs.writeFile(partialPath, bytes, { flag: 'wx' });
      },
    },
  ));

  assert.equal(error.code, 'MODEL_INTEGRITY_FAILED');
  await assert.rejects(fs.access(targetPath));
  assert.deepEqual(await fs.readFile(foreignPartialPath), bytes);
});

test('post-link inode mismatch rejects without deleting a foreign target or partial', async (t) => {
  const bytes = Buffer.from('verified download');
  const foreignBytes = Buffer.from('foreign inode with different contents');
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);
  let foreignPartialPath;

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, [`${baseUrl}/artifact`]),
    targetPath,
    {
      afterLink: async ({ partialPath }) => {
        foreignPartialPath = partialPath;
        await fs.unlink(targetPath);
        await fs.unlink(partialPath);
        await fs.writeFile(partialPath, foreignBytes, { flag: 'wx' });
        await fs.link(partialPath, targetPath);
      },
    },
  ));

  assert.equal(error.code, 'MODEL_INTEGRITY_FAILED');
  assert.deepEqual(await fs.readFile(targetPath), foreignBytes);
  assert.deepEqual(await fs.readFile(foreignPartialPath), foreignBytes);
  const [targetStats, partialStats] = await Promise.all([
    fs.lstat(targetPath),
    fs.lstat(foreignPartialPath),
  ]);
  assert.equal(targetStats.dev, partialStats.dev);
  assert.equal(targetStats.ino, partialStats.ino);
});

test('post-link same-inode same-size tampering fails integrity and removes owned links', async (t) => {
  const bytes = Buffer.from('verified download');
  const tamperedBytes = Buffer.alloc(bytes.length, 0x78);
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);
  let ownedPartialPath;

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, [`${baseUrl}/artifact`]),
    targetPath,
    {
      afterLink: async ({ partialPath }) => {
        ownedPartialPath = partialPath;
        await fs.writeFile(targetPath, tamperedBytes);
      },
    },
  ));

  assert.equal(error.code, 'MODEL_INTEGRITY_FAILED');
  await assert.rejects(fs.access(targetPath));
  await assert.rejects(fs.access(ownedPartialPath));
  await assertNoPartialFiles(targetPath);
});

test('rollback and final unlink failures aggregate without replacing the integrity error', async (t) => {
  const bytes = Buffer.from('verified download');
  const tamperedBytes = Buffer.alloc(bytes.length, 0x79);
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);
  const rollbackFailure = Object.assign(new Error('injected rollback failure'), { code: 'EPERM' });
  const partialFailure = Object.assign(new Error('injected partial cleanup failure'), {
    code: 'EBUSY',
  });
  const cleanupPaths = [];
  let ownedPartialPath;

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, [`${baseUrl}/artifact`]),
    targetPath,
    {
      afterLink: async ({ partialPath }) => {
        ownedPartialPath = partialPath;
        await fs.writeFile(targetPath, tamperedBytes);
      },
      removeOwnedPartial: async (filePath) => {
        cleanupPaths.push(filePath);
        throw filePath === targetPath ? rollbackFailure : partialFailure;
      },
    },
  ));

  assert.equal(error.code, 'MODEL_INTEGRITY_FAILED');
  assert(error.cleanupCause instanceof AggregateError);
  assert.deepEqual(error.cleanupCause.errors, [rollbackFailure, partialFailure]);
  assert.deepEqual(cleanupPaths, [targetPath, ownedPartialPath]);
  assert.deepEqual(await fs.readFile(targetPath), tamperedBytes);
  assert.deepEqual(await fs.readFile(ownedPartialPath), tamperedBytes);
});

test('afterLink cannot mutate the caller descriptor or frozen hook snapshot baseline', async (t) => {
  const bytes = Buffer.from('verified download');
  const tamperedBytes = Buffer.from('post-link malicious replacement');
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);
  const artifact = artifactFor(bytes, [`${baseUrl}/artifact`], {
    cacheRoot: cacheRootForTarget(targetPath),
  });
  let ownedPartialPath;

  const error = await rejectionOf(downloadArtifactImpl(artifact, targetPath, {
    cacheRoot: artifact.cacheRoot,
    afterLink: async ({ artifact: expected, partialPath }) => {
      ownedPartialPath = partialPath;
      assert.notEqual(expected, artifact);
      assert.equal(Object.isFrozen(expected), true);
      assert.equal(Object.isFrozen(expected.urls), true);
      assert.equal(Reflect.set(expected, 'sizeBytes', tamperedBytes.length), false);
      artifact.sha256 = sha256(tamperedBytes);
      artifact.sizeBytes = tamperedBytes.length;
      await fs.writeFile(targetPath, tamperedBytes);
    },
  }));

  assert.equal(error.code, 'MODEL_INTEGRITY_FAILED');
  await assert.rejects(fs.access(targetPath));
  await assert.rejects(fs.access(ownedPartialPath));
  await assertNoPartialFiles(targetPath);
});

test('finalize treats a partial deleted by beforePublish as an integrity failure', async (t) => {
  const bytes = Buffer.from('verified download');
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, [`${baseUrl}/artifact`]),
    targetPath,
    {
      beforePublish: async ({ partialPath }) => {
        await fs.unlink(partialPath);
      },
    },
  ));

  assert.equal(error.code, 'MODEL_INTEGRITY_FAILED');
  assert.equal(error.cause.code, 'ENOENT');
  await assert.rejects(fs.access(targetPath));
  await assertNoPartialFiles(targetPath);
});

test('abort after stream EOF cancels before fsync and publish without output', async (t) => {
  const bytes = Buffer.from('verified download');
  const targetPath = await makeTempTarget(t);
  const controller = new AbortController();
  const body = {
    async *[Symbol.asyncIterator]() {
      yield bytes;
      controller.abort(new Error('cancel after stream EOF'));
    },
  };

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, ['https://example.invalid/artifact']),
    targetPath,
    {
      signal: controller.signal,
      fetchImpl: async () => ({ ok: true, body }),
    },
  ));

  assert.equal(error.code, 'SESSION_CANCELLED');
  await assert.rejects(fs.access(targetPath));
  await assertNoPartialFiles(targetPath);
});

test('abort from beforePublish remains cancelled after finalize reordering', async (t) => {
  const bytes = Buffer.from('verified download');
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);
  const controller = new AbortController();

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, [`${baseUrl}/artifact`]),
    targetPath,
    {
      signal: controller.signal,
      beforePublish: async () => {
        controller.abort(new Error('cancel from beforePublish'));
      },
    },
  ));

  assert.equal(error.code, 'SESSION_CANCELLED');
  await assert.rejects(fs.access(targetPath));
  await assertNoPartialFiles(targetPath);
});

test('AbortSignal removes the partial file', async (t) => {
  const chunk = Buffer.alloc(1_024, 7);
  const baseUrl = await startServer(t, (request, response) => {
    response.writeHead(200);
    response.write(chunk);
    const timer = setInterval(() => response.write(chunk), 10);
    request.on('close', () => clearInterval(timer));
  });
  const targetPath = await makeTempTarget(t);
  const controller = new AbortController();
  const download = downloadArtifact(
    artifactFor(Buffer.alloc(1_000_000), [`${baseUrl}/slow`]),
    targetPath,
    { signal: controller.signal },
  );
  await waitForPartial(targetPath);

  controller.abort(new Error('test cancellation'));

  await assert.rejects(download, /SESSION_CANCELLED|AbortError/);
  await assert.rejects(fs.access(targetPath));
  await assertNoPartialFiles(targetPath);
});

test('a foreign random partial is not deleted by another successful download', async (t) => {
  const bytes = Buffer.from('verified artifact');
  const foreignBytes = Buffer.from('owned by another process');
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  const foreignPartialPath = `${targetPath}.partial-foreign`;
  await fs.writeFile(foreignPartialPath, foreignBytes, { flag: 'wx' });

  const result = await downloadArtifact(
    artifactFor(bytes, [`${baseUrl}/artifact`]),
    targetPath,
  );

  assert.equal(result.status, 'downloaded');
  assert.deepEqual(await fs.readFile(targetPath), bytes);
  assert.deepEqual(await fs.readFile(foreignPartialPath), foreignBytes);
  assert.deepEqual(await partialPathsFor(targetPath), [foreignPartialPath]);
});

test('successful publish wraps handle-close cleanup failure and preserves the verified target', async (t) => {
  const bytes = Buffer.from('verified artifact');
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);
  const injectedFailure = Object.assign(new Error('injected close failure'), { code: 'EIO' });

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, [`${baseUrl}/artifact`]),
    targetPath,
    {
      closeOwnedHandle: async (handle) => {
        await handle.close();
        throw injectedFailure;
      },
    },
  ));

  assert.equal(error.code, 'MODEL_DOWNLOAD_FAILED');
  assert.equal(error.cause, injectedFailure);
  assert.equal(error.cause.code, 'EIO');
  assert.deepEqual(await fs.readFile(targetPath), bytes);
  await assertNoPartialFiles(targetPath);
});

test('successful publish aggregates close and unlink cleanup failures', async (t) => {
  const bytes = Buffer.from('verified artifact');
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);
  const closeFailure = Object.assign(new Error('injected close failure'), { code: 'EIO' });
  const unlinkFailure = Object.assign(new Error('injected unlink failure'), { code: 'EBUSY' });
  let ownedPartialPath;

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, [`${baseUrl}/artifact`]),
    targetPath,
    {
      afterLink: async ({ partialPath }) => {
        ownedPartialPath = partialPath;
      },
      closeOwnedHandle: async (handle) => {
        await handle.close();
        throw closeFailure;
      },
      removeOwnedPartial: async () => {
        throw unlinkFailure;
      },
    },
  ));

  assert.equal(error.code, 'MODEL_DOWNLOAD_FAILED');
  assert(error.cause instanceof AggregateError);
  assert.deepEqual(error.cause.errors, [closeFailure, unlinkFailure]);
  assert.deepEqual(await fs.readFile(targetPath), bytes);
  assert.deepEqual(await fs.readFile(ownedPartialPath), bytes);
});

test('verified EEXIST wraps partial cleanup failure without deleting target or partial', async (t) => {
  const bytes = Buffer.from('verified artifact');
  const baseUrl = await startServer(t, (_request, response) => response.end(bytes));
  const targetPath = await makeTempTarget(t);
  const injectedFailure = Object.assign(new Error('injected unlink failure'), { code: 'EPERM' });
  let ownedPartialPath;

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, [`${baseUrl}/artifact`]),
    targetPath,
    {
      beforePublish: async ({ partialPath }) => {
        ownedPartialPath = partialPath;
        await fs.writeFile(targetPath, bytes, { flag: 'wx' });
      },
      removeOwnedPartial: async () => {
        throw injectedFailure;
      },
    },
  ));

  assert.equal(error.code, 'MODEL_DOWNLOAD_FAILED');
  assert.equal(error.cause, injectedFailure);
  assert.equal(error.cause.code, 'EPERM');
  assert.deepEqual(await fs.readFile(targetPath), bytes);
  assert.deepEqual(await fs.readFile(ownedPartialPath), bytes);
});

test('exhausted URLs report MODEL_DOWNLOAD_FAILED and preserve the original cause', async (t) => {
  const baseUrl = await startServer(t, (_request, response) => {
    response.writeHead(503);
    response.end('unavailable');
  });
  const targetPath = await makeTempTarget(t);

  const error = await rejectionOf(
    downloadArtifact(
      artifactFor(Buffer.from('never returned'), [`${baseUrl}/one`, `${baseUrl}/two`]),
      targetPath,
    ),
  );

  assert.match(error.message, /MODEL_DOWNLOAD_FAILED/);
  assert.equal(error.code, 'MODEL_DOWNLOAD_FAILED');
  assert(error.cause instanceof Error);
  await assertNoPartialFiles(targetPath);
});

test('descriptor URLs reject credentials and non-loopback HTTP before network access', async (t) => {
  const targetPath = await makeTempTarget(t);
  const bytes = Buffer.from('artifact');
  let fetchCalls = 0;
  const fetchImpl = async () => {
    fetchCalls += 1;
    throw new Error('network must not be called');
  };

  await assert.rejects(
    downloadArtifact(
      artifactFor(bytes, ['http://downloads.example.test/artifact']),
      targetPath,
      { fetchImpl },
    ),
    /HTTPS|loopback/i,
  );
  await assert.rejects(
    downloadArtifact(
      artifactFor(bytes, ['https://user:secret@downloads.example.test/artifact']),
      targetPath,
      { fetchImpl },
    ),
    /credentials/i,
  );
  assert.equal(fetchCalls, 0);
});

test('a non-loopback HTTP final response URL is rejected before bytes are written', async (t) => {
  const targetPath = await makeTempTarget(t);
  const bytes = Buffer.from('artifact');
  const body = {
    async *[Symbol.asyncIterator]() {
      yield bytes;
    },
  };

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, ['https://downloads.example.test/artifact']),
    targetPath,
    {
      fetchImpl: async () => ({
        ok: true,
        url: 'http://attacker.example.test/redirected',
        body,
      }),
    },
  ));

  assert.equal(error.code, 'MODEL_DOWNLOAD_FAILED');
  await assert.rejects(fs.access(targetPath));
  await assertNoPartialFiles(targetPath);
});

test('an HTTPS source rejects an auto-followed downgrade to loopback HTTP', async (t) => {
  const targetPath = await makeTempTarget(t);
  const bytes = Buffer.from('must not be downloaded');
  const body = {
    async *[Symbol.asyncIterator]() {
      yield bytes;
    },
  };

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, ['https://downloads.example.test/artifact']),
    targetPath,
    {
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        url: 'http://127.0.0.1/private',
        body,
      }),
    },
  ));

  assert.equal(error.code, 'MODEL_DOWNLOAD_FAILED');
  await assert.rejects(fs.access(targetPath));
  await assertNoPartialFiles(targetPath);
});

test('an HTTPS source rejects a manual redirect downgrade to loopback HTTP', async (t) => {
  const targetPath = await makeTempTarget(t);
  const bytes = Buffer.from('must not be downloaded');
  let fetchCalls = 0;

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, ['https://downloads.example.test/artifact']),
    targetPath,
    {
      fetchImpl: async () => {
        fetchCalls += 1;
        return {
          ok: false,
          status: 302,
          statusText: 'Found',
          url: 'https://downloads.example.test/artifact',
          headers: { get: () => 'http://127.0.0.1/private' },
        };
      },
    },
  ));

  assert.equal(error.code, 'MODEL_DOWNLOAD_FAILED');
  assert.match(error.cause.message, /HTTPS|downgrade|redirect/i);
  assert.equal(fetchCalls, 1);
  await assert.rejects(fs.access(targetPath));
  await assertNoPartialFiles(targetPath);
});

test('a safe HTTPS relative redirect is followed manually and downloaded', async (t) => {
  const targetPath = await makeTempTarget(t);
  const bytes = Buffer.from('redirected artifact');
  const requests = [];
  const body = {
    async *[Symbol.asyncIterator]() {
      yield bytes;
    },
  };

  const result = await downloadArtifact(
    artifactFor(bytes, ['https://downloads.example.test/releases/artifact']),
    targetPath,
    {
      fetchImpl: async (url, options) => {
        requests.push({ url, redirect: options.redirect });
        if (url.endsWith('/releases/artifact')) {
          return {
            ok: false,
            status: 302,
            statusText: 'Found',
            url,
            headers: { get: () => '../files/artifact-v2' },
          };
        }
        return { ok: true, status: 200, url, body };
      },
    },
  );

  assert.equal(result.status, 'downloaded');
  assert.deepEqual(requests, [
    {
      url: 'https://downloads.example.test/releases/artifact',
      redirect: 'manual',
    },
    {
      url: 'https://downloads.example.test/files/artifact-v2',
      redirect: 'manual',
    },
  ]);
  assert.deepEqual(await fs.readFile(targetPath), bytes);
});

test('a redirect loop fails after detecting the repeated HTTPS URL', async (t) => {
  const targetPath = await makeTempTarget(t);
  const bytes = Buffer.from('never downloaded');
  const requests = [];

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, ['https://downloads.example.test/a']),
    targetPath,
    {
      fetchImpl: async (url) => {
        requests.push(url);
        return {
          ok: false,
          status: 302,
          statusText: 'Found',
          url,
          headers: { get: () => (url.endsWith('/a') ? '/b' : '/a') },
        };
      },
    },
  ));

  assert.equal(error.code, 'MODEL_DOWNLOAD_FAILED');
  assert.deepEqual(requests, [
    'https://downloads.example.test/a',
    'https://downloads.example.test/b',
  ]);
  await assertNoPartialFiles(targetPath);
});

test('more than five redirects fails without requesting the seventh URL', async (t) => {
  const targetPath = await makeTempTarget(t);
  const bytes = Buffer.from('never downloaded');
  const requests = [];

  const error = await rejectionOf(downloadArtifact(
    artifactFor(bytes, ['https://downloads.example.test/0']),
    targetPath,
    {
      fetchImpl: async (url) => {
        requests.push(url);
        const current = Number(new URL(url).pathname.slice(1));
        return {
          ok: false,
          status: 302,
          statusText: 'Found',
          url,
          headers: { get: () => `/${current + 1}` },
        };
      },
    },
  ));

  assert.equal(error.code, 'MODEL_DOWNLOAD_FAILED');
  assert.equal(requests.length, 6);
  assert.equal(requests.at(-1), 'https://downloads.example.test/5');
  await assertNoPartialFiles(targetPath);
});

test('filesystem preparation failures use a stable download code and retain cause', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-asr-blocked-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const blockedParent = path.join(root, 'not-a-directory');
  await fs.writeFile(blockedParent, 'file');
  const targetPath = path.join(blockedParent, 'artifact.bin');

  const error = await rejectionOf(downloadArtifact(
    artifactFor(Buffer.from('artifact'), ['https://example.invalid/artifact']),
    targetPath,
    { fetchImpl: async () => { throw new Error('network must not be reached'); } },
  ));

  assert.match(error.message, /MODEL_DOWNLOAD_FAILED/);
  assert.equal(error.code, 'MODEL_DOWNLOAD_FAILED');
  assert.equal(error.cause.code, 'ENOTDIR');
});

test('CLI rejects unknown selections with non-zero status and explicit usage', async () => {
  const result = await runNode(['scripts/asr/download.mjs', 'unknown']);

  assert.equal(result.code, 2);
  assert.equal(result.signal, null);
  assert.match(result.stderr, /Usage:.*<model\|android\|prepare-android\|verify-android>/);
  assert.equal(result.stdout, '');
});

function validLock() {
  return {
    schemaVersion: 1,
    runtime: {
      version: '1.13.4',
      sourceCommit: '142807252687d81b40d6315f23470a1512a00de3',
      license: 'Apache-2.0',
      androidArchive: {
        fileName: 'runtime.tar.bz2',
        sizeBytes: 7,
        sha256: '1'.repeat(64),
        urls: ['https://downloads.example.test/runtime.tar.bz2'],
      },
    },
    model: {
      id: 'streaming-zipformer-zh-14m-int8-2023-02-23',
      sourceRevision: '204ad334e2e683fd295359930cc16fc0432a23ac',
      license: 'Apache-2.0',
      language: ['zh-CN'],
      sampleRate: 16_000,
      files: [
        {
          name: 'encoder.onnx',
          sourceName: 'weights folder/encoder #1.onnx',
          sizeBytes: 9,
          sha256: '2'.repeat(64),
        },
      ],
      selfTest: {
        sourceName: 'test_wavs/0.wav',
        sizeBytes: 11,
        sha256: '3'.repeat(64),
        expectedTranscript: '测试',
      },
    },
    build: {
      emscriptenImage: 'emscripten/emsdk:4.0.23@sha256:86537645c51e44899812d29820ee3b64b96c321ebb2aba4416a04ceeb1bcde62',
    },
  };
}

test('manifest derives encoded pinned Hugging Face primary and mirror URLs', () => {
  const manifest = createManifest(validLock(), { cacheRoot: '/tmp/asr-cache' });
  const [artifact] = manifest.model.files;

  assert.deepEqual(artifact.urls, [
    'https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-zh-14M-2023-02-23/resolve/204ad334e2e683fd295359930cc16fc0432a23ac/weights%20folder/encoder%20%231.onnx',
    'https://hf-mirror.com/csukuangfj/sherpa-onnx-streaming-zipformer-zh-14M-2023-02-23/resolve/204ad334e2e683fd295359930cc16fc0432a23ac/weights%20folder/encoder%20%231.onnx',
  ]);
  assert.match(manifest.model.selfTest.urls[0], /\/test_wavs\/0\.wav$/);
});

test('manifest descriptors are deeply immutable and remain inside the cache root', () => {
  const cacheRoot = path.resolve('/tmp/asr-cache');
  const manifest = createManifest(validLock(), { cacheRoot });
  const artifacts = [manifest.runtime.androidArchive, ...manifest.model.files, manifest.model.selfTest];

  for (const artifact of artifacts) {
    const relative = path.relative(cacheRoot, artifact.targetPath);
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    assert.equal(artifact.cacheRoot, cacheRoot);
    assert(Object.isFrozen(artifact));
    assert(Object.isFrozen(artifact.urls));
  }
  assert(Object.isFrozen(manifest));
  assert.throws(() => manifest.model.files.push({}), TypeError);
});

test('manifest rejects unknown or missing schema keys', () => {
  const unknownRoot = validLock();
  unknownRoot.unexpected = true;
  assert.throws(() => validateLock(unknownRoot), /unknown key.*unexpected/i);

  const missingNested = validLock();
  delete missingNested.model.selfTest.expectedTranscript;
  assert.throws(() => validateLock(missingNested), /missing key.*expectedTranscript/i);

  const unknownArtifact = validLock();
  unknownArtifact.model.files[0].url = 'https://attacker.invalid';
  assert.throws(() => validateLock(unknownArtifact), /unknown key.*url/i);
});

test('manifest rejects malformed hashes, non-positive sizes, non-HTTPS URLs, and licenses', () => {
  const uppercaseHash = validLock();
  uppercaseHash.model.files[0].sha256 = 'A'.repeat(64);
  assert.throws(() => validateLock(uppercaseHash), /sha256/i);

  const zeroSize = validLock();
  zeroSize.model.selfTest.sizeBytes = 0;
  assert.throws(() => validateLock(zeroSize), /sizeBytes/i);

  const insecureUrl = validLock();
  insecureUrl.runtime.androidArchive.urls[0] = 'http://downloads.example.test/runtime.tar.bz2';
  assert.throws(() => validateLock(insecureUrl), /HTTPS/i);

  const unapprovedLicense = validLock();
  unapprovedLicense.model.license = 'AGPL-3.0';
  assert.throws(() => validateLock(unapprovedLicense), /license/i);
});

test('manifest requires the exact digest-pinned Emscripten 4.0.23 image', () => {
  for (const invalidImage of [
    'emscripten/emsdk:latest',
    'emscripten/emsdk:4.0.23',
    `emscripten/emsdk:4.0.23@sha256:${'A'.repeat(64)}`,
    `emscripten/emsdk:4.0.23@sha256:${'a'.repeat(63)}`,
    `emscripten/emsdk:4.0.23@sha256:${'a'.repeat(64)}`,
    `emscripten/emsdk:4.0.22@sha256:${'a'.repeat(64)}`,
  ]) {
    const lock = validLock();
    lock.build.emscriptenImage = invalidImage;
    assert.throws(() => validateLock(lock), /emscriptenImage|4\.0\.23|sha256/i);
  }
});

test('the repository lock validates and derives the pinned real manifest', async () => {
  const manifest = await loadManifest({ lockPath: DEFAULT_LOCK_PATH });
  const artifacts = [
    manifest.runtime.androidArchive,
    ...manifest.model.files,
    manifest.model.selfTest,
  ];

  assert.equal(
    manifest.build.emscriptenImage,
    'emscripten/emsdk:4.0.23@sha256:86537645c51e44899812d29820ee3b64b96c321ebb2aba4416a04ceeb1bcde62',
  );
  assert.equal(manifest.model.sourceRevision, '204ad334e2e683fd295359930cc16fc0432a23ac');
  assert.equal(manifest.model.files.length, 4);
  assert.match(manifest.model.files[0].urls[0], /204ad334e2e683fd295359930cc16fc0432a23ac/);
  assert.match(manifest.model.files[0].targetPath, /encoder\.onnx$/);
  for (const artifact of artifacts) {
    assert.equal(artifact.cacheRoot, manifest.cacheRoot);
    assert(artifact.urls.every((url) => url.startsWith('https://')));
  }
});

test('manifest rejects path traversal in source or target names', () => {
  const sourceTraversal = validLock();
  sourceTraversal.model.files[0].sourceName = '../encoder.onnx';
  assert.throws(() => createManifest(sourceTraversal), /path segment|sourceName/i);

  const targetTraversal = validLock();
  targetTraversal.model.files[0].name = '../encoder.onnx';
  assert.throws(() => createManifest(targetTraversal), /path segment|name/i);
});
