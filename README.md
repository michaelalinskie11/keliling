# Keliling

Perencana rute sepeda loop untuk Bandung dan sekitarnya. Situs langsung: https://huggingface.co/spaces/michaelalinskie/keliling

![Keliling di layar desktop: rute menanjak 36 km dari Simpang Dago, profil ketinggian dengan tanjakan Kat. 2 dan Kat. 4](docs/desktop.png)

Saya sering bersepeda tanpa tujuan, belok sesuka hati, lalu baru sadar sudah jauh dan tidak tahu jalan pulang atau nama jalan yang barusan dilewati. Google Maps menjawab "lewat mana yang paling cepat", padahal di Bandung jalan tercepat sering berarti tanjakan 15% atau jalan raya yang penuh angkot. Alat ini menjawab pertanyaan yang lain: dari titik ini, dengan jarak sekian, mana lingkaran yang enak dikayuh.

Pilih titik awal, jarak, dan watak rute (santai, sedang, menanjak), dan kalau mau, minta lewat jalan yang teduh. Hasilnya tiga lingkaran yang berbeda satu sama lain, lengkap dengan profil ketinggian, kategori tanjakan, komposisi jalan, dan daftar jalan yang dilewati.

## Yang bisa dilakukan

- Tiga rute loop per pencarian, dengan perkiraan waktu, tanjakan, dan arah putaran di peta.
- Profil ketinggian yang bisa dijelajahi: sepeda mengikuti kursor, tombol "Putar rute" menjalankan seluruh rute.
- Tanjakan diberi kategori seperti etape Tour de France (Kat. 4 sampai HC).
- Komposisi tiap rute: berapa persen jalan utama, jalan kecil, dan jalur setapak, juga permukaannya dan berapa persen yang teduh.
- Pilihan "utamakan jalan teduh", untuk siang hari. Dari lima titik uji, porsi teduh rute naik dari 4–27% menjadi 10–48%.
- Rute ke tujuan (A ke B), selain loop: tiga jalur dengan watak, keteduhan, CFD, dan jalan baru yang sama. Jalur kedua dan ketiga paling banyak 1,5 kali lebih panjang dari yang pertama dan tidak lebih dari 60% sama.
- Mode "jalan baru": muat jejak GPX dari Strava, Garmin, atau aplikasi lain, dan rute mengutamakan jalan yang belum pernah Anda lewati. Jejak dicocokkan ke jalan di browser dan hanya disimpan di perangkat. Jalan yang sudah dilewati tampil di peta sebagai garis abu tua.
- Pilihan jam berangkat. Kalau perjalanan jatuh di CFD Dago (Minggu pertama dan ketiga, 06.00 sampai 10.00) atau Braga Beken (setiap Minggu), rute lebih suka lewat jalan yang sedang bebas kendaraan itu.
- Cuaca selama perjalanan dari Open-Meteo: suhu (disesuaikan dengan ketinggian rute), peluang hujan, saran jam berangkat yang lebih kering, dan tawaran rute teduh kalau terasa di atas 31°C. Prakiraan diambil untuk satu titik tetap di tengah Bandung, jadi lokasi pengguna tidak dikirim ke mana pun.
- Tombol "Laporkan jalan": tandai tempat yang salah di peta (jalan buntu, portal, jalan rusak, satu arah, nama salah). Laporan dikirim sebagai catatan publik OpenStreetMap, tanpa akun dan tanpa server sendiri, supaya pemeta di Bandung bisa memperbaikinya. Saran untuk Keliling sendiri dikirim lewat GitHub.
- Petunjuk arah (belok kiri ke Jl. Ciliwung, 0,5 km) dan mode bersepeda: peta mengikuti posisi GPS, menampilkan belokan berikutnya dan jaraknya, memberi tahu kalau keluar rute, bisa bersuara dan bergetar, dan layar dijaga tetap menyala. Tambahkan `?sim` di alamat untuk mencobanya tanpa keluar rumah: posisi digerakkan sendiri dan sekali sengaja melewatkan belokan.
- Tampilan 3D: tombol "3D" di peta menampilkan bukit dan lembah dari data ketinggian yang sama. Kalau diperbesar, kota ikut tergambar: 640 ribu bangunan (rumah beratap genteng, ruko, gedung kantor, dibedakan dari tingginya), pohon, jalan aspal dengan garis putus-putus di tengah untuk jalan dua arah dan panah untuk jalan satu arah. "Putar rute" berubah menjadi mode bersepeda layar penuh seperti game: hitung mundur, kecepatan dan kemiringan di sudut layar, jarak dan ketinggian, peringatan tanjakan di depan, profil rute di bawah, dan kartu hasil di garis finis. Kamera di belakang pesepeda (tiga sudut), 30 kali lebih cepat dari aslinya (bisa 10× atau 100×). Spasi untuk jeda, C untuk kamera, Esc untuk keluar. Bangunannya ada di tempat dan ukuran yang benar, tapi bentuk dan warnanya karangan. Semua data 3D baru diunduh saat tombol ditekan, dan hanya bagian di sekitar kamera.
- Peta tanjakan dan keteduhan seluruh Bandung (`dashboard.html`).
- Titik awal dari klik peta, tanda yang diseret, daftar tempat, atau lokasi GPS.
- Simpan rute di perangkat, salin tautan yang membuka rute yang sama, unduh GPX (dengan ketinggian).
- Jalan tanpa internet setelah kunjungan pertama: aplikasi dan data jalan disimpan di browser, peta Atlas digambar sendiri. Hanya lapisan OpenStreetMap yang butuh koneksi.

![Tampilan ponsel](docs/ponsel.png)

![Mode bersepeda (simulasi)](docs/navigasi.png)

![Putar rute dalam 3D: pesepeda di tanjakan menuju Lembang, dengan rumah dan pohon](docs/3d.png)

## Menjalankan

```
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt

python scripts/01_fetch_network.py     # jalan dari OpenStreetMap (sekali, ~2 menit)
# unduh tile elevasi Copernicus GLO-30 dan FABDEM (S07 dan S08, E107) ke data/ (lihat bawah)
python scripts/02_add_elevation.py     # elevasi dan kemiringan tiap ruas
python scripts/03_build_network.py     # bentuk array yang cepat untuk routing
python scripts/05_basemap.py           # kontur dan lapisan jalan untuk peta
python scripts/07_export_graph.py      # graf untuk mesin di browser
python scripts/08_gzip_data.py         # kompres JSON peta (host statis tidak mengompres)
python scripts/09_terrain_tiles.py     # petak medan untuk tampilan 3D (7 MB, diunduh sebagian saja)
# unduh empat berkas bangunan Microsoft (quadkey 310013002, 003, 020, 021) ke data/msbuildings/ (lihat bawah)
python scripts/10_city3d.py            # bangunan, pohon, marka jalan untuk 3D (11 MB dalam 704 petak)

python -m http.server 8000 --directory web   # http://127.0.0.1:8000
```

Tile elevasi (S07 untuk -7° ke -6°, S08 untuk -8° ke -7°):
`https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_S07_00_E107_00_DEM/Copernicus_DSM_COG_10_S07_00_E107_00_DEM.tif`
`https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_S08_00_E107_00_DEM/Copernicus_DSM_COG_10_S08_00_E107_00_DEM.tif`

Bangunan untuk 3D dari [Microsoft Global ML Building Footprints](https://github.com/microsoft/GlobalMLBuildingFootprints) (ODbL). Daftar berkasnya ada di `https://minedbuildings.z5.web.core.windows.net/global-buildings/dataset-links.csv`; ambil baris Indonesia dengan quadkey 310013002, 310013003, 310013020, dan 310013021 (sekitar 400 MB) dan simpan sebagai `data/msbuildings/<quadkey>.csv.gz`. Data bangunan OpenStreetMap di Bandung lebih sedikit, dan server Overpass umum menolak permintaan sebesar ini.

FABDEM V1-2, tile `S07E107` dan `S08E107`, disimpan sebagai `data/fabdem/S07E107.tif` dan `data/fabdem/S08E107.tif`. Sumber resminya University of Bristol (https://data.bris.ac.uk/data/dataset/s5hqmjcdj8yo2ibzi9b4ew3sn), yang membagikannya per blok 10°. Yang saya pakai adalah salinan per tile di Hugging Face, `pavelzaitsau/fabdem-v12`, berkas `tiles/S10E100-N00E110_FABDEM_V1-2/S07E107_FABDEM_V1-2.tif`.

`scripts/04_make_loop.py` menghasilkan rute dari terminal tanpa antarmuka, berguna untuk menguji.

## Deploy

Situs ini statis: tidak ada server. Mesin rute ada di `web/engine.js` dan berjalan di browser pengunjung lewat Web Worker. Graf jalan dikirim sebagai satu berkas biner terkompresi (`graph.bin.gz`, 4,6 MB; jalan dua arah hanya disimpan sekali), JSON peta dikirim terkompresi (3,2 MB). Satu pencarian memproses sekitar 1,40 juta simpul. Di laptop pengembangan itu antara 0,2 dan 1,2 detik, tergantung kondisi mesin hari itu.

Versi pertama memakai server Python (`server.py`, masih ada untuk pengembangan lokal), tapi hosting gratis untuk server makin jarang dan server tidur saat sepi. Memindahkan mesinnya ke browser membuat situs bisa dihosting gratis di mana saja, tanpa jeda menyala.

```
python scripts/06_stage_space.py    # susun deploy_space/ dan tulis stempel versi (build.js)
# unggah: HfApi().upload_folder('deploy_space', 'michaelalinskie/keliling', repo_type='space')
```

## Dokumen teknis

- [`docs/architecture.md`](docs/architecture.md): alur data, format berkas graf, cara loop dibuat, tes. Mulai dari sini.
- [`docs/adr/`](docs/adr/): tujuh keputusan besar dan alasannya (mesin di browser, Dijkstra, biaya tanjakan, segitiga, format biner, FABDEM dan keteduhan, kesinambungan jalan).
- [`docs/algorithm-comparison.md`](docs/algorithm-comparison.md): Dijkstra dibandingkan A* dan Dijkstra dua arah.

## Tes

Mesin Python (`src/loops.py`) dan JavaScript (`web/engine.js`) dijalankan pada 12 kasus tetap. Pembangkit acak kedua bahasa berbeda, jadi rutenya tidak identik. Yang diuji: jumlah rute sama, jarak dalam 12% dari target, dan naik per km sesuai watak. Benchmark menghitung simpul yang diproses, bukan milidetik, supaya hasilnya tidak bergantung pada mesin.

```
.venv\Scripts\python -m pytest tests/test_graph_bin.py tests/test_parity.py
node --test tests/js/*.test.js
.venv\Scripts\python scripts\benchmark.py
```

## Cara kerjanya

**Data.** Jaringan jalan dari OpenStreetMap lewat `osmnx`, sekitar 118 ribu simpul dan 275 ribu ruas, berarah (jalan satu arah dipatuhi). Elevasi dari FABDEM: Copernicus GLO-30 (30 m) yang pohon dan bangunannya sudah dihapus dengan model terlatih. Kemiringan tiap ruas dihitung dari selisih elevasi kedua ujungnya. Versi sebelumnya memakai Copernicus apa adanya, dan atap rumah membuat jalan datar di tengah kota tampak naik-turun: median kemiringan semua ruas turun dari 1,5% ke 0,6% setelah pindah.

**Keteduhan.** Copernicus membaca puncak pohon dan atap, FABDEM membaca tanah. Selisih keduanya adalah tinggi benda yang berdiri di situ. Tiap ruas disampel setiap 10 m, di tengah jalan dan 15 m ke kiri dan kanannya. Titik yang punya benda setinggi 5 m atau lebih dihitung teduh, dan keteduhan ruas adalah persentase titik teduhnya. Angka 15 m dan 5 m dipilih dengan membandingkan jalan yang saya kenal: Ganesha 84% dan Tamansari 88%, sementara Soekarno-Hatta 10% dan Terusan Jakarta 8%. Ambang yang lebih rendah membuat jalan terbuka ikut terbaca teduh. Pilihan "utamakan jalan teduh" membuat ruas tanpa keteduhan sama sekali tiga kali lebih mahal daripada ruas yang teduh penuh.

**Biaya jalan.** Setiap ruas diberi biaya = panjang × faktor tanjakan × faktor jalan. Tanjakan di atas batas nyaman dihukum secara kuadratik, batasnya berbeda per watak. Faktor jalan gabungan dari: kelas jalan (trunk dan primer paling mahal), permukaan kalau tercatat (tanah dan kerikil, batu), kehalusan (`smoothness`), lalu lintas (banyak lajur, batas kecepatan tinggi di jalan besar), dan jalur sepeda kalau ada. Permukaan hanya tercatat di sekitar 20% ruas, sisanya dianggap sama dengan aspal tapi ditandai "belum diketahui" di antarmuka.

**Membuat lingkaran.** Dua titik acuan disebar di sekitar titik awal sehingga ketiganya membentuk segitiga dengan keliling kira-kira sama dengan jarak yang diminta. Rute dicari lewat tiga ruas: titik awal ke titik 1, titik 1 ke titik 2, titik 2 pulang. Ruas kedua dan ketiga dikenai penalti kalau memakai jalan yang sudah dilewati, supaya tidak balik lewat jalan yang sama. Puluhan segitiga dengan arah dan bentuk berbeda dicoba, lalu dipilih tiga yang terbaik dan cukup berbeda. Kalau dari titik tertentu tidak ada loop santai sama sekali (Lembang di dataran tingginya), yang ditampilkan watak sedang dan itu diberitahukan.

Seberapa berkelok jalan dari titik awal tertentu berbeda-beda, jadi beberapa percobaan pertama dipakai untuk mengukur rasio jarak jalan terhadap garis lurus, lalu ukuran segitiga untuk kandidat berikutnya disesuaikan.

**Kecepatan.** Pohon jalur terpendek dari dan menuju titik awal dihitung sekali dan dipakai semua kandidat, dan pencarian untuk ruas tengah berhenti begitu tujuannya tercapai. Versi pertama menjalankan pencarian penuh per kandidat dan butuh 20 detik lebih.

**Tanjakan.** Panjang dikali kemiringan rata-rata, dengan ambang Strava: 8.000 untuk Kat. 4 sampai 80.000 untuk HC. Di bawah 400 m atau 3% tidak dihitung.

**Waktu.** Perkiraan waktu memakai pesepeda rekaan: sekitar 26 km/jam di datar, melambat di tanjakan, dan dibatasi 46 km/jam di turunan. Ini placeholder sampai ada model dari rekaman sendiri.

**Offline.** `sw.js` menyimpan aplikasinya, `store.js` menyimpan data jalan di Cache API. Versi data dicatat terpisah dari versi aplikasi, jadi deploy yang hanya mengubah kode tidak membuat pengunjung mengunduh ulang 10 MB.

**Tampilan.** Peta digambar sendiri dari data di atas (kontur 25 m dari DEM, jalan per kelas), bukan tile pihak ketiga. Warnanya diambil dari peloton: kuning jersey, aspal, putih marka, dan merah polkadot jersey raja tanjakan. Huruf tunggal, Archivo. Sepeda dan pesepedanya digambar tangan dalam SVG (`web/bike.js`), lututnya mengikuti pedal lewat IK dua tulang. Versi pertama berwarna krem dengan huruf serif dan aksen merah; itu ternyata persis tampilan bawaan desain buatan AI, jadi dibuang.

## Keterbatasan

- FABDEM menghapus pohon dan bangunan dengan model statistik, bukan pengukuran, dan resolusinya tetap 30 m. Kemiringan di gang sempit bisa meleset beberapa persen. Profil dihaluskan sekitar 140 m, dan angka "tertinggi" adalah 100 m terjal yang sudah dihaluskan, bukan satu ruas.
- Keteduhan adalah taksiran dari satelit, belum dicocokkan dengan pengamatan di jalan. Beberapa jalan yang saya tahu rindang terbaca rendah (Diponegoro 29%, RE Martadinata 18%), mungkin karena jalannya lebar sehingga pohonnya lebih dari 15 m dari garis tengah. Jalan layang bisa terbaca teduh kalau FABDEM menghapusnya sebagai bangunan. Bayangan juga tidak dihitung menurut jam: jalan di sisi barat gedung tinggi teduh di pagi hari, bukan sore.
- Pohon rindang di Bandung kebanyakan ada di bukit utara, jadi rute teduh cenderung lebih menanjak (dari Gedung Sate, watak sedang 25 km: naik 162 m menjadi 385 m).
- Cakupan berhenti di -7,10° (Banjaran dan Soreang masuk; Ciwidey dan Pangalengan tidak) dan di Cimahi sebelah barat. Rute dari titik dekat batas bisa lebih pendek dari yang diminta.
- Nama jalan mengikuti OpenStreetMap. Banyak jalan di perbukitan tidak bernama di sana; di daftar "Dilewati" ia diberi jenisnya (jalan kecil, jalan tanah, jalur setapak).
- Bobot jalan adalah penilaian saya, belum diukur. Belum ada data lalu lintas nyata dan kualitas permukaan hanya sebanyak yang dicatat OSM.
- Perkiraan waktu bukan dari data siapa pun.
- Rute belum dibandingkan dengan jejak bersepeda sungguhan, jadi belum ada angka akurasi.
- Petunjuk arah dibuat dari bentuk jalan di OSM. Rute di kota rata-rata berbelok 3,5 kali per km (sebelumnya 4,5 sampai 5). Mesin sekarang lebih suka jalan bernama yang panjang, tapi tidak jalan arteri (ADR 0007). Masih banyak untuk diikuti sambil mengayuh.
- Pencocokan jejak GPX memakai jarak terdekat (20 m) tanpa melihat arah, jadi jalan kecil yang sejajar rapat dengan jalan yang dilewati kadang ikut tertandai. Diuji dengan jejak buatan (gangguan GPS ±5 m): lebih dari 95% jalan yang dilewati tertandai, kurang dari 10% tanda salah. Belum diuji dengan rekaman Strava sungguhan di antara gedung tinggi.
- Jadwal CFD diambil dari berita (Desember 2026) dan ditulis di `web/when.js`. Pemkot sudah beberapa kali menghentikan dan memulai lagi CFD, jadi jadwal itu perlu diperbarui dengan tangan. CFD Buah Batu belum dimasukkan karena ruasnya belum jelas dari sumber yang ada.
- Mode bersepeda baru dicoba sekali di jalan (rute ke Lembang, arahnya benar), selebihnya dengan simulasi. GPS ponsel di antara gedung bisa meleset 20 sampai 50 m, sedangkan batas "keluar rute" adalah 45 m (atau seakurat GPS saat itu, mana yang lebih besar).
- Tile OpenStreetMap untuk pemakaian ringan saja; kalau situsnya ramai, perlu penyedia lain.

## Rencana

- Rekam beberapa perjalanan sendiri (GPX), lalu latih model kecepatan pribadi: berapa kecepatan saya di tanjakan 6%, dan pakai itu untuk memperkirakan waktu tempuh.
- Bandingkan rute dengan jejak nyata dan catat angka kemiripannya, lalu setel bobot jalan dari hasilnya.
- Cocokkan jejak GPS yang melenceng ke jalan sebenarnya (map matching).
- Uji rute dengan pesepeda lain di Bandung dan catat jalan yang salah.

## Struktur

```
scripts/   pengunduhan dan pembuatan data, berurutan 01 sampai 08 (06 menyusun folder deploy)
           parity_fixtures.py (12 kasus test), benchmark.py (benchmark Python)
src/       dem.py (pembaca elevasi), network.py (graf datar dan biaya jalan), loops.py (versi Python),
           graph_bin.py (loader graf dari graph.bin.gz), benchmark_router.py (Dijkstra instrumented)
web/       situs: index.html, style.css, app.js, engine.js (mesin rute dan petunjuk arah), worker.js, nav.js (mode bersepeda), report.js (laporan ke OSM), when.js (jam berangkat, CFD, cuaca), tracks.js (jejak GPX),
           bike.js (sepeda, model kecepatan, pencari tanjakan), store.js dan sw.js (offline),
           dashboard.html (analitik interaktif), vendor/ (maplibre dan font), data/ (kontur, jalan, graf biner)
tests/     test_graph_bin.py (loader), test_parity.py (Python reproducibility),
           js/ (parity + benchmark via node --test), fixtures/parity.json (12 kasus referensi)
docs/      architecture.md, adr/ (7 keputusan teknis), algorithm-comparison.md, benchmark-results.json
server.py  server pengembangan lokal (opsional); situs sendiri tidak membutuhkannya
```

Data jalan © kontributor OpenStreetMap. Elevasi Copernicus DEM GLO-30 © European Union / ESA. FABDEM V1-2 © University of Bristol (Hawker dkk., 2022), lisensi CC BY-NC-SA 4.0, jadi situs ini tidak boleh dipakai untuk keperluan komersial selama memakai data itu. Huruf Archivo (SIL Open Font License). Peta ditampilkan dengan MapLibre GL JS.

## Lisensi

Kode: MIT (lihat `LICENSE`). Data dan huruf mengikuti lisensi masing-masing, lihat catatan di bawah.
