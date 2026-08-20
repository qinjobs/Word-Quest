const APP_SHELL_CACHE = 'word-quest-app-shell-v1';
const APP_SHELL_URL = new URL('index.html', self.registration.scope).href;

const cacheAppShell = async () => {
  const cache = await caches.open(APP_SHELL_CACHE);
  const response = await fetch(APP_SHELL_URL);
  if (response.ok && response.type !== 'opaque') {
    await cache.put(APP_SHELL_URL, response.clone());
  }
};

const isCacheableRequest = (request) => {
  if (request.method !== 'GET') return false;
  const url = new URL(request.url);
  return url.origin === self.location.origin && !url.pathname.includes('/api/');
};

const cacheFirst = async (request) => {
  const cache = await caches.open(APP_SHELL_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok && response.type !== 'opaque') {
    await cache.put(request, response.clone());
  }
  return response;
};

const navigationNetworkFirst = async (request) => {
  const cache = await caches.open(APP_SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok && response.type !== 'opaque') {
      await cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    const appShell = (await cache.match(request)) ?? await cache.match(APP_SHELL_URL);
    if (appShell) return appShell;
    throw error;
  }
};

self.addEventListener('install', (event) => {
  event.waitUntil(Promise.all([self.skipWaiting(), cacheAppShell()]));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith('word-quest-app-shell-') && key !== APP_SHELL_CACHE)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!isCacheableRequest(request)) return;
  if (request.mode === 'navigate') {
    event.respondWith(navigationNetworkFirst(request));
    return;
  }
  event.respondWith(cacheFirst(request));
});
