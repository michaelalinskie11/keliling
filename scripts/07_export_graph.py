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

# geometry as 1e-6 degree integers, stored as int16 deltas: the first point of an edge relative to its
# source node, every other point relative to the one before. Coordinates barely move between points, so
# this gzips far better than absolute values. src and rev are not stored: the browser rebuilds them.
counts = np.array([len(g) for g in net.geoms], dtype=np.uint32)
geom_off = np.zeros(m + 1, dtype=np.uint32)
np.cumsum(counts, out=geom_off[1:])
pts = np.concatenate(net.geoms)                          # (P, 2) lon, lat
geom = np.floor(pts * 1e6 + 0.5).astype(np.int64)        # same rounding as Math.round in the browser
lon32, lat32 = net.lon.astype(np.float32), net.lat.astype(np.float32)
anchor = np.stack([np.floor(lon32[net.src].astype(np.float64) * 1e6 + 0.5),
                   np.floor(lat32[net.src].astype(np.float64) * 1e6 + 0.5)], axis=1).astype(np.int64)
delta = np.diff(geom, axis=0, prepend=geom[:1])
starts = geom_off[:-1].astype(np.int64)
delta[starts] = geom[starts] - anchor
assert np.abs(delta).max() < 32767, "geometry delta does not fit in int16"
geom_d = delta.astype(np.int16).reshape(-1)

arrays = {
    "lon": lon32,
    "lat": lat32,
    "elev": net.elev.astype(np.float32),
    "indptr": net.indptr.astype(np.int32),
    "dst": net.dst.astype(np.int32),
    "length": net.length.astype(np.float32),
    "grade": net.grade.astype(np.float32),
    "road": net.road.astype(np.float32),
    "cls": net.cls.astype(np.int32),
    "surf": net.surf.astype(np.int32),
    "shade": np.round(net.shade * 100).astype(np.uint8),   # percent of the edge in shade
    "name": name_idx,
    "geomOff": geom_off,
    "geomD": geom_d,
}

header = {"n": n, "m": m, "arrays": []}
blob = bytearray()
dtype_names = {np.dtype("float32"): "f32", np.dtype("int32"): "i32", np.dtype("uint32"): "u32", np.dtype("int16"): "i16", np.dtype("uint8"): "u8"}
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

print(f"nodes={n:,} edges={m:,} geometry points={len(pts):,} names={len(table):,}")
print(f"raw {len(payload) / 1e6:.1f} MB -> graph.bin.gz {(OUT / 'graph.bin.gz').stat().st_size / 1e6:.1f} MB, "
      f"names.json {(OUT / 'names.json').stat().st_size / 1e3:.0f} KB")
