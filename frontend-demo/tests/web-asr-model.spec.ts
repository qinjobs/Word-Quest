import { expect, test } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { build, preview, type PreviewServer } from 'vite';
import {
  cleanupBundledFixture,
  type BundledFixtureCleanupContext,
} from './web-asr-model-cleanup';

const EXPECTED_TRANSCRIPT = '对我做了介绍那么我想说的是大家如果对我的研究感兴趣';
const RUNTIME_BASE_URL = '/asr/1.13.4/streaming-zipformer-zh-14m-int8-2023-02-23/simd/';
const WAV_ROUTE = '/tests/__web-asr-self-test.wav';
const WAV_PATH = path.resolve(
  import.meta.dirname,
  '../.asr-cache/models/streaming-zipformer-zh-14m-int8-2023-02-23/self-test.wav',
);
const FRONTEND_ROOT = path.resolve(import.meta.dirname, '..');
const FIXTURE_HTML = path.resolve(import.meta.dirname, 'web-asr-model-fixture.html');

const startBundledFixture = async (): Promise<{
  readonly origin: string;
  close(): Promise<void>;
}> => {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'word-quest-web-asr-'));
  let server: PreviewServer | undefined;
  const cleanup = async (context?: BundledFixtureCleanupContext): Promise<void> => {
    await cleanupBundledFixture({
      closeServer: async () => {
        const currentServer = server;
        if (!currentServer) return;
        await new Promise<void>((resolve, reject) => {
          currentServer.httpServer.close((cause) => cause ? reject(cause) : resolve());
        });
      },
      removeOutDir: async () => {
        await fs.rm(outDir, { force: true, recursive: true });
      },
    }, context);
  };
  try {
    await build({
      root: FRONTEND_ROOT,
      publicDir: path.resolve(FRONTEND_ROOT, 'public'),
      worker: { format: 'iife' },
      build: {
        emptyOutDir: true,
        outDir,
        rollupOptions: { input: FIXTURE_HTML },
      },
      clearScreen: false,
      logLevel: 'silent',
    });
    server = await preview({
      root: FRONTEND_ROOT,
      build: { outDir },
      preview: { host: '127.0.0.1', port: 0, strictPort: true },
      clearScreen: false,
      logLevel: 'silent',
    });
    const address = server.httpServer.address();
    if (!address || typeof address === 'string') {
      throw new Error('Vite preview did not expose a TCP address.');
    }
    return {
      origin: `http://127.0.0.1:${address.port}`,
      async close(): Promise<void> {
        await cleanup();
      },
    };
  } catch (cause) {
    await cleanup({ primaryFailure: cause });
    throw cause;
  }
};

test('classic Worker decodes the pinned WAV with the verified non-pthread runtime', async ({ page }) => {
  test.setTimeout(120_000);
  let wav: Buffer;
  try {
    wav = await fs.readFile(WAV_PATH);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException)?.code === 'ENOENT') {
      test.skip(true, `Pinned ASR self-test asset is unavailable: ${String(cause)}`);
      return;
    }
    throw cause;
  }
  const fixture = await startBundledFixture();
  try {
    await page.route(`**${WAV_ROUTE}`, async (route) => {
      await route.fulfill({
        body: wav,
        contentType: 'audio/wav',
        status: 200,
      });
    });
    await page.goto(`${fixture.origin}/tests/web-asr-model-fixture.html`);

    const result = await page.evaluate(async ({ runtimeBaseUrl, wavUrl }) => (
      globalThis.runWebAsrModelFixture({ runtimeBaseUrl, wavUrl })
    ), { runtimeBaseUrl: RUNTIME_BASE_URL, wavUrl: WAV_ROUTE });

    console.log(`REAL_WEB_ASR_TRANSCRIPT=${result.transcript}`);
    expect(result.crossOriginIsolated).toBe(false);
    expect(result.partials.length).toBeGreaterThan(0);
    expect(result.transcript).toBe(EXPECTED_TRANSCRIPT);
  } finally {
    await fixture.close();
  }
});
