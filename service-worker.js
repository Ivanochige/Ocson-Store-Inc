/* ==========================================================================
   Ocson Store Inc — Service worker
   Offline-first app shell. Business data lives in IndexedDB and is never
   cached here. Cross-origin API calls always go to the network.
   ========================================================================== */
'use strict';

const CACHE_VERSION = 'ocson-v1.0.2';
const CACHE_NAME = `ocson-shell-${CACHE_VERSION}`;
const OFFLINE_URL = './offline.html';

const PRECACHE = [
  './',
  './index.html',
  './offline.html',
  './manifest.json',
  './css/style.css',
  './css/themes.css',
  './css/components.css',
  './css/dashboard.css',
  './css/responsive.css',
  './js/vendor/dexie.min.js',
  './js/vendor/chart.umd.min.js',
  './js/vendor/lucide.min.js',
  './js/vendor/jspdf.umd.min.js',
  './js/vendor/xlsx.full.min.js',
  './js/utils.js',
  './js/database.js',
  './js/api.js',
  './js/auth.js',
  './js/sync.js',
  './js/offline.js',
  './js/shared-ui.js',
  './js/dashboard.js',
  './js/products.js',
  './js/inventory.js',
  './js/sales.js',
  './js/orders.js',
  './js/purchases.js',
  './js/customers.js',
  './js/suppliers.js',
  './js/expenses.js',
  './js/reports.js',
  './js/users.js',
  './js/settings.js',
  './js/database-page.js',
  './js/notifications.js',
  './js/app.js',
  './assets/icons/favicon.svg',
  './assets/icons/favicon-32.png',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './assets/icons/apple-touch-icon.png',
  './pages/dashboard.html',
  './pages/products.html',
  './pages/inventory.html',
  './pages/sales.html',
  './pages/orders.html',
  './pages/purchases.html',
  './pages/customers.html',
  './pages/suppliers.html',
  './pages/expenses.html',
  './pages/reports.html',
  './pages/users.html',
  './pages/notifications.html',
  './pages/database.html',
  './pages/settings.html'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // addAll fails completely if one file is missing; add individually instead.
    await Promise.all(PRECACHE.map(async url => {
      try {
        const response = await fetch(new Request(url, { cache: 'reload' }));
        if (response && (response.ok || response.type === 'opaque')) await cache.put(url, response);
      } catch (err) {
        console.warn('[SW] Could not precache', url, err);
      }
    }));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith('ocson-shell-') && name !== CACHE_NAME)
      .map(name => caches.delete(name)));
    if (self.registration.navigationPreload) {
      try { await self.registration.navigationPreload.disable(); } catch (_) { /* optional */ }
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone());
      return response;
    }
    // Captive portals and proxies can answer with a 5xx while the device is
    // effectively offline. A cached shell is far more useful than an error.
    if (response && response.status >= 500) {
      const cached = await cache.match(request, { ignoreSearch: true });
      if (cached) return cached;
    }
    return response;
  } catch (err) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    const shell = await cache.match('./index.html');
    if (request.mode === 'navigate' && shell) return shell;
    return (await cache.match(OFFLINE_URL)) || Response.error();
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request, { ignoreSearch: false });
  const network = fetch(request).then(response => {
    if (response && (response.ok || response.type === 'opaque')) {
      cache.put(request, response.clone());
    }
    return response;
  }).catch(() => null);
  return cached || (await network) || new Response('', { status: 504, statusText: 'Offline' });
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Never cache the Google Apps Script backend or any cross-origin API.
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
    return;
  }

  const destination = request.destination;
  if (['style', 'script', 'manifest'].includes(destination) || /\.(css|js|json)$/i.test(url.pathname)) {
    // Scripts and styles are network-first so app updates apply immediately;
    // the cached copy keeps the app usable when offline.
    event.respondWith(networkFirst(request));
    return;
  }
  if (['image', 'font'].includes(destination) || /\.(png|jpg|jpeg|svg|webp|ico|woff2?)$/i.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});
