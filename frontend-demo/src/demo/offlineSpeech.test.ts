import { afterEach, describe, expect, it, vi } from 'vitest';
import { TABLET_GROUP_WORDS } from './tabletLibrary';
import { createBrowserMockSpeechRecognizer, createDefaultSpeechFixtures } from './offlineSpeech';

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('BrowserMockSpeechRecognizer', () => {
  it('builds deterministic fixtures for the active library session', async () => {
    const words = [
      { ...TABLET_GROUP_WORDS[0], id: 'imported-1', definition: '保护', accepted: ['保护'] },
      { ...TABLET_GROUP_WORDS[1], id: 'imported-2', definition: '学习', accepted: ['学习'] },
    ];
    const recognizer = createBrowserMockSpeechRecognizer({
      fixtures: createDefaultSpeechFixtures(words),
      stageDelayMs: 0,
    });
    const options = { signal: new AbortController().signal, onStatus: () => undefined };

    await expect(recognizer.recognize('imported-1', options)).resolves.toEqual({
      kind: 'success',
      transcript: '保护',
    });
    await expect(recognizer.recognize('imported-2', options)).resolves.toEqual({
      kind: 'success',
      transcript: '完全无关',
    });
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])(
    'rejects invalid stage delay %s at factory creation',
    (stageDelayMs) => {
      expect(() => createBrowserMockSpeechRecognizer({ stageDelayMs })).toThrow(
        new RangeError('stageDelayMs must be a finite non-negative number.'),
      );
    },
  );

  it('emits listening then transcribing before returning a successful transcript', async () => {
    const statuses: string[] = [];
    const recognizer = createBrowserMockSpeechRecognizer({
      fixtures: { word: { kind: 'success', transcript: '恐龙' } },
      stageDelayMs: 0,
    });

    await expect(
      recognizer.recognize('word', {
        signal: new AbortController().signal,
        onStatus: (status) => statuses.push(status),
      }),
    ).resolves.toEqual({ kind: 'success', transcript: '恐龙' });
    expect(statuses).toEqual(['listening', 'transcribing']);
  });

  it('builds deterministic accepted and intentionally wrong default transcripts', async () => {
    const recognizer = createBrowserMockSpeechRecognizer({ stageDelayMs: 0 });
    const options = { signal: new AbortController().signal, onStatus: () => undefined };

    await expect(recognizer.recognize(TABLET_GROUP_WORDS[0].id, options)).resolves.toEqual({
      kind: 'success',
      transcript: TABLET_GROUP_WORDS[0].accepted[0] ?? TABLET_GROUP_WORDS[0].definition,
    });
    await expect(recognizer.recognize(TABLET_GROUP_WORDS[1].id, options)).resolves.toEqual({
      kind: 'success',
      transcript: '完全无关',
    });
  });

  it('returns a shallow fixture copy so caller mutation cannot pollute later recognition', async () => {
    const fixture = { kind: 'success' as const, transcript: '恐龙' };
    const recognizer = createBrowserMockSpeechRecognizer({
      fixtures: { word: fixture },
      stageDelayMs: 0,
    });
    const options = { signal: new AbortController().signal, onStatus: () => undefined };

    const firstResult = await recognizer.recognize('word', options);
    expect(firstResult).not.toBe(fixture);
    if (firstResult.kind !== 'success') {
      throw new Error('Expected a successful fixture result.');
    }
    firstResult.transcript = '已污染';

    const secondResult = await recognizer.recognize('word', options);
    expect(secondResult).toEqual({ kind: 'success', transcript: '恐龙' });
    expect(secondResult).not.toBe(firstResult);
  });

  it('returns no-speech without throwing', async () => {
    const recognizer = createBrowserMockSpeechRecognizer({
      fixtures: { word: { kind: 'no-speech' } },
      stageDelayMs: 0,
    });

    await expect(
      recognizer.recognize('word', {
        signal: new AbortController().signal,
        onStatus: () => undefined,
      }),
    ).resolves.toEqual({ kind: 'no-speech' });
  });

  it('returns an unavailable fixture reason without throwing', async () => {
    const recognizer = createBrowserMockSpeechRecognizer({
      fixtures: { word: { kind: 'unavailable', reason: 'model missing' } },
      stageDelayMs: 0,
    });

    await expect(
      recognizer.recognize('word', {
        signal: new AbortController().signal,
        onStatus: () => undefined,
      }),
    ).resolves.toEqual({ kind: 'unavailable', reason: 'model missing' });
  });

  it('returns unavailable when the requested fixture is missing', async () => {
    const recognizer = createBrowserMockSpeechRecognizer({ fixtures: {}, stageDelayMs: 0 });

    await expect(
      recognizer.recognize('unknown-word', {
        signal: new AbortController().signal,
        onStatus: () => undefined,
      }),
    ).resolves.toEqual({
      kind: 'unavailable',
      reason: 'Missing fixture for unknown-word',
    });
  });

  it('rejects with AbortError before recognition starts', async () => {
    const controller = new AbortController();
    const onStatus = vi.fn();
    const recognizer = createBrowserMockSpeechRecognizer({
      fixtures: { word: { kind: 'success', transcript: '恐龙' } },
      stageDelayMs: 10,
    });
    controller.abort();

    await expect(
      recognizer.recognize('word', { signal: controller.signal, onStatus }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(onStatus).not.toHaveBeenCalled();
  });

  it('clears the active delay and rejects with AbortError when cancelled mid-recognition', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const onStatus = vi.fn();
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    const recognizer = createBrowserMockSpeechRecognizer({
      fixtures: { word: { kind: 'success', transcript: '恐龙' } },
      stageDelayMs: 50,
    });

    const pending = recognizer.recognize('word', { signal: controller.signal, onStatus });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(onStatus.mock.calls.flat()).toEqual(['listening']);
    expect(clearTimeoutSpy).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('supports zero-delay stages through global timers', async () => {
    vi.useFakeTimers();
    const onStatus = vi.fn();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const recognizer = createBrowserMockSpeechRecognizer({
      fixtures: { word: { kind: 'success', transcript: '恐龙' } },
      stageDelayMs: 0,
    });

    const pending = recognizer.recognize('word', {
      signal: new AbortController().signal,
      onStatus,
    });
    await vi.runAllTimersAsync();

    await expect(pending).resolves.toEqual({ kind: 'success', transcript: '恐龙' });
    expect(onStatus.mock.calls.flat()).toEqual(['listening', 'transcribing']);
    expect(setTimeoutSpy).toHaveBeenCalledTimes(2);
    expect(setTimeoutSpy).toHaveBeenNthCalledWith(1, expect.any(Function), 0);
    expect(setTimeoutSpy).toHaveBeenNthCalledWith(2, expect.any(Function), 0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
