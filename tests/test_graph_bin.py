"""Loader round-trip: graph.bin.gz rebuilt Network matches engine.js fields.

Two layers of check:
- structure: node/edge counts, dtype, CSR invariant, reverse-edge symmetry,
  matching names, geometry rebuilt back to source coordinates.
- against a freshly built Network when the pickle is present locally (dev only;
  skipped in CI where only the bin is committed).
"""
from __future__ import annotations

import numpy as np

import network


def test_structure(graph):
    n = graph.n_nodes
    m = len(graph.src)
    # CSR invariant: indptr length n+1, monotone non-decreasing, bounds [0, m]
    assert len(graph.indptr) == n + 1
    assert graph.indptr[0] == 0 and graph.indptr[-1] == m
    assert np.all(np.diff(graph.indptr) >= 0)
    # src agrees with CSR ownership for every edge
    assert np.array_equal(graph.src, np.repeat(np.arange(n), np.diff(graph.indptr)))
    # every stored array has one value per edge (except indptr, n+1)
    for key in ("dst", "length", "grade", "road", "cls", "surf", "rev"):
        assert len(getattr(graph, key)) == m
    assert len(graph.lon) == n and len(graph.lat) == n and len(graph.elev) == n
    # reverse edges are symmetric where both directions exist
    fwd = np.flatnonzero(graph.rev >= 0)
    back = graph.rev[fwd]
    assert np.array_equal(graph.src[back], graph.dst[fwd])
    assert np.array_equal(graph.dst[back], graph.src[fwd])


def test_names_and_geometry(graph):
    # every edge has a name string (possibly empty -> "jalan tanpa nama" upstream)
    assert len(graph.names) == len(graph.src)
    # geometry: each edge's first point equals its source node coordinate
    src = graph.src
    for e in (0, len(graph.src) // 2, len(graph.src) - 1):
        g = graph.geoms[e]
        assert np.allclose(g[0], [graph.lon[src[e]], graph.lat[src[e]]], atol=1e-6)


def test_routing_runs(graph):
    # a single nearest-node + one short-path leg must succeed: sanity that the
    # rebuilt Network is usable by src/loops.py, not just structurally valid
    s = graph.nearest_node(107.6188, -6.9025)  # Gedung Sate
    assert 0 <= s < graph.n_nodes
    # find a reachable neighbour and confirm an edge exists for it
    e0 = int(graph.indptr[s])
    assert e0 < int(graph.indptr[s + 1])
    v = int(graph.dst[e0])
    assert (s, v) in graph.edge_index


def test_matches_fresh_build():
    """When the local pickle exists, the bin loader must equal network.build().

    Skipped in CI (no pickle, no graphml) — this is a dev guard that catches a
    drift between the export and the loader.
    """
    if not network.CACHE_PATH.exists():
        import pytest
        pytest.skip("network.pkl not present; rebuild with scripts/01..03")
    built = network.load_or_build()
    binned = __import__("graph_bin").load_graph_bin()

    assert built.n_nodes == binned.n_nodes
    assert len(built.src) == len(binned.src)
    # coordinates and per-edge scalars identical to the f32 stored in the bin
    assert np.array_equal(built.lon.astype(np.float32), binned.lon)
    assert np.array_equal(built.lat.astype(np.float32), binned.lat)
    assert np.array_equal(built.elev.astype(np.float32), binned.elev)
    for key in ("dst", "indptr", "length", "grade", "road", "cls", "surf", "rev"):
        assert np.array_equal(getattr(built, key).astype(binned.__dict__[key].dtype),
                              binned.__dict__[key]), f"{key} mismatch"
    # names match in order
    assert built.names == binned.names
