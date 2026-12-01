// EFRX Configurator service worker: precaches the app so the installed PWA runs offline.
const CACHE = '__CACHE__';
const FILES = __FILES__;
const FONT_CACHE = 'efrx-fonts';
const TILE_CACHE = 'efrx-tiles';
const TILE_HOSTS = ['tile.openstreetmap.org', 'server.arcgisonline.com'];
let tilePuts = 0;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== FONT_CACHE && k !== TILE_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com') {
    event.respondWith(caches.open(FONT_CACHE).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') c.put(req, res.clone());
      return res;
    }).catch(() => caches.match(req, { ignoreVary: true })));
    return;
  }
  if (TILE_HOSTS.includes(url.hostname)) {
    // Network first so tiles stay fresh; tiles already viewed stay available in the field without signal.
    event.respondWith(fetch(req).then(res => {
      if (res.ok || res.type === 'opaque') {
        const copy = res.clone();
        caches.open(TILE_CACHE).then(async c => {
          await c.put(req, copy);
          if (++tilePuts % 200 === 0) {
            const keys = await c.keys();
            for (const k of keys.slice(0, Math.max(0, keys.length - 4000))) await c.delete(k);
          }
        });
      }
      return res;
    }).catch(() => caches.open(TILE_CACHE).then(c => c.match(req)).then(hit => hit || Response.error())));
    return;
  }
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    // Network first so updates land, cached shell when offline
    event.respondWith(fetch(req).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put('./index.html', copy));
      return res;
    }).catch(() => caches.match('./index.html', { ignoreVary: true, ignoreSearch: true })));
    return;
  }
  event.respondWith(caches.match(req, { ignoreVary: true }).then(hit => hit || fetch(req)));
});
