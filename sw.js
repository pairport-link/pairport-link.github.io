/*
 * PairPort service worker.
 *
 * Keeps the app shell installable and available offline while never interfering with
 * signaling, account or peer-transfer traffic: only same-origin GET requests for the
 * shell and static assets are handled, and navigations stay network-first.
 */

const CACHE_NAME = 'pairport-shell-v1';
const APP_SHELL = [
  '/',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png'
];
const STATIC_EXTENSIONS = /\.(?:css|js|mjs|json|webmanifest|png|jpe?g|gif|svg|ico|webp|woff2?|ttf)$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => Promise.allSettled(APP_SHELL.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (request.headers.has('range')) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request, url));
    return;
  }

  if (url.pathname.startsWith('/assets/') || STATIC_EXTENSIONS.test(url.pathname)) {
    event.respondWith(handleStatic(request));
  }
});

/** Single-page navigations all share the cached shell; query strings (e.g. `?link=`) stay out of the cache. */
function navigationCacheKey(url) {
  return url.pathname === '/' || url.pathname === '/index.html' ? '/' : url.pathname;
}

async function handleNavigation(request, url) {
  const cache = await caches.open(CACHE_NAME);
  const cacheKey = navigationCacheKey(url);
  try {
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') {
      try {
        await cache.put(cacheKey, response.clone());
      } catch {
        // Storage quota or private mode failures must not break navigation.
      }
    }
    return response;
  } catch {
    const cached = (await cache.match(cacheKey)) || (await cache.match('/'));
    if (cached) return cached;
    return new Response('Offline', {
      status: 503,
      statusText: 'Offline',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

async function handleStatic(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok && response.type === 'basic') {
    try {
      await cache.put(request, response.clone());
    } catch {
      // Ignore cache write failures; the network response is still returned.
    }
  }
  return response;
}
