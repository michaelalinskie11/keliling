/* "Prefer shade" must actually lead through more shade, and the graph must carry it.

   Run: node --test tests/js/test_shade.test.js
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

function loadGraph() {
  if (!fs.existsSync(BIN) || !fs.existsSync(NAMES)) return null;
  const buf = zlib.gunzipSync(fs.readFileSync(BIN));
  return Engine.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    JSON.parse(fs.readFileSync(NAMES, "utf-8")));
}
const G = loadGraph();

test("graph carries a shade percentage per edge", { skip: !G && "graph absent" }, () => {
  assert.ok(G.shade, "no shade array in graph.bin.gz");
  assert.strictEqual(G.shade.length, G.m);
  let max = 0, some = 0;
  for (const s of G.shade) { if (s > max) max = s; if (s > 0) some++; }
  assert.ok(max <= 100, `shade ${max} above 100%`);
  assert.ok(some / G.m > 0.1, "almost no shaded edges: shade data probably missing");
});

test("preferring shade raises the shaded share of the loops", { skip: !G && "graph absent" }, () => {
  const starts = [[107.6188, -6.9025], [107.6070, -6.9219], [107.6130, -6.8935]];
  for (const [lon, lat] of starts) {
    const share = (shade) => {
      const rs = Engine.generate(G, lon, lat, 25, "balanced", 36, 3, 11, { shade });
      return rs.reduce((a, r) => a + r.shadeShare, 0) / rs.length;
    };
    const plain = share(false), shaded = share(true);
    assert.ok(shaded > plain + 0.05, `${lon},${lat}: shade ${(shaded * 100).toFixed(0)}% vs ${(plain * 100).toFixed(0)}% without`);
  }
});
