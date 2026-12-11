// Turn-by-turn directions from Engine.directions, on real routes from the committed graph.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const Engine = require("../../web/engine.js");

const DIR = path.join(__dirname, "../../web/data/graph");
const have = fs.existsSync(path.join(DIR, "graph.bin.gz"));

test("directions read like a route a rider can follow", { skip: !have && "graph.bin.gz missing" }, () => {
  const buf = zlib.gunzipSync(fs.readFileSync(path.join(DIR, "graph.bin.gz")));
  const G = Engine.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length),
    JSON.parse(fs.readFileSync(path.join(DIR, "names.json"), "utf8")));
  for (const [lon, lat] of [[107.6188, -6.9025], [107.6330, -6.9480]]) {
    const [r] = Engine.generate(G, lon, lat, 15, "balanced", 36, 1, 3);
    const d = Engine.toDict(G, r);
    const s = d.steps;
    assert.equal(s[0].turn, "depart");
    assert.equal(s[s.length - 1].turn, "arrive");
    assert.ok(Math.abs(s[s.length - 1].km - d.distance_km) < 0.05, "arrival is at the route's length");
    for (let i = 1; i < s.length; i++) assert.ok(s[i].km >= s[i - 1].km, "steps run forward");
    for (const st of s) assert.ok(st.text && Array.isArray(st.ll), "every step has words and a place");
    const turns = s.length - 2;
    // a turn every 200 m or so is busy but followable; more means bends are being read as turns
    assert.ok(turns / d.distance_km < 7, `${turns} turns over ${d.distance_km} km`);
    for (let i = 2; i < s.length - 1; i++)
      assert.ok(!(s[i].turn === "straight" && s[i].name === s[i - 1].name), "no 'straight on' into the same street");
  }
});
