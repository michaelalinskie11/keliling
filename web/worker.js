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
        routes = Engine.generate(G, m.lon, m.lat, m.km, mode, 36, 3, m.seed, { shade: !!m.shade, open: m.open, ridden: m.fresh ? G._ridden : null }).map((r) => Engine.toDict(G, r));
        used = mode;
        if (routes.length) break;
      }
      self.postMessage({ type: "result", id: m.id, took: (performance.now() - t) / 1000, routes, mode: used });
    } else if (m.type === "route") {
      const t = performance.now();
      const routes = Engine.routeTo(G, m.lon, m.lat, m.lon2, m.lat2, m.mode, 3, { shade: !!m.shade, open: m.open, ridden: m.fresh ? G._ridden : null })
        .map((r) => Engine.toDict(G, r));
      self.postMessage({ type: "result", id: m.id, took: (performance.now() - t) / 1000, routes, mode: m.mode });
    } else if (m.type === "tracks") {
      // match the rider's own GPS tracks to streets; the result stays in this worker
      G._ridden = m.pts && m.pts.length ? Engine.matchTracks(G, m.pts) : null;
      let metres = 0;
      const lines = [];
      if (G._ridden) for (let e = 0; e < G.m; e++) {
        if (!G._ridden[e] || (G.rev[e] >= 0 && e > G.rev[e])) continue;
        metres += G.length[e];
        const line = [];
        for (let p = G.geomOff[e]; p < G.geomOff[e + 1]; p++) line.push([G.geom[2 * p] / 1e6, G.geom[2 * p + 1] / 1e6]);
        lines.push(line);
      }
      self.postMessage({ type: "result", id: m.id, km: metres / 1000, lines });
    }
  } catch (err) {
    self.postMessage({ type: "error", id: m.id, message: String(err && err.message ? err.message : err) });
  }
};
