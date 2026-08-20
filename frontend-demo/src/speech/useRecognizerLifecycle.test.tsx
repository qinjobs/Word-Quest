/** @vitest-environment jsdom */

import { StrictMode, useCallback, useEffect } from 'react';
import { render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OfflineSpeechRecognizer } from './contract';
import { useRecognizerLifecycle } from './useRecognizerLifecycle';

function createRecognizer(dispose = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)) {
  return {
    prepare: async () => undefined,
    recognize: async () => ({ kind: 'no-speech' as const }),
    playLastAttempt: async () => ({ durationMs: 1_000 }),
    clearLastAttempt: async () => undefined,
    dispose,
  } satisfies OfflineSpeechRecognizer;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useRecognizerLifecycle', () => {
  it('creates a fresh active recognizer for the second StrictMode effect setup', async () => {
    const first = createRecognizer();
    const second = createRecognizer();
    const factory = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const activeInstances: OfflineSpeechRecognizer[] = [];

    function Probe() {
      const recognizer = useRecognizerLifecycle(factory);
      useEffect(() => {
        if (recognizer) activeInstances.push(recognizer);
      }, [recognizer]);
      return null;
    }

    const { unmount } = render(<StrictMode><Probe /></StrictMode>);

    await waitFor(() => expect(factory).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(activeInstances.at(-1)).toBe(second));
    expect(first.dispose).toHaveBeenCalledTimes(1);
    expect(second.dispose).not.toHaveBeenCalled();

    unmount();

    await waitFor(() => expect(second.dispose).toHaveBeenCalledTimes(1));
    expect(first.dispose).toHaveBeenCalledTimes(1);
  });

  it('consumes disposal rejections without exposing native detail', async () => {
    const dispose = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('native engine detail'));
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    function Probe() {
      const factory = useCallback(() => createRecognizer(dispose), [dispose]);
      useRecognizerLifecycle(factory);
      return null;
    }

    const { unmount } = render(<Probe />);
    unmount();

    await waitFor(() => expect(report).toHaveBeenCalledWith('Offline speech recognizer cleanup failed.'));
    expect(report.mock.calls.flat().join(' ')).not.toContain('native engine detail');
  });
});
