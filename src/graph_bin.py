"""Load the in-browser routing graph back into a ``Network``.

The deployed site ships ``web/data/graph/graph.bin.gz`` plus ``names.json``,
and ``src/network.py`` flattens its own graph from OpenStreetMap into a pickle.
The pickle is gitignored (rebuilt by scripts/01 to 05), so a fresh clone has no
way to run ``src/loops.py`` without a two-minute Overpass download.

This module is the inverse of ``scripts/07_export_graph.py``: it reads the
committed binary and rebuilds a ``Network`` that ``src/loops.py`` can route on.
The reconstruction (source nodes from the CSR index, reverse edges by binary
search, absolute geometry from int16 deltas) mirrors ``web/engine.js`` parse()
field for field, so a Python route and a browser route start from the same data.

The graph stores a names *table* plus an index per edge; ``Network.names`` is a
plain list of strings (one per edge), so the table is expanded back out here.
``highway`` is not in the file and ``src/loops.py`` never reads it, so it is
left empty.
"""
from __future__ import annotations

import gzip
import json
from pathlib import Path

import numpy as np

from network import Network

ROOT = Path(__file__).resolve().parents[1]
GRAPH_DIR = ROOT / "web" / "data" / "graph"
BIN_PATH = GRAPH_DIR / "graph.bin.gz"
NAMES_PATH = GRAPH_DIR / "names.json"

_CTOR = {"f32": np.float32, "i32": np.int32, "u32": np.uint32, "i16": np.int16, "u16": np.uint16, "u8": np.uint8}


def _parse(buffer: bytes, names: list[str]) -> dict:
    """Read the typed-array blob the same way engine.js parse() does.

    Layout (little-endian): [uint32 header length][JSON header, 4-byte aligned]
    [typed arrays]. Each header entry names an array key, dtype code, byte
    offset into the data region, and element count.
    """
    hlen = int.from_bytes(buffer[:4], "little")
    header = json.loads(buffer[4:4 + hlen].decode("utf-8"))
    base = 4 + hlen
    G: dict = {"v": header.get("v", 1), "n": header["n"], "m": header["m"], "names": names}
    for a in header["arrays"]:
        dt = _CTOR[a["t"]]
        G[a["k"]] = np.frombuffer(buffer, dt, a["l"], base + a["o"])
    return G


def _absolute(d: np.ndarray, counts: np.ndarray, ax: np.ndarray, ay: np.ndarray) -> list:
    """Per-edge absolute geometry (degrees) from int16 deltas, all edges at once.

    d holds (dx, dy) rows back to back, counts[i] rows per edge, the first row of each
    edge relative to its anchor (ax[i], ay[i]). A running sum over everything, minus
    the running sum just before each edge starts, gives each edge's own running sum."""
    starts = np.concatenate([[0], np.cumsum(counts)[:-1]])
    d = d.copy()
    d[starts[counts > 0], 0] += ax[counts > 0]
    d[starts[counts > 0], 1] += ay[counts > 0]
    cs = np.cumsum(d, axis=0)
    before = np.vstack([[0, 0], cs])[starts]           # running sum before each edge
    pts = (cs - np.repeat(before, counts, axis=0)) / 1e6
    return np.split(pts, np.cumsum(counts)[:-1])


def _rebuild(G: dict) -> Network:
    """Reconstruct the fields engine.js derives at load time, as Network attrs.

    Source node per edge comes from walking the CSR index; the opposite-
    direction edge comes from binary search over the target's out-edges (edges
    are sorted by source then target); absolute geometry is rebuilt from the
    int16 deltas, anchored on each edge's source node coordinate.
    """
    n, m = G["n"], G["m"]
    indptr = G["indptr"]
    dst = G["dst"]

    # source node per edge: u owns edges indptr[u] .. indptr[u+1]-1
    src = np.empty(m, dtype=np.int32)
    for u in range(n):
        src[indptr[u]:indptr[u + 1]] = u

    # reverse edge: for edge e=(u->v), find the v->u edge in v's out-range.
    # edges are sorted by source then target, so binary search by target.
    rev = np.full(m, -1, dtype=np.int32)
    for e in range(m):
        u, v = int(src[e]), int(dst[e])
        lo, hi = int(indptr[v]), int(indptr[v + 1]) - 1
        while lo <= hi:
            mid = (lo + hi) >> 1
            t = int(dst[mid])
            if t == u:
                rev[e] = mid
                break
            if t < u:
                lo = mid + 1
            else:
                hi = mid - 1

    # absolute geometry from deltas, anchored on the source node's coordinate.
    # the JS side rounds source coords to 1e-6 before anchoring; match that.
    lon32, lat32 = G["lon"], G["lat"]
    lon_s = np.floor(lon32[src].astype(np.float64) * 1e6 + 0.5).astype(np.int64)
    lat_s = np.floor(lat32[src].astype(np.float64) * 1e6 + 0.5).astype(np.int64)
    d = G["geomD"].astype(np.int64).reshape(-1, 2)

    if G["v"] == 2:
        # one edge of each mirrored two-way pair is stored (scripts/07_export_graph.py):
        # the other takes its values, grade negated and geometry reversed
        own = G["own"].astype(bool)
        at = np.full(m, -1, dtype=np.int64)
        at[own] = np.arange(own.sum())
        at[~own] = at[rev[~own]]
        for k in ("length", "grade", "road", "cls", "surf", "shade", "name"):
            G[k] = G[k][at]
        G["grade"] = np.where(own, G["grade"], -G["grade"]).astype(np.float32)
        G["cls"], G["surf"] = G["cls"].astype(np.int32), G["surf"].astype(np.int32)
        own_ids = np.flatnonzero(own)
        stored = _absolute(d, G["geomN"].astype(np.int64), lon_s[own_ids], lat_s[own_ids])
        geoms = [stored[at[e]] if own[e] else stored[at[e]][::-1] for e in range(m)]
    else:
        geom_off = G["geomOff"].astype(np.int64)
        geoms = _absolute(d, np.diff(geom_off), lon_s, lat_s)

    # edge_index is keyed by (src, dst) pairs; loops.py looks up route legs by it
    edge_index = {(int(src[e]), int(dst[e])): e for e in range(m)}

    # names: expand the per-edge index back into one string per edge
    name_idx = G["name"]
    names = G["names"]
    name_list = [names[int(name_idx[e])] for e in range(m)]

    return Network(
        lon=lon32, lat=lat32, elev=G["elev"], src=src, dst=dst,
        length=G["length"], grade=G["grade"], road=G["road"],
        cls=G["cls"], surf=G["surf"], rev=rev,
        names=name_list, highway=[], geoms=geoms,
        indptr=indptr, edge_index=edge_index,
        shade=G["shade"] / 100.0 if "shade" in G else None,
    )


def load_graph_bin(bin_path: Path = BIN_PATH, names_path: Path = NAMES_PATH) -> Network:
    """Load the committed browser graph into a Network ready for routing.

    Raises FileNotFoundError if the files are absent (e.g. a shallow clone that
    stripped large files); callers should skip parity work in that case.
    """
    if not bin_path.exists() or not names_path.exists():
        raise FileNotFoundError(
            f"graph data not found: {bin_path} / {names_path}; "
            "run scripts/01..03 then scripts/07 to build it")
    with gzip.open(bin_path, "rb") as f:
        buffer = f.read()
    names = json.loads(names_path.read_text(encoding="utf-8"))
    return _rebuild(_parse(buffer, names))
