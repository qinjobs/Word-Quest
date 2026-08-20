import { describe, expect, it, vi } from 'vitest';
import type { OfflineSpeechRecognizer } from './contract';
import { createRecognizer } from './createRecognizer';

const createFakeRecognizer = (): OfflineSpeechRecognizer => ({
  prepare: vi.fn(async () => undefined),
  recognize: vi.fn(async () => ({ kind: 'no-speech' as const })),
  playLastAttempt: vi.fn(async () => ({ durationMs: 1_000 })),
  clearLastAttempt: vi.fn(async () => undefined),
  dispose: vi.fn(async () => undefined),
});

const createDependencies = (overrides: Record<string, unknown> = {}) => {
  const mockRecognizer = createFakeRecognizer();
  const webRecognizer = createFakeRecognizer();
  const createMockRecognizer = vi.fn(() => mockRecognizer);
  const loadWebRecognizer = vi.fn(async () => webRecognizer);
  return {
    query: new URLSearchParams(),
    isProduction: false,
    platform: { supportsWebOfflineAsr: () => true },
    createMockRecognizer,
    loadWebRecognizer,
    ...overrides,
  };
};

describe('createRecognizer', () => {
  it('uses review Mock without importing the Web runtime', async () => {
    const dependencies = createDependencies({ query: new URLSearchParams('review=1&asr=web') });

    const runtime = createRecognizer(dependencies);
    await runtime.recognizer.prepare(new AbortController().signal);

    expect(runtime.kind).toBe('mock');
    expect(dependencies.createMockRecognizer).toHaveBeenCalledOnce();
    expect(dependencies.loadWebRecognizer).not.toHaveBeenCalled();
  });

  it('accepts asr=mock only in a non-production QA build', async () => {
    const qaDependencies = createDependencies({ query: new URLSearchParams('asr=mock') });
    const productionDependencies = createDependencies({
      query: new URLSearchParams('asr=mock'),
      isProduction: true,
    });

    const qaRuntime = createRecognizer(qaDependencies);
    const productionRuntime = createRecognizer(productionDependencies);
    await productionRuntime.recognizer.prepare(new AbortController().signal);

    expect(qaRuntime.kind).toBe('mock');
    expect(qaDependencies.createMockRecognizer).toHaveBeenCalledOnce();
    expect(productionRuntime.kind).toBe('web');
    expect(productionDependencies.loadWebRecognizer).toHaveBeenCalledOnce();
  });

  it('creates a lazy Web adapter when the browser supports offline ASR', async () => {
    const dependencies = createDependencies();
    const runtime = createRecognizer(dependencies);
    const progress = vi.fn();

    expect(runtime.kind).toBe('web');
    expect(dependencies.loadWebRecognizer).not.toHaveBeenCalled();

    await runtime.recognizer.prepare(new AbortController().signal, progress);

    expect(dependencies.loadWebRecognizer).toHaveBeenCalledOnce();
    expect(dependencies.createMockRecognizer).not.toHaveBeenCalled();
    expect(dependencies.loadWebRecognizer.mock.results[0]?.value).resolves.toBeDefined();
  });

  it('selects the native Android adapter before the Web adapter', async () => {
    const nativeRecognizer = createFakeRecognizer();
    const loadNativeRecognizer = vi.fn(async () => nativeRecognizer);
    const dependencies = createDependencies({
      platform: {
        supportsNativeAndroid: () => true,
        supportsWebOfflineAsr: () => true,
      },
      loadNativeRecognizer,
    });

    const runtime = createRecognizer(dependencies);
    await runtime.recognizer.prepare(new AbortController().signal);

    expect(runtime.kind).toBe('android');
    expect(loadNativeRecognizer).toHaveBeenCalledOnce();
    expect(dependencies.loadWebRecognizer).not.toHaveBeenCalled();
  });

  it('returns a stable unsupported recognizer when browser prerequisites are absent', async () => {
    const dependencies = createDependencies({
      platform: { supportsWebOfflineAsr: () => false },
    });
    const runtime = createRecognizer(dependencies);
    const status = vi.fn();

    await expect(runtime.recognizer.prepare(new AbortController().signal)).rejects.toMatchObject({
      code: 'PLATFORM_UNSUPPORTED',
    });
    await expect(runtime.recognizer.recognize({
      signal: new AbortController().signal,
      onStatus: status,
    })).resolves.toEqual({ kind: 'unavailable', code: 'PLATFORM_UNSUPPORTED' });

    expect(runtime.kind).toBe('unsupported');
    expect(status).toHaveBeenCalledWith('unavailable');
    expect(dependencies.loadWebRecognizer).not.toHaveBeenCalled();
  });
});
