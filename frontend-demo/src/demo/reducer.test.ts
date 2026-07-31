import { describe, expect, it } from 'vitest';
import { CHALLENGE_WORDS } from './mockData';
import {
  createInitialState,
  demoReducer,
  selectVisibleWords,
  type DemoAction,
  type DemoState,
} from './reducer';

const CHALLENGE_SIZE = 10;
const PAGE_SIZE = 5;

const acceptedAnswer = (wordId: string): string => {
  const word = CHALLENGE_WORDS.find((candidate) => candidate.id === wordId);

  if (!word) {
    throw new Error(`Challenge word ${wordId} must exist.`);
  }

  return word.accepted[0] ?? word.definition;
};

const answerActiveWord = (state: DemoState, answer?: string): DemoState => {
  if (!state.activeWordId) {
    throw new Error('An active challenge word is required.');
  }

  return demoReducer(state, {
    type: 'ANSWER_WORD',
    wordId: state.activeWordId,
    answer: answer ?? acceptedAnswer(state.activeWordId),
  });
};

const answerWords = (count: number): DemoState => {
  let state = createInitialState();

  for (let index = 0; index < count; index += 1) {
    state = answerActiveWord(state);
  }

  return state;
};

describe('five-word challenge state machine', () => {
  it('starts with exactly three deterministic pending sync events', () => {
    const state = createInitialState();

    expect(state.pendingSync).toBe(3);
    expect(demoReducer(state, { type: 'RETRY_SYNC' }).pendingSync).toBe(0);
    expect(demoReducer(demoReducer(state, { type: 'RETRY_SYNC' }), { type: 'RETRY_SYNC' }).pendingSync).toBe(0);
  });

  it('starts with the first challenge word active and the remaining nine unseen', () => {
    const state = createInitialState();
    const challenge = CHALLENGE_WORDS.slice(0, CHALLENGE_SIZE);

    expect(state.activeWordId).toBe('w0001');
    expect(state.wordStates.w0001).toBe('active');
    expect(challenge.slice(1).map((word) => state.wordStates[word.id])).toEqual(
      Array(CHALLENGE_SIZE - 1).fill('unseen'),
    );
    expect(state.levelComplete).toBe(false);
  });

  it('returns exactly five words for both challenge pages', () => {
    const firstPage = createInitialState();
    const unlockedSecondPage = answerWords(PAGE_SIZE);
    const secondPage = demoReducer(unlockedSecondPage, { type: 'GO_TO_WORD_PAGE', page: 1 });

    expect(selectVisibleWords(firstPage)).toEqual(CHALLENGE_WORDS.slice(0, PAGE_SIZE));
    expect(selectVisibleWords(firstPage)).toHaveLength(PAGE_SIZE);
    expect(selectVisibleWords(secondPage)).toEqual(CHALLENGE_WORDS.slice(PAGE_SIZE, CHALLENGE_SIZE));
    expect(selectVisibleWords(secondPage)).toHaveLength(PAGE_SIZE);
  });

  it.each([
    ['correct', 'range', '范围', 'correct'],
    ['partial', 'range', '一片区域', 'partial'],
    ['wrong', 'range', '偏见', 'wrong'],
  ] as const)('records a %s result and advances to the next word', (_label, lemma, answer, grade) => {
    const firstWord = CHALLENGE_WORDS.find((word) => word.lemma === lemma);
    const secondWord = CHALLENGE_WORDS[1];

    if (!firstWord || !secondWord) {
      throw new Error('The first two challenge words must exist.');
    }

    const next = demoReducer(createInitialState(), {
      type: 'ANSWER_WORD',
      wordId: firstWord.id,
      answer,
    });

    expect(next.wordStates[firstWord.id]).toBe(grade);
    expect(next.results[firstWord.id]?.grade).toBe(grade);
    expect(next.activeWordId).toBe(secondWord.id);
    expect(next.wordStates[secondWord.id]).toBe('active');
  });

  it('does not mutate the prior state while recording an answer', () => {
    const initial = createInitialState();
    const next = answerActiveWord(initial);

    expect(next).not.toBe(initial);
    expect(initial.wordStates.w0001).toBe('active');
    expect(initial.results).toEqual({});
  });

  it('reveals only the active word and advances to the next word', () => {
    const initial = createInitialState();
    const firstWordId = initial.activeWordId;

    if (!firstWordId) {
      throw new Error('The first challenge word must be active.');
    }

    const next = demoReducer(initial, { type: 'REVEAL_WORD', wordId: firstWordId });

    expect(next.wordStates[firstWordId]).toBe('revealed');
    expect(next.results[firstWordId]?.grade).toBe('revealed');
    expect(next.activeWordId).toBe(CHALLENGE_WORDS[1]?.id);
  });

  it('keeps the second page locked until the first five words are complete', () => {
    const initial = createInitialState();
    const locked = demoReducer(initial, { type: 'GO_TO_WORD_PAGE', page: 1 });
    const fourAnswers = answerWords(PAGE_SIZE - 1);
    const stillLocked = demoReducer(fourAnswers, { type: 'GO_TO_WORD_PAGE', page: 1 });
    const fiveAnswers = answerWords(PAGE_SIZE);
    const unlocked = demoReducer(fiveAnswers, { type: 'GO_TO_WORD_PAGE', page: 1 });

    expect(locked).toBe(initial);
    expect(stillLocked).toBe(fourAnswers);
    expect(unlocked.wordPage).toBe(1);
  });

  it('completes the level only after all ten words are complete', () => {
    const nineAnswers = answerWords(CHALLENGE_SIZE - 1);
    const tenAnswers = answerActiveWord(nineAnswers);

    expect(nineAnswers.levelComplete).toBe(false);
    expect(nineAnswers.activeWordId).toBe(CHALLENGE_WORDS[CHALLENGE_SIZE - 1]?.id);
    expect(tenAnswers.levelComplete).toBe(true);
    expect(tenAnswers.activeWordId).toBeNull();
    expect(Object.keys(tenAnswers.results)).toHaveLength(CHALLENGE_SIZE);
  });

  it('ignores answers for non-active and already completed words', () => {
    const initial = createInitialState();
    const inactiveWord = CHALLENGE_WORDS[1];

    if (!inactiveWord) {
      throw new Error('A second challenge word must exist.');
    }

    const ignoredInactive = demoReducer(initial, {
      type: 'ANSWER_WORD',
      wordId: inactiveWord.id,
      answer: acceptedAnswer(inactiveWord.id),
    });
    const answeredFirst = answerActiveWord(initial);
    const ignoredCompleted = demoReducer(answeredFirst, {
      type: 'ANSWER_WORD',
      wordId: 'w0001',
      answer: '偏见',
    });

    expect(ignoredInactive).toBe(initial);
    expect(ignoredCompleted).toBe(answeredFirst);
    expect(ignoredCompleted.wordStates.w0001).toBe('correct');
  });

  it('ignores reveal requests for a non-active word', () => {
    const initial = createInitialState();
    const inactiveWordId = CHALLENGE_WORDS[1]?.id;

    if (!inactiveWordId) {
      throw new Error('A second challenge word must exist.');
    }

    expect(demoReducer(initial, { type: 'REVEAL_WORD', wordId: inactiveWordId })).toBe(initial);
  });

  it('supports authentication, onboarding preferences, sync retry, and reset actions', () => {
    let state = demoReducer(createInitialState(), { type: 'AUTHENTICATE' });
    state = demoReducer(state, { type: 'SET_GRADE_BAND', gradeBand: '初中' });
    state = demoReducer(state, { type: 'SET_DAILY_GOAL', dailyGoal: 20 });
    state = demoReducer(state, { type: 'SET_SPEECH_MODE', speechMode: 'offline' });
    state = demoReducer(state, { type: 'COMPLETE_ONBOARDING' });
    state = demoReducer(state, { type: 'RETRY_SYNC' });
    state = demoReducer(state, { type: 'QUEUE_SYNC_EVENT' });
    state = demoReducer(state, { type: 'QUEUE_SYNC_EVENT' });

    expect(state).toMatchObject({
      authenticated: true,
      onboardingComplete: true,
      gradeBand: '初中',
      dailyGoal: 20,
      speechMode: 'offline',
      pendingSync: 2,
    });

    state = demoReducer(state, { type: 'RETRY_SYNC' });
    expect(state.pendingSync).toBe(0);
    expect(demoReducer(state, { type: 'RESET' })).toEqual(createInitialState());
  });

  it('signs out without discarding local learning preferences or progress', () => {
    let state = demoReducer(createInitialState(), { type: 'AUTHENTICATE' });
    state = demoReducer(state, { type: 'SET_GRADE_BAND', gradeBand: '初中' });
    state = demoReducer(state, { type: 'SET_DAILY_GOAL', dailyGoal: 20 });
    state = demoReducer(state, { type: 'COMPLETE_ONBOARDING' });
    state = answerActiveWord(state);

    const signedOut = demoReducer(state, { type: 'SIGN_OUT' } as DemoAction);

    expect(signedOut).toEqual({ ...state, authenticated: false });
    expect(signedOut.onboardingComplete).toBe(true);
    expect(signedOut.gradeBand).toBe('初中');
    expect(signedOut.dailyGoal).toBe(20);
    expect(signedOut.results).toEqual(state.results);
  });

  it.each([
    { type: 'SET_GRADE_BAND', gradeBand: '大学' },
    { type: 'SET_DAILY_GOAL', dailyGoal: 25 },
    { type: 'SET_SPEECH_MODE', speechMode: 'unknown' },
  ])('ignores unsupported preference action $type', (action) => {
    const initial = createInitialState();

    expect(demoReducer(initial, action as DemoAction)).toBe(initial);
  });

  it('caps pending sync events at the largest safe integer', () => {
    const saturated = { ...createInitialState(), pendingSync: Number.MAX_SAFE_INTEGER };

    const next = demoReducer(saturated, { type: 'QUEUE_SYNC_EVENT' });

    expect(next).toBe(saturated);
    expect(next.pendingSync).toBe(Number.MAX_SAFE_INTEGER);
  });
});
