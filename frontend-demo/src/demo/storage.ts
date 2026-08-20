import {
  DAILY_GOALS,
  GRADE_BANDS,
  demoReducer,
  type DemoState,
  type TabletWordState,
} from './reducer';
import { GRADE8_UNIT1_GROUP1, TABLET_GROUP_WORDS, TABLET_LIBRARIES } from './tabletLibrary';
import type { TabletAnswerGrade, TabletAnswerResult, TabletLibraryId } from './types';

const KEY = 'word-quest-demo-state-v2';
const LEGACY_KEY = 'word-quest-demo-state-v1';
const SCHEMA_VERSION = 2;
const WORD_IDS = TABLET_GROUP_WORDS.map((word) => word.id);
const WORD_STATES: readonly TabletWordState[] = [
  'unseen',
  'active',
  'correct',
  'wrong',
  'revealed',
];
const RESULT_GRADES: readonly TabletAnswerGrade[] = ['correct', 'wrong', 'revealed'];
const RESULT_KEYS = [
  'wordId',
  'grade',
  'answeredAt',
  'confidence',
  'matched',
  'missing',
  'feedback',
] as const;
const STATE_KEYS = [
  'schemaVersion',
  'authenticated',
  'onboardingComplete',
  'selectedLibraryId',
  'selectedUnitId',
  'selectedGroupId',
  'sessionStartedAt',
  'gradeBand',
  'dailyGoal',
  'speechMode',
  'activeWordId',
  'lastCompletedWordId',
  'wordStates',
  'results',
  'levelComplete',
  'reportAcknowledged',
  'pendingSync',
  'sessionWordIds',
] as const;
const UTC_MILLISECOND_ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

interface PersistedDemoStateV2 {
  schemaVersion: 2;
  authenticated: boolean;
  onboardingComplete: boolean;
  selectedLibraryId: TabletLibraryId | null;
  selectedUnitId: string | null;
  selectedGroupId: string | null;
  sessionStartedAt: string | null;
  gradeBand: DemoState['gradeBand'];
  dailyGoal: DemoState['dailyGoal'];
  speechMode: 'offline';
  activeWordId: string | null;
  lastCompletedWordId: string | null;
  wordStates: Record<string, TabletWordState>;
  results: Record<string, TabletAnswerResult>;
  levelComplete: boolean;
  reportAcknowledged: boolean;
  pendingSync: number;
  sessionWordIds: string[];
}

export type DemoStateLoadStatus = 'empty' | 'loaded' | 'reset';

export interface DemoStateSnapshot {
  state: DemoState;
  status: DemoStateLoadStatus;
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

const hasExactKeys = (
  value: Record<string, unknown>,
  expectedKeys: readonly string[],
): boolean => {
  const keys = Object.keys(value);
  return keys.length === expectedKeys.length && keys.every((key) => expectedKeys.includes(key));
};

const isCanonicalTimestamp = (value: unknown): value is string => {
  if (typeof value !== 'string' || !UTC_MILLISECOND_ISO_PATTERN.test(value)) {
    return false;
  }

  const timestamp = new Date(value);
  return Number.isFinite(timestamp.getTime()) && timestamp.toISOString() === value;
};

const isStringArray = (value: unknown): value is string[] => (
  Array.isArray(value) && value.every((item) => typeof item === 'string')
);

const isSessionWordIds = (value: unknown): value is string[] => (
  isStringArray(value)
  && value.length > 0
  && value.length <= 30
  && new Set(value).size === value.length
  && value.every((wordId) => wordId.trim().length > 0)
);

const isTabletWordState = (value: unknown): value is TabletWordState => (
  typeof value === 'string' && WORD_STATES.some((state) => state === value)
);

const isResultGrade = (value: unknown): value is TabletAnswerGrade => (
  typeof value === 'string' && RESULT_GRADES.some((grade) => grade === value)
);

const isGradeBand = (value: unknown): value is DemoState['gradeBand'] => (
  typeof value === 'string' && GRADE_BANDS.some((gradeBand) => gradeBand === value)
);

const isDailyGoal = (value: unknown): value is DemoState['dailyGoal'] => (
  typeof value === 'number' && DAILY_GOALS.some((dailyGoal) => dailyGoal === value)
);

const isTabletLibraryId = (value: unknown): value is TabletLibraryId => (
  typeof value === 'string' && TABLET_LIBRARIES.some((library) => library.id === value)
);

const selectionIsValid = (value: Record<string, unknown>, wordIds: readonly string[]): boolean => {
  const allNull = value.selectedLibraryId === null
    && value.selectedUnitId === null
    && value.selectedGroupId === null;
  if (allNull) {
    return value.sessionStartedAt === null;
  }

  if (!isTabletLibraryId(value.selectedLibraryId)
    || typeof value.selectedUnitId !== 'string'
    || typeof value.selectedGroupId !== 'string'
    || value.onboardingComplete !== true) {
    return false;
  }
  const usesStaticFixture = wordIds.length === WORD_IDS.length
    && wordIds.every((wordId, index) => wordId === WORD_IDS[index]);
  return !usesStaticFixture || (
    value.selectedUnitId === GRADE8_UNIT1_GROUP1.unitId
    && value.selectedGroupId === GRADE8_UNIT1_GROUP1.id
  );
};

const normalizeResult = (
  value: unknown,
  expectedWordId: string,
  expectedGrade: TabletAnswerGrade,
): TabletAnswerResult | null => {
  if (!isRecord(value)
    || !hasExactKeys(value, RESULT_KEYS)
    || value.wordId !== expectedWordId
    || !isResultGrade(value.grade)
    || value.grade !== expectedGrade
    || !isCanonicalTimestamp(value.answeredAt)
    || typeof value.confidence !== 'number'
    || !Number.isFinite(value.confidence)
    || value.confidence < 0
    || value.confidence > 1
    || !isStringArray(value.matched)
    || !isStringArray(value.missing)
    || typeof value.feedback !== 'string'
    || value.feedback.trim().length === 0) {
    return null;
  }

  return {
    wordId: value.wordId,
    grade: value.grade,
    answeredAt: value.answeredAt,
    confidence: value.confidence,
    matched: [...value.matched],
    missing: [...value.missing],
    feedback: value.feedback,
  };
};

const normalizeState = (value: unknown): DemoState | null => {
  if (!isRecord(value) || !hasExactKeys(value, STATE_KEYS)) {
    return null;
  }

  const wordStates = value.wordStates;
  const results = value.results;
  const sessionWordIds = value.sessionWordIds;
  if (value.schemaVersion !== SCHEMA_VERSION
    || typeof value.authenticated !== 'boolean'
    || typeof value.onboardingComplete !== 'boolean'
    || !isSessionWordIds(sessionWordIds)
    || !selectionIsValid(value, sessionWordIds)
    || !(value.sessionStartedAt === null || isCanonicalTimestamp(value.sessionStartedAt))
    || !isGradeBand(value.gradeBand)
    || !isDailyGoal(value.dailyGoal)
    || value.speechMode !== 'offline'
    || !(value.activeWordId === null || typeof value.activeWordId === 'string')
    || !(value.lastCompletedWordId === null || typeof value.lastCompletedWordId === 'string')
    || !isRecord(wordStates)
    || !hasExactKeys(wordStates, sessionWordIds)
    || !isRecord(results)
    || typeof value.levelComplete !== 'boolean'
    || typeof value.reportAcknowledged !== 'boolean'
    || typeof value.pendingSync !== 'number'
    || !Number.isSafeInteger(value.pendingSync)
    || value.pendingSync < 0) {
    return null;
  }

  const orderedStates = sessionWordIds.map((wordId) => wordStates[wordId]);
  if (!orderedStates.every(isTabletWordState)) {
    return null;
  }

  let completedCount = 0;
  while (completedCount < orderedStates.length && isResultGrade(orderedStates[completedCount])) {
    completedCount += 1;
  }

  const complete = completedCount === sessionWordIds.length;
  const expectedActiveWordId = complete ? null : sessionWordIds[completedCount];
  const unfinishedStatesAreValid = complete
    ? true
    : orderedStates[completedCount] === 'active'
      && orderedStates.slice(completedCount + 1).every((state) => state === 'unseen');
  const expectedLastCompletedWordId = completedCount === 0 ? null : sessionWordIds[completedCount - 1];

  if (!unfinishedStatesAreValid
    || value.activeWordId !== expectedActiveWordId
    || value.lastCompletedWordId !== expectedLastCompletedWordId
    || value.levelComplete !== complete
    || (value.reportAcknowledged && !complete)) {
    return null;
  }

  const completedWordIds = sessionWordIds.slice(0, completedCount);
  if (!hasExactKeys(results, completedWordIds)
    || (completedCount > 0
      && (!isTabletLibraryId(value.selectedLibraryId)
        || !isCanonicalTimestamp(value.sessionStartedAt)))) {
    return null;
  }

  const normalizedResults: Record<string, TabletAnswerResult> = {};
  for (const [index, wordId] of completedWordIds.entries()) {
    const grade = orderedStates[index];
    if (!isResultGrade(grade)) {
      return null;
    }
    const result = normalizeResult(results[wordId], wordId, grade);
    if (!result) {
      return null;
    }
    normalizedResults[wordId] = result;
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    authenticated: value.authenticated,
    onboardingComplete: value.onboardingComplete,
    selectedLibraryId: value.selectedLibraryId as TabletLibraryId | null,
    selectedUnitId: value.selectedUnitId as string | null,
    selectedGroupId: value.selectedGroupId as string | null,
    sessionStartedAt: value.sessionStartedAt,
    gradeBand: value.gradeBand,
    dailyGoal: value.dailyGoal,
    speechMode: 'offline',
    activeWordId: value.activeWordId,
    lastCompletedWordId: value.lastCompletedWordId,
    wordStates: Object.fromEntries(
      sessionWordIds.map((wordId, index) => [wordId, orderedStates[index]]),
    ) as Record<string, TabletWordState>,
    results: normalizedResults,
    levelComplete: value.levelComplete,
    reportAcknowledged: value.reportAcknowledged,
    pendingSync: value.pendingSync,
    sessionWordIds: [...sessionWordIds],
  };
};

const safeAuthenticatedRecovery = (fallback: DemoState, authenticated: boolean): DemoState => {
  let state = demoReducer(fallback, { type: 'RESET' });
  if (!authenticated) {
    return state;
  }

  state = demoReducer(state, { type: 'AUTHENTICATE' });
  return demoReducer(state, { type: 'SELECT_LIBRARY', libraryId: 'grade8-s1' });
};

const parseStoredValue = (value: string): unknown => {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
};

export function loadDemoStateSnapshot(fallback: DemoState): DemoStateSnapshot {
  try {
    const storedV2 = localStorage.getItem(KEY);
    if (storedV2 !== null) {
      const parsedV2 = parseStoredValue(storedV2);
      const normalized = normalizeState(parsedV2);
      if (normalized) {
        return { state: normalized, status: 'loaded' };
      }

      const authenticated = isRecord(parsedV2) && parsedV2.authenticated === true;
      return { state: safeAuthenticatedRecovery(fallback, authenticated), status: 'reset' };
    }

    const storedLegacy = localStorage.getItem(LEGACY_KEY);
    if (storedLegacy === null) {
      return { state: fallback, status: 'empty' };
    }

    const legacy = parseStoredValue(storedLegacy);
    const authenticated = isRecord(legacy) && legacy.authenticated === true;
    return { state: safeAuthenticatedRecovery(fallback, authenticated), status: 'reset' };
  } catch {
    return { state: safeAuthenticatedRecovery(fallback, false), status: 'reset' };
  }
}

export function loadDemoState(fallback: DemoState): DemoState {
  return loadDemoStateSnapshot(fallback).state;
}

export function saveDemoState(state: DemoState): boolean {
  try {
    const sessionWordIds = state.sessionWordIds ?? WORD_IDS;
    const persisted: PersistedDemoStateV2 = {
      schemaVersion: SCHEMA_VERSION,
      authenticated: state.authenticated,
      onboardingComplete: state.onboardingComplete,
      selectedLibraryId: state.selectedLibraryId,
      selectedUnitId: state.selectedUnitId,
      selectedGroupId: state.selectedGroupId,
      sessionStartedAt: state.sessionStartedAt,
      gradeBand: state.gradeBand,
      dailyGoal: state.dailyGoal,
      speechMode: 'offline',
      activeWordId: state.activeWordId,
      lastCompletedWordId: state.lastCompletedWordId,
      wordStates: Object.fromEntries(
        sessionWordIds.map((wordId) => [wordId, state.wordStates[wordId]]),
      ) as Record<string, TabletWordState>,
      results: Object.fromEntries(
        sessionWordIds
          .filter((wordId) => Object.hasOwn(state.results, wordId))
          .map((wordId) => {
            const result = state.results[wordId];
            if (!result) {
              return [wordId, result];
            }
            return [wordId, {
              wordId: result.wordId,
              grade: result.grade,
              answeredAt: result.answeredAt,
              confidence: result.confidence,
              matched: [...result.matched],
              missing: [...result.missing],
              feedback: result.feedback,
            }];
          }),
      ) as Record<string, TabletAnswerResult>,
      levelComplete: state.levelComplete,
      reportAcknowledged: state.reportAcknowledged,
      pendingSync: state.pendingSync,
      sessionWordIds: [...sessionWordIds],
    };

    if (!normalizeState(persisted)) {
      return false;
    }

    localStorage.setItem(KEY, JSON.stringify(persisted));
    return true;
  } catch {
    return false;
  }
}

export function clearDemoState(): boolean {
  let success = true;

  try {
    localStorage.removeItem(KEY);
  } catch {
    success = false;
  }

  try {
    localStorage.removeItem(LEGACY_KEY);
  } catch {
    success = false;
  }

  return success;
}
