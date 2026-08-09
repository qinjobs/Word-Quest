import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '../..');
const buildScript = path.join(root, 'scripts/asr/build-web-worker.mjs');

const run = (command, args, options = {}) => new Promise((resolve, reject) => {
  const child = spawn(command, args, {
    ...options,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk.toString(); });
  child.stderr.on('data', (chunk) => { output += chunk.toString(); });
  child.once('error', reject);
  child.once('close', (code) => resolve({ code, output }));
});

test('builds a classic Worker bundle without ESM imports for the Vite development server', async () => {
  const outputDirectory = await mkdtemp(path.join(os.tmpdir(), 'word-quest-classic-worker-'));
  try {
    const result = await run(process.execPath, [buildScript], {
      cwd: root,
      env: {
        ...process.env,
        WORD_QUEST_ASR_WORKER_OUT_DIR: outputDirectory,
      },
    });
    assert.equal(result.code, 0, result.output);

    const bundle = await readFile(path.join(outputDirectory, 'word-quest-sherpa.worker.js'), 'utf8');
    assert.match(bundle, /importScripts/);
    assert.doesNotMatch(bundle, /\bimport\s+(?:[\w*{]|['"])/);
  } finally {
    await rm(outputDirectory, { force: true, recursive: true });
  }
});
