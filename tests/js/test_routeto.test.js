// A to B: routes reach the destination, alternatives are distinct and not much longer.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const Engine = require("../../web/engine.js");

const DIR = path.join(__dirname, "../../web/data/graph");
const have = fs.existsSync(path.join(DIR, "graph.bin.gz"));

test("A to B routes", { skip: !have && "graph.bin.gz missing" }, () => {
  const buf = zlib.gunzipSync(fs.readFileSync(path.join(DIR, "graph.bin.gz")));
  const G = Engine.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length),
    JSON.parse(fs.readFileSync(path.join(DIR, "names.json"), "utf8")));
  const metres = (a, b) => Math.hypot((a[0] - b[0]) * 110500, (a[1] - b[1]) * 110540);

  for (const [from, to] of [[[107.6070, -6.9219], [107.6170, -6.8120]], [[107.6330, -6.9480], [107.5420, -6.8720]]]) {
    const R = Engine.routeTo(G, from[0], from[1], to[0], to[1], "balanced", 3);
    assert.equal(R.length, 3);
    const D = R.map((r) => Engine.toDict(G, r));
    for (const d of D) {
      assert.ok(metres(d.coords[0], from) < 300 && metres(d.coords.at(-1), to) < 300, "starts and ends at the points asked");
      assert.equal(d.steps.at(-1).text, "Tiba di tujuan");
      assert.ok(d.distance_km <= D[0].distance_km * 1.5 + 0.01, "alternatives at most 1.5x the first");
    }
    for (let i = 0; i < R.length; i++) for (let j = 0; j < i; j++) {
      let inter = 0;
      for (const k of R[i].keys) if (R[j].keys.has(k)) inter++;
      assert.ok(inter / (R[i].keys.size + R[j].keys.size - inter) < 0.6, "alternatives differ");
    }
  }
  assert.equal(Engine.routeTo(G, 107.6188, -6.9025, 107.6188, -6.9025).length, 0, "same point: nothing");
});
