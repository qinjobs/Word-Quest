export const CUSTOM_STORAGE_KEY = 'word-quest-demo-custom-v1';

export type CustomWord = {
  id: string;
  lemma: string;
  definition: string;
};

export type CustomUiState = {
  customListName: string;
  customWords: CustomWord[];
  ruleApproved: boolean;
  answerFeedbackEnabled: boolean;
};

type StoredCustomUiState = CustomUiState & { version: 1 };

export const DEFAULT_CUSTOM_UI_STATE: CustomUiState = {
  customListName: '旅行必备词',
  customWords: [
    { id: 'custom-1', lemma: 'passport', definition: '护照' },
    { id: 'custom-2', lemma: 'luggage', definition: '行李' },
  ],
  ruleApproved: false,
  answerFeedbackEnabled: true,
};

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

const isBoundedText = (value: unknown, maximum: number): value is string => (
  typeof value === 'string' && value.trim().length > 0 && value.length <= maximum
);

const isCustomWord = (value: unknown): value is CustomWord => {
  if (!isRecord(value)) return false;
  return isBoundedText(value.id, 80)
    && isBoundedText(value.lemma, 80)
    && isBoundedText(value.definition, 160);
};

export const isValidCustomUiState = (value: unknown): value is CustomUiState => {
  if (!isRecord(value)) return false;
  return isBoundedText(value.customListName, 60)
    && Array.isArray(value.customWords)
    && value.customWords.length <= 500
    && value.customWords.every(isCustomWord)
    && new Set(value.customWords.map((word) => word.id)).size === value.customWords.length
    && typeof value.ruleApproved === 'boolean'
    && typeof value.answerFeedbackEnabled === 'boolean';
};

const cloneState = (state: CustomUiState): CustomUiState => ({
  ...state,
  customWords: state.customWords.map((word) => ({ ...word })),
});

export function loadCustomUiState(fallback = DEFAULT_CUSTOM_UI_STATE): {
  state: CustomUiState;
  available: boolean;
} {
  try {
    const raw = localStorage.getItem(CUSTOM_STORAGE_KEY);
    if (!raw) return { state: cloneState(fallback), available: true };
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== 1 || !isValidCustomUiState(parsed)) {
      return { state: cloneState(fallback), available: false };
    }
    return {
      state: {
        customListName: parsed.customListName.trim(),
        customWords: parsed.customWords.map((word) => ({
          id: word.id,
          lemma: word.lemma.trim(),
          definition: word.definition.trim(),
        })),
        ruleApproved: parsed.ruleApproved,
        answerFeedbackEnabled: parsed.answerFeedbackEnabled,
      },
      available: true,
    };
  } catch {
    return { state: cloneState(fallback), available: false };
  }
}

export function saveCustomUiState(state: CustomUiState): boolean {
  if (!isValidCustomUiState(state)) return false;
  const value: StoredCustomUiState = { version: 1, ...cloneState(state) };
  try {
    localStorage.setItem(CUSTOM_STORAGE_KEY, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function clearCustomUiState(): boolean {
  try {
    localStorage.removeItem(CUSTOM_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}
