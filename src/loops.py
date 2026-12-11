"""Loop route generation.

Idea (the same family of trick GraphHopper's round_trip uses): drop two
waypoints around the start so start/w1/w2 form a rough triangle whose
perimeter matches the target length, route between them with a cost that
hates steep climbs and busy roads, and punish re-using the same road on the
way back. Generate many triangles, keep the best distinct ones.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from scipy.sparse.csgraph import dijkstra

from network import Network

# max_grade: uphill % where the cost starts to bite hard
# hill_w:    how hard it bites
# steep:     % above which a stretch is reported as "steep"
MODES = {
    "easy":     dict(max_grade=4.0,  hill_w=4.0, steep=6.0),
    "balanced": dict(max_grade=6.0,  hill_w=2.0, steep=8.0),
    "climb":    dict(max_grade=10.0, hill_w=0.8, steep=12.0),
}

# how much the climb character rewards total ascent (per 30 m/km of target, capped at 1.5x).
# 0.35 was enough while the surface model's roofs added fake climbing to every street;
# on FABDEM's bare ground it let flat loops win, so it is larger now.
CLIMB_BONUS = 0.8
LEN_TOLERANCE = 0.12

# street continuity: an edge on a short or unnamed street costs up to 1 + CONT_K times
# more than one on a long named street, so loops stay on streets and turn less.
# Big roads count as a street of CONT_L metres, or loops drift onto the arteries.
CONT_K, CONT_L = 3.0, 800.0

DETOUR = 1.35        # first guess: road distance / straight-line distance
REUSE_PENALTY = 4.0  # multiplier on edges already ridden in this loop


def edge_cost(net: Network, mode: str) -> np.ndarray:
    p = MODES[mode]
    up = np.clip(net.grade, 0, None)
    down = np.clip(-net.grade, 0, None)
    f = 1 + p["hill_w"] * (up / p["max_grade"]) ** 2 + 0.5 * (np.clip(down - 9, 0, None) / 9) ** 2
    f = f * (1 + CONT_K * CONT_L / (CONT_L + street_length(net)))
    return (net.length * f * net.road).astype(np.float64)


def street_length(net: Network) -> np.ndarray:
    """Metres of street each edge belongs to: every edge with the same name added up,
    each direction once. Unnamed edges stand alone; big roads count as CONT_L."""
    if getattr(net, "_street", None) is not None:
        return net._street
    names = np.asarray(net.names, dtype=object)
    named = names != ""
    once = (net.rev < 0) | (np.arange(len(names)) < net.rev)
    total = {}
    for nm, ln in zip(names[named & once], net.length[named & once]):
        total[nm] = total.get(nm, 0.0) + float(ln)
    out = np.where(named, [total.get(nm, 0.0) for nm in names], net.length).astype(np.float64)
    out[net.cls == 0] = CONT_L
    net._street = out
    return out


def _path(pred: np.ndarray, a: int, b: int) -> list[int] | None:
    out = [b]
    while out[-1] != a:
        p = pred[out[-1]]
        if p < 0:
            return None
        out.append(int(p))
    return out[::-1]


def _shortest(net: Network, cost: np.ndarray, a: int, b: int, limit: float):
    M = net.matrix(cost)
    dist, pred = dijkstra(M, directed=True, indices=a, return_predecessors=True, limit=limit)
    if not np.isfinite(dist[b]):
        return None
    return _path(pred, a, b)


def _edges_of(net: Network, nodes: list[int]) -> list[int]:
    return [net.edge_index[(a, b)] for a, b in zip(nodes[:-1], nodes[1:])]


def _penalise(net: Network, cost: np.ndarray, edges: list[int]) -> np.ndarray:
    c = cost.copy()
    e = np.asarray(edges, dtype=np.int64)
    c[e] *= REUSE_PENALTY
    r = net.rev[e]
    c[r[r >= 0]] *= REUSE_PENALTY
    return c


@dataclass
class Route:
    nodes: list[int]
    edges: list[int]
    distance_km: float
    ascent_m: float
    descent_m: float
    max_up_grade: float
    steep_share: float
    overlap: float
    bearing: float
    profile: tuple = field(repr=False, default=None)  # (dist_km, elev_m)
    score: float = 0.0


def _profile(net: Network, edges: list[int], nodes: list[int], step: float = 20.0, window: int = 7):
    seg = net.length[edges].astype(np.float64)
    d_nodes = np.concatenate([[0.0], np.cumsum(seg)])
    z_nodes = net.elev[nodes].astype(np.float64)
    d = np.arange(0, d_nodes[-1], step)
    z = np.interp(d, d_nodes, z_nodes)
    # the DEM is a surface model: smooth over ~140 m so roofs don't count as climbing
    pad = window // 2
    zp = np.pad(z, pad, mode="edge")
    z = np.convolve(zp, np.ones(window) / window, mode="valid")
    return d, z


def _evaluate(net: Network, nodes: list[int], mode: str, target_m: float, bearing: float) -> Route:
    edges = _edges_of(net, nodes)
    L = net.length[edges].astype(np.float64)
    total = float(L.sum())

    d, z = _profile(net, edges, nodes)
    dz = np.diff(z)
    ascent = float(dz[dz > 0].sum())
    descent = float(-dz[dz < 0].sum())

    g = net.grade[edges]
    # steepest 100 m of the smoothed profile; single-edge grades are too noisy to quote
    w = 5
    max_up = float(((z[w:] - z[:-w]) / (w * 20.0) * 100).max()) if len(z) > w else 0.0
    steep_share = float(L[g > MODES[mode]["steep"]].sum() / total)

    keys = [(min(a, b), max(a, b)) for a, b in zip(nodes[:-1], nodes[1:])]
    seen: dict = {}
    overlap_len = 0.0
    for k, l in zip(keys, L):
        if k in seen:
            overlap_len += l
        seen[k] = True
    overlap = overlap_len / total

    r = Route(nodes, edges, total / 1000, ascent, descent, max_up, steep_share, overlap, bearing,
              profile=(d / 1000, z))
    len_err = abs(total - target_m) / target_m
    r.len_err = len_err
    r.score = 3.0 * len_err + 1.6 * overlap + 1.2 * steep_share
    if mode == "climb":
        r.score -= CLIMB_BONUS * min(ascent / (target_m / 1000 * 30), 1.5)
    return r


def _edge_set(r: Route) -> set:
    return {(min(net_a, net_b), max(net_a, net_b)) for net_a, net_b in zip(r.nodes[:-1], r.nodes[1:])}


def _waypoint(net: Network, lon0: float, lat0: float, bearing: float, dist_m: float) -> int:
    dx = dist_m * np.sin(bearing) / (111_320 * np.cos(np.radians(lat0)))
    dy = dist_m * np.cos(bearing) / 110_540
    return net.nearest_node(lon0 + dx, lat0 + dy)


def _straight_m(net: Network, a: int, b: int) -> float:
    k = np.cos(np.radians(net.lat[a]))
    return float(np.hypot((net.lon[a] - net.lon[b]) * k * 111_320, (net.lat[a] - net.lat[b]) * 110_540))


class _Trees:
    """Shortest-path trees out of and into the start, shared by every candidate."""

    def __init__(self, net: Network, cost: np.ndarray, s: int, limit: float):
        M = net.matrix(cost)
        self.s = s
        self.dist_f, self.pred_f = dijkstra(M, directed=True, indices=s,
                                            return_predecessors=True, limit=limit)
        self.dist_r, self.pred_r = dijkstra(M.T.tocsr(), directed=True, indices=s,
                                            return_predecessors=True, limit=limit)

    def out(self, w: int):            # start -> w
        return _path(self.pred_f, self.s, w) if np.isfinite(self.dist_f[w]) else None

    def back(self, w: int):           # w -> start
        if not np.isfinite(self.dist_r[w]):
            return None
        p = _path(self.pred_r, self.s, w)
        return p[::-1] if p else None


def _plan(net, s, lon0, lat0, target_m, theta, alpha, wobble, detour):
    """Two waypoints forming a triangle with the start whose perimeter ~ target."""
    r = target_m / (detour * (2 + 2 * np.sin(alpha / 2)))
    w1 = _waypoint(net, lon0, lat0, theta, r * (1 + wobble))
    w2 = _waypoint(net, lon0, lat0, theta + alpha, r * (1 - wobble))
    if len({s, w1, w2}) < 3:
        return None
    return w1, w2


def _route_via(net, cost, trees, w1, w2, limit2, penalise_back=False, limit3=None):
    leg1 = trees.out(w1)
    if leg1 is None:
        return None
    leg2 = _shortest(net, _penalise(net, cost, _edges_of(net, leg1)), w1, w2, limit2)
    if leg2 is None:
        return None
    if penalise_back:
        c3 = _penalise(net, cost, _edges_of(net, leg1) + _edges_of(net, leg2))
        leg3 = _shortest(net, c3, w2, trees.s, limit3)
    else:
        leg3 = trees.back(w2)
    if leg3 is None:
        return None
    return leg1 + leg2[1:] + leg3[1:]


def generate(net: Network, lon: float, lat: float, length_km: float, mode: str = "balanced",
             n_candidates: int = 36, n_results: int = 3, seed: int | None = None) -> list[Route]:
    rng = np.random.default_rng(seed)
    cost = edge_cost(net, mode)
    s = net.nearest_node(lon, lat)
    lon0, lat0 = net.lon[s], net.lat[s]
    target_m = length_km * 1000

    ls = 1 + CONT_K / 2      # continuity makes every street dearer; the search limits grow with it
    trees = _Trees(net, cost, s, limit=target_m * 1.1 * ls)
    limit2 = target_m * 0.9 * ls
    offset = rng.uniform(0, 2 * np.pi)

    def batch(count, detour, start_i, total):
        out = []
        for i in range(count):
            theta = offset + 2 * np.pi * (start_i + i) / total
            alpha = np.radians(rng.uniform(50, 85)) * rng.choice([-1, 1])
            wobble = rng.uniform(-0.15, 0.15)
            plan = _plan(net, s, lon0, lat0, target_m, theta, alpha, wobble, detour)
            if plan is None:
                continue
            nodes = _route_via(net, cost, trees, *plan, limit2)
            if nodes is None:
                continue
            w1, w2 = plan
            straight = _straight_m(net, s, w1) + _straight_m(net, w1, w2) + _straight_m(net, w2, s)
            out.append((_evaluate(net, nodes, mode, target_m, theta), plan, straight))
        return out

    # pass 1: a few probes to learn how winding Bandung's roads really are
    n_probe = max(8, n_candidates // 3)
    probe = batch(n_probe, 1.35, 0, n_candidates)
    if probe:
        ratios = [r.distance_km * 1000 / st for r, _, st in probe if st > 0]
        detour = float(np.clip(np.median(ratios), 1.15, 2.2)) if ratios else 1.35
    else:
        detour = 1.35
    # pass 2: the rest, with the triangle sized for the measured detour
    rest = batch(n_candidates - n_probe, detour, n_probe, n_candidates)
    found = sorted(probe + rest, key=lambda t: t[0].score)

    # re-route the way home for the best few, this time avoiding the way out
    refined: list[Route] = []
    for r, (w1, w2), _ in found[:8]:
        nodes = _route_via(net, cost, trees, w1, w2, limit2, penalise_back=True, limit3=target_m * 0.7 * ls)
        better = _evaluate(net, nodes, mode, target_m, r.bearing) if nodes else None
        refined.append(better if better is not None and better.score < r.score else r)
    pool = sorted(refined + [t[0] for t in found[8:]], key=lambda r: r.score)
    # a loop far off the asked distance is offered only when nothing closer is left
    pool = [r for r in pool if r.len_err <= LEN_TOLERANCE] + [r for r in pool if r.len_err > LEN_TOLERANCE]

    chosen: list[Route] = []
    sets: list[set] = []
    for r in pool:
        es = _edge_set(r)
        if all(len(es & o) / len(es | o) < 0.45 for o in sets):
            chosen.append(r)
            sets.append(es)
        if len(chosen) == n_results:
            break
    return chosen


# -- presentation ------------------------------------------------------

def _clean(name: str) -> str:
    if not name:
        return "jalan tanpa nama"
    for long, short in (("Jalan ", "Jl. "), ("Gang ", "Gg. ")):
        if name.startswith(long):
            return short + name[len(long):]
    return name


def street_list(net: Network, r: Route, min_m: float = 120.0) -> list[dict]:
    """Ordered road names with distance, merging consecutive edges of the same road."""
    out: list[dict] = []
    for e in r.edges:
        nm = _clean(net.names[e])
        if out and out[-1]["name"] == nm:
            out[-1]["m"] += float(net.length[e])
        else:
            out.append({"name": nm, "m": float(net.length[e])})
    # fold tiny connectors into their neighbour so the list reads like directions;
    # a long unnamed stretch stays visible instead of inflating the previous road
    folded: list[dict] = []
    for item in out:
        if item["m"] < min_m and folded:
            folded[-1]["m"] += item["m"]
        else:
            folded.append(item)
    merged: list[dict] = []
    for item in folded:
        if merged and merged[-1]["name"] == item["name"]:
            merged[-1]["m"] += item["m"]
        else:
            merged.append(item)
    return [{"name": i["name"], "km": round(i["m"] / 1000, 2)} for i in merged]


def to_dict(net: Network, r: Route) -> dict:
    coords = []
    for e in r.edges:
        g = net.geoms[e]
        coords.extend(g[1:].tolist() if coords else g.tolist())
    d, z = r.profile
    return {
        "distance_km": round(r.distance_km, 2),
        "ascent_m": round(r.ascent_m),
        "descent_m": round(r.descent_m),
        "max_up_grade": round(r.max_up_grade, 1),
        "steep_share": round(r.steep_share, 3),
        "overlap": round(r.overlap, 3),
        "coords": [[round(x, 6), round(y, 6)] for x, y in coords],
        "profile": {"km": [round(v, 3) for v in d[::2]], "m": [round(float(v), 1) for v in z[::2]]},
        "streets": street_list(net, r),
    }
