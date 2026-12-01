// Offline support: the app opens instantly from the phone, with or without signal.
// App files answer from the cache and refresh in the background for next launch.
// GitHub (your data) and Flipp (prices) always go to the network.
const V = 'fk-2.0.4';
const SHELL = ['./', './index.html', './css/styles.css', './js/app.js', './js/sync.js', './js/util.js', './js/deals-core.js',
  './js/library.js', './manifest.webmanifest', './icons/favicon-32.png', './icons/apple-touch-icon.png', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin !== location.origin) return; // api.github.com, Flipp, flyer images: always live
  e.respondWith(caches.open(V).then(async c => {
    const hit = await c.match(r, { ignoreSearch: true });
    const net = fetch(r).then(res => { if (res.ok) c.put(r, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const res = await net; if (res) return res;
    if (r.mode === 'navigate') { const idx = await c.match('./index.html'); if (idx) return idx; }
    return new Response('Offline', { status: 503 });
  }));
});
