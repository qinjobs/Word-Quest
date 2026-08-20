import { createBrowserMockSpeechRecognizer } from './mock/mockRecognizer';
import { Capacitor } from '@capacitor/core';
import {
  AsrError,
  type OfflineSpeechRecognizer,
  type OfflineSpeechResult,
  type PrepareProgress,
  type RecognizeOptions,
} from './contract';

export interface PlatformDetector {
  supportsNativeAndroid?(): boolean;
  supportsWebOfflineAsr(): boolean;
}

export interface RecognizerRuntime {
  readonly kind: 'mock' | 'android' | 'web' | 'unsupported';
  readonly recognizer: OfflineSpeechRecognizer;
}

export interface CreateRecognizerDependencies {
  readonly query?: URLSearchParams;
  readonly isProduction?: boolean;
  readonly platform?: PlatformDetector;
  readonly createMockRecognizer?: () => OfflineSpeechRecognizer;
  readonly loadNativeRecognizer?: () => Promise<OfflineSpeechRecognizer>;
  readonly loadWebRecognizer?: () => Promise<OfflineSpeechRecognizer>;
}

const unsupportedError = (): AsrError => new AsrError(
  'PLATFORM_UNSUPPORTED',
  '当前浏览器不支持设备侧离线语音识别。',
  { retryable: false },
);

class UnsupportedRecognizer implements OfflineSpeechRecognizer {
  async prepare(_signal: AbortSignal, _onProgress?: (progress: PrepareProgress) => void): Promise<void> {
    throw unsupportedError();
  }

  async recognize(options: RecognizeOptions): Promise<OfflineSpeechResult> {
    options.onStatus('unavailable');
    return { kind: 'unavailable', code: 'PLATFORM_UNSUPPORTED' };
  }

  async playLastAttempt(): Promise<{ durationMs: number }> {
    throw unsupportedError();
  }

  async clearLastAttempt(): Promise<void> {}

  async dispose(): Promise<void> {}
}

class LazyWebRecognizer implements OfflineSpeechRecognizer {
  private loading: Promise<OfflineSpeechRecognizer> | undefined;
  private recognizer: OfflineSpeechRecognizer | undefined;
  private disposed = false;

  constructor(private readonly loadRecognizer: () => Promise<OfflineSpeechRecognizer>) {}

  async prepare(signal: AbortSignal, onProgress?: (progress: PrepareProgress) => void): Promise<void> {
    if (this.disposed) throw unsupportedError();
    const recognizer = await this.load();
    await recognizer.prepare(signal, onProgress);
  }

  async recognize(options: RecognizeOptions): Promise<OfflineSpeechResult> {
    if (this.disposed || !this.recognizer) {
      options.onStatus('unavailable');
      return { kind: 'unavailable', code: 'MODEL_NOT_READY' };
    }
    return this.recognizer.recognize(options);
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    const recognizer = this.recognizer ?? await this.loading?.catch(() => undefined);
    await recognizer?.dispose();
    this.recognizer = undefined;
  }

  async playLastAttempt(): Promise<{ durationMs: number }> {
    if (this.disposed || !this.recognizer) throw unsupportedError();
    return this.recognizer.playLastAttempt();
  }

  async clearLastAttempt(): Promise<void> {
    if (this.disposed) return;
    await this.recognizer?.clearLastAttempt();
  }

  private async load(): Promise<OfflineSpeechRecognizer> {
    if (this.recognizer) return this.recognizer;
    this.loading ??= this.loadRecognizer();
    const recognizer = await this.loading;
    if (this.disposed) {
      await recognizer.dispose();
      throw unsupportedError();
    }
    this.recognizer = recognizer;
    return recognizer;
  }
}

const defaultPlatformDetector: PlatformDetector = {
  supportsNativeAndroid: () => (
    Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
  ),
  supportsWebOfflineAsr: () => (
    typeof window !== 'undefined'
    && typeof Worker !== 'undefined'
    && typeof AudioContext !== 'undefined'
    && typeof AudioWorkletNode !== 'undefined'
    && typeof navigator !== 'undefined'
    && typeof navigator.mediaDevices?.getUserMedia === 'function'
    && typeof WebAssembly?.validate === 'function'
  ),
};

const defaultQuery = (): URLSearchParams => (
  typeof window === 'undefined' ? new URLSearchParams() : new URLSearchParams(window.location.search)
);

const defaultMockRecognizer = (): OfflineSpeechRecognizer => createBrowserMockSpeechRecognizer({
  result: { kind: 'unavailable', code: 'MODEL_NOT_READY' },
});

const defaultWebRecognizer = async (): Promise<OfflineSpeechRecognizer> => {
  const { WebSherpaOnnxRecognizer } = await import('./web/webRecognizer');
  return new WebSherpaOnnxRecognizer();
};

const defaultNativeRecognizer = async (): Promise<OfflineSpeechRecognizer> => {
  const { CapacitorSherpaOnnxRecognizer } = await import('./android/capacitorRecognizer');
  return new CapacitorSherpaOnnxRecognizer();
};

export function createRecognizer(dependencies: CreateRecognizerDependencies = {}): RecognizerRuntime {
  const query = dependencies.query ?? defaultQuery();
  const isProduction = dependencies.isProduction ?? import.meta.env.PROD;
  const createMockRecognizer = dependencies.createMockRecognizer ?? defaultMockRecognizer;

  if (query.get('review') === '1' || (!isProduction && query.get('asr') === 'mock')) {
    return { kind: 'mock', recognizer: createMockRecognizer() };
  }

  const platform = dependencies.platform ?? defaultPlatformDetector;
  if (platform.supportsNativeAndroid?.()) {
    const loadNativeRecognizer = dependencies.loadNativeRecognizer ?? defaultNativeRecognizer;
    return { kind: 'android', recognizer: new LazyWebRecognizer(loadNativeRecognizer) };
  }
  if (!platform.supportsWebOfflineAsr()) {
    return { kind: 'unsupported', recognizer: new UnsupportedRecognizer() };
  }

  const loadWebRecognizer = dependencies.loadWebRecognizer ?? defaultWebRecognizer;
  return { kind: 'web', recognizer: new LazyWebRecognizer(loadWebRecognizer) };
}
