import { describe, expect, it } from 'vitest';
import config from '../capacitor.config';

describe('Capacitor Android configuration', () => {
  it('locks the Word Quest Android identity and HTTPS web host policy', () => {
    expect(config).toMatchObject({
      appId: 'com.qinjobs.wordquest',
      appName: 'Word Quest',
      webDir: 'dist/client',
      server: {
        androidScheme: 'https',
        cleartext: false,
      },
    });
  });
});
