const CACHE = "flower-care-__VERSION__";
const ASSETS = ["__ASSETS__"];
const INTEGRITY = __INTEGRITY__;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll(ASSETS.map((asset) => new Request(asset, { cache: "reload", integrity: INTEGRITY[asset] }))),
      ),
  );
});

// Let existing tabs finish with their own version before activating an update.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key.startsWith("flower-care-") && key !== CACHE).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  const asset = request.mode === "navigate" ? "/" : url.pathname;
  if (!ASSETS.includes(asset)) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(asset);
      return cached || fetch(request);
    }),
  );
});
