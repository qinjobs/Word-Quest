import {
  WORKER_AUDIO_BLOCK_SAMPLES,
  WORKER_SAMPLE_RATE,
  type WorkerResponse,
} from './workerProtocol';

export interface SherpaOnlineStream {
  acceptWaveform(sampleRate: number, samples: Float32Array): void;
  inputFinished(): void;
  release(): void;
}

export interface SherpaOnlineRecognizer {
  createStream(): SherpaOnlineStream;
  isReady(stream: SherpaOnlineStream): boolean;
  decode(stream: SherpaOnlineStream): void;
  isEndpoint(stream: SherpaOnlineStream): boolean;
  getResult(stream: SherpaOnlineStream): { text: string };
  reset(stream: SherpaOnlineStream): void;
  release(): void;
}

export type SherpaEngineEvent = Extract<
  WorkerResponse,
  { readonly type: 'partial' | 'final' | 'no-speech' }
>;

interface ClassicSherpaOnlineStream {
  acceptWaveform(sampleRate: number, samples: Float32Array): void;
  inputFinished(): void;
  free(): void;
}

interface ClassicSherpaOnlineRecognizer {
  createStream(): ClassicSherpaOnlineStream;
  isReady(stream: ClassicSherpaOnlineStream): boolean;
  decode(stream: ClassicSherpaOnlineStream): void;
  isEndpoint(stream: ClassicSherpaOnlineStream): boolean;
  getResult(stream: ClassicSherpaOnlineStream): { text: string };
  reset(stream: ClassicSherpaOnlineStream): void;
  free(): void;
}

export type ClassicSherpaRecognizerFactory = (
  module: unknown,
  config: typeof SHERPA_ONLINE_RECOGNIZER_CONFIG,
) => ClassicSherpaOnlineRecognizer;

export const SHERPA_ONLINE_RECOGNIZER_CONFIG = Object.freeze({
  featConfig: Object.freeze({
    sampleRate: 16_000,
    featureDim: 80,
  }),
  modelConfig: Object.freeze({
    transducer: Object.freeze({
      encoder: './encoder.onnx',
      decoder: './decoder.onnx',
      joiner: './joiner.onnx',
    }),
    paraformer: Object.freeze({ encoder: '', decoder: '' }),
    zipformer2Ctc: Object.freeze({ model: '' }),
    nemoCtc: Object.freeze({ model: '' }),
    toneCtc: Object.freeze({ model: '' }),
    tokens: './tokens.txt',
    numThreads: 1,
    provider: 'cpu',
    debug: 0,
    modelType: '',
    modelingUnit: 'cjkchar',
    bpeVocab: '',
    tokensBuf: '',
    tokensBufSize: 0,
  }),
  decodingMethod: 'greedy_search',
  maxActivePaths: 4,
  enableEndpoint: 1,
  rule1MinTrailingSilence: 2.4,
  rule2MinTrailingSilence: 0.8,
  rule3MinUtteranceLength: 5,
  hotwordsFile: '',
  hotwordsScore: 1.5,
  ctcFstDecoderConfig: Object.freeze({ graph: '', maxActive: 3_000 }),
  ruleFsts: '',
  ruleFars: '',
  blankPenalty: 0,
  hotwordsBuf: '',
  hotwordsBufSize: 0,
  hr: Object.freeze({ lexicon: '', ruleFsts: '' }),
} as const);

class ClassicStreamAdapter implements SherpaOnlineStream {
  private released = false;

  constructor(readonly native: ClassicSherpaOnlineStream) {}

  acceptWaveform(sampleRate: number, samples: Float32Array): void {
    if (this.released) throw new Error('Sherpa stream has already been released.');
    this.native.acceptWaveform(sampleRate, samples);
  }

  inputFinished(): void {
    if (this.released) throw new Error('Sherpa stream has already been released.');
    this.native.inputFinished();
  }

  release(): void {
    if (this.released) return;
    this.released = true;
    this.native.free();
  }

  unwrap(): ClassicSherpaOnlineStream {
    if (this.released) throw new Error('Sherpa stream has already been released.');
    return this.native;
  }
}

const nativeStream = (stream: SherpaOnlineStream): ClassicSherpaOnlineStream => {
  if (!(stream instanceof ClassicStreamAdapter)) {
    throw new TypeError('Stream was not created by this classic sherpa recognizer.');
  }
  return stream.unwrap();
};

export const createSherpaOnlineRecognizer = (
  module: unknown,
  factory: ClassicSherpaRecognizerFactory,
): SherpaOnlineRecognizer => {
  const recognizer = factory(module, SHERPA_ONLINE_RECOGNIZER_CONFIG);
  let released = false;
  const assertActive = (): void => {
    if (released) throw new Error('Sherpa recognizer has already been released.');
  };
  return {
    createStream(): SherpaOnlineStream {
      assertActive();
      return new ClassicStreamAdapter(recognizer.createStream());
    },
    isReady(stream): boolean {
      assertActive();
      return recognizer.isReady(nativeStream(stream));
    },
    decode(stream): void {
      assertActive();
      recognizer.decode(nativeStream(stream));
    },
    isEndpoint(stream): boolean {
      assertActive();
      return recognizer.isEndpoint(nativeStream(stream));
    },
    getResult(stream): { text: string } {
      assertActive();
      return recognizer.getResult(nativeStream(stream));
    },
    reset(stream): void {
      assertActive();
      recognizer.reset(nativeStream(stream));
    },
    release(): void {
      if (released) return;
      released = true;
      recognizer.free();
    },
  };
};

interface ActiveSession {
  readonly sessionId: string;
  readonly sampleRate: 16_000;
  readonly stream: SherpaOnlineStream;
  sampleCount: number;
  lastTranscript: string;
}

const NO_SPEECH_SECONDS = 3;
const MAX_SESSION_SECONDS = 5;
const MAX_DECODE_STEPS_PER_DRAIN = 64;
const MAX_DECODE_WALL_CLOCK_MS = 1_000;

export class SherpaEngine {
  private activeSession: ActiveSession | undefined;
  private released = false;
  private healthy = true;

  constructor(
    private readonly recognizer: SherpaOnlineRecognizer,
    private readonly emit: (event: SherpaEngineEvent) => void,
    private readonly now: () => number = () => globalThis.performance.now(),
  ) {}

  start(sessionId: string, sampleRate: number): void {
    this.assertAvailable();
    if (this.activeSession) throw new Error('A sherpa recognition session is already active.');
    if (sampleRate !== WORKER_SAMPLE_RATE) {
      throw new RangeError(`SherpaEngine requires a ${WORKER_SAMPLE_RATE} Hz sample rate.`);
    }
    this.activeSession = {
      sessionId,
      sampleRate: WORKER_SAMPLE_RATE,
      stream: this.recognizer.createStream(),
      sampleCount: 0,
      lastTranscript: '',
    };
  }

  acceptAudio(sessionId: string, samples: Float32Array): void {
    const session = this.currentSession(sessionId);
    if (!session) return;
    this.runSessionOperation(session, () => {
      if (samples.length !== WORKER_AUDIO_BLOCK_SAMPLES) {
        throw new RangeError(`SherpaEngine requires ${WORKER_AUDIO_BLOCK_SAMPLES}-sample blocks.`);
      }
      session.stream.acceptWaveform(session.sampleRate, samples);
      session.sampleCount += samples.length;
      this.drain(session);
      if (!this.isCurrent(session)) return;
      if (
        session.lastTranscript.length === 0
        && session.sampleCount >= session.sampleRate * NO_SPEECH_SECONDS
      ) {
        this.finalizeNoSpeech(session);
        return;
      }
      if (session.sampleCount >= session.sampleRate * MAX_SESSION_SECONDS) {
        this.finalize(session);
      }
    });
  }

  finish(sessionId: string): void {
    const session = this.currentSession(sessionId);
    if (!session) return;
    this.runSessionOperation(session, () => {
      session.stream.inputFinished();
      this.drain(session);
      if (this.isCurrent(session)) this.finalize(session);
    });
  }

  cancel(sessionId: string): void {
    const session = this.currentSession(sessionId);
    if (!session) return;
    this.releaseSession(session);
  }

  release(): void {
    if (this.released) return;
    this.released = true;
    const session = this.activeSession;
    this.activeSession = undefined;
    const failures: unknown[] = [];
    if (session) {
      try {
        session.stream.release();
      } catch (cause) {
        this.healthy = false;
        failures.push(cause);
      }
    }
    try {
      this.recognizer.release();
    } catch (cause) {
      failures.push(cause);
    }
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) {
      throw new AggregateError(
        failures,
        'Sherpa stream and recognizer release both failed.',
        { cause: failures[0] },
      );
    }
  }

  isReusable(): boolean {
    return !this.released && this.healthy;
  }

  private assertAvailable(): void {
    if (this.released) throw new Error('SherpaEngine has already been released.');
    if (!this.healthy) throw new Error('SherpaEngine cannot be reused after a cleanup failure.');
  }

  private currentSession(sessionId: string): ActiveSession | undefined {
    const session = this.activeSession;
    return session?.sessionId === sessionId ? session : undefined;
  }

  private isCurrent(session: ActiveSession): boolean {
    return this.activeSession === session;
  }

  private runSessionOperation(session: ActiveSession, operation: () => void): void {
    try {
      operation();
    } catch (operationFailure) {
      if (!this.isCurrent(session)) throw operationFailure;
      try {
        this.releaseSession(session);
      } catch (cleanupFailure) {
        throw new AggregateError(
          [operationFailure, cleanupFailure],
          'Sherpa session operation and cleanup both failed.',
          { cause: operationFailure },
        );
      }
      throw operationFailure;
    }
  }

  private drain(session: ActiveSession): void {
    const startedAt = this.now();
    if (!Number.isFinite(startedAt)) {
      throw new Error('Sherpa decoder monotonic clock returned a non-finite value.');
    }
    let previousTime = startedAt;
    let steps = 0;
    while (this.isCurrent(session) && this.recognizer.isReady(session.stream)) {
      if (steps >= MAX_DECODE_STEPS_PER_DRAIN) {
        throw new Error('Sherpa decoder did not become idle.');
      }
      previousTime = this.readDecodeClock(startedAt, previousTime);
      steps += 1;
      this.recognizer.decode(session.stream);
      previousTime = this.readDecodeClock(startedAt, previousTime);
      const text = this.recognizer.getResult(session.stream).text.trim();
      if (text.length > 0 && text !== session.lastTranscript) {
        session.lastTranscript = text;
        this.emit({ type: 'partial', sessionId: session.sessionId, transcript: text });
      }
      if (!this.isCurrent(session)) return;
      if (this.recognizer.isEndpoint(session.stream)) {
        if (session.lastTranscript.length > 0) {
          this.finalize(session);
          return;
        }
        this.recognizer.reset(session.stream);
      }
    }
  }

  private readDecodeClock(startedAt: number, previousTime: number): number {
    const currentTime = this.now();
    if (!Number.isFinite(currentTime)) {
      throw new Error('Sherpa decoder monotonic clock returned a non-finite value.');
    }
    if (currentTime < previousTime) {
      throw new Error('Sherpa decoder monotonic clock moved backwards.');
    }
    if (currentTime - startedAt > MAX_DECODE_WALL_CLOCK_MS) {
      throw new Error('Sherpa decoder exceeded its monotonic time budget.');
    }
    return currentTime;
  }

  private finalize(session: ActiveSession): void {
    if (session.lastTranscript.length === 0) {
      this.finalizeNoSpeech(session);
      return;
    }
    const transcript = session.lastTranscript;
    this.releaseSession(session);
    this.emit({ type: 'final', sessionId: session.sessionId, transcript });
  }

  private finalizeNoSpeech(session: ActiveSession): void {
    this.releaseSession(session);
    this.emit({ type: 'no-speech', sessionId: session.sessionId });
  }

  private releaseSession(session: ActiveSession): void {
    if (!this.isCurrent(session)) return;
    this.activeSession = undefined;
    try {
      session.stream.release();
    } catch (cause) {
      this.healthy = false;
      throw cause;
    }
  }
}
