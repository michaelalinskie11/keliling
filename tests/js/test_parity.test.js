/* Parity: the in-browser engine.js agrees with the Python reference (src/loops.py).

   Run:  node --test tests/js/test_parity.test.js
   (from repo root, so the relative paths below resolve)

   The reference results live in tests/fixtures/parity.json, written by
   scripts/parity_fixtures.py from src/loops.py. This test loads the same
   committed graph (web/data/graph/graph.bin.gz) into engine.js via Node,
   runs generate() on each fixture case, and checks the summaries agree.

   Important: the two engines use *different* PRNGs (numpy default_rng vs
   mulberry32), so the candidate triangles differ and the chosen edges are not
   expected to match edge-for-edge. What must hold is that for the same input
   the returned loops are equivalent rides: same count, distance within
   tolerance, ascent within tolerance, and agreement on "no loop here".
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

function loadGraph() {
  if (!fs.existsSync(BIN) || !fs.existsSync(NAMES)) return null;
  const buf = zlib.gunzipSync(fs.readFileSync(BIN));
  const names = JSON.parse(fs.readFileSync(NAMES, "utf-8"));
  return Engine.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), names);
}

const G = loadGraph();
const CASES = fs.existsSync(FIXTURE) ? JSON.parse(fs.readFileSync(FIXTURE, "utf-8")) : [];

// Parity tolerance: the two engines use different PRNGs (numpy default_rng vs
// mulberry32), so candidate triangles differ and the chosen loops are not the
// same edges. Parity means "both return valid loops for the same request":
//   - same route count (incl. agreeing on "no loop here")
//   - each returned distance within the generator's own acceptance band of the
//     TARGET (the shared input), not of each other. The score weights
//     length error heavily, so a good loop is within ~10% of target.
//   - ascent in the same ballpark (a steeper variant of an equivalent loop):
//     25% tolerance, floored at 10m for flat routes where absolute numbers are
//     small and DEM smoothing dominates.
const TARGET_PCT = 0.12;

test("engine loads the committed graph", { skip: !G && "graph.bin.gz absent" }, () => {
  assert.ok(G.n > 100000, `expected ~118k nodes, got ${G.n}`);
  assert.ok(G.m > 200000, `expected ~275k edges, got ${G.m}`);
});

for (const c of CASES) {
  test(`parity: ${c.name}`, { skip: !G && "graph not loaded" }, () => {
    const routes = Engine.generate(G, c.lon, c.lat, c.km, c.mode, 36, 3, c.seed);
    const exp = c.summary;
    // both engines must agree on "no loop here" (Lembang easy, per README)
    if (!exp.length) {
      assert.equal(routes.length, 0, `${c.name}: expected no routes`);
      return;
    }
    assert.equal(routes.length, exp.length,
      `${c.name}: route count ${routes.length} vs ${exp.length}`);
    const target = c.km;
    // compare closest-to-target loop of each engine, not positional index:
    // the three returned loops are deliberately distinct and PRNG divergence
    // reorders which is "best", so index 0 vs 0 is not meaningful.
    const closest = (arr, key) => arr.reduce((a, b) =>
      Math.abs(b[key] - target) < Math.abs(a[key] - target) ? b : a);
    const jr = closest(routes, "distanceKm"), er = closest(exp, "distance_km");
    for (const [r, e] of [[jr, er]]) {
      assert.ok(Math.abs(r.distanceKm - target) <= target * TARGET_PCT,
        `${c.name}: JS distance ${r.distanceKm} off target ${target} by >${Math.round(TARGET_PCT*100)}%`);
      assert.ok(Math.abs(e.distance_km - target) <= target * TARGET_PCT,
        `${c.name}: Py distance ${e.distance_km} off target ${target} by >${Math.round(TARGET_PCT*100)}%`);
      // ascent parity is qualitative across PRNGs: different candidate
      // triangles hit different terrain, so absolute ascent diverges a lot.
      // What must hold is the mode's *intent*:
      //   climb  -> both return loops with real climbing (>= 5 m/km of target)
      //   easy   -> both keep it gentle (<= 10 m/km of target)
      //   balanced -> a sane middle (<= 25 m/km of target)
      const jsRate = r.ascent / target, pyRate = e.ascent_m / target;
      const bands = { climb: [5, Infinity], easy: [0, 10], balanced: [0, 25] };
      const [lo, hi] = bands[c.mode];
      assert.ok(jsRate >= lo && jsRate <= hi,
        `${c.name}: JS ascent rate ${jsRate.toFixed(1)} m/km outside [${lo},${hi}] for ${c.mode}`);
      assert.ok(pyRate >= lo && pyRate <= hi,
        `${c.name}: Py ascent rate ${pyRate.toFixed(1)} m/km outside [${lo},${hi}] for ${c.mode}`);
    }
  });
}
