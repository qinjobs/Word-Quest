import { describe, expect, it } from 'vitest';
import { CHALLENGE_WORDS } from './mockData';
import { scoreAnswer } from './scoring';

const range = CHALLENGE_WORDS.find((word) => word.lemma === 'range');

if (!range) {
  throw new Error('The range challenge word must exist for scoring tests.');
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
    expect(scoreAnswer(range, '范围', true)).toMatchObject({ grade: 'revealed', confidence: 1 });
  });
});
