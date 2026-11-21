"""Generate loop routes from a start point and dump them as JSON.

    python scripts/04_make_loop.py --km 25 --mode balanced
"""
import argparse
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
import loops  # noqa: E402
import network  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--lat", type=float, default=-6.9025)   # Gedung Sate
ap.add_argument("--lon", type=float, default=107.6188)
ap.add_argument("--km", type=float, default=25)
ap.add_argument("--mode", choices=list(loops.MODES), default="balanced")
ap.add_argument("--n", type=int, default=36)
ap.add_argument("--seed", type=int, default=1)
ap.add_argument("--out", default=str(ROOT / "data" / "out" / "loops.json"))
a = ap.parse_args()

t = time.time()
net = network.load_or_build()
print(f"network loaded in {time.time() - t:.1f}s")

t = time.time()
routes = loops.generate(net, a.lon, a.lat, a.km, a.mode, a.n, seed=a.seed)
print(f"{len(routes)} routes in {time.time() - t:.1f}s")

out = []
for i, r in enumerate(routes, 1):
    d = loops.to_dict(net, r)
    out.append(d)
    top = ", ".join(f"{s['name']} ({s['km']})" for s in d["streets"][:6])
    print(f"\n#{i}  {d['distance_km']} km  +{d['ascent_m']} m  max {d['max_up_grade']}%  "
          f"steep {d['steep_share']:.0%}  overlap {d['overlap']:.0%}")
    print(f"    {top} ...")

Path(a.out).parent.mkdir(parents=True, exist_ok=True)
Path(a.out).write_text(json.dumps(out), encoding="utf-8")
print(f"\nsaved -> {a.out}")
