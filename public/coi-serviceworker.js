/* Cross-origin isolation on static hosts (GitHub Pages cannot set headers).
 * Adds COOP/COEP to every response so SharedArrayBuffer works and the
 * multi-threaded Stockfish build can use all CPU cores.
 * Based on the well-known coi-serviceworker pattern (MIT). */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const ENGINE_CACHE = 'nova-engine-v1';

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;
  const isEngine = new URL(request.url).pathname.includes('/engine/');
  event.respondWith(
    (async () => {
      // Engine builds (Deep's Full NNUE is ~94 MB) are cached after the
      // first download, so Deep starts instantly on later visits.
      if (isEngine) {
        const cached = await caches.match(request);
        if (cached) return cached;
      }
      const response = await fetch(request);
      if (isEngine && response.ok) {
        const cache = await caches.open(ENGINE_CACHE);
        cache.put(request, response.clone());
      }
      return response;
    })()
      .then((response) => {
        if (response.status === 0) return response;
        const headers = new Headers(response.headers);
        headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
        headers.set('Cross-Origin-Opener-Policy', 'same-origin');
        headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      })
      .catch((err) => console.error(err)),
  );
});
