"""Assemble the folder that gets uploaded to a Hugging Face static Space.

A static Space serves index.html from its root, so the contents of web/ go
straight to the root. The Space needs a README with a YAML header (sdk:
static); it is prepended to the project README here instead of cluttering
the real one.
"""
import hashlib
import shutil
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "deploy_space"

HEADER = """---
title: Keliling
sdk: static
pinned: false
short_description: Perencana rute sepeda loop untuk Bandung
---

"""

if OUT.exists():
    shutil.rmtree(OUT)
shutil.copytree(ROOT / "web", OUT, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
shutil.copytree(ROOT / "docs", OUT / "docs")      # screenshots the README points to
(OUT / "README.md").write_text(HEADER + (ROOT / "README.md").read_text(encoding="utf-8"),
                               encoding="utf-8")

# the page prefers name.json.gz; do not ship the uncompressed twin
for gz in OUT.rglob("*.json.gz"):
    plain = gz.with_suffix("")
    if plain.exists():
        plain.unlink()

# version stamps for the service worker and the data cache: `build` changes every deploy,
# `data` only when a data file changes, so visitors keep their 10 MB of cached roads
h = hashlib.sha1()
for f in sorted((OUT / "data").rglob("*")):
    if f.is_file():
        h.update(f.name.encode())
        h.update(f.read_bytes())
stamp = time.strftime("%Y%m%d%H%M%S")
stamps = f'self.KELILING = {{ build: "{stamp}", data: "{h.hexdigest()[:10]}" }};'
(OUT / "build.js").write_text("/* written by scripts/06_stage_space.py */" + chr(10) + stamps + chr(10), encoding="utf-8")

files = [p for p in OUT.rglob("*") if p.is_file()]
for p in sorted(files):
    if p.stat().st_size > 1_000_000:
        print(f"{p.relative_to(OUT)}  {p.stat().st_size / 1e6:.1f} MB")
print(f"{len(files)} files, {sum(p.stat().st_size for p in files) / 1e6:.1f} MB -> {OUT}")
