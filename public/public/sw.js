const CACHE = "wr-dashboard-shell-v152";
const SHELL = [
  '/', '/index.html', '/privacy.html', '/help.html', '/style.css', '/style-combobox.css', '/app.js', '/clinic-display.mjs',
  '/img/LOGO-HOSP.png', '/img/icon-192.png', '/img/icon-512.png', '/img/apple-touch-icon.png',
  '/manifest.webmanifest'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.all(SHELL.map((url) =>
        fetch(url, { cache: 'no-store' })
          .then((response) => response.ok ? cache.put(url, response) : null)
          .catch(() => null)
      )))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Realtime/API data must always come from the network and must never become stale.
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put('/index.html', copy)).catch(() => {});
          return response;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  event.respondWith(
    fetch(request, { cache: 'no-store' })
      .then(async (response) => {
        if (response.ok) {
          try {
            const cache = await caches.open(CACHE);
            await cache.put(request, response.clone());
          } catch (_) {}
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        const stableUrl = new URL(request.url);
        stableUrl.search = '';
        return (await caches.match(stableUrl.href))
          || new Response('Offline and no cached copy available.', { status: 503, statusText: 'Offline' });
      })
  );
});
