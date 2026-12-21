/* UseKit service worker
   - network-first for pages and API (fresh HTML on every visit)
   - stale-while-revalidate for static code/icons (instant paint, updated in background)
   Asset URLs carry a content hash (?v=...) so a deploy can never mix old CSS with new HTML. */
const CACHE_NAME = 'usekit-shell-v6';
const CORE_ASSETS = [
  '/',
  '/index.html',
  '/start.html',
  '/advertise.html',
  '/admin.html',
  '/css/style.css',
  '/js/config.js',
  '/js/tools-snapshot.js',
  '/js/reviews.js',
  '/js/app.js',
  '/manifest.json',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => Promise.allSettled(CORE_ASSETS.map((url) => cache.add(url)))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

function isStaticAsset(url) {
  return /\.(?:css|js|svg|png|ico|webp|woff2?|ttf)(?:$|\?)/i.test(url.pathname)
    || url.pathname === '/manifest.json';
}

function isApiRequest(url) {
  return url.pathname.startsWith('/api/') || url.pathname.startsWith('/badge/');
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try { url = new URL(request.url); } catch { return; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Never intercept cross-origin tool logos/previews etc.
  if (url.origin !== self.location.origin) return;

  // Network-first for API + badge requests (fresh data, cached fallback when offline).
  if (isApiRequest(url)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || new Response(JSON.stringify({ error: 'You are offline.' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' }
        })))
    );
    return;
  }

  // Network-first for HTML navigations so storefront updates are never stuck stale.
  if (request.mode === 'navigate' || /\.html?$/i.test(url.pathname) || url.pathname === '/' || url.pathname.startsWith('/u/') || url.pathname.startsWith('/tool/')) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match('/index.html') || caches.match('/')))
    );
    return;
  }

  // Stale-while-revalidate for static code and icons: instant from cache,
  // refreshed in the background so the next load always has the latest build.
  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const network = fetch(request)
          .then((response) => {
            if (response && response.ok) {
              const clone = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
            }
            return response;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
  }
});
