import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerAppShell } from './serviceWorkerRegistration';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('registerAppShell', () => {
  it('does not register a Service Worker outside production builds', async () => {
    const register = vi.fn();

    await registerAppShell({
      isProduction: false,
      serviceWorker: { register },
      baseUrl: '/',
    });

    expect(register).not.toHaveBeenCalled();
  });

  it('registers the versioned app shell only in a production build', async () => {
    const register = vi.fn(async () => undefined);

    await registerAppShell({
      isProduction: true,
      serviceWorker: { register },
      baseUrl: '/word-quest/',
    });

    expect(register).toHaveBeenCalledWith('/word-quest/sw.js', { scope: '/word-quest/' });
  });

  it('warns with a stable diagnostic and does not reject when registration fails', async () => {
    const register = vi.fn(async () => { throw new Error('raw browser registration failure'); });
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(registerAppShell({
      isProduction: true,
      serviceWorker: { register },
      baseUrl: '/',
    })).resolves.toBeUndefined();

    expect(warning).toHaveBeenCalledWith('WORD_QUEST_SERVICE_WORKER_REGISTRATION_FAILED');
    expect(JSON.stringify(warning.mock.calls)).not.toContain('raw browser registration failure');
  });
});
