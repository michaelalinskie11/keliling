# 0006. Elevasi dari FABDEM, keteduhan dari selisih dua model

Diterima, Desember 2026.

## Masalah

Copernicus GLO-30 adalah model permukaan: yang terbaca adalah puncak pohon dan atap rumah, bukan aspal. Di kota, setiap deretan rumah menambah naik-turun palsu pada jalan yang sebenarnya datar. Di sisi lain, justru informasi pohon dan atap itu yang dibutuhkan untuk tahu jalan mana yang teduh.

## Keputusan

Dua model dipakai sekaligus.

- **Elevasi dan kemiringan dari FABDEM** (University of Bristol, V1-2): Copernicus yang pohon dan bangunannya dihapus dengan model terlatih. Kalau FABDEM kosong (nilai -9999), dipakai Copernicus.
- **Keteduhan dari selisih keduanya.** Tiap ruas disampel setiap 10 m, di garis tengah dan 15 m ke kiri dan kanan. Titik dianggap teduh kalau ada benda setinggi 5 m atau lebih di salah satu dari tiga titik itu. Keteduhan ruas adalah persentase titik teduhnya, disimpan di graf sebagai `shade` (u8, 0–100).
- **Pilihan "utamakan jalan teduh"** mengalikan biaya ruas dengan `1 + 2 × (1 − teduh)`, menambah `1,5 × (1 − porsi teduh)` ke skor rute, dan melebarkan batas biaya pencarian tiga kali supaya pencarian tidak berhenti sebelum mencapai titik acuan.

Lebar 15 m dan ambang 5 m dipilih dengan mencoba beberapa nilai pada jalan yang saya kenal:

| Lebar, ambang | Ganesha | Tamansari | Diponegoro | Soekarno-Hatta | Terusan Jakarta |
|---|---:|---:|---:|---:|---:|
| 10 m, 5 m | 84% | 85% | 23% | 8% | 6% |
| 15 m, 5 m | 84% | 88% | 29% | 10% | 8% |
| 15 m, 4 m | 86% | 93% | 38% | 27% | 20% |
| 15 m, 3 m | 87% | 98% | 56% | 67% | 49% |

Di bawah 5 m, jalan terbuka seperti Soekarno-Hatta mulai terbaca teduh, jadi selisih kecil itu kemungkinan derau antara kedua model, bukan pohon.

## Akibatnya

- Median kemiringan semua ruas turun dari 1,5% ke 0,6%, dan ruas di atas 8% dari 8,6% ke 6,8%. Jalan kota sekarang tampil sedatar aslinya.
- Tanjakan palsu ternyata menyembunyikan kelemahan watak menanjak: bonus untuk total naik terlalu kecil, sehingga di data yang bersih rute datar sering menang. Bonusnya dinaikkan dari 0,35 ke 0,8. Supaya jarak tidak ikut melenceng, rute yang meleset lebih dari 12% dari jarak yang diminta hanya ditawarkan kalau tidak ada yang lebih dekat.
- Dengan pilihan teduh, porsi teduh rute dari lima titik uji (15 dan 30 km, tiga seed) naik dari 4–27% menjadi 10–48%. Jarak paling jauh meleset sekitar 7%. Karena pohon Bandung kebanyakan ada di bukit utara, rute teduh juga lebih menanjak, dan antarmuka mengatakannya.
- FABDEM berlisensi CC BY-NC-SA 4.0. Selama data ini dipakai, Keliling tidak boleh dijadikan layanan komersial.
- Keteduhan belum dicocokkan dengan pengamatan di jalan. Beberapa boulevard rindang terbaca rendah (Diponegoro 29%), jalan layang bisa terbaca teduh, dan bayangan tidak dihitung menurut jam.

## Yang bisa dicoba nanti

ESA WorldCover (10 m, kelas "tutupan pohon") untuk memeriksa atau menggantikan taksiran pohon, dan arah matahari per jam untuk menghitung bayangan bangunan.
