# Arsitektur Keliling

Catatan untuk yang ingin tahu cara kerjanya tanpa membaca semua kode. Keputusan besar dan alasannya ada di `docs/adr/`.

## Gambaran besar

Keliling tidak punya server. Python hanya dipakai sekali untuk membangun data dari OpenStreetMap dan dua model elevasi (Copernicus dan FABDEM). Hasilnya berkas statis di `web/`, dan mesin rute berjalan di browser pengunjung, di dalam Web Worker.

```mermaid
flowchart LR
    OSM["OpenStreetMap<br/>(Overpass)"] -->|01| GML["bandung_bike.graphml"]
    DEM["Copernicus GLO-30 + FABDEM<br/>tile S07 + S08"] -->|02| GML
    GML -->|03| PKL["network.pkl<br/>(array numpy)"]
    PKL -->|05, 08| GEO["roads_*.json.gz<br/>contours.json.gz"]
    PKL -->|07| BIN["graph.bin.gz<br/>names.json"]
    BIN --> WORKER["worker.js + engine.js"]
    GEO --> MAP["MapLibre"]
    WORKER --> APP["app.js"]
    MAP --> APP
```

Angka di panah adalah nomor skrip di `scripts/`. Skrip 06 menyusun folder deploy untuk Hugging Face.

## Data

- **Jalan.** `osmnx` dengan profil sepeda, kotak 107,53–107,75 BT dan 6,79–7,10 LS. Hasilnya 117.786 simpul dan 274.922 ruas berarah, jadi jalan satu arah dipatuhi.
- **Elevasi.** FABDEM, dua tile yang ditumpuk. `src/dem.py` membaca Copernicus (prediktor 3) dan FABDEM (prediktor 2) tanpa rasterio, karena DLL rasterio diblokir di laptop pengembangan. Kemiringan tiap ruas = selisih elevasi ujung-ujungnya dibagi panjang. Ruas di bawah 25 m dikecilkan kemiringannya, karena DEM 30 m tidak bisa bicara banyak untuk jarak sependek itu.
- **Keteduhan.** Selisih Copernicus (puncak pohon dan atap) dikurangi FABDEM (tanah), disampel tiap 10 m di garis tengah dan 15 m ke kiri dan kanan. Persentase titik dengan benda setinggi 5 m ke atas disimpan sebagai `shade` (0–100) per ruas. Alasannya di `docs/adr/0006-fabdem-and-shade.md`.
- **Faktor jalan** (`src/network.py`). Hasil kali kelas jalan, permukaan, kehalusan, lalu lintas (lajur, batas kecepatan), dan jalur sepeda. Rentangnya 0,8 sampai 5.

## Format `graph.bin.gz`

```
[uint32 panjang header][header JSON, rata 4 byte][array bertipe ...]
```

| Array | Tipe | Isi |
|---|---|---|
Versi 2 (header `"v": 2`):

| Array | Tipe | Isi |
|---|---|---|
| `lon`, `lat`, `elev` | f32 | per simpul |
| `indptr` | i32 | indeks CSR, n+1 |
| `dst` | i32 | simpul tujuan per ruas |
| `own` | u8 | 1 kalau ruas menyimpan datanya sendiri, 0 kalau ia cerminan ruas kebalikannya |
| `length`, `grade`, `road` | f32 | per ruas `own`: meter, persen, faktor jalan |
| `cls`, `surf` | u8 | per ruas `own`: golongan kelas jalan dan permukaan (0–3) |
| `shade` | u8 | per ruas `own`: persen ruas yang teduh (0–100) |
| `name` | u32 | per ruas `own`: indeks ke `names.json` |
| `geomN` | u16 | per ruas `own`: jumlah titik geometri |
| `geomD` | i16 | per ruas `own`: selisih koordinat (derajat × 1e6) |

Jalan dua arah adalah dua ruas yang saling mencerminkan: panjang, faktor jalan, kelas, permukaan, keteduhan, dan nama sama, kemiringan berlawanan tanda, geometri terbalik. Hanya satu dari pasangan itu yang disimpan, dan pembaca membangun yang lain. Eksporter hanya menandai ruas sebagai cerminan kalau semua nilainya persis sama, jadi tidak ada yang hilang: graf hasil baca versi 2 identik larik demi larik dengan versi 1. 54% ruas disimpan, dan berkasnya turun dari 7,0 ke 4,6 MB. Versi 1 (tanpa `own`, semua ruas disimpan, `geomOff` sebagai pengganti `geomN`) masih bisa dibaca.

Ruas diurutkan menurut simpul asal, lalu tujuan. Karena itu `src` bisa dibangun ulang dari `indptr`, dan ruas kebalikan (`rev`) dicari dengan binary search, jadi keduanya tidak perlu dikirim. Pembacanya ada dua: `Engine.parse` di `web/engine.js` dan `src/graph_bin.py`. Yang kedua membuat Python bisa jalan dari berkas yang sama tanpa mengunduh OSM, dan itulah yang dipakai tes.

## Membuat loop

```
biaya      = panjang × f_tanjakan × faktor_jalan × f_jalan_panjang
f_tanjakan = 1 + hillW × (naik / maxGrade)² + 0,5 × (max(0, turun − 9) / 9)²
f_jalan_panjang = 1 + 3 × 800 / (800 + panjang jalan bernama itu)
```

`f_jalan_panjang` membuat rute tetap di jalan yang sama dan lebih jarang berbelok (lihat ADR 0007).

Jalan yang sedang bebas kendaraan (CFD Dago, Braga Beken) dikirim ke mesin sebagai nama jalan, dan kalau perlu dua nama jalan yang memotongnya sebagai batas (`Engine.openEdges`). Selama perjalanan jatuh di jadwalnya, ruas itu memakai faktor jalan 0,7 tanpa `f_jalan_panjang`, sedikit lebih menarik daripada jalur sepeda. Jadwalnya ada di `web/when.js`, dan tautan bagikan menyimpan huruf jalan yang dipakai (`d`, `b`) supaya rutenya bisa dibuat ulang di hari lain.

1. Pohon Dijkstra maju dan mundur dari titik awal, sekali.
2. 36 segitiga: dua titik acuan, keliling kira-kira sama dengan jarak yang diminta. Sepertiga pertama dipakai untuk mengukur seberapa berkelok jalan di sekitar titik awal, sisanya disesuaikan.
3. Ruas tengah dan jalan pulang memakai penalti empat kali lipat untuk jalan yang sudah dilewati.
4. Skor = 3 × selisih jarak + 1,6 × tumpang tindih + 1,2 × porsi ruas curam (watak menanjak diberi bonus untuk total naik).
5. Delapan terbaik dicari ulang jalan pulangnya, lalu tiga dipilih dengan kemiripan Jaccard di bawah 0,45.

Acak dari seed (`mulberry32` di JS, `numpy.default_rng` di Python), jadi tautan bagikan cukup menyimpan seed.

## Rute ke tujuan

`Engine.routeTo` memakai biaya yang sama dengan loop. Jalur pertama dicari dengan A*; heuristiknya jarak garis lurus kali faktor termurah di graf (faktor jalan terkecil, atau 0,7 kalau ada jalan bebas kendaraan), jadi hasilnya tetap sama persis dengan Dijkstra. Setelah setiap pencarian, ruas di jalur yang ditemukan dikali 1,6, lalu dicari lagi. Hasil dipakai kalau panjangnya paling banyak 1,5 kali jalur pertama dan kemiripan Jaccard-nya dengan setiap jalur yang sudah dipilih di bawah 0,6. Paling banyak 12 pencarian. Ke Lembang jalan naiknya sedikit, jadi batas 1,5 dibutuhkan untuk tetap mendapat tiga pilihan.

Tautan A ke B berbentuk `#a=lat,lon,lat2,lon2,watak,rute[,huruf]`, tanpa seed karena pencariannya tidak acak.

## Jejak sendiri (jalan baru)

Berkas GPX dibaca di browser (`web/tracks.js`), dipecah menjadi titik tiap 10 m, dan disimpan di `localStorage` sebagai mikroderajat Int32 dalam base64 (sekitar 11 karakter per titik, jadi 1.000 km kira-kira 1 MB). Lompatan lebih dari 500 m antara dua titik dibuang, karena itu GPS yang meloncat atau perangkat yang dimatikan.

`Engine.matchTracks` mencocokkan titik ke ruas lewat grid segmen: sel 0,001° (sekitar 110 m), setiap segmen geometri didaftarkan di sel yang tersentuh kotak batasnya. Setiap titik dihitung untuk segmen terdekat dalam 20 m. Ruas dianggap sudah dilewati kalau titik-titiknya menutup setengah panjangnya, jadi menyeberang di persimpangan tidak menandai jalan yang diseberangi. Kedua arah ruas ditandai. Grid dibuat sekali (sekitar 0,4 detik), lalu pencocokan berjalan sekitar 10 mikrodetik per titik.

Dalam mode jalan baru, ruas yang sudah dilewati dikali biaya 2, dan skor rute ditambah `1,5 × porsi jalan lama`. Batas pencarian ikut dikali 2, karena di sekitar rumah hampir semua jalan sudah pernah dilewati.

## Petunjuk arah

`Engine.directions` (hanya di JS) berjalan di sepanjang ruas rute. Di tiap simpul, arah masuk dan keluar diukur dari 25 m geometri terdekat, supaya lekuk kecil di garis OSM tidak terbaca sebagai belokan. Sebuah simpul menjadi langkah kalau ia persimpangan (lebih dari dua jalan bertemu) dan rute tidak sekadar "mengikuti jalan". Mengikuti jalan artinya nama jalan tetap, sudut di bawah 50°, dan tidak ada cabang lain yang lebih lurus. Putar balik selalu menjadi langkah. Dua langkah yang berjarak kurang dari 30 m digabung menurut jumlah sudutnya, jadi menyeberangi jalan berpembatas terbaca sebagai satu belokan.

Sudut: di bawah 25° lurus, 25–50° agak, 50–130° belok, 130–165° tajam, di atasnya putar balik.

Mode bersepeda (`web/nav.js`) memproyeksikan tiap posisi GPS ke garis rute. Pencarian dibatasi 150 m di belakang sampai 800 m di depan posisi terakhir, karena loop bisa melewati jalan yang sama dua kali. Kalau tidak ada yang cukup dekat di jendela itu, pencarian diulang di seluruh rute, untuk pengendara yang bergabung lagi di tempat lain. Keluar rute baru diumumkan setelah dua posisi berturut-turut lebih dari 45 m dari garis, supaya satu bacaan GPS yang meloncat tidak memicu peringatan.

## Tampilan 3D

`scripts/09_terrain_tiles.py` mengubah FABDEM menjadi petak PNG 256 px berformat Terrarium (tinggi + 32768 = R·256 + G + B/256), zoom 9 sampai 12, ditulis ke `web/data/terrain/`. Zoom 12 sudah sekitar 38 m per piksel, jadi lebih rapat tidak menambah detail dari model 30 m. Tinggi dibulatkan ke 1 m supaya berkas lebih kecil (0,5 m: 8,7 MB, 1 m: 7,2 MB). Wilayahnya lebih luas dari batas peta, karena kamera yang miring melihat jauh melewati batas itu dan di luar petak tanah akan jatuh ke ketinggian nol seperti tebing.

`scripts/10_city3d.py` membuat kotanya. Bangunan dari Microsoft Global ML Building Footprints (640 ribu di dalam batas peta). Tinggi diambil dari selisih Copernicus (permukaan, termasuk atap) dan FABDEM (tanah) di titik tengah bangunan, dibatasi 3,5 sampai 45 m, dan paling tinggi 9 m untuk bangunan di bawah 120 m², karena model 30 m ikut menghitung pohon di sebelah rumah kecil. Pohon adalah piksel 30 m yang permukaannya lebih dari 5 m di atas tanah dan tidak berisi titik tengah bangunan, sama dengan cara skor keteduhan dibaca. Hasilnya dipotong per sel 0,01° menjadi `web/data/city/{ix}_{iy}.bin.gz` (704 berkas, 11 MB), formatnya ditulis di kepala skrip. Skrip yang sama menulis `centre.json` (jalan utama dua arah, untuk garis tengah) dan `oneway.json` (untuk panah) dari graf jalan.

`web/relief.js` menambahkan sumber `raster-dem`, bayangan bukit, dan `setTerrain` (dilebihkan 1,3 kali) hanya saat tombol "3D" ditekan. Pada zoom 14,3 ke atas, sel dalam radius sekitar 1,5 km dari tengah layar diunduh dan digambar sebagai `fill-extrusion`: warna atap genteng di bawah 9 m, krem untuk 9 sampai 20 m, abu kebiruan di atasnya; pohon berupa tajuk segi delapan yang melayang mulai 40% tingginya. Jalan diganti warna aspal dan lebarnya dibuat mendekati lebar asli.

Saat "Putar rute" berjalan dalam 3D, kamera meluncur ke belakang pesepeda (gambar dari belakang, kakinya mengayuh) lalu mengikutinya setiap bingkai, menghadap titik 120 m di depan dengan arah yang dihaluskan. Waktu berjalan 30 kali waktu asli menurut model kecepatan (10× dan 100× lewat tombol di sebelahnya). Tinggi titik yang dibidik kamera diisi sendiri dari profil rute: `jumpTo` di MapLibre 4 tidak memperbaruinya, dan medan menjawab 0 sampai petak di bawah pesepeda selesai dimuat, sehingga di tanjakan kamera masuk ke dalam bukit.

Mode bersepeda ada di `web/sim.js`. Halaman disembunyikan dan peta memenuhi layar, lalu angka di layar dibaca dari model kecepatan yang sama dengan kartu rute, jadi kecepatannya milik pesepeda rata-rata, bukan pengukuran. Kamera memakai padding atas agar pesepeda berada di bawah layar dan jalan di depan lebih banyak terlihat; di turunan cepat kamera mundur sedikit. Saat 3D aktif batas zoom naik dari 17 ke 18,2 supaya kamera bisa lebih dekat.

Di laptop pengembangan tanpa kartu grafis (render perangkat lunak) satu bingkai 3D butuh beberapa detik dan petak tidak pernah selesai dimuat; dengan kartu grafis Intel biasa semuanya termuat dalam beberapa detik. Ponsel selalu memakai kartu grafis, tapi kelancarannya belum diukur di ponsel sungguhan.

## Tes

- `tests/test_graph_bin.py`: pembaca Python menghasilkan graf yang sama dengan `network.build()`.
- `tests/test_parity.py` dan `tests/js/test_parity.test.js`: 12 kasus tetap (`tests/fixtures/parity.json`). Karena pembangkit acak di kedua bahasa berbeda, rutenya tidak sama persis. Yang diuji: jumlah rute sama, jarak dalam 12% dari target, dan naik per km sesuai watak.
- `tests/js/test_shade.test.js`: graf membawa data keteduhan, dan pilihan teduh benar-benar menaikkan porsi teduh rute.
- `tests/js/test_routeto.test.js`: rute A ke B mulai dan berakhir di titik yang diminta, berakhir dengan "Tiba di tujuan", dan jalur alternatif berbeda serta tidak lebih dari 1,5 kali lebih panjang.
- `tests/js/test_tracks.test.js`: jejak buatan dengan gangguan GPS cocok ke lebih dari 95% ruas yang dilewati, kurang dari 10% salah tandai, dan rute jalan baru berisi kurang dari 25% jalan lama.
- `tests/js/test_carfree.test.js`: ruas CFD Dago ditemukan dari nama jalannya (sekitar 1,3 km, hanya di Dago), dan rute memakainya lebih banyak saat bebas kendaraan.
- `tests/js/test_directions.test.js`: petunjuk arah berawal di "Berangkat", berakhir di titik awal pada jarak rute, berurutan, dan tidak lebih dari 7 belokan per km.
- `tests/js/test_astar.test.js`: A* dan Dijkstra menghasilkan biaya yang sama, dan A* memeriksa lebih sedikit simpul.
- `tests/js/benchmark.test.js`: menghitung simpul yang diproses per kasus. CI gagal kalau median melewati 1,7 juta (sekarang 1,40 juta). Jumlah simpul dipakai sebagai patokan, bukan milidetik, karena kode yang sama di laptop yang sama tercatat 0,2 detik di satu hari dan 1,2 detik di hari lain.

## Struktur

```
src/       network.py, loops.py, dem.py, graph_bin.py, benchmark_router.py
scripts/   01–08 pipeline data; parity_fixtures.py, benchmark.py, compare_algorithms.py
web/       index.html, app.js, nav.js, report.js, when.js, tracks.js, engine.js, worker.js, bike.js, store.js, sw.js, dashboard.html
tests/     tes Python, tests/js/ untuk node --test, fixtures/
docs/      dokumen ini, adr/, algorithm-comparison.md, hasil benchmark
```
