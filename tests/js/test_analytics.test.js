/* Analytics: validate dashboard.js functions on the real graph.

   The dashboard renders climb density, grade histogram, and road composition
   from the same graph.bin.gz the routing engine uses. These tests check the
   *numbers* are self-consistent (bins sum to total length, composition sums,
   heatmap features have valid geometry) without needing a browser/canvas.

   Run:  node --test tests/js/test_analytics.test.js
*/
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const ROOT = path.resolve(__dirname, "..", "..");
const Engine = require(path.join(ROOT, "web", "engine.js"));
const DASH = require(path.join(ROOT, "web", "dashboard.js"));

const BIN = path.join(ROOT, "web", "data", "graph", "graph.bin.gz");
const NAMES = path.join(ROOT, "web", "data", "graph", "names.json");

let G = null;
if (fs.existsSync(BIN) && fs.existsSync(NAMES)) {
  const buf = zlib.gunzipSync(fs.readFileSync(BIN));
  const names = JSON.parse(fs.readFileSync(NAMES, "utf-8"));
  G = Engine.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), names);
}

test("netStats returns sensible counts", { skip: !G && "graph absent" }, () => {
  const s = DASH.netStats(G);
  assert.equal(s.length, 5);
  // node count matches the graph
  assert.ok(s[0][1].replace(/\D/g, "") == G.n, "node count mismatch");
  // oneway % is between 0 and 100
  const pct = parseFloat(s[2][1]);
  assert.ok(pct > 0 && pct < 100, `oneway % ${pct} out of range`);
});

test("grade histogram bins sum to total length", { skip: !G && "graph absent" }, () => {
  const bins = DASH.gradeHistogram(G);
  assert.equal(bins.length, 5);
  const binSum = bins.reduce((a, b) => a + b, 0);
  let totalKm = 0;   // each street once: a two-way street is two directed edges
  for (let e = 0; e < G.m; e++) if (G.rev[e] < 0 || e < G.rev[e]) totalKm += G.length[e] / 1000;
  // every edge lands in exactly one bin, so sums must match closely
  assert.ok(Math.abs(binSum - totalKm) < 1, `bins ${binSum.toFixed(1)} vs total ${totalKm.toFixed(1)} km`);
  // flat roads dominate in Bandung
  assert.ok(bins[0] > bins[4], "flat roads should outnumber >12% grade");
});

test("class composition sums to total and has 4 buckets", { skip: !G && "graph absent" }, () => {
  const c = DASH.classComposition(G);
  assert.equal(c.length, 4);
  const sum = c.reduce((a, b) => a + b, 0);
  let totalKm = 0;   // each street once: a two-way street is two directed edges
  for (let e = 0; e < G.m; e++) if (G.rev[e] < 0 || e < G.rev[e]) totalKm += G.length[e] / 1000;
  assert.ok(Math.abs(sum - totalKm) < 1, `class sum ${sum.toFixed(1)} vs total ${totalKm.toFixed(1)}`);
});

test("surface composition sums to total", { skip: !G && "graph absent" }, () => {
  const s = DASH.surfComposition(G);
  assert.equal(s.length, 4);
  const sum = s.reduce((a, b) => a + b, 0);
  let totalKm = 0;   // each street once: a two-way street is two directed edges
  for (let e = 0; e < G.m; e++) if (G.rev[e] < 0 || e < G.rev[e]) totalKm += G.length[e] / 1000;
  assert.ok(Math.abs(sum - totalKm) < 1, `surf sum ${sum.toFixed(1)} vs total ${totalKm.toFixed(1)}`);
  // "unknown" (index 1) is the largest per README (~80% untagged)
  assert.ok(s[1] > s[0], "unknown surface should exceed asphalt");
});

test("climbHeatFeatures produces valid GeoJSON", { skip: !G && "graph absent" }, () => {
  const fc = DASH.climbHeatFeatures(G);
  assert.equal(fc.type, "FeatureCollection");
  assert.ok(fc.features.length > 1000 && fc.features.length < G.m / 2,
    `feature count ${fc.features.length} out of expected range`);
  assert.equal(fc.features[0].geometry.type, "MultiLineString");   // all flat streets
  const f0 = fc.features[1];
  assert.equal(f0.geometry.type, "LineString");
  assert.ok(f0.geometry.coordinates.length >= 2, "line needs >= 2 points");
  assert.ok(typeof f0.properties.grade === "number");
  assert.ok(typeof f0.properties.len === "number");
});

test("gradeColor thresholds are monotonic", () => {
  const c = DASH.gradeColor;
  // higher grade -> same or darker color (by hex value is not reliable, so
  // check the bucket boundaries return distinct colors)
  assert.notEqual(c(0), c(4));
  assert.notEqual(c(4), c(7));
  assert.notEqual(c(7), c(10));
  assert.notEqual(c(10), c(13));
});
