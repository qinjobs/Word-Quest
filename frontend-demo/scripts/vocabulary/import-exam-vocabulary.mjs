#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { parseVocabularyText } from './parser.mjs';

export const LIBRARY_SOURCES = Object.freeze([
  {
    id: 'gaokao-order',
    name: '高考英语词汇（顺序版）',
    sourceLabel: '高考顺序词表',
    fileName: '高考英语词汇-顺序版.doc',
  },
  {
    id: 'gaokao-core-688',
    name: '高考英语核心高频 688 词',
    sourceLabel: '高考核心高频',
    fileName: '高考英语核心高频688词汇.doc',
  },
  {
    id: 'zhongkao-pos',
    name: '中考英语基础词汇（词性分类）',
    sourceLabel: '中考词性分类',
    fileName: '中考英语基础词汇-词性分类.doc',
  },
  {
    id: 'zhongkao-topic',
    name: '中考英语基础词汇（话题分类）',
    sourceLabel: '中考话题分类',
    fileName: '中考英语基础词汇-话题分类.doc',
  },
  {
    id: 'zhongkao-alpha',
    name: '中考英语基础词汇（字母顺序）',
    sourceLabel: '中考字母顺序',
    fileName: '中考英语基础词汇-字母顺序.doc',
  },
]);

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

const chunk = (values, size) => {
  const output = [];
  for (let index = 0; index < values.length; index += size) {
    output.push(values.slice(index, index + size));
  }
  return output;
};

export function buildVocabularyLibrary({ source, sourceHash, parsed, groupSize = 30 }) {
  if (!Number.isSafeInteger(groupSize) || groupSize < 1 || groupSize > 30) {
    throw new RangeError('groupSize must be an integer between 1 and 30');
  }
  if (!Array.isArray(parsed.records) || parsed.records.length === 0) {
    throw new Error(`${source.id}: no valid vocabulary rows were imported`);
  }

  const recordsBySourceGroup = new Map();
  for (const record of parsed.records) {
    const records = recordsBySourceGroup.get(record.sourceGroup) ?? [];
    records.push(record);
    recordsBySourceGroup.set(record.sourceGroup, records);
  }

  const units = [];
  const groups = [];
  let unitOrder = 0;
  for (const [sourceGroup, words] of recordsBySourceGroup) {
    unitOrder += 1;
    const unitId = `${source.id}-unit-${String(unitOrder).padStart(3, '0')}`;
    const groupIds = [];
    for (const [groupIndex, groupWords] of chunk(words, groupSize).entries()) {
      const groupId = `${unitId}-group-${String(groupIndex + 1).padStart(3, '0')}`;
      groupIds.push(groupId);
      groups.push({
        id: groupId,
        unitId,
        unitTitle: sourceGroup,
        order: groupIndex + 1,
        wordIds: groupWords.map((word) => word.id),
      });
    }
    units.push({ id: unitId, title: sourceGroup, order: unitOrder, groupIds });
  }

  return {
    schemaVersion: 1,
    library: {
      id: source.id,
      name: source.name,
      sourceLabel: source.sourceLabel,
      totalWords: parsed.records.length,
      unitCount: units.length,
      mockOnly: false,
    },
    units,
    groups,
    words: parsed.records,
    importReport: {
      sourceFile: source.fileName,
      sha256: sourceHash,
      inputLineCount: parsed.inputLineCount,
      sourceEntryCount: parsed.records.length + parsed.duplicates.length,
      importedCount: parsed.records.length,
      duplicateCount: parsed.duplicates.length,
      rejectCount: parsed.rejected.length,
      groupCount: groups.length,
      classificationCount: units.length,
      duplicates: parsed.duplicates,
      rejected: parsed.rejected,
    },
  };
}

async function convertWithSoffice({ sourcePath, source, soffice }) {
  const tempDir = await import('node:fs/promises').then(({ mkdtemp }) => (
    mkdtemp(path.join(os.tmpdir(), 'word-quest-soffice-'))
  ));
  try {
    const result = spawnSync(
      soffice,
      ['--headless', '--convert-to', 'txt:Text', '--outdir', tempDir, sourcePath],
      { encoding: 'utf8', timeout: 120_000 },
    );
    if (result.error || result.status !== 0) {
      const detail = result.error?.message || result.stderr?.trim() || `exit ${result.status}`;
      throw new Error(`${source.id}: soffice conversion failed: ${detail}`);
    }
    const textPath = path.join(tempDir, `${path.parse(source.fileName).name}.txt`);
    try {
      return await readFile(textPath, 'utf8');
    } catch (error) {
      throw new Error(`${source.id}: soffice produced no readable TXT at ${textPath}: ${error.message}`);
    }
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(tempDir, { recursive: true, force: true });
  }
}

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

export async function importExamVocabulary({
  sourceDir,
  outputDir,
  soffice = 'soffice',
  convertDocument = convertWithSoffice,
  now = () => new Date().toISOString(),
}) {
  if (!sourceDir || !outputDir) throw new TypeError('sourceDir and outputDir are required');

  const prepared = [];
  for (const source of LIBRARY_SOURCES) {
    const sourcePath = path.join(sourceDir, source.fileName);
    let sourceBuffer;
    try {
      sourceBuffer = await readFile(sourcePath);
    } catch (error) {
      throw new Error(`Missing vocabulary source ${sourcePath}: ${error.message}`);
    }
    const sourceText = await convertDocument({ sourcePath, source, soffice });
    const parsed = parseVocabularyText({
      libraryId: source.id,
      sourceName: source.fileName,
      sourceText,
    });
    const library = buildVocabularyLibrary({
      source,
      sourceHash: sha256(sourceBuffer),
      parsed,
    });
    prepared.push(library);
  }

  const manifest = {
    schemaVersion: 1,
    generatedAt: now(),
    libraries: prepared.map(({ library, importReport }) => ({
      ...library,
      dataFile: `${library.id}.json`,
      sourceFile: importReport.sourceFile,
      sha256: importReport.sha256,
      inputLineCount: importReport.inputLineCount,
      sourceEntryCount: importReport.sourceEntryCount,
      importedCount: importReport.importedCount,
      duplicateCount: importReport.duplicateCount,
      rejectCount: importReport.rejectCount,
      groupCount: importReport.groupCount,
      classificationCount: importReport.classificationCount,
    })),
  };

  await mkdir(outputDir, { recursive: true });
  for (const library of prepared) {
    const finalPath = path.join(outputDir, `${library.library.id}.json`);
    const temporaryPath = `${finalPath}.tmp`;
    await writeFile(temporaryPath, json(library), 'utf8');
    await rename(temporaryPath, finalPath);
  }
  const manifestPath = path.join(outputDir, 'manifest.json');
  await writeFile(`${manifestPath}.tmp`, json(manifest), 'utf8');
  await rename(`${manifestPath}.tmp`, manifestPath);

  return manifest;
}

function parseArguments(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!['--source-dir', '--output-dir', '--soffice'].includes(key) || !value) {
      throw new Error(`Invalid argument near ${key ?? '<end>'}`);
    }
    args[key.slice(2).replace(/-([a-z])/gu, (_, letter) => letter.toUpperCase())] = value;
  }
  if (!args.sourceDir || !args.outputDir) {
    throw new Error('Usage: import-exam-vocabulary.mjs --source-dir <dir> --output-dir <dir> [--soffice <path>]');
  }
  return args;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const report = await importExamVocabulary(parseArguments(process.argv.slice(2)));
    for (const library of report.libraries) {
      process.stdout.write(
        `${library.id}: ${library.importedCount} imported, ${library.duplicateCount} duplicates, ${library.rejectCount} rejected, ${library.groupCount} groups\n`,
      );
    }
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
