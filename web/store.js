/* Big data files are kept in the Cache API after the first download, so a second visit starts at once
   and the map and routing still work without a connection. The cache name carries the data version:
   a new deploy with unchanged data keeps its 10 MB, changed data replaces it.
   On localhost nothing is cached, so regenerated data shows up straight away. */
const Store = (() => {
  const name = () => `keliling-data-${KELILING.data}`;
  const off = () => KELILING.data === "dev" || typeof caches === "undefined";

  async function get(url) {
    if (off()) return fetch(url);
    let cache = null;
    try {
      cache = await caches.open(name());
      const hit = await cache.match(url);
      if (hit) return hit;
    } catch { cache = null; }
    const res = await fetch(url);
    if (res.ok && cache) { try { await cache.put(url, res.clone()); } catch { /* quota */ } }
    return res;
  }

  async function prune() {
    if (off()) return;
    for (const k of await caches.keys()) if (k.startsWith("keliling-data-") && k !== name()) await caches.delete(k);
  }
  /* The routing graph, downloaded and unzipped on the main thread so the transfer starts while the
     page is still loading its scripts (the host serves HTTP/1.1, six connections, and the worker's own
     request would queue behind everything else). Retried: the host redirects this file to a CDN that
     sometimes drops the first request. The buffer is handed to the worker without copying. */
  async function graph(base) {
    let last;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const [g, n] = await Promise.all([get(base + "graph.bin.gz"), get(base + "names.json")]);
        if (!g.ok || !n.ok) throw new Error("HTTP " + (g.ok ? n.status : g.status));
        const buffer = await new Response(g.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
        return { buffer, names: await n.json() };
      } catch (err) {
        last = err;
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
      }
    }
    throw new Error(`Data jalan gagal dimuat (${last && last.message ? last.message : last})`);
  }

  return { get, prune, graph };
})();
