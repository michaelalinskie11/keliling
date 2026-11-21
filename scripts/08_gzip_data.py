"""Gzip the map JSON in web/data.

The static host serves JSON uncompressed, and roads_local.json alone is 6.9 MB.
The page fetches name.json.gz and unpacks it with DecompressionStream; the
plain .json stays next to it so the local dev server works either way.
"""
import gzip
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "web" / "data"

for src in sorted(DATA.glob("*.json")):
    raw = src.read_bytes()
    packed = gzip.compress(raw, compresslevel=9, mtime=0)
    src.with_suffix(".json.gz").write_bytes(packed)
    print(f"{src.name:22} {len(raw) / 1e6:5.2f} MB -> {len(packed) / 1e6:5.2f} MB")
