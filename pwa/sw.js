// Ironline service worker. Build paytida vite.config.ts dagi pwaPlugin VERSION va PRECACHE qiymatlarini to'ldirib dist/sw.js ga yozadi.
// O'yin bitta index.html (vite-plugin-singlefile) — u keshda bo'lsa, oflayn to'liq ishlaydi.
// Strategiya: sahifa (navigate) — avval tarmoq (yangi versiya darhol keladi), javob kechiksa/yo'q bo'lsa — kesh;
// qolgan statik fayllar (ikonka, manifest) — avval kesh. WebSocket (tarmoq o'yini) service worker'dan o'tmaydi.
const VERSION = '__VERSION__';
const CACHE = `ironline-${VERSION}`;
const PRECACHE = __PRECACHE__;
const NAV_TIMEOUT_MS = 3500;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(PRECACHE.map((p) => new Request(p, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('ironline-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const indexUrl = () => new URL('./index.html', self.registration.scope).href;

async function navigate(req) {
  const cache = await caches.open(CACHE);
  const net = fetch(req).then((res) => {
    if (res.ok) cache.put(indexUrl(), res.clone());
    return res;
  });
  const timeout = new Promise((resolve) => setTimeout(resolve, NAV_TIMEOUT_MS));
  try {
    const res = await Promise.race([net, timeout.then(() => undefined)]);
    if (res) return res;
  } catch {
    /* tarmoq yo'q */
  }
  const cached = await cache.match(indexUrl());
  if (cached) {
    net.catch(() => {}); // fon so'rovi tugasa keshni yangilaydi
    return cached;
  }
  return net; // keshda ham yo'q — tarmoqni kutamiz (xato bo'lsa brauzer xato sahifasi)
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(navigate(req));
    return;
  }
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && url.pathname.startsWith(new URL(self.registration.scope).pathname)) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
