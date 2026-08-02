import { describe, expect, it } from 'vitest';
import { CHALLENGE_WORDS } from './mockData';
import { scoreAnswer, scoreTabletAnswer } from './scoring';
import type { Grade, ScoreResult, TabletScoreResult } from './types';

const range = CHALLENGE_WORDS.find((word) => word.lemma === 'range');

if (!range) {
  throw new Error('The range challenge word must exist for scoring tests.');
}

const curious = CHALLENGE_WORDS.find((word) => word.lemma === 'curious');

if (!curious) {
  throw new Error('The curious challenge word must exist for scoring tests.');
}

function expectResultContract(result: ScoreResult, grade: Grade, matched: string[], missing: string[]) {
  expect(result.grade).toBe(grade);
  expect(result.confidence).toBeGreaterThanOrEqual(0);
  expect(result.confidence).toBeLessThanOrEqual(1);
  expect(result.feedback.trim()).not.toBe('');
  expect(result.matched).toEqual(matched);
  expect(result.missing).toEqual(missing);
}

describe('scoreAnswer', () => {
  it('scores range plus 范围 as correct', () => {
    expect(scoreAnswer(range, '范围')).toMatchObject({ grade: 'correct' });
  });

  it('scores range plus 一片区域 as partial', () => {
    expect(scoreAnswer(range, '一片区域')).toMatchObject({ grade: 'partial' });
  });

  it('scores range plus 偏见 as wrong', () => {
    expect(scoreAnswer(range, '偏见')).toMatchObject({ grade: 'wrong' });
  });

  it('scores a revealed answer as revealed', () => {
    expect(scoreAnswer(range, '', true)).toMatchObject({ grade: 'revealed', confidence: 1 });
  });

  it.each([
    ['whitespace and Chinese punctuation around an accepted answer', ' ， 范 围 。 ', 'correct'],
    ['ASCII period around an accepted answer', '范围.', 'correct'],
    ['ASCII comma around an accepted answer', '范围,', 'correct'],
    ['an empty answer', '', 'wrong'],
    ['a one-character fragment', '范', 'wrong'],
    ['another one-character fragment', '一', 'wrong'],
    ['a negated answer', '不是范围', 'wrong'],
    ['a conflict mixture', '偏见和范围', 'wrong'],
    ['an accepted-answer superset', '范围之外', 'wrong'],
  ] as const)('rejects or accepts %s', (_label, answer, grade) => {
    expect(scoreAnswer(range, answer).grade).toBe(grade);
  });

  it('rejects a one-character fragment of curious', () => {
    expect(scoreAnswer(curious, '的').grade).toBe('wrong');
  });

  it('returns a complete result contract for every grade', () => {
    expectResultContract(scoreAnswer(range, '范围'), 'correct', ['范围'], []);
    expectResultContract(scoreAnswer(range, '一片区域'), 'partial', ['一片区域'], ['范围；一系列']);
    expectResultContract(scoreAnswer(range, '偏见'), 'wrong', ['偏见'], ['范围；一系列']);
    expectResultContract(scoreAnswer(range, '', true), 'revealed', [], ['范围；一系列']);
  });
});

describe('scoreTabletAnswer', () => {
  const expectBinaryGrade = (result: TabletScoreResult) => {
    expect(['correct', 'wrong']).toContain(result.grade);
    expect(result.grade).not.toBe('partial');
    expect(result.grade).not.toBe('revealed');
  };

  it('converts a legacy partial phrase to wrong in the tablet flow', () => {
    const result = scoreTabletAnswer(range, '一片区域');

    expect(result).toMatchObject({
      grade: 'wrong',
      confidence: 0.85,
      matched: ['一片区域'],
      missing: ['范围；一系列'],
      feedback: '释义不够准确，请查看标准答案。',
    });
    expectBinaryGrade(result);
  });

  it('keeps an accepted answer correct', () => {
    const result = scoreTabletAnswer(range, '范围');

    expect(result).toMatchObject({ grade: 'correct', matched: ['范围'], missing: [] });
    expectBinaryGrade(result);
  });

  it.each([
    ['a conflicting answer', '偏见'],
    ['an unrelated answer', '天气'],
  ])('keeps %s wrong', (_label, answer) => {
    const result = scoreTabletAnswer(range, answer);

    expect(result.grade).toBe('wrong');
    expectBinaryGrade(result);
  });
});
