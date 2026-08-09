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
