// "Jalan baru": GPS tracks are matched to the right streets, and the engine then avoids them.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const Engine = require("../../web/engine.js");

const DIR = path.join(__dirname, "../../web/data/graph");
const have = fs.existsSync(path.join(DIR, "graph.bin.gz"));

test("tracks match their streets and new-streets mode avoids them", { skip: !have && "graph.bin.gz missing" }, () => {
  const buf = zlib.gunzipSync(fs.readFileSync(path.join(DIR, "graph.bin.gz")));
  const G = Engine.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length),
    JSON.parse(fs.readFileSync(path.join(DIR, "names.json"), "utf8")));

  // a pretend ride: one generated loop, sampled every 10 m with up to ±5 m of GPS noise
  const [ride] = Engine.generate(G, 107.6188, -6.9025, 15, "balanced", 36, 1, 1);
  const coords = Engine.toDict(G, ride).coords;
  let s = 42;
  const noise = () => { s = (s * 1103515245 + 12345) % 2147483648; return (s / 2147483648 - 0.5) * 0.00009; };
  const pts = [];
  for (let i = 1; i < coords.length; i++) {
    const [a, b] = [coords[i - 1], coords[i]];
    const len = Math.hypot((b[0] - a[0]) * 110500, (b[1] - a[1]) * 110540);
    const n = Math.max(1, Math.round(len / 10));
    for (let j = 0; j < n; j++) pts.push(a[0] + ((b[0] - a[0]) * j) / n + noise(), a[1] + ((b[1] - a[1]) * j) / n + noise());
  }
  const ridden = Engine.matchTracks(G, new Float64Array(pts));

  const onRide = new Set(ride.edges.flatMap((e) => [e, G.rev[e]]));
  let hit = 0, total = 0, wrong = 0;
  for (const e of ride.edges) { total += G.length[e]; if (ridden[e]) hit += G.length[e]; }
  for (let e = 0; e < G.m; e++) if (ridden[e] && !onRide.has(e)) wrong += G.length[e];
  assert.ok(hit / total > 0.95, `matched ${Math.round((100 * hit) / total)}% of the ride`);
  assert.ok(wrong / total < 0.1, `marked ${Math.round(wrong)} m that were not ridden`);

  const share = (r) => r.edges.reduce((a, e) => a + (ridden[e] ? G.length[e] : 0), 0) / r.edges.reduce((a, e) => a + G.length[e], 0);
  const fresh = Engine.generate(G, 107.6188, -6.9025, 15, "balanced", 36, 3, 9, { ridden });
  assert.ok(fresh.length === 3);
  for (const r of fresh) assert.ok(share(r) < 0.25, `new-streets loop is ${Math.round(share(r) * 100)}% old streets`);
});
