/* Habitus Service Worker – App-Shell offline, API immer live, keine Secrets im Cache. */
const VERSION = "habitus-v1";
const PRECACHE = [];
const SHELL = ["/", "/index.html", "/manifest.webmanifest", "/favicon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(VERSION);
      const urls = Array.from(new Set([...SHELL, ...PRECACHE]));
      await Promise.all(
        urls.map(async (url) => {
          try {
            const res = await fetch(url, { cache: "no-store" });
            if (res.ok) await cache.put(url, res.clone());
          } catch (_) {
            /* Einzelne optionale Datei darf fehlen – Shell bleibt nutzbar. */
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith("habitus-") && k !== VERSION).map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // API und Health niemals cachen.
  if (url.pathname.startsWith("/api/") || url.pathname === "/health") return;

  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req);
          if (res && res.ok) {
            const cache = await caches.open(VERSION);
            await cache.put("/index.html", res.clone());
          }
          return res;
        } catch (_) {
          const cache = await caches.open(VERSION);
          return (
            (await cache.match("/index.html")) ||
            (await cache.match("/")) ||
            new Response("Habitus ist offline.", {
              status: 503,
              headers: { "Content-Type": "text/plain; charset=utf-8" },
            })
          );
        }
      })()
    );
    return;
  }

  const cacheable =
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/favicon.svg";
  if (!cacheable) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(VERSION);
      const hit = await cache.match(req);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res && res.ok) await cache.put(req, res.clone());
        return res;
      } catch (_) {
        return new Response("", { status: 504 });
      }
    })()
  );
});
