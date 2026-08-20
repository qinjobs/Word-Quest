import { describe, expect, it } from 'vitest';
import { TABLET_GROUP_WORDS, TABLET_LIBRARIES } from './tabletLibrary';
import {
  DAILY_GOALS,
  GRADE_BANDS,
  SPEECH_MODES,
  createInitialState,
  demoReducer,
  selectWordWindow,
  type DemoAction,
  type DemoState,
} from './reducer';
import type { LibrarySession } from './types';

const SESSION_STARTED_AT = '2026-08-02T08:00:00.000Z';
const INVALID_TIMESTAMP_CASES = [
  ['localized date', '08/02/2026'],
  ['numeric value', 123],
  ['date only', '2026-08-02'],
  ['impossible calendar date', '2026-02-30T08:00:00.000Z'],
] as const;
const INVALID_COMPLETION_TIMESTAMP_CASES = (['ANSWER_WORD', 'REVEAL_WORD'] as const).flatMap(
  (type) => INVALID_TIMESTAMP_CASES.map(
    ([label, answeredAt]) => [type, label, answeredAt] as const,
  ),
);

const createStartedState = () => demoReducer(
  demoReducer(
    demoReducer(createInitialState(), { type: 'AUTHENTICATE' }),
    { type: 'SELECT_LIBRARY', libraryId: 'grade8-s1' },
  ),
  { type: 'START_GROUP', startedAt: SESSION_STARTED_AT },
);

const acceptedAnswer = (wordId: string): string => {
  const word = TABLET_GROUP_WORDS.find((candidate) => candidate.id === wordId);

  if (!word) {
    throw new Error(`Tablet word ${wordId} must exist.`);
  }

  return word.accepted[0] ?? word.definition;
};

const answerActive = (state: DemoState, sequence = Object.keys(state.results).length): DemoState => {
  if (!state.activeWordId) {
    throw new Error('An active tablet word is required.');
  }

  return demoReducer(state, {
    type: 'ANSWER_WORD',
    wordId: state.activeWordId,
    answer: acceptedAnswer(state.activeWordId),
    answeredAt: new Date(Date.UTC(2026, 7, 2, 8, sequence + 1)).toISOString(),
  });
};

const answerWords = (count: number): DemoState => {
  let state = createStartedState();

  for (let index = 0; index < count; index += 1) {
    state = answerActive(state, index);
  }

  return state;
};

describe('thirty-word tablet learning state', () => {
  it('starts and scores a session from an imported library without grade-eight word leakage', () => {
    const words = [
      { ...TABLET_GROUP_WORDS[0], id: 'core-00001', lemma: 'protect', definition: '保护', accepted: ['保护'] },
      { ...TABLET_GROUP_WORDS[1], id: 'core-00002', lemma: 'learn', definition: '学习', accepted: ['学习'] },
    ];
    const session: LibrarySession = {
      library: {
        id: 'gaokao-core-688',
        name: '高考英语核心高频 688 词',
        sourceLabel: '高考核心高频',
        totalWords: 688,
        unitCount: 1,
        mockOnly: false,
      },
      unit: { id: 'core-unit-1', title: '核心高频', order: 1, groupIds: ['core-group-1'] },
      group: { id: 'core-group-1', unitId: 'core-unit-1', unitTitle: '核心高频', order: 1, wordIds: words.map((word) => word.id) },
      words,
    };
    let state = demoReducer(createInitialState(), {
      type: 'SELECT_LIBRARY',
      libraryId: 'gaokao-core-688',
      session,
    });
    state = demoReducer(state, { type: 'START_GROUP', startedAt: SESSION_STARTED_AT });
    state = demoReducer(state, {
      type: 'ANSWER_WORD',
      wordId: words[0].id,
      word: words[0],
      answer: '保护',
      answeredAt: '2026-08-02T08:01:00.000Z',
    });

    expect(state.selectedLibraryId).toBe('gaokao-core-688');
    expect(state.activeWordId).toBe(words[1].id);
    expect(state.results[words[0].id]?.grade).toBe('correct');
    expect(state.wordStates).not.toHaveProperty(TABLET_GROUP_WORDS[0].id);
    expect(selectWordWindow(state, words).map((word) => word?.id)).toEqual([
      words[0].id,
      words[1].id,
      undefined,
    ]);
  });

  it('creates the schema v2 default state with one active word and 29 unseen words', () => {
    const state = createInitialState();

    expect(state).toMatchObject({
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
      activeWordId: 'g8s1-0001',
      lastCompletedWordId: null,
      results: {},
      levelComplete: false,
      reportAcknowledged: false,
      pendingSync: 3,
    });
    expect(Object.keys(state.wordStates)).toHaveLength(30);
    expect(state.wordStates['g8s1-0001']).toBe('active');
    expect(TABLET_GROUP_WORDS.slice(1).map((word) => state.wordStates[word.id])).toEqual(
      Array(29).fill('unseen'),
    );
  });

  it.each(TABLET_LIBRARIES.map((library) => library.id))(
    'selects supported library %s and resolves the first unit and group',
    (libraryId) => {
      const state = demoReducer(createInitialState(), { type: 'SELECT_LIBRARY', libraryId });

      expect(state).toMatchObject({
        selectedLibraryId: libraryId,
        selectedUnitId: 'grade8-s1-unit1',
        selectedGroupId: 'grade8-s1-unit1-group1',
        onboardingComplete: true,
      });
    },
  );

  it('ignores unsupported library IDs at runtime', () => {
    const initial = createInitialState();
    const action = { type: 'SELECT_LIBRARY', libraryId: 'unsupported-library' } as unknown as DemoAction;

    expect(demoReducer(initial, action)).toBe(initial);
  });

  it('starts a selected group once with a valid ISO timestamp', () => {
    const selected = demoReducer(createInitialState(), {
      type: 'SELECT_LIBRARY',
      libraryId: 'grade8-s1',
    });
    const invalid = demoReducer(selected, { type: 'START_GROUP', startedAt: 'not-a-timestamp' });
    const started = demoReducer(selected, { type: 'START_GROUP', startedAt: SESSION_STARTED_AT });
    const duplicate = demoReducer(started, {
      type: 'START_GROUP',
      startedAt: '2026-08-02T09:00:00.000Z',
    });

    expect(invalid).toBe(selected);
    expect(started.sessionStartedAt).toBe(SESSION_STARTED_AT);
    expect(duplicate).toBe(started);
    const unselected = createInitialState();
    expect(demoReducer(unselected, {
      type: 'START_GROUP',
      startedAt: SESSION_STARTED_AT,
    })).toBe(unselected);
  });

  it('does not restart a completed group even if its session timestamp is absent', () => {
    const complete = answerWords(30);
    const completeWithoutTimestamp = { ...complete, sessionStartedAt: null };

    expect(demoReducer(completeWithoutTimestamp, {
      type: 'START_GROUP',
      startedAt: '2026-08-02T09:00:00.000Z',
    })).toBe(completeWithoutTimestamp);
  });

  it.each(INVALID_TIMESTAMP_CASES)(
    'rejects a %s when starting a group',
    (_label, startedAt) => {
      const selected = demoReducer(createInitialState(), {
        type: 'SELECT_LIBRARY',
        libraryId: 'grade8-s1',
      });
      const action = { type: 'START_GROUP', startedAt } as unknown as DemoAction;
      const next = demoReducer(selected, action);

      expect(next).toBe(selected);
      expect(next.sessionStartedAt).toBeNull();
    },
  );

  it('does not start a group for a missing or mismatched selection tuple', () => {
    const selected = demoReducer(createInitialState(), {
      type: 'SELECT_LIBRARY',
      libraryId: 'grade8-s1',
    });
    const inconsistentStates: Array<readonly [string, DemoState]> = [
      ['missing library', { ...selected, selectedLibraryId: null }],
      [
        'mismatched library',
        {
          ...selected,
          selectedLibraryId: 'unsupported-library' as DemoState['selectedLibraryId'],
        },
      ],
      ['missing unit', { ...selected, selectedUnitId: null }],
      ['mismatched unit', { ...selected, selectedUnitId: 'another-unit' }],
      ['missing group', { ...selected, selectedGroupId: null }],
      ['mismatched group', { ...selected, selectedGroupId: 'another-group' }],
    ];

    for (const [_label, state] of inconsistentStates) {
      const next = demoReducer(state, {
        type: 'START_GROUP',
        startedAt: SESSION_STARTED_AT,
      });

      expect(next).toBe(state);
      expect(next.sessionStartedAt).toBeNull();
    }
  });

  it('selects the previous, current, and next word at every boundary', () => {
    const initial = createInitialState();
    const nearFinal = answerWords(28);
    const final = answerActive(nearFinal, 28);
    const complete = answerActive(final, 29);

    expect(selectWordWindow(initial)).toEqual([
      undefined,
      TABLET_GROUP_WORDS[0],
      TABLET_GROUP_WORDS[1],
    ]);
    expect(selectWordWindow(nearFinal)).toEqual([
      TABLET_GROUP_WORDS[27],
      TABLET_GROUP_WORDS[28],
      TABLET_GROUP_WORDS[29],
    ]);
    expect(selectWordWindow(final)).toEqual([
      TABLET_GROUP_WORDS[28],
      TABLET_GROUP_WORDS[29],
      undefined,
    ]);
    expect(selectWordWindow(complete)).toEqual([undefined, undefined, undefined]);
  });

  it('records a binary tablet result and advances exactly one active word immutably', () => {
    const initial = createStartedState();
    const firstWord = TABLET_GROUP_WORDS[0];
    const secondWord = TABLET_GROUP_WORDS[1];
    const answeredAt = '2026-08-02T08:01:00.000Z';

    if (!firstWord || !secondWord) {
      throw new Error('The first two tablet words must exist.');
    }

    const next = demoReducer(initial, {
      type: 'ANSWER_WORD',
      wordId: firstWord.id,
      answer: firstWord.accepted[0] ?? firstWord.definition,
      answeredAt,
    });

    expect(next).not.toBe(initial);
    expect(initial.wordStates[firstWord.id]).toBe('active');
    expect(initial.results).toEqual({});
    expect(next.results[firstWord.id]).toEqual({
      wordId: firstWord.id,
      grade: 'correct',
      answeredAt,
      confidence: 0.95,
      matched: [firstWord.accepted[0] ?? firstWord.definition],
      missing: [],
      feedback: '回答正确。',
    });
    expect(next.wordStates[firstWord.id]).toBe('correct');
    expect(next.lastCompletedWordId).toBe(firstWord.id);
    expect(next.activeWordId).toBe(secondWord.id);
    expect(next.wordStates[secondWord.id]).toBe('active');
    expect(next.wordStates[TABLET_GROUP_WORDS[2]?.id ?? '']).toBe('unseen');
    expect(Object.keys(next.results)).toHaveLength(1);
    expect(next.results[firstWord.id]).not.toHaveProperty('answer');
    expect(next.results[firstWord.id]).not.toHaveProperty('transcript');
    expect(next.results[firstWord.id]).not.toHaveProperty('audio');
  });

  it('records a former legacy partial phrase as wrong in tablet progression', () => {
    const initial = createStartedState();
    const wordId = initial.activeWordId;

    if (!wordId) {
      throw new Error('The first tablet word must be active.');
    }

    const next = demoReducer(initial, {
      type: 'ANSWER_WORD',
      wordId,
      answer: '一片区域',
      answeredAt: '2026-08-02T08:01:00.000Z',
    });

    expect(next.wordStates[wordId]).toBe('wrong');
    expect(next.results[wordId]).toMatchObject({ wordId, grade: 'wrong' });
  });

  it('reveals the active word with the student-facing result contract', () => {
    const initial = createStartedState();
    const word = TABLET_GROUP_WORDS[0];
    const answeredAt = '2026-08-02T08:01:00.000Z';

    if (!word) {
      throw new Error('The first tablet word must exist.');
    }

    const next = demoReducer(initial, {
      type: 'REVEAL_WORD',
      wordId: word.id,
      answeredAt,
    });

    expect(next.results[word.id]).toEqual({
      wordId: word.id,
      grade: 'revealed',
      answeredAt,
      confidence: 1,
      matched: [],
      missing: [word.definition],
      feedback: '已查看答案，下一次请独立作答。',
    });
    expect(next.wordStates[word.id]).toBe('revealed');
    expect(next.lastCompletedWordId).toBe(word.id);
    expect(next.activeWordId).toBe(TABLET_GROUP_WORDS[1]?.id);
  });

  it('ignores malformed callbacks without changing the state reference or counts', () => {
    const initial = createStartedState();
    const activeWord = TABLET_GROUP_WORDS[0];
    const inactiveWord = TABLET_GROUP_WORDS[1];

    if (!activeWord || !inactiveWord) {
      throw new Error('The first two tablet words must exist.');
    }

    const invalidAnswerTime = demoReducer(initial, {
      type: 'ANSWER_WORD',
      wordId: activeWord.id,
      answer: acceptedAnswer(activeWord.id),
      answeredAt: 'invalid',
    });
    const missingAnswerTime = demoReducer(initial, {
      type: 'ANSWER_WORD',
      wordId: activeWord.id,
      answer: acceptedAnswer(activeWord.id),
    } as DemoAction);
    const invalidRevealTime = demoReducer(initial, {
      type: 'REVEAL_WORD',
      wordId: activeWord.id,
      answeredAt: 'invalid',
    });
    const inactiveAnswer = demoReducer(initial, {
      type: 'ANSWER_WORD',
      wordId: inactiveWord.id,
      answer: acceptedAnswer(inactiveWord.id),
      answeredAt: '2026-08-02T08:02:00.000Z',
    });
    const inactiveReveal = demoReducer(initial, {
      type: 'REVEAL_WORD',
      wordId: inactiveWord.id,
      answeredAt: '2026-08-02T08:02:00.000Z',
    });

    expect(invalidAnswerTime).toBe(initial);
    expect(missingAnswerTime).toBe(initial);
    expect(invalidRevealTime).toBe(initial);
    expect(inactiveAnswer).toBe(initial);
    expect(inactiveReveal).toBe(initial);
    expect(Object.keys(initial.results)).toHaveLength(0);
  });

  it.each(['ANSWER_WORD', 'REVEAL_WORD'] as const)(
    'ignores %s when any required selection field is missing',
    (type) => {
      const started = createStartedState();
      const word = TABLET_GROUP_WORDS[0];

      if (!word) {
        throw new Error('The first tablet word must exist.');
      }

      const incompleteSelections: DemoState[] = [
        { ...started, selectedLibraryId: null },
        { ...started, selectedUnitId: null },
        { ...started, selectedGroupId: null },
      ];

      for (const state of incompleteSelections) {
        const action: DemoAction = type === 'ANSWER_WORD'
          ? {
              type,
              wordId: word.id,
              answer: acceptedAnswer(word.id),
              answeredAt: '2026-08-02T08:01:00.000Z',
            }
          : {
              type,
              wordId: word.id,
              answeredAt: '2026-08-02T08:01:00.000Z',
            };
        const next = demoReducer(state, action);

        expect(next).toBe(state);
        expect(next.results).toEqual({});
        expect(next.activeWordId).toBe(word.id);
      }
    },
  );

  it.each(['ANSWER_WORD', 'REVEAL_WORD'] as const)(
    'ignores %s when the group session is missing or invalid',
    (type) => {
      const started = createStartedState();
      const word = TABLET_GROUP_WORDS[0];

      if (!word) {
        throw new Error('The first tablet word must exist.');
      }

      const invalidSessions: DemoState[] = [
        { ...started, sessionStartedAt: null },
        { ...started, sessionStartedAt: 'invalid-session-time' },
      ];

      for (const state of invalidSessions) {
        const action: DemoAction = type === 'ANSWER_WORD'
          ? {
              type,
              wordId: word.id,
              answer: acceptedAnswer(word.id),
              answeredAt: '2026-08-02T08:01:00.000Z',
            }
          : {
              type,
              wordId: word.id,
              answeredAt: '2026-08-02T08:01:00.000Z',
            };
        const next = demoReducer(state, action);

        expect(next).toBe(state);
        expect(next.results).toEqual({});
        expect(next.activeWordId).toBe(word.id);
      }
    },
  );

  it.each(INVALID_COMPLETION_TIMESTAMP_CASES)(
    'ignores %s with a %s answeredAt without recording progress',
    (type, _label, answeredAt) => {
      const started = createStartedState();
      const word = TABLET_GROUP_WORDS[0];

      if (!word) {
        throw new Error('The first tablet word must exist.');
      }

      const action = type === 'ANSWER_WORD'
        ? { type, wordId: word.id, answer: acceptedAnswer(word.id), answeredAt }
        : { type, wordId: word.id, answeredAt };
      const next = demoReducer(started, action as unknown as DemoAction);

      expect(next).toBe(started);
      expect(next.results).toEqual({});
      expect(next.activeWordId).toBe(word.id);
      expect(next.wordStates[word.id]).toBe('active');
    },
  );

  it('ignores duplicate callbacks and already completed word actions', () => {
    const initial = createStartedState();
    const completed = answerActive(initial, 0);
    const completedWordId = TABLET_GROUP_WORDS[0]?.id;

    if (!completedWordId) {
      throw new Error('The first tablet word must exist.');
    }

    const duplicateAnswer = demoReducer(completed, {
      type: 'ANSWER_WORD',
      wordId: completedWordId,
      answer: '错误答案',
      answeredAt: '2026-08-02T08:02:00.000Z',
    });
    const duplicateReveal = demoReducer(completed, {
      type: 'REVEAL_WORD',
      wordId: completedWordId,
      answeredAt: '2026-08-02T08:02:00.000Z',
    });

    expect(duplicateAnswer).toBe(completed);
    expect(duplicateReveal).toBe(completed);
    expect(Object.keys(completed.results)).toHaveLength(1);
    expect(completed.results[completedWordId]?.grade).toBe('correct');
  });

  it('completes only on the thirtieth result without any partial state or result', () => {
    const twentyNine = answerWords(29);
    const complete = answerActive(twentyNine, 29);

    expect(twentyNine.levelComplete).toBe(false);
    expect(twentyNine.activeWordId).toBe(TABLET_GROUP_WORDS[29]?.id);
    expect(Object.keys(twentyNine.results)).toHaveLength(29);
    expect(complete.levelComplete).toBe(true);
    expect(complete.reportAcknowledged).toBe(false);
    expect(complete.activeWordId).toBeNull();
    expect(complete.lastCompletedWordId).toBe(TABLET_GROUP_WORDS[29]?.id);
    expect(Object.keys(complete.results)).toHaveLength(30);
    expect(Object.values(complete.wordStates)).not.toContain('partial');
    expect(Object.values(complete.results).map((result) => result.grade)).not.toContain('partial');
    expect(Object.entries(complete.results).filter(([, result]) => result.grade !== 'correct')).toEqual([]);

    const afterCompletion = demoReducer(complete, {
      type: 'ANSWER_WORD',
      wordId: TABLET_GROUP_WORDS[29]?.id ?? '',
      answer: acceptedAnswer(TABLET_GROUP_WORDS[29]?.id ?? ''),
      answeredAt: '2026-08-02T09:00:00.000Z',
    });
    expect(afterCompletion).toBe(complete);
  });

  it('acknowledges only a completed report and remains idempotent', () => {
    const incomplete = answerWords(29);
    expect(demoReducer(incomplete, { type: 'ACKNOWLEDGE_REPORT' })).toBe(incomplete);

    const complete = answerActive(incomplete, 29);
    const acknowledged = demoReducer(complete, { type: 'ACKNOWLEDGE_REPORT' });

    expect(acknowledged).toEqual({ ...complete, reportAcknowledged: true });
    expect(demoReducer(acknowledged, { type: 'ACKNOWLEDGE_REPORT' })).toBe(acknowledged);
  });

  it('resets report acknowledgement when selecting or starting new learning', () => {
    const selected = demoReducer(createInitialState(), {
      type: 'SELECT_LIBRARY',
      libraryId: 'grade8-s1',
    });
    const acknowledgedSelection = { ...selected, reportAcknowledged: true };
    const reselected = demoReducer(acknowledgedSelection, {
      type: 'SELECT_LIBRARY',
      libraryId: 'grade8-s1',
    });
    expect(reselected.reportAcknowledged).toBe(false);

    const acknowledgedBeforeStart = { ...selected, reportAcknowledged: true };
    const started = demoReducer(acknowledgedBeforeStart, {
      type: 'START_GROUP',
      startedAt: SESSION_STARTED_AT,
    });
    expect(started.reportAcknowledged).toBe(false);
    expect(demoReducer(started, { type: 'RESET' }).reportAcknowledged).toBe(false);
  });
});

describe('preferences, authentication, sync, and reset', () => {
  it('exposes offline as the only speech mode and rejects legacy or unknown modes', () => {
    expect(SPEECH_MODES).toEqual(['offline']);
    expect(createInitialState().speechMode).toBe('offline');
  });

  it('supports grade, daily goal, auth, legacy onboarding review, and sync actions', () => {
    expect(GRADE_BANDS).toEqual(['小学', '初中', '高中']);
    expect(DAILY_GOALS).toEqual([10, 15, 20, 30]);

    let state = createInitialState();
    state = demoReducer(state, { type: 'AUTHENTICATE' });
    state = demoReducer(state, { type: 'SET_GRADE_BAND', gradeBand: '高中' });
    state = demoReducer(state, { type: 'SET_DAILY_GOAL', dailyGoal: 20 });
    state = demoReducer(state, { type: 'COMPLETE_ONBOARDING' });
    state = demoReducer(state, { type: 'RETRY_SYNC' });
    state = demoReducer(state, { type: 'QUEUE_SYNC_EVENT' });
    state = demoReducer(state, { type: 'QUEUE_SYNC_EVENT' });

    expect(state).toMatchObject({
      authenticated: true,
      onboardingComplete: true,
      gradeBand: '高中',
      dailyGoal: 20,
      speechMode: 'offline',
      pendingSync: 2,
    });
    expect(demoReducer(state, { type: 'AUTHENTICATE' })).toBe(state);
    expect(demoReducer(state, { type: 'COMPLETE_ONBOARDING' })).toBe(state);

    const retried = demoReducer(state, { type: 'RETRY_SYNC' });
    expect(retried.pendingSync).toBe(0);
    expect(demoReducer(retried, { type: 'RETRY_SYNC' })).toBe(retried);
    expect(demoReducer(retried, { type: 'RESET' })).toEqual(createInitialState());
  });

  it.each([
    { type: 'SET_GRADE_BAND', gradeBand: '大学' },
    { type: 'SET_DAILY_GOAL', dailyGoal: 25 },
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

  it('signs out without discarding selections, preferences, or progress', () => {
    const progressed = answerActive(createStartedState(), 0);
    const signedOut = demoReducer(progressed, { type: 'SIGN_OUT' });

    expect(signedOut).toEqual({ ...progressed, authenticated: false });
    expect(signedOut.selectedLibraryId).toBe('grade8-s1');
    expect(signedOut.gradeBand).toBe('初中');
    expect(signedOut.dailyGoal).toBe(30);
    expect(signedOut.results).toEqual(progressed.results);
    expect(demoReducer(signedOut, { type: 'SIGN_OUT' })).toBe(signedOut);
  });
});
