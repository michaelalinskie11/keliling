"""Instrumented Dijkstra for benchmarking, mirroring web/engine.js.

scipy.sparse.csgraph.dijkstra is fast but opaque — it won't tell you how many
nodes it settled. To compare search behaviour against the browser engine
(which counts settled nodes, relaxed edges, heap ops), this module implements
the same binary-heap Dijkstra over a CSR matrix and exposes those counters.

It is used only by the benchmark harness (scripts/benchmark.py); src/loops.py
keeps using scipy for production routing.
"""
from __future__ import annotations

import heapq
from dataclasses import dataclass, field

import numpy as np


@dataclass
class SearchStats:
    settled: int = 0
    relaxed: int = 0
    heap_ops: int = 0
    searches: int = 0


def _csr_from_cost(net, cost: np.ndarray):
    """Build a (data, indices, indptr) CSR triple from a per-edge cost vector.

    net.indptr / net.dst already define the CSR structure; cost is the data.
    """
    return cost.astype(np.float64), net.dst, net.indptr


def dijkstra(net, cost: np.ndarray, source: int, limit: float = np.inf,
             target: int = -1, reverse: bool = False, stats: SearchStats | None = None):
    """Binary-heap Dijkstra over the network's CSR, counting ops when stats given.

    Returns (dist, pred) like scipy: dist is np.float64 per node, pred is the
    *edge index* that last improved each node (-1 for source / unreached).
    """
    n = net.n_nodes
    dist = np.full(n, np.inf)
    pred = np.full(n, -1, dtype=np.int64)
    dist[source] = 0.0
    heap = [(0.0, source)]

    if reverse:
        # walk edges backwards: for node u, iterate incoming edges.
        # build an incoming CSR lazily on first reverse call (cached on net).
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

    if stats is not None:
        stats.searches += 1
        stats.heap_ops += 1

    while heap:
        d, u = heapq.heappop(heap)
        if stats is not None:
            stats.heap_ops += 1
        if d > dist[u]:
            continue
        if stats is not None:
            stats.settled += 1
        if u == target:
            break
        if not reverse:
            for e in range(int(net.indptr[u]), int(net.indptr[u + 1])):
                v = int(net.dst[e])
                nd = d + float(cost[e])
                if nd < dist[v] and nd <= limit:
                    dist[v] = nd
                    pred[v] = e
                    heapq.heappush(heap, (nd, v))
                    if stats is not None:
                        stats.relaxed += 1
                        stats.heap_ops += 1
        else:
            for i in range(int(rindptr[u]), int(rindptr[u + 1])):
                e = int(redges[i])
                v = int(net.src[e])
                nd = d + float(cost[e])
                if nd < dist[v] and nd <= limit:
                    dist[v] = nd
                    pred[v] = e
                    heapq.heappush(heap, (nd, v))
                    if stats is not None:
                        stats.relaxed += 1
                        stats.heap_ops += 1
    return dist, pred


def path_edges(net, pred: np.ndarray, source: int, target: int) -> list[int] | None:
    """Reconstruct the edge list source -> target from a predecessor array."""
    out = []
    v = target
    while v != source:
        e = int(pred[v])
        if e < 0:
            return None
        out.append(e)
        v = int(net.src[e])
    return out[::-1]
