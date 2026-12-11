/* A* vs Dijkstra on the real JS engine: single-leg searches.

   Benchmarks shortest() (plain Dijkstra, early-stop) against shortestAstar()
   (straight-line heuristic) on the same graph and cost, counting settled nodes
   via Engine.collect. This is the JS counterpart of scripts/compare_algorithms.py,
   showing whether A*'s settled-node reduction (3-5x in Python) holds in JS and
   whether the wall-time gain is real without Python's per-node overhead.

   Run:  node --test tests/js/test_astar.test.js
*/
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const ROOT = path.resolve(__dirname, "..", "..");
const Engine = require(path.join(ROOT, "web", "engine.js"));

const BIN = path.join(ROOT, "web", "data", "graph", "graph.bin.gz");
const NAMES = path.join(ROOT, "web", "data", "graph", "names.json");
const FIXTURE = path.join(ROOT, "tests", "fixtures", "parity.json");

let G = null;
if (fs.existsSync(BIN) && fs.existsSync(NAMES)) {
  const buf = zlib.gunzipSync(fs.readFileSync(BIN));
  const names = JSON.parse(fs.readFileSync(NAMES, "utf-8"));
  G = Engine.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), names);
}
const CASES = fs.existsSync(FIXTURE) ? JSON.parse(fs.readFileSync(FIXTURE, "utf-8")) : [];

function search(G, cost, s, t, limit, algo) {
  Engine.collect = true;
  Engine.stats.settled = Engine.stats.relaxed = Engine.stats.heapOps = Engine.stats.searches = 0;
  const fn = algo === "astar" ? Engine.shortestAstar : Engine.shortest;
  const edges = fn(G, cost, s, t, limit);
  Engine.collect = false;
  return { edges, settled: Engine.stats.settled, relaxed: Engine.stats.relaxed, heapOps: Engine.stats.heapOps };
}

test("A* explores fewer nodes than Dijkstra on reachable targets", { skip: !G && "graph absent" }, () => {
  const results = [];
  for (const c of CASES) {
    const cost = makeCost(G, c.mode);
    const lon0 = c.lon, lat0 = c.lat;
    // find nearest node by scanning (n is large but this is one-time per case)
    let best = 0, bd = Infinity;
    const k = Math.cos((lat0 * Math.PI) / 180);
    for (let i = 0; i < G.n; i++) {
      const dx = (G.lon[i] - lon0) * k, dy = G.lat[i] - lat0, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
    const s = best;
    // target: ~30% of loop distance eastward, a concrete destination
    const tlon = lon0 + (c.km * 1000 * 0.3) / (111320 * k);
    let tbest = 0, tbd = Infinity;
    for (let i = 0; i < G.n; i++) {
      const dx = (G.lon[i] - tlon) * k, dy = G.lat[i] - lat0, d = dx * dx + dy * dy;
      if (d < tbd) { tbd = d; tbest = i; }
    }
    const t = tbest;
    if (s === t) continue;
    const limit = c.km * 1000 * 0.6;
    const dRes = search(G, cost, s, t, limit, "dijkstra");
    const aRes = search(G, cost, s, t, limit, "astar");
    if (!dRes.edges || !aRes.edges) continue;  // skip unreachable (MISS)
    results.push({ name: c.name, dSettled: dRes.settled, aSettled: aRes.settled,
      ratio: aRes.settled / dRes.settled });
  }
  assert.ok(results.length >= 3, `expected several reachable cases, got ${results.length}`);
  // A* should settle fewer nodes than Dijkstra on average
  const avgRatio = results.reduce((a, r) => a + r.ratio, 0) / results.length;
  console.log("A*/Dijkstra settled ratio per case:");
  for (const r of results) console.log(`  ${r.name.padEnd(28)} D ${r.dSettled} -> A* ${r.aSettled} (ratio ${r.ratio.toFixed(2)})`);
  console.log(`\navg ratio ${avgRatio.toFixed(2)} (lower = A* better)`);
  assert.ok(avgRatio < 0.7, `A* should settle <70% of Dijkstra on average, got ${avgRatio.toFixed(2)}`);
});

test("A* and Dijkstra return paths of equal cost", { skip: !G && "graph absent" }, () => {
  // the heuristic never overestimates, so A* and Dijkstra must return paths of
  // equal cost on every case. Compare total cost of returned edges.
  let agree = 0, checked = 0;
  for (const c of CASES) {
    const cost = makeCost(G, c.mode);
    const k = Math.cos((c.lat * Math.PI) / 180);
    let best = 0, bd = Infinity;
    for (let i = 0; i < G.n; i++) {
      const dx = (G.lon[i] - c.lon) * k, dy = G.lat[i] - c.lat, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
    const s = best;
    const tlon = c.lon + (c.km * 1000 * 0.2) / (111320 * k);
    let tbest = 0, tbd = Infinity;
    for (let i = 0; i < G.n; i++) {
      const dx = (G.lon[i] - tlon) * k, dy = G.lat[i] - c.lat, d = dx * dx + dy * dy;
      if (d < tbd) { tbd = d; tbest = i; }
    }
    const t = tbest;
    if (s === t) continue;
    const limit = c.km * 1000 * 0.5;
    const dRes = search(G, cost, s, t, limit, "dijkstra");
    const aRes = search(G, cost, s, t, limit, "astar");
    if (!dRes.edges || !aRes.edges) continue;
    checked++;
    const dCost = dRes.edges.reduce((a, e) => a + cost[e], 0);
    const aCost = aRes.edges.reduce((a, e) => a + cost[e], 0);
    if (Math.abs(dCost - aCost) / dCost < 1e-9) agree++;
  }
  assert.ok(checked > 0, "no comparable cases");
  assert.strictEqual(agree, checked, `only ${agree}/${checked} agreed on cost`);
});

function makeCost(G, mode) {
  const p = Engine.MODES[mode];
  const cost = new Float64Array(G.m);
  for (let e = 0; e < G.m; e++) {
    const g = G.grade[e];
    const up = g > 0 ? g : 0, down = g < 0 ? -g : 0;
    const dn = down > 9 ? (down - 9) / 9 : 0;
    cost[e] = G.length[e] * (1 + p.hillW * (up / p.maxGrade) ** 2 + 0.5 * dn * dn) * G.road[e];
  }
  return cost;
}
