import type { ChallengeWord, ScoreResult, TabletScoreResult } from './types';
import { normalizeSpeechTranscript, normalizeSpeechTranscriptCore } from '../speech/normalizeTranscript';

const normalizeAnswer = (value: string): string => value
  .normalize('NFKC')
  .trim()
  .replace(/[\s，。！？；：、“”‘’（）【】《》、.,!?;:'"()\[\]{}]/g, '')
  .toLowerCase();

const findExactNormalized = (values: string[], answer: string): string | undefined => values.find(
  (value) => normalizeAnswer(value) === answer,
);

export function scoreAnswer(word: ChallengeWord, answer: string, revealed = false): ScoreResult {
  if (revealed) {
    return { grade: 'revealed', confidence: 1, matched: [], missing: [word.definition], feedback: '已查看答案，下一次请独立作答。' };
  }

  const normalized = normalizeAnswer(answer);
  const exactConflict = word.conflicts.find((value) => normalizeAnswer(value) === normalized);
  if (!normalized || exactConflict) {
    return { grade: 'wrong', confidence: 0.95, matched: exactConflict ? [exactConflict] : [], missing: [word.definition], feedback: !normalized ? '请输入你的释义。' : '该释义与目标词不符。' };
  }

  const correct = findExactNormalized([word.definition, ...word.accepted], normalized);
  if (correct) {
    return { grade: 'correct', confidence: 0.95, matched: [correct], missing: [], feedback: '回答正确。' };
  }

  const partial = findExactNormalized(word.partial, normalized);
  if (partial) {
    return { grade: 'partial', confidence: 0.7, matched: [partial], missing: [word.definition], feedback: '方向接近，再补充准确释义。' };
  }

  return { grade: 'wrong', confidence: 0.85, matched: [], missing: [word.definition], feedback: '该释义与目标词不符。' };
}

export function scoreTabletAnswer(word: ChallengeWord, answer: string): TabletScoreResult {
  const coreResult = scoreAnswer(word, normalizeSpeechTranscriptCore(answer));
  if (
    coreResult.grade === 'correct'
    || coreResult.grade === 'partial'
    || (coreResult.grade === 'wrong' && coreResult.matched.length > 0)
  ) {
    return toTabletScoreResult(coreResult);
  }

  return toTabletScoreResult(scoreAnswer(word, normalizeSpeechTranscript(answer)));
}

function toTabletScoreResult(result: ScoreResult): TabletScoreResult {
  if (result.grade === 'correct') return { ...result, grade: 'correct' };
  return {
    ...result,
    grade: 'wrong',
    confidence: result.grade === 'partial' ? 0.85 : result.confidence,
    feedback: result.grade === 'partial'
      ? '释义不够准确，请查看标准答案。'
      : result.feedback,
  };
}
