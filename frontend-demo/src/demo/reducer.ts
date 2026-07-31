import { CHALLENGE_WORDS } from './mockData';
import { scoreAnswer } from './scoring';
import type { ChallengeWord, ScoreResult, WordState } from './types';

const PAGE_SIZE = 5;
const LEVEL_SIZE = 10;
const LEVEL_WORDS = CHALLENGE_WORDS.slice(0, LEVEL_SIZE);

export const GRADE_BANDS = ['小学', '初中', '高中'] as const;
export const DAILY_GOALS = [10, 15, 20, 30] as const;
export const SPEECH_MODES = ['hybrid', 'online', 'offline'] as const;

export type GradeBand = (typeof GRADE_BANDS)[number];
export type DailyGoal = (typeof DAILY_GOALS)[number];
export type SpeechMode = (typeof SPEECH_MODES)[number];

export interface DemoState {
  authenticated: boolean;
  onboardingComplete: boolean;
  gradeBand: GradeBand | null;
  dailyGoal: DailyGoal;
  speechMode: SpeechMode;
  wordPage: 0 | 1;
  activeWordId: string | null;
  wordStates: Record<string, WordState>;
  results: Record<string, ScoreResult>;
  levelComplete: boolean;
  pendingSync: number;
}

export type DemoAction =
  | { type: 'AUTHENTICATE' }
  | { type: 'SIGN_OUT' }
  | { type: 'COMPLETE_ONBOARDING' }
  | { type: 'SET_GRADE_BAND'; gradeBand: GradeBand }
  | { type: 'SET_DAILY_GOAL'; dailyGoal: DailyGoal }
  | { type: 'SET_SPEECH_MODE'; speechMode: SpeechMode }
  | { type: 'GO_TO_WORD_PAGE'; page: 0 | 1 }
  | { type: 'ANSWER_WORD'; wordId: string; answer: string }
  | { type: 'REVEAL_WORD'; wordId: string }
  | { type: 'QUEUE_SYNC_EVENT' }
  | { type: 'RETRY_SYNC' }
  | { type: 'RESET' };

const isCompleted = (state: WordState): boolean => state !== 'unseen' && state !== 'active';

const firstPageComplete = (state: DemoState): boolean => LEVEL_WORDS
  .slice(0, PAGE_SIZE)
  .every((word) => isCompleted(state.wordStates[word.id] ?? 'unseen'));

const completeActiveWord = (
  state: DemoState,
  wordId: string,
  result: ScoreResult,
): DemoState => {
  if (state.activeWordId !== wordId || state.wordStates[wordId] !== 'active') {
    return state;
  }

  const currentIndex = LEVEL_WORDS.findIndex((word) => word.id === wordId);
  if (currentIndex < 0) {
    return state;
  }

  const nextWord = LEVEL_WORDS[currentIndex + 1];
  const wordStates: Record<string, WordState> = {
    ...state.wordStates,
    [wordId]: result.grade,
  };

  if (nextWord) {
    wordStates[nextWord.id] = 'active';
  }

  return {
    ...state,
    activeWordId: nextWord?.id ?? null,
    wordStates,
    results: {
      ...state.results,
      [wordId]: result,
    },
    levelComplete: !nextWord,
  };
};

export function createInitialState(): DemoState {
  const wordStates = Object.fromEntries(
    LEVEL_WORDS.map((word, index) => [word.id, index === 0 ? 'active' : 'unseen']),
  ) as Record<string, WordState>;

  return {
    authenticated: false,
    onboardingComplete: false,
    gradeBand: null,
    dailyGoal: 10,
    speechMode: 'hybrid',
    wordPage: 0,
    activeWordId: LEVEL_WORDS[0]?.id ?? null,
    wordStates,
    results: {},
    levelComplete: false,
    pendingSync: 3,
  };
}

export function selectVisibleWords(state: DemoState): ChallengeWord[] {
  const start = state.wordPage * PAGE_SIZE;
  return LEVEL_WORDS.slice(start, start + PAGE_SIZE);
}

export function demoReducer(state: DemoState, action: DemoAction): DemoState {
  switch (action.type) {
    case 'AUTHENTICATE':
      return state.authenticated ? state : { ...state, authenticated: true };
    case 'SIGN_OUT':
      return state.authenticated ? { ...state, authenticated: false } : state;
    case 'COMPLETE_ONBOARDING':
      return state.onboardingComplete ? state : { ...state, onboardingComplete: true };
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
      return !SPEECH_MODES.some((speechMode) => speechMode === action.speechMode)
        || action.speechMode === state.speechMode
        ? state
        : { ...state, speechMode: action.speechMode };
    case 'GO_TO_WORD_PAGE':
      if (action.page === state.wordPage || (action.page === 1 && !firstPageComplete(state))) {
        return state;
      }
      return { ...state, wordPage: action.page };
    case 'ANSWER_WORD': {
      const word = LEVEL_WORDS.find((candidate) => candidate.id === action.wordId);
      if (!word || state.activeWordId !== action.wordId || state.wordStates[action.wordId] !== 'active') {
        return state;
      }
      return completeActiveWord(state, action.wordId, scoreAnswer(word, action.answer));
    }
    case 'REVEAL_WORD': {
      const word = LEVEL_WORDS.find((candidate) => candidate.id === action.wordId);
      if (!word || state.activeWordId !== action.wordId || state.wordStates[action.wordId] !== 'active') {
        return state;
      }
      return completeActiveWord(state, action.wordId, scoreAnswer(word, '', true));
    }
    case 'QUEUE_SYNC_EVENT':
      return state.pendingSync >= Number.MAX_SAFE_INTEGER
        ? state
        : { ...state, pendingSync: state.pendingSync + 1 };
    case 'RETRY_SYNC':
      return state.pendingSync === 0 ? state : { ...state, pendingSync: 0 };
    case 'RESET':
      return createInitialState();
  }
}
