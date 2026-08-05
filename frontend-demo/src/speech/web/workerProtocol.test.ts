import { describe, expect, it } from 'vitest';
import {
  WORKER_RUNTIME_ARTIFACT_PATHS,
  WorkerProtocolError,
  isResponseForSession,
  parseWorkerRequest,
  parseWorkerResponse,
} from './workerProtocol';

const runtimeArtifacts = WORKER_RUNTIME_ARTIFACT_PATHS.map((path, index) => ({
  path,
  url: `blob:https://word-quest.test/runtime-${index}`,
}));

describe('worker request protocol', () => {
  it.each([
    [{ type: 'init', artifacts: runtimeArtifacts }, 'init'],
    [{ type: 'start', sessionId: 'session-1', sampleRate: 16_000 }, 'start'],
    [{ type: 'audio', sessionId: 'session-1', samples: new Float32Array(1_600) }, 'audio'],
    [{ type: 'finish', sessionId: 'session-1' }, 'finish'],
    [{ type: 'cancel', sessionId: 'session-1' }, 'cancel'],
  ])('accepts an exact %s request', (value, type) => {
    expect(parseWorkerRequest(value)).toMatchObject({ type });
  });

  it('preserves the transferable Float32Array without copying it', () => {
    const samples = new Float32Array(1_600);
    const parsed = parseWorkerRequest({ type: 'audio', sessionId: 'session-1', samples });

    expect(parsed.type).toBe('audio');
    if (parsed.type === 'audio') expect(parsed.samples).toBe(samples);
  });

  it('accepts finite boundary samples without copying the Float32Array', () => {
    const samples = new Float32Array(1_600);
    samples[0] = -1;
    samples[1] = 1;

    const parsed = parseWorkerRequest({ type: 'audio', sessionId: 'session-1', samples });

    expect(parsed.type).toBe('audio');
    if (parsed.type === 'audio') expect(parsed.samples).toBe(samples);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1.01, 1.01])(
    'rejects unsafe audio sample %s',
    (unsafeSample) => {
      const samples = new Float32Array(1_600);
      samples[731] = unsafeSample;

      expect(() => parseWorkerRequest({
        type: 'audio', sessionId: 'session-1', samples,
      })).toThrow(WorkerProtocolError);
    },
  );

  it('rejects SharedArrayBuffer-backed audio without copying it', () => {
    const samples = new Float32Array(new SharedArrayBuffer(1_600 * Float32Array.BYTES_PER_ELEMENT));

    expect(() => parseWorkerRequest({
      type: 'audio', sessionId: 'session-1', samples,
    })).toThrow(WorkerProtocolError);
  });

  it.each(['getOwnPropertyDescriptor', 'getPrototypeOf', 'ownKeys'] as const)(
    'normalizes a hostile request Proxy %s trap to WorkerProtocolError',
    (trap) => {
      const failure = new Error(`${trap} trap escaped`);
      const handler: ProxyHandler<Record<string, unknown>> = {
        [trap]: () => { throw failure; },
      };
      const hostile = new Proxy({ type: 'finish', sessionId: 'session-1' }, handler);

      let thrown: unknown;
      try {
        parseWorkerRequest(hostile);
      } catch (cause) {
        thrown = cause;
      }

      expect(thrown).toBeInstanceOf(WorkerProtocolError);
      expect(thrown).not.toBe(failure);
    },
  );

  it('normalizes revoked Proxy reflection failures to WorkerProtocolError', () => {
    const revocable = Proxy.revocable({ type: 'cancel', sessionId: 'session-1' }, {});
    revocable.revoke();

    expect(() => parseWorkerRequest(revocable.proxy)).toThrow(WorkerProtocolError);
  });

  it.each([
    { type: 'unknown' },
    { type: 'start', sessionId: '', sampleRate: 16_000 },
    { type: 'start', sessionId: 'session-1', sampleRate: 48_000 },
    { type: 'audio', sessionId: 'session-1', samples: new Int16Array(1_600) },
    { type: 'audio', sessionId: 'session-1', samples: new Float32Array(1_599) },
    { type: 'finish', sessionId: 'session-1', extra: true },
    {
      type: 'init',
      artifacts: runtimeArtifacts.map((artifact, index) => (
        index === 0 ? { ...artifact, url: 'https://cdn.example.test/runtime.js' } : artifact
      )),
    },
    { type: 'init', artifacts: runtimeArtifacts.slice(0, 3) },
  ])('rejects malformed or unsafe request %#', (value) => {
    expect(() => parseWorkerRequest(value)).toThrow(WorkerProtocolError);
  });
});

describe('worker response protocol', () => {
  it.each([
    [{ type: 'ready' }, 'ready'],
    [{ type: 'partial', sessionId: 'session-1', transcript: '范围' }, 'partial'],
    [{ type: 'final', sessionId: 'session-1', transcript: '范围' }, 'final'],
    [{ type: 'no-speech', sessionId: 'session-1' }, 'no-speech'],
    [{ type: 'error', code: 'ENGINE_INIT_FAILED' }, 'error'],
    [{ type: 'error', sessionId: 'session-1', code: 'ENGINE_RUNTIME_ERROR' }, 'error'],
  ])('accepts an exact %s response', (value, type) => {
    expect(parseWorkerResponse(value)).toMatchObject({ type });
  });

  it.each([
    { type: 'partial', sessionId: '', transcript: '范围' },
    { type: 'partial', sessionId: 'session-1', transcript: '' },
    { type: 'final', sessionId: 'session-1', transcript: '' },
    { type: 'no-speech', sessionId: '' },
    { type: 'error', code: 'MODEL_NOT_READY' },
    { type: 'error', code: 'ENGINE_INIT_FAILED', detail: 'raw stack' },
    { type: 'ready', sessionId: 'session-1' },
  ])('rejects malformed or leaking response %#', (value) => {
    expect(() => parseWorkerResponse(value)).toThrow(WorkerProtocolError);
  });

  it('filters stale session events while retaining worker-level events', () => {
    const current = 'session-current';
    expect(isResponseForSession(
      parseWorkerResponse({ type: 'partial', sessionId: current, transcript: '范围' }),
      current,
    )).toBe(true);
    expect(isResponseForSession(
      parseWorkerResponse({ type: 'final', sessionId: 'session-stale', transcript: '范围' }),
      current,
    )).toBe(false);
    expect(isResponseForSession(parseWorkerResponse({ type: 'ready' }), current)).toBe(true);
    expect(isResponseForSession(
      parseWorkerResponse({ type: 'error', code: 'ENGINE_INIT_FAILED' }),
      current,
    )).toBe(true);
  });

  it('normalizes hostile response Proxy reflection failures to WorkerProtocolError', () => {
    const failure = new Error('response descriptor trap escaped');
    const hostile = new Proxy({ type: 'ready' }, {
      getOwnPropertyDescriptor: () => { throw failure; },
    });

    let thrown: unknown;
    try {
      parseWorkerResponse(hostile);
    } catch (cause) {
      thrown = cause;
    }

    expect(thrown).toBeInstanceOf(WorkerProtocolError);
    expect(thrown).not.toBe(failure);
  });
});
