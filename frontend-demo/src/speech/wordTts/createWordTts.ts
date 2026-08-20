import { Capacitor } from '@capacitor/core';
import { CapacitorOfflineWordTts } from '../android/capacitorWordTts';
import type {
  OfflineWordTts,
  OfflineWordTtsResult,
  WordTtsStateEvent,
} from './contract';

export interface WordTtsPlatformDetector {
  supportsNativeAndroid(): boolean;
}

export interface OfflineWordTtsRuntime {
  readonly kind: 'android' | 'unsupported';
  readonly tts: OfflineWordTts;
}

class UnsupportedOfflineWordTts implements OfflineWordTts {
  async speak(_lemma: string): Promise<OfflineWordTtsResult> {
    return { kind: 'unavailable', code: 'PLATFORM_UNSUPPORTED' };
  }

  async stop(): Promise<void> {}
  async dispose(): Promise<void> {}
  async onState(_listener: (state: WordTtsStateEvent) => void): Promise<() => Promise<void>> {
    return async () => undefined;
  }
}

const defaultPlatform: WordTtsPlatformDetector = {
  supportsNativeAndroid: () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android',
};

export function createOfflineWordTts(
  dependencies: { platform?: WordTtsPlatformDetector } = {},
): OfflineWordTtsRuntime {
  const platform = dependencies.platform ?? defaultPlatform;
  if (platform.supportsNativeAndroid()) return { kind: 'android', tts: new CapacitorOfflineWordTts() };
  return { kind: 'unsupported', tts: new UnsupportedOfflineWordTts() };
}
