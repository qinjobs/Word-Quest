import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitialState, demoReducer, type DemoState } from './reducer';
import { GRADE8_UNIT1_GROUP1, TABLET_GROUP_WORDS, TABLET_LIBRARIES } from './tabletLibrary';
import type { LibrarySession } from './types';
import {
  clearDemoState,
  loadDemoState,
  loadDemoStateSnapshot,
  saveDemoState,
} from './storage';

const STORAGE_KEY = 'word-quest-demo-state-v2';
const LEGACY_KEY = 'word-quest-demo-state-v1';
const STARTED_AT = '2026-08-02T08:00:00.000Z';

class MemoryStorage {
  readonly values = new Map<string, string>();
  readonly removeAttempts: string[] = [];

  constructor(
    private readonly failures: Partial<Record<'get' | 'set', boolean>> = {},
    private readonly removeFailures = new Set<string>(),
  ) {}

  getItem(key: string): string | null {
    if (this.failures.get) {
      throw new DOMException('Storage access denied', 'SecurityError');
    }
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failures.set) {
      throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
    }
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.removeAttempts.push(key);
    if (this.removeFailures.has(key)) {
      throw new DOMException('Storage access denied', 'SecurityError');
    }
    this.values.delete(key);
  }
}

const createStartedState = (): DemoState => {
  let state = createInitialState();
  state = demoReducer(state, { type: 'AUTHENTICATE' });
  state = demoReducer(state, { type: 'SELECT_LIBRARY', libraryId: 'grade8-s1' });
  return demoReducer(state, { type: 'START_GROUP', startedAt: STARTED_AT });
};

const answerWords = (count: number): DemoState => {
  let state = createStartedState();

  for (let index = 0; index < count; index += 1) {
    const word = TABLET_GROUP_WORDS[index];
    if (!word) {
      throw new Error(`Tablet word ${index} must exist.`);
    }
    state = demoReducer(state, {
      type: 'ANSWER_WORD',
      wordId: word.id,
      answer: word.accepted[0] ?? word.definition,
      answeredAt: new Date(Date.parse(STARTED_AT) + ((index + 1) * 1_000)).toISOString(),
    });
  }

  return state;
};

const store = (storage: MemoryStorage, key: string, value: unknown): void => {
  storage.values.set(key, typeof value === 'string' ? value : JSON.stringify(value));
};

const storedV2 = (storage: MemoryStorage): Record<string, unknown> => {
  const raw = storage.values.get(STORAGE_KEY);
  if (!raw) {
    throw new Error('Expected a persisted v2 state.');
  }
  return JSON.parse(raw) as Record<string, unknown>;
};

const validStoredState = (storage: MemoryStorage, state: DemoState = answerWords(2)) => {
  expect(saveDemoState(state)).toBe(true);
  return storedV2(storage);
};

const expectReset = (
  storage: MemoryStorage,
  value: unknown,
  authenticated = false,
): DemoState => {
  store(storage, STORAGE_KEY, value);
  const snapshot = loadDemoStateSnapshot(createInitialState());
  expect(snapshot.status).toBe('reset');
  expect(snapshot.state.authenticated).toBe(authenticated);
  expect(snapshot.state.results).toEqual({});
  expect(snapshot.state.lastCompletedWordId).toBeNull();
  expect(snapshot.state.sessionStartedAt).toBeNull();
  return snapshot.state;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('demo state storage v2', () => {
  it('round-trips an imported library session without accepting grade-eight word ids', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const words = [
      { ...TABLET_GROUP_WORDS[0], id: 'topic-00001', definition: '家庭', accepted: ['家庭'] },
      { ...TABLET_GROUP_WORDS[1], id: 'topic-00002', definition: '学校', accepted: ['学校'] },
    ];
    const session: LibrarySession = {
      library: { id: 'zhongkao-topic', name: '中考话题', sourceLabel: '导入', totalWords: 2, unitCount: 1, mockOnly: false },
      unit: { id: 'topic-unit', title: '学校', order: 1, groupIds: ['topic-group'] },
      group: { id: 'topic-group', unitId: 'topic-unit', unitTitle: '学校', order: 1, wordIds: words.map((word) => word.id) },
      words,
    };
    let state = demoReducer(createInitialState(), {
      type: 'SELECT_LIBRARY',
      libraryId: 'zhongkao-topic',
      session,
    });
    state = demoReducer(state, { type: 'START_GROUP', startedAt: STARTED_AT });
    state = demoReducer(state, {
      type: 'ANSWER_WORD',
      wordId: words[0].id,
      word: words[0],
      answer: '家庭',
      answeredAt: '2026-08-02T08:01:00.000Z',
    });

    expect(saveDemoState(state)).toBe(true);
    expect(loadDemoState(createInitialState())).toEqual(state);
    expect(Object.keys(state.wordStates)).toEqual(words.map((word) => word.id));
  });

  it('returns the same fallback and empty status when neither storage key exists', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const fallback = createInitialState();

    expect(loadDemoStateSnapshot(fallback)).toEqual({ state: fallback, status: 'empty' });
    expect(loadDemoState(fallback)).toBe(fallback);
  });

  it.each([
    ['initial', createInitialState()],
    ['started', createStartedState()],
    ['29 answers', answerWords(29)],
    ['30 answers complete', answerWords(30)],
  ])('round-trips the exact %s state', (_label, state) => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);

    expect(saveDemoState(state)).toBe(true);
    const snapshot = loadDemoStateSnapshot(createInitialState());

    expect(snapshot).toEqual({ state, status: 'loaded' });
    expect(Object.keys(snapshot.state.wordStates)).toEqual(TABLET_GROUP_WORDS.map((word) => word.id));
    expect(Object.keys(snapshot.state.results)).toEqual(
      TABLET_GROUP_WORDS.slice(0, Object.keys(state.results).length).map((word) => word.id),
    );
    expect(snapshot.state.levelComplete).toBe(state.levelComplete);
  });

  it('persists the exact schema v2 state shape', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const state = createStartedState();

    expect(saveDemoState(state)).toBe(true);
    const persisted = storedV2(storage);

    expect(persisted.schemaVersion).toBe(2);
    expect(Object.keys(persisted)).toEqual([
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
    ]);
    expect(loadDemoState(createInitialState())).toEqual(state);
  });

  it('resets a legacy authenticated session to a safe selected group', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    store(storage, LEGACY_KEY, { authenticated: true, selectedLibraryId: 'unsafe' });

    const snapshot = loadDemoStateSnapshot(createInitialState());

    expect(snapshot.status).toBe('reset');
    expect(snapshot.state).toMatchObject({
      authenticated: true,
      onboardingComplete: true,
      selectedLibraryId: 'grade8-s1',
      selectedUnitId: GRADE8_UNIT1_GROUP1.unitId,
      selectedGroupId: GRADE8_UNIT1_GROUP1.id,
      sessionStartedAt: null,
      results: {},
      activeWordId: TABLET_GROUP_WORDS[0]?.id,
    });
    expect(loadDemoState(createInitialState())).toEqual(snapshot.state);
  });

  it('resets malformed legacy data without authenticating', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    store(storage, LEGACY_KEY, '{bad json');

    expect(loadDemoStateSnapshot(createInitialState())).toEqual({
      state: createInitialState(),
      status: 'reset',
    });
  });

  it('does not recover authentication from legacy when an invalid v2 snapshot is present', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    store(storage, STORAGE_KEY, { schemaVersion: 99, authenticated: false });
    store(storage, LEGACY_KEY, { authenticated: true });

    const snapshot = loadDemoStateSnapshot(createInitialState());

    expect(snapshot.status).toBe('reset');
    expect(snapshot.state.authenticated).toBe(false);
    expect(snapshot.state.selectedLibraryId).toBeNull();
  });

  it('safely retains strict authentication from an invalid v2 snapshot itself', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    store(storage, STORAGE_KEY, { schemaVersion: 99, authenticated: true });
    store(storage, LEGACY_KEY, { authenticated: false });

    const snapshot = loadDemoStateSnapshot(createInitialState());

    expect(snapshot.status).toBe('reset');
    expect(snapshot.state).toMatchObject({
      authenticated: true,
      selectedLibraryId: 'grade8-s1',
      selectedUnitId: GRADE8_UNIT1_GROUP1.unitId,
      selectedGroupId: GRADE8_UNIT1_GROUP1.id,
      sessionStartedAt: null,
      results: {},
    });
  });

  it.each([
    ['malformed JSON', '{bad json'],
    ['null', null],
    ['array', []],
    ['incomplete object', { authenticated: true }],
    ['shallow legacy partial', { authenticated: true, pendingSync: 0 }],
    ['unknown schema', { schemaVersion: 99, authenticated: true }],
  ])('safely resets %s v2 storage', (_label, value) => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const recovered = expectReset(storage, value, value !== null && !Array.isArray(value)
      && typeof value === 'object' && Reflect.get(value, 'authenticated') === true);

    if (recovered.authenticated) {
      expect(recovered.selectedLibraryId).toBe('grade8-s1');
    }
  });

  it('requires the exact top-level v2 keys and never shallow-merges', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const valid = validStoredState(storage);

    for (const key of Object.keys(valid)) {
      const missing = { ...valid };
      delete missing[key];
      expectReset(storage, missing, key !== 'authenticated' && valid.authenticated === true);
    }
    expectReset(storage, { ...valid, unexpected: true }, true);
  });

  it('accepts only an all-null or exact library/unit/group selection tuple', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const initial = validStoredState(storage, createInitialState());

    expect(loadDemoStateSnapshot(createInitialState()).status).toBe('loaded');
    expectReset(storage, { ...initial, selectedLibraryId: 'grade8-s1' });
    expectReset(storage, {
      ...initial,
      selectedLibraryId: 'grade8-s1',
      selectedUnitId: 'wrong-unit',
      selectedGroupId: GRADE8_UNIT1_GROUP1.id,
    });

    const selected = validStoredState(storage, createStartedState());
    for (const library of TABLET_LIBRARIES) {
      store(storage, STORAGE_KEY, { ...selected, selectedLibraryId: library.id });
      expect(loadDemoStateSnapshot(createInitialState()).status).toBe('loaded');
    }
    expectReset(storage, { ...selected, selectedLibraryId: 'not-a-library' }, true);
    expectReset(storage, { ...selected, selectedGroupId: 'wrong-group' }, true);
  });

  it.each([
    ['schemaVersion', 3],
    ['authenticated', 'true'],
    ['onboardingComplete', 1],
    ['gradeBand', '大学'],
    ['dailyGoal', 25],
    ['speechMode', ['hy', 'brid'].join('')],
    ['speechMode', ['on', 'line'].join('')],
    ['speechMode', 'unknown'],
    ['pendingSync', -1],
    ['pendingSync', 1.5],
    ['pendingSync', Number.MAX_SAFE_INTEGER + 1],
  ])('rejects invalid %s value %s', (key, value) => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const valid = validStoredState(storage);
    expectReset(storage, { ...valid, [key]: value }, key !== 'authenticated');
  });

  it('validates the exact 30-word state machine and completion invariants', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const valid = validStoredState(storage, answerWords(2));
    const wordIds = TABLET_GROUP_WORDS.map((word) => word.id);
    const states = valid.wordStates as Record<string, unknown>;

    expect(Object.keys(states)).toEqual(wordIds);
    expectReset(storage, { ...valid, wordStates: { ...states, extra: 'unseen' } }, true);
    const missing = { ...states };
    delete missing[wordIds[29] as string];
    expectReset(storage, { ...valid, wordStates: missing }, true);
    expectReset(storage, {
      ...valid,
      wordStates: { ...states, [wordIds[5] as string]: 'partial' },
    }, true);
    expectReset(storage, {
      ...valid,
      wordStates: { ...states, [wordIds[0] as string]: 'unseen' },
    }, true);
    expectReset(storage, {
      ...valid,
      wordStates: { ...states, [wordIds[3] as string]: 'active' },
    }, true);
    expectReset(storage, { ...valid, activeWordId: wordIds[4] }, true);
    expectReset(storage, { ...valid, levelComplete: true }, true);

    const complete = validStoredState(storage, answerWords(30));
    expectReset(storage, { ...complete, activeWordId: wordIds[29] }, true);
    expectReset(storage, { ...complete, levelComplete: false }, true);
    expectReset(storage, { ...valid, reportAcknowledged: true }, true);

    const acknowledged = demoReducer(answerWords(30), { type: 'ACKNOWLEDGE_REPORT' });
    const acknowledgedStored = validStoredState(storage, acknowledged);
    expect(acknowledgedStored.reportAcknowledged).toBe(true);
    expect(loadDemoStateSnapshot(createInitialState())).toEqual({
      state: acknowledged,
      status: 'loaded',
    });
  });

  it('strictly validates every persisted result and its completed prefix', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const valid = validStoredState(storage, answerWords(2));
    const ids = TABLET_GROUP_WORDS.map((word) => word.id);
    const results = valid.results as Record<string, Record<string, unknown>>;
    const first = results[ids[0] as string];
    if (!first) throw new Error('First persisted result must exist.');

    const corruptions: unknown[] = [
      { ...results, extra: first },
      { [ids[1] as string]: results[ids[1] as string] },
      { ...results, [ids[0] as string]: { ...first, extra: true } },
      { ...results, [ids[0] as string]: { ...first, wordId: ids[1] } },
      { ...results, [ids[0] as string]: { ...first, grade: 'revealed' } },
      { ...results, [ids[0] as string]: { ...first, grade: 'partial' } },
      { ...results, [ids[0] as string]: { ...first, answeredAt: '2026-08-02T08:00:01Z' } },
      { ...results, [ids[0] as string]: { ...first, answeredAt: '2026-02-30T08:00:01.000Z' } },
      { ...results, [ids[0] as string]: { ...first, confidence: Number.NaN } },
      { ...results, [ids[0] as string]: { ...first, confidence: 1.01 } },
      { ...results, [ids[0] as string]: { ...first, matched: [1] } },
      { ...results, [ids[0] as string]: { ...first, missing: 'none' } },
      { ...results, [ids[0] as string]: { ...first, feedback: '   ' } },
    ];

    for (const corruptedResults of corruptions) {
      expectReset(storage, { ...valid, results: corruptedResults }, true);
    }
  });

  it('requires lastCompletedWordId, selection, and session to match result progress', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const initial = validStoredState(storage, createInitialState());
    expectReset(storage, { ...initial, lastCompletedWordId: TABLET_GROUP_WORDS[0]?.id });

    const started = validStoredState(storage, createStartedState());
    expect(loadDemoStateSnapshot(createInitialState()).status).toBe('loaded');

    const progressed = validStoredState(storage, answerWords(2));
    expectReset(storage, { ...progressed, lastCompletedWordId: TABLET_GROUP_WORDS[0]?.id }, true);
    expectReset(storage, { ...progressed, sessionStartedAt: null }, true);
    expectReset(storage, {
      ...progressed,
      selectedLibraryId: null,
      selectedUnitId: null,
      selectedGroupId: null,
    }, true);
  });

  it('returns false on save failures and reset on read failures', () => {
    vi.stubGlobal('localStorage', new MemoryStorage({ set: true }));
    expect(saveDemoState(createInitialState())).toBe(false);

    vi.stubGlobal('localStorage', new MemoryStorage());
    expect(saveDemoState({ ...createInitialState(), results: null } as unknown as DemoState)).toBe(false);

    vi.stubGlobal('localStorage', new MemoryStorage({ get: true }));
    expect(loadDemoStateSnapshot(createInitialState())).toEqual({
      state: createInitialState(),
      status: 'reset',
    });
  });

  it('rejects semantically invalid states without overwriting the last valid snapshot', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const state = answerWords(2);
    expect(saveDemoState(state)).toBe(true);
    const original = storage.values.get(STORAGE_KEY);
    const firstId = TABLET_GROUP_WORDS[0]?.id;
    if (!original || !firstId) {
      throw new Error('A valid snapshot and first tablet word must exist.');
    }

    const missingWordStates = { ...state.wordStates };
    delete missingWordStates[firstId];
    const invalidStates: DemoState[] = [
      { ...state, selectedUnitId: 'wrong-unit' },
      { ...state, wordStates: missingWordStates },
      { ...state, wordStates: { ...state.wordStates, [firstId]: 'unseen' } },
      { ...state, sessionStartedAt: '2026-08-02T08:00:00Z' },
    ];

    for (const invalidState of invalidStates) {
      expect(saveDemoState(invalidState)).toBe(false);
      expect(storage.values.get(STORAGE_KEY)).toBe(original);
    }
  });

  it.each([
    [new Set<string>(), true],
    [new Set([STORAGE_KEY]), false],
    [new Set([LEGACY_KEY]), false],
    [new Set([STORAGE_KEY, LEGACY_KEY]), false],
  ])('attempts both key removals and aggregates success', (failures, expected) => {
    const storage = new MemoryStorage({}, failures);
    storage.values.set(STORAGE_KEY, '{}');
    storage.values.set(LEGACY_KEY, '{}');
    vi.stubGlobal('localStorage', storage);

    expect(clearDemoState()).toBe(expected);
    expect(storage.removeAttempts).toEqual([STORAGE_KEY, LEGACY_KEY]);
  });

  it('loads cloned word states, results, and result arrays', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    expect(saveDemoState(answerWords(2))).toBe(true);
    const firstId = TABLET_GROUP_WORDS[0]?.id;
    if (!firstId) throw new Error('First tablet word must exist.');

    const firstLoad = loadDemoState(createInitialState());
    firstLoad.wordStates[firstId] = 'wrong';
    firstLoad.results[firstId]?.matched.push('mutated');
    firstLoad.results[firstId]?.missing.push('mutated');

    const secondLoad = loadDemoState(createInitialState());
    expect(secondLoad.wordStates[firstId]).toBe(answerWords(2).wordStates[firstId]);
    expect(secondLoad.results[firstId]).toEqual(answerWords(2).results[firstId]);
    expect(secondLoad.results[firstId]?.matched).not.toBe(firstLoad.results[firstId]?.matched);
    expect(secondLoad.results[firstId]?.missing).not.toBe(firstLoad.results[firstId]?.missing);
  });
});
