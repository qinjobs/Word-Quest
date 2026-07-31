import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitialState } from './reducer';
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

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('demo state storage', () => {
  it('saves, loads, and clears state with the versioned storage key', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const state = { ...createInitialState(), authenticated: true, gradeBand: '初中' };

    saveDemoState(state);

    expect(storage.values.get(STORAGE_KEY)).toBe(JSON.stringify(state));
    expect(loadDemoState(createInitialState())).toEqual(state);

    clearDemoState();
    expect(storage.values.has(STORAGE_KEY)).toBe(false);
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
});
