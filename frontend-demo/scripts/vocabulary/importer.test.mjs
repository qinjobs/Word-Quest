import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  LIBRARY_SOURCES,
  buildVocabularyLibrary,
  importExamVocabulary,
} from './import-exam-vocabulary.mjs';
import { parseVocabularyText } from './parser.mjs';

const SOURCE_TEXT = '序号\t单词\t音标\t词义\n1\tprotect\t[prə\'tekt]\tv.保护\n2\tlearn\t[lɜ:n]\tv.学习\n';
const FIXTURE_BY_ID = {
  'gaokao-order': 'gaokao-order.txt',
  'gaokao-core-688': 'gaokao-core.txt',
  'zhongkao-pos': 'zhongkao-pos.txt',
  'zhongkao-topic': 'zhongkao-topic.txt',
  'zhongkao-alpha': 'zhongkao-alpha.txt',
};

test('builds groups of no more than the configured size without crossing source groups', () => {
  const parsed = parseVocabularyText({
    libraryId: 'gaokao-core-688',
    sourceName: 'sample.txt',
    sourceText: SOURCE_TEXT,
  });
  const library = buildVocabularyLibrary({
    source: LIBRARY_SOURCES[1],
    sourceHash: 'a'.repeat(64),
    parsed,
    groupSize: 1,
  });

  assert.equal(library.words.length, 2);
  assert.equal(library.groups.length, 2);
  assert.ok(library.groups.every((group) => group.wordIds.length === 1));
  assert.equal(library.importReport.sha256, 'a'.repeat(64));
});

test('imports all five sources and writes a complete manifest only after conversion succeeds', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'word-quest-import-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const sourceDir = path.join(root, 'sources');
  const outputDir = path.join(root, 'output');
  await mkdir(sourceDir);
  for (const source of LIBRARY_SOURCES) {
    await writeFile(path.join(sourceDir, source.fileName), `fixture:${source.id}`, 'utf8');
  }

  const report = await importExamVocabulary({
    sourceDir,
    outputDir,
    now: () => '2026-08-20T00:00:00.000Z',
    convertDocument: async ({ source }) => readFile(
      new URL(`./fixtures/${FIXTURE_BY_ID[source.id]}`, import.meta.url),
      'utf8',
    ),
  });

  assert.equal(report.libraries.length, 5);
  const manifest = JSON.parse(await readFile(path.join(outputDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.generatedAt, '2026-08-20T00:00:00.000Z');
  assert.deepEqual(manifest.libraries.map((library) => library.id), LIBRARY_SOURCES.map((source) => source.id));
});

test('fails with the missing source path and does not leave a partial manifest', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'word-quest-import-missing-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const outputDir = path.join(root, 'output');

  await assert.rejects(
    importExamVocabulary({ sourceDir: root, outputDir, convertDocument: async () => SOURCE_TEXT }),
    /高考英语词汇-顺序版\.doc/u,
  );
  await assert.rejects(readFile(path.join(outputDir, 'manifest.json'), 'utf8'), /ENOENT/u);
});

test('surfaces conversion failures and does not write any output files', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'word-quest-import-failure-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const sourceDir = path.join(root, 'sources');
  const outputDir = path.join(root, 'output');
  await mkdir(sourceDir);
  for (const source of LIBRARY_SOURCES) {
    await writeFile(path.join(sourceDir, source.fileName), 'fixture', 'utf8');
  }

  await assert.rejects(
    importExamVocabulary({
      sourceDir,
      outputDir,
      convertDocument: async ({ source }) => {
        throw new Error(`${source.id}: soffice failed`);
      },
    }),
    /gaokao-order: soffice failed/u,
  );
  await assert.rejects(readFile(path.join(outputDir, 'manifest.json'), 'utf8'), /ENOENT/u);
});
