/* One Good Line service worker: offline reading for essays you opened or had queued. */
const VERSION = "onegoodline-v3";
const SHELL = ["/", "/offline", "/manifest.json", "/icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

async function networkFirst(req, fallback) {
  const cache = await caches.open(VERSION);
  try {
    const res = await fetch(req);
    if (res.ok && !new URL(req.url).pathname.startsWith("/u/")) cache.put(req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req, { ignoreVary: true, ignoreSearch: new URL(req.url).pathname.startsWith("/essays/") });
    if (hit) return hit;
    if (fallback) return (await cache.match(fallback)) || Response.error();
    return Response.error();
  }
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(req, copy));
      }
      return res;
    })));
    return;
  }
  if (req.headers.get("RSC") || url.searchParams.has("_rsc")) return; // let Next fall back to a full navigation offline
  if (url.pathname.startsWith("/api/essays/") || url.pathname === "/api/recommendations" || url.pathname === "/api/today") {
    e.respondWith(networkFirst(req));
    return;
  }
  if (req.mode === "navigate" || (url.pathname.startsWith("/essays/") && !url.pathname.includes("opengraph"))) {
    e.respondWith(networkFirst(req, "/offline"));
  }
});

/* Nudges. The server decides when; this only shows them and opens the right page. */
self.addEventListener("push", (e) => {
  let m = {};
  try {
    m = e.data ? e.data.json() : {};
  } catch {
    // shown with the defaults below
  }
  e.waitUntil(
    Promise.all([
      self.registration.showNotification(m.title || "One Good Line", { body: m.body || "Today is still open", tag: m.tag || "onegoodline", icon: "/icons/icon-192.png", data: { url: m.url || "/" } }),
      self.navigator.setAppBadge ? self.navigator.setAppBadge(1).catch(() => undefined) : undefined,
    ]),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "/", self.location.origin);
  if (url.origin !== self.location.origin) return;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (open) => {
      const page = open[0];
      if (!page) return self.clients.openWindow(url.href);
      await page.focus();
      return page.navigate(url.href).catch(() => self.clients.openWindow(url.href));
    }),
  );
});
