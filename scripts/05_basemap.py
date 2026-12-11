"""Build the hand-drawn basemap layers: contour lines and road classes.

The map is drawn from our own data instead of third-party tiles, so the look
is under our control. Outputs GeoJSON into web/data/.
"""
import json
import sys
from pathlib import Path

import numpy as np
from contourpy import contour_generator
from scipy.ndimage import gaussian_filter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from dem import DEM  # noqa: E402
import network  # noqa: E402

OUT = ROOT / "web" / "data"
OUT.mkdir(parents=True, exist_ok=True)

W, S, E, N = 107.50, -7.14, 107.78, -6.77   # a bit wider than the road network
INTERVAL = 25
INDEX_EVERY = 100


def contours() -> None:
    dem = DEM(ROOT / "data" / "fabdem" / "S07E107.tif", ROOT / "data" / "fabdem" / "S08E107.tif")  # ground, not treetops
    c0 = int((W - dem.lon0) / dem.dx)
    c1 = int((E - dem.lon0) / dem.dx) + 1
    r0 = int((dem.lat0 - N) / dem.dy)
    r1 = min(int((dem.lat0 - S) / dem.dy) + 1, dem.height)
    z = gaussian_filter(dem.data[r0:r1, c0:c1].astype(np.float64), sigma=1.6)
    xs = dem.lon0 + (np.arange(c0, c1) + 0.5) * dem.dx
    ys = dem.lat0 - (np.arange(r0, r1) + 0.5) * dem.dy

    gen = contour_generator(xs, ys, z)
    feats = []
    lo, hi = int(np.floor(z.min() / INTERVAL) * INTERVAL), int(np.ceil(z.max() / INTERVAL) * INTERVAL)
    for level in range(lo, hi + 1, INTERVAL):
        lines = [ln for ln in gen.lines(level) if len(ln) >= 6]
        if not lines:
            continue
        coords = [[[round(float(x), 5), round(float(y), 5)] for x, y in ln[::2]] for ln in lines]
        feats.append({
            "type": "Feature",
            "properties": {"elev": level, "index": level % INDEX_EVERY == 0},
            "geometry": {"type": "MultiLineString", "coordinates": coords},
        })
    (OUT / "contours.json").write_text(
        json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":")))
    print(f"contours: {len(feats)} levels, {(OUT / 'contours.json').stat().st_size / 1e6:.1f} MB")


def roads() -> None:
    net = network.load_or_build()
    classes = {
        "major": {"trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link"},
        "minor": {"tertiary", "tertiary_link", "unclassified"},
        "local": {"residential", "living_street"},
        "other": {"service", "track", "path", "pedestrian", "cycleway"},
    }
    buckets = {k: [] for k in classes}
    for i, hw in enumerate(net.highway):
        # draw each two-way street once
        if net.rev[i] >= 0 and net.src[i] > net.dst[i]:
            continue
        for k, members in classes.items():
            if hw in members:
                g = net.geoms[i]
                if len(g) > 2:
                    g = g[::max(1, len(g) // 6)] if len(g) > 8 else g
                buckets[k].append([[round(float(x), 5), round(float(y), 5)] for x, y in g])
                break
    for k, lines in buckets.items():
        fc = {"type": "FeatureCollection", "features": [{
            "type": "Feature", "properties": {},
            "geometry": {"type": "MultiLineString", "coordinates": lines}}]}
        p = OUT / f"roads_{k}.json"
        p.write_text(json.dumps(fc, separators=(",", ":")))
        print(f"roads_{k}: {len(lines):,} lines, {p.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    contours()
    roads()
