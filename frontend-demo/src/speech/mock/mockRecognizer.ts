import type { OfflineSpeechRecognizer, OfflineSpeechResult } from '../contract';

export interface BrowserMockSpeechRecognizerOptions {
  result: OfflineSpeechResult;
  stageDelayMs?: number;
}

export type BrowserMockSpeechScenario = 'no-speech' | 'unavailable' | 'permission-denied' | null;

export interface BrowserMockSpeechWord {
  definition: string;
  accepted: readonly string[];
}

export function resolveBrowserMockSpeechResult({
  scenario,
  activeWord,
  wordIndex,
}: {
  scenario: BrowserMockSpeechScenario;
  activeWord: BrowserMockSpeechWord | undefined;
  wordIndex: number;
}): OfflineSpeechResult {
  if (!activeWord) {
    return { kind: 'unavailable', code: 'MODEL_NOT_READY' };
  }
  if (scenario === 'no-speech') {
    return { kind: 'no-speech' };
  }
  if (scenario === 'unavailable') {
    return { kind: 'unavailable', code: 'MODEL_NOT_READY' };
  }
  if (scenario === 'permission-denied') {
    return { kind: 'unavailable', code: 'MIC_PERMISSION_DENIED' };
  }
  return wordIndex % 4 === 1
    ? { kind: 'success', transcript: '完全无关' }
    : { kind: 'success', transcript: activeWord.accepted[0] ?? activeWord.definition };
}

function abortError(): DOMException {
  return new DOMException('Recognition cancelled.', 'AbortError');
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw abortError();
  }
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }

    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(abortError());
    };
    const timer = globalThis.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function createBrowserMockSpeechRecognizer(
  { result, stageDelayMs = 260 }: BrowserMockSpeechRecognizerOptions,
): OfflineSpeechRecognizer {
  if (!Number.isFinite(stageDelayMs) || stageDelayMs < 0) {
    throw new RangeError('stageDelayMs must be a finite non-negative number.');
  }

  return {
    async prepare(signal, onProgress) {
      throwIfAborted(signal);
      onProgress?.({ downloadedBytes: 1, totalBytes: 1 });
    },
    async recognize({ signal, onStatus, onPartial }) {
      throwIfAborted(signal);

      onStatus('listening');
      await wait(stageDelayMs, signal);
      onStatus('transcribing');
      await wait(stageDelayMs, signal);
      if (result.kind === 'success') {
        onPartial?.(result.transcript);
      }
      return { ...result };
    },
    async playLastAttempt() {
      throw new DOMException('Answer replay is unavailable in browser mock mode.', 'NotSupportedError');
    },
    async clearLastAttempt() {},
    async dispose() {},
  };
}
