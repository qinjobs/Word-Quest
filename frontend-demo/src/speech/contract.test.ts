import { describe, expect, it } from 'vitest';
import {
  ASR_ERROR_CODES,
  AsrError,
  type OfflineSpeechRecognizer,
  type SpeechStatus,
} from './contract';

describe('speech contract', () => {
  it('exposes only the approved public error codes', () => {
    expect(ASR_ERROR_CODES).toEqual([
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
    ]);
  });

  it('keeps native causes private while preserving a stable code', () => {
    const nativeCause = new Error('native engine detail');
    const error = new AsrError('ENGINE_RUNTIME_ERROR', '本次识别失败，请重试', {
      retryable: true,
      cause: nativeCause,
    });
    expect(error.code).toBe('ENGINE_RUNTIME_ERROR');
    expect(error.retryable).toBe(true);
    expect(error.cause).toBe(nativeCause);
    expect(error.message).not.toContain('native engine detail');
  });

  it('defines a word-agnostic recognizer interface', () => {
    const statuses: SpeechStatus[] = [];
    const recognizer: OfflineSpeechRecognizer = {
      prepare: async () => undefined,
      recognize: async ({ onStatus }) => {
        onStatus('listening');
        return { kind: 'success', transcript: '范围' };
      },
      playLastAttempt: async () => ({ durationMs: 1_000 }),
      clearLastAttempt: async () => undefined,
      dispose: async () => undefined,
    };
    return expect(recognizer.recognize({
      signal: new AbortController().signal,
      onStatus: (status) => statuses.push(status),
    })).resolves.toEqual({ kind: 'success', transcript: '范围' }).then(() => {
      expect(statuses).toEqual(['listening']);
    });
  });
});
