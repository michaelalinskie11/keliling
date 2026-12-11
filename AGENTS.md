# AGENTS.md — Keliling

Panduan untuk agen/kontributor. Baca sebelum bekerja.

## Menjalankan test

```powershell
# Python: loader round-trip + parity reproducibility
.venv\Scripts\python -m pytest tests/test_graph_bin.py tests/test_parity.py -v

# Node: cross-implementation parity + benchmark (native test runner)
node --test tests/js/*.test.js

# Benchmark lengkap (tulis docs/benchmark-results.json)
.venv\Scripts\python scripts\benchmark.py          # Python side
node --test tests/js/benchmark.test.js             # JS side (merge ke file sama)
```

Test skip otomatis jika `web/data/graph/graph.bin.gz` tidak ada (checkout tanpa file besar). Tidak perlu unduh OSM untuk menjalankan test.

## Regenerasi data

`web/data/graph/graph.bin.gz` + `names.json` sudah di-commit dan cukup untuk test. Untuk membangun ulang dari OSM (saat data jalan berubah):

```powershell
.venv\Scripts\python scripts\01_fetch_network.py     # Overpass, ~2 menit
# unduh tile Copernicus dan FABDEM ke data/ (lihat README)
.venv\Scripts\python scripts\02_add_elevation.py
.venv\Scripts\python scripts\03_build_network.py      # -> data/network.pkl
.venv\Scripts\python scripts\07_export_graph.py       # -> web/data/graph/
```

Setelah itu, regenerasi fixture parity (jika input kasus berubah di `scripts/parity_fixtures.py`):

```powershell
.venv\Scripts\python scripts\parity_fixtures.py       # -> tests/fixtures/parity.json
```

## Update baseline benchmark

`tests/js/benchmark.test.js` gagal kalau median simpul yang diproses melewati `SETTLED_BUDGET` (1,7 juta; sekarang 1,46 juta). Jumlah simpul deterministik untuk seed tetap, jadi tidak bergantung pada kecepatan mesin. Jangan pakai milidetik sebagai ambang: kode yang sama tercatat 0,2 s dan 1,2 s di laptop yang sama pada hari berbeda.

Kalau perubahan mesin memang sengaja menambah pekerjaan, jalankan `node --test tests/js/benchmark.test.js`, lihat `median_settled` di `docs/benchmark-results.json`, lalu naikkan `SETTLED_BUDGET` sekitar 25% di atasnya.

## Struktur (ringkas)

- `src/` — Python: `network.py` (graf), `loops.py` (algoritma), `graph_bin.py` (loader biner), `dem.py`, `benchmark_router.py` (Dijkstra instrumented)
- `web/` — situs: `engine.js` (mesin JS), `app.js` (UI), `dashboard.js`+`dashboard.html` (peta tanjakan), `bike.js`
- `tests/` — Python (`test_graph_bin`, `test_parity`) + JS (`tests/js/`), fixture di `tests/fixtures/`
- `docs/` — `architecture.md`, `adr/`, `algorithm-comparison.md`, `benchmark-results.json`
- `scripts/` — pipeline data 01–08 + `parity_fixtures.py`, `benchmark.py`, `compare_algorithms.py`

Detail lengkap: `docs/architecture.md`.

## Konvensi

- Bahasa kode: Inggris (komentar) untuk kode lama, konsisten. UI/dashboard: Indonesia (sesuai situs).
- Tanpa framework JS: plain JS + MapLibre + Canvas. `node --test` native, tanpa package.json untuk test.
- Lazy senior: stdlib/native first, shortest diff, no unrequested abstractions.
- Test parity Python↔JS: PRNG berbeda, jadi bandingkan intent (jarak dalam band target, mode terpenuhi), bukan edge identik.
