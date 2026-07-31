import type { DemoState } from './reducer';

const KEY = 'word-quest-demo-state-v1';

const isStatePatch = (value: unknown): value is Partial<DemoState> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

export function loadDemoState(fallback: DemoState): DemoState {
  try {
    const value = localStorage.getItem(KEY);
    if (!value) {
      return fallback;
    }

    const parsed: unknown = JSON.parse(value);
    return isStatePatch(parsed) ? { ...fallback, ...parsed } : fallback;
  } catch {
    return fallback;
  }
}

export const saveDemoState = (state: DemoState): void => {
  localStorage.setItem(KEY, JSON.stringify(state));
};

export const clearDemoState = (): void => {
  localStorage.removeItem(KEY);
};
