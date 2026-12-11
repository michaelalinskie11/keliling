// Car-free streets: the engine finds the closed stretch by name and routes onto it.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const Engine = require("../../web/engine.js");

const DIR = path.join(__dirname, "../../web/data/graph");
const have = fs.existsSync(path.join(DIR, "graph.bin.gz"));
const DAGO = { street: "Jalan Ir. H. Djuanda", between: ["Jalan Dayang Sumbi", "Jalan Cikapayang"] };

test("CFD Dago is found and used", { skip: !have && "graph.bin.gz missing" }, () => {
  const buf = zlib.gunzipSync(fs.readFileSync(path.join(DIR, "graph.bin.gz")));
  const G = Engine.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length),
    JSON.parse(fs.readFileSync(path.join(DIR, "names.json"), "utf8")));

  const open = Engine.openEdges(G, [DAGO]);
  let m = 0;
  for (const e of open) m += G.length[e];
  // Dayang Sumbi to Cikapayang is about 1.3 km; both directions are edges
  assert.ok(m / 2 > 900 && m / 2 < 2000, `closed stretch ${Math.round(m / 2)} m`);
  for (const e of open) assert.ok(G.lat[G.src[e]] > -6.905 && G.lat[G.src[e]] < -6.88, "only the Dago stretch");

  assert.equal(Engine.openEdges(G, [{ street: "Jalan yang tidak ada" }]).size, 0);

  const used = (opts) => Engine.generate(G, 107.6130, -6.8935, 15, "balanced", 36, 3, 5, opts)
    .reduce((a, r) => a + r.edges.reduce((x, e) => x + (open.has(e) ? G.length[e] : 0), 0), 0);
  assert.ok(used({ open: [DAGO] }) > used({}), "routes use more of Dago while it is car-free");
});
