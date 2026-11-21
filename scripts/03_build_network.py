"""Flatten the elevation graph into the fast routing structure."""
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import network  # noqa: E402

t = time.time()
net = network.build()
net.save()
print(f"nodes={net.n_nodes:,} edges={len(net.src):,} "
      f"oneway={(net.rev < 0).mean():.1%} built in {time.time() - t:.0f}s")
print(f"saved -> {network.CACHE_PATH}")
