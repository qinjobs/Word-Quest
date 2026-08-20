import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface NativeWordTtsStateEvent {
  readonly utteranceId: string;
  readonly status: 'started' | 'done' | 'error';
}

export interface OfflineWordTtsPlugin {
  speak(options: { lemma: string; utteranceId: string }): Promise<{ utteranceId: string }>;
  stop(): Promise<void>;
  release(): Promise<void>;
  addListener(
    eventName: 'wordTtsState',
    listener: (event: NativeWordTtsStateEvent) => void,
  ): Promise<PluginListenerHandle>;
}

export const OfflineWordTts = registerPlugin<OfflineWordTtsPlugin>('OfflineWordTts');
