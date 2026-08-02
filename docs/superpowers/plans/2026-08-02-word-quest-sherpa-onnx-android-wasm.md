# Word Quest sherpa-onnx Android and WebAssembly Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (- [ ]) syntax for tracking.

**Goal:** Replace the production speech Mock with real offline sherpa-onnx recognition on Android and supported browsers while preserving deterministic review mode.

**Architecture:** Keep React dependent on one OfflineSpeechRecognizer contract. Route Android through a Capacitor Kotlin Plugin and sherpa-onnx JNI; route browsers through AudioWorklet, Web Worker, and a pinned sherpa-onnx WASM build. Keep word scoring in TypeScript and keep review=1 isolated on the existing deterministic Mock.

**Tech Stack:** React 19, TypeScript 7, Vite 8, Vitest 4, Playwright 1.61, Capacitor 8.5.0, Kotlin, Android API 26-36, sherpa-onnx 1.13.4, Emscripten 4.0.23, WebAssembly SIMD, AudioWorklet, Web Worker, Cache Storage, Service Worker.

---

## Scope and milestone order

Implement in three independently verifiable milestones:

1. Shared contract, transcript normalization, artifact lock, and download verification.
2. WebAssembly model build, cache, microphone capture, Worker inference, UI integration, and offline reload.
3. Capacitor Android shell, Kotlin Plugin, AudioRecord/JNI engine, ABI-specific packages, and device verification.

Do not start Android business code before the shared contract is green. Do not connect the UI to real Web or Android recognition before each Adapter passes the same contract suite.

## Fixed supply-chain inputs

Use these immutable inputs:

| Input | Version or revision | Integrity |
|---|---|---|
| sherpa-onnx source | v1.13.4, commit 142807252687d81b40d6315f23470a1512a00de3 | Git commit |
| Android runtime archive | sherpa-onnx-v1.13.4-android.tar.bz2, 45,068,327 bytes | SHA-256 7983fc3de23f6e64148f2fb05fa94a2efaa8c0516cc1573383dc5c7d4d2a43b0 |
| Model repository | revision 204ad334e2e683fd295359930cc16fc0432a23ac | Git revision |
| INT8 encoder | 21,621,684 bytes | SHA-256 1c556ea57cec304e55ec4b72e52c1cc098bb01476ed7d90f3de939fe126487b1 |
| INT8 decoder | 1,888,682 bytes | SHA-256 22f123bb8cba9b38974b3df18a3f45e7081f4985ebb2e075d9f21f618c468bbf |
| INT8 joiner | 1,795,562 bytes | SHA-256 a7cf9d82757bdcf786059454495a9ca95e4bd7347f72473fc08d794475c36169 |
| tokens.txt | 48,697 bytes | SHA-256 8b294db9045d6e5f94647f4c1eec1af4da143a75053c399611444b378ff966ac |
| Model self-test WAV | 179,646 bytes | SHA-256 668bf8df51a10027b84d5d8816a1ce11ae93545538dc05cfe2aa6811d399c250 |
| Emscripten image | emscripten/emsdk:4.0.23 | Manifest SHA-256 86537645c51e44899812d29820ee3b64b96c321ebb2aba4416a04ceeb1bcde62 |
| Capacitor packages | 8.5.0 | package-lock.json |

The self-test WAV expected INT8 transcript is:

    对我做了介绍那么我想说的是大家如果对我的研究感兴趣

## Task 1: Extract the cross-platform speech contract

**Files:**

- Create: frontend-demo/src/speech/contract.ts
- Create: frontend-demo/src/speech/contract.test.ts
- Create: frontend-demo/src/speech/mock/mockRecognizer.ts
- Modify: frontend-demo/src/demo/offlineSpeech.ts
- Modify: frontend-demo/src/demo/offlineSpeech.test.ts

- [ ] **Step 1: Write the failing contract tests**

Create frontend-demo/src/speech/contract.test.ts:

~~~typescript
import { describe, expect, it } from 'vitest';
import {
  ASR_ERROR_CODES,
  AsrError,
  type OfflineSpeechRecognizer,
  type SpeechStatus,
} from './contract';

describe('speech contract', () => {
  it('exposes only the approved public error codes', () => {
    expect(ASR_ERROR_CODES).toEqual([
      'NO_SPEECH',
      'MIC_PERMISSION_DENIED',
      'MIC_PERMISSION_BLOCKED',
      'MIC_IN_USE',
      'MODEL_NOT_READY',
      'MODEL_DOWNLOAD_FAILED',
      'MODEL_INTEGRITY_FAILED',
      'STORAGE_QUOTA_EXCEEDED',
      'ENGINE_INIT_FAILED',
      'ENGINE_RUNTIME_ERROR',
      'SESSION_CANCELLED',
      'PLATFORM_UNSUPPORTED',
    ]);
  });

  it('keeps native causes private while preserving a stable code', () => {
    const nativeCause = new Error('native engine detail');
    const error = new AsrError('ENGINE_RUNTIME_ERROR', '本次识别失败，请重试', {
      retryable: true,
      cause: nativeCause,
    });
    expect(error.code).toBe('ENGINE_RUNTIME_ERROR');
    expect(error.retryable).toBe(true);
    expect(error.cause).toBe(nativeCause);
    expect(error.message).not.toContain('native engine detail');
  });

  it('defines a word-agnostic recognizer interface', () => {
    const statuses: SpeechStatus[] = [];
    const recognizer: OfflineSpeechRecognizer = {
      prepare: async () => undefined,
      recognize: async ({ onStatus }) => {
        onStatus('listening');
        return { kind: 'success', transcript: '范围' };
      },
      dispose: async () => undefined,
    };
    expect(recognizer).toBeDefined();
    expect(statuses).toEqual([]);
  });
});
~~~

- [ ] **Step 2: Run the test and verify RED**

Run:

    cd frontend-demo
    npx vitest run src/speech/contract.test.ts

Expected: FAIL because src/speech/contract.ts does not exist.

- [ ] **Step 3: Implement the contract**

Create frontend-demo/src/speech/contract.ts:

~~~typescript
export const ASR_ERROR_CODES = [
  'NO_SPEECH',
  'MIC_PERMISSION_DENIED',
  'MIC_PERMISSION_BLOCKED',
  'MIC_IN_USE',
  'MODEL_NOT_READY',
  'MODEL_DOWNLOAD_FAILED',
  'MODEL_INTEGRITY_FAILED',
  'STORAGE_QUOTA_EXCEEDED',
  'ENGINE_INIT_FAILED',
  'ENGINE_RUNTIME_ERROR',
  'SESSION_CANCELLED',
  'PLATFORM_UNSUPPORTED',
] as const;

export type AsrErrorCode = typeof ASR_ERROR_CODES[number];

export type SpeechStatus =
  | 'preparing'
  | 'ready'
  | 'requesting-permission'
  | 'listening'
  | 'transcribing'
  | 'evaluating'
  | 'no-speech'
  | 'permission-denied'
  | 'unavailable'
  | 'cancelled';

export type OfflineSpeechResult =
  | { kind: 'success'; transcript: string }
  | { kind: 'no-speech' }
  | { kind: 'unavailable'; code: Exclude<AsrErrorCode, 'NO_SPEECH' | 'SESSION_CANCELLED'> };

export interface PrepareProgress {
  downloadedBytes: number;
  totalBytes: number;
}

export interface RecognizeOptions {
  signal: AbortSignal;
  onStatus: (status: SpeechStatus) => void;
  onPartial?: (transcript: string) => void;
}

export interface OfflineSpeechRecognizer {
  prepare(signal: AbortSignal, onProgress?: (progress: PrepareProgress) => void): Promise<void>;
  recognize(options: RecognizeOptions): Promise<OfflineSpeechResult>;
  dispose(): Promise<void>;
}

export class AsrError extends Error {
  readonly code: AsrErrorCode;
  readonly retryable: boolean;
  override readonly cause: unknown;

  constructor(
    code: AsrErrorCode,
    message: string,
    options: { retryable: boolean; cause?: unknown },
  ) {
    super(message);
    this.name = 'AsrError';
    this.code = code;
    this.retryable = options.retryable;
    this.cause = options.cause;
  }
}
~~~

- [ ] **Step 4: Move the deterministic Mock behind the new interface**

Create frontend-demo/src/speech/mock/mockRecognizer.ts by moving the existing abort-safe timer behavior from frontend-demo/src/demo/offlineSpeech.ts. The factory accepts one fixed OfflineSpeechResult for the active word and implements prepare, recognize, and dispose. Keep stageDelayMs validation and AbortError semantics.

Update frontend-demo/src/demo/offlineSpeech.ts to re-export createBrowserMockSpeechRecognizer and contract types so existing imports remain valid during migration:

~~~typescript
export {
  createBrowserMockSpeechRecognizer,
  type BrowserMockSpeechRecognizerOptions,
} from '../speech/mock/mockRecognizer';
export type {
  OfflineSpeechRecognizer,
  OfflineSpeechResult,
  SpeechStatus as OfflineSpeechStatus,
} from '../speech/contract';
~~~

Update offlineSpeech.test.ts so each recognizer is created for a fixed result and recognize receives only signal, onStatus, and onPartial.

- [ ] **Step 5: Run the focused and existing tests**

Run:

    cd frontend-demo
    npx vitest run src/speech/contract.test.ts src/demo/offlineSpeech.test.ts

Expected: all tests PASS.

- [ ] **Step 6: Commit**

    git add frontend-demo/src/speech frontend-demo/src/demo/offlineSpeech.ts frontend-demo/src/demo/offlineSpeech.test.ts
    git commit -m "refactor(speech): define cross-platform recognizer contract"

## Task 2: Normalize spoken Chinese before local scoring

**Files:**

- Create: frontend-demo/src/speech/normalizeTranscript.ts
- Create: frontend-demo/src/speech/normalizeTranscript.test.ts
- Modify: frontend-demo/src/demo/scoring.ts
- Modify: frontend-demo/src/demo/scoring.test.ts

- [ ] **Step 1: Write failing normalization tests**

~~~typescript
import { describe, expect, it } from 'vitest';
import { normalizeSpeechTranscript } from './normalizeTranscript';

describe('normalizeSpeechTranscript', () => {
  it.each([
    ['意思是范围。', '范围'],
    ['就是 范围 呀', '范围'],
    ['我觉得是交通工具吧', '交通工具'],
    ['应该是　笔记本呢', '笔记本'],
  ])('normalizes %s', (input, expected) => {
    expect(normalizeSpeechTranscript(input)).toBe(expected);
  });

  it('does not remove a suffix character from the middle', () => {
    expect(normalizeSpeechTranscript('巴黎呢喃')).toBe('巴黎呢喃');
  });
});
~~~

Add a scoring regression:

~~~typescript
it('accepts a fixed spoken prefix and suffix around an accepted answer', () => {
  expect(scoreTabletAnswer(range, '意思是范围呀')).toMatchObject({ grade: 'correct' });
});
~~~

- [ ] **Step 2: Run the test and verify RED**

    cd frontend-demo
    npx vitest run src/speech/normalizeTranscript.test.ts src/demo/scoring.test.ts

Expected: FAIL because normalizeSpeechTranscript does not exist and the spoken answer is currently wrong.

- [ ] **Step 3: Implement the normalizer**

~~~typescript
const PREFIXES = ['我觉得是', '应该是', '意思是', '就是'] as const;
const SUFFIXES = ['啊', '呀', '吧', '呢'] as const;
const PUNCTUATION = /[\s，。！？；：、“”‘’（）【】《》、.,!?;:'"()[\]{}]/gu;

export function normalizeSpeechTranscript(value: string): string {
  let normalized = value.normalize('NFKC').trim();
  const prefix = PREFIXES.find((candidate) => normalized.startsWith(candidate));
  if (prefix) normalized = normalized.slice(prefix.length);
  normalized = normalized.replace(PUNCTUATION, '');
  const suffix = SUFFIXES.find((candidate) => normalized.endsWith(candidate));
  if (suffix) normalized = normalized.slice(0, -suffix.length);
  return normalized;
}
~~~

Call normalizeSpeechTranscript at the start of scoreTabletAnswer and pass the normalized text to scoreAnswer. Do not change scoreAnswer for legacy text-entry flows.

- [ ] **Step 4: Run focused and full unit tests**

    cd frontend-demo
    npx vitest run src/speech/normalizeTranscript.test.ts src/demo/scoring.test.ts
    npm run test:unit

Expected: focused tests and all unit tests PASS.

- [ ] **Step 5: Commit**

    git add frontend-demo/src/speech/normalizeTranscript.ts frontend-demo/src/speech/normalizeTranscript.test.ts frontend-demo/src/demo/scoring.ts frontend-demo/src/demo/scoring.test.ts
    git commit -m "feat(speech): normalize spoken Chinese answers"

## Task 3: Pin and verify all ASR artifacts

**Files:**

- Create: frontend-demo/asr/sherpa-onnx.lock.json
- Create: frontend-demo/scripts/asr/manifest.mjs
- Create: frontend-demo/scripts/asr/download.mjs
- Create: frontend-demo/scripts/asr/download.test.mjs
- Modify: frontend-demo/package.json
- Modify: frontend-demo/.gitignore

- [ ] **Step 1: Write failing downloader tests**

Use node:test and a temporary local HTTP server. Cover:

- successful size and SHA-256 verification;
- primary URL failure followed by a verified mirror;
- hash mismatch removes the temporary file;
- size mismatch rejects;
- existing verified file skips download;
- AbortSignal removes partial output.

The main assertion must be:

~~~javascript
await assert.rejects(
  downloadArtifact(badHashArtifact, targetPath, { fetchImpl }),
  /MODEL_INTEGRITY_FAILED/,
);
await assert.rejects(fs.access(targetPath));
await assert.rejects(fs.access(targetPath + '.partial'));
~~~

- [ ] **Step 2: Run the downloader test and verify RED**

    cd frontend-demo
    node --test scripts/asr/download.test.mjs

Expected: FAIL because manifest.mjs and download.mjs do not exist.

- [ ] **Step 3: Add the real lock file**

Create sherpa-onnx.lock.json with:

~~~json
{
  "schemaVersion": 1,
  "runtime": {
    "version": "1.13.4",
    "sourceCommit": "142807252687d81b40d6315f23470a1512a00de3",
    "license": "Apache-2.0",
    "androidArchive": {
      "fileName": "sherpa-onnx-v1.13.4-android.tar.bz2",
      "sizeBytes": 45068327,
      "sha256": "7983fc3de23f6e64148f2fb05fa94a2efaa8c0516cc1573383dc5c7d4d2a43b0",
      "urls": [
        "https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.13.4/sherpa-onnx-v1.13.4-android.tar.bz2"
      ]
    }
  },
  "model": {
    "id": "streaming-zipformer-zh-14m-int8-2023-02-23",
    "sourceRevision": "204ad334e2e683fd295359930cc16fc0432a23ac",
    "license": "Apache-2.0",
    "language": ["zh-CN"],
    "sampleRate": 16000,
    "files": [
      {
        "name": "encoder.onnx",
        "sourceName": "encoder-epoch-99-avg-1.int8.onnx",
        "sizeBytes": 21621684,
        "sha256": "1c556ea57cec304e55ec4b72e52c1cc098bb01476ed7d90f3de939fe126487b1"
      },
      {
        "name": "decoder.onnx",
        "sourceName": "decoder-epoch-99-avg-1.int8.onnx",
        "sizeBytes": 1888682,
        "sha256": "22f123bb8cba9b38974b3df18a3f45e7081f4985ebb2e075d9f21f618c468bbf"
      },
      {
        "name": "joiner.onnx",
        "sourceName": "joiner-epoch-99-avg-1.int8.onnx",
        "sizeBytes": 1795562,
        "sha256": "a7cf9d82757bdcf786059454495a9ca95e4bd7347f72473fc08d794475c36169"
      },
      {
        "name": "tokens.txt",
        "sourceName": "tokens.txt",
        "sizeBytes": 48697,
        "sha256": "8b294db9045d6e5f94647f4c1eec1af4da143a75053c399611444b378ff966ac"
      }
    ],
    "selfTest": {
      "sourceName": "test_wavs/0.wav",
      "sizeBytes": 179646,
      "sha256": "668bf8df51a10027b84d5d8816a1ce11ae93545538dc05cfe2aa6811d399c250",
      "expectedTranscript": "对我做了介绍那么我想说的是大家如果对我的研究感兴趣"
    }
  },
  "build": {
    "emscriptenImage": "emscripten/emsdk:4.0.23@sha256:86537645c51e44899812d29820ee3b64b96c321ebb2aba4416a04ceeb1bcde62"
  }
}
~~~

manifest.mjs derives each pinned Hugging Face primary URL and hf-mirror URL from sourceRevision and sourceName. It validates exact keys, lowercase 64-character hashes, positive integer sizes, HTTPS URLs, and the approved Apache-2.0 license.

- [ ] **Step 4: Implement the fail-closed downloader**

download.mjs must stream bytes to target.partial, update createHash('sha256'), count bytes, fsync, verify size and hash, then rename. Wrap failures with a technical code but keep the original cause. Never expose a skip-verification flag.

Use fs.open with wx for the partial file so concurrent builds cannot overwrite one another. If a verified target already exists, return it without network access.

- [ ] **Step 5: Add scripts and ignores**

Add:

~~~json
{
  "scripts": {
    "test:asr-tools": "node --test scripts/asr/*.test.mjs",
    "asr:fetch:model": "node scripts/asr/download.mjs model",
    "asr:fetch:android": "node scripts/asr/download.mjs android"
  }
}
~~~

Add to frontend-demo/.gitignore:

    .asr-cache/
    public/asr/
    android/app/src/main/assets/asr/
    android/app/src/main/jniLibs/

- [ ] **Step 6: Run tests**

    cd frontend-demo
    npm run test:asr-tools
    npm run test:unit

Expected: downloader tests and existing unit tests PASS.

- [ ] **Step 7: Commit**

    git add frontend-demo/asr frontend-demo/scripts/asr frontend-demo/package.json frontend-demo/package-lock.json frontend-demo/.gitignore
    git commit -m "build(asr): pin and verify sherpa artifacts"

## Task 4: Build reproducible WebAssembly artifacts

**Files:**

- Create: frontend-demo/scripts/asr/build-wasm.sh
- Create: frontend-demo/scripts/asr/verify-wasm-build.mjs
- Create: frontend-demo/scripts/asr/verify-wasm-build.test.mjs
- Modify: frontend-demo/package.json

- [ ] **Step 1: Write a failing output verifier test**

Create a temporary output directory with one missing file and assert verifyWasmBuild rejects. A complete output requires:

- sherpa-onnx-wasm-asr-main.js;
- sherpa-onnx-wasm-asr-main.wasm;
- sherpa-onnx-wasm-asr-main.data;
- sherpa-onnx.js;
- runtime-manifest.json.

- [ ] **Step 2: Run and verify RED**

    cd frontend-demo
    node --test scripts/asr/verify-wasm-build.test.mjs

Expected: FAIL because verify-wasm-build.mjs does not exist.

- [ ] **Step 3: Implement build-wasm.sh**

The script must:

1. set shell strict mode;
2. create frontend-demo/.asr-cache/source;
3. clone sherpa-onnx without checkout when absent;
4. fetch and detach checkout commit 142807252687d81b40d6315f23470a1512a00de3;
5. fail if git rev-parse HEAD differs;
6. call the Task 3 downloader;
7. copy the four verified model files into wasm/asr/assets using encoder.onnx, decoder.onnx, joiner.onnx, and tokens.txt;
8. run build-wasm-simd-asr.sh in the pinned Emscripten image;
9. copy results into public/asr/1.13.4/streaming-zipformer-zh-14m-int8-2023-02-23/simd;
10. calculate SHA-256 and size for every generated file;
11. write runtime-manifest.json atomically.

The Docker invocation must use:

    docker run --rm \
      --volume "$source_dir:/src" \
      --workdir /src \
      emscripten/emsdk:4.0.23@sha256:86537645c51e44899812d29820ee3b64b96c321ebb2aba4416a04ceeb1bcde62 \
      bash -lc "./build-wasm-simd-asr.sh"

Do not mount the repository root writable. Mount only the pinned source directory and the explicit output directory.

- [ ] **Step 4: Implement the output verifier**

verify-wasm-build.mjs reads runtime-manifest.json, rejects missing or extra ASR artifacts, validates size and SHA-256, and checks that modelVersion and runtimeVersion equal the lock file.

- [ ] **Step 5: Run verifier tests**

    cd frontend-demo
    node --test scripts/asr/verify-wasm-build.test.mjs

Expected: PASS.

Add package scripts:

~~~json
{
  "scripts": {
    "asr:build:wasm": "bash scripts/asr/build-wasm.sh",
    "asr:verify:wasm": "node scripts/asr/verify-wasm-build.mjs public/asr/1.13.4/streaming-zipformer-zh-14m-int8-2023-02-23"
  }
}
~~~

- [ ] **Step 6: Build WASM artifacts**

    cd frontend-demo
    npm run asr:fetch:model
    bash scripts/asr/build-wasm.sh
    node scripts/asr/verify-wasm-build.mjs public/asr/1.13.4/streaming-zipformer-zh-14m-int8-2023-02-23

Expected: the official SIMD output validates. This step can take several minutes and requires Docker network access. Browsers that fail the SIMD capability probe return PLATFORM_UNSUPPORTED; do not maintain an unverified baseline fork.

- [ ] **Step 7: Commit scripts only**

    git add frontend-demo/scripts/asr frontend-demo/package.json frontend-demo/package-lock.json
    git commit -m "build(asr): add pinned WebAssembly pipeline"

Do not add public/asr or .asr-cache.

## Task 5: Add verified browser model storage

**Files:**

- Create: frontend-demo/src/speech/web/modelCache.ts
- Create: frontend-demo/src/speech/web/modelCache.test.ts
- Create: frontend-demo/src/speech/web/runtimeManifest.ts

- [ ] **Step 1: Write failing cache tests**

Inject fetch, CacheStorage, SubtleCrypto, and storage estimate dependencies. Test:

- insufficient quota returns STORAGE_QUOTA_EXCEEDED before fetch;
- verified downloads are cached;
- a cached verified version skips fetch;
- corrupt cached bytes are evicted and downloaded again;
- failed new version leaves the old active version untouched;
- only two verified versions remain after activation;
- aborted downloads write no active marker.

- [ ] **Step 2: Run and verify RED**

    cd frontend-demo
    npx vitest run src/speech/web/modelCache.test.ts

Expected: FAIL because modelCache.ts does not exist.

- [ ] **Step 3: Implement runtime manifest validation**

runtimeManifest.ts must parse only:

~~~typescript
export interface RuntimeArtifact {
  path: string;
  sizeBytes: number;
  sha256: string;
}

export interface RuntimeManifest {
  runtimeVersion: '1.13.4';
  modelVersion: 'streaming-zipformer-zh-14m-int8-2023-02-23';
  variant: 'simd';
  artifacts: RuntimeArtifact[];
}
~~~

Reject unknown runtime or model versions, duplicate paths, unsafe relative paths, invalid hashes, and non-positive sizes.

- [ ] **Step 4: Implement two-phase cache activation**

Use cache names:

    word-quest-asr-staging:<runtime>:<model>:<variant>
    word-quest-asr-active:<runtime>:<model>:<variant>

Fetch each artifact, check Content-Length when present, read ArrayBuffer, calculate crypto.subtle.digest('SHA-256'), and only put verified responses into staging. Materialize verified cached Responses as Blob URLs for loader JS, WASM, data, and sherpa wrapper files; return the URLs to the Worker initializer and revoke them during dispose. Execute the supplied selfTest callback before writing the active metadata record.

If activation fails, delete staging and retain the previous active cache.

- [ ] **Step 5: Run tests**

    cd frontend-demo
    npx vitest run src/speech/web/modelCache.test.ts
    npm run test:unit

Expected: all tests PASS.

- [ ] **Step 6: Commit**

    git add frontend-demo/src/speech/web
    git commit -m "feat(web-asr): verify and cache offline runtime"

## Task 6: Define the Worker protocol and sherpa engine wrapper

**Files:**

- Create: frontend-demo/src/speech/web/workerProtocol.ts
- Create: frontend-demo/src/speech/web/workerProtocol.test.ts
- Create: frontend-demo/src/speech/web/sherpaEngine.ts
- Create: frontend-demo/src/speech/web/sherpaEngine.test.ts
- Create: frontend-demo/src/speech/web/sherpa.worker.ts

- [ ] **Step 1: Write failing protocol tests**

Cover exact request and response validation for:

- init;
- start with sessionId and sampleRate;
- audio with transferable Float32Array;
- finish;
- cancel;
- partial;
- final;
- no-speech;
- error.

Reject unknown message types, empty session IDs, wrong sample rates, non-Float32 audio, and events for stale sessions.

- [ ] **Step 2: Run and verify RED**

    cd frontend-demo
    npx vitest run src/speech/web/workerProtocol.test.ts src/speech/web/sherpaEngine.test.ts

Expected: FAIL because the modules do not exist.

- [ ] **Step 3: Implement a testable engine boundary**

~~~typescript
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
~~~

SherpaEngine owns one recognizer and at most one stream. It accepts 100 ms audio blocks, drains decode while isReady, emits changed partial text, and finalizes on endpoint, 5 seconds, explicit finish, or cancel.

The engine returns no-speech when no non-empty transcript appears before 3 seconds.

- [ ] **Step 4: Implement the Worker**

sherpa.worker.ts validates every inbound message, correlates by sessionId, imports the verified Emscripten runtime, creates the recognizer with:

- sample rate 16000;
- feature dimension 80;
- greedy search;
- one WASM inference thread so Safari does not require cross-origin isolated pthread support;
- endpoint enabled;
- rule 2 trailing silence 0.80 seconds;
- maximum utterance 5.00 seconds.

Worker errors must map to ENGINE_INIT_FAILED or ENGINE_RUNTIME_ERROR. Do not post stack traces or raw audio.

- [ ] **Step 5: Run unit tests**

    cd frontend-demo
    npx vitest run src/speech/web/workerProtocol.test.ts src/speech/web/sherpaEngine.test.ts

Expected: PASS.

- [ ] **Step 6: Add a real model self-test**

Create a Playwright test that loads the built Worker, feeds the pinned 0.wav fixture without opening a microphone, and expects the transcript:

    对我做了介绍那么我想说的是大家如果对我的研究感兴趣

Run:

    cd frontend-demo
    npx playwright test tests/web-asr-model.spec.ts

Expected: PASS with the built WASM assets present.

- [ ] **Step 7: Commit**

    git add frontend-demo/src/speech/web frontend-demo/tests/web-asr-model.spec.ts
    git commit -m "feat(web-asr): run sherpa inference in a Worker"

## Task 7: Capture browser audio and implement WebSherpaOnnxRecognizer

**Files:**

- Create: frontend-demo/src/speech/web/speech.worklet.ts
- Create: frontend-demo/src/speech/web/audioCapture.ts
- Create: frontend-demo/src/speech/web/audioCapture.test.ts
- Create: frontend-demo/src/speech/web/webRecognizer.ts
- Create: frontend-demo/src/speech/web/webRecognizer.test.ts

- [ ] **Step 1: Write failing recognizer tests**

Test:

- prepare reports download progress and reaches ready;
- microphone permission is requested only inside recognize;
- worklet batches approximately 100 ms of mono Float32 PCM;
- permission denial maps to MIC_PERMISSION_DENIED;
- a previously blocked permission maps to MIC_PERMISSION_BLOCKED;
- device-busy errors map to MIC_IN_USE;
- AbortSignal stops tracks, disconnects nodes, tells Worker to cancel, and rejects AbortError;
- visibility hidden cancels without returning wrong;
- Worker final resolves success;
- Worker no-speech resolves no-speech;
- dispose terminates Worker and closes AudioContext.

- [ ] **Step 2: Run and verify RED**

    cd frontend-demo
    npx vitest run src/speech/web/audioCapture.test.ts src/speech/web/webRecognizer.test.ts

Expected: FAIL because audioCapture.ts and webRecognizer.ts do not exist.

- [ ] **Step 3: Implement AudioWorklet batching**

speech.worklet.ts must:

- read only channel zero;
- copy input samples because browser-owned buffers are reused;
- accumulate until at least sampleRate divided by 10 samples;
- post one transferable Float32Array;
- discard buffered samples after stop;
- never write audio to storage.

- [ ] **Step 4: Implement audioCapture.ts**

Request:

~~~typescript
await navigator.mediaDevices.getUserMedia({
  audio: {
    channelCount: 1,
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  },
});
~~~

Create AudioContext only after the user action. Load the worklet through new URL('./speech.worklet.ts', import.meta.url). Stop every MediaStreamTrack and close all nodes on finish, error, abort, visibility hidden, and dispose.

- [ ] **Step 5: Implement WebSherpaOnnxRecognizer**

The recognizer:

1. prepare selects SIMD by WebAssembly.validate using a fixed SIMD probe;
2. modelCache verifies and activates the runtime;
3. recognize sends start before forwarding worklet chunks;
4. maps Worker states to SpeechStatus;
5. ignores messages whose sessionId is not current;
6. resolves one final result exactly once;
7. performs idempotent cleanup.

- [ ] **Step 6: Run tests**

    cd frontend-demo
    npx vitest run src/speech/web/audioCapture.test.ts src/speech/web/webRecognizer.test.ts
    npm run test:unit

Expected: all tests PASS with no unhandled rejection.

- [ ] **Step 7: Commit**

    git add frontend-demo/src/speech/web
    git commit -m "feat(web-asr): capture microphone audio offline"

## Task 8: Connect real Web ASR to UI-09 and offline app shell

**Files:**

- Create: frontend-demo/src/speech/createRecognizer.ts
- Create: frontend-demo/src/speech/createRecognizer.test.ts
- Create: frontend-demo/src/serviceWorkerRegistration.ts
- Create: frontend-demo/public/sw.js
- Modify: frontend-demo/src/Prototype.tsx
- Modify: frontend-demo/src/prototype.css
- Modify: frontend-demo/src/main.tsx
- Modify: frontend-demo/tests/word-quest-interactions.spec.ts
- Modify: frontend-demo/tests/responsive.spec.ts

- [ ] **Step 1: Write failing factory and UI tests**

Factory expectations:

- review=1 always creates Mock;
- asr=mock is accepted only in non-production QA builds;
- supported browser creates Web Adapter;
- unsupported browser returns PLATFORM_UNSUPPORTED.

E2E expectations:

- review UI still says LOCAL MOCK and makes zero microphone/network calls;
- normal UI says 设备侧离线语音;
- model download progress is visible and accessible;
- no-speech stays on UI-09;
- permission errors do not advance;
- success and wrong retain current UI-17 timing;
- leaving UI-09 cancels recognition;
- no duplicate answer is recorded.

- [ ] **Step 2: Run and verify RED**

    cd frontend-demo
    npx vitest run src/speech/createRecognizer.test.ts
    npx playwright test tests/word-quest-interactions.spec.ts --grep "real offline speech"

Expected: FAIL because the factory and real UI states do not exist.

- [ ] **Step 3: Implement runtime selection**

Define a tiny injected PlatformDetector so tests remain independent. In this task its production detector selects only review Mock or Web WASM. Review mode must short-circuit before importing Web modules. Task 10 adds the Capacitor Android branch after the exact native packages and Plugin contract exist.

- [ ] **Step 4: Refactor ChallengeScreen**

Move SpeechStatus imports to the shared contract. Create the recognizer once per runtime, call prepare on UI-09 entry, and call dispose on application unmount.

For Mock review, build the fixed result for the active word before recognize. Do not pass wordId to Web or Android.

Change labels:

- review: LOCAL MOCK · 不访问麦克风或网络;
- Web ready: WASM · 已离线缓存;
- Android ready: ANDROID NATIVE · 设备内识别.

Display safe error copy from the unified code table. Keep scoreTabletAnswer, dispatch, feedback sound, and UI-17 timing unchanged.

- [ ] **Step 5: Add Service Worker**

public/sw.js uses versioned cache-first handling for built static assets and navigation fallback. It must not cache API requests, opaque third-party responses, or failed responses. The ASR model remains managed by modelCache.

serviceWorkerRegistration.ts registers only in production and exposes update failure through console.warn without blocking the app.

- [ ] **Step 6: Run regression suite**

    cd frontend-demo
    npm run check:runtime
    npm run test:unit
    npm run test:e2e
    npm run test:sites
    npm run build

Expected: runtime integrity, unit, E2E, Sites, TypeScript, and Vite build PASS. Vite size warnings are recorded but do not count as test failures.

- [ ] **Step 7: Verify offline Web reload**

Use Playwright:

1. load normal Web mode online;
2. wait for model cache ready;
3. reload once;
4. set context offline;
5. reload;
6. feed fixture audio;
7. assert a final transcript.

- [ ] **Step 8: Commit**

    git add frontend-demo/src/speech frontend-demo/src/Prototype.tsx frontend-demo/src/prototype.css frontend-demo/src/main.tsx frontend-demo/public/sw.js frontend-demo/src/serviceWorkerRegistration.ts frontend-demo/tests
    git commit -m "feat(web-asr): connect offline recognition to learning flow"

## Task 9: Scaffold the Capacitor Android host

**Files:**

- Create: frontend-demo/capacitor.config.ts
- Create: frontend-demo/android/
- Modify: frontend-demo/package.json
- Modify: frontend-demo/package-lock.json
- Modify: frontend-demo/.gitignore

- [ ] **Step 1: Install the Android toolchain**

The current machine has Java 21 and Docker but no sdkmanager or adb. Install:

    brew install --cask android-commandlinetools
    sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.0.0"
    yes | sdkmanager --licenses

Verification:

    adb version
    sdkmanager --list_installed

Expected: platform-tools, android-36, and build-tools 36.0.0 are installed.

- [ ] **Step 2: Add exact Capacitor dependencies**

    cd frontend-demo
    npm install --save-exact @capacitor/core@8.5.0 @capacitor/android@8.5.0
    npm install --save-dev --save-exact @capacitor/cli@8.5.0

- [ ] **Step 3: Create and test Capacitor configuration**

Create a failing test that imports capacitor.config.ts and expects:

- appId com.qinjobs.wordquest;
- appName Word Quest;
- webDir dist/client;
- androidScheme https;
- cleartext false.

Create:

~~~typescript
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.qinjobs.wordquest',
  appName: 'Word Quest',
  webDir: 'dist/client',
  server: {
    androidScheme: 'https',
    cleartext: false,
  },
};

export default config;
~~~

- [ ] **Step 4: Generate Android and lock versions**

    cd frontend-demo
    npx cap add android

Set frontend-demo/android/variables.gradle:

    minSdkVersion = 26
    compileSdkVersion = 36
    targetSdkVersion = 36

Add android.permission.RECORD_AUDIO to AndroidManifest.xml. Do not add storage permissions.

- [ ] **Step 5: Add build scripts**

Add:

~~~json
{
  "scripts": {
    "android:sync": "npm run build && npx cap sync android",
    "android:test": "cd android && ./gradlew testDebugUnitTest",
    "android:assemble": "npm run asr:prepare:android && npm run android:sync && cd android && ./gradlew assembleDebug"
  }
}
~~~

- [ ] **Step 6: Verify and commit**

    cd frontend-demo
    npm run build
    npx cap sync android
    cd android
    ./gradlew testDebugUnitTest

Expected: Web assets sync and generated Android unit tests PASS.

    git add frontend-demo/capacitor.config.ts frontend-demo/android frontend-demo/package.json frontend-demo/package-lock.json frontend-demo/.gitignore
    git commit -m "build(android): add Capacitor host"

## Task 10: Implement the Kotlin Plugin contract

**Files:**

- Create: frontend-demo/src/speech/android/SherpaOnnxPlugin.ts
- Create: frontend-demo/src/speech/android/capacitorRecognizer.ts
- Create: frontend-demo/src/speech/android/capacitorRecognizer.test.ts
- Modify: frontend-demo/src/speech/createRecognizer.ts
- Modify: frontend-demo/src/speech/createRecognizer.test.ts
- Create: frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/SherpaOnnxPlugin.kt
- Create: frontend-demo/android/app/src/test/java/com/qinjobs/wordquest/speech/SessionRegistryTest.kt

- [ ] **Step 1: Write failing TypeScript Adapter tests**

Use an injected Plugin implementation. Test:

- prepare maps native ready;
- start creates a unique sessionId;
- status and partial events are filtered by sessionId;
- final resolves once;
- native errors map to unified errors;
- AbortSignal calls cancel exactly once;
- late final after abort is ignored;
- dispose removes listeners and calls release.
- createRecognizer selects this Adapter when Capacitor reports native Android.

- [ ] **Step 2: Run and verify RED**

    cd frontend-demo
    npx vitest run src/speech/android/capacitorRecognizer.test.ts

Expected: FAIL because the Android Adapter does not exist.

- [ ] **Step 3: Define the Capacitor Plugin API**

~~~typescript
export interface NativeStartOptions {
  sessionId: string;
  maxDurationMs: 5000;
  noSpeechTimeoutMs: 3000;
  trailingSilenceMs: 800;
}

export interface NativeSpeechEvent {
  sessionId: string;
  status: 'listening' | 'transcribing';
  partial?: string;
}

export interface NativeFinalEvent {
  sessionId: string;
  kind: 'success' | 'no-speech';
  transcript?: string;
}

export interface SherpaOnnxPlugin {
  prepare(): Promise<{ runtimeVersion: string; modelVersion: string }>;
  start(options: NativeStartOptions): Promise<void>;
  cancel(options: { sessionId: string }): Promise<void>;
  release(): Promise<void>;
  addListener(eventName: 'speechState', listener: (event: NativeSpeechEvent) => void): Promise<{ remove(): Promise<void> }>;
  addListener(eventName: 'speechFinal', listener: (event: NativeFinalEvent) => void): Promise<{ remove(): Promise<void> }>;
  addListener(eventName: 'speechError', listener: (event: { sessionId: string; code: string }) => void): Promise<{ remove(): Promise<void> }>;
}
~~~

- [ ] **Step 4: Implement the TypeScript Adapter**

registerPlugin('SherpaOnnx') is isolated in SherpaOnnxPlugin.ts. capacitorRecognizer.ts receives a Plugin in tests and defaults to the registered Plugin in production.

Use one active deferred result. Cleanup listeners and cancellation idempotently. Never send wordId, expected answer, or accepted phrases.

- [ ] **Step 5: Write failing Kotlin SessionRegistry tests**

Test that only one session is active, replacement rejects, cancel is idempotent, and stale callbacks are ignored.

Run:

    cd frontend-demo/android
    ./gradlew testDebugUnitTest --tests "*SessionRegistryTest"

Expected: FAIL because SessionRegistry does not exist.

- [ ] **Step 6: Implement Plugin shell and SessionRegistry**

SherpaOnnxPlugin.kt:

- declares @CapacitorPlugin(name = "SherpaOnnx", permissions = [Permission(alias = "microphone", strings = [Manifest.permission.RECORD_AUDIO])]);
- runs prepare and start off the main thread;
- requests permission only from start;
- emits speechState, speechFinal, and speechError;
- maps native failures to approved codes;
- cancels in handleOnPause;
- releases in handleOnDestroy.

- [ ] **Step 7: Run tests and commit**

    cd frontend-demo
    npx vitest run src/speech/android/capacitorRecognizer.test.ts
    cd android
    ./gradlew testDebugUnitTest

Expected: TypeScript and Kotlin tests PASS.

    git add frontend-demo/src/speech/android frontend-demo/android/app/src
    git commit -m "feat(android-asr): define Capacitor speech bridge"

## Task 11: Implement Android AudioRecord and sherpa JNI inference

**Files:**

- Create: frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/AudioRecordSource.kt
- Create: frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/AndroidSpeechEngine.kt
- Create: frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/RecognitionSession.kt
- Create: frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/NativeModelVerifier.kt
- Create: frontend-demo/android/app/src/main/java/com/k2fsa/sherpa/onnx/FeatureConfig.kt
- Create: frontend-demo/android/app/src/main/java/com/k2fsa/sherpa/onnx/HomophoneReplacerConfig.kt
- Create: frontend-demo/android/app/src/main/java/com/k2fsa/sherpa/onnx/OnlineRecognizer.kt
- Create: frontend-demo/android/app/src/main/java/com/k2fsa/sherpa/onnx/OnlineStream.kt
- Create: frontend-demo/android/app/src/main/java/com/k2fsa/sherpa/onnx/QnnConfig.kt
- Create: frontend-demo/android/app/src/test/java/com/qinjobs/wordquest/speech/AndroidSpeechEngineTest.kt
- Create: frontend-demo/android/app/src/androidTest/java/com/qinjobs/wordquest/speech/SherpaModelInstrumentedTest.kt
- Modify: frontend-demo/scripts/asr/download.mjs
- Modify: frontend-demo/android/app/build.gradle
- Modify: frontend-demo/android/app/src/main/AndroidManifest.xml

- [ ] **Step 1: Write failing pure Kotlin engine tests**

Define injected PcmSource and StreamingDecoder interfaces. Test:

- 100 ms chunks are forwarded;
- changed partials emit once;
- 3-second silence returns no-speech;
- endpoint with text returns success;
- 5-second limit finalizes last partial;
- cancel stops source and releases stream;
- runtime exception maps to ENGINE_RUNTIME_ERROR;
- only one completion callback fires.

- [ ] **Step 2: Run and verify RED**

    cd frontend-demo/android
    ./gradlew testDebugUnitTest --tests "*AndroidSpeechEngineTest"

Expected: FAIL because engine interfaces and implementation do not exist.

- [ ] **Step 3: Fetch pinned Kotlin bindings and native libraries**

Extend asr:fetch:android to:

- download and verify the 45,068,327-byte Android archive;
- extract libonnxruntime.so and libsherpa-onnx-jni.so for arm64-v8a, armeabi-v7a, and x86_64;
- fetch FeatureConfig.kt, HomophoneReplacerConfig.kt, OnlineRecognizer.kt, OnlineStream.kt, and QnnConfig.kt from source commit 142807252687d81b40d6315f23470a1512a00de3;
- copy bindings under com/k2fsa/sherpa/onnx;
- copy verified INT8 model files under assets/asr/model;
- copy LICENSE and model provenance.

Every fetched file is verified before copying. Commit the five pinned Kotlin binding sources, LICENSE, and provenance text. Keep model files and native libraries ignored.

Add this exact package script:

~~~json
{
  "scripts": {
    "asr:prepare:android": "node scripts/asr/download.mjs prepare-android"
  }
}
~~~

- [ ] **Step 4: Implement AudioRecordSource**

Use:

- MediaRecorder.AudioSource.MIC;
- 16000 Hz;
- CHANNEL_IN_MONO;
- ENCODING_PCM_16BIT;
- a buffer at least twice AudioRecord.getMinBufferSize;
- 1600-sample reads for 100 ms chunks.

Convert ShortArray to FloatArray by dividing by 32768.0f. Check RECORD_AUDIO before creating AudioRecord. Handle ERROR_BAD_VALUE, ERROR_INVALID_OPERATION, and dead objects explicitly.

- [ ] **Step 5: Implement AndroidSpeechEngine**

Create one OnlineRecognizer with:

- feature sample rate 16000;
- feature dimension 80;
- INT8 encoder, decoder, and joiner assets;
- tokens asset;
- greedy search;
- endpoint enabled;
- one thread on armeabi-v7a and two threads on arm64-v8a;
- trailing-silence rule 0.80 seconds.

RecognitionSession owns AudioRecordSource and OnlineStream. It performs decode on a dedicated single-thread ExecutorService, emits changed partials, enforces timeout clocks using elapsedRealtime, and always releases Stream and AudioRecord in finally.

- [ ] **Step 6: Implement model verification**

NativeModelVerifier reads the packaged manifest and verifies model version, exact sizes, and SHA-256 on first start. Store a verification marker keyed by app versionCode, model version, and APK lastUpdateTime. On recognizer initialization failure, invalidate the marker and verify again once.

- [ ] **Step 7: Configure Gradle**

Set:

    android.defaultConfig.minSdkVersion 26
    android.defaultConfig.ndk.abiFilters "arm64-v8a", "armeabi-v7a", "x86_64"
    android.aaptOptions.noCompress "onnx", "txt"

Add a verifyAsrAssets Exec task that runs node scripts/asr/download.mjs verify-android and make preBuild depend on it.

Configure release ABI splits for arm64-v8a and armeabi-v7a with universalApk false. Keep x86_64 in debug only.

- [ ] **Step 8: Add instrumentation self-test**

SherpaModelInstrumentedTest feeds the pinned 0.wav asset without opening a microphone and asserts the exact expected transcript.

Run:

    cd frontend-demo
    npm run asr:fetch:android
    cd android
    ./gradlew connectedDebugAndroidTest

Expected: model integrity and fixed WAV decoding PASS on an emulator.

- [ ] **Step 9: Run Android unit and build checks**

    cd frontend-demo/android
    ./gradlew testDebugUnitTest
    ./gradlew assembleDebug
    ./gradlew assembleRelease

Inspect APKs:

    unzip -l app/build/outputs/apk/debug/app-debug.apk | rg "lib/(arm64-v8a|armeabi-v7a|x86_64)/(libonnxruntime|libsherpa-onnx-jni).so"
    find app/build/outputs/apk/release -name "*.apk" -maxdepth 2 -print

Expected: debug includes three ABIs; release emits separate arm64-v8a and armeabi-v7a APKs.

- [ ] **Step 10: Commit source and build rules only**

    git add frontend-demo/android frontend-demo/scripts/asr frontend-demo/package.json frontend-demo/package-lock.json
    git commit -m "feat(android-asr): run sherpa recognition natively"

Do not add downloaded model files or native libraries.

## Task 12: Full end-to-end verification, diagnostics, and release notes

**Files:**

- Create: frontend-demo/src/speech/diagnostics.ts
- Create: frontend-demo/src/speech/diagnostics.test.ts
- Create: frontend-demo/tests/asr-offline.spec.ts
- Create: frontend-demo/docs/asr-device-acceptance.md
- Modify: frontend-demo/design-qa.md
- Modify: README.md
- Modify: frontend-demo/package.json

- [ ] **Step 1: Write failing diagnostics tests**

The ring buffer:

- stores at most 200 entries;
- allows only platform, runtimeVersion, modelVersion, result, prepareMs, speechMs, finalizeMs, and errorCode;
- rejects audio, transcript, wordId, answer, account, name, and device identifiers;
- exports only after an explicit function call.

- [ ] **Step 2: Run and verify RED**

    cd frontend-demo
    npx vitest run src/speech/diagnostics.test.ts

Expected: FAIL because diagnostics.ts does not exist.

- [ ] **Step 3: Implement the bounded diagnostics buffer**

Keep it memory-only for this version. Use a readonly allowlist and freeze copied entries. Do not use localStorage, IndexedDB, network, console output, or analytics.

- [ ] **Step 4: Add end-to-end offline tests**

Web:

- review mode requests neither microphone nor ASR network;
- normal mode caches runtime, goes offline, reloads, and decodes fixture audio;
- permission denied and no-speech do not advance;
- correct and wrong still navigate to UI-17;
- 30 answers produce one UI-18 report.

Android:

- airplane mode immediately after install;
- model initializes;
- fixture decode succeeds;
- mic permission granted, denied, and permanently denied;
- app background cancels;
- 30 sessions finish without stale callbacks.

- [ ] **Step 5: Run the complete Web suite**

    cd frontend-demo
    npm run check:runtime
    npm run test:asr-tools
    npm run test:unit
    npm run test:e2e
    npm run test:sites
    npm run build

Expected: every command exits zero.

- [ ] **Step 6: Run the complete Android suite**

    cd frontend-demo
    npm run asr:fetch:android
    npm run android:sync
    cd android
    ./gradlew testDebugUnitTest
    ./gradlew connectedDebugAndroidTest
    ./gradlew assembleDebug
    ./gradlew assembleRelease

Expected: every command exits zero and ABI-specific release APKs exist.

- [ ] **Step 7: Execute device acceptance**

Record results in frontend-demo/docs/asr-device-acceptance.md for:

- one Android 8 armeabi-v7a tablet;
- one Android arm64 tablet;
- Android Chrome;
- desktop Chrome or Edge 120+;
- iPadOS 16.4+ Safari.

Measure CER, final correct rate, false-correct count, P95 finalization, warm startup, 30-word stability, and memory growth using the approved thresholds.

Do not mark an untested device as passed.

- [ ] **Step 8: Update README version history**

At the top of README.md 版本概要, add v0.2.0 with:

- Android native sherpa-onnx;
- WebAssembly offline recognition;
- exact supported platforms;
- model version;
- tests actually executed;
- known unsupported devices;
- measured performance results;
- remaining limitation that iPad native Swift is not included.

Only include test counts and device metrics observed during Steps 5-7.

- [ ] **Step 9: Final verification and commit**

    git diff --check
    git status --short
    git diff -- README.md frontend-demo/design-qa.md frontend-demo/docs frontend-demo/src/speech/diagnostics.ts frontend-demo/tests/asr-offline.spec.ts

Then commit only verified release documentation and diagnostics:

    git add README.md frontend-demo/design-qa.md frontend-demo/docs frontend-demo/src/speech/diagnostics.ts frontend-demo/src/speech/diagnostics.test.ts frontend-demo/tests/asr-offline.spec.ts frontend-demo/package.json frontend-demo/package-lock.json
    git commit -m "test(asr): verify offline Android and Web flows"

## Final completion gate

Before claiming completion:

- every new TypeScript function has a test that was observed failing first;
- every pure Kotlin state transition has a failing-then-passing unit test;
- real WASM decodes the pinned WAV;
- real Android JNI decodes the same pinned WAV;
- review mode remains Mock-only;
- Android and Web make no ASR network request after install or cache;
- infrastructure errors never write wrong answers;
- all Web suites pass;
- all Android suites pass;
- APK contents and ABI splits are inspected;
- README v0.2.0 contains only measured results;
- git diff --check passes;
- no model, WASM build, .so, recording, signing key, credential, or user data is tracked by Git.
