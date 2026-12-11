"""Buildings, trees and street markings for the 3D view.

Buildings: Microsoft Global ML Building Footprints (ODbL), the four zoom-9 quadkeys
over Bandung, downloaded to data/msbuildings/*.csv.gz (see README). OSM has fewer
buildings here and the public Overpass servers refused the query.
Height: the dataset's own height where it has one (almost never here), otherwise the
difference between Copernicus (surface, with roofs) and FABDEM (ground) at the
footprint's centre, kept between 3.5 m and 45 m, and at most 9 m for a footprint
under 120 m2 since a house that small is not a tower: the surface model is 30 m and
a tree next to the house lifts it.
Trees: 30 m pixels where the surface is more than 5 m above the ground and no
building centre falls, which is how the shade score in 02_add_elevation.py reads it.

Output: one small binary per 0.01 degree cell, web/data/city/{ix}_{iy}.bin.gz, so the
page only fetches the few cells around the camera.
  u32 buildings, u32 trees
  per building: u8 vertex count, u8 height m, then (i16 x, i16 y) per vertex
  per tree:     i16 x, i16 y, u8 height m
x, y are 1e-5 degree units from the cell's south-west corner.

Streets: two GeoJSON files from the routing network for the markings, centre.json
(two-way main streets, dashed centre line) and oneway.json (arrows).
"""
from __future__ import annotations

import gzip
import json
import math
import struct
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))
from dem import DEM  # noqa: E402
import network  # noqa: E402

SRC = sorted((ROOT / "data" / "msbuildings").glob("*.csv.gz"))
SURFACE = [ROOT / "data" / "dem_S07_E107.tif", ROOT / "data" / "dem_S08_E107.tif"]
GROUND = [ROOT / "data" / "fabdem" / "S07E107.tif", ROOT / "data" / "fabdem" / "S08E107.tif"]
OUT = ROOT / "web" / "data" / "city"
W, S, E, N = 107.53, -7.10, 107.75, -6.79
CELL = 0.01
Q = 1e-5
M_LAT = 110_574.0


def cell_of(lon, lat):
    return int((lon - W) / CELL), int((lat - S) / CELL)


def read_buildings():
    """(ring lon/lat array, ms height) for every footprint inside the box."""
    out = []
    for path in SRC:
        n = 0
        with gzip.open(path, "rt", encoding="utf-8") as f:
            for line in f:
                i = line.find("[[[")
                j = line.find(",", i)
                lon = float(line[i + 3:j])
                if not (W <= lon <= E):
                    continue
                lat = float(line[j + 1:line.find("]", j)])
                if not (S <= lat <= N):
                    continue
                d = json.loads(line)
                ring = np.asarray(d["geometry"]["coordinates"][0][:-1], dtype=np.float64)
                if len(ring) < 3 or len(ring) > 255:
                    continue
                out.append((ring, d["properties"].get("height", -1.0)))
                n += 1
        print(f"{path.name}: {n:,} in Bandung")
    return out


def area_m2(ring):
    k = math.cos(math.radians(ring[0, 1])) * 111_320
    x, y = ring[:, 0] * k, ring[:, 1] * M_LAT
    return abs(np.dot(x, np.roll(y, 1)) - np.dot(y, np.roll(x, 1))) / 2


def main():
    surface, ground = DEM(*SURFACE), DEM(*GROUND)
    blds = read_buildings()
    cx = np.array([r[:, 0].mean() for r, _ in blds])
    cy = np.array([r[:, 1].mean() for r, _ in blds])
    diff = surface.sample(cx, cy) - ground.sample(cx, cy)

    cells_b = defaultdict(list)
    for (ring, ms_h), d, x, y in zip(blds, diff, cx, cy):
        if ms_h and ms_h > 0:
            h = ms_h
        else:
            h = float(np.clip(d, 3.5, 45))
            if area_m2(ring) < 120:
                h = min(h, 9.0)
        cells_b[cell_of(x, y)].append((ring, int(round(min(h, 250)))))

    # trees: surface pixels clear of any building centre
    lon = np.arange(W, E, surface.dx) + surface.dx / 2
    lat = np.arange(N, S, -surface.dy) - surface.dy / 2
    LON, LAT = np.meshgrid(lon, lat)
    veg = surface.sample(LON.ravel(), LAT.ravel()) - ground.sample(LON.ravel(), LAT.ravel())
    occupied = np.zeros(LON.shape, dtype=bool)
    ix = ((cx - W) / surface.dx).astype(int)
    iy = ((N - cy) / surface.dy).astype(int)
    ok = (ix >= 0) & (ix < LON.shape[1]) & (iy >= 0) & (iy < LON.shape[0])
    occupied[iy[ok], ix[ok]] = True
    tree = (veg.reshape(LON.shape) > 5) & ~occupied
    cells_t = defaultdict(list)
    for x, y, h in zip(LON[tree], LAT[tree], veg.reshape(LON.shape)[tree]):
        cells_t[cell_of(x, y)].append((x, y, int(round(min(h, 30)))))

    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("*.bin.gz"):
        old.unlink()
    total = 0
    for key in sorted(set(cells_b) | set(cells_t)):
        x0, y0 = W + key[0] * CELL, S + key[1] * CELL
        bl, tr = cells_b.get(key, []), cells_t.get(key, [])
        buf = bytearray(struct.pack("<II", len(bl), len(tr)))
        for ring, h in bl:
            q = np.round((ring - (x0, y0)) / Q).astype(np.int16)
            buf += struct.pack("<BB", len(q), h) + q.astype("<i2").tobytes()
        for x, y, h in tr:
            buf += struct.pack("<hhB", round((x - x0) / Q), round((y - y0) / Q), h)
        data = gzip.compress(bytes(buf), 9, mtime=0)
        (OUT / f"{key[0]}_{key[1]}.bin.gz").write_bytes(data)
        total += len(data)
    print(f"{len(blds):,} buildings, {int(tree.sum()):,} trees, "
          f"{len(set(cells_b) | set(cells_t))} cells, {total / 1e6:.1f} MB -> {OUT}")

    streets()


def streets():
    net = network.load_or_build()
    main_roads = {"trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link",
                  "tertiary", "tertiary_link", "unclassified", "residential"}
    centre, oneway = [], []
    for i, hw in enumerate(net.highway):
        if hw not in main_roads:
            continue
        g = [[round(float(x), 5), round(float(y), 5)] for x, y in net.geoms[i]]
        if net.rev[i] < 0:
            oneway.append(g)
        elif net.src[i] < net.dst[i] and hw != "residential":
            centre.append(g)
    for name, lines in (("centre", centre), ("oneway", oneway)):
        fc = {"type": "FeatureCollection", "features": [{
            "type": "Feature", "properties": {}, "geometry": {"type": "MultiLineString", "coordinates": lines}}]}
        p = ROOT / "web" / "data" / f"{name}.json"
        raw = json.dumps(fc, separators=(",", ":")).encode()
        p.write_bytes(raw)
        (p.parent / (p.name + ".gz")).write_bytes(gzip.compress(raw, 9, mtime=0))
        print(f"{name}: {len(lines):,} lines, {len(raw) / 1e6:.1f} MB raw")


if __name__ == "__main__":
    main()
