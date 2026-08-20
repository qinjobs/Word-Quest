import { describe, expect, it } from 'vitest';
import { formatReplayDuration, replayDurationFromResult } from './answerReplay';

describe('answer replay presentation', () => {
  it('only exposes a positive native replay duration', () => {
    expect(replayDurationFromResult({ kind: 'success', transcript: '范围', replayDurationMs: 1_240 })).toBe(1_240);
    expect(replayDurationFromResult({ kind: 'success', transcript: '范围' })).toBeNull();
    expect(replayDurationFromResult({ kind: 'no-speech' })).toBeNull();
  });

  it('formats the retained in-memory recording duration for the result button', () => {
    expect(formatReplayDuration(1_240)).toBe('1.2 秒');
    expect(formatReplayDuration(5_000)).toBe('5.0 秒');
  });
});
