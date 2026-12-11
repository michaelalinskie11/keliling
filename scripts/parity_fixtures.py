"""Generate deterministic parity fixtures for the Python vs JS routing engine.

Twelve cases cover the dimensions that stress the loop generator differently:
flat basin vs highland start, easy/balanced/climb mode, short vs long distance,
and a start near the coverage edge (Cimahi west). Each uses a fixed RNG seed so
the mulberry32 PRNG in engine.js and numpy's default_rng in loops.py... wait,
they are *different* PRNGs, so the candidate triangles differ. Parity therefore
checks that the *results* agree within tolerance (distance, ascent, rank order,
street lists), not that the chosen edges are identical.

That is the right level: both engines implement the same algorithm, but PRNG
divergence means triangle candidates differ. What must hold is that for the same
input the three returned loops are equivalent rides.

Run:  python scripts/parity_fixtures.py
Writes: tests/fixtures/parity.json  (one entry per case with the 3 Python routes)
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

import graph_bin  # noqa: E402
from loops import generate, to_dict  # noqa: E402

OUT = ROOT / "tests" / "fixtures" / "parity.json"

# (name, lon, lat, km, mode, seed)
# seed is passed to both engines so the *input* is identical; PRNG internals
# differ (numpy default_rng vs JS mulberry32), so candidates diverge, which is
# exactly what parity tolerance is for.
CASES = [
    ("gedung-sate-balanced-25", 107.6188, -6.9025, 25, "balanced", 1),
    ("alun-alun-balanced-25",   107.6070, -6.9219, 25, "balanced", 2),
    ("simpang-dago-climb-30",   107.6130, -6.8935, 30, "climb",    3),
    ("lembang-easy-20",         107.6181, -6.8123, 20, "easy",     4),
    ("lembang-climb-40",        107.6181, -6.8123, 40, "climb",    5),
    ("cimahi-edge-balanced-25", 107.5600, -6.8720, 25, "balanced", 6),
    ("buah-batu-easy-35",       107.6330, -6.9480, 35, "easy",     7),
    ("banjaran-balanced-30",    107.5900, -7.0450, 30, "balanced", 8),
    ("dago-short-10",           107.6165, -6.8820, 10, "balanced", 9),
    ("cihampelas-long-60",      107.6040, -6.8960, 60, "balanced", 10),
    ("gasibu-easy-15",          107.6186, -6.8995, 15, "easy",     11),
    ("stasiun-climb-22",        107.6025, -6.9143, 22, "climb",    12),
]


def main() -> None:
    net = graph_bin.load_graph_bin()
    cases = []
    for name, lon, lat, km, mode, seed in CASES:
        routes = generate(net, lon, lat, km, mode, n_candidates=36, n_results=3, seed=seed)
        case = {"name": name, "lon": lon, "lat": lat, "km": km, "mode": mode, "seed": seed}
        case["routes"] = [to_dict(net, r) for r in routes]
        # the summary numbers parity compares (avoid dumping every coord twice)
        case["summary"] = [
            {"distance_km": r.distance_km, "ascent_m": r.ascent_m, "descent_m": r.descent_m,
             "max_up_grade": r.max_up_grade, "steep_share": r.steep_share, "overlap": r.overlap,
             "bearing": r.bearing, "score": r.score}
            for r in routes
        ]
        cases.append(case)
        print(f"{name:32s} -> {len(routes)} routes, "
              f"top {routes[0].distance_km:.1f}km/{routes[0].ascent_m:.0f}m up"
              if routes else f"{name:32s} -> NO ROUTES")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(cases, ensure_ascii=False), encoding="utf-8")
    print(f"\nwrote {len(cases)} cases -> {OUT} ({OUT.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
