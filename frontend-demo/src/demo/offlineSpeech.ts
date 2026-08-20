import { TABLET_GROUP_WORDS } from './tabletLibrary';
import type { ChallengeWord } from './types';

export type OfflineSpeechStatus = 'listening' | 'transcribing';

export type OfflineSpeechResult =
  | { kind: 'success'; transcript: string }
  | { kind: 'no-speech' }
  | { kind: 'unavailable'; reason: string };

export interface OfflineSpeechRecognizer {
  recognize(
    wordId: string,
    options: {
      signal: AbortSignal;
      onStatus: (status: OfflineSpeechStatus) => void;
    },
  ): Promise<OfflineSpeechResult>;
}

type FixtureMap = Record<string, OfflineSpeechResult>;

export const createDefaultSpeechFixtures = (words: readonly ChallengeWord[]): FixtureMap => Object.fromEntries(
  words.map((word, index) => [
    word.id,
    index % 4 === 1
      ? { kind: 'success', transcript: '完全无关' }
      : { kind: 'success', transcript: word.accepted[0] ?? word.definition },
  ]),
);

const DEFAULT_FIXTURES: FixtureMap = createDefaultSpeechFixtures(TABLET_GROUP_WORDS);

function abortError(): DOMException {
  return new DOMException('Recognition cancelled.', 'AbortError');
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
  {
    fixtures = DEFAULT_FIXTURES,
    stageDelayMs = 260,
  }: { fixtures?: FixtureMap; stageDelayMs?: number } = {},
): OfflineSpeechRecognizer {
  if (!Number.isFinite(stageDelayMs) || stageDelayMs < 0) {
    throw new RangeError('stageDelayMs must be a finite non-negative number.');
  }

  return {
    async recognize(wordId, { signal, onStatus }) {
      if (signal.aborted) {
        throw abortError();
      }

      const fixture = fixtures[wordId];
      if (!fixture) {
        return { kind: 'unavailable', reason: `Missing fixture for ${wordId}` };
      }

      onStatus('listening');
      await wait(stageDelayMs, signal);
      onStatus('transcribing');
      await wait(stageDelayMs, signal);
      return { ...fixture };
    },
  };
}
