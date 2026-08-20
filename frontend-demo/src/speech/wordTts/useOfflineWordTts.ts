import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  OfflineWordTts,
  OfflineWordTtsResult,
  WordTtsErrorCode,
  WordTtsState,
  WordTtsStateEvent,
} from './contract';

export type WordTtsPlaybackStatus = 'idle' | 'queued' | WordTtsState | 'unavailable';

export interface OfflineWordTtsController {
  readonly tts: OfflineWordTts | null;
  readonly status: WordTtsPlaybackStatus;
  readonly errorCode: WordTtsErrorCode | null;
  speak(lemma: string): Promise<void>;
  stop(): Promise<void>;
}

function reportCleanupFailure(): void {
  console.error('Offline word pronunciation cleanup failed.');
}

function settleCleanup(operation: () => Promise<void>): void {
  try {
    void operation().catch(reportCleanupFailure);
  } catch {
    reportCleanupFailure();
  }
}

/**
 * Owns the native pronunciation bridge for a mounted screen. It filters state
 * events by utterance ID so late callbacks from a previous tap cannot change
 * the current UI-17 status.
 */
export function useOfflineWordTts(
  createTts: () => OfflineWordTts,
): OfflineWordTtsController {
  const [tts, setTts] = useState<OfflineWordTts | null>(null);
  const [status, setStatus] = useState<WordTtsPlaybackStatus>('idle');
  const [errorCode, setErrorCode] = useState<WordTtsErrorCode | null>(null);
  const activeTtsRef = useRef<OfflineWordTts | null>(null);
  const activeUtteranceIdRef = useRef<string | null>(null);
  const bufferedStatesRef = useRef(new Map<string, WordTtsState>());

  useEffect(() => {
    const currentTts = createTts();
    let disposed = false;
    let removeListener: (() => Promise<void>) | undefined;

    activeTtsRef.current = currentTts;
    activeUtteranceIdRef.current = null;
    bufferedStatesRef.current.clear();
    setTts(currentTts);
    setStatus('idle');
    setErrorCode(null);

    void currentTts.onState((event: WordTtsStateEvent) => {
      bufferedStatesRef.current.set(event.utteranceId, event.status);
      if (!disposed && activeUtteranceIdRef.current === event.utteranceId) {
        setStatus(event.status);
      }
    }).then((remove) => {
      if (disposed) {
        settleCleanup(remove);
      } else {
        removeListener = remove;
      }
    }).catch(reportCleanupFailure);

    return () => {
      disposed = true;
      if (activeTtsRef.current === currentTts) {
        activeTtsRef.current = null;
        activeUtteranceIdRef.current = null;
        bufferedStatesRef.current.clear();
      }
      if (removeListener) settleCleanup(removeListener);
      settleCleanup(() => currentTts.stop());
      settleCleanup(() => currentTts.dispose());
    };
  }, [createTts]);

  const speak = useCallback(async (lemma: string): Promise<void> => {
    const currentTts = activeTtsRef.current;
    if (!currentTts) {
      setStatus('unavailable');
      setErrorCode('PLATFORM_UNSUPPORTED');
      return;
    }

    let result: OfflineWordTtsResult;
    try {
      result = await currentTts.speak(lemma);
    } catch {
      if (activeTtsRef.current === currentTts) {
        setStatus('unavailable');
        setErrorCode('ENGINE_RUNTIME_ERROR');
      }
      return;
    }
    if (activeTtsRef.current !== currentTts) return;

    if (result.kind === 'unavailable') {
      setStatus('unavailable');
      setErrorCode(result.code);
      return;
    }

    activeUtteranceIdRef.current = result.utteranceId;
    setErrorCode(null);
    setStatus(bufferedStatesRef.current.get(result.utteranceId) ?? 'queued');
  }, []);

  const stop = useCallback(async (): Promise<void> => {
    const currentTts = activeTtsRef.current;
    activeUtteranceIdRef.current = null;
    bufferedStatesRef.current.clear();
    setStatus('idle');
    setErrorCode(null);
    if (!currentTts) return;
    try {
      await currentTts.stop();
    } catch {
      if (activeTtsRef.current === currentTts) {
        setStatus('unavailable');
        setErrorCode('ENGINE_RUNTIME_ERROR');
      }
    }
  }, []);

  return { tts, status, errorCode, speak, stop };
}
