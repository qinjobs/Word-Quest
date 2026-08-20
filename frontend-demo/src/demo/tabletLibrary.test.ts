import { describe, expect, it } from 'vitest';
import {
  chunkWordIds,
  GRADE8_UNIT1_GROUP1,
  TABLET_GROUP_WORDS,
  TABLET_LIBRARIES,
  acceptedAnswers,
} from './tabletLibrary';

describe('tablet study library', () => {
  it('provides exactly thirty grade eight group words', () => {
    expect(TABLET_GROUP_WORDS).toHaveLength(30);
  });

  it('assigns every grade eight group word to the first study group exactly once', () => {
    const expectedWordIds = Array.from(
      { length: 30 },
      (_, index) => `g8s1-${String(index + 1).padStart(4, '0')}`,
    );

    expect(GRADE8_UNIT1_GROUP1.wordIds).toEqual(expectedWordIds);
    expect(GRADE8_UNIT1_GROUP1.wordIds).toEqual(TABLET_GROUP_WORDS.map((word) => word.id));
    expect(new Set(GRADE8_UNIT1_GROUP1.wordIds).size).toBe(30);
  });

  it('keeps the required first and last fixture words', () => {
    expect(TABLET_GROUP_WORDS[0]).toMatchObject({
      id: 'g8s1-0001',
      lemma: 'dinosaur',
      definition: '恐龙',
    });
    expect(TABLET_GROUP_WORDS.at(-1)).toMatchObject({
      id: 'g8s1-0030',
      lemma: 'schedule',
      definition: '日程安排',
    });
  });

  it('chunks sixty-one word IDs into two full groups and a remainder', () => {
    const wordIds = Array.from({ length: 61 }, (_, index) => `word-${index + 1}`);

    expect(chunkWordIds(wordIds)).toEqual([
      wordIds.slice(0, 30),
      wordIds.slice(30, 60),
      wordIds.slice(60),
    ]);
  });

  it('rejects invalid study group sizes', () => {
    for (const size of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => chunkWordIds(['word-1'], size)).toThrow(
        new RangeError('Group size must be a positive integer.'),
      );
    }
  });

  it('normalizes dirty full definitions and segments from fixture data', () => {
    const definition = TABLET_GROUP_WORDS.find((word) => word.lemma === 'intelligent')?.definition;
    expect(definition).toBe('有才智的；聪明的');

    const answers = acceptedAnswers(`  ${definition}  `);
    expect(answers).toEqual(['有才智的；聪明的', '有才智的', '聪明的']);
    expect(answers).toEqual([...new Set(answers)]);
    expect(answers.every((answer) => answer.length > 0 && answer === answer.trim())).toBe(true);
  });

  it('filters empty answer segments and deduplicates Chinese separator candidates', () => {
    expect(acceptedAnswers('  有才智的；；聪明的；有才智的  ')).toEqual([
      '有才智的；；聪明的；有才智的',
      '有才智的',
      '聪明的',
    ]);
  });

  it('preserves the three existing tablet libraries and exposes imported data as production libraries', () => {
    expect(TABLET_LIBRARIES.slice(0, 3)).toEqual([
      {
        id: 'grade8-s1',
        name: '八年级上册英语单词',
        sourceLabel: '当前教材',
        totalWords: 266,
        unitCount: 9,
        mockOnly: false,
      },
      {
        id: 'core-seed-500',
        name: '中小学核心种子词汇',
        sourceLabel: '自有释义',
        totalWords: 500,
        unitCount: 17,
        mockOnly: true,
      },
      {
        id: 'school-extension',
        name: '校本拓展英语词汇',
        sourceLabel: '管理员导入',
        totalWords: 30,
        unitCount: 1,
        mockOnly: true,
      },
    ]);
    expect(TABLET_LIBRARIES.filter((library) => !library.mockOnly).map((library) => library.id)).toEqual([
      'grade8-s1',
      'gaokao-order',
      'gaokao-core-688',
      'zhongkao-pos',
      'zhongkao-topic',
      'zhongkao-alpha',
    ]);
  });
});
