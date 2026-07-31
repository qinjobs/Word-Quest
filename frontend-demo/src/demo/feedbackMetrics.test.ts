import { describe, expect, it } from 'vitest';
import { calculateLearningFeedbackMetrics } from './feedbackMetrics';
import type { Grade, ScoreResult } from './types';

const result = (grade: Grade): ScoreResult => ({
  grade,
  confidence: 1,
  matched: [],
  missing: [],
  feedback: grade,
});

describe('calculateLearningFeedbackMetrics', () => {
  it('rounds one revealed result across three completed words to 33 percent and excludes partial from forgotten', () => {
    const metrics = calculateLearningFeedbackMetrics({
      first: result('correct'),
      second: result('partial'),
      third: result('revealed'),
      ignored: result('wrong'),
    }, ['first', 'second', 'third']);

    expect(metrics).toEqual({ learned: 3, forgotten: 1, forgottenRate: 33 });
  });

  it('returns a zero rate when none of the requested words are completed', () => {
    expect(calculateLearningFeedbackMetrics({}, ['missing'])).toEqual({
      learned: 0,
      forgotten: 0,
      forgottenRate: 0,
    });
  });
});
