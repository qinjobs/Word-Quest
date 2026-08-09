import { access, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'vite';

const root = path.resolve(import.meta.dirname, '../..');
const outputDirectory = path.resolve(
  process.env.WORD_QUEST_ASR_WORKER_OUT_DIR
    ?? path.join(root, 'public/workers'),
);
const outputFile = path.join(outputDirectory, 'word-quest-sherpa.worker.js');

await build({
  configFile: false,
  root,
  publicDir: false,
  logLevel: 'silent',
  build: {
    emptyOutDir: false,
    outDir: outputDirectory,
    lib: {
      entry: path.join(root, 'src/speech/web/sherpa.worker.ts'),
      formats: ['iife'],
      name: 'WordQuestSherpaWorker',
      fileName: () => 'word-quest-sherpa.worker.js',
    },
  },
});

await access(outputFile);
const file = await stat(outputFile);
if (!file.isFile()) {
  throw new Error(`Classic Worker output is not a regular file: ${outputFile}`);
}
const source = await readFile(outputFile, 'utf8');
if (!source.includes('importScripts') || /\bimport\s+(?:[\w*{]|['"])/.test(source)) {
  throw new Error('Classic Worker output must contain importScripts and no ESM imports.');
}

console.log(`Prepared classic Web ASR Worker: ${outputFile}`);
