import type { PluginListenerHandle } from '@capacitor/core';
import {
  OfflineWordTts,
  type NativeWordTtsStateEvent,
  type OfflineWordTtsPlugin,
} from './OfflineWordTtsPlugin';
import {
  WORD_TTS_ERROR_CODES,
  type OfflineWordTts as OfflineWordTtsContract,
  type OfflineWordTtsResult,
  type WordTtsErrorCode,
  type WordTtsStateEvent,
} from '../wordTts/contract';

export type { OfflineWordTtsPlugin } from './OfflineWordTtsPlugin';

export interface CapacitorOfflineWordTtsDependencies {
  readonly plugin?: OfflineWordTtsPlugin;
  readonly createUtteranceId?: () => string;
}

let nextUtteranceNumber = 0;

const defaultUtteranceId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  nextUtteranceNumber += 1;
  return `word-tts-${nextUtteranceNumber}`;
};

const isAllowedLemma = (lemma: string): boolean => (
  lemma.trim().length > 0
  && lemma.length <= 160
  && !/[\u0000-\u001F\u007F]/.test(lemma)
);

const errorCode = (cause: unknown): WordTtsErrorCode => {
  const code = typeof cause === 'object' && cause !== null && 'code' in cause
    ? (cause as { code?: unknown }).code
    : undefined;
  return typeof code === 'string' && (WORD_TTS_ERROR_CODES as readonly string[]).includes(code)
    ? code as WordTtsErrorCode
    : 'ENGINE_RUNTIME_ERROR';
};

const isStateEvent = (event: NativeWordTtsStateEvent): event is WordTtsStateEvent => (
  typeof event?.utteranceId === 'string'
  && event.utteranceId.length > 0
  && (event.status === 'started' || event.status === 'done' || event.status === 'error')
);

export class CapacitorOfflineWordTts implements OfflineWordTtsContract {
  private readonly plugin: OfflineWordTtsPlugin;
  private readonly createUtteranceId: () => string;
  private disposed = false;

  constructor(dependencies: CapacitorOfflineWordTtsDependencies = {}) {
    this.plugin = dependencies.plugin ?? OfflineWordTts;
    this.createUtteranceId = dependencies.createUtteranceId ?? defaultUtteranceId;
  }

  async speak(lemma: string): Promise<OfflineWordTtsResult> {
    if (this.disposed) return { kind: 'unavailable', code: 'PLATFORM_UNSUPPORTED' };
    if (!isAllowedLemma(lemma)) return { kind: 'unavailable', code: 'ENGINE_RUNTIME_ERROR' };
    const utteranceId = this.createUtteranceId();
    try {
      const response = await this.plugin.speak({ lemma: lemma.trim(), utteranceId });
      if (response.utteranceId !== utteranceId) return { kind: 'unavailable', code: 'ENGINE_RUNTIME_ERROR' };
      return { kind: 'queued', utteranceId };
    } catch (cause) {
      return { kind: 'unavailable', code: errorCode(cause) };
    }
  }

  async stop(): Promise<void> {
    if (this.disposed) return;
    await this.plugin.stop();
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await this.plugin.release();
  }

  async onState(listener: (state: WordTtsStateEvent) => void): Promise<() => Promise<void>> {
    const handle: PluginListenerHandle = await this.plugin.addListener('wordTtsState', (event) => {
      if (isStateEvent(event)) listener(event);
    });
    return () => handle.remove();
  }
}
