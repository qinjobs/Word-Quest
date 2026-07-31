import type { ChallengeWord, ScoreResult } from './types';

const normalizeAnswer = (value: string): string => value
  .trim()
  .replace(/[，。！？；：、“”‘’（）【】《》、\s]/g, '')
  .toLowerCase();

const includesNormalized = (values: string[], answer: string): string | undefined => values.find((value) => {
  const candidate = normalizeAnswer(value);
  return candidate.includes(answer) || answer.includes(candidate);
});

export function scoreAnswer(word: ChallengeWord, answer: string, revealed = false): ScoreResult {
  if (revealed) {
    return { grade: 'revealed', confidence: 1, matched: [], missing: [word.definition], feedback: '已查看答案，下一次请独立作答。' };
  }

  const normalized = normalizeAnswer(answer);
  const exactConflict = word.conflicts.find((value) => normalizeAnswer(value) === normalized);
  if (!normalized || exactConflict) {
    return { grade: 'wrong', confidence: 0.95, matched: exactConflict ? [exactConflict] : [], missing: [word.definition], feedback: !normalized ? '请输入你的释义。' : '该释义与目标词不符。' };
  }

  const correct = includesNormalized([word.definition, ...word.accepted], normalized);
  if (correct) {
    return { grade: 'correct', confidence: 0.95, matched: [correct], missing: [], feedback: '回答正确。' };
  }

  const partial = word.partial.find((value) => normalizeAnswer(value) === normalized);
  if (partial) {
    return { grade: 'partial', confidence: 0.7, matched: [partial], missing: [word.definition], feedback: '方向接近，再补充准确释义。' };
  }

  return { grade: 'wrong', confidence: 0.85, matched: [], missing: [word.definition], feedback: '该释义与目标词不符。' };
}
