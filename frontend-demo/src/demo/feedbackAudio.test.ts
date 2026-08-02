import { afterEach, describe, expect, it, vi } from 'vitest';
import { playFeedbackTone, type AudioContextLike } from './feedbackAudio';

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function createAudioHarness(state: AudioContextState = 'running') {
  const oscillator = {
    frequency: { setValueAtTime: vi.fn() },
    connect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  };
  const gain = {
    gain: {
      setValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    },
    connect: vi.fn(),
  };
  const context = {
    currentTime: 1,
    state,
    destination: { name: 'destination' },
    createOscillator: vi.fn(() => oscillator),
    createGain: vi.fn(() => gain),
    resume: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  };

  return {
    context,
    createContext: () => context as unknown as AudioContextLike,
    gain,
    oscillator,
  };
}

describe('playFeedbackTone', () => {
  it('schedules the 880 Hz correct tone with a 0.24 second exponential fade', async () => {
    vi.useFakeTimers();
    const { context, createContext, gain, oscillator } = createAudioHarness();

    await expect(playFeedbackTone('correct', createContext)).resolves.toBe(true);

    expect(oscillator.connect).toHaveBeenCalledWith(gain);
    expect(gain.connect).toHaveBeenCalledWith(context.destination);
    expect(oscillator.frequency.setValueAtTime).toHaveBeenCalledWith(880, 1);
    expect(gain.gain.setValueAtTime).toHaveBeenCalledWith(0.16, 1);
    expect(gain.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(0.001, 1.24);
    expect(oscillator.start).toHaveBeenCalledWith(1);
    expect(oscillator.stop).toHaveBeenCalledWith(1.24);

    await vi.runAllTimersAsync();
  });

  it('schedules the 220 Hz wrong tone with a 0.32 second exponential fade', async () => {
    vi.useFakeTimers();
    const { createContext, gain, oscillator } = createAudioHarness();

    await expect(playFeedbackTone('wrong', createContext)).resolves.toBe(true);

    expect(oscillator.frequency.setValueAtTime).toHaveBeenCalledWith(220, 1);
    expect(gain.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(0.001, 1.32);
    expect(oscillator.stop).toHaveBeenCalledWith(1.32);

    await vi.runAllTimersAsync();
  });

  it('resumes a suspended context before creating audio nodes', async () => {
    vi.useFakeTimers();
    const { context, createContext } = createAudioHarness('suspended');

    await expect(playFeedbackTone('correct', createContext)).resolves.toBe(true);

    expect(context.resume).toHaveBeenCalledOnce();
    expect(context.resume.mock.invocationCallOrder[0]).toBeLessThan(
      context.createOscillator.mock.invocationCallOrder[0],
    );

    await vi.runAllTimersAsync();
  });

  it.each([
    ['correct', 260],
    ['wrong', 340],
  ] as const)('closes a %s context exactly 20 ms after its scheduled stop', async (kind, closeDelayMs) => {
    vi.useFakeTimers();
    const { context, createContext } = createAudioHarness();

    await expect(playFeedbackTone(kind, createContext)).resolves.toBe(true);
    expect(context.close).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(closeDelayMs - 1);
    expect(context.close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(context.close).toHaveBeenCalledOnce();
  });

  it('returns false when context construction fails', async () => {
    await expect(
      playFeedbackTone('correct', () => {
        throw new Error('blocked');
      }),
    ).resolves.toBe(false);
  });

  it('closes the context before returning false when oscillator creation fails', async () => {
    const { context } = createAudioHarness();
    context.createOscillator.mockImplementation(() => {
      throw new Error('oscillator unavailable');
    });

    await expect(
      playFeedbackTone('wrong', () => context as unknown as AudioContextLike),
    ).resolves.toBe(false);
    expect(context.close).toHaveBeenCalledOnce();
  });

  it('closes the context before returning false when gain creation fails', async () => {
    const { context } = createAudioHarness();
    context.createGain.mockImplementation(() => {
      throw new Error('gain unavailable');
    });

    await expect(
      playFeedbackTone('wrong', () => context as unknown as AudioContextLike),
    ).resolves.toBe(false);
    expect(context.close).toHaveBeenCalledOnce();
  });

  it('closes the context before returning false when node connection fails', async () => {
    const { context, oscillator } = createAudioHarness();
    oscillator.connect.mockImplementation(() => {
      throw new Error('connection unavailable');
    });

    await expect(
      playFeedbackTone('wrong', () => context as unknown as AudioContextLike),
    ).resolves.toBe(false);
    expect(context.close).toHaveBeenCalledOnce();
  });

  it('closes the context before returning false when resuming a suspended context fails', async () => {
    const { context } = createAudioHarness('suspended');
    context.resume.mockRejectedValue(new Error('resume blocked'));

    await expect(
      playFeedbackTone('correct', () => context as unknown as AudioContextLike),
    ).resolves.toBe(false);
    expect(context.createOscillator).not.toHaveBeenCalled();
    expect(context.close).toHaveBeenCalledOnce();
  });

  it('consumes an asynchronous close failure while handling an audio setup failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { context } = createAudioHarness('suspended');
    context.resume.mockRejectedValue(new Error('resume blocked'));
    context.close.mockRejectedValue(new Error('cleanup blocked'));

    await expect(
      playFeedbackTone('correct', () => context as unknown as AudioContextLike),
    ).resolves.toBe(false);
    await Promise.resolve();
    expect(context.close).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
  });

  it.each([
    [
      'synchronous',
      () => {
        throw new Error('sync close failure');
      },
    ],
    ['asynchronous', () => Promise.reject(new Error('async close failure'))],
  ] as const)('does not propagate or block on %s close failure', async (_label, close) => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { context } = createAudioHarness();
    context.close.mockImplementation(close);

    await expect(
      playFeedbackTone('correct', () => context as unknown as AudioContextLike),
    ).resolves.toBe(true);
    await vi.runAllTimersAsync();
    expect(context.close).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
  });
});
