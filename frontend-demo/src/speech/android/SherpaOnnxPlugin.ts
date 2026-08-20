import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface NativeStartOptions {
  readonly sessionId: string;
  readonly maxDurationMs: 5_000;
  readonly noSpeechTimeoutMs: 3_000;
  readonly trailingSilenceMs: 800;
}

export interface NativeSpeechEvent {
  readonly sessionId: string;
  readonly status: 'listening' | 'transcribing';
  readonly partial?: string;
}

export interface NativeFinalEvent {
  readonly sessionId: string;
  readonly kind: 'success' | 'no-speech';
  readonly transcript?: string;
  readonly replayDurationMs?: number;
}

export interface NativeSpeechErrorEvent {
  readonly sessionId: string;
  readonly code: string;
}

export interface SherpaOnnxPlugin {
  prepare(): Promise<{ runtimeVersion: string; modelVersion: string }>;
  start(options: NativeStartOptions): Promise<void>;
  cancel(options: { sessionId: string }): Promise<void>;
  playLastAttempt(): Promise<{ durationMs: number }>;
  clearLastAttempt(): Promise<void>;
  release(): Promise<void>;
  addListener(
    eventName: 'speechState',
    listener: (event: NativeSpeechEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'speechFinal',
    listener: (event: NativeFinalEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'speechError',
    listener: (event: NativeSpeechErrorEvent) => void,
  ): Promise<PluginListenerHandle>;
}

export const SherpaOnnx = registerPlugin<SherpaOnnxPlugin>('SherpaOnnx');
