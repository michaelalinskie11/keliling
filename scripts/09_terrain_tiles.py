"""Terrain tiles for the 3D view: FABDEM resampled to web-mercator PNG tiles in the
Terrarium encoding (elevation + 32768 = R*256 + G + B/256), which MapLibre reads as a
raster-dem source.

The area is wider than the map's maxBounds because a tilted camera sees far past
the edge; where there is no tile the ground would drop to sea level like a cliff.
Zoom stops at 12 (38 m a pixel at the equator, 30 m here): FABDEM has no more detail.
PNG is written by hand (zlib) since Pillow is not installed and one function is enough.
"""
from __future__ import annotations

import math
import struct
import sys
import zlib
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))
from dem import DEM  # noqa: E402

SURFACE = [ROOT / "data" / "dem_S07_E107.tif", ROOT / "data" / "dem_S08_E107.tif"]
GROUND = [ROOT / "data" / "fabdem" / "S07E107.tif", ROOT / "data" / "fabdem" / "S08E107.tif"]
OUT = ROOT / "web" / "data" / "terrain"
AREA = (107.25, -7.40, 107.99, -6.55)   # w, s, e, n
ZOOMS = range(9, 13)
SIZE = 256
STEP = 1.0                               # metres; finer only adds noise to a 30 m model


def tile_range(z):
    w, s, e, n = AREA
    def x(lon): return int((lon + 180) / 360 * 2 ** z)
    def y(lat):
        r = math.radians(lat)
        return int((1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * 2 ** z)
    return range(x(w), x(e) + 1), range(y(n), y(s) + 1)


def pixel_lonlat(z, tx, ty):
    i = (np.arange(SIZE) + 0.5) / SIZE
    lon = (tx + i) / 2 ** z * 360 - 180
    yy = (ty + i) / 2 ** z
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * yy))))
    return np.meshgrid(lon, lat)


def png(rgb: np.ndarray) -> bytes:
    h, w, _ = rgb.shape
    # "Sub" filter on every row: neighbours differ little, so the bytes compress well
    sub = rgb.astype(np.int16)
    sub[:, 1:] -= rgb[:, :-1]
    rows = np.concatenate([np.ones((h, 1), np.uint8), (sub % 256).astype(np.uint8).reshape(h, w * 3)], axis=1)
    def chunk(tag, data): return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows.tobytes(), 9)) + chunk(b"IEND", b""))


def main():
    surface, ground = DEM(*SURFACE), DEM(*GROUND)
    total = n = 0
    for z in ZOOMS:
        xs, ys = tile_range(z)
        for tx in xs:
            for ty in ys:
                lon, lat = pixel_lonlat(z, tx, ty)
                elev = ground.sample(lon.ravel(), lat.ravel())
                bad = elev < -1000
                if bad.any():
                    elev[bad] = surface.sample(lon.ravel()[bad], lat.ravel()[bad])
                v = np.round(elev.reshape(SIZE, SIZE) / STEP) * STEP + 32768
                rgb = np.stack([v // 256, v % 256 // 1, (v % 1) * 256], axis=-1).astype(np.uint8)
                p = OUT / str(z) / str(tx) / f"{ty}.png"
                p.parent.mkdir(parents=True, exist_ok=True)
                data = png(rgb)
                p.write_bytes(data)
                total += len(data); n += 1
        print(f"z{z}: {len(xs) * len(ys)} tiles")
    print(f"{n} tiles, {total / 1e6:.1f} MB -> {OUT}")


if __name__ == "__main__":
    main()
