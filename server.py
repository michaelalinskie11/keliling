"""Tiny dev server: static files from web/ plus /api/loops.

    python server.py            # http://127.0.0.1:8000
"""
import gzip
import json
import mimetypes
import os
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "src"))
import loops  # noqa: E402
import network  # noqa: E402

WEB = ROOT / "web"
BBOX = (107.53, -7.0, 107.75, -6.79)   # west, south, east, north (DEM covers down to -7.0)

print("loading network ...", flush=True)
NET = network.load_or_build()
print(f"ready: {NET.n_nodes:,} nodes", flush=True)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # quiet
        pass

    def _send(self, code: int, body: bytes, ctype: str, gz: bool = False, cache: str = "no-cache"):
        if gz and "gzip" in self.headers.get("Accept-Encoding", ""):
            body = gzip.compress(body, 5)
            self.send_response(code)
            self.send_header("Content-Encoding", "gzip")
        else:
            self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, code: int, obj) -> None:
        self._send(code, json.dumps(obj).encode(), "application/json; charset=utf-8", gz=True)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/api/loops":
            return self.api_loops(parse_qs(u.query))
        rel = "index.html" if u.path in ("", "/") else u.path.lstrip("/")
        f = (WEB / rel).resolve()
        if WEB not in f.parents and f != WEB or not f.is_file():
            return self._send(404, b"not found", "text/plain")
        ctype = mimetypes.guess_type(f.name)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        # map layers only change when the basemap script is re-run: let browsers keep them a day
        cache = "public, max-age=86400" if f.parent.name == "data" else "no-cache"
        self._send(200, f.read_bytes(), ctype, gz=f.suffix in (".json", ".js", ".css", ".html"), cache=cache)

    def api_loops(self, q):
        try:
            lat = float(q["lat"][0])
            lon = float(q["lon"][0])
            km = float(q.get("km", ["25"])[0])
            mode = q.get("mode", ["balanced"])[0]
            seed = int(q["seed"][0]) if "seed" in q else None
        except (KeyError, ValueError):
            return self._json(400, {"error": "lat, lon wajib; km angka"})
        if mode not in loops.MODES or not 5 <= km <= 80:
            return self._json(400, {"error": "mode tidak dikenal atau jarak di luar 5–80 km"})
        w, s, e, n = BBOX
        if not (w <= lon <= e and s <= lat <= n):
            return self._json(400, {"error": "titik awal di luar area Bandung yang didukung"})
        t = time.time()
        routes = loops.generate(NET, lon, lat, km, mode, seed=seed)
        self._json(200, {
            "took": round(time.time() - t, 2),
            "routes": [loops.to_dict(NET, r) for r in routes],
        })


if __name__ == "__main__":
    # locally: 127.0.0.1:8000. In a container set HOST=0.0.0.0 and PORT.
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", 8000))
    print(f"http://{host}:{port}", flush=True)
    ThreadingHTTPServer((host, port), Handler).serve_forever()
