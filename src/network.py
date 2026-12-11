"""Flat array representation of the cycling graph, built for fast routing.

networkx is great for loading but slow for thousands of shortest-path queries,
so the graph is flattened once into numpy arrays that can be handed to
scipy's sparse Dijkstra.
"""
from __future__ import annotations

import pickle
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from scipy.sparse import csr_matrix

ROOT = Path(__file__).resolve().parents[1]
GRAPH_PATH = ROOT / "data" / "bandung_bike_elev.graphml"
CACHE_PATH = ROOT / "data" / "network.pkl"

# How much a rider dislikes sharing the road with this class of street.
# Judgement call for Bandung traffic, not a measured value.
ROAD_FACTOR = {
    "trunk": 2.0, "trunk_link": 2.0,
    "primary": 1.6, "primary_link": 1.6,
    "secondary": 1.25, "secondary_link": 1.25,
    "tertiary": 1.05, "tertiary_link": 1.05,
    "unclassified": 1.0, "residential": 1.0,
    "living_street": 0.95, "service": 1.15,
    # unknown surface: assume a road bike, so tracks and footpaths cost extra
    "cycleway": 0.85, "path": 2.2, "track": 2.4, "pedestrian": 1.8,
}


# What a road bike feels on the surface, where OSM says. Most ways carry no
# surface tag at all (about 80% here), so "unknown" is a real category and costs nothing extra.
PAVED = {"asphalt", "concrete", "paved", "concrete:plates", "concrete:lanes", "metal", "wood"}
STONE = {"paving_stones", "sett", "cobblestone", "unhewn_cobblestone", "bricks", "brick"}
ROUGH = {"unpaved", "ground", "dirt", "gravel", "fine_gravel", "pebblestone", "compacted",
         "earth", "mud", "sand", "grass", "grass_paver", "rock"}
SURF_FACTOR = {"paved": 1.0, "unknown": 1.0, "stone": 1.45, "rough": 1.9}
SMOOTH_FACTOR = {"excellent": 1.0, "good": 1.0, "intermediate": 1.12, "bad": 1.5,
                 "very_bad": 2.4, "horrible": 3.0, "very_horrible": 3.5, "impassable": 4.0}
SURF_CODE = {"paved": 0, "unknown": 1, "stone": 2, "rough": 3}
# road group for the composition bar: 0 big roads, 1 medium, 2 small streets, 3 tracks and paths
CLASS_CODE = {"trunk": 0, "trunk_link": 0, "primary": 0, "primary_link": 0,
              "secondary": 1, "secondary_link": 1, "tertiary": 1, "tertiary_link": 1,
              "path": 3, "track": 3, "pedestrian": 3, "cycleway": 3}


def _first(v):
    return v[0] if isinstance(v, list) else v


def _num(v):
    try:
        return float(str(_first(v)).split()[0])
    except (TypeError, ValueError, IndexError):
        return None


def _surface(d) -> str:
    sf = _first(d.get("surface", ""))
    if sf in PAVED:
        return "paved"
    if sf in STONE:
        return "stone"
    if sf in ROUGH:
        return "rough"
    return "unknown"


def _traffic(d, hw) -> float:
    """More lanes or a higher limit on a main road means more and faster cars."""
    f = 1.0
    if hw in ("trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link"):
        lanes, ms = _num(d.get("lanes")), _num(d.get("maxspeed"))
        if lanes is not None:
            f *= 1.25 if lanes >= 4 else 1.1 if lanes >= 3 else 1.0
        if ms is not None:
            f *= 1.2 if ms >= 60 else 1.1 if ms >= 50 else 1.0
    return f


def _bike_lane(d) -> bool:
    cw = _first(d.get("cycleway", ""))
    return cw in ("lane", "track", "shared_busway", "opposite_lane", "opposite_track")


@dataclass
class Network:
    lon: np.ndarray
    lat: np.ndarray
    elev: np.ndarray
    src: np.ndarray
    dst: np.ndarray
    length: np.ndarray
    grade: np.ndarray
    road: np.ndarray
    cls: np.ndarray            # road group 0..3, for the composition bar
    surf: np.ndarray           # surface group 0..3
    rev: np.ndarray            # index of the opposite-direction edge, -1 if oneway
    names: list
    highway: list
    geoms: list                # (n, 2) lon/lat arrays, oriented src -> dst
    indptr: np.ndarray
    edge_index: dict
    shade: np.ndarray | None = None   # 0..1, share of the edge lined by trees or buildings (see 02)

    @property
    def n_nodes(self) -> int:
        return len(self.lon)

    def matrix(self, cost: np.ndarray) -> csr_matrix:
        n = self.n_nodes
        return csr_matrix((cost, self.dst, self.indptr), shape=(n, n))

    def nearest_node(self, lon: float, lat: float) -> int:
        k = np.cos(np.radians(lat))
        d2 = ((self.lon - lon) * k) ** 2 + (self.lat - lat) ** 2
        return int(np.argmin(d2))

    # -- persistence ---------------------------------------------------
    def save(self, path: Path = CACHE_PATH) -> None:
        with open(path, "wb") as f:
            pickle.dump(self, f, protocol=pickle.HIGHEST_PROTOCOL)

    @staticmethod
    def load(path: Path = CACHE_PATH) -> "Network":
        with open(path, "rb") as f:
            return pickle.load(f)


def build(graph_path: Path = GRAPH_PATH) -> Network:
    # build-time only: the running server needs just numpy + scipy and the pickle
    import networkx as nx
    import osmnx as ox

    G = ox.load_graphml(graph_path)
    # keep only the part of the network a rider can actually get out of again
    biggest = max(nx.strongly_connected_components(G), key=len)
    G = G.subgraph(biggest).copy()

    ids = list(G.nodes)
    idx = {n: i for i, n in enumerate(ids)}
    lon = np.array([float(G.nodes[n]["x"]) for n in ids])
    lat = np.array([float(G.nodes[n]["y"]) for n in ids])
    elev = np.array([float(G.nodes[n]["elevation"]) for n in ids])

    # collapse parallel edges: keep the shortest one per directed pair
    best: dict[tuple[int, int], dict] = {}
    for u, v, d in G.edges(data=True):
        key = (idx[u], idx[v])
        if key not in best or float(d["length"]) < float(best[key]["length"]):
            best[key] = d

    keys = sorted(best)
    m = len(keys)
    src = np.fromiter((k[0] for k in keys), dtype=np.int32, count=m)
    dst = np.fromiter((k[1] for k in keys), dtype=np.int32, count=m)
    length = np.empty(m, dtype=np.float32)
    grade = np.empty(m, dtype=np.float32)
    road = np.empty(m, dtype=np.float32)
    cls = np.empty(m, dtype=np.int32)
    surf = np.empty(m, dtype=np.int32)
    shade = np.zeros(m, dtype=np.float32)
    names, highway, geoms = [], [], []
    for i, k in enumerate(keys):
        d = best[k]
        length[i] = float(d["length"])
        grade[i] = float(d["grade"])
        hw = _first(d.get("highway", "residential"))
        sf = _surface(d)
        f = ROAD_FACTOR.get(hw, 1.1) * SURF_FACTOR[sf] * SMOOTH_FACTOR.get(_first(d.get("smoothness", "")), 1.0)
        f *= _traffic(d, hw)
        if _bike_lane(d):
            f *= 0.8
        road[i] = min(f, 5.0)
        cls[i] = CLASS_CODE.get(hw, 2)
        surf[i] = SURF_CODE[sf]
        shade[i] = float(d.get("shade", 0.0))
        highway.append(hw)
        nm = _first(d.get("name", "")) or ""
        if not nm:
            nm = _first(d.get("ref", "")) or ""            # a road with only a ref tag still has a label
        names.append(nm)
        geom = d.get("geometry")
        if geom is not None:
            xy = np.asarray(geom.coords, dtype=np.float64)
        else:
            xy = np.array([[lon[k[0]], lon[k[0]] * 0 + lat[k[0]]],
                           [lon[k[1]], lat[k[1]]]])
        # make sure the line starts at the source node
        a = np.hypot(xy[0, 0] - lon[k[0]], xy[0, 1] - lat[k[0]])
        b = np.hypot(xy[-1, 0] - lon[k[0]], xy[-1, 1] - lat[k[0]])
        geoms.append(xy if a <= b else xy[::-1].copy())

    edge_index = {k: i for i, k in enumerate(keys)}
    rev = np.array([edge_index.get((k[1], k[0]), -1) for k in keys], dtype=np.int32)
    indptr = np.zeros(len(ids) + 1, dtype=np.int32)
    np.cumsum(np.bincount(src, minlength=len(ids)), out=indptr[1:])

    return Network(lon, lat, elev, src, dst, length, grade, road, cls, surf, rev,
                   names, highway, geoms, indptr, edge_index, shade)


def load_or_build() -> Network:
    if CACHE_PATH.exists():
        return Network.load()
    net = build()
    net.save()
    return net
