import type { ScoreResult } from './types';

export interface LearningFeedbackMetrics {
  learned: number;
  forgotten: number;
  forgottenRate: number;
}

export function calculateLearningFeedbackMetrics(
  results: Readonly<Partial<Record<string, ScoreResult>>>,
  wordIds: readonly string[],
): LearningFeedbackMetrics {
  const completed = wordIds
    .map((wordId) => results[wordId])
    .filter((result): result is ScoreResult => result !== undefined);
  const forgotten = completed.filter(({ grade }) => grade === 'wrong' || grade === 'revealed').length;

  return {
    learned: completed.length,
    forgotten,
    forgottenRate: completed.length === 0 ? 0 : Math.round((forgotten / completed.length) * 100),
  };
}
