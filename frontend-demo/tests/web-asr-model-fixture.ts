import SherpaWorker from '../src/speech/web/sherpa.worker?worker';
import {
  installVerifiedBrowserRuntime,
  type VerifiedBrowserRuntime,
} from '../src/speech/web/modelCache';
import {
  parseWorkerResponse,
  type WorkerResponse,
} from '../src/speech/web/workerProtocol';

interface PcmWav {
  readonly sampleRate: number;
  readonly samples: Float32Array;
}

interface ModelFixtureResult {
  readonly crossOriginIsolated: boolean;
  readonly partials: readonly string[];
  readonly transcript: string;
}

interface ModelFixtureOptions {
  readonly runtimeBaseUrl: string;
  readonly wavUrl: string;
}

const textAt = (view: DataView, offset: number, length: number): string => {
  let value = '';
  for (let index = 0; index < length; index += 1) {
    value += String.fromCharCode(view.getUint8(offset + index));
  }
  return value;
};

const decodePcm16MonoWav = (bytes: ArrayBuffer): PcmWav => {
  const view = new DataView(bytes);
  if (
    view.byteLength < 44
    || textAt(view, 0, 4) !== 'RIFF'
    || textAt(view, 8, 4) !== 'WAVE'
  ) {
    throw new Error('Self-test WAV must be a RIFF/WAVE file.');
  }
  let sampleRate: number | undefined;
  let dataOffset: number | undefined;
  let dataBytes: number | undefined;
  for (let offset = 12; offset + 8 <= view.byteLength;) {
    const chunkId = textAt(view, offset, 4);
    const chunkBytes = view.getUint32(offset + 4, true);
    const payloadOffset = offset + 8;
    if (payloadOffset + chunkBytes > view.byteLength) {
      throw new Error('Self-test WAV contains a truncated chunk.');
    }
    if (chunkId === 'fmt ') {
      if (
        chunkBytes < 16
        || view.getUint16(payloadOffset, true) !== 1
        || view.getUint16(payloadOffset + 2, true) !== 1
        || view.getUint16(payloadOffset + 14, true) !== 16
      ) {
        throw new Error('Self-test WAV must use mono 16-bit PCM.');
      }
      sampleRate = view.getUint32(payloadOffset + 4, true);
    } else if (chunkId === 'data') {
      dataOffset = payloadOffset;
      dataBytes = chunkBytes;
    }
    offset = payloadOffset + chunkBytes + (chunkBytes % 2);
  }
  if (sampleRate !== 16_000 || dataOffset === undefined || dataBytes === undefined) {
    throw new Error('Self-test WAV must contain 16 kHz PCM data.');
  }
  const sampleCount = Math.floor(dataBytes / 2);
  const samples = new Float32Array(sampleCount);
  for (let index = 0; index < sampleCount; index += 1) {
    samples[index] = view.getInt16(dataOffset + (index * 2), true) / 32_768;
  }
  return { sampleRate, samples };
};

const runWorkerInference = (
  runtime: VerifiedBrowserRuntime,
  wav: PcmWav,
): Promise<{ partials: readonly string[]; transcript: string }> => new Promise((resolve, reject) => {
  const worker = new SherpaWorker();
  const sessionId = 'playwright-self-test';
  const partials: string[] = [];
  const timeout = globalThis.setTimeout(() => {
    worker.terminate();
    reject(new Error('Web ASR Worker self-test timed out.'));
  }, 60_000);
  const settle = (
    action: () => void,
  ): void => {
    globalThis.clearTimeout(timeout);
    worker.terminate();
    action();
  };
  const postAudio = (): void => {
    worker.postMessage({ type: 'start', sessionId, sampleRate: wav.sampleRate });
    for (let offset = 0; offset < wav.samples.length; offset += 1_600) {
      const samples = new Float32Array(1_600);
      samples.set(wav.samples.subarray(offset, offset + samples.length));
      worker.postMessage({ type: 'audio', sessionId, samples }, [samples.buffer]);
    }
    worker.postMessage({ type: 'finish', sessionId });
  };
  worker.onerror = (event): void => {
    settle(() => reject(new Error(event.message || 'Web ASR Worker crashed.')));
  };
  worker.onmessage = (event: MessageEvent<unknown>): void => {
    let response: WorkerResponse;
    try {
      response = parseWorkerResponse(event.data);
    } catch (cause) {
      settle(() => reject(cause));
      return;
    }
    if (response.type === 'ready') {
      postAudio();
    } else if (response.type === 'partial' && response.sessionId === sessionId) {
      partials.push(response.transcript);
    } else if (response.type === 'final' && response.sessionId === sessionId) {
      settle(() => resolve({ partials, transcript: response.transcript }));
    } else if (response.type === 'no-speech' && response.sessionId === sessionId) {
      settle(() => reject(new Error('Web ASR Worker returned no-speech for the self-test WAV.')));
    } else if (response.type === 'error') {
      settle(() => reject(new Error(`Web ASR Worker failed with ${response.code}.`)));
    }
  };
  worker.postMessage({ type: 'init', artifacts: runtime.artifacts });
});

const runWebAsrModelFixture = async (
  options: ModelFixtureOptions,
): Promise<ModelFixtureResult> => {
  const runtimeBaseUrl = new URL(options.runtimeBaseUrl, globalThis.location.href);
  const manifestResponse = await fetch(new URL('runtime-manifest.json', runtimeBaseUrl));
  if (!manifestResponse.ok) {
    throw new Error(`Runtime manifest request failed with HTTP ${manifestResponse.status}.`);
  }
  const wavResponse = await fetch(new URL(options.wavUrl, globalThis.location.href));
  if (!wavResponse.ok) {
    throw new Error(`Self-test WAV request failed with HTTP ${wavResponse.status}.`);
  }
  const wav = decodePcm16MonoWav(await wavResponse.arrayBuffer());
  let inference: { partials: readonly string[]; transcript: string } | undefined;
  const runtime = await installVerifiedBrowserRuntime({
    manifest: await manifestResponse.json(),
    baseUrl: runtimeBaseUrl,
    selfTest: async (verifiedRuntime) => {
      inference = await runWorkerInference(verifiedRuntime, wav);
    },
  });
  runtime.dispose();
  if (!inference) throw new Error('Runtime activation completed without Worker inference.');
  return {
    crossOriginIsolated: globalThis.crossOriginIsolated,
    partials: inference.partials,
    transcript: inference.transcript,
  };
};

declare global {
  interface Window {
    runWebAsrModelFixture: typeof runWebAsrModelFixture;
  }
}

globalThis.runWebAsrModelFixture = runWebAsrModelFixture;
