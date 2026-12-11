# Dijkstra, A*, dan Dijkstra dua arah

Pertanyaannya: kalau pencarian ruas tengah segitiga (satu titik ke satu titik) diganti algoritma lain, berapa banyak pekerjaan yang hilang?

Skrip: `scripts/compare_algorithms.py`. Hasil mentah: `docs/algorithm-experiment.json`. Ketiga algoritma memakai penghitung yang sama (simpul yang diambil dari heap, ruas yang diperbarui). Untuk tiap 12 kasus uji, tujuannya titik sejauh 30% jarak loop ke arah timur, dan batas biaya 60% jarak loop.

## Hasil

Diukur pada graf dengan elevasi Copernicus, sebelum pindah ke FABDEM.

Enam kasus yang tujuannya terjangkau:

| Kasus | Dijkstra | A* | Dua arah |
|---|---:|---:|---:|
| gedung-sate-balanced-25 | 37.094 | 13.939 | 14.960 |
| alun-alun-balanced-25 | 37.569 | 11.049 | 16.294 |
| simpang-dago-climb-30 | 57.606 | 21.885 | 21.718 |
| buah-batu-easy-35 | 60.530 | 23.289 | 24.307 |
| gasibu-easy-15 | 10.108 | 5.108 | 4.933 |
| stasiun-climb-22 | 38.712 | 11.959 | 18.925 |

Angka adalah simpul yang diproses. A* memeriksa 2,0–3,4× lebih sedikit, dua arah 2,0–2,7× lebih sedikit. Waktu tidak saya bandingkan, karena versi Python ini memakai `heapq` dan loop Python biasa. Angka waktunya lebih banyak mengukur Python daripada algoritmanya.

Enam kasus lainnya tidak punya jalan ke tujuan dalam batas biaya, misalnya tujuan di luar cakupan peta atau di kantong jalan satu arah. Di kasus seperti ini A* sama sekali tidak membantu: ia tetap harus menghabiskan semua simpul dalam batas, persis seperti Dijkstra. Dua arah justru paling unggul di sini, karena sisi tujuan sering habis setelah beberapa ratus simpul, dan itu sudah membuktikan tidak ada jalan.

## Heuristik A* yang benar

Biaya ruas = panjang × faktor tanjakan × faktor jalan. Faktor tanjakan tidak pernah di bawah 1, tapi faktor jalan turun sampai 0,8 di jalur sepeda (sekitar 47 ribu ruas). Kalau heuristiknya jarak garis lurus apa adanya, ia bisa melebihi biaya sebenarnya, dan A* bisa melewatkan jalur termurah.

Heuristik yang dipakai: jarak garis lurus × faktor jalan terkecil di graf × 0,999 (cadangan untuk pendekatan bumi datar). Dengan itu, A* dan Dijkstra menghasilkan biaya yang sama persis di setiap kasus yang tujuannya terjangkau (`tests/js/test_astar.test.js`).

Versi awal dokumen ini menyalahkan faktor turunan sebagai penyebabnya. Itu keliru: turunan hanya menambah biaya.

## Kesimpulan

- Untuk pohon dari titik awal, tetap Dijkstra: A* dan dua arah hanya berguna untuk satu tujuan.
- Untuk ruas tengah, A* adalah pengganti termurah: satu fungsi, hasilnya sama persis, dan pekerjaannya turun sekitar tiga kali lipat. Satu permintaan memproses sekitar 1,46 juta simpul, dan 36 pencarian ruas tengah kemungkinan besar penyumbang terbesarnya (belum dipisah dalam pengukuran). Ini kandidat optimasi pertama kalau mesin terasa lambat di ponsel.
- Dua arah menarik untuk kandidat yang tidak punya jalan, karena cepat membuktikannya. Belum ada versi JavaScript-nya.
- Contraction Hierarchies tidak dicoba. Biaya berubah per watak rute, jadi butuh tiga hierarki, dan untuk satu kota itu tidak sepadan.
