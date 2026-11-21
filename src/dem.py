"""Minimal Copernicus DEM (float32, deflate + floating point predictor) reader.

rasterio and imagecodecs ship DLLs that this machine's Application Control
policy refuses to load, so the predictor decoding is done by hand with numpy.
Format reference: Adobe TIFF Technical Note 3 (floating point predictor).
"""
from __future__ import annotations

import zlib
from pathlib import Path

import numpy as np
import tifffile


def _decode_chunk(raw: bytes, rows: int, width: int) -> np.ndarray:
    buf = np.frombuffer(zlib.decompress(raw), dtype=np.uint8).reshape(rows, width * 4)
    # undo byte-wise horizontal differencing
    buf = np.cumsum(buf, axis=1, dtype=np.uint8)
    # bytes are stored as 4 planes (MSB first); interleave back to big-endian floats
    planes = buf.reshape(rows, 4, width)
    inter = np.ascontiguousarray(planes.transpose(0, 2, 1)).reshape(rows, width * 4)
    return inter.view(">f4").reshape(rows, width).astype(np.float32)


class DEM:
    def __init__(self, path: str | Path):
        with tifffile.TiffFile(path) as tf:
            page = tf.pages[0]
            assert page.compression == 8 and page.predictor == 3, "unexpected DEM encoding"
            self.height, self.width = page.shape
            sx, sy, _ = page.tags["ModelPixelScaleTag"].value
            _, _, _, self.lon0, self.lat0, _ = page.tags["ModelTiepointTag"].value
            self.dx, self.dy = sx, sy
            data = np.empty((self.height, self.width), dtype=np.float32)
            fh = tf.filehandle
            if page.is_tiled:
                th, tw = page.tilelength, page.tilewidth
                per_row = (self.width + tw - 1) // tw
                for i, (off, n) in enumerate(zip(page.dataoffsets, page.databytecounts)):
                    fh.seek(off)
                    tile = _decode_chunk(fh.read(n), th, tw)
                    r, c = divmod(i, per_row)
                    r0, c0 = r * th, c * tw
                    h = min(th, self.height - r0)
                    w = min(tw, self.width - c0)
                    data[r0:r0 + h, c0:c0 + w] = tile[:h, :w]
            else:
                rps = page.rowsperstrip
                for i, (off, n) in enumerate(zip(page.dataoffsets, page.databytecounts)):
                    fh.seek(off)
                    r0 = i * rps
                    h = min(rps, self.height - r0)
                    data[r0:r0 + h] = _decode_chunk(fh.read(n), h, self.width)
        self.data = data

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
