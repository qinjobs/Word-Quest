import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveBrowserMockSpeechResult } from '../speech/mock/mockRecognizer';
import type { OfflineSpeechResult } from '../speech/contract';
import { createBrowserMockSpeechRecognizer } from './offlineSpeech';

const resolverCases = [
  {
    name: 'prioritizes missing active word over no-speech',
    input: { scenario: 'no-speech', activeWord: undefined, wordIndex: -1 },
    expected: { kind: 'unavailable', code: 'MODEL_NOT_READY' },
  },
  {
    name: 'uses the first accepted answer in a normal scenario',
    input: { scenario: null, activeWord: { definition: '定义', accepted: ['首选', '备选'] }, wordIndex: 0 },
    expected: { kind: 'success', transcript: '首选' },
  },
  {
    name: 'falls back to the definition when no accepted answer exists',
    input: { scenario: null, activeWord: { definition: '定义', accepted: [] }, wordIndex: 0 },
    expected: { kind: 'success', transcript: '定义' },
  },
  {
    name: 'uses the deterministic wrong transcript for every fourth second word',
    input: { scenario: null, activeWord: { definition: '定义', accepted: ['首选'] }, wordIndex: 1 },
    expected: { kind: 'success', transcript: '完全无关' },
  },
  {
    name: 'returns no-speech for the no-speech scenario',
    input: { scenario: 'no-speech', activeWord: { definition: '定义', accepted: ['首选'] }, wordIndex: 0 },
    expected: { kind: 'no-speech' },
  },
  {
    name: 'returns unavailable for the unavailable scenario',
    input: { scenario: 'unavailable', activeWord: { definition: '定义', accepted: ['首选'] }, wordIndex: 0 },
    expected: { kind: 'unavailable', code: 'MODEL_NOT_READY' },
  },
  {
    name: 'returns microphone permission denial for the permission scenario',
    input: { scenario: 'permission-denied', activeWord: { definition: '定义', accepted: ['首选'] }, wordIndex: 0 },
    expected: { kind: 'unavailable', code: 'MIC_PERMISSION_DENIED' },
  },
] satisfies Array<{
  name: string;
  input: Parameters<typeof resolveBrowserMockSpeechResult>[0];
  expected: OfflineSpeechResult;
}>;

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('BrowserMockSpeechRecognizer', () => {
  it.each(resolverCases)('$name', ({ input, expected }) => {
    expect(resolveBrowserMockSpeechResult(input)).toEqual(expected);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])(
    'rejects invalid stage delay %s at factory creation',
    (stageDelayMs) => {
      expect(() =>
        createBrowserMockSpeechRecognizer({
          result: { kind: 'success', transcript: '恐龙' },
          stageDelayMs,
        }),
      ).toThrow(new RangeError('stageDelayMs must be a finite non-negative number.'));
    },
  );

  it('emits listening then transcribing before returning a successful transcript', async () => {
    const statuses: string[] = [];
    const recognizer = createBrowserMockSpeechRecognizer({
      result: { kind: 'success', transcript: '恐龙' },
      stageDelayMs: 0,
    });

    await expect(
      recognizer.recognize({
        signal: new AbortController().signal,
        onStatus: (status) => statuses.push(status),
      }),
    ).resolves.toEqual({ kind: 'success', transcript: '恐龙' });
    expect(statuses).toEqual(['listening', 'transcribing']);
  });

  it('reports completion from prepare and supports disposal', async () => {
    const recognizer = createBrowserMockSpeechRecognizer({
      result: { kind: 'success', transcript: '恐龙' },
    });
    const onProgress = vi.fn();

    await expect(recognizer.prepare(new AbortController().signal, onProgress)).resolves.toBeUndefined();
    await expect(recognizer.dispose()).resolves.toBeUndefined();
    expect(onProgress).toHaveBeenCalledWith({ downloadedBytes: 1, totalBytes: 1 });
  });

  it('returns a shallow result copy so caller mutation cannot pollute later recognition', async () => {
    const result = { kind: 'success' as const, transcript: '恐龙' };
    const recognizer = createBrowserMockSpeechRecognizer({ result, stageDelayMs: 0 });
    const options = { signal: new AbortController().signal, onStatus: () => undefined };

    const firstResult = await recognizer.recognize(options);
    expect(firstResult).not.toBe(result);
    if (firstResult.kind !== 'success') {
      throw new Error('Expected a successful result.');
    }
    firstResult.transcript = '已污染';

    const secondResult = await recognizer.recognize(options);
    expect(secondResult).toEqual({ kind: 'success', transcript: '恐龙' });
    expect(secondResult).not.toBe(firstResult);
  });

  it('returns no-speech without throwing', async () => {
    const recognizer = createBrowserMockSpeechRecognizer({
      result: { kind: 'no-speech' },
      stageDelayMs: 0,
    });

    await expect(
      recognizer.recognize({
        signal: new AbortController().signal,
        onStatus: () => undefined,
      }),
    ).resolves.toEqual({ kind: 'no-speech' });
  });

  it('returns an unavailable result code without throwing', async () => {
    const recognizer = createBrowserMockSpeechRecognizer({
      result: { kind: 'unavailable', code: 'MODEL_NOT_READY' },
      stageDelayMs: 0,
    });

    await expect(
      recognizer.recognize({
        signal: new AbortController().signal,
        onStatus: () => undefined,
      }),
    ).resolves.toEqual({ kind: 'unavailable', code: 'MODEL_NOT_READY' });
  });

  it('rejects with AbortError before preparation starts', async () => {
    const controller = new AbortController();
    const onProgress = vi.fn();
    const recognizer = createBrowserMockSpeechRecognizer({
      result: { kind: 'success', transcript: '恐龙' },
    });
    controller.abort();

    await expect(recognizer.prepare(controller.signal, onProgress)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('rejects with AbortError before recognition starts', async () => {
    const controller = new AbortController();
    const onStatus = vi.fn();
    const recognizer = createBrowserMockSpeechRecognizer({
      result: { kind: 'success', transcript: '恐龙' },
      stageDelayMs: 10,
    });
    controller.abort();

    await expect(
      recognizer.recognize({ signal: controller.signal, onStatus }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(onStatus).not.toHaveBeenCalled();
  });

  it('clears the active delay and rejects with AbortError when cancelled mid-recognition', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const onStatus = vi.fn();
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    const recognizer = createBrowserMockSpeechRecognizer({
      result: { kind: 'success', transcript: '恐龙' },
      stageDelayMs: 50,
    });

    const pending = recognizer.recognize({ signal: controller.signal, onStatus });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(onStatus.mock.calls.flat()).toEqual(['listening']);
    expect(clearTimeoutSpy).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('supports zero-delay stages through global timers', async () => {
    vi.useFakeTimers();
    const onStatus = vi.fn();
    const onPartial = vi.fn();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const recognizer = createBrowserMockSpeechRecognizer({
      result: { kind: 'success', transcript: '恐龙' },
      stageDelayMs: 0,
    });

    const pending = recognizer.recognize({
      signal: new AbortController().signal,
      onStatus,
      onPartial,
    });
    await vi.runAllTimersAsync();

    await expect(pending).resolves.toEqual({ kind: 'success', transcript: '恐龙' });
    expect(onStatus.mock.calls.flat()).toEqual(['listening', 'transcribing']);
    expect(onPartial).toHaveBeenCalledWith('恐龙');
    expect(setTimeoutSpy).toHaveBeenCalledTimes(2);
    expect(setTimeoutSpy).toHaveBeenNthCalledWith(1, expect.any(Function), 0);
    expect(setTimeoutSpy).toHaveBeenNthCalledWith(2, expect.any(Function), 0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
