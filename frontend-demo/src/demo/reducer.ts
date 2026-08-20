import {
  GRADE8_UNIT1_GROUP1,
  TABLET_GROUP_WORDS,
  TABLET_LIBRARIES,
} from './tabletLibrary';
import { scoreTabletAnswer } from './scoring';
import type {
  ChallengeWord,
  LibrarySession,
  TabletAnswerGrade,
  TabletAnswerResult,
  TabletLibraryId,
} from './types';

export const GRADE_BANDS = ['小学', '初中', '高中'] as const;
export const DAILY_GOALS = [10, 15, 20, 30] as const;
export const SPEECH_MODES = ['offline'] as const;

export type GradeBand = (typeof GRADE_BANDS)[number];
export type DailyGoal = (typeof DAILY_GOALS)[number];
export type SpeechMode = (typeof SPEECH_MODES)[number];
export type TabletWordState = 'unseen' | 'active' | TabletAnswerGrade;

export interface DemoState {
  schemaVersion: 2;
  authenticated: boolean;
  onboardingComplete: boolean;
  selectedLibraryId: TabletLibraryId | null;
  selectedUnitId: string | null;
  selectedGroupId: string | null;
  sessionStartedAt: string | null;
  gradeBand: GradeBand;
  dailyGoal: DailyGoal;
  speechMode: SpeechMode;
  activeWordId: string | null;
  lastCompletedWordId: string | null;
  wordStates: Record<string, TabletWordState>;
  results: Record<string, TabletAnswerResult>;
  levelComplete: boolean;
  reportAcknowledged: boolean;
  pendingSync: number;
  sessionWordIds?: string[];
}

export type DemoAction =
  | { type: 'AUTHENTICATE' }
  | { type: 'SIGN_OUT' }
  | { type: 'COMPLETE_ONBOARDING' }
  | { type: 'SELECT_LIBRARY'; libraryId: TabletLibraryId; session?: LibrarySession }
  | { type: 'SELECT_GROUP'; libraryId: TabletLibraryId; session: LibrarySession }
  | { type: 'START_GROUP'; startedAt: string }
  | { type: 'SET_GRADE_BAND'; gradeBand: GradeBand }
  | { type: 'SET_DAILY_GOAL'; dailyGoal: DailyGoal }
  | {
    type: 'ANSWER_WORD';
    wordId: string;
    word?: ChallengeWord;
    answer: string;
    answeredAt: string;
  }
  | {
    type: 'REVEAL_WORD';
    wordId: string;
    word?: ChallengeWord;
    answeredAt: string;
  }
  | { type: 'ACKNOWLEDGE_REPORT' }
  | { type: 'QUEUE_SYNC_EVENT' }
  | { type: 'RETRY_SYNC' }
  | { type: 'RESET' };

const UTC_MILLISECOND_ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const isValidTimestamp = (value: unknown): value is string => {
  if (typeof value !== 'string' || !UTC_MILLISECOND_ISO_PATTERN.test(value)) {
    return false;
  }

  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
};

const hasValidGroupSelection = (state: DemoState): boolean => {
  if (!TABLET_LIBRARIES.some((library) => library.id === state.selectedLibraryId)
    || typeof state.selectedUnitId !== 'string'
    || typeof state.selectedGroupId !== 'string'
    || (state.sessionWordIds ?? GRADE8_UNIT1_GROUP1.wordIds).length === 0) {
    return false;
  }
  if (state.selectedLibraryId === 'grade8-s1'
    || state.selectedLibraryId === 'core-seed-500'
    || state.selectedLibraryId === 'school-extension') {
    return state.selectedUnitId === GRADE8_UNIT1_GROUP1.unitId
      && state.selectedGroupId === GRADE8_UNIT1_GROUP1.id;
  }
  return true;
};

const isTabletAnswerResult = (value: TabletAnswerResult, wordIds: readonly string[]): boolean => (
  wordIds.includes(value.wordId)
  && ['correct', 'wrong', 'revealed'].some((grade) => grade === value.grade)
  && isValidTimestamp(value.answeredAt)
  && Number.isFinite(value.confidence)
  && value.confidence >= 0
  && value.confidence <= 1
  && Array.isArray(value.matched)
  && value.matched.every((item) => typeof item === 'string')
  && Array.isArray(value.missing)
  && value.missing.every((item) => typeof item === 'string')
  && typeof value.feedback === 'string'
  && value.feedback.trim().length > 0
);

const completeActiveWord = (
  state: DemoState,
  result: TabletAnswerResult,
): DemoState => {
  const wordIds = state.sessionWordIds ?? GRADE8_UNIT1_GROUP1.wordIds;
  if (!hasValidGroupSelection(state)
    || !isValidTimestamp(state.sessionStartedAt)
    || state.activeWordId !== result.wordId
    || state.wordStates[result.wordId] !== 'active'
    || Object.hasOwn(state.results, result.wordId)
    || !isTabletAnswerResult(result, wordIds)) {
    return state;
  }

  const currentIndex = wordIds.indexOf(result.wordId);
  if (currentIndex < 0) {
    return state;
  }

  const nextWordId = wordIds[currentIndex + 1];
  const wordStates: Record<string, TabletWordState> = {
    ...state.wordStates,
    [result.wordId]: result.grade,
  };

  if (nextWordId) {
    wordStates[nextWordId] = 'active';
  }

  return {
    ...state,
    activeWordId: nextWordId ?? null,
    lastCompletedWordId: result.wordId,
    wordStates,
    results: {
      ...state.results,
      [result.wordId]: result,
    },
    levelComplete: !nextWordId,
    reportAcknowledged: false,
  };
};

export function createInitialState(): DemoState {
  const wordStates = Object.fromEntries(
    TABLET_GROUP_WORDS.map((word, index) => [word.id, index === 0 ? 'active' : 'unseen']),
  ) as Record<string, TabletWordState>;

  return {
    schemaVersion: 2,
    authenticated: false,
    onboardingComplete: false,
    selectedLibraryId: null,
    selectedUnitId: null,
    selectedGroupId: null,
    sessionStartedAt: null,
    gradeBand: '初中',
    dailyGoal: 30,
    speechMode: 'offline',
    activeWordId: TABLET_GROUP_WORDS[0]?.id ?? null,
    lastCompletedWordId: null,
    wordStates,
    results: {},
    levelComplete: false,
    reportAcknowledged: false,
    pendingSync: 3,
    sessionWordIds: TABLET_GROUP_WORDS.map((word) => word.id),
  };
}

export function selectWordWindow(
  state: DemoState,
  words: readonly ChallengeWord[] = TABLET_GROUP_WORDS,
): readonly [ChallengeWord | undefined, ChallengeWord | undefined, ChallengeWord | undefined] {
  if (!state.activeWordId) {
    return [undefined, undefined, undefined];
  }

  const currentIndex = words.findIndex((word) => word.id === state.activeWordId);
  if (currentIndex < 0) {
    return [undefined, undefined, undefined];
  }

  return [
    words[currentIndex - 1],
    words[currentIndex],
    words[currentIndex + 1],
  ];
}

export function demoReducer(state: DemoState, action: DemoAction): DemoState {
  switch (action.type) {
    case 'AUTHENTICATE':
      return state.authenticated ? state : { ...state, authenticated: true };
    case 'SIGN_OUT':
      return state.authenticated ? { ...state, authenticated: false } : state;
    case 'COMPLETE_ONBOARDING':
      return state.onboardingComplete ? state : { ...state, onboardingComplete: true };
    case 'SELECT_LIBRARY':
    case 'SELECT_GROUP': {
      const library = TABLET_LIBRARIES.find((candidate) => candidate.id === action.libraryId);
      if (!library) {
        return state;
      }

      const session = action.session;
      const unitId = session?.unit.id ?? GRADE8_UNIT1_GROUP1.unitId;
      const groupId = session?.group.id ?? GRADE8_UNIT1_GROUP1.id;
      const words = session?.words ?? TABLET_GROUP_WORDS;
      const wordIds = words.map((word) => word.id);
      if (state.selectedLibraryId === library.id
        && state.selectedUnitId === unitId
        && state.selectedGroupId === groupId
        && state.onboardingComplete
        && !state.reportAcknowledged) {
        return state;
      }

      const sameSession = state.selectedLibraryId === library.id
        && state.selectedUnitId === unitId
        && state.selectedGroupId === groupId;
      const wordStates = sameSession
        ? state.wordStates
        : Object.fromEntries(wordIds.map((wordId, index) => [wordId, index === 0 ? 'active' : 'unseen'])) as Record<string, TabletWordState>;

      return {
        ...state,
        selectedLibraryId: library.id,
        selectedUnitId: unitId,
        selectedGroupId: groupId,
        onboardingComplete: true,
        sessionStartedAt: sameSession ? state.sessionStartedAt : null,
        activeWordId: sameSession ? state.activeWordId : wordIds[0] ?? null,
        lastCompletedWordId: sameSession ? state.lastCompletedWordId : null,
        wordStates,
        results: sameSession ? state.results : {},
        levelComplete: sameSession ? state.levelComplete : false,
        reportAcknowledged: false,
        sessionWordIds: wordIds,
      };
    }
    case 'START_GROUP':
      if (!hasValidGroupSelection(state)
        || state.levelComplete
        || state.sessionStartedAt !== null
        || !isValidTimestamp(action.startedAt)) {
        return state;
      }
      return { ...state, sessionStartedAt: action.startedAt, reportAcknowledged: false };
    case 'SET_GRADE_BAND':
      return !GRADE_BANDS.some((gradeBand) => gradeBand === action.gradeBand)
        || action.gradeBand === state.gradeBand
        ? state
        : { ...state, gradeBand: action.gradeBand };
    case 'SET_DAILY_GOAL':
      return !DAILY_GOALS.some((dailyGoal) => dailyGoal === action.dailyGoal)
        || action.dailyGoal === state.dailyGoal
        ? state
        : { ...state, dailyGoal: action.dailyGoal };
    case 'ANSWER_WORD': {
      if (!hasValidGroupSelection(state)
        || !isValidTimestamp(state.sessionStartedAt)
        || !isValidTimestamp(action.answeredAt)
        || state.activeWordId !== action.wordId
        || state.wordStates[action.wordId] !== 'active') {
        return state;
      }

      const word = action.word?.id === action.wordId
        ? action.word
        : TABLET_GROUP_WORDS.find((candidate) => candidate.id === action.wordId);
      if (!word) {
        return state;
      }

      return completeActiveWord(state, {
        ...scoreTabletAnswer(word, action.answer),
        wordId: word.id,
        answeredAt: action.answeredAt,
      });
    }
    case 'REVEAL_WORD': {
      if (!hasValidGroupSelection(state)
        || !isValidTimestamp(state.sessionStartedAt)
        || !isValidTimestamp(action.answeredAt)
        || state.activeWordId !== action.wordId
        || state.wordStates[action.wordId] !== 'active') {
        return state;
      }

      const word = action.word?.id === action.wordId
        ? action.word
        : TABLET_GROUP_WORDS.find((candidate) => candidate.id === action.wordId);
      if (!word) {
        return state;
      }

      return completeActiveWord(state, {
        wordId: word.id,
        grade: 'revealed',
        answeredAt: action.answeredAt,
        confidence: 1,
        matched: [],
        missing: [word.definition],
        feedback: '已查看答案，下一次请独立作答。',
      });
    }
    case 'ACKNOWLEDGE_REPORT':
      return !state.levelComplete || state.reportAcknowledged
        ? state
        : { ...state, reportAcknowledged: true };
    case 'QUEUE_SYNC_EVENT':
      return state.pendingSync >= Number.MAX_SAFE_INTEGER
        ? state
        : { ...state, pendingSync: state.pendingSync + 1 };
    case 'RETRY_SYNC':
      return state.pendingSync === 0 ? state : { ...state, pendingSync: 0 };
    case 'RESET':
      return createInitialState();
    default:
      return state;
  }
}
