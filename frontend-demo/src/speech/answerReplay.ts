import type { OfflineSpeechResult } from './contract';

export function replayDurationFromResult(result: OfflineSpeechResult): number | null {
  if (result.kind !== 'success') return null;
  const durationMs = result.replayDurationMs;
  if (!Number.isFinite(durationMs) || durationMs === undefined || durationMs <= 0) return null;
  return Math.trunc(durationMs);
}

export function formatReplayDuration(durationMs: number): string {
  return `${(durationMs / 1_000).toFixed(1)} 秒`;
}
