/* AEGIS app-shell service worker: caches the built shell and static assets so the
   dashboard opens without connectivity. Data lives in IndexedDB (Dexie), not here. */
const CACHE = 'aegis-shell-v1';
const SHELL = ['/', '/index.html', '/aegis.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    // Map tiles: cache what has been viewed so previously seen areas render offline.
    if (/tile/.test(url.hostname) || /basemaps|cartocdn|openstreetmap/.test(url.hostname)) {
      e.respondWith(
        caches.open(CACHE + '-tiles').then(async (c) => {
          const hit = await c.match(req);
          if (hit) return hit;
          try { const res = await fetch(req); if (res.ok || res.type === 'opaque') c.put(req, res.clone()); return res; } catch { return hit || Response.error(); }
        }),
      );
    }
    return;
  }
  // SPA navigations: network first, fall back to cached shell.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then((res) => { caches.open(CACHE).then((c) => c.put('/index.html', res.clone())); return res; })
        .catch(() => caches.match('/index.html')),
    );
    return;
  }
  // Hashed static assets: cache first.
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    })),
  );
});
