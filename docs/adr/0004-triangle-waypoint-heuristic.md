# 0004. Loop dari segitiga dua titik acuan

Diterima, November 2026.

## Masalah

Dari satu titik dan satu jarak, buat lingkaran yang enak dikayuh. Titik awal sama dengan titik akhir, jadi ini bukan soal jalur terpendek. Cara yang dipertimbangkan:

- Jalan acak berbobot sampai kembali ke awal: jaraknya sulit dikendalikan.
- Mencari sirkuit di subgraf: hasilnya bagus tapi rumit dan lambat.
- Dua titik acuan yang membentuk segitiga dengan titik awal, lalu jalur termurah antar ketiganya. Ini cara yang sama dengan `round_trip` di GraphHopper.

## Keputusan

Segitiga:

1. Pohon maju dan mundur dari titik awal dihitung sekali.
2. Dua titik acuan diletakkan sehingga keliling segitiga mendekati jarak yang diminta. Arah dan bentuk segitiga diacak dari seed.
3. Rute = awal → acuan 1 → acuan 2 → awal. Ruas kedua dan ketiga dikenai biaya empat kali lipat untuk jalan yang sudah dilewati.
4. Sepertiga kandidat pertama dipakai untuk mengukur seberapa berkelok jalan di sekitar titik itu (jarak jalan dibagi garis lurus). Ukuran segitiga untuk kandidat berikutnya disesuaikan dengan angka itu.
5. Delapan kandidat terbaik dicari ulang jalan pulangnya dengan penalti penuh.
6. Tiga terbaik dipilih dengan syarat kemiripan ruas (Jaccard) di bawah 0,45, supaya ketiganya benar-benar berbeda.

## Akibatnya

- Jarak hasil biasanya dalam 5% dari yang diminta.
- Seed yang sama menghasilkan rute yang sama, dan itulah yang membuat tautan bagikan bekerja.
- Tidak ada jaminan rute terbaik secara global. Kalau semua kandidat gagal (Lembang, watak santai), aplikasi menurunkan watak dan memberi tahu pengguna.
