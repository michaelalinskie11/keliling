"""Export the routing graph as one gzipped binary file for the in-browser engine.

Layout: [uint32 header length][JSON header, padded to 4 bytes][typed arrays].
The header lists each array (name, dtype, byte offset into the data region,
element count). Edges stay in CSR order (sorted by source, then target), so an
edge id is simply its position in the arrays.
"""
import gzip
import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
import network  # noqa: E402

OUT = ROOT / "web" / "data" / "graph"
OUT.mkdir(parents=True, exist_ok=True)

net = network.load_or_build()
n, m = net.n_nodes, len(net.src)

# names: a table of unique strings plus one index per edge
table = sorted({nm for nm in net.names})
index = {nm: i for i, nm in enumerate(table)}
name_idx = np.array([index[nm] for nm in net.names], dtype=np.uint32)

# Format 2. A two-way street is two directed edges that mirror each other: same length,
# road, class, surface, shade and name, grade with the sign flipped, geometry reversed.
# Only one of the pair is stored ("own"); the browser rebuilds the other. About 45% of
# the file used to be these copies. An edge is own when it has no reverse, when it comes
# first of its pair, or when its reverse is not an exact mirror (two different OSM ways
# between the same nodes); the check below is strict, so nothing is lost.
counts_all = np.array([len(g) for g in net.geoms], dtype=np.int64)
road32, len32, grade32 = net.road.astype(np.float32), net.length.astype(np.float32), net.grade.astype(np.float32)
shade8 = np.round(net.shade * 100).astype(np.uint8)
geom_int = [np.floor(g * 1e6 + 0.5).astype(np.int64) for g in net.geoms]   # same rounding as Math.round in the browser


def mirrors(e: int, r: int) -> bool:
    return (len32[e] == len32[r] and grade32[e] == -grade32[r] and road32[e] == road32[r]
            and net.cls[e] == net.cls[r] and net.surf[e] == net.surf[r] and shade8[e] == shade8[r]
            and name_idx[e] == name_idx[r] and counts_all[e] == counts_all[r]
            and np.array_equal(geom_int[e], geom_int[r][::-1]))


own = np.ones(m, dtype=np.uint8)
for e in range(m):
    r = int(net.rev[e])
    if r >= 0 and r < e and own[r] and mirrors(e, r):
        own[e] = 0
ids = np.flatnonzero(own)
print(f"edges stored {len(ids):,} of {m:,} ({100 * len(ids) / m:.0f}%)")

# geometry of own edges as int16 deltas: the first point relative to the edge's source node,
# every other point relative to the one before. Coordinates barely move between points, so
# this gzips far better than absolute values. src and rev are not stored: the browser rebuilds them.
lon32, lat32 = net.lon.astype(np.float32), net.lat.astype(np.float32)
chunks = []
for e in ids:
    g = geom_int[e]
    ax = int(np.floor(float(lon32[net.src[e]]) * 1e6 + 0.5))
    ay = int(np.floor(float(lat32[net.src[e]]) * 1e6 + 0.5))
    d = np.diff(g, axis=0, prepend=np.array([[ax, ay]], dtype=np.int64))
    chunks.append(d)
delta = np.concatenate(chunks)
assert np.abs(delta).max() < 32767, "geometry delta does not fit in int16"
assert counts_all.max() < 65536
geom_d = delta.astype(np.int16).reshape(-1)

arrays = {
    "lon": lon32,
    "lat": lat32,
    "elev": net.elev.astype(np.float32),
    "indptr": net.indptr.astype(np.int32),
    "dst": net.dst.astype(np.int32),
    "own": own,
    # one value per own edge, in edge order
    "length": len32[ids],
    "grade": grade32[ids],
    "road": road32[ids],
    "cls": net.cls[ids].astype(np.uint8),
    "surf": net.surf[ids].astype(np.uint8),
    "shade": shade8[ids],                                 # percent of the edge in shade
    "name": name_idx[ids],
    "geomN": counts_all[ids].astype(np.uint16),           # points per edge
    "geomD": geom_d,
}

header = {"v": 2, "n": n, "m": m, "arrays": []}
blob = bytearray()
dtype_names = {np.dtype("float32"): "f32", np.dtype("int32"): "i32", np.dtype("uint32"): "u32", np.dtype("int16"): "i16",
               np.dtype("uint16"): "u16", np.dtype("uint8"): "u8"}
for key, arr in arrays.items():
    header["arrays"].append({"k": key, "t": dtype_names[arr.dtype], "o": len(blob), "l": int(arr.size)})
    blob += arr.tobytes()
    blob += bytes(-len(blob) % 4)                      # keep every array 4-byte aligned

hjson = json.dumps(header, separators=(",", ":")).encode()
hjson += b" " * (-len(hjson) % 4)
payload = len(hjson).to_bytes(4, "little") + hjson + bytes(blob)

with gzip.GzipFile(OUT / "graph.bin.gz", "wb", compresslevel=9, mtime=0) as f:
    f.write(payload)
(OUT / "names.json").write_text(json.dumps(table, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

print(f"nodes={n:,} edges={m:,} geometry points stored={len(geom_d) // 2:,} names={len(table):,}")
print(f"raw {len(payload) / 1e6:.1f} MB -> graph.bin.gz {(OUT / 'graph.bin.gz').stat().st_size / 1e6:.1f} MB, "
      f"names.json {(OUT / 'names.json').stat().st_size / 1e3:.0f} KB")
