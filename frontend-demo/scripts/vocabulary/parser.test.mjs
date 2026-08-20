import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { parseVocabularyText } from './parser.mjs';

const fixture = async (name) => readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

const parseFixture = async (libraryId, sourceName) => parseVocabularyText({
  libraryId,
  sourceName,
  sourceText: await fixture(sourceName),
});

test('parses high-school ordered rows, phrases, and merges duplicates inside one library', async () => {
  const result = await parseFixture('gaokao-order', 'gaokao-order.txt');

  assert.equal(result.records.length, 4);
  assert.deepEqual(result.records.map((record) => record.lemma), [
    'a (an)',
    'abandon',
    'according to',
    'ability',
  ]);
  assert.equal(result.records[2].partOfSpeech, 'ad.');
  assert.deepEqual(result.records[3].accepted, ['能力；才能；本领', '能力', '才能', '本领']);
  assert.equal(result.duplicates.length, 1);
  assert.equal(result.rejected.length, 1);
});

test('parses core rows with a wrapped continuation without losing the definition', async () => {
  const result = await parseFixture('gaokao-core-688', 'gaokao-core.txt');
  const lead = result.records.find((record) => record.lemma === 'lead');

  assert.equal(result.records.length, 3);
  assert.equal(lead?.ipa, '[li:d]');
  assert.match(lead?.definition ?? '', /导致/u);
  assert.match(lead?.definition ?? '', /领头位置/u);
});

test('keeps ordered rows whose source intentionally leaves the IPA cell empty', () => {
  const result = parseVocabularyText({
    libraryId: 'gaokao-order',
    sourceName: 'missing-ipa.txt',
    sourceText: '55. \tacute\t\ta.十分严重的,（病）急性的\n56. \tAD\t\tn.公元\n',
  });

  assert.equal(result.records.length, 2);
  assert.equal(result.records[0].lemma, 'acute');
  assert.equal(result.records[0].ipa, '');
  assert.equal(result.records[0].definition, '十分严重的,（病）急性的');
});

test('retains part-of-speech headings as source groups', async () => {
  const result = await parseFixture('zhongkao-pos', 'zhongkao-pos.txt');

  assert.equal(result.records.length, 4);
  assert.equal(result.records[0].sourceGroup, '一．冠词（3个）');
  assert.equal(result.records.at(-1)?.sourceGroup, '二．连词（30个）');
  assert.equal(result.records.at(-1)?.lemma, 'either…or…');
});

test('retains topic headings and accepts Chinese alternate spelling inside a lemma', async () => {
  const result = await parseFixture('zhongkao-topic', 'zhongkao-topic.txt');
  const mom = result.records.find((record) => record.lemma === 'Mom(美Mum)');

  assert.equal(result.records.length, 5);
  assert.equal(result.records[0].sourceGroup, '①家庭人员');
  assert.equal(mom?.definition, '妈妈');
  assert.equal(result.records.at(-1)?.sourceGroup, '2、学校与学习');
});

test('parses alphabetical rows with wrapped part-of-speech and definition cells', async () => {
  const result = await parseFixture('zhongkao-alpha', 'zhongkao-alpha.txt');
  const about = result.records.find((record) => record.lemma === 'about');
  const act = result.records.find((record) => record.lemma === 'act');

  assert.equal(result.records.length, 4);
  assert.equal(about?.sourceGroup, '字母 A');
  assert.match(about?.partOfSpeech ?? '', /ad\./u);
  assert.match(about?.partOfSpeech ?? '', /prep\./u);
  assert.match(about?.definition ?? '', /关于/u);
  assert.match(act?.definition ?? '', /表演/u);
});

test('reports unusable rows instead of creating invalid word records', () => {
  const result = parseVocabularyText({
    libraryId: 'gaokao-order',
    sourceName: 'broken.txt',
    sourceText: '标题\n1. \thttps://example.com\t[ipa]\tn.链接\n2. \tword\t[ipa]\tn.\n',
  });

  assert.equal(result.records.length, 0);
  assert.equal(result.rejected.length, 3);
  assert.ok(result.rejected.every((entry) => entry.reason.length > 0));
});
