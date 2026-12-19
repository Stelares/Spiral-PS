/*
 * Spiral ID service worker — deliberately minimal.
 *
 * It exists so the PWA is installable and the app shell assets load
 * instantly. It NEVER caches:
 *   - /api/* responses (session, pass, keys, credential, health)
 *   - HTML navigations (per-request CSP nonce; dashboard is personal)
 *   - anything with credentials, non-GET, or cross-origin
 * Only immutable, content-hashed build assets (/_next/static/*),
 * public brand icons, and the versioned ZK proving artifacts
 * (/zk/spiral-human.wasm?v=N, /zk/spiral-human.zkey?v=N — the
 * version in lib/zk-prove.ts changes when the artifacts do, so a
 * cache-first entry can never serve a stale ceremony) are cached,
 * cache-first. Everything else goes straight to the network,
 * exactly as without a service worker.
 */
const CACHE = "spiral-id-static-v2";
const PRECACHE = [
  "/favicon.png",
  "/apple-touch-icon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-192.png",
  "/icon-maskable-512.png",
  "/logo.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

function isCacheableStatic(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    PRECACHE.includes(url.pathname) ||
    // ZK proving artifacts: versioned URLs (?v=N), 2.2 MB total.
    // Cache-first here means the second prove in a session (or a
    // later visit) never re-downloads them; the version query busts
    // the cache when the ceremony changes.
    url.pathname === "/zk/spiral-human.wasm" ||
    url.pathname === "/zk/spiral-human.zkey"
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // API, session and HTML: network only, never stored.
  if (!isCacheableStatic(url)) return;

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        }),
    ),
  );
});
