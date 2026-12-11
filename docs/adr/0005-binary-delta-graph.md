# 0005. Graf dikirim sebagai berkas biner

Diterima, November 2026.

## Masalah

Browser butuh graf lengkap: struktur simpul dan ruas, panjang, kemiringan, faktor jalan, nama, dan geometri tiap ruas untuk menggambar rute. GeoJSON hanya membawa geometri tanpa struktur graf, dan JSON berisi ratusan ribu angka lambat di-parse.

## Keputusan

Satu berkas `graph.bin.gz`, ditulis `scripts/07_export_graph.py`:

```
[uint32 panjang header][header JSON, rata 4 byte][array bertipe ...]
```

- Header mencatat nama, tipe, offset, dan jumlah elemen tiap array.
- Geometri disimpan sebagai selisih int16 (derajat × 1e6) dari titik sebelumnya, dimulai dari simpul asal ruas. Selisih kecil dan berulang, jadi gzip bekerja jauh lebih baik.
- `src`, `rev`, dan geometri absolut tidak disimpan. Browser membangunnya ulang dari CSR.
- Nama jalan ada di `names.json` terpisah, karena teks tidak cocok di array bertipe.

## Akibatnya

- 15,6 MB mentah menjadi 7,0 MB setelah gzip level 9. Membuang `src` dan `rev` serta beralih ke int16 delta memangkas berkas dari 7,7 ke 6,1 MB, sebelum cakupan diperluas ke selatan.
- Browser membaca array langsung lewat `DataView`, tanpa parser.
- Formatnya buatan sendiri, jadi ada dua pembaca yang harus sejalan: `engine.js` dan `src/graph_bin.py`. `tests/test_graph_bin.py` memastikan pembaca Python menghasilkan graf yang sama dengan `network.build()`.

## Pembaruan, Desember 2026: format 2

Uji dengan ponsel kelas menengah yang disimulasikan (CPU 4 kali lebih lambat, jaringan 5 Mbps, cache kosong) menunjukkan kunjungan pertama butuh 41,6 detik sebelum rute bisa dicari. Hampir separuh berkas ternyata salinan: setiap jalan dua arah disimpan dua kali, termasuk geometrinya. Format 2 menyimpan satu ruas dari setiap pasangan yang saling mencerminkan dan membangun yang lain saat dibaca (lihat `docs/architecture.md`). Berkas turun dari 7,0 ke 4,6 MB, isinya tetap identik. Unduhan data jalan juga dipindah ke setelah pustaka peta selesai dimuat. Hasilnya, pada simulasi yang sama halaman tampil dalam 1 detik dan rute bisa dicari setelah 12,6 detik.
