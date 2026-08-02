import type { TabletAnswerGrade } from './types';

export interface TabletReport {
  total: number;
  completed: number;
  correct: number;
  wrong: number;
  revealed: number;
  accuracy: number;
  durationLabel: string;
  coachComment: string;
}

type ReportResults = Readonly<Record<string, { grade: TabletAnswerGrade }>>;

export function calculateTabletReport(
  results: ReportResults,
  total: number,
  sessionStartedAt: string | null,
  nowMs: number,
): TabletReport {
  if (!Number.isInteger(total) || total < 0) {
    throw new RangeError('Report total must be a non-negative integer.');
  }

  let correct = 0;
  let wrong = 0;
  let revealed = 0;
  const resultValues: readonly unknown[] = Object.values(results);
  for (const result of resultValues) {
    if (typeof result !== 'object'
      || result === null
      || !('grade' in result)
      || (result.grade !== 'correct' && result.grade !== 'wrong' && result.grade !== 'revealed')) {
      throw new RangeError('Report results must use correct, wrong, or revealed grades.');
    }

    if (result.grade === 'correct') correct += 1;
    else if (result.grade === 'wrong') wrong += 1;
    else revealed += 1;
  }

  const completed = correct + wrong + revealed;
  if (completed > total) {
    throw new RangeError('Completed result count cannot exceed report total.');
  }

  const accuracy = completed === 0 ? 0 : Math.round((correct / completed) * 100);
  const startedAtMs = sessionStartedAt === null ? Number.NaN : Date.parse(sessionStartedAt);
  const durationSeconds = Number.isFinite(startedAtMs) && Number.isFinite(nowMs)
    ? Math.max(0, Math.floor((nowMs - startedAtMs) / 1_000))
    : 0;
  const coachComment = completed === 0
    ? '完成作答后，这里会生成本地学习建议。'
    : accuracy >= 90
      ? '掌握扎实，可以继续下一组。'
      : accuracy >= 70
        ? '整体状态良好，先复习错误和不会的单词。'
        : '已经开始积累，优先复习错误和不会的单词。';

  return {
    total,
    completed,
    correct,
    wrong,
    revealed,
    accuracy,
    durationLabel: `${Math.floor(durationSeconds / 60)}分${durationSeconds % 60}秒`,
    coachComment,
  };
}
