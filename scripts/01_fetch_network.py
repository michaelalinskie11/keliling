"""Download the Bandung cycling network from OpenStreetMap and cache it.

Bounding box covers Kota Bandung plus the northern hills (Lembang, Punclut,
Dago Pakar) and the south up to Bojongsoang, because that is where people
actually ride.
"""
from pathlib import Path

import osmnx as ox

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "bandung_bike.graphml"

# west, south, east, north
BBOX = (107.53, -7.03, 107.75, -6.79)

ox.settings.use_cache = True
ox.settings.cache_folder = str(ROOT / "data" / "cache")
ox.settings.log_console = True
# tags beyond osmnx's defaults that say something about how a road rides
ox.settings.useful_tags_way = sorted(set(ox.settings.useful_tags_way) | {
    "surface", "smoothness", "maxspeed", "lanes", "cycleway", "bicycle", "oneway:bicycle", "ref"})


def main() -> None:
    OUT.parent.mkdir(exist_ok=True)
    G = ox.graph_from_bbox(BBOX, network_type="bike", simplify=True, retain_all=False)
    print(f"nodes={len(G.nodes):,} edges={len(G.edges):,}")
    ox.save_graphml(G, OUT)
    print(f"saved -> {OUT}")


if __name__ == "__main__":
    main()
