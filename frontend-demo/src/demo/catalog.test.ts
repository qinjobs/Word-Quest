import { describe, expect, it } from 'vitest';
import { SCREEN_CATALOG } from './mockData';

describe('screen catalog', () => {
  it('contains UI-01 through UI-37 exactly once', () => {
    const expected = Array.from({ length: 37 }, (_, index) => `UI-${String(index + 1).padStart(2, '0')}`);
    const actual = SCREEN_CATALOG.map((screen) => screen.uiId);

    expect(actual).toEqual(expected);
    expect(new Set(actual).size).toBe(37);
  });
});
