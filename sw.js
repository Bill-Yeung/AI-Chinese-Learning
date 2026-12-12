// Vite supplies the version and asset list for each production build.
const PREFIX = `pinpoint-chinese:${self.registration.scope}:`;
const CACHE = PREFIX + VERSION;
const SCOPE = new URL(self.registration.scope);
const HOME = new URL("index.html", SCOPE);

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll(ASSETS.map(file => new Request(new URL(file, SCOPE), { cache: "reload" })))));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  if (request.mode === "navigate") {
    if (![SCOPE.pathname, HOME.pathname].includes(new URL(request.url).pathname)) return;
    // Revalidate the page on each online visit so new builds are visible.
    // Keep the installed page and its matching assets for offline use.
    event.respondWith(fetch(request, { cache: "no-cache" }).catch(async () =>
      (await caches.match(HOME, { cacheName: CACHE })) ?? Response.error()));
    return;
  }
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(request)) ?? fetch(request);
  })());
});
