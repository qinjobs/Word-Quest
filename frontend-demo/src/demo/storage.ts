import { CHALLENGE_WORDS } from './mockData';
import {
  DAILY_GOALS,
  GRADE_BANDS,
  SPEECH_MODES,
  type DemoState,
} from './reducer';
import type { Grade, ScoreResult, WordState } from './types';

const KEY = 'word-quest-demo-state-v1';
const LEVEL_WORDS = CHALLENGE_WORDS.slice(0, 10);
const LEVEL_WORD_IDS = LEVEL_WORDS.map((word) => word.id);
const WORD_STATES: WordState[] = ['unseen', 'active', 'correct', 'partial', 'wrong', 'revealed'];
const RESULT_GRADES: Grade[] = ['correct', 'partial', 'wrong', 'revealed'];

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

const isWordState = (value: unknown): value is WordState => (
  typeof value === 'string' && WORD_STATES.some((state) => state === value)
);

const isResultGrade = (value: unknown): value is Grade => (
  typeof value === 'string' && RESULT_GRADES.some((grade) => grade === value)
);

const isGradeBand = (value: unknown): value is DemoState['gradeBand'] => (
  value === null
  || (typeof value === 'string' && GRADE_BANDS.some((gradeBand) => gradeBand === value))
);

const isDailyGoal = (value: unknown): value is DemoState['dailyGoal'] => (
  typeof value === 'number' && DAILY_GOALS.some((dailyGoal) => dailyGoal === value)
);

const isSpeechMode = (value: unknown): value is DemoState['speechMode'] => (
  typeof value === 'string' && SPEECH_MODES.some((mode) => mode === value)
);

const isStringArray = (value: unknown): value is string[] => (
  Array.isArray(value) && value.every((item) => typeof item === 'string')
);

const isScoreResult = (value: unknown): value is ScoreResult => {
  if (!isRecord(value)) {
    return false;
  }

  return isResultGrade(value.grade)
    && typeof value.confidence === 'number'
    && Number.isFinite(value.confidence)
    && value.confidence >= 0
    && value.confidence <= 1
    && isStringArray(value.matched)
    && isStringArray(value.missing)
    && typeof value.feedback === 'string'
    && value.feedback.trim().length > 0;
};

const hasExactKeys = (value: Record<string, unknown>, expectedKeys: string[]): boolean => {
  const keys = Object.keys(value);
  return keys.length === expectedKeys.length && keys.every((key) => expectedKeys.includes(key));
};

const normalizeState = (value: Record<string, unknown>): DemoState | null => {
  const wordStates = value.wordStates;
  const results = value.results;

  if (typeof value.authenticated !== 'boolean'
    || typeof value.onboardingComplete !== 'boolean'
    || !isGradeBand(value.gradeBand)
    || !isDailyGoal(value.dailyGoal)
    || !isSpeechMode(value.speechMode)
    || !(value.wordPage === 0 || value.wordPage === 1)
    || !(value.activeWordId === null || typeof value.activeWordId === 'string')
    || typeof value.levelComplete !== 'boolean'
    || !(typeof value.pendingSync === 'number'
      && Number.isSafeInteger(value.pendingSync)
      && value.pendingSync >= 0)
    || !isRecord(wordStates)
    || !hasExactKeys(wordStates, LEVEL_WORD_IDS)
    || !isRecord(results)) {
    return null;
  }

  const orderedStates = LEVEL_WORD_IDS.map((wordId) => wordStates[wordId]);
  if (!orderedStates.every(isWordState)) {
    return null;
  }

  let completedCount = 0;
  while (completedCount < orderedStates.length
    && RESULT_GRADES.some((grade) => grade === orderedStates[completedCount])) {
    completedCount += 1;
  }

  const levelComplete = completedCount === LEVEL_WORD_IDS.length;
  const expectedActiveWordId = levelComplete ? null : LEVEL_WORD_IDS[completedCount];
  const remainingStatesValid = levelComplete
    ? orderedStates.every((state) => RESULT_GRADES.some((grade) => grade === state))
    : orderedStates[completedCount] === 'active'
      && orderedStates.slice(completedCount + 1).every((state) => state === 'unseen');

  if (!remainingStatesValid
    || value.activeWordId !== expectedActiveWordId
    || value.levelComplete !== levelComplete
    || (value.wordPage === 1 && completedCount < 5)) {
    return null;
  }

  const completedWordIds = LEVEL_WORD_IDS.slice(0, completedCount);
  if (!hasExactKeys(results, completedWordIds)) {
    return null;
  }

  const normalizedResults: Record<string, ScoreResult> = {};
  for (const [index, wordId] of completedWordIds.entries()) {
    const result = results[wordId];
    if (!isScoreResult(result) || result.grade !== orderedStates[index]) {
      return null;
    }
    normalizedResults[wordId] = {
      ...result,
      matched: [...result.matched],
      missing: [...result.missing],
    };
  }

  return {
    authenticated: value.authenticated,
    onboardingComplete: value.onboardingComplete,
    gradeBand: value.gradeBand,
    dailyGoal: value.dailyGoal,
    speechMode: value.speechMode,
    wordPage: value.wordPage,
    activeWordId: value.activeWordId,
    wordStates: Object.fromEntries(
      LEVEL_WORD_IDS.map((wordId, index) => [wordId, orderedStates[index]]),
    ) as Record<string, WordState>,
    results: normalizedResults,
    levelComplete: value.levelComplete,
    pendingSync: value.pendingSync,
  };
};

export function loadDemoState(fallback: DemoState): DemoState {
  try {
    const value = localStorage.getItem(KEY);
    if (!value) {
      return fallback;
    }

    const parsed: unknown = JSON.parse(value);
    if (!isRecord(parsed)) {
      return fallback;
    }

    return normalizeState({ ...fallback, ...parsed }) ?? fallback;
  } catch {
    return fallback;
  }
}

export const saveDemoState = (state: DemoState): boolean => {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
};

export const clearDemoState = (): boolean => {
  try {
    localStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
};
