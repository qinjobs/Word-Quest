import { describe, expect, it } from 'vitest';
import { calculateTabletReport } from './tabletReport';

type ReportGrade = 'correct' | 'wrong' | 'revealed';

function resultsFrom(grades: readonly ReportGrade[]) {
  return Object.fromEntries(grades.map((grade, index) => [`word-${index + 1}`, { grade }]));
}

describe('calculateTabletReport', () => {
  it('calculates the complete thirty-word report and duration', () => {
    const report = calculateTabletReport(
      resultsFrom([
        ...Array<ReportGrade>(21).fill('correct'),
        ...Array<ReportGrade>(5).fill('wrong'),
        ...Array<ReportGrade>(4).fill('revealed'),
      ]),
      30,
      '2026-08-02T00:00:00.000Z',
      Date.parse('2026-08-02T00:02:05.900Z'),
    );

    expect(report).toEqual({
      total: 30,
      completed: 30,
      correct: 21,
      wrong: 5,
      revealed: 4,
      accuracy: 70,
      durationLabel: '2分5秒',
      coachComment: '整体状态良好，先复习错误和不会的单词。',
    });
  });

  it('returns an empty report with the exact pending coach copy', () => {
    expect(calculateTabletReport({}, 30, null, Date.now())).toEqual({
      total: 30,
      completed: 0,
      correct: 0,
      wrong: 0,
      revealed: 0,
      accuracy: 0,
      durationLabel: '0分0秒',
      coachComment: '完成作答后，这里会生成本地学习建议。',
    });
  });

  it.each([
    { correct: 27, wrong: 3, accuracy: 90, comment: '掌握扎实，可以继续下一组。' },
    { correct: 21, wrong: 9, accuracy: 70, comment: '整体状态良好，先复习错误和不会的单词。' },
    { correct: 20, wrong: 10, accuracy: 67, comment: '已经开始积累，优先复习错误和不会的单词。' },
  ])('uses the $accuracy% coach threshold', ({ correct, wrong, accuracy, comment }) => {
    const report = calculateTabletReport(
      resultsFrom([
        ...Array<ReportGrade>(correct).fill('correct'),
        ...Array<ReportGrade>(wrong).fill('wrong'),
      ]),
      30,
      null,
      0,
    );

    expect(report.accuracy).toBe(accuracy);
    expect(report.coachComment).toBe(comment);
  });

  it('rounds accuracy from completed results instead of the group total', () => {
    const report = calculateTabletReport(resultsFrom(['correct', 'wrong', 'wrong']), 30, null, 0);

    expect(report.completed).toBe(3);
    expect(report.accuracy).toBe(33);
  });

  it.each([-1, 1.5, Number.NaN])('rejects invalid total %s', (total) => {
    expect(() => calculateTabletReport({}, total, null, 0)).toThrow(RangeError);
  });

  it('rejects more completed results than the selected group total', () => {
    expect(() => calculateTabletReport(resultsFrom(['correct', 'wrong']), 1, null, 0)).toThrow(RangeError);
  });

  it.each([
    ['unknown grade', { grade: 'unknown' }],
    ['null result', null],
    ['missing grade', {}],
  ])('rejects a result entry with %s', (_label, invalidResult) => {
    const results = { word: invalidResult } as unknown as Parameters<typeof calculateTabletReport>[0];

    expect(() => calculateTabletReport(results, 30, null, 0)).toThrowError(
      new RangeError('Report results must use correct, wrong, or revealed grades.'),
    );
  });

  it.each([
    { startedAt: null, nowMs: Date.now() },
    { startedAt: 'not-a-date', nowMs: Date.now() },
    { startedAt: '2026-08-02T00:01:00.000Z', nowMs: Date.parse('2026-08-02T00:00:00.000Z') },
  ])('returns zero duration for null, invalid, or future session time', ({ startedAt, nowMs }) => {
    expect(calculateTabletReport({}, 30, startedAt, nowMs).durationLabel).toBe('0分0秒');
  });
});
