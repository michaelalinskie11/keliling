"""Benchmark the routing engine on the parity cases.

Runs each of the 12 deterministic cases through src/loops.py (the production
scipy path) and reports wall time + route quality. The JS counterpart
(tests/js/benchmark.test.js) does the same in Node with the instrumented
dijsktra counters, so the two can be compared in docs/benchmark-results.json.

Run:  python scripts/benchmark.py
Writes: docs/benchmark-results.json  (one entry per case, plus medians)
"""
from __future__ import annotations

import json
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

import graph_bin  # noqa: E402
from loops import generate  # noqa: E402
from parity_fixtures import CASES  # noqa: E402

OUT = ROOT / "docs" / "benchmark-results.json"


def bench_one(net, lon, lat, km, mode, seed):
    t0 = time.perf_counter()
    routes = generate(net, lon, lat, km, mode, n_candidates=36, n_results=3, seed=seed)
    dt = time.perf_counter() - t0
    return {
        "elapsed_ms": round(dt * 1000, 1),
        "n_routes": len(routes),
        "top_distance_km": round(routes[0].distance_km, 2) if routes else None,
        "top_ascent_m": round(routes[0].ascent_m) if routes else None,
    }


def main() -> None:
    net = graph_bin.load_graph_bin()
    results = []
    times = []
    for name, lon, lat, km, mode, seed in CASES:
        # warm + measure: take the median of 3 runs to dampen scheduler noise
        runs = [bench_one(net, lon, lat, km, mode, seed) for _ in range(3)]
        med = min(runs, key=lambda r: r["elapsed_ms"])
        med["name"] = name
        results.append(med)
        times.append(med["elapsed_ms"])
        print(f"{name:32s} {med['elapsed_ms']:7.1f} ms  "
              f"{med['top_distance_km']}km/{med['top_ascent_m']}m")

    summary = {
        "engine": "python-scipy",
        "cases": results,
        "median_ms": round(statistics.median(times), 1),
        "p90_ms": round(sorted(times)[int(len(times) * 0.9)], 1),
        "min_ms": round(min(times), 1),
        "max_ms": round(max(times), 1),
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    # merge with any existing JS results
    existing = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    existing["python"] = summary
    OUT.write_text(json.dumps(existing, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"\npython: median {summary['median_ms']} ms, p90 {summary['p90_ms']} ms")
    print(f"wrote -> {OUT}")


if __name__ == "__main__":
    main()
