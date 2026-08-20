import { describe, expect, it } from 'vitest';

import gaokaoCore from './data/exam-vocabulary/gaokao-core-688.json';
import gaokaoOrder from './data/exam-vocabulary/gaokao-order.json';
import manifest from './data/exam-vocabulary/manifest.json';
import zhongkaoAlpha from './data/exam-vocabulary/zhongkao-alpha.json';
import zhongkaoPos from './data/exam-vocabulary/zhongkao-pos.json';
import zhongkaoTopic from './data/exam-vocabulary/zhongkao-topic.json';

const libraries = [gaokaoOrder, gaokaoCore, zhongkaoPos, zhongkaoTopic, zhongkaoAlpha];

describe('exam vocabulary import artifacts', () => {
  it('contains five independent libraries with auditable source counts and hashes', () => {
    expect(manifest.libraries.map((library) => library.id)).toEqual([
      'gaokao-order',
      'gaokao-core-688',
      'zhongkao-pos',
      'zhongkao-topic',
      'zhongkao-alpha',
    ]);
    expect(manifest.libraries.map((library) => library.sourceEntryCount)).toEqual([
      4221,
      688,
      1898,
      2037,
      1603,
    ]);
    expect(manifest.libraries.every((library) => /^[a-f0-9]{64}$/u.test(library.sha256))).toBe(true);
    expect(new Set(manifest.libraries.map((library) => library.sha256)).size).toBe(5);
  });

  it.each(libraries.map((library) => [library.library.id, library] as const))(
    'keeps %s internally consistent',
    (_id, library) => {
      const wordIds = new Set(library.words.map((word) => word.id));
      const groupIds = new Set(library.groups.map((group) => group.id));

      expect(wordIds.size).toBe(library.words.length);
      expect(library.library.totalWords).toBe(library.words.length);
      expect(library.library.unitCount).toBe(library.units.length);
      expect(library.groups.every((group) => group.wordIds.length > 0 && group.wordIds.length <= 30)).toBe(true);
      expect(library.groups.flatMap((group) => group.wordIds).every((wordId) => wordIds.has(wordId))).toBe(true);
      expect(library.units.flatMap((unit) => unit.groupIds).every((groupId) => groupIds.has(groupId))).toBe(true);
      expect(library.words.every((word) => (
        /[A-Za-z]/u.test(word.lemma)
        && /\p{Script=Han}/u.test(word.definition)
        && word.accepted.includes(word.definition)
        && word.sourceGroup.length > 0
      ))).toBe(true);
    },
  );

  it('preserves phrases and each source classification scheme', () => {
    expect(gaokaoOrder.words.some((word) => word.lemma === 'according to')).toBe(true);
    expect(gaokaoCore.importReport.sourceEntryCount).toBe(688);
    expect(zhongkaoPos.units.some((unit) => /冠词/u.test(unit.title))).toBe(true);
    expect(zhongkaoTopic.units.some((unit) => /家庭人员/u.test(unit.title))).toBe(true);
    expect(zhongkaoAlpha.units.map((unit) => unit.title)).toContain('字母 Z');
  });
});
