import { describe, expect, it, vi } from 'vitest';
import {
  SHERPA_ONLINE_RECOGNIZER_CONFIG,
  SherpaEngine,
  createSherpaOnlineRecognizer,
  type SherpaEngineEvent,
  type SherpaOnlineRecognizer,
  type SherpaOnlineStream,
} from './sherpaEngine';

class FakeStream implements SherpaOnlineStream {
  readonly accepted: { sampleRate: number; samples: Float32Array }[] = [];
  inputFinishedCalls = 0;
  releaseCalls = 0;

  acceptWaveform(sampleRate: number, samples: Float32Array): void {
    this.accepted.push({ sampleRate, samples });
  }

  inputFinished(): void {
    this.inputFinishedCalls += 1;
  }

  release(): void {
    this.releaseCalls += 1;
  }
}

class FakeRecognizer implements SherpaOnlineRecognizer {
  readonly stream = new FakeStream();
  readonly scriptedResults: { text: string; endpoint?: boolean }[] = [];
  currentResult = { text: '' };
  currentEndpoint = false;
  createStreamCalls = 0;
  decodeCalls = 0;
  resetCalls = 0;
  releaseCalls = 0;

  createStream(): SherpaOnlineStream {
    this.createStreamCalls += 1;
    return this.stream;
  }

  isReady(): boolean {
    return this.scriptedResults.length > 0;
  }

  decode(): void {
    this.decodeCalls += 1;
    const next = this.scriptedResults.shift();
    if (!next) throw new Error('decode called without a scripted result');
    this.currentResult = { text: next.text };
    this.currentEndpoint = next.endpoint ?? false;
  }

  isEndpoint(): boolean {
    return this.currentEndpoint;
  }

  getResult(): { text: string } {
    return this.currentResult;
  }

  reset(): void {
    this.resetCalls += 1;
    this.currentEndpoint = false;
  }

  release(): void {
    this.releaseCalls += 1;
  }
}

const chunk = (): Float32Array => new Float32Array(1_600);

const harness = () => {
  const recognizer = new FakeRecognizer();
  const events: SherpaEngineEvent[] = [];
  const engine = new SherpaEngine(recognizer, (event) => events.push(event));
  return { engine, events, recognizer };
};

type EngineHarness = ReturnType<typeof harness>;
type NativeFailureSetup = (
  context: EngineHarness,
  failure: Error,
) => () => void;

const nativeFailureCases: readonly [string, NativeFailureSetup][] = [
  ['acceptWaveform', ({ engine, recognizer }, failure) => {
    recognizer.stream.acceptWaveform = () => { throw failure; };
    return () => engine.acceptAudio('session-1', chunk());
  }],
  ['inputFinished', ({ engine, recognizer }, failure) => {
    recognizer.stream.inputFinished = () => { throw failure; };
    return () => engine.finish('session-1');
  }],
  ['isReady', ({ engine, recognizer }, failure) => {
    recognizer.isReady = () => { throw failure; };
    return () => engine.acceptAudio('session-1', chunk());
  }],
  ['decode', ({ engine, recognizer }, failure) => {
    recognizer.scriptedResults.push({ text: 'partial' });
    recognizer.decode = () => { throw failure; };
    return () => engine.acceptAudio('session-1', chunk());
  }],
  ['getResult', ({ engine, recognizer }, failure) => {
    recognizer.scriptedResults.push({ text: 'partial' });
    recognizer.getResult = () => { throw failure; };
    return () => engine.acceptAudio('session-1', chunk());
  }],
  ['isEndpoint', ({ engine, recognizer }, failure) => {
    recognizer.scriptedResults.push({ text: 'partial' });
    recognizer.isEndpoint = () => { throw failure; };
    return () => engine.acceptAudio('session-1', chunk());
  }],
  ['reset', ({ engine, recognizer }, failure) => {
    recognizer.scriptedResults.push({ text: '', endpoint: true });
    recognizer.reset = () => { throw failure; };
    return () => engine.acceptAudio('session-1', chunk());
  }],
];

describe('SherpaEngine', () => {
  it('forwards 100 ms audio, drains ready decodes, and emits changed partials once', () => {
    const { engine, events, recognizer } = harness();
    recognizer.scriptedResults.push({ text: '范围' }, { text: '范围' });
    engine.start('session-1', 16_000);

    const samples = chunk();
    engine.acceptAudio('session-1', samples);

    expect(recognizer.stream.accepted).toEqual([{ sampleRate: 16_000, samples }]);
    expect(recognizer.decodeCalls).toBe(2);
    expect(events).toEqual([{ type: 'partial', sessionId: 'session-1', transcript: '范围' }]);
  });

  it('uses sample counts to return no-speech at exactly three seconds', () => {
    const { engine, events, recognizer } = harness();
    engine.start('session-1', 16_000);

    for (let index = 0; index < 29; index += 1) engine.acceptAudio('session-1', chunk());
    expect(events).toEqual([]);
    engine.acceptAudio('session-1', chunk());

    expect(events).toEqual([{ type: 'no-speech', sessionId: 'session-1' }]);
    expect(recognizer.stream.releaseCalls).toBe(1);
  });

  it('finalizes the last non-empty partial at the five-second sample limit', () => {
    const { engine, events, recognizer } = harness();
    engine.start('session-1', 16_000);
    recognizer.scriptedResults.push({ text: '范围' });

    engine.acceptAudio('session-1', chunk());
    for (let index = 1; index < 50; index += 1) engine.acceptAudio('session-1', chunk());

    expect(events.at(-1)).toEqual({ type: 'final', sessionId: 'session-1', transcript: '范围' });
    expect(recognizer.stream.releaseCalls).toBe(1);
  });

  it('finalizes immediately when sherpa reports an endpoint with text', () => {
    const { engine, events, recognizer } = harness();
    engine.start('session-1', 16_000);
    recognizer.scriptedResults.push({ text: '范围', endpoint: true });

    engine.acceptAudio('session-1', chunk());

    expect(events).toEqual([
      { type: 'partial', sessionId: 'session-1', transcript: '范围' },
      { type: 'final', sessionId: 'session-1', transcript: '范围' },
    ]);
  });

  it('stops decoding when a partial emitter reentrantly cancels the active session', () => {
    const recognizer = new FakeRecognizer();
    const isEndpoint = vi.spyOn(recognizer, 'isEndpoint');
    let engine!: SherpaEngine;
    engine = new SherpaEngine(recognizer, (event) => {
      if (event.type === 'partial') engine.cancel(event.sessionId);
    });
    recognizer.scriptedResults.push({ text: 'partial', endpoint: true });
    engine.start('session-1', 16_000);

    expect(() => engine.acceptAudio('session-1', chunk())).not.toThrow();

    expect(recognizer.stream.releaseCalls).toBe(1);
    expect(isEndpoint).not.toHaveBeenCalled();
    expect(recognizer.resetCalls).toBe(0);
    expect(() => engine.start('session-2', 16_000)).not.toThrow();
  });

  it('drains after inputFinished and returns the final decoder text', () => {
    const { engine, events, recognizer } = harness();
    engine.start('session-1', 16_000);
    recognizer.scriptedResults.push({ text: '最终文本' });

    engine.finish('session-1');

    expect(recognizer.stream.inputFinishedCalls).toBe(1);
    expect(events).toEqual([
      { type: 'partial', sessionId: 'session-1', transcript: '最终文本' },
      { type: 'final', sessionId: 'session-1', transcript: '最终文本' },
    ]);
  });

  it('cancels idempotently, releases resources, and ignores stale audio', () => {
    const { engine, events, recognizer } = harness();
    engine.start('session-1', 16_000);

    engine.cancel('session-1');
    engine.cancel('session-1');
    engine.acceptAudio('session-stale', chunk());

    expect(events).toEqual([]);
    expect(recognizer.stream.releaseCalls).toBe(1);
    expect(recognizer.stream.accepted).toEqual([]);
  });

  it('allows at most one stream and releases the recognizer once', () => {
    const { engine, recognizer } = harness();
    engine.start('session-1', 16_000);

    expect(() => engine.start('session-2', 16_000)).toThrow(/already active/);
    engine.release();
    engine.release();

    expect(recognizer.stream.releaseCalls).toBe(1);
    expect(recognizer.releaseCalls).toBe(1);
  });

  it('rejects wrong sample rates and non-100 ms blocks at the engine boundary', () => {
    const { engine } = harness();
    expect(() => engine.start('session-1', 48_000)).toThrow(/16000/);
    engine.start('session-1', 16_000);
    expect(() => engine.acceptAudio('session-1', new Float32Array(1_599))).toThrow(/1600/);
  });

  it.each(nativeFailureCases)(
    'detaches and releases exactly once when %s throws, then permits a new session',
    (_name, setup) => {
      const context = harness();
      const failure = new Error(`${_name} failed`);
      context.engine.start('session-1', 16_000);
      const invoke = setup(context, failure);

      let thrown: unknown;
      try {
        invoke();
      } catch (cause) {
        thrown = cause;
      }

      expect(thrown).toBe(failure);
      expect(context.recognizer.stream.releaseCalls).toBe(1);
      expect(() => context.engine.start('session-2', 16_000)).not.toThrow();
    },
  );

  it.each(['partial', 'final', 'no-speech'] as const)(
    'releases exactly once when the %s emitter throws, then permits a new session',
    (eventType) => {
      const recognizer = new FakeRecognizer();
      const failure = new Error(`${eventType} emitter failed`);
      const engine = new SherpaEngine(recognizer, (event) => {
        if (event.type === eventType) throw failure;
      });
      engine.start('session-1', 16_000);

      const invoke = (): void => {
        if (eventType === 'partial') {
          recognizer.scriptedResults.push({ text: 'partial' });
          engine.acceptAudio('session-1', chunk());
        } else if (eventType === 'final') {
          recognizer.scriptedResults.push({ text: 'final', endpoint: true });
          engine.acceptAudio('session-1', chunk());
        } else {
          for (let index = 0; index < 30; index += 1) {
            engine.acceptAudio('session-1', chunk());
          }
        }
      };

      let thrown: unknown;
      try {
        invoke();
      } catch (cause) {
        thrown = cause;
      }

      expect(thrown).toBe(failure);
      expect(recognizer.stream.releaseCalls).toBe(1);
      expect(() => engine.start('session-2', 16_000)).not.toThrow();
    },
  );

  it('cleans up an infinite-ready decoder cap failure and preserves the original error', () => {
    const { engine, recognizer } = harness();
    recognizer.isReady = () => true;
    recognizer.decode = () => { recognizer.decodeCalls += 1; };
    recognizer.getResult = () => ({ text: '' });
    recognizer.isEndpoint = () => false;
    engine.start('session-1', 16_000);

    expect(() => engine.acceptAudio('session-1', chunk())).toThrow(
      'Sherpa decoder did not become idle.',
    );
    expect(recognizer.stream.releaseCalls).toBe(1);
    expect(recognizer.decodeCalls).toBe(64);
    expect(() => engine.start('session-2', 16_000)).not.toThrow();
  });

  it('cleans up when the monotonic decode wall-clock budget exceeds one second', () => {
    const recognizer = new FakeRecognizer();
    recognizer.isReady = () => true;
    recognizer.decode = () => { recognizer.decodeCalls += 1; };
    recognizer.getResult = () => ({ text: '' });
    recognizer.isEndpoint = () => false;
    const now = vi.fn()
      .mockReturnValueOnce(100)
      .mockReturnValue(1_101);
    const engine = new SherpaEngine(recognizer, () => undefined, now);
    engine.start('session-1', 16_000);

    expect(() => engine.acceptAudio('session-1', chunk())).toThrow(
      'Sherpa decoder exceeded its monotonic time budget.',
    );
    expect(recognizer.decodeCalls).toBe(0);
    expect(recognizer.stream.releaseCalls).toBe(1);
    expect(() => engine.start('session-2', 16_000)).not.toThrow();
  });

  it('cleans up when one native decode itself exceeds the monotonic time budget', () => {
    const recognizer = new FakeRecognizer();
    let nowMs = 0;
    recognizer.isReady = () => recognizer.decodeCalls === 0;
    recognizer.decode = () => {
      recognizer.decodeCalls += 1;
      nowMs = 1_001;
    };
    recognizer.getResult = () => ({ text: '' });
    recognizer.isEndpoint = () => false;
    const engine = new SherpaEngine(recognizer, () => undefined, () => nowMs);
    engine.start('session-1', 16_000);

    expect(() => engine.acceptAudio('session-1', chunk())).toThrow(
      'Sherpa decoder exceeded its monotonic time budget.',
    );
    expect(recognizer.decodeCalls).toBe(1);
    expect(recognizer.stream.releaseCalls).toBe(1);
    expect(() => engine.start('session-2', 16_000)).not.toThrow();
  });

  it('cleans up when the injected monotonic clock moves backwards', () => {
    const recognizer = new FakeRecognizer();
    recognizer.isReady = () => true;
    const now = vi.fn()
      .mockReturnValueOnce(100)
      .mockReturnValue(99);
    const engine = new SherpaEngine(recognizer, () => undefined, now);
    engine.start('session-1', 16_000);

    expect(() => engine.acceptAudio('session-1', chunk())).toThrow(
      'Sherpa decoder monotonic clock moved backwards.',
    );
    expect(recognizer.stream.releaseCalls).toBe(1);
  });

  it('aggregates an operation failure with cleanup failure and never retries stream release', () => {
    const { engine, recognizer } = harness();
    const operationFailure = new Error('accept failed');
    const cleanupFailure = new Error('stream release failed');
    recognizer.stream.acceptWaveform = () => { throw operationFailure; };
    recognizer.stream.release = () => {
      recognizer.stream.releaseCalls += 1;
      throw cleanupFailure;
    };
    engine.start('session-1', 16_000);

    let thrown: unknown;
    try {
      engine.acceptAudio('session-1', chunk());
    } catch (cause) {
      thrown = cause;
    }
    engine.release();
    engine.release();

    expect(thrown).toBeInstanceOf(AggregateError);
    expect((thrown as AggregateError).errors).toEqual([operationFailure, cleanupFailure]);
    expect(recognizer.stream.releaseCalls).toBe(1);
    expect(recognizer.releaseCalls).toBe(1);
  });

  it('attempts stream and recognizer release exactly once and aggregates both failures', () => {
    const { engine, recognizer } = harness();
    const streamFailure = new Error('stream release failed');
    const recognizerFailure = new Error('recognizer release failed');
    recognizer.stream.release = () => {
      recognizer.stream.releaseCalls += 1;
      throw streamFailure;
    };
    recognizer.release = () => {
      recognizer.releaseCalls += 1;
      throw recognizerFailure;
    };
    engine.start('session-1', 16_000);

    let thrown: unknown;
    try {
      engine.release();
    } catch (cause) {
      thrown = cause;
    }
    expect(() => engine.release()).not.toThrow();

    expect(thrown).toBeInstanceOf(AggregateError);
    expect((thrown as AggregateError).errors).toEqual([streamFailure, recognizerFailure]);
    expect(recognizer.stream.releaseCalls).toBe(1);
    expect(recognizer.releaseCalls).toBe(1);
  });
});

describe('classic sherpa wrapper adapter', () => {
  it('passes the complete pinned recognizer config and maps free to release', () => {
    const nativeStream = {
      acceptWaveform: vi.fn(),
      inputFinished: vi.fn(),
      free: vi.fn(),
    };
    const nativeRecognizer = {
      createStream: vi.fn(() => nativeStream),
      isReady: vi.fn(() => false),
      decode: vi.fn(),
      isEndpoint: vi.fn(() => false),
      getResult: vi.fn(() => ({ text: '' })),
      reset: vi.fn(),
      free: vi.fn(),
    };
    const module = { runtime: 'module' };
    const factory = vi.fn(() => nativeRecognizer);

    const recognizer = createSherpaOnlineRecognizer(module, factory);
    const stream = recognizer.createStream();
    stream.acceptWaveform(16_000, chunk());
    stream.inputFinished();
    stream.release();
    recognizer.release();

    expect(factory).toHaveBeenCalledWith(module, SHERPA_ONLINE_RECOGNIZER_CONFIG);
    expect(SHERPA_ONLINE_RECOGNIZER_CONFIG).toMatchObject({
      featConfig: { sampleRate: 16_000, featureDim: 80 },
      modelConfig: {
        transducer: {
          encoder: './encoder.onnx',
          decoder: './decoder.onnx',
          joiner: './joiner.onnx',
        },
        tokens: './tokens.txt',
        numThreads: 1,
        provider: 'cpu',
        debug: 0,
        modelType: '',
        modelingUnit: 'cjkchar',
      },
      decodingMethod: 'greedy_search',
      enableEndpoint: 1,
      rule2MinTrailingSilence: 0.8,
      rule3MinUtteranceLength: 5,
    });
    expect(nativeStream.free).toHaveBeenCalledOnce();
    expect(nativeRecognizer.free).toHaveBeenCalledOnce();
  });

  it('rejects every recognizer operation on a released compiled-equivalent stream', () => {
    const nativeStream = {
      acceptWaveform: vi.fn(),
      inputFinished: vi.fn(),
      free: vi.fn(),
    };
    const nativeRecognizer = {
      createStream: vi.fn(() => nativeStream),
      isReady: vi.fn(() => false),
      decode: vi.fn(),
      isEndpoint: vi.fn(() => false),
      getResult: vi.fn(() => ({ text: '' })),
      reset: vi.fn(),
      free: vi.fn(),
    };
    const recognizer = createSherpaOnlineRecognizer({}, () => nativeRecognizer);
    const stream = recognizer.createStream();
    stream.release();

    expect(() => recognizer.isReady(stream)).toThrow(/released/);
    expect(() => recognizer.decode(stream)).toThrow(/released/);
    expect(() => recognizer.isEndpoint(stream)).toThrow(/released/);
    expect(() => recognizer.getResult(stream)).toThrow(/released/);
    expect(() => recognizer.reset(stream)).toThrow(/released/);

    expect(nativeRecognizer.isReady).not.toHaveBeenCalled();
    expect(nativeRecognizer.decode).not.toHaveBeenCalled();
    expect(nativeRecognizer.isEndpoint).not.toHaveBeenCalled();
    expect(nativeRecognizer.getResult).not.toHaveBeenCalled();
    expect(nativeRecognizer.reset).not.toHaveBeenCalled();
    expect(nativeStream.free).toHaveBeenCalledOnce();
  });
});
