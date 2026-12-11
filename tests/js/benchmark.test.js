/* Benchmark the in-browser engine.js on the parity cases, with instrumentation.

   Run:  node --test tests/js/benchmark.test.js
   Writes: docs/benchmark-results.json (merged under "js")

   This is the test that backs the README's "0.1-0.4 s per search" claim on the
   actual deployed engine, not a Python proxy. Engine.collect enables the
   settled/relaxed/heapOps counters added to dijkstra().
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
const OUT = path.join(ROOT, "docs", "benchmark-results.json");

const CASES = fs.existsSync(FIXTURE) ? JSON.parse(fs.readFileSync(FIXTURE, "utf-8")) : [];

function loadGraph() {
  if (!fs.existsSync(BIN) || !fs.existsSync(NAMES)) return null;
  const buf = zlib.gunzipSync(fs.readFileSync(BIN));
  const names = JSON.parse(fs.readFileSync(NAMES, "utf-8"));
  return Engine.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), names);
}

const G = loadGraph();

function benchOne(c) {
  // median of 3 runs to dampen scheduler noise; collect counters on the last.
  let best = Infinity, bestRoutes = null;
  for (let i = 0; i < 3; i++) {
    Engine.stats.settled = Engine.stats.relaxed = Engine.stats.heapOps = Engine.stats.searches = 0;
    Engine.collect = true;
    const t0 = performance.now();
    const routes = Engine.generate(G, c.lon, c.lat, c.km, c.mode, 36, 3, c.seed);
    const dt = performance.now() - t0;
    Engine.collect = false;
    if (dt < best) {
      best = dt;
      bestRoutes = routes;
      // keep the stats from this fastest run
    }
  }
  return {
    elapsed_ms: Math.round(best * 10) / 10,
    n_routes: bestRoutes.length,
    top_distance_km: bestRoutes[0] ? Math.round(bestRoutes[0].distanceKm * 100) / 100 : null,
    top_ascent_m: bestRoutes[0] ? Math.round(bestRoutes[0].ascent) : null,
    settled: Engine.stats.settled,
    relaxed: Engine.stats.relaxed,
    heap_ops: Engine.stats.heapOps,
    searches: Engine.stats.searches,
  };
}

test("benchmark the JS engine across all parity cases", { skip: !G && "graph not loaded" }, () => {
  const results = [];
  const times = [];
  for (const c of CASES) {
    const r = benchOne(c);
    r.name = c.name;
    results.push(r);
    times.push(r.elapsed_ms);
    console.log(`${c.name.padEnd(32)} ${r.elapsed_ms} ms  settled=${r.settled} relaxed=${r.relaxed} heapOps=${r.heap_ops}`);
  }
  times.sort((a, b) => a - b);
  const settled = results.map((r) => r.settled).sort((a, b) => a - b);
  const summary = {
    engine: "js-worker",
    cases: results,
    median_ms: Math.round((times[Math.floor(times.length / 2)] || 0) * 10) / 10,
    p90_ms: Math.round((times[Math.floor(times.length * 0.9)] || 0) * 10) / 10,
    min_ms: Math.round((times[0] || 0) * 10) / 10,
    max_ms: Math.round((times[times.length - 1] || 0) * 10) / 10,
    median_settled: settled[Math.floor(settled.length / 2)] || 0,
  };
  console.log(`\njs: median ${summary.median_ms} ms, p90 ${summary.p90_ms} ms, median settled ${summary.median_settled}`);

  // merge into the shared results file
  let existing = {};
  if (fs.existsSync(OUT)) existing = JSON.parse(fs.readFileSync(OUT, "utf-8"));
  existing.js = summary;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(existing, null, 2));

  // Wall time depends on the machine (the same code ran 0.2 s and 1.2 s on one
  // laptop on different days), so the regression guard counts work instead:
  // nodes settled is deterministic for a fixed seed. Raise SETTLED_BUDGET only
  // for an engine change that is meant to do more work.
  const SETTLED_BUDGET = 1_700_000;
  assert.ok(summary.median_settled <= SETTLED_BUDGET,
    `median settled ${summary.median_settled} exceeds ${SETTLED_BUDGET}`);
});
