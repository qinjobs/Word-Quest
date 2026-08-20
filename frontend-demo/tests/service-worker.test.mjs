import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const workerPath = path.resolve(import.meta.dirname, '../public/sw.js');

async function createWorkerHarness() {
  const listeners = new Map();
  const cached = new Map();
  const fetchCalls = [];
  let fetchImpl = async () => new Response('network', { status: 200 });
  const scope = 'https://word-quest.test/word-quest/';
  const worker = {
    location: new URL(scope),
    registration: { scope },
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
  };
  const cache = {
    match: async (request) => cached.get(typeof request === 'string' ? request : request.url),
    put: async (request, response) => {
      cached.set(typeof request === 'string' ? request : request.url, response);
    },
  };
  const source = await readFile(workerPath, 'utf8');
  vm.runInNewContext(source, {
    self: worker,
    caches: { open: async () => cache },
    fetch: async (request) => {
      fetchCalls.push(typeof request === 'string' ? request : request.url);
      return fetchImpl(request);
    },
    URL,
    Request,
    Response,
  });
  const dispatchFetch = async (request) => {
    let responsePromise;
    listeners.get('fetch')({
      request,
      respondWith: (response) => { responsePromise = Promise.resolve(response); },
    });
    return responsePromise;
  };
  const dispatchLifecycle = async (type) => {
    let completion;
    listeners.get(type)({
      waitUntil: (promise) => { completion = Promise.resolve(promise); },
    });
    await completion;
  };
  return {
    cached,
    dispatchLifecycle,
    dispatchFetch,
    fetchCalls,
    setFetch: (implementation) => { fetchImpl = implementation; },
  };
}

test('service worker precaches the app shell during installation for offline navigation', async () => {
  const harness = await createWorkerHarness();
  const shell = 'https://word-quest.test/word-quest/index.html';

  await harness.dispatchLifecycle('install');

  assert.equal(harness.cached.has(shell), true);
  assert.deepEqual(harness.fetchCalls, [shell]);
});

test('service worker caches successful same-origin static responses before reusing them', async () => {
  const harness = await createWorkerHarness();
  const request = new Request('https://word-quest.test/word-quest/assets/app.js');

  assert.equal((await harness.dispatchFetch(request)).status, 200);
  assert.equal(harness.cached.has(request.url), true);
  assert.equal((await harness.dispatchFetch(request)).status, 200);
  assert.deepEqual(harness.fetchCalls, [request.url]);
});

test('service worker excludes API, opaque, and failed responses from the cache', async () => {
  const harness = await createWorkerHarness();
  const api = new Request('https://word-quest.test/word-quest/api/speech');
  const failed = new Request('https://word-quest.test/word-quest/assets/failed.js');
  const opaque = new Request('https://word-quest.test/word-quest/assets/opaque.js');

  assert.equal(await harness.dispatchFetch(api), undefined);
  harness.setFetch(async () => new Response('failed', { status: 503 }));
  assert.equal((await harness.dispatchFetch(failed)).status, 503);
  assert.equal(harness.cached.has(failed.url), false);

  const opaqueResponse = { ok: true, type: 'opaque', clone: () => opaqueResponse };
  harness.setFetch(async () => opaqueResponse);
  assert.equal(await harness.dispatchFetch(opaque), opaqueResponse);
  assert.equal(harness.cached.has(opaque.url), false);
});

test('service worker falls back to the cached app shell for an offline navigation', async () => {
  const harness = await createWorkerHarness();
  const shell = 'https://word-quest.test/word-quest/index.html';
  harness.cached.set(shell, new Response('app-shell', { status: 200 }));
  harness.setFetch(async () => { throw new Error('offline'); });

  const response = await harness.dispatchFetch({
    url: 'https://word-quest.test/word-quest/lesson',
    method: 'GET',
    mode: 'navigate',
  });

  assert.equal(await response.text(), 'app-shell');
});

test('service worker refreshes a cached navigation when the packaged app shell changes', async () => {
  const harness = await createWorkerHarness();
  const navigation = {
    url: 'https://word-quest.test/word-quest/',
    method: 'GET',
    mode: 'navigate',
  };
  harness.cached.set(navigation.url, new Response('stale-app-shell', { status: 200 }));
  harness.setFetch(async () => new Response('fresh-app-shell', { status: 200 }));

  const response = await harness.dispatchFetch(navigation);

  assert.equal(await response.text(), 'fresh-app-shell');
  assert.deepEqual(harness.fetchCalls, [navigation.url]);
});
