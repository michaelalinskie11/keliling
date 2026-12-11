# 0007. Biaya kesinambungan jalan, supaya rute tidak berbelok terus

Diterima, Desember 2026.

## Masalah

Setelah petunjuk arah dibuat, ketahuan bahwa rute di kota rata-rata berbelok 4,5 sampai 5 kali per km. Rute 15 km dari Gedung Sate punya 70 belokan. Mesin memilih jalan termurah per ruas, dan di Bandung itu sering berarti memotong lewat gang: sedikit lebih pendek, tapi setiap 200 m harus belok. Di peta tidak terasa. Waktu bersepeda sambil mengikuti petunjuk, itu melelahkan.

## Yang dicoba

1. Jumlah belokan per km dimasukkan ke skor rute. Hasilnya hanya turun sekitar 5%, karena semua kandidat sama-sama berkelok; skor hanya bisa memilih di antara mereka.
2. Pencarian yang benar-benar menghitung belokan (Dijkstra per ruas, bukan per simpul). Ini cara yang tepat, tapi pohon pencarian jadi kira-kira dua kali lebih besar, dan kedua mesin (JS dan Python) harus ditulis ulang. Ditunda.
3. Biaya kesinambungan: ruas di jalan bernama yang panjang lebih murah daripada ruas di gang pendek atau jalan tanpa nama.

## Keputusan

Pilihan 3. Untuk setiap ruas:

```
panjang_jalan = jumlah panjang semua ruas dengan nama yang sama (ruas tanpa nama: panjangnya sendiri)
biaya        ×= 1 + K × L / (L + panjang_jalan)        K = 3, L = 800 m
```

Jalan arteri (trunk dan primary) dihitung seolah panjangnya L. Tanpa pengecualian itu, nama jalan arteri yang panjang membuatnya paling murah, dan rute pindah ke Ahmad Yani, Buah Batu, dan Soekarno-Hatta.

Karena semua biaya naik, batas pencarian ikut dikali `1 + K/2`.

## Hasil

Enam titik awal, tiga watak, dua seed, rute 20 km:

| | belokan per km | meleset rata-rata | porsi jalan arteri |
|---|---|---|---|
| sebelum | 4,5–5,0 | 4% | 9% |
| K = 2, arteri ikut dapat bonus | 2,6–2,8 | 4% | 33% |
| K = 3, arteri dapat bonus kecil (2L) | 3,0–3,2 | 3–4% | 22–29% |
| K = 3, arteri dihitung L (dipakai) | 3,4–3,8 | 4–5% | 11–15% |

Belokan turun sekitar 25%. Varian dengan belokan paling sedikit tidak dipakai, karena rutenya banyak lewat jalan yang ramai angkot dan motor.

## Akibat

- Nama jalan di OSM sekarang ikut menentukan rute. Jalan yang namanya salah ketik atau terpotong di OSM akan terhitung pendek.
- Masih sekitar 3,5 belokan per km. Kalau ternyata masih terlalu banyak di jalan, langkah berikutnya adalah pilihan 2.
