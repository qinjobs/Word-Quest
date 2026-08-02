import { describe, expect, it } from 'vitest';
import {
  chunkWordIds,
  GRADE8_UNIT1_GROUP1,
  TABLET_GROUP_WORDS,
  TABLET_LIBRARIES,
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

  it('exposes the three tablet libraries with only grade eight as production data', () => {
    expect(TABLET_LIBRARIES.map((library) => library.id)).toEqual([
      'grade8-s1',
      'core-seed-500',
      'school-extension',
    ]);
    expect(TABLET_LIBRARIES.filter((library) => !library.mockOnly).map((library) => library.id)).toEqual([
      'grade8-s1',
    ]);
  });
});
