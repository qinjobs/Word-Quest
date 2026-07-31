import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CUSTOM_STORAGE_KEY,
  DEFAULT_CUSTOM_UI_STATE,
  loadCustomUiState,
  saveCustomUiState,
  type CustomUiState,
} from './customStorage';

class MemoryStorage {
  readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
  removeItem(key: string): void { this.values.delete(key); }
}

afterEach(() => vi.unstubAllGlobals());

describe('custom vocabulary storage', () => {
  it('round-trips data accepted by the shared storage validator', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const valid: CustomUiState = {
      ...DEFAULT_CUSTOM_UI_STATE,
      customListName: 'A'.repeat(60),
      customWords: [{ id: 'word-1', lemma: 'o'.repeat(80), definition: '海'.repeat(160) }],
    };

    expect(saveCustomUiState(valid)).toBe(true);
    expect(loadCustomUiState().state).toEqual(valid);
  });

  it.each([
    ['a 61-character list name', { ...DEFAULT_CUSTOM_UI_STATE, customListName: 'A'.repeat(61) }],
    ['an 81-character lemma', { ...DEFAULT_CUSTOM_UI_STATE, customWords: [{ id: 'word-1', lemma: 'o'.repeat(81), definition: '海洋' }] }],
    ['a 161-character definition', { ...DEFAULT_CUSTOM_UI_STATE, customWords: [{ id: 'word-1', lemma: 'ocean', definition: '海'.repeat(161) }] }],
    ['more than 500 words', { ...DEFAULT_CUSTOM_UI_STATE, customWords: Array.from({ length: 501 }, (_, index) => ({ id: `w-${index}`, lemma: `word${index}`, definition: '释义' })) }],
  ])('rejects %s without overwriting the previous valid value', (_label, invalid) => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    expect(saveCustomUiState(DEFAULT_CUSTOM_UI_STATE)).toBe(true);
    const previous = storage.values.get(CUSTOM_STORAGE_KEY);

    expect(saveCustomUiState(invalid as CustomUiState)).toBe(false);
    expect(storage.values.get(CUSTOM_STORAGE_KEY)).toBe(previous);
  });
});
