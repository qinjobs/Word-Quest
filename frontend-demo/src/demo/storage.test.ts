import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHALLENGE_WORDS } from './mockData';
import { createInitialState, demoReducer, type DemoState } from './reducer';
import { clearDemoState, loadDemoState, saveDemoState } from './storage';

const STORAGE_KEY = 'word-quest-demo-state-v1';

class MemoryStorage {
  readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

const persist = (storage: MemoryStorage, value: unknown): void => {
  storage.values.set(STORAGE_KEY, JSON.stringify(value));
};

const answerWords = (count: number): DemoState => {
  let state = createInitialState();

  for (let index = 0; index < count; index += 1) {
    const wordId = state.activeWordId;
    const word = CHALLENGE_WORDS.find((candidate) => candidate.id === wordId);

    if (!wordId || !word) {
      throw new Error(`Challenge word ${wordId ?? '<none>'} must exist.`);
    }

    state = demoReducer(state, {
      type: 'ANSWER_WORD',
      wordId,
      answer: word.accepted[0] ?? word.definition,
    });
  }

  return state;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('demo state storage', () => {
  it('saves, loads, and clears state with the versioned storage key', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const state: DemoState = { ...createInitialState(), authenticated: true, gradeBand: '初中' };

    expect(saveDemoState(state)).toBe(true);

    expect(storage.values.get(STORAGE_KEY)).toBe(JSON.stringify(state));
    expect(loadDemoState(createInitialState())).toEqual(state);

    expect(clearDemoState()).toBe(true);
    expect(storage.values.has(STORAGE_KEY)).toBe(false);
  });

  it.each([
    ['initial state', createInitialState()],
    ['five answers while still on page zero', answerWords(5)],
    [
      'five answers after opening page one',
      demoReducer(answerWords(5), { type: 'GO_TO_WORD_PAGE', page: 1 }),
    ],
    ['completed level', answerWords(10)],
  ])('round-trips a valid %s', (_label, state) => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);

    expect(saveDemoState(state)).toBe(true);
    expect(loadDemoState(createInitialState())).toEqual(state);
  });

  it('shallow-merges a persisted partial state over the fallback', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    storage.values.set(STORAGE_KEY, JSON.stringify({ authenticated: true, pendingSync: 3 }));
    const fallback = createInitialState();

    expect(loadDemoState(fallback)).toEqual({
      ...fallback,
      authenticated: true,
      pendingSync: 3,
    });
  });

  it('keeps the legacy hybrid value so existing sessions map to device-side offline speech', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const fallback = createInitialState();

    persist(storage, { speechMode: 'hybrid' });

    expect(loadDemoState(fallback)).toMatchObject({ speechMode: 'hybrid' });
  });

  it('returns the fallback for missing or malformed persisted data', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const fallback = createInitialState();

    expect(loadDemoState(fallback)).toBe(fallback);

    storage.values.set(STORAGE_KEY, '{not valid json');
    expect(loadDemoState(fallback)).toBe(fallback);

    storage.values.set(STORAGE_KEY, 'null');
    expect(loadDemoState(fallback)).toBe(fallback);

    storage.values.set(STORAGE_KEY, '[]');
    expect(loadDemoState(fallback)).toBe(fallback);
  });

  it('returns the fallback when localStorage is unavailable', () => {
    const fallback = createInitialState();
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('Storage access denied');
      },
    });

    expect(loadDemoState(fallback)).toBe(fallback);
  });

  it.each([
    ['null word states', (state: DemoState) => ({ ...state, wordStates: null })],
    ['null results', (state: DemoState) => ({ ...state, results: null })],
    ['an out-of-range word page', (state: DemoState) => ({ ...state, wordPage: 7 })],
    [
      'the last word active before the first nine words',
      (state: DemoState) => {
        const challenge = CHALLENGE_WORDS.slice(0, 10);
        const lastWordId = challenge[9]?.id;
        const wordStates = Object.fromEntries(
          challenge.map((word) => [word.id, word.id === lastWordId ? 'active' : 'unseen']),
        );
        return { ...state, activeWordId: lastWordId, wordStates };
      },
    ],
    [
      'a result grade that disagrees with its word state',
      () => {
        const state = answerWords(1);
        const firstWordId = CHALLENGE_WORDS[0]?.id;
        const result = firstWordId ? state.results[firstWordId] : undefined;
        if (!firstWordId || !result) {
          throw new Error('The first result must exist.');
        }
        return {
          ...state,
          results: {
            ...state.results,
            [firstWordId]: { ...result, grade: 'wrong' },
          },
        };
      },
    ],
    [
      'an active id that disagrees with the active word state',
      (state: DemoState) => ({ ...state, activeWordId: CHALLENGE_WORDS[1]?.id }),
    ],
    ['a completed flag before ten answers', (state: DemoState) => ({ ...state, levelComplete: true })],
    ['page one before five answers', (state: DemoState) => ({ ...state, wordPage: 1 })],
  ])('rejects persisted state with %s', (_label, corrupt) => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const fallback = createInitialState();

    persist(storage, corrupt(fallback));

    expect(loadDemoState(fallback)).toBe(fallback);
  });

  it.each([
    ['a non-boolean authenticated flag', { authenticated: 'yes' }],
    ['a non-boolean onboarding flag', { onboardingComplete: 1 }],
    ['an unsupported grade band', { gradeBand: '大学' }],
    ['an unsupported daily goal', { dailyGoal: 25 }],
    ['an unsupported speech mode', { speechMode: 'unknown' }],
    ['a negative pending sync count', { pendingSync: -1 }],
    ['an unsafe pending sync count', { pendingSync: 1e100 }],
  ])('rejects persisted state with %s', (_label, patch) => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const fallback = createInitialState();

    persist(storage, patch);

    expect(loadDemoState(fallback)).toBe(fallback);
  });

  it('returns false instead of throwing when saving is denied or over quota', () => {
    vi.stubGlobal('localStorage', {
      setItem: () => {
        throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
      },
    });

    expect(saveDemoState(createInitialState())).toBe(false);
  });

  it('returns false instead of throwing when clearing storage is denied', () => {
    vi.stubGlobal('localStorage', {
      removeItem: () => {
        throw new DOMException('Storage access denied', 'SecurityError');
      },
    });

    expect(clearDemoState()).toBe(false);
  });
});
