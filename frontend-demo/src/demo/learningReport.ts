import {
  calculateLearningFeedbackMetrics,
  type LearningFeedbackMetrics,
} from './feedbackMetrics';
import type { Grade, ScoreResult } from './types';

export interface MasteryDistribution {
  green: number;
  yellow: number;
  red: number;
}

export interface LearningReportMetrics {
  newWords: LearningFeedbackMetrics;
  reviewWords: LearningFeedbackMetrics;
  todayRecognized: number;
  mastery: MasteryDistribution;
  completed: number;
  roundProgress: number;
  coreHitRate: number;
  coachComment: string;
}

const assertNever = (value: never): never => {
  throw new Error(`Unsupported grade: ${String(value)}`);
};

function addGrade(mastery: MasteryDistribution, grade: Grade): void {
  switch (grade) {
    case 'correct':
      mastery.green += 1;
      return;
    case 'partial':
      mastery.yellow += 1;
      return;
    case 'wrong':
    case 'revealed':
      mastery.red += 1;
      return;
    default:
      assertNever(grade);
  }
}

function createCoachComment(completed: number, red: number, coreHitRate: number): string {
  if (completed === 0) {
    return '完成作答后，这里会生成本关学习建议。';
  }
  if (red === 0 && coreHitRate >= 90) {
    return '掌握扎实，建议继续下一关。';
  }
  if (red <= 2) {
    return '整体状态良好，先复习红色词再继续。';
  }
  return '已完成本关，建议重点巩固红色词和黄色词。';
}

export function calculateLearningReportMetrics(
  results: Readonly<Partial<Record<string, ScoreResult>>>,
  newWordIds: readonly string[],
  reviewWordIds: readonly string[],
  roundTotal: number,
): LearningReportMetrics {
  const newWords = calculateLearningFeedbackMetrics(results, newWordIds);
  const reviewWords = calculateLearningFeedbackMetrics(results, reviewWordIds);
  const includedIds = new Set([...newWordIds, ...reviewWordIds]);
  const included = Object.entries(results)
    .filter(([wordId, result]) => includedIds.has(wordId) && result !== undefined)
    .map(([, result]) => result as ScoreResult);
  const mastery: MasteryDistribution = { green: 0, yellow: 0, red: 0 };
  included.forEach(({ grade }) => addGrade(mastery, grade));

  const completed = included.length;
  const safeRoundTotal = Number.isFinite(roundTotal) && roundTotal > 0 ? roundTotal : 0;
  const roundProgress = safeRoundTotal === 0
    ? 0
    : Math.round((completed / safeRoundTotal) * 100);
  const coreHitRate = completed === 0
    ? 0
    : Math.round((mastery.green / completed) * 100);

  return {
    newWords,
    reviewWords,
    todayRecognized: newWords.learned + reviewWords.learned,
    mastery,
    completed,
    roundProgress,
    coreHitRate,
    coachComment: createCoachComment(completed, mastery.red, coreHitRate),
  };
}
