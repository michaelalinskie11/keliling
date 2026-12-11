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

Hampir separuh berkas ternyata salinan: setiap jalan dua arah disimpan dua kali, termasuk geometrinya. Format 2 menyimpan satu ruas dari setiap pasangan yang saling mencerminkan dan membangun yang lain saat dibaca (lihat `docs/architecture.md`). Berkas turun dari 7,0 ke 4,6 MB, isinya tetap identik larik demi larik. Di jaringan 5 Mbps itu sekitar 4 detik lebih cepat pada kunjungan pertama. Membangun ulang ruas cerminan menambah sekitar 20 ms waktu baca (median tujuh kali baca: 429 ms jadi 452 ms di Node).

Waktu muat di ponsel juga coba diukur dengan simulasi (CPU 4 kali lebih lambat, 5 Mbps), tapi di laptop pengembangan hasilnya berubah dari 30 sampai lebih dari 150 detik untuk berkas yang sama, terutama karena peta digambar tanpa GPU. Angka itu tidak dipakai. Ukuran berkas dan waktu baca di atas adalah yang bisa diukur ulang dengan hasil sama.
