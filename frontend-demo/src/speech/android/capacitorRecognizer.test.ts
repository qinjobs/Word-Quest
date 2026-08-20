import { describe, expect, it, vi } from 'vitest';
import type { OfflineSpeechResult } from '../contract';
import {
  CapacitorSherpaOnnxRecognizer,
  type SherpaOnnxPlugin,
} from './capacitorRecognizer';

type Listener = (event: Record<string, unknown>) => void;

const createPlugin = () => {
  const listeners = new Map<string, Listener[]>();
  const removed = vi.fn(async () => undefined);
  const plugin = {
    prepare: vi.fn(async () => ({ runtimeVersion: '1.13.4', modelVersion: '2023-02-23' })),
    start: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    playLastAttempt: vi.fn(async () => ({ durationMs: 1_240 })),
    clearLastAttempt: vi.fn(async () => undefined),
    release: vi.fn(async () => undefined),
    addListener: vi.fn(async (eventName: string, listener: Listener) => {
      listeners.set(eventName, [...(listeners.get(eventName) ?? []), listener]);
      return { remove: removed };
    }),
  } as unknown as SherpaOnnxPlugin;
  return {
    plugin,
    removed,
    emit(eventName: string, event: Record<string, unknown>) {
      for (const listener of listeners.get(eventName) ?? []) listener(event);
    },
  };
};

const recognitionOptions = (controller = new AbortController()) => ({
  signal: controller.signal,
  onStatus: vi.fn(),
  onPartial: vi.fn(),
});

describe('CapacitorSherpaOnnxRecognizer', () => {
  it('prepares the native runtime without exposing model details to the learning flow', async () => {
    const { plugin } = createPlugin();
    const recognizer = new CapacitorSherpaOnnxRecognizer({ plugin });

    await recognizer.prepare(new AbortController().signal);

    expect(plugin.prepare).toHaveBeenCalledOnce();
  });

  it('starts one opaque session and only accepts matching status, partial, and final events', async () => {
    const runtime = createPlugin();
    const recognizer = new CapacitorSherpaOnnxRecognizer({
      plugin: runtime.plugin,
      createSessionId: () => 'native-session-1',
    });
    const options = recognitionOptions();

    await recognizer.prepare(new AbortController().signal);

    const resultPromise = recognizer.recognize(options);
    await vi.waitFor(() => expect(runtime.plugin.start).toHaveBeenCalledOnce());
    expect(runtime.plugin.start).toHaveBeenCalledWith({
      sessionId: 'native-session-1',
      maxDurationMs: 5_000,
      noSpeechTimeoutMs: 3_000,
      trailingSilenceMs: 800,
    });

    runtime.emit('speechState', { sessionId: 'different-session', status: 'listening', partial: '忽略' });
    runtime.emit('speechFinal', { sessionId: 'different-session', kind: 'success', transcript: '忽略' });
    expect(options.onStatus).not.toHaveBeenCalled();
    expect(options.onPartial).not.toHaveBeenCalled();

    runtime.emit('speechState', { sessionId: 'native-session-1', status: 'listening', partial: '范' });
    runtime.emit('speechFinal', { sessionId: 'native-session-1', kind: 'success', transcript: '范围' });

    await expect(resultPromise).resolves.toEqual({ kind: 'success', transcript: '范围' } satisfies OfflineSpeechResult);
    expect(options.onStatus).toHaveBeenCalledWith('listening');
    expect(options.onPartial).toHaveBeenCalledWith('范');
    expect(runtime.removed).toHaveBeenCalledTimes(3);
  });

  it('maps native errors to the unified error code without advancing a result', async () => {
    const runtime = createPlugin();
    const recognizer = new CapacitorSherpaOnnxRecognizer({
      plugin: runtime.plugin,
      createSessionId: () => 'native-session-2',
    });

    await recognizer.prepare(new AbortController().signal);

    const resultPromise = recognizer.recognize(recognitionOptions());
    await vi.waitFor(() => expect(runtime.plugin.start).toHaveBeenCalledOnce());
    runtime.emit('speechError', { sessionId: 'native-session-2', code: 'MIC_PERMISSION_DENIED' });

    await expect(resultPromise).resolves.toEqual({ kind: 'unavailable', code: 'MIC_PERMISSION_DENIED' });
    expect(runtime.plugin.cancel).toHaveBeenCalledWith({ sessionId: 'native-session-2' });
  });

  it('keeps native answer audio opaque while exposing replay controls after a successful result', async () => {
    const runtime = createPlugin();
    const recognizer = new CapacitorSherpaOnnxRecognizer({
      plugin: runtime.plugin,
      createSessionId: () => 'native-session-replay',
    });

    await recognizer.prepare(new AbortController().signal);
    const resultPromise = recognizer.recognize(recognitionOptions());
    await vi.waitFor(() => expect(runtime.plugin.start).toHaveBeenCalledOnce());
    runtime.emit('speechFinal', {
      sessionId: 'native-session-replay',
      kind: 'success',
      transcript: '范围',
      replayDurationMs: 1_240,
    });

    await expect(resultPromise).resolves.toEqual({
      kind: 'success',
      transcript: '范围',
      replayDurationMs: 1_240,
    });
    await expect(recognizer.playLastAttempt()).resolves.toEqual({ durationMs: 1_240 });
    await recognizer.clearLastAttempt();
    expect(runtime.plugin.playLastAttempt).toHaveBeenCalledOnce();
    expect(runtime.plugin.clearLastAttempt).toHaveBeenCalledOnce();
  });

  it('cancels exactly once on abort and ignores a late final event', async () => {
    const runtime = createPlugin();
    const recognizer = new CapacitorSherpaOnnxRecognizer({
      plugin: runtime.plugin,
      createSessionId: () => 'native-session-3',
    });
    const controller = new AbortController();

    await recognizer.prepare(new AbortController().signal);
    const resultPromise = recognizer.recognize(recognitionOptions(controller));
    await vi.waitFor(() => expect(runtime.plugin.start).toHaveBeenCalledOnce());

    controller.abort();
    runtime.emit('speechFinal', { sessionId: 'native-session-3', kind: 'success', transcript: '范围' });

    await expect(resultPromise).rejects.toMatchObject({ name: 'AbortError' });
    expect(runtime.plugin.cancel).toHaveBeenCalledTimes(1);
    expect(runtime.removed).toHaveBeenCalledTimes(3);
  });

  it('releases native listeners and the plugin during disposal', async () => {
    const runtime = createPlugin();
    const recognizer = new CapacitorSherpaOnnxRecognizer({ plugin: runtime.plugin });

    await recognizer.prepare(new AbortController().signal);
    const resultPromise = recognizer.recognize(recognitionOptions());
    await vi.waitFor(() => expect(runtime.plugin.start).toHaveBeenCalledOnce());

    await recognizer.dispose();

    await expect(resultPromise).rejects.toMatchObject({ name: 'AbortError' });
    expect(runtime.plugin.cancel).toHaveBeenCalledOnce();
    expect(runtime.plugin.release).toHaveBeenCalledOnce();
    expect(runtime.removed).toHaveBeenCalledTimes(3);
  });
});
