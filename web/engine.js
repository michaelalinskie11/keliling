/* Keliling routing engine — runs in the browser (Web Worker) or Node.
 *
 * Port of src/loops.py. Same idea: two waypoints form a triangle with the start,
 * legs are cheapest paths under a cost that hates steep climbs and busy roads,
 * reuse of roads is penalised, many triangles are tried and the best distinct
 * ones kept. The graph lives in typed arrays (see scripts/07_export_graph.py);
 * an edge id is its index, edges are sorted by source node (CSR).
 */
(function (root) {
  "use strict";

  const MODES = {
    easy:     { maxGrade: 4,  hillW: 4,   steep: 6 },
    balanced: { maxGrade: 6,  hillW: 2,   steep: 8 },
    climb:    { maxGrade: 10, hillW: 0.8, steep: 12 },
  };
  const REUSE_PENALTY = 4;
  // reward for total ascent in the climb character; see CLIMB_BONUS in src/loops.py
  const CLIMB_BONUS = 0.8;
  const LEN_TOLERANCE = 0.12;
  // "prefer shade": a street with no shade at all costs this much more than a fully
  // shaded one. Stays >= 1 everywhere, so the A* lower bound still holds.
  const SHADE_W = 2;
  // street continuity: an edge on a short or unnamed street costs up to 1 + CONT_K
  // times more than one on a long named street (see streetLength)
  const CONT_K = 3, CONT_L = 800;
  const OPEN_ROAD = 0.7;     // road factor of a street while it is car-free (a cycleway is 0.8)
  const FRESH_W = 2;         // an edge already ridden costs this many times more in "new streets" mode

  /* ------------------------------------------------------------ loading */

  /* Format 2 stores one edge of each mirrored two-way pair (see scripts/07_export_graph.py).
     Spread the stored values back over every edge: a mirrored edge takes its reverse's
     values, grade negated and geometry reversed. After this G looks like format 1, with
     geomD holding deltas for every edge, so the rest of parse() does not care. */
  function unmirror(G) {
    const { m, own, rev, src } = G;
    const at = new Int32Array(m);              // index into the stored arrays
    let k = 0;
    for (let e = 0; e < m; e++) at[e] = own[e] ? k++ : -1;
    for (let e = 0; e < m; e++) if (!own[e]) at[e] = at[rev[e]];
    const spread = (arr, T) => { const out = new T(m); for (let e = 0; e < m; e++) out[e] = arr[at[e]]; return out; };
    G.length = spread(G.length, Float32Array);
    G.road = spread(G.road, Float32Array);
    G.cls = spread(G.cls, Uint8Array);
    G.surf = spread(G.surf, Uint8Array);
    G.shade = spread(G.shade, Uint8Array);
    G.name = spread(G.name, Uint32Array);
    const grade = spread(G.grade, Float32Array);
    for (let e = 0; e < m; e++) if (!own[e]) grade[e] = -grade[e];
    G.grade = grade;

    // geometry: absolute points of the stored edges first, then every edge's deltas
    const n = spread(G.geomN, Uint32Array);
    const off = new Uint32Array(m + 1);
    for (let e = 0; e < m; e++) off[e + 1] = off[e] + n[e];
    const sOff = new Uint32Array(k + 1);
    for (let e = 0, j = 0; e < m; e++) if (own[e]) { sOff[j + 1] = sOff[j] + n[e]; j++; }
    const abs = new Int32Array(2 * sOff[k]);
    for (let e = 0, j = 0; e < m; e++) {
      if (!own[e]) continue;
      let x = Math.round(G.lon[src[e]] * 1e6), y = Math.round(G.lat[src[e]] * 1e6);
      for (let p = sOff[j]; p < sOff[j + 1]; p++) { x += G.geomD[2 * p]; y += G.geomD[2 * p + 1]; abs[2 * p] = x; abs[2 * p + 1] = y; }
      j++;
    }
    const gd = new Int16Array(2 * off[m]);
    for (let e = 0; e < m; e++) {
      const j = at[e], a = sOff[j], cnt = n[e], fwd = own[e];
      let px = Math.round(G.lon[src[e]] * 1e6), py = Math.round(G.lat[src[e]] * 1e6);
      for (let i = 0; i < cnt; i++) {
        const p = fwd ? a + i : a + cnt - 1 - i;
        const x = abs[2 * p], y = abs[2 * p + 1];
        gd[2 * (off[e] + i)] = x - px; gd[2 * (off[e] + i) + 1] = y - py;
        px = x; py = y;
      }
    }
    G.geomOff = off;
    G.geomD = gd;
    delete G.own; delete G.geomN;
  }

  function parse(buffer, names) {
    const dv = new DataView(buffer);
    const hlen = dv.getUint32(0, true);
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, hlen)));
    const base = 4 + hlen;
    const ctor = { f32: Float32Array, i32: Int32Array, u32: Uint32Array, i16: Int16Array, u16: Uint16Array, u8: Uint8Array };
    const G = { n: header.n, m: header.m, names };
    for (const a of header.arrays) G[a.k] = new ctor[a.t](buffer, base + a.o, a.l);

    // what the file leaves out: source node per edge (from the CSR index) ...
    {
      const { n, m, indptr } = G;
      const src = new Int32Array(m);
      for (let u = 0; u < n; u++) for (let e = indptr[u]; e < indptr[u + 1]; e++) src[e] = u;
      G.src = src;
      // ... the opposite-direction edge (edges are sorted by source, then target, so binary search) ...
      const rev = new Int32Array(m).fill(-1);
      for (let e = 0; e < m; e++) {
        const v = G.dst[e];
        let lo = indptr[v], hi = indptr[v + 1] - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1, t = G.dst[mid];
          if (t === src[e]) { rev[e] = mid; break; }
          if (t < src[e]) lo = mid + 1; else hi = mid - 1;
        }
      }
      G.rev = rev;
      if (header.v === 2) unmirror(G);
      // ... and absolute coordinates, rebuilt from the deltas
      const gd = G.geomD, geom = new Int32Array(gd.length);
      for (let e = 0; e < m; e++) {
        let x = Math.round(G.lon[src[e]] * 1e6), y = Math.round(G.lat[src[e]] * 1e6);
        for (let p = G.geomOff[e], q = G.geomOff[e + 1]; p < q; p++) {
          x += gd[2 * p]; y += gd[2 * p + 1];
          geom[2 * p] = x; geom[2 * p + 1] = y;
        }
      }
      G.geom = geom;
    }

    // incoming-edge lists, for the tree that runs backwards from the start
    const { n, m, dst } = G;
    const rIndptr = new Int32Array(n + 1);
    for (let e = 0; e < m; e++) rIndptr[dst[e] + 1]++;
    for (let i = 0; i < n; i++) rIndptr[i + 1] += rIndptr[i];
    const fill = rIndptr.slice(0, n);
    const rEdges = new Int32Array(m);
    for (let e = 0; e < m; e++) rEdges[fill[dst[e]]++] = e;
    G.rIndptr = rIndptr;
    G.rEdges = rEdges;
    G._heap = makeHeap(m + 16);
    return G;
  }

  async function loadOnce(baseUrl) {
    const get = typeof Store !== "undefined" ? Store.get : fetch;
    const [res, namesRes] = await Promise.all([get(baseUrl + "graph.bin.gz"), get(baseUrl + "names.json")]);
    if (!res.ok || !namesRes.ok) throw new Error("Data jalan gagal dimuat");
    const stream = res.body.pipeThrough(new DecompressionStream("gzip"));
    const buffer = await new Response(stream).arrayBuffer();
    return parse(buffer, await namesRes.json());
  }

  // the host redirects the big file to a CDN that is sometimes cold or drops the first request: try again
  async function load(baseUrl) {
    let last;
    for (let attempt = 0; attempt < 4; attempt++) {
      try { return await loadOnce(baseUrl); }
      catch (err) { last = err; await new Promise((r) => setTimeout(r, 800 * (attempt + 1))); }
    }
    throw new Error(`Data jalan gagal dimuat (${last && last.message ? last.message : last})`);
  }

  /* --------------------------------------------------------------- heap */

  function makeHeap(cap) {
    const keys = new Float64Array(cap), vals = new Int32Array(cap);
    const h = { size: 0, topKey: 0, topVal: 0 };
    h.clear = () => { h.size = 0; };
    h.push = (key, val) => {
      let i = h.size++;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (keys[p] <= key) break;
        keys[i] = keys[p]; vals[i] = vals[p];
        i = p;
      }
      keys[i] = key; vals[i] = val;
    };
    h.pop = () => {
      h.topKey = keys[0]; h.topVal = vals[0];
      const key = keys[--h.size], val = vals[h.size];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= h.size) break;
        if (c + 1 < h.size && keys[c + 1] < keys[c]) c++;
        if (keys[c] >= key) break;
        keys[i] = keys[c]; vals[i] = vals[c];
        i = c;
      }
      keys[i] = key; vals[i] = val;
    };
    return h;
  }

  /* ---------------------------------------------------------- shortest paths */

  // opt-in instrumentation: set Engine.collect = true and read Engine.stats
  // after generate(). Zero overhead when false. Used by the benchmark harness
  // to count settled nodes, relaxed edges, and heap operations per search.
  const stats = { settled: 0, relaxed: 0, heapOps: 0, searches: 0 };
  let collect = false;

  // Dijkstra from `source`. reverse=true walks edges backwards (distances *to* source).
  // pred[v] is the edge that last improved v. Stops early when `target` is settled.
  function dijkstra(G, cost, source, limit, target, reverse) {
    const { n, src, dst, indptr, rIndptr, rEdges } = G;
    const dist = new Float64Array(n).fill(Infinity);
    const pred = new Int32Array(n).fill(-1);
    const heap = G._heap;
    heap.clear();
    dist[source] = 0;
    heap.push(0, source);
    if (collect) { stats.searches++; stats.heapOps++; }
    while (heap.size) {
      heap.pop();
      if (collect) stats.heapOps++;
      const d = heap.topKey, u = heap.topVal;
      if (d > dist[u]) continue;
      if (collect) stats.settled++;
      if (u === target) break;
      if (!reverse) {
        for (let e = indptr[u], end = indptr[u + 1]; e < end; e++) {
          const v = dst[e], nd = d + cost[e];
          if (nd < dist[v] && nd <= limit) {
            dist[v] = nd; pred[v] = e; heap.push(nd, v);
            if (collect) { stats.relaxed++; stats.heapOps++; }
          }
        }
      } else {
        for (let i = rIndptr[u], end = rIndptr[u + 1]; i < end; i++) {
          const e = rEdges[i], v = src[e], nd = d + cost[e];
          if (nd < dist[v] && nd <= limit) {
            dist[v] = nd; pred[v] = e; heap.push(nd, v);
            if (collect) { stats.relaxed++; stats.heapOps++; }
          }
        }
      }
    }
    return { dist, pred };
  }

  /* A* search. Same CSR walk as dijkstra, but the heap key is dist + h(v).
     cost = length * hill * road, with hill >= 1 always and length >= the
     straight line, so straight-line metres times the smallest road factor in
     the graph (0.8: bike lanes) never overestimates. The path is therefore
     the same cheapest path dijkstra finds. generate() still uses dijkstra:
     it needs whole trees from the start, which A* cannot give. */
  function dijkstraAstar(G, cost, source, target, limit, hScale) {
    const { n, src, dst, indptr } = G;
    const gScore = new Float64Array(n).fill(Infinity);   // best known dist (g)
    const pred = new Int32Array(n).fill(-1);
    const done = new Uint8Array(n);
    const heap = G._heap;                 // keys are f = g + h, vals are nodes
    if (G._minRoad === undefined) G._minRoad = G.road.reduce((a, b) => (b < a ? b : a), Infinity);
    heap.clear();
    const tlon = G.lon[target], tlat = G.lat[target];
    const tk = Math.cos((tlat * Math.PI) / 180);
    // the cheapest cost per metre anywhere, with 0.1% slack for the flat-earth distance
    const hs = (hScale ?? G._minRoad) * 0.999;
    const h = (v) => hs * Math.hypot((G.lon[v] - tlon) * tk * 111320, (G.lat[v] - tlat) * 110540);
    gScore[source] = 0;
    heap.push(h(source), source);
    if (collect) { stats.searches++; stats.heapOps++; }
    while (heap.size) {
      heap.pop();
      if (collect) stats.heapOps++;
      const u = heap.topVal;
      if (done[u]) continue;              // stale entry: u was already settled cheaper
      done[u] = 1;
      if (collect) stats.settled++;
      if (u === target) break;
      for (let e = indptr[u], end = indptr[u + 1]; e < end; e++) {
        const v = dst[e], nd = gScore[u] + cost[e];
        if (nd < gScore[v] && nd <= limit) {
          gScore[v] = nd; pred[v] = e; heap.push(nd + h(v), v);
          if (collect) { stats.relaxed++; stats.heapOps++; }
        }
      }
    }
    // dist is gScore so pathForward / Number.isFinite checks still work
    return { dist: gScore, pred };
  }

  function pathForward(G, pred, s, t) {
    const out = [];
    while (t !== s) {
      const e = pred[t];
      if (e < 0) return null;
      out.push(e);
      t = G.src[e];
    }
    return out.reverse();
  }

  function pathBack(G, pred, s, w) {
    const out = [];
    let v = w;
    while (v !== s) {
      const e = pred[v];
      if (e < 0) return null;
      out.push(e);
      v = G.dst[e];
    }
    return out;
  }

  function shortest(G, cost, a, b, limit) {
    const { dist, pred } = dijkstra(G, cost, a, limit, b, false);
    return Number.isFinite(dist[b]) ? pathForward(G, pred, a, b) : null;
  }

  function shortestAstar(G, cost, a, b, limit, hScale) {
    const { dist, pred } = dijkstraAstar(G, cost, a, b, limit, hScale);
    return Number.isFinite(dist[b]) ? pathForward(G, pred, a, b) : null;
  }

  /* -------------------------------------------------------------- costs */

  /* Length in metres of the street each edge belongs to: all edges with the same
     name added up (each direction counted once). Unnamed edges stand alone. A route
     that stays on long streets has fewer places where it has to turn. */
  function streetLength(G) {
    if (G._street) return G._street;
    const byName = new Float64Array(G.names.length);
    for (let e = 0; e < G.m; e++) if (G.names[G.name[e]] && (G.rev[e] < 0 || e < G.rev[e])) byName[G.name[e]] += G.length[e];
    const out = new Float64Array(G.m);
    // big roads (trunk, primary) are long and named, but the continuity they offer is not
    // the kind wanted on a bike: they count as an ordinary street of CONT_L metres
    for (let e = 0; e < G.m; e++) out[e] = G.cls[e] === 0 ? CONT_L : G.names[G.name[e]] ? byName[G.name[e]] : G.length[e];
    return (G._street = out);
  }

  /* ------------------------------------------------------- ridden streets */

  /* A grid over every edge segment, so a GPS point finds the segments near it without
     scanning them all. Cells are 0.001 degrees (about 110 m); a segment is listed in
     every cell its bounding box touches. Items are geometry indices p (the segment from
     point p to p + 1), with segEdge[p] the edge it belongs to. Built once, on first use. */
  const CELL = 0.001;
  function segGrid(G) {
    if (G._grid) return G._grid;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < G.n; i++) {
      if (G.lon[i] < x0) x0 = G.lon[i]; if (G.lon[i] > x1) x1 = G.lon[i];
      if (G.lat[i] < y0) y0 = G.lat[i]; if (G.lat[i] > y1) y1 = G.lat[i];
    }
    x0 -= CELL; y0 -= CELL;
    const nx = Math.ceil((x1 - x0) / CELL) + 2, ny = Math.ceil((y1 - y0) / CELL) + 2;
    const np = G.geomOff[G.m];
    const segEdge = new Int32Array(np).fill(-1);
    // one direction of each street is enough: the match marks both
    for (let e = 0; e < G.m; e++) {
      if (G.rev[e] >= 0 && e > G.rev[e]) continue;
      for (let p = G.geomOff[e]; p < G.geomOff[e + 1] - 1; p++) segEdge[p] = e;
    }
    const each = (p, fn) => {
      const ax = G.geom[2 * p] / 1e6, ay = G.geom[2 * p + 1] / 1e6, bx = G.geom[2 * p + 2] / 1e6, by = G.geom[2 * p + 3] / 1e6;
      const cx1 = Math.floor((Math.max(ax, bx) - x0) / CELL), cy1 = Math.floor((Math.max(ay, by) - y0) / CELL);
      for (let cx = Math.floor((Math.min(ax, bx) - x0) / CELL); cx <= cx1; cx++)
        for (let cy = Math.floor((Math.min(ay, by) - y0) / CELL); cy <= cy1; cy++) fn(cy * nx + cx);
    };
    const start = new Int32Array(nx * ny + 1);
    for (let p = 0; p < np; p++) if (segEdge[p] >= 0) each(p, (c) => start[c + 1]++);
    for (let c = 0; c < nx * ny; c++) start[c + 1] += start[c];
    const items = new Int32Array(start[nx * ny]), fill = start.slice(0, nx * ny);
    for (let p = 0; p < np; p++) if (segEdge[p] >= 0) each(p, (c) => { items[fill[c]++] = p; });
    return (G._grid = { x0, y0, nx, ny, start, items, segEdge });
  }

  /* Which streets a set of GPS tracks rode. pts is lon, lat, lon, lat... sampled about
     every `spacing` metres. Each point counts for the nearest edge within `tol` metres;
     an edge is ridden once points cover half its length (one point is enough for an
     edge shorter than two samples). Crossing a street at a junction leaves it unridden.
     Returns a mask over all edges, both directions marked. */
  function matchTracks(G, pts, spacing = 10, tol = 20) {
    const g = segGrid(G), geom = G.geom;
    const hits = new Uint16Array(G.m);
    for (let i = 0; i < pts.length; i += 2) {
      const lon = pts[i], lat = pts[i + 1];
      const kx = Math.cos((lat * Math.PI) / 180) * 111320, ky = 110540;
      // only the cells within tol of the point
      const tx = tol / kx, ty = tol / ky;
      const cx0 = Math.floor((lon - tx - g.x0) / CELL), cx1 = Math.floor((lon + tx - g.x0) / CELL);
      const cy0 = Math.floor((lat - ty - g.y0) / CELL), cy1 = Math.floor((lat + ty - g.y0) / CELL);
      let best = -1, bd = tol * tol;
      for (let y = cy0; y <= cy1; y++) for (let x = cx0; x <= cx1; x++) {
        if (x < 0 || y < 0 || x >= g.nx || y >= g.ny) continue;
        const c = y * g.nx + x;
        for (let j = g.start[c]; j < g.start[c + 1]; j++) {
          const p = g.items[j];
          const ax = (geom[2 * p] / 1e6 - lon) * kx, ay = (geom[2 * p + 1] / 1e6 - lat) * ky;
          const bx = (geom[2 * p + 2] / 1e6 - lon) * kx, by = (geom[2 * p + 3] / 1e6 - lat) * ky;
          const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
          const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
          const ex = ax + t * dx, ey = ay + t * dy, d2 = ex * ex + ey * ey;
          if (d2 < bd) { bd = d2; best = g.segEdge[p]; }
        }
      }
      if (best >= 0 && hits[best] < 65535) hits[best]++;
    }
    const ridden = new Uint8Array(G.m);
    for (let e = 0; e < G.m; e++) {
      if (!hits[e]) continue;
      const len = G.length[e];
      if (hits[e] * spacing >= 0.5 * len || (len < 2 * spacing && hits[e] >= 1)) {
        ridden[e] = 1;
        if (G.rev[e] >= 0) ridden[G.rev[e]] = 1;
      }
    }
    return ridden;
  }

  /* Streets closed to motor traffic for a while (car-free day): a list of
     { street, between: [crossA, crossB] } by OSM name. With `between`, only the
     stretch from the junction with crossA to the junction with crossB counts;
     without it, the whole street. Returns the set of edge ids. */
  function openEdges(G, list) {
    const out = new Set();
    if (!list || !list.length) return out;
    const idOf = new Map(G.names.map((n, i) => [n, i]));
    for (const c of list) {
      const id = idOf.get(c.street);
      if (id === undefined) continue;
      const mine = [];
      for (let e = 0; e < G.m; e++) if (G.name[e] === id) mine.push(e);
      let box = null;
      if (c.between) {
        const cross = new Set(c.between.map((n) => idOf.get(n)).filter((x) => x !== undefined));
        const onStreet = new Set(mine.flatMap((e) => [G.src[e], G.dst[e]]));
        const lons = [], lats = [];
        for (let e = 0; e < G.m; e++)
          if (cross.has(G.name[e])) for (const v of [G.src[e], G.dst[e]]) if (onStreet.has(v)) { lons.push(G.lon[v]); lats.push(G.lat[v]); }
        if (lons.length < 2) continue;              // the junctions are not in the data: leave it alone
        const pad = 0.0003;                         // about 30 m
        box = [Math.min(...lons) - pad, Math.min(...lats) - pad, Math.max(...lons) + pad, Math.max(...lats) + pad];
      }
      const inBox = (v) => !box || (G.lon[v] >= box[0] && G.lon[v] <= box[2] && G.lat[v] >= box[1] && G.lat[v] <= box[3]);
      for (const e of mine) if (inBox(G.src[e]) && inBox(G.dst[e])) out.add(e);
    }
    return out;
  }

  function edgeCost(G, mode, shade = false, open = null, ridden = null) {
    const p = MODES[mode];
    const street = CONT_K ? streetLength(G) : null;
    const cost = new Float64Array(G.m);
    const sh = shade && G.shade ? G.shade : null;   // percent, 0..100
    for (let e = 0; e < G.m; e++) {
      const g = G.grade[e];
      const up = g > 0 ? g : 0, down = g < 0 ? -g : 0;
      const dn = down > 9 ? (down - 9) / 9 : 0;
      let f = 1 + p.hillW * (up / p.maxGrade) ** 2 + 0.5 * dn * dn;
      if (sh) f *= 1 + SHADE_W * (1 - sh[e] / 100);
      if (ridden && ridden[e]) f *= FRESH_W;
      // a car-free street rides like a good cycle path, whatever it is on other days
      if (open && open.has(e)) { cost[e] = G.length[e] * f * OPEN_ROAD; continue; }
      if (street) f *= 1 + (CONT_K * CONT_L) / (CONT_L + street[e]);
      cost[e] = G.length[e] * f * G.road[e];
    }
    return cost;
  }

  function penalise(G, cost, edges) {
    const c = cost.slice();
    const done = new Uint8Array(G.m);
    for (const e of edges) {
      if (!done[e]) { c[e] *= REUSE_PENALTY; done[e] = 1; }
      const r = G.rev[e];
      if (r >= 0 && !done[r]) { c[r] *= REUSE_PENALTY; done[r] = 1; }
    }
    return c;
  }

  /* ----------------------------------------------------------- geometry */

  function nearestNode(G, lon, lat) {
    const k = Math.cos((lat * Math.PI) / 180);
    let best = 0, bd = Infinity;
    for (let i = 0; i < G.n; i++) {
      const dx = (G.lon[i] - lon) * k, dy = G.lat[i] - lat, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  function straightM(G, a, b) {
    const k = Math.cos((G.lat[a] * Math.PI) / 180);
    return Math.hypot((G.lon[a] - G.lon[b]) * k * 111320, (G.lat[a] - G.lat[b]) * 110540);
  }

  function waypoint(G, lon0, lat0, bearing, distM) {
    const dx = (distM * Math.sin(bearing)) / (111320 * Math.cos((lat0 * Math.PI) / 180));
    const dy = (distM * Math.cos(bearing)) / 110540;
    return nearestNode(G, lon0 + dx, lat0 + dy);
  }

  /* --------------------------------------------------------- evaluation */

  // elevation along the route every 20 m, smoothed over ~140 m (the DEM is a
  // surface model, so roofs and trees must not count as climbing)
  function profile(G, edges, nodes) {
    const N = edges.length;
    const dn = new Float64Array(N + 1);
    for (let i = 0; i < N; i++) dn[i + 1] = dn[i] + G.length[edges[i]];
    const total = dn[N], step = 20, count = Math.max(1, Math.ceil(total / step));
    const d = new Float64Array(count), z = new Float64Array(count);
    let j = 0;
    for (let i = 0; i < count; i++) {
      const x = i * step;
      while (j < N - 1 && dn[j + 1] < x) j++;
      const span = dn[j + 1] - dn[j];
      const t = span > 0 ? Math.min(1, Math.max(0, (x - dn[j]) / span)) : 0;
      d[i] = x;
      z[i] = G.elev[nodes[j]] + (G.elev[nodes[j + 1]] - G.elev[nodes[j]]) * t;
    }
    const win = 7, pad = 3, sm = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      let s = 0;
      for (let k = -pad; k <= pad; k++) s += z[Math.min(count - 1, Math.max(0, i + k))];
      sm[i] = s / win;
    }
    return { d, z: sm };
  }

  function nodesOf(G, edges) {
    const nodes = [G.src[edges[0]]];
    for (const e of edges) nodes.push(G.dst[e]);
    return nodes;
  }

  function undirectedKeys(G, edges) {
    return edges.map((e) => {
      const a = G.src[e], b = G.dst[e];
      return a < b ? a * G.n + b : b * G.n + a;
    });
  }

  function evaluate(G, edges, mode, targetM, bearing, preferShade = false, ridden = null) {
    const nodes = nodesOf(G, edges);
    let total = 0, shaded = 0;
    for (const e of edges) {
      total += G.length[e];
      if (G.shade) shaded += G.length[e] * G.shade[e] / 100;
    }

    const { d, z } = profile(G, edges, nodes);
    let ascent = 0, descent = 0;
    for (let i = 1; i < z.length; i++) {
      const dz = z[i] - z[i - 1];
      if (dz > 0) ascent += dz; else descent -= dz;
    }
    // steepest 100 m of the smoothed profile; single-edge grades are too noisy to quote
    const w = 5;
    let maxUp = 0;
    for (let i = 0; i + w < z.length; i++) maxUp = Math.max(maxUp, ((z[i + w] - z[i]) / (w * 20)) * 100);

    const steep = MODES[mode].steep;
    let steepLen = 0;
    for (const e of edges) if (G.grade[e] > steep) steepLen += G.length[e];

    const seen = new Set();
    let overlapLen = 0;
    const keys = undirectedKeys(G, edges);
    keys.forEach((k, i) => {
      if (seen.has(k)) overlapLen += G.length[edges[i]];
      seen.add(k);
    });

    const r = {
      edges, distanceKm: total / 1000, ascent, descent, maxUp,
      steepShare: steepLen / total, overlap: overlapLen / total, bearing,
      shadeShare: G.shade ? shaded / total : null,
      profile: { d, z }, keys: new Set(keys), score: 0,
    };
    const lenErr = Math.abs(total - targetM) / targetM;
    r.lenErr = lenErr;
    r.score = 3 * lenErr + 1.6 * r.overlap + 1.2 * r.steepShare;
    if (mode === "climb") r.score -= CLIMB_BONUS * Math.min(ascent / ((targetM / 1000) * 30), 1.5);
    if (preferShade && r.shadeShare !== null) r.score += 1.5 * (1 - r.shadeShare);
    if (ridden) {
      let old = 0;
      for (const e of edges) if (ridden[e]) old += G.length[e];
      r.freshShare = 1 - old / total;
      r.score += 1.5 * (1 - r.freshShare);
    }
    return r;
  }

  /* ----------------------------------------------------------- generation */

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function generate(G, lon, lat, lengthKm, mode = "balanced", nCandidates = 36, nResults = 3, seed, opts = {}) {
    const rng = mulberry32(seed ?? Math.floor(Math.random() * 2 ** 32));
    const uni = (a, b) => a + (b - a) * rng();
    const shade = !!opts.shade;
    const open = openEdges(G, opts.open);
    const ridden = opts.ridden || null;
    const cost = edgeCost(G, mode, shade, open, ridden);
    const s = nearestNode(G, lon, lat);
    const lon0 = G.lon[s], lat0 = G.lat[s];
    const target = lengthKm * 1000;
    // search limits are in cost units; shade weighting makes every street dearer,
    // so the limits grow with it or the searches stop short of the waypoints
    const ls = (shade ? 1 + SHADE_W : 1) * (1 + CONT_K / 2) * (ridden ? FRESH_W : 1);

    // trees out of and into the start are computed once and shared by every candidate
    const fwd = dijkstra(G, cost, s, target * 1.1 * ls, -1, false);
    const bwd = dijkstra(G, cost, s, target * 1.1 * ls, -1, true);
    const limit2 = target * 0.9 * ls;

    const plan = (theta, alpha, wobble, detour) => {
      const r = target / (detour * (2 + 2 * Math.sin(alpha / 2)));
      const w1 = waypoint(G, lon0, lat0, theta, r * (1 + wobble));
      const w2 = waypoint(G, lon0, lat0, theta + alpha, r * (1 - wobble));
      return w1 === w2 || w1 === s || w2 === s ? null : [w1, w2];
    };

    const via = (w1, w2, penaliseBack) => {
      if (!Number.isFinite(fwd.dist[w1])) return null;
      const leg1 = pathForward(G, fwd.pred, s, w1);
      if (!leg1) return null;
      const leg2 = shortest(G, penalise(G, cost, leg1), w1, w2, limit2);
      if (!leg2) return null;
      let leg3;
      if (penaliseBack) {
        leg3 = shortest(G, penalise(G, cost, leg1.concat(leg2)), w2, s, target * 0.7 * ls);
      } else {
        if (!Number.isFinite(bwd.dist[w2])) return null;
        leg3 = pathBack(G, bwd.pred, s, w2);
      }
      return leg3 ? leg1.concat(leg2, leg3) : null;
    };

    const offset = uni(0, 2 * Math.PI);
    const batch = (count, detour, startI, total) => {
      const out = [];
      for (let i = 0; i < count; i++) {
        const theta = offset + (2 * Math.PI * (startI + i)) / total;
        const alpha = ((uni(50, 85) * Math.PI) / 180) * (rng() < 0.5 ? -1 : 1);
        const wobble = uni(-0.15, 0.15);
        const p = plan(theta, alpha, wobble, detour);
        if (!p) continue;
        const edges = via(p[0], p[1], false);
        if (!edges) continue;
        const straight = straightM(G, s, p[0]) + straightM(G, p[0], p[1]) + straightM(G, p[1], s);
        out.push({ route: evaluate(G, edges, mode, target, theta, shade, ridden), plan: p, straight });
      }
      return out;
    };

    // a few probes first, to learn how winding the roads around this start really are
    const nProbe = Math.max(8, Math.floor(nCandidates / 3));
    const probe = batch(nProbe, 1.35, 0, nCandidates);
    let detour = 1.35;
    if (probe.length) {
      const ratios = probe.filter((p) => p.straight > 0).map((p) => (p.route.distanceKm * 1000) / p.straight).sort((a, b) => a - b);
      if (ratios.length) detour = Math.min(2.2, Math.max(1.15, ratios[Math.floor(ratios.length / 2)]));
    }
    const rest = batch(nCandidates - nProbe, detour, nProbe, nCandidates);
    const found = probe.concat(rest).sort((a, b) => a.route.score - b.route.score);

    // re-route the way home for the best few, this time avoiding the way out
    const refined = [];
    found.slice(0, 8).forEach(({ route, plan: p }) => {
      const edges = via(p[0], p[1], true);
      const better = edges ? evaluate(G, edges, mode, target, route.bearing, shade, ridden) : null;
      refined.push(better && better.score < route.score ? better : route);
    });
    const sorted = refined.concat(found.slice(8).map((f) => f.route)).sort((a, b) => a.score - b.score);
    // a loop far off the asked distance is offered only when nothing closer is left
    const pool = sorted.filter((r) => r.lenErr <= LEN_TOLERANCE).concat(sorted.filter((r) => r.lenErr > LEN_TOLERANCE));

    const chosen = [];
    for (const r of pool) {
      const ok = chosen.every((c) => {
        let inter = 0;
        for (const k of r.keys) if (c.keys.has(k)) inter++;
        return inter / (r.keys.size + c.keys.size - inter) < 0.45;
      });
      if (ok) { r.openKm = r.edges.reduce((a, e) => a + (open.has(e) ? G.length[e] : 0), 0) / 1000; chosen.push(r); }
      if (chosen.length === nResults) break;
    }
    return chosen;
  }

  /* --------------------------------------------------------- A to B */

  const ALT_PENALTY = 1.6;   // cost multiplier on a found path, so the next search looks elsewhere
  const ALT_LONGER = 1.5;    // an alternative may be at most this much longer than the best
  const ALT_OVERLAP = 0.6;   // ...and share less than this (Jaccard) with every route kept

  /* Routes from one point to another, with the same cost model as the loops (character,
     shade, car-free streets, new streets). The first is the cheapest; each next one is
     searched after making the streets already used dearer, and kept only if it is not
     much longer and not mostly the same. */
  function routeTo(G, lon, lat, lon2, lat2, mode = "balanced", nResults = 3, opts = {}) {
    const shade = !!opts.shade, open = openEdges(G, opts.open), ridden = opts.ridden || null;
    const cost = edgeCost(G, mode, shade, open, ridden);
    const s = nearestNode(G, lon, lat), t = nearestNode(G, lon2, lat2);
    if (s === t) return [];
    if (G._minRoad === undefined) G._minRoad = G.road.reduce((a, b) => (b < a ? b : a), Infinity);
    // every factor but the road and car-free ones is >= 1, so this keeps A* exact
    const hScale = Math.min(G._minRoad, open.size ? OPEN_ROAD : Infinity);
    const c = cost.slice();
    const chosen = [];
    let best = 0;
    for (let k = 0; k < nResults * 4 && chosen.length < nResults; k++) {
      const edges = shortestAstar(G, c, s, t, Infinity, hScale);
      if (!edges) break;
      for (const e of edges) { c[e] *= ALT_PENALTY; if (G.rev[e] >= 0) c[G.rev[e]] *= ALT_PENALTY; }
      const len = edges.reduce((a, e) => a + G.length[e], 0);
      if (!chosen.length) best = len;
      else if (len > best * ALT_LONGER) continue;
      const r = evaluate(G, edges, mode, len, 0, shade, ridden);
      const distinct = chosen.every((o) => {
        let inter = 0;
        for (const key of r.keys) if (o.keys.has(key)) inter++;
        return inter / (r.keys.size + o.keys.size - inter) < ALT_OVERLAP;
      });
      if (!distinct) continue;
      r.openKm = edges.reduce((a, e) => a + (open.has(e) ? G.length[e] : 0), 0) / 1000;
      r.to = true;
      chosen.push(r);
    }
    return chosen;
  }

  /* --------------------------------------------------------- presentation */

  function clean(name) {
    if (!name) return "jalan tanpa nama";
    if (name.startsWith("Jalan ")) return "Jl. " + name.slice(6);
    if (name.startsWith("Gang ")) return "Gg. " + name.slice(5);
    return name;
  }

  // an unnamed way is still one of a few kinds, and that is more use to a rider than a bare blank
  function unnamed(G, e) {
    if (G.surf[e] === 3) return "jalan tanah, tanpa nama";
    if (G.cls[e] === 3) return "jalur setapak, tanpa nama";
    if (G.cls[e] === 2) return "jalan kecil, tanpa nama";
    return "jalan tanpa nama";
  }

  // kilometres on each class of road and each surface; "unknown" is most of it and is shown as such
  function composition(G, edges) {
    const cls = [0, 0, 0, 0], surf = [0, 0, 0, 0];
    for (const e of edges) { cls[G.cls[e]] += G.length[e] / 1000; surf[G.surf[e]] += G.length[e] / 1000; }
    const r2 = (v) => Math.round(v * 100) / 100;
    return { cls: cls.map(r2), surf: surf.map(r2) };
  }

  function streetList(G, edges, minM = 120) {
    const out = [];
    for (const e of edges) {
      const raw = G.names[G.name[e]];
      const nm = raw ? clean(raw) : unnamed(G, e);
      if (out.length && out[out.length - 1].name === nm) out[out.length - 1].m += G.length[e];
      else out.push({ name: nm, m: G.length[e] });
    }
    // fold tiny connectors into their neighbour so the list reads like directions
    const folded = [];
    for (const it of out) {
      if (it.m < minM && folded.length) folded[folded.length - 1].m += it.m;
      else folded.push(it);
    }
    const merged = [];
    for (const it of folded) {
      if (merged.length && merged[merged.length - 1].name === it.name) merged[merged.length - 1].m += it.m;
      else merged.push(it);
    }
    return merged.map((i) => ({ name: i.name, km: Math.round(i.m / 10) / 100 }));
  }

  /* ------------------------------------------------------- turn-by-turn */

  // bearing in degrees (0 = north, clockwise) over about `span` metres of an edge,
  // measured from its start (atEnd = false) or back from its end (atEnd = true),
  // so the little wiggles of a mapped curve do not read as turns
  function edgeBearing(G, e, atEnd, span = 25) {
    const a = G.geomOff[e], b = G.geomOff[e + 1] - 1;
    const k = Math.cos((G.lat[G.dst[e]] * Math.PI) / 180);
    const xy = (p) => [G.geom[2 * p] / 1e6 * k * 111320, G.geom[2 * p + 1] / 1e6 * 110540];
    const p0 = atEnd ? b : a, step = atEnd ? -1 : 1;
    const [x0, y0] = xy(p0);
    let p = p0, x = x0, y = y0;
    while (p !== (atEnd ? a : b)) {
      p += step;
      [x, y] = xy(p);
      if (Math.hypot(x - x0, y - y0) >= span) break;
    }
    const dx = atEnd ? x0 - x : x - x0, dy = atEnd ? y0 - y : y - y0;
    return (Math.atan2(dx, dy) * 180) / Math.PI;
  }

  // how many different streets meet at node v (both directions, any one-way rule)
  function streetsAt(G, v) {
    const seen = new Set();
    for (let e = G.indptr[v]; e < G.indptr[v + 1]; e++) seen.add(G.dst[e]);
    for (let i = G.rIndptr[v]; i < G.rIndptr[v + 1]; i++) seen.add(G.src[G.rEdges[i]]);
    return seen.size;
  }

  const TURN_TEXT = {
    left: "Belok kiri", right: "Belok kanan", slightLeft: "Agak ke kiri", slightRight: "Agak ke kanan",
    sharpLeft: "Belok tajam ke kiri", sharpRight: "Belok tajam ke kanan", straight: "Lurus", uturn: "Putar balik",
  };
  function turnOf(angle) {
    const a = Math.abs(angle), side = angle < 0 ? "Left" : "Right";
    if (a < 25) return "straight";
    if (a < 50) return "slight" + side;
    if (a < 130) return side.toLowerCase();
    if (a < 165) return "sharp" + side;
    return "uturn";
  }

  /* Directions a rider can follow. At each junction the route either follows
     the road (it takes the straightest way on offer, keeps the street name, and
     bends less than 50 degrees) or it makes a move that needs saying. Moves
     closer than JOG metres apart are folded into one, by their combined angle:
     crossing a divided road reads as one turn, not two. km is where the step
     happens, measured from the start. */
  const JOG = 30;
  const norm180 = (x) => ((x + 540) % 360) - 180;
  const streetName = (G, e) => { const raw = G.names[G.name[e]]; return raw ? clean(raw) : unnamed(G, e); };

  // the moves a rider has to make along `edges`, jogs folded (see directions)
  function movesOf(G, edges) {
    const name = (e) => streetName(G, e);
    const at = (e) => { const p = G.geomOff[e]; return [G.geom[2 * p] / 1e6, G.geom[2 * p + 1] / 1e6]; };
    const norm = norm180;
    const moves = [];
    let d = G.length[edges[0]];
    for (let i = 1; i < edges.length; i++) {
      const a = edges[i - 1], b = edges[i], v = G.dst[a];
      const inB = edgeBearing(G, a, true);
      const angle = norm(edgeBearing(G, b, false) - inB);
      const renamed = name(b) !== name(a);
      let straightest = true, options = 0;
      for (let e = G.indptr[v]; e < G.indptr[v + 1]; e++) {
        if (G.dst[e] === G.src[a]) continue;              // straight back where we came from
        options++;
        if (e !== b && Math.abs(norm(edgeBearing(G, e, false) - inB)) < Math.abs(angle) - 5) straightest = false;
      }
      const junction = streetsAt(G, v) > 2;
      const follows = straightest && Math.abs(angle) < 50 && !renamed;
      if (Math.abs(angle) >= 165 || (junction && options > 1 && !follows) || (renamed && junction))
        moves.push({ m: d, angle, name: name(b), ll: at(b) });
      d += G.length[b];
    }

    // fold jogs: a move within JOG metres of the previous one merges into it
    const folded = [];
    for (const mv of moves) {
      const prev = folded[folded.length - 1];
      if (prev && mv.m - prev.m < JOG) { prev.angle = norm(prev.angle + mv.angle); prev.name = mv.name; }
      else folded.push({ ...mv });
    }
    return { folded, total: d };
  }

  function directions(G, edges, to = false) {
    const name = (e) => streetName(G, e);
    const at = (e) => { const p = G.geomOff[e]; return [G.geom[2 * p] / 1e6, G.geom[2 * p + 1] / 1e6]; };
    const { folded, total: d } = movesOf(G, edges);
    const steps = [{ km: 0, turn: "depart", text: "Berangkat", name: name(edges[0]), ll: at(edges[0]) }];
    for (const mv of folded) {
      const turn = turnOf(mv.angle), prev = steps[steps.length - 1];
      if (turn === "straight" && mv.name === prev.name) continue;   // a jog that ends where it began
      steps.push({ km: mv.m / 1000, turn, text: TURN_TEXT[turn], name: mv.name, ll: mv.ll });
    }
    const e = edges[edges.length - 1], q = G.geomOff[e + 1] - 1;
    steps.push({ km: d / 1000, turn: "arrive", text: to ? "Tiba di tujuan" : "Tiba di titik awal", name: "", ll: [G.geom[2 * q] / 1e6, G.geom[2 * q + 1] / 1e6] });
    return steps.map((st) => ({ ...st, km: Math.round(st.km * 1000) / 1000 }));
  }

  function toDict(G, r) {
    const coords = [];
    r.edges.forEach((e, idx) => {
      const a = G.geomOff[e], b = G.geomOff[e + 1];
      for (let p = a + (idx ? 1 : 0); p < b; p++) coords.push([G.geom[2 * p] / 1e6, G.geom[2 * p + 1] / 1e6]);
    });
    const km = [], m = [];
    for (let i = 0; i < r.profile.d.length; i += 2) {
      km.push(Math.round(r.profile.d[i]) / 1000);
      m.push(Math.round(r.profile.z[i] * 10) / 10);
    }
    return {
      distance_km: Math.round(r.distanceKm * 100) / 100,
      ascent_m: Math.round(r.ascent),
      descent_m: Math.round(r.descent),
      max_up_grade: Math.round(r.maxUp * 10) / 10,
      steep_share: Math.round(r.steepShare * 1000) / 1000,
      overlap: Math.round(r.overlap * 1000) / 1000,
      shade_share: r.shadeShare === null ? null : Math.round(r.shadeShare * 1000) / 1000,
      coords,
      profile: { km, m },
      streets: streetList(G, r.edges),
      steps: directions(G, r.edges, !!r.to),
      open_km: Math.round((r.openKm || 0) * 100) / 100,
      fresh_share: r.freshShare === undefined ? null : Math.round(r.freshShare * 1000) / 1000,
      mix: composition(G, r.edges),
    };
  }

  const Engine = { MODES, parse, load, generate, toDict, directions, openEdges, matchTracks, routeTo, shortest, shortestAstar,
    get collect() { return collect; }, set collect(v) { collect = v; }, stats };
  if (typeof module !== "undefined" && module.exports) module.exports = Engine;
  else root.Engine = Engine;
})(typeof self !== "undefined" ? self : globalThis);
