import {
  GRADE8_UNIT1_GROUP1,
  TABLET_GROUP_WORDS,
  TABLET_LIBRARIES,
} from './tabletLibrary';
import { scoreTabletAnswer } from './scoring';
import type {
  ChallengeWord,
  TabletAnswerGrade,
  TabletAnswerResult,
  TabletLibraryId,
} from './types';

const LEGACY_PAGE_SIZE = 5;
const LEGACY_PAGE_WORDS = TABLET_GROUP_WORDS.slice(0, 10);

export const GRADE_BANDS = ['小学', '初中', '高中'] as const;
export const DAILY_GOALS = [10, 15, 20, 30] as const;
export const TABLET_SPEECH_MODES = ['offline'] as const;
/** @deprecated Removed with the legacy challenge UI in Task 6. */
export const SPEECH_MODES = ['hybrid', 'online', 'offline'] as const;

export type GradeBand = (typeof GRADE_BANDS)[number];
export type DailyGoal = (typeof DAILY_GOALS)[number];
/** @deprecated Hybrid and online remain type-visible only until the legacy UI is replaced in Task 6. */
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
  pendingSync: number;
  /** @deprecated Removed with tablet ChallengeScreen in Task 7 */
  wordPage: 0 | 1;
}

export type DemoAction =
  | { type: 'AUTHENTICATE' }
  | { type: 'SIGN_OUT' }
  | { type: 'COMPLETE_ONBOARDING' }
  | { type: 'SELECT_LIBRARY'; libraryId: TabletLibraryId }
  | { type: 'START_GROUP'; startedAt: string }
  | { type: 'SET_GRADE_BAND'; gradeBand: GradeBand }
  | { type: 'SET_DAILY_GOAL'; dailyGoal: DailyGoal }
  | { type: 'SET_SPEECH_MODE'; speechMode: SpeechMode }
  /** @deprecated Removed with tablet ChallengeScreen in Task 7 */
  | { type: 'GO_TO_WORD_PAGE'; page: 0 | 1 }
  | {
    type: 'ANSWER_WORD';
    wordId: string;
    answer: string;
    /** @deprecated Optional only until legacy ChallengeScreen is removed in Task 7. */
    answeredAt?: string;
  }
  | {
    type: 'REVEAL_WORD';
    wordId: string;
    /** @deprecated Optional only until legacy ChallengeScreen is removed in Task 7. */
    answeredAt?: string;
  }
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

const hasValidGroupSelection = (state: DemoState): boolean => (
  TABLET_LIBRARIES.some((library) => library.id === state.selectedLibraryId)
  && state.selectedUnitId === GRADE8_UNIT1_GROUP1.unitId
  && state.selectedGroupId === GRADE8_UNIT1_GROUP1.id
);

const isCompleted = (state: TabletWordState): boolean => state !== 'unseen' && state !== 'active';

const firstLegacyPageComplete = (state: DemoState): boolean => LEGACY_PAGE_WORDS
  .slice(0, LEGACY_PAGE_SIZE)
  .every((word) => isCompleted(state.wordStates[word.id] ?? 'unseen'));

const isTabletAnswerResult = (value: TabletAnswerResult): boolean => (
  TABLET_GROUP_WORDS.some((word) => word.id === value.wordId)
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
  if (!hasValidGroupSelection(state)
    || !isValidTimestamp(state.sessionStartedAt)
    || state.activeWordId !== result.wordId
    || state.wordStates[result.wordId] !== 'active'
    || Object.hasOwn(state.results, result.wordId)
    || !isTabletAnswerResult(result)) {
    return state;
  }

  const currentIndex = GRADE8_UNIT1_GROUP1.wordIds.indexOf(result.wordId);
  if (currentIndex < 0 || TABLET_GROUP_WORDS[currentIndex]?.id !== result.wordId) {
    return state;
  }

  const nextWord = TABLET_GROUP_WORDS[currentIndex + 1];
  const wordStates: Record<string, TabletWordState> = {
    ...state.wordStates,
    [result.wordId]: result.grade,
  };

  if (nextWord) {
    wordStates[nextWord.id] = 'active';
  }

  return {
    ...state,
    activeWordId: nextWord?.id ?? null,
    lastCompletedWordId: result.wordId,
    wordStates,
    results: {
      ...state.results,
      [result.wordId]: result,
    },
    levelComplete: !nextWord,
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
    pendingSync: 3,
    wordPage: 0,
  };
}

/** @deprecated Removed with tablet ChallengeScreen in Task 7 */
export function selectVisibleWords(state: DemoState): ChallengeWord[] {
  const start = state.wordPage * LEGACY_PAGE_SIZE;
  return LEGACY_PAGE_WORDS.slice(start, start + LEGACY_PAGE_SIZE);
}

export function selectWordWindow(
  state: DemoState,
): readonly [ChallengeWord | undefined, ChallengeWord | undefined, ChallengeWord | undefined] {
  if (!state.activeWordId) {
    return [undefined, undefined, undefined];
  }

  const currentIndex = TABLET_GROUP_WORDS.findIndex((word) => word.id === state.activeWordId);
  if (currentIndex < 0) {
    return [undefined, undefined, undefined];
  }

  return [
    TABLET_GROUP_WORDS[currentIndex - 1],
    TABLET_GROUP_WORDS[currentIndex],
    TABLET_GROUP_WORDS[currentIndex + 1],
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
    case 'SELECT_LIBRARY': {
      const library = TABLET_LIBRARIES.find((candidate) => candidate.id === action.libraryId);
      if (!library) {
        return state;
      }

      if (state.selectedLibraryId === library.id
        && state.selectedUnitId === GRADE8_UNIT1_GROUP1.unitId
        && state.selectedGroupId === GRADE8_UNIT1_GROUP1.id
        && state.onboardingComplete) {
        return state;
      }

      return {
        ...state,
        selectedLibraryId: library.id,
        selectedUnitId: GRADE8_UNIT1_GROUP1.unitId,
        selectedGroupId: GRADE8_UNIT1_GROUP1.id,
        onboardingComplete: true,
      };
    }
    case 'START_GROUP':
      if (!hasValidGroupSelection(state)
        || state.sessionStartedAt !== null
        || !isValidTimestamp(action.startedAt)) {
        return state;
      }
      return { ...state, sessionStartedAt: action.startedAt };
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
    case 'SET_SPEECH_MODE':
      return !TABLET_SPEECH_MODES.some((speechMode) => speechMode === action.speechMode)
        || action.speechMode === state.speechMode
        ? state
        : { ...state, speechMode: action.speechMode };
    case 'GO_TO_WORD_PAGE':
      if (action.page === state.wordPage
        || (action.page === 1 && !firstLegacyPageComplete(state))) {
        return state;
      }
      return { ...state, wordPage: action.page };
    case 'ANSWER_WORD': {
      if (!hasValidGroupSelection(state)
        || !isValidTimestamp(state.sessionStartedAt)
        || !isValidTimestamp(action.answeredAt)
        || state.activeWordId !== action.wordId
        || state.wordStates[action.wordId] !== 'active') {
        return state;
      }

      const word = TABLET_GROUP_WORDS.find((candidate) => candidate.id === action.wordId);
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

      const word = TABLET_GROUP_WORDS.find((candidate) => candidate.id === action.wordId);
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
