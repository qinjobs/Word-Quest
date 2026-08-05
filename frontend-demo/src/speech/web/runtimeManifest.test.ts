import { describe, expect, it } from 'vitest';
import {
  EXPECTED_RUNTIME_ARTIFACT_PATHS,
  RuntimeManifestError,
  parseRuntimeManifest,
} from './runtimeManifest';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHA_C = 'c'.repeat(64);
const SHA_D = 'd'.repeat(64);

const manifest = () => ({
  schemaVersion: 1,
  runtimeVersion: '1.13.4',
  modelVersion: 'streaming-zipformer-zh-14m-int8-2023-02-23',
  variant: 'simd',
  files: [
    { name: 'sherpa-onnx-asr.js', sizeBytes: 11, sha256: SHA_A },
    { name: 'sherpa-onnx-wasm-main-asr.data', sizeBytes: 12, sha256: SHA_B },
    { name: 'sherpa-onnx-wasm-main-asr.js', sizeBytes: 13, sha256: SHA_C },
    { name: 'sherpa-onnx-wasm-main-asr.wasm', sizeBytes: 14, sha256: SHA_D },
  ],
});

const expectInvalid = (value: unknown, message: RegExp): void => {
  expect(() => parseRuntimeManifest(value)).toThrowError(message);
  try {
    parseRuntimeManifest(value);
  } catch (error) {
    expect(error).toBeInstanceOf(RuntimeManifestError);
    expect(error).toMatchObject({ code: 'MODEL_INTEGRITY_FAILED' });
  }
};

describe('parseRuntimeManifest', () => {
  it('consumes the exact Task 4 manifest schema and maps names to artifact paths', () => {
    const parsed = parseRuntimeManifest(manifest());

    expect(parsed).toEqual({
      schemaVersion: 1,
      runtimeVersion: '1.13.4',
      modelVersion: 'streaming-zipformer-zh-14m-int8-2023-02-23',
      variant: 'simd',
      artifacts: manifest().files.map(({ name, ...artifact }) => ({
        path: name,
        ...artifact,
      })),
    });
    expect(parsed.artifacts.map(({ path }) => path)).toEqual(EXPECTED_RUNTIME_ARTIFACT_PATHS);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.artifacts)).toBe(true);
  });

  it.each([
    ['unknown top-level key', { ...manifest(), extra: true }, /unknown key: extra/],
    ['missing top-level key', (() => {
      const value: Record<string, unknown> = manifest();
      delete value.variant;
      return value;
    })(), /missing key: variant/],
    ['unknown file key', {
      ...manifest(),
      files: manifest().files.map((file, index) => index === 0 ? { ...file, url: '/bad' } : file),
    }, /files\[0\].*unknown key: url/],
    ['missing file key', {
      ...manifest(),
      files: manifest().files.map((file, index) => index === 0
        ? { name: file.name, sizeBytes: file.sizeBytes }
        : file),
    }, /files\[0\].*missing key: sha256/],
  ])('rejects %s', (_label, value, message) => {
    expectInvalid(value, message);
  });

  it.each([
    ['schemaVersion', { ...manifest(), schemaVersion: 2 }, /schemaVersion must equal 1/],
    ['runtimeVersion', { ...manifest(), runtimeVersion: '1.13.5' }, /runtimeVersion must equal 1\.13\.4/],
    ['modelVersion', { ...manifest(), modelVersion: 'other-model' }, /modelVersion must equal/],
    ['variant', { ...manifest(), variant: 'baseline' }, /variant must equal simd/],
  ])('rejects an unknown %s', (_label, value, message) => {
    expectInvalid(value, message);
  });

  it.each([
    '/',
    '\\',
    '\0',
    '.',
    '..',
    '/absolute',
    'nested/file',
    'nested\\file',
  ])('rejects unsafe artifact name %j', (name) => {
    const value = manifest();
    value.files[0] = { ...value.files[0], name };

    expectInvalid(value, /safe file name|exactly the four runtime artifacts/);
  });

  it('rejects duplicate, missing, extra, and reordered runtime file names', () => {
    const duplicate = manifest();
    duplicate.files[1] = { ...duplicate.files[1], name: duplicate.files[0].name };
    expectInvalid(duplicate, /name must be unique/);

    const missing = manifest();
    missing.files.pop();
    expectInvalid(missing, /exactly the four runtime artifacts/);

    const extra = manifest();
    extra.files.push({ name: 'extra.js', sizeBytes: 1, sha256: SHA_A });
    expectInvalid(extra, /exactly the four runtime artifacts/);

    const reordered = manifest();
    [reordered.files[0], reordered.files[1]] = [reordered.files[1], reordered.files[0]];
    expectInvalid(reordered, /stable order/);
  });

  it.each([
    ['uppercase hash', 'A'.repeat(64), 1],
    ['short hash', 'a'.repeat(63), 1],
    ['zero size', SHA_A, 0],
    ['negative size', SHA_A, -1],
    ['fractional size', SHA_A, 1.5],
    ['unsafe size', SHA_A, Number.MAX_SAFE_INTEGER + 1],
  ])('rejects %s', (_label, sha256, sizeBytes) => {
    const value = manifest();
    value.files[0] = { ...value.files[0], sha256, sizeBytes };

    expectInvalid(value, /sha256|sizeBytes/);
  });

  it('rejects accessors without invoking their getters', () => {
    const getter = () => {
      throw new Error('getter must not run');
    };
    const value = manifest() as Record<string, unknown>;
    Object.defineProperty(value, 'variant', {
      enumerable: true,
      configurable: true,
      get: getter,
    });

    expectInvalid(value, /variant.*data property|data descriptor/);
  });

  it('rejects non-enumerable and symbol properties', () => {
    const nonEnumerable = manifest() as Record<string, unknown>;
    Object.defineProperty(nonEnumerable, 'extra', {
      enumerable: false,
      value: true,
    });
    expectInvalid(nonEnumerable, /extra|non-enumerable|unknown key/);

    const symbolKey = Symbol('hostile');
    const withSymbol = manifest() as Record<PropertyKey, unknown>;
    withSymbol[symbolKey] = true;
    expectInvalid(withSymbol, /symbol/);
  });

  it('rejects exotic object and array prototypes', () => {
    const exoticManifest = manifest() as Record<string, unknown>;
    Object.setPrototypeOf(exoticManifest, new Date(0));
    expectInvalid(exoticManifest, /plain object|prototype/);

    const exoticFiles = manifest();
    Object.setPrototypeOf(exoticFiles.files, Object.create(Array.prototype));
    expectInvalid(exoticFiles, /files.*plain array|prototype/);
  });

  it('wraps hostile Proxy reflection failures as RuntimeManifestError', () => {
    const ownKeysFailure = new Proxy(manifest(), {
      ownKeys() {
        throw new Error('ownKeys trap failed');
      },
    });
    expectInvalid(ownKeysFailure, /inspect|reflection|runtime manifest/);

    const descriptorFailure = new Proxy(manifest(), {
      getOwnPropertyDescriptor() {
        throw new Error('descriptor trap failed');
      },
    });
    expectInvalid(descriptorFailure, /inspect|reflection|runtime manifest/);
  });
});
