import { describe, expect, it } from 'vitest';
import { createOfflineWordTts } from './createWordTts';

describe('createOfflineWordTts', () => {
  it('never loads browser speech synthesis on an unsupported platform', async () => {
    const runtime = createOfflineWordTts({
      platform: { supportsNativeAndroid: () => false },
    });

    await expect(runtime.tts.speak('range')).resolves.toEqual({
      kind: 'unavailable',
      code: 'PLATFORM_UNSUPPORTED',
    });
  });
});
