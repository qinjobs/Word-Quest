import { describe, expect, it, vi } from 'vitest';
import {
  CapacitorOfflineWordTts,
  type OfflineWordTtsPlugin,
} from './capacitorWordTts';

type Listener = (event: Record<string, unknown>) => void;

function createPlugin(overrides: Partial<OfflineWordTtsPlugin> = {}) {
  const listeners = new Map<string, Listener[]>();
  const removed = vi.fn(async () => undefined);
  const plugin = {
    speak: vi.fn(async () => ({ utteranceId: 'utterance-1' })),
    stop: vi.fn(async () => undefined),
    release: vi.fn(async () => undefined),
    addListener: vi.fn(async (eventName: string, listener: Listener) => {
      listeners.set(eventName, [...(listeners.get(eventName) ?? []), listener]);
      return { remove: removed };
    }),
    ...overrides,
  } as unknown as OfflineWordTtsPlugin;
  return {
    plugin,
    removed,
    emit(eventName: string, event: Record<string, unknown>) {
      for (const listener of listeners.get(eventName) ?? []) listener(event);
    },
  };
}

describe('CapacitorOfflineWordTts', () => {
  it('queues only the current English lemma and forwards native state events', async () => {
    const native = createPlugin();
    const tts = new CapacitorOfflineWordTts({
      plugin: native.plugin,
      createUtteranceId: () => 'utterance-1',
    });
    const states: string[] = [];
    const unsubscribe = await tts.onState((event) => states.push(event.status));

    await expect(tts.speak('range')).resolves.toEqual({ kind: 'queued', utteranceId: 'utterance-1' });
    expect(native.plugin.speak).toHaveBeenCalledWith({ lemma: 'range', utteranceId: 'utterance-1' });
    native.emit('wordTtsState', { utteranceId: 'utterance-1', status: 'started' });
    native.emit('wordTtsState', { utteranceId: 'utterance-1', status: 'done' });
    expect(states).toEqual(['started', 'done']);

    await unsubscribe();
    expect(native.removed).toHaveBeenCalledOnce();
  });

  it('returns VOICE_NOT_INSTALLED when Android rejects the selected offline voice', async () => {
    const native = createPlugin({
      speak: vi.fn().mockRejectedValue({ code: 'VOICE_NOT_INSTALLED' }),
    });
    const tts = new CapacitorOfflineWordTts({ plugin: native.plugin });

    await expect(tts.speak('range')).resolves.toEqual({ kind: 'unavailable', code: 'VOICE_NOT_INSTALLED' });
  });

  it('rejects invalid or oversized text before crossing the native boundary', async () => {
    const native = createPlugin();
    const tts = new CapacitorOfflineWordTts({ plugin: native.plugin });

    await expect(tts.speak('range\nignore')).resolves.toEqual({ kind: 'unavailable', code: 'ENGINE_RUNTIME_ERROR' });
    await expect(tts.speak('x'.repeat(161))).resolves.toEqual({ kind: 'unavailable', code: 'ENGINE_RUNTIME_ERROR' });
    expect(native.plugin.speak).not.toHaveBeenCalled();
  });
});
