export const WORD_TTS_ERROR_CODES = [
  'VOICE_NOT_INSTALLED',
  'ENGINE_INIT_FAILED',
  'ENGINE_RUNTIME_ERROR',
  'PLATFORM_UNSUPPORTED',
] as const;

export type WordTtsErrorCode = typeof WORD_TTS_ERROR_CODES[number];
export type WordTtsState = 'started' | 'done' | 'error';

export interface WordTtsStateEvent {
  readonly utteranceId: string;
  readonly status: WordTtsState;
}

export type OfflineWordTtsResult =
  | { kind: 'queued'; utteranceId: string }
  | { kind: 'unavailable'; code: WordTtsErrorCode };

export interface OfflineWordTts {
  speak(lemma: string): Promise<OfflineWordTtsResult>;
  stop(): Promise<void>;
  dispose(): Promise<void>;
  onState(listener: (state: WordTtsStateEvent) => void): Promise<() => Promise<void>>;
}
