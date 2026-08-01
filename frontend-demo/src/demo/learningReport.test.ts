import { describe, expect, it } from 'vitest';
import { calculateLearningReportMetrics } from './learningReport';
import type { Grade, ScoreResult } from './types';

const score = (grade: Grade): ScoreResult => ({
  grade,
  confidence: 1,
  matched: [],
  missing: [],
  feedback: grade,
});

describe('calculateLearningReportMetrics', () => {
  it('derives cohort totals, today total, mastery distribution, and progress', () => {
    const metrics = calculateLearningReportMetrics({
      n1: score('correct'),
      n2: score('partial'),
      n3: score('wrong'),
      r1: score('revealed'),
      r2: score('correct'),
    }, ['n1', 'n2', 'n3'], ['r1', 'r2'], 10);

    expect(metrics.newWords).toEqual({ learned: 3, forgotten: 1, forgottenRate: 33 });
    expect(metrics.reviewWords).toEqual({ learned: 2, forgotten: 1, forgottenRate: 50 });
    expect(metrics.todayRecognized).toBe(5);
    expect(metrics.mastery).toEqual({ green: 2, yellow: 1, red: 2 });
    expect(metrics.completed).toBe(5);
    expect(metrics.roundProgress).toBe(50);
    expect(metrics.coreHitRate).toBe(40);
  });

  it('returns stable zero metrics without NaN', () => {
    const metrics = calculateLearningReportMetrics({}, ['n1'], ['r1'], 0);

    expect(metrics.todayRecognized).toBe(0);
    expect(metrics.mastery).toEqual({ green: 0, yellow: 0, red: 0 });
    expect(metrics.roundProgress).toBe(0);
    expect(metrics.coreHitRate).toBe(0);
    expect(metrics.coachComment).toContain('完成作答');
  });

  it.each([
    [{ a: score('correct'), b: score('correct') }, '掌握扎实'],
    [{ a: score('correct'), b: score('wrong') }, '整体状态良好'],
    [{ a: score('wrong'), b: score('revealed'), c: score('wrong') }, '重点巩固'],
  ] as const)('selects the expected coach-comment band', (results, expected) => {
    const metrics = calculateLearningReportMetrics(results, Object.keys(results), [], Object.keys(results).length);
    expect(metrics.coachComment).toContain(expected);
  });

  it('ignores results outside the supplied cohorts', () => {
    const metrics = calculateLearningReportMetrics({
      included: score('correct'),
      ignored: score('wrong'),
    }, ['included'], [], 10);

    expect(metrics.completed).toBe(1);
    expect(metrics.mastery).toEqual({ green: 1, yellow: 0, red: 0 });
  });
});
