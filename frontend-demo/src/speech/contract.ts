export const ASR_ERROR_CODES = [
  'NO_SPEECH',
  'MIC_PERMISSION_DENIED',
  'MIC_PERMISSION_BLOCKED',
  'MIC_IN_USE',
  'MODEL_NOT_READY',
  'MODEL_DOWNLOAD_FAILED',
  'MODEL_INTEGRITY_FAILED',
  'STORAGE_QUOTA_EXCEEDED',
  'ENGINE_INIT_FAILED',
  'ENGINE_RUNTIME_ERROR',
  'SESSION_CANCELLED',
  'PLATFORM_UNSUPPORTED',
] as const;

export type AsrErrorCode = typeof ASR_ERROR_CODES[number];

export type SpeechStatus =
  | 'preparing'
  | 'ready'
  | 'requesting-permission'
  | 'listening'
  | 'transcribing'
  | 'evaluating'
  | 'no-speech'
  | 'permission-denied'
  | 'unavailable'
  | 'cancelled';

export type OfflineSpeechResult =
  | { kind: 'success'; transcript: string; replayDurationMs?: number }
  | { kind: 'no-speech' }
  | {
      kind: 'unavailable';
      code: Exclude<AsrErrorCode, 'NO_SPEECH' | 'SESSION_CANCELLED'>;
    };

export interface PrepareProgress {
  downloadedBytes: number;
  totalBytes: number;
}

export interface RecognizeOptions {
  signal: AbortSignal;
  onStatus: (status: SpeechStatus) => void;
  onPartial?: (transcript: string) => void;
}

export interface OfflineSpeechRecognizer {
  prepare(signal: AbortSignal, onProgress?: (progress: PrepareProgress) => void): Promise<void>;
  recognize(options: RecognizeOptions): Promise<OfflineSpeechResult>;
  playLastAttempt(): Promise<{ durationMs: number }>;
  clearLastAttempt(): Promise<void>;
  dispose(): Promise<void>;
}

export class AsrError extends Error {
  readonly code: AsrErrorCode;
  readonly retryable: boolean;
  override readonly cause: unknown;

  constructor(
    code: AsrErrorCode,
    message: string,
    options: { retryable: boolean; cause?: unknown },
  ) {
    super(message);
    this.name = 'AsrError';
    this.code = code;
    this.retryable = options.retryable;
    this.cause = options.cause;
  }
}
