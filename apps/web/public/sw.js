/*
 * MyHRMS service worker.
 *
 * Scope: static app-shell assets and an offline fallback only.
 * It deliberately NEVER caches API traffic or authenticated responses:
 * employee, payroll, leave and document data must not land in a shared
 * HTTP cache. Connectivity-aware data caching is the app's job (React Query),
 * not the service worker's.
 *
 * Update policy: bump VERSION on release. The old caches are deleted on
 * activate, and the app shows an update prompt (see pwa-update.tsx).
 */
const VERSION = "v1";
const STATIC_CACHE = `myhrms-static-${VERSION}`;
const OFFLINE_URL = "/offline/";
const PRECACHE = ["/offline/", "/manifest.webmanifest", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      await cache.addAll(PRECACHE);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key !== STATIC_CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Authenticated API traffic: always network, never cached.
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/internal/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          return await fetch(request);
        } catch {
          return (await caches.match(OFFLINE_URL)) ?? Response.error();
        }
      })(),
    );
    return;
  }

  const isStatic =
    url.pathname.startsWith("/_next/static/") ||
    /\.(?:css|js|mjs|png|svg|ico|webp|jpg|jpeg|woff2?)$/.test(url.pathname);
  if (!isStatic) return;

  event.respondWith(
    (async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      const fresh = await fetch(request);
      if (fresh.ok) {
        const cache = await caches.open(STATIC_CACHE);
        await cache.put(request, fresh.clone());
      }
      return fresh;
    })(),
  );
});
