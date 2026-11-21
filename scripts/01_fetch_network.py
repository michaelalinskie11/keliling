"""Download the Bandung cycling network from OpenStreetMap and cache it.

Bounding box covers Kota Bandung plus the northern hills (Lembang, Punclut,
Dago Pakar) and the south down to Banjaran and Soreang, because that is where people
actually ride.
"""
import time
from pathlib import Path

import osmnx as ox

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "bandung_bike.graphml"

# west, south, east, north
BBOX = (107.53, -7.10, 107.75, -6.79)

ox.settings.use_cache = True
ox.settings.cache_folder = str(ROOT / "data" / "cache")
ox.settings.log_console = True
# tags beyond osmnx's defaults that say something about how a road rides
ox.settings.useful_tags_way = sorted(set(ox.settings.useful_tags_way) | {
    "surface", "smoothness", "maxspeed", "lanes", "cycleway", "bicycle", "oneway:bicycle", "ref"})


def main() -> None:
    OUT.parent.mkdir(exist_ok=True)
    # the public Overpass servers are often at capacity: try each in turn, a few rounds
    mirrors = ["https://overpass-api.de/api", "https://overpass.private.coffee/api",
               "https://overpass.kumi.systems/api"]
    G = None
    for attempt in range(6):
        ox.settings.overpass_url = mirrors[attempt % len(mirrors)]
        try:
            G = ox.graph_from_bbox(BBOX, network_type="bike", simplify=True, retain_all=False)
            break
        except Exception as e:  # noqa: BLE001
            print(f"{ox.settings.overpass_url}: {type(e).__name__}; retrying")
            time.sleep(20)
    if G is None:
        raise SystemExit("Overpass unavailable")
    print(f"nodes={len(G.nodes):,} edges={len(G.edges):,}")
    ox.save_graphml(G, OUT)
    print(f"saved -> {OUT}")


if __name__ == "__main__":
    main()
