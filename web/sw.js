/* Keeps the app itself (page, scripts, map library, fonts) so Keliling opens without a connection.
   The big data files are handled by store.js; OpenStreetMap tiles are never cached here. */
importScripts("build.js");

const SHELL = `keliling-shell-${KELILING.build}`;
const FILES = ["./", "index.html", "style.css", "app.js", "when.js", "nav.js", "report.js", "tracks.js", "relief.js", "sim.js", "bike.js", "engine.js", "worker.js", "store.js", "build.js",
  "dashboard.html", "dashboard.js", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png",
  "vendor/maplibre-gl.js", "vendor/maplibre-gl.css", "vendor/fonts/archivo.woff2", "vendor/fonts/archivo-italic.woff2"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("keliling-shell-") && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.includes("/data/")) return;
  // network first: cache-first kept serving the old page and scripts after a deploy until a
  // second visit, so a new feature looked missing. The cache is only for when there is no connection.
  e.respondWith((async () => {
    try { return await fetch(req); }
    catch {
      const hit = await caches.match(req, { ignoreSearch: true });
      return hit || (req.mode === "navigate" ? (await caches.match("index.html")) : Response.error());
    }
  })());
});
