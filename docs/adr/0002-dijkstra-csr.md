# 0002. Dijkstra di atas array CSR

Diterima, November 2026.

## Masalah

Graf Bandung punya 118 ribu simpul dan 275 ribu ruas berarah. Satu permintaan rute mencoba 36 segitiga, dan tiap segitiga butuh jalur termurah antara tiga titik. Pilihannya: Dijkstra biasa, A*, Dijkstra dua arah, atau Contraction Hierarchies (CH).

## Keputusan

Dijkstra dengan binary heap di atas array CSR (`indptr`, `dst`), dengan tiga penghemat:

- Dua pohon penuh dari titik awal (maju dan mundur) dihitung sekali dan dipakai semua kandidat, jadi ruas pertama dan terakhir segitiga tidak perlu dicari ulang.
- Pencarian ruas tengah berhenti begitu tujuannya diambil dari heap.
- Pencarian dibatasi biaya maksimum, supaya tidak menjelajah seluruh kota.

## Kenapa bukan yang lain

- **A\*** hanya mempercepat pencarian satu tujuan. Pohon dari titik awal tetap butuh Dijkstra, dan di situlah sebagian besar pekerjaannya. Untuk ruas tengah, A* memeriksa 2,6–3,5× lebih sedikit simpul (lihat `docs/algorithm-comparison.md`), jadi layak dipasang kalau ruas tengah menjadi hambatan.
- **CH** butuh pra-proses setiap kali data jalan berubah, dan biaya ruas berubah per watak rute (santai, sedang, menanjak), jadi perlu tiga hierarki. Terlalu berat untuk satu kota.
- **Dua arah** belum dicoba di JavaScript. Versi Python-nya tidak konsisten (lihat dokumen perbandingan).

## Akibatnya

Satu permintaan memeriksa sekitar 1,35 juta simpul (median 12 kasus uji). Di laptop pengembangan itu antara 0,2 dan 1,2 detik, tergantung kondisi mesin hari itu. Kalau cakupan diperluas ke banyak kota, keputusan ini perlu dibuka lagi.
