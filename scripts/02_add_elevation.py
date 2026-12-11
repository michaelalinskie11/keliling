"""Attach elevation to every node, and gradient and shade to every edge.

Two elevation models of the same ground:

- Copernicus GLO-30 is a surface model: it reads the tops of trees and roofs.
- FABDEM is Copernicus with trees and buildings removed by a trained model,
  so it is closer to the ground a bicycle rides on.

Elevation and gradient come from FABDEM. The difference between the two is
the height of whatever stands on the ground, and that is used for shade: an
edge is shaded where something at least SHADE_MIN metres tall stands on or
right beside it.

Gradients on very short edges (< 25 m) are shrunk toward zero, because a 30 m
model cannot say much about them.
"""
import sys
from pathlib import Path

import numpy as np
import osmnx as ox

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from dem import DEM  # noqa: E402

GRAPH_IN = ROOT / "data" / "bandung_bike.graphml"
GRAPH_OUT = ROOT / "data" / "bandung_bike_elev.graphml"
SURFACE = [ROOT / "data" / "dem_S07_E107.tif", ROOT / "data" / "dem_S08_E107.tif"]       # north to south
GROUND = [ROOT / "data" / "fabdem" / "S07E107.tif", ROOT / "data" / "fabdem" / "S08E107.tif"]

STEP = 10.0        # metres between samples along an edge
SIDE = 15.0        # metres to each side of the centreline, where street trees stand
SHADE_MIN = 5.0    # metres of tree or roof above the ground that count as shade
M_LAT = 110_574.0  # metres per degree of latitude near Bandung


def ground_sampler(surface: DEM, ground: DEM):
    """FABDEM elevation, falling back to Copernicus where FABDEM has no data."""
    def sample(lon, lat):
        z = ground.sample(lon, lat)
        bad = z < -1000                                    # nodata is -9999
        if bad.any():
            z[bad] = surface.sample(lon[bad], lat[bad])
        return z
    return sample


def edge_lines(G, keys):
    """One (k, 2) lon/lat array per edge, from the stored geometry or a straight line."""
    out = []
    for u, v, k in keys:
        geom = G.edges[u, v, k].get("geometry")
        if geom is not None:
            out.append(np.asarray(geom.coords, dtype=np.float64))
        else:
            out.append(np.array([[G.nodes[u]["x"], G.nodes[u]["y"]], [G.nodes[v]["x"], G.nodes[v]["y"]]]))
    return out


def shade_per_edge(lines, height_at):
    """Share of sample points along each edge with something >= SHADE_MIN m tall beside it."""
    pts_lon, pts_lat, nx_, ny_, owner = [], [], [], [], []
    for i, xy in enumerate(lines):
        k = np.cos(np.radians(xy[0, 1]))
        mx = (xy[:, 0] - xy[0, 0]) * M_LAT * k            # local metres
        my = (xy[:, 1] - xy[0, 1]) * M_LAT
        seg = np.hypot(np.diff(mx), np.diff(my))
        cum = np.concatenate([[0.0], np.cumsum(seg)])
        if cum[-1] == 0:
            continue
        t = np.arange(STEP / 2, cum[-1], STEP) if cum[-1] > STEP else np.array([cum[-1] / 2])
        sx, sy = np.interp(t, cum, mx), np.interp(t, cum, my)
        j = np.clip(np.searchsorted(cum, t) - 1, 0, len(seg) - 1)   # segment of each sample
        dx, dy = np.diff(mx)[j], np.diff(my)[j]
        norm = np.hypot(dx, dy)
        norm[norm == 0] = 1
        pts_lon.append(xy[0, 0] + sx / (M_LAT * k))
        pts_lat.append(xy[0, 1] + sy / M_LAT)
        nx_.append(-dy / norm / (M_LAT * k))               # unit normal, in degrees
        ny_.append(dx / norm / M_LAT)
        owner.append(np.full(len(t), i))
    lon, lat = np.concatenate(pts_lon), np.concatenate(pts_lat)
    nlon, nlat = np.concatenate(nx_), np.concatenate(ny_)
    owner = np.concatenate(owner)
    # tallest thing on the centreline or SIDE metres to either side
    tall = np.max([height_at(lon + s * SIDE * nlon, lat + s * SIDE * nlat) for s in (-1, 0, 1)], axis=0)
    shaded = np.bincount(owner, weights=(tall >= SHADE_MIN).astype(float), minlength=len(lines))
    total = np.bincount(owner, minlength=len(lines))
    return np.divide(shaded, total, out=np.zeros(len(lines)), where=total > 0)


def main() -> None:
    G = ox.load_graphml(GRAPH_IN)
    surface, ground = DEM(*SURFACE), DEM(*GROUND)
    z_ground = ground_sampler(surface, ground)

    ids = list(G.nodes)
    lon = np.array([G.nodes[n]["x"] for n in ids])
    lat = np.array([G.nodes[n]["y"] for n in ids])
    z = z_ground(lon, lat)
    for n, e in zip(ids, z):
        G.nodes[n]["elevation"] = float(e)

    keys = list(G.edges(keys=True))
    for u, v, k in keys:
        d = G.edges[u, v, k]
        length = float(d["length"])
        dz = G.nodes[v]["elevation"] - G.nodes[u]["elevation"]
        grade = dz / length * 100 if length > 0 else 0.0
        if length < 25:
            grade *= length / 25  # too short for a 30 m DEM to say anything
        d["grade"] = round(float(np.clip(grade, -25, 25)), 2)

    def height_at(x, y):
        return np.clip(surface.sample(x, y) - z_ground(x, y), 0, None)

    shade = shade_per_edge(edge_lines(G, keys), height_at)
    for (u, v, k), s in zip(keys, shade):
        G.edges[u, v, k]["shade"] = round(float(s), 3)

    ox.save_graphml(G, GRAPH_OUT)

    g = np.array([abs(G.edges[key]["grade"]) for key in keys])
    w = np.array([float(G.edges[key]["length"]) for key in keys])
    print(f"elevation  min={z.min():.0f}  max={z.max():.0f} m (FABDEM)")
    print(f"|grade|    median={np.median(g):.1f}%  p95={np.percentile(g, 95):.1f}%  >8%: {(g > 8).mean():.1%}")
    print(f"shade      length-weighted mean={np.average(shade, weights=w):.0%}  edges >50% shaded: {(shade > 0.5).mean():.0%}")
    print(f"saved -> {GRAPH_OUT}")


if __name__ == "__main__":
    main()
