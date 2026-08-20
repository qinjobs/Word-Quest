import type { PluginListenerHandle } from '@capacitor/core';
import {
  ASR_ERROR_CODES,
  AsrError,
  type AsrErrorCode,
  type OfflineSpeechRecognizer,
  type OfflineSpeechResult,
  type PrepareProgress,
  type RecognizeOptions,
} from '../contract';
import {
  SherpaOnnx,
  type NativeFinalEvent,
  type NativeSpeechErrorEvent,
  type NativeSpeechEvent,
  type NativeStartOptions,
  type SherpaOnnxPlugin,
} from './SherpaOnnxPlugin';

export type { NativeFinalEvent, NativeSpeechErrorEvent, NativeSpeechEvent, NativeStartOptions, SherpaOnnxPlugin };

export interface CapacitorSherpaOnnxRecognizerDependencies {
  readonly plugin?: SherpaOnnxPlugin;
  readonly createSessionId?: () => string;
}

interface ActiveRecognition {
  readonly sessionId: string;
  readonly options: RecognizeOptions;
  readonly resolve: (result: OfflineSpeechResult) => void;
  readonly reject: (reason: unknown) => void;
  readonly abortListener: () => void;
  handles: PluginListenerHandle[];
  settled: boolean;
  cancelRequested: boolean;
}

let nextSessionNumber = 0;

const abortError = (): DOMException => new DOMException('Recognition cancelled.', 'AbortError');

const nativeStartOptions = (sessionId: string): NativeStartOptions => ({
  sessionId,
  maxDurationMs: 5_000,
  noSpeechTimeoutMs: 3_000,
  trailingSilenceMs: 800,
});

const isAsrErrorCode = (value: string): value is AsrErrorCode => (
  (ASR_ERROR_CODES as readonly string[]).includes(value)
);

const unavailableCode = (value: string): Exclude<AsrErrorCode, 'NO_SPEECH' | 'SESSION_CANCELLED'> => {
  if (value === 'NO_SPEECH' || value === 'SESSION_CANCELLED' || !isAsrErrorCode(value)) {
    return 'ENGINE_RUNTIME_ERROR';
  }
  // The guard above proves that terminal success/cancellation codes cannot cross the
  // native-plugin boundary as an unavailable result.
  return value as Exclude<AsrErrorCode, 'NO_SPEECH' | 'SESSION_CANCELLED'>;
};

const defaultSessionId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  nextSessionNumber += 1;
  return `android-session-${nextSessionNumber}`;
};

export class CapacitorSherpaOnnxRecognizer implements OfflineSpeechRecognizer {
  private readonly plugin: SherpaOnnxPlugin;
  private readonly createSessionId: () => string;
  private active: ActiveRecognition | undefined;
  private prepared = false;
  private disposed = false;
  private disposing: Promise<void> | undefined;

  constructor(dependencies: CapacitorSherpaOnnxRecognizerDependencies = {}) {
    this.plugin = dependencies.plugin ?? SherpaOnnx;
    this.createSessionId = dependencies.createSessionId ?? defaultSessionId;
  }

  async prepare(signal: AbortSignal, onProgress?: (progress: PrepareProgress) => void): Promise<void> {
    if (this.disposed) throw this.disposedError();
    if (signal.aborted) throw abortError();
    await this.plugin.prepare();
    if (signal.aborted) throw abortError();
    this.prepared = true;
    onProgress?.({ downloadedBytes: 1, totalBytes: 1 });
  }

  recognize(options: RecognizeOptions): Promise<OfflineSpeechResult> {
    if (options.signal.aborted) return Promise.reject(abortError());
    if (this.disposed) {
      options.onStatus('unavailable');
      return Promise.resolve({ kind: 'unavailable', code: 'PLATFORM_UNSUPPORTED' });
    }
    if (!this.prepared || this.active) {
      options.onStatus('unavailable');
      return Promise.resolve({ kind: 'unavailable', code: 'MODEL_NOT_READY' });
    }

    return new Promise<OfflineSpeechResult>((resolve, reject) => {
      const active: ActiveRecognition = {
        sessionId: this.createSessionId(),
        options,
        resolve,
        reject,
        abortListener: () => { void this.finishAbort(active); },
        handles: [],
        settled: false,
        cancelRequested: false,
      };
      this.active = active;
      options.signal.addEventListener('abort', active.abortListener, { once: true });
      void this.start(active);
    });
  }

  async dispose(): Promise<void> {
    if (this.disposing) return this.disposing;
    this.disposed = true;
    this.disposing = (async () => {
      const active = this.active;
      if (active) await this.finishAbort(active);
      await this.plugin.release();
    })();
    return this.disposing;
  }

  async playLastAttempt(): Promise<{ durationMs: number }> {
    if (this.disposed) throw this.disposedError();
    const replay = await this.plugin.playLastAttempt();
    if (!Number.isFinite(replay.durationMs) || replay.durationMs <= 0) {
      throw new AsrError('ENGINE_RUNTIME_ERROR', '本题作答录音不可回放。', { retryable: false });
    }
    return { durationMs: Math.trunc(replay.durationMs) };
  }

  async clearLastAttempt(): Promise<void> {
    if (this.disposed) return;
    await this.plugin.clearLastAttempt();
  }

  private async start(active: ActiveRecognition): Promise<void> {
    try {
      const handles = await Promise.all([
        this.plugin.addListener('speechState', (event) => this.onState(active, event)),
        this.plugin.addListener('speechFinal', (event) => this.onFinal(active, event)),
        this.plugin.addListener('speechError', (event) => this.onError(active, event)),
      ]);
      if (active.settled || this.active !== active) {
        await Promise.all(handles.map((handle) => handle.remove()));
        return;
      }
      active.handles = handles;
      if (active.options.signal.aborted) {
        await this.finishAbort(active);
        return;
      }
      await this.plugin.start(nativeStartOptions(active.sessionId));
    } catch {
      await this.finishUnavailable(active, 'ENGINE_RUNTIME_ERROR');
    }
  }

  private onState(active: ActiveRecognition, event: NativeSpeechEvent): void {
    if (!this.isCurrent(active) || event.sessionId !== active.sessionId) return;
    if (event.status !== 'listening' && event.status !== 'transcribing') return;
    try {
      active.options.onStatus(event.status);
      if (event.partial) active.options.onPartial?.(event.partial);
    } catch {
      void this.finishUnavailable(active, 'ENGINE_RUNTIME_ERROR');
    }
  }

  private onFinal(active: ActiveRecognition, event: NativeFinalEvent): void {
    if (!this.isCurrent(active) || event.sessionId !== active.sessionId) return;
    if (event.kind === 'no-speech') {
      void this.finishResult(active, { kind: 'no-speech' });
      return;
    }
    if (event.kind === 'success' && typeof event.transcript === 'string' && event.transcript.trim()) {
      const replayDurationMs = typeof event.replayDurationMs === 'number'
        && Number.isFinite(event.replayDurationMs)
        && event.replayDurationMs > 0
        ? Math.trunc(event.replayDurationMs)
        : undefined;
      void this.finishResult(active, {
        kind: 'success',
        transcript: event.transcript.trim(),
        ...(replayDurationMs === undefined ? {} : { replayDurationMs }),
      });
      return;
    }
    void this.finishUnavailable(active, 'ENGINE_RUNTIME_ERROR');
  }

  private onError(active: ActiveRecognition, event: NativeSpeechErrorEvent): void {
    if (!this.isCurrent(active) || event.sessionId !== active.sessionId) return;
    void this.finishUnavailable(active, unavailableCode(event.code));
  }

  private async finishResult(active: ActiveRecognition, result: OfflineSpeechResult): Promise<void> {
    if (!this.claim(active)) return;
    await this.removeListeners(active);
    active.resolve(result);
  }

  private async finishUnavailable(
    active: ActiveRecognition,
    code: Exclude<AsrErrorCode, 'NO_SPEECH' | 'SESSION_CANCELLED'>,
  ): Promise<void> {
    if (!this.claim(active)) return;
    await this.cancel(active);
    await this.removeListeners(active);
    active.options.onStatus('unavailable');
    active.resolve({ kind: 'unavailable', code });
  }

  private async finishAbort(active: ActiveRecognition): Promise<void> {
    if (!this.claim(active)) return;
    await this.cancel(active);
    await this.removeListeners(active);
    active.reject(abortError());
  }

  private claim(active: ActiveRecognition): boolean {
    if (!this.isCurrent(active)) return false;
    active.settled = true;
    this.active = undefined;
    active.options.signal.removeEventListener('abort', active.abortListener);
    return true;
  }

  private isCurrent(active: ActiveRecognition): boolean {
    return !active.settled && this.active === active;
  }

  private async cancel(active: ActiveRecognition): Promise<void> {
    if (active.cancelRequested) return;
    active.cancelRequested = true;
    try {
      await this.plugin.cancel({ sessionId: active.sessionId });
    } catch {
      // The result has already reached a terminal state; cancellation is best-effort native cleanup.
    }
  }

  private async removeListeners(active: ActiveRecognition): Promise<void> {
    const handles = active.handles;
    active.handles = [];
    await Promise.all(handles.map(async (handle) => {
      try {
        await handle.remove();
      } catch {
        // Listener cleanup must not replace a final, unavailable, or abort outcome.
      }
    }));
  }

  private disposedError(): AsrError {
    return new AsrError('PLATFORM_UNSUPPORTED', '语音识别器已经释放。', { retryable: false });
  }
}
