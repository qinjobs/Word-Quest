// @ts-expect-error This test runs in Vitest's Node process; the browser app intentionally omits Node typings.
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const androidRoot = new URL('../android/', import.meta.url);

describe('Capacitor Android host', () => {
  it('locks the supported SDK range and requests only microphone capture permission', async () => {
    const [variables, manifest] = await Promise.all([
      readFile(new URL('variables.gradle', androidRoot), 'utf8'),
      readFile(new URL('app/src/main/AndroidManifest.xml', androidRoot), 'utf8'),
    ]);

    expect(variables).toContain('minSdkVersion = 26');
    expect(variables).toContain('compileSdkVersion = 36');
    expect(variables).toContain('targetSdkVersion = 36');
    expect(manifest).toContain('android.permission.RECORD_AUDIO');
    expect(manifest).not.toMatch(/android\.permission\.(?:READ|WRITE)_(?:EXTERNAL_)?STORAGE/);
  });

  it('declares the bundled HIAI TTS engine required for Huawei offline pronunciation', async () => {
    const manifest = await readFile(new URL('app/src/main/AndroidManifest.xml', androidRoot), 'utf8');

    expect(manifest).toContain('<queries>');
    expect(manifest).toContain('android.intent.action.TTS_SERVICE');
    expect(manifest).toContain('<package android:name="com.huawei.hiai" />');
  });
});
