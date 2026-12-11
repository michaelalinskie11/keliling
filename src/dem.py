"""Minimal reader for float32 DEM GeoTIFFs: Copernicus GLO-30 and FABDEM.

rasterio and imagecodecs ship DLLs that this machine's Application Control
policy refuses to load, so the predictor decoding is done by hand with numpy.
Copernicus uses deflate + floating point predictor (3, Adobe TIFF Technical
Note 3); FABDEM V1-2 uses deflate + horizontal differencing (2), which for
32-bit samples is integer differencing on the raw 32-bit words.
"""
from __future__ import annotations

import zlib
from pathlib import Path

import numpy as np
import tifffile


def _decode_chunk(raw: bytes, rows: int, width: int, predictor: int = 3, order: str = "<") -> np.ndarray:
    if predictor == 2:
        words = np.frombuffer(zlib.decompress(raw), dtype=order + "u4").reshape(rows, width)
        words = np.cumsum(words, axis=1, dtype=np.uint32)   # wraps mod 2**32, as the encoder did
        return words.view(np.float32) if order == "<" else words.byteswap().view(np.float32)
    buf = np.frombuffer(zlib.decompress(raw), dtype=np.uint8).reshape(rows, width * 4)
    # undo byte-wise horizontal differencing
    buf = np.cumsum(buf, axis=1, dtype=np.uint8)
    # bytes are stored as 4 planes (MSB first); interleave back to big-endian floats
    planes = buf.reshape(rows, 4, width)
    inter = np.ascontiguousarray(planes.transpose(0, 2, 1)).reshape(rows, width * 4)
    return inter.view(">f4").reshape(rows, width).astype(np.float32)


def _read_tile(path):
    with tifffile.TiffFile(path) as tf:
        page = tf.pages[0]
        assert page.compression == 8 and page.predictor in (2, 3), "unexpected DEM encoding"
        pred, order = page.predictor, tf.byteorder
        height, width = page.shape
        dx, dy, _ = page.tags["ModelPixelScaleTag"].value
        _, _, _, lon0, lat0, _ = page.tags["ModelTiepointTag"].value
        data = np.empty((height, width), dtype=np.float32)
        fh = tf.filehandle
        if page.is_tiled:
            th, tw = page.tilelength, page.tilewidth
            per_row = (width + tw - 1) // tw
            for i, (off, n) in enumerate(zip(page.dataoffsets, page.databytecounts)):
                fh.seek(off)
                tile = _decode_chunk(fh.read(n), th, tw, pred, order)
                r, c = divmod(i, per_row)
                r0, c0 = r * th, c * tw
                h = min(th, height - r0)
                w = min(tw, width - c0)
                data[r0:r0 + h, c0:c0 + w] = tile[:h, :w]
        else:
            rps = page.rowsperstrip
            for i, (off, n) in enumerate(zip(page.dataoffsets, page.databytecounts)):
                fh.seek(off)
                r0 = i * rps
                h = min(rps, height - r0)
                data[r0:r0 + h] = _decode_chunk(fh.read(n), h, width, pred, order)
    return data, lon0, lat0, dx, dy


class DEM:
    """One tile, or several tiles stacked north to south (same longitude, touching edges)."""

    def __init__(self, *paths: str | Path):
        tiles = [_read_tile(p) for p in paths]
        _, self.lon0, self.lat0, self.dx, self.dy = tiles[0]
        for (d, lon0, lat0, dx, dy), (prev, *_rest) in zip(tiles[1:], tiles):
            assert abs(lon0 - self.lon0) < 1e-9 and dx == self.dx, "tiles must share a column"
            assert d.shape[1] == prev.shape[1]
        top = self.lat0
        for d, _, lat0, _, _ in tiles:
            assert abs(lat0 - top) < 1e-6, "tiles must touch"
            top -= d.shape[0] * self.dy
        self.data = np.vstack([t[0] for t in tiles])
        self.height, self.width = self.data.shape

    def sample(self, lon: np.ndarray, lat: np.ndarray) -> np.ndarray:
        """Bilinear elevation in metres at lon/lat arrays."""
        # pixel centres sit half a cell inside the tiepoint
        x = (np.asarray(lon) - self.lon0) / self.dx - 0.5
        y = (self.lat0 - np.asarray(lat)) / self.dy - 0.5
        x = np.clip(x, 0, self.width - 1.001)
        y = np.clip(y, 0, self.height - 1.001)
        x0, y0 = x.astype(int), y.astype(int)
        fx, fy = x - x0, y - y0
        d = self.data
        top = d[y0, x0] * (1 - fx) + d[y0, x0 + 1] * fx
        bot = d[y0 + 1, x0] * (1 - fx) + d[y0 + 1, x0 + 1] * fx
        return top * (1 - fy) + bot * fy
