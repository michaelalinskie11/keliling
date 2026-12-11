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
