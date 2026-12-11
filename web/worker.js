/* Runs the routing engine off the main thread so the map never stutters. */
importScripts("build.js", "store.js", "engine.js");

let G = null;

self.onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === "init") {
      G = Engine.parse(m.buffer, m.names);
      self.postMessage({ type: "ready" });
    } else if (m.type === "generate") {
      const t = performance.now();
      // some starting points (Lembang, on its plateau) have no loop at all that stays under 4%:
      // step up one character instead of coming back empty-handed, and say so
      const ladder = { easy: ["easy", "balanced"], balanced: ["balanced"], climb: ["climb"] }[m.mode] || [m.mode];
      let routes = [], used = m.mode;
      for (const mode of ladder) {
        routes = Engine.generate(G, m.lon, m.lat, m.km, mode, 36, 3, m.seed, { shade: !!m.shade, open: m.open }).map((r) => Engine.toDict(G, r));
        used = mode;
        if (routes.length) break;
      }
      self.postMessage({ type: "result", id: m.id, took: (performance.now() - t) / 1000, routes, mode: used });
    }
  } catch (err) {
    self.postMessage({ type: "error", id: m.id, message: String(err && err.message ? err.message : err) });
  }
};
