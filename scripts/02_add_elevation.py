"""Attach elevation to every node and gradient to every edge.

Copernicus GLO-30 is a surface model, so roofs and tree canopy leak into the
values. Two mitigations: bilinear sampling, and treating gradients on very
short edges (< 25 m) as unreliable by shrinking them toward the neighbours.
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
DEM_PATHS = [ROOT / "data" / "dem_S07_E107.tif", ROOT / "data" / "dem_S08_E107.tif"]  # north to south


def main() -> None:
    G = ox.load_graphml(GRAPH_IN)
    dem = DEM(*DEM_PATHS)

    ids = list(G.nodes)
    lon = np.array([G.nodes[n]["x"] for n in ids])
    lat = np.array([G.nodes[n]["y"] for n in ids])
    z = dem.sample(lon, lat)
    for n, e in zip(ids, z):
        G.nodes[n]["elevation"] = float(e)

    for u, v, k, d in G.edges(keys=True, data=True):
        length = float(d["length"])
        dz = G.nodes[v]["elevation"] - G.nodes[u]["elevation"]
        grade = dz / length * 100 if length > 0 else 0.0
        if length < 25:
            grade *= length / 25  # too short for a 30 m DEM to say anything
        d["grade"] = round(float(np.clip(grade, -25, 25)), 2)

    ox.save_graphml(G, GRAPH_OUT)

    g = np.array([abs(d["grade"]) for *_, d in G.edges(keys=True, data=True)])
    print(f"elevation  min={z.min():.0f}  max={z.max():.0f} m")
    print(f"|grade|    median={np.median(g):.1f}%  p95={np.percentile(g, 95):.1f}%  >8%: {(g > 8).mean():.1%}")
    print(f"saved -> {GRAPH_OUT}")


if __name__ == "__main__":
    main()
