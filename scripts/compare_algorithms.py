"""Algorithm experiments: A* and bidirectional Dijkstra vs the baseline.

The production engine uses a plain Dijkstra with early target stop. These two
alternatives are explored here to see whether they cut the settled-node count
enough to justify the added complexity. All three share the instrumented router
counter infrastructure so the comparison is apples-to-apples.

A*: same binary-heap Dijkstra, but the priority key is dist + h(v), where h(v)
is a lower bound on the remaining cost. cost = length * hill * road. hill is
never below 1 (descents only add cost), but road goes down to 0.8 on bike
lanes, so plain straight-line metres can overestimate. Scaling the straight
line by the smallest road factor in the graph keeps h a true lower bound, and
A* then returns the same cheapest path as Dijkstra.

Bidirectional: forward search from source, backward search from target, stop
when a node is settled in both. The forward tree from the start that loops.py
already computes is reused; only the backward leg benefits.

Run:  python scripts/compare_algorithms.py
Writes: docs/algorithm-comparison.md (regenerated from results)
"""
from __future__ import annotations

import heapq
import sys
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

import graph_bin  # noqa: E402
from loops import edge_cost, _straight_m  # noqa: E402
from benchmark_router import dijkstra as bench_dijkstra, SearchStats, path_edges  # noqa: E402
from parity_fixtures import CASES  # noqa: E402


@dataclass
class AlgoResult:
    name: str
    elapsed_ms: float
    settled: int
    relaxed: int
    heap_ops: int
    found: bool


def _baseline_dijkstra(net, cost, s, t, limit):
    """The production path: forward tree from s, early-stop at t."""
    stats = SearchStats()
    t0 = time.perf_counter()
    dist, pred = bench_dijkstra(net, cost, s, limit, target=t, stats=stats)
    dt = time.perf_counter() - t0
    return AlgoResult("dijkstra", dt * 1000, stats.settled, stats.relaxed,
                      stats.heap_ops, np.isfinite(dist[t]))


def _astar(net, cost, s, t, limit):
    """A* with straight-line metres x smallest road factor as the heuristic."""
    stats = SearchStats()
    lon, lat = net.lon, net.lat
    k = np.cos(np.radians(float(lat[t])))
    scale = float(np.min(net.road)) * 0.999

    def h(v):
        return scale * (((lon[v] - lon[t]) * k * 111320) ** 2 + ((lat[v] - lat[t]) * 110540) ** 2) ** 0.5

    n = net.n_nodes
    dist = np.full(n, np.inf)
    pred = np.full(n, -1, dtype=np.int64)
    dist[s] = 0.0
    heap = [(h(s), 0.0, s)]
    stats.searches = 1
    stats.heap_ops = 1
    t0 = time.perf_counter()
    while heap:
        _, d, u = heapq.heappop(heap)
        stats.heap_ops += 1
        if d > dist[u]:
            continue
        stats.settled += 1
        if u == t:
            break
        for e in range(int(net.indptr[u]), int(net.indptr[u + 1])):
            v = int(net.dst[e])
            nd = d + float(cost[e])
            if nd < dist[v] and nd <= limit:
                dist[v] = nd
                pred[v] = e
                heapq.heappush(heap, (nd + h(v), nd, v))
                stats.relaxed += 1
                stats.heap_ops += 1
    dt = time.perf_counter() - t0
    return AlgoResult("astar", dt * 1000, stats.settled, stats.relaxed,
                      stats.heap_ops, np.isfinite(dist[t]))


def _bidirectional(net, cost, s, t, limit):
    """Forward from s, backward from t, stop when frontiers meet."""
    stats = SearchStats()
    n = net.n_nodes
    # build reverse CSR once (incoming edges per node)
    rindptr, redges = getattr(net, "_bench_rcsr", (None, None))
    if rindptr is None:
        rcounts = np.bincount(net.dst, minlength=n)
        rindptr = np.zeros(n + 1, dtype=np.int64)
        np.cumsum(rcounts, out=rindptr[1:])
        redges = np.empty(len(net.src), dtype=np.int64)
        fill = rindptr[:-1].copy()
        for e in range(len(net.src)):
            redges[fill[net.dst[e]]] = e
            fill[net.dst[e]] += 1
        net._bench_rcsr = (rindptr, redges)  # noqa: SLF001

    df = np.full(n, np.inf)
    db = np.full(n, np.inf)
    pf = np.full(n, -1, dtype=np.int64)
    pb = np.full(n, -1, dtype=np.int64)
    df[s] = 0.0
    db[t] = 0.0
    hf = [(0.0, s)]
    hb = [(0.0, t)]
    stats.searches = 2
    stats.heap_ops = 2
    settled_f = set()
    settled_b = set()
    best = np.inf
    t0 = time.perf_counter()
    while hf and hb:
        # stop once no path through the unsettled frontiers can beat the best
        # meeting found so far (sum of both heap tops), not when one side passes it
        if hf[0][0] + hb[0][0] >= best:
            break
        if len(hf) <= len(hb):
            d, u = heapq.heappop(hf)
            stats.heap_ops += 1
            if d > df[u]:
                continue
            stats.settled += 1
            settled_f.add(u)
            if u in settled_b and df[u] + db[u] < best:
                best = df[u] + db[u]
            for e in range(int(net.indptr[u]), int(net.indptr[u + 1])):
                v = int(net.dst[e])
                nd = d + float(cost[e])
                if nd < df[v] and nd <= limit:
                    df[v] = nd
                    pf[v] = e
                    heapq.heappush(hf, (nd, v))
                    stats.relaxed += 1
                    stats.heap_ops += 1
                    if np.isfinite(db[v]) and nd + db[v] < best:
                        best = nd + db[v]
        else:
            d, u = heapq.heappop(hb)
            stats.heap_ops += 1
            if d > db[u]:
                continue
            stats.settled += 1
            settled_b.add(u)
            if u in settled_f and df[u] + db[u] < best:
                best = df[u] + db[u]
            for i in range(int(rindptr[u]), int(rindptr[u + 1])):
                e = int(redges[i])
                v = int(net.src[e])
                nd = d + float(cost[e])
                if nd < db[v] and nd <= limit:
                    db[v] = nd
                    pb[v] = e
                    heapq.heappush(hb, (nd, v))
                    stats.relaxed += 1
                    stats.heap_ops += 1
                    if np.isfinite(df[v]) and df[v] + nd < best:
                        best = df[v] + nd
    dt = time.perf_counter() - t0
    return AlgoResult("bidirectional", dt * 1000, stats.settled, stats.relaxed,
                      stats.heap_ops, bool(best <= limit))  # same budget as the other two


def main() -> None:
    net = graph_bin.load_graph_bin()
    rows = []
    for name, lon, lat, km, mode, seed in CASES:
        cost = edge_cost(net, mode)
        s = net.nearest_node(lon, lat)
        # pick a target ~half the loop distance away, northward, so the search
        # has a concrete destination (loops.py uses waypoints; here we isolate
        # the single-leg search to compare algorithms cleanly)
        tlon = lon + (km * 1000 * 0.3) / (111320 * np.cos(np.radians(lat)))
        t = net.nearest_node(tlon, lat)
        if s == t:
            continue
        limit = km * 1000 * 0.6
        res = []
        for algo in (_baseline_dijkstra, _astar, _bidirectional):
            r = algo(net, cost, s, t, limit)
            r.name = f"{algo.__name__.strip('_')} ({name[:20]})"
            res.append(r)
        # report one summary line per case, comparing settled counts
        base = res[0]
        print(f"\n{name}  target {km}km {mode}")
        for r in res:
            speedup = base.settled / r.settled if r.settled else 0
            print(f"  {r.name.split('(')[0]:16s} {r.elapsed_ms:7.1f} ms  "
                  f"settled {r.settled:>9,}  relaxed {r.relaxed:>9,}  "
                  f"{'found' if r.found else 'MISS'}  speedup {speedup:.2f}x")
        rows.append({"case": name, "results": [
            {"algo": r.name.split("(")[0].strip(), "elapsed_ms": round(r.elapsed_ms, 1),
             "settled": r.settled, "relaxed": r.relaxed, "found": bool(r.found)}
            for r in res]})

    import json
    out = ROOT / "docs" / "algorithm-experiment.json"
    out.write_text(json.dumps(rows, indent=2), encoding="utf-8")
    print(f"\nwrote {len(rows)} cases -> {out}")


if __name__ == "__main__":
    main()
