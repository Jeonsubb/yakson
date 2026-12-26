// The service worker does three things.
//  1. Keeps the networks and the tables on the device, so the app works without a connection.
//  2. Puts a security policy on every file, worker scripts included, that forbids talking to any other
//     server. "Photos never leave this device" is enforced by the browser, not only promised.
//  3. Adds the two headers that let WebAssembly use several cores; static hosting cannot set them.

const SHELL = 'yakson-shell-1';
const HEAVY = 'yakson-heavy-1';           // bump when models/, vendor/ or data/ change
const HEAVY_PATHS = /\/(models|vendor|data|fonts|samples)\//;

const POLICY = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self'", "style-src 'self'", "img-src 'self' blob: data:",
  "font-src 'self'", "connect-src 'self'", "manifest-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith('yakson-') && name !== SHELL && name !== HEAVY) await caches.delete(name);
  await self.clients.claim();
})()));

function dressed(response) {
  if (!response || response.status === 0 || response.type === 'opaque') return response;
  const headers = new Headers(response.headers);
  headers.set('Content-Security-Policy', POLICY);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function heavy(request) {
  const cache = await caches.open(HEAVY);
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  const fresh = await fetch(request);
  if (fresh.status === 200) await cache.put(request, fresh.clone());
  return fresh;
}

async function shell(request) {
  const cache = await caches.open(SHELL);
  try {
    const fresh = await fetch(request, { cache: 'no-cache' });
    if (fresh.status === 200) await cache.put(request, fresh.clone());
    return fresh;
  } catch (error) {
    const hit = (await cache.match(request, { ignoreSearch: true })) || (request.mode === 'navigate' && (await cache.match(new URL('./', self.registration.scope).href, { ignoreSearch: true })));
    if (hit) return hit;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith((HEAVY_PATHS.test(new URL(request.url).pathname) ? heavy(request) : shell(request)).then(dressed));
});
