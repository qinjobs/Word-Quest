/** @vitest-environment jsdom */

import { StrictMode, useCallback, useEffect } from 'react';
import { render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OfflineWordTts, WordTtsStateEvent } from './contract';
import { useOfflineWordTts } from './useOfflineWordTts';

function createTts() {
  let listener: ((event: WordTtsStateEvent) => void) | undefined;
  const unsubscribe = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const tts = {
    speak: vi.fn(async () => ({ kind: 'queued' as const, utteranceId: 'word-1' })),
    stop: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    dispose: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    onState: vi.fn(async (nextListener: (event: WordTtsStateEvent) => void) => {
      listener = nextListener;
      return unsubscribe;
    }),
  } satisfies OfflineWordTts;
  return { tts, unsubscribe, emit: (event: WordTtsStateEvent) => listener?.(event) };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useOfflineWordTts', () => {
  it('tracks the active utterance and disposes the native bridge on unmount', async () => {
    const runtime = createTts();
    let speak!: (lemma: string) => Promise<void>;
    let status = 'idle';

    function Probe() {
      const factory = useCallback(() => runtime.tts, []);
      const controller = useOfflineWordTts(factory);
      useEffect(() => {
        speak = controller.speak;
        status = controller.status;
      }, [controller.speak, controller.status]);
      return null;
    }

    const { unmount } = render(<Probe />);
    await waitFor(() => expect(runtime.tts.onState).toHaveBeenCalledTimes(1));

    await speak('range');
    await waitFor(() => expect(status).toBe('queued'));
    runtime.emit({ utteranceId: 'other-word', status: 'done' });
    expect(status).toBe('queued');
    runtime.emit({ utteranceId: 'word-1', status: 'started' });
    await waitFor(() => expect(status).toBe('started'));
    runtime.emit({ utteranceId: 'word-1', status: 'done' });
    await waitFor(() => expect(status).toBe('done'));

    unmount();

    await waitFor(() => expect(runtime.tts.stop).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(runtime.unsubscribe).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(runtime.tts.dispose).toHaveBeenCalledTimes(1));
  });

  it('recreates a fresh bridge for the second StrictMode effect setup', async () => {
    const first = createTts();
    const second = createTts();
    const factory = vi.fn().mockReturnValueOnce(first.tts).mockReturnValueOnce(second.tts);
    const activeInstances: Array<OfflineWordTts | null> = [];

    function Probe() {
      const stableFactory = useCallback(factory, []);
      const controller = useOfflineWordTts(stableFactory);
      useEffect(() => { activeInstances.push(controller.tts); }, [controller.tts]);
      return null;
    }

    const { unmount } = render(<StrictMode><Probe /></StrictMode>);
    await waitFor(() => expect(factory).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(activeInstances.at(-1)).toBe(second.tts));
    expect(first.tts.dispose).toHaveBeenCalledTimes(1);
    expect(second.tts.dispose).not.toHaveBeenCalled();

    unmount();
    await waitFor(() => expect(second.tts.dispose).toHaveBeenCalledTimes(1));
  });
});
