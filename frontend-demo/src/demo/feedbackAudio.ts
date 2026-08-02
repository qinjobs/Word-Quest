export type FeedbackTone = 'correct' | 'wrong';

export type AudioContextLike = Pick<
  AudioContext,
  | 'currentTime'
  | 'state'
  | 'destination'
  | 'createOscillator'
  | 'createGain'
  | 'resume'
  | 'close'
>;

export async function playFeedbackTone(
  kind: FeedbackTone,
  createContext: () => AudioContextLike = () => new AudioContext(),
): Promise<boolean> {
  try {
    const context = createContext();
    if (context.state === 'suspended') {
      await context.resume();
    }

    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.connect(gain);
    gain.connect(context.destination);

    const start = context.currentTime;
    const durationSeconds = kind === 'correct' ? 0.24 : 0.32;
    oscillator.frequency.setValueAtTime(kind === 'correct' ? 880 : 220, start);
    gain.gain.setValueAtTime(0.16, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + durationSeconds);
    oscillator.start(start);
    oscillator.stop(start + durationSeconds);

    globalThis.setTimeout(() => {
      try {
        void Promise.resolve(context.close()).catch((error: unknown) => {
          console.warn('Unable to close feedback audio context.', error);
        });
      } catch (error) {
        console.warn('Unable to close feedback audio context.', error);
      }
    }, Math.ceil(durationSeconds * 1_000) + 20);

    return true;
  } catch {
    return false;
  }
}
