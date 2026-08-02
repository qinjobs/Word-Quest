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

function safelyCloseAudioContext(context: AudioContextLike): void {
  try {
    void Promise.resolve(context.close()).catch((error: unknown) => {
      console.warn('Unable to close feedback audio context.', error);
    });
  } catch (error) {
    console.warn('Unable to close feedback audio context.', error);
  }
}

export async function playFeedbackTone(
  kind: FeedbackTone,
  createContext: () => AudioContextLike = () => new AudioContext(),
): Promise<boolean> {
  let context: AudioContextLike | undefined;

  try {
    context = createContext();
    const activeContext = context;
    if (activeContext.state === 'suspended') {
      await activeContext.resume();
    }

    const oscillator = activeContext.createOscillator();
    const gain = activeContext.createGain();
    oscillator.connect(gain);
    gain.connect(activeContext.destination);

    const start = activeContext.currentTime;
    const durationSeconds = kind === 'correct' ? 0.24 : 0.32;
    oscillator.frequency.setValueAtTime(kind === 'correct' ? 880 : 220, start);
    gain.gain.setValueAtTime(0.16, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + durationSeconds);
    oscillator.start(start);
    oscillator.stop(start + durationSeconds);

    globalThis.setTimeout(() => {
      safelyCloseAudioContext(activeContext);
    }, Math.ceil(durationSeconds * 1_000) + 20);

    return true;
  } catch {
    if (context) {
      safelyCloseAudioContext(context);
    }
    return false;
  }
}
