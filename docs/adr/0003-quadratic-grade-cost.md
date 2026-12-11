# 0003. Tanjakan dihukum secara kuadratik

Diterima, November 2026.

## Masalah

Biaya ruas harus mencerminkan seberapa tidak enak ruas itu dikayuh. Tanjakan 9% jauh lebih berat dari tiga kali tanjakan 3%, jadi hukuman linear (`1 + k × kemiringan`) terlalu lunak untuk tanjakan curam dan terlalu keras untuk yang landai.

## Keputusan

```
biaya       = panjang × faktor_tanjakan × faktor_jalan
f_tanjakan  = 1 + hillW × (naik / maxGrade)² + 0,5 × (max(0, turun − 9) / 9)²
```

Nilai per watak:

| Watak | maxGrade | hillW |
|---|---|---|
| Santai | 4 | 4 |
| Sedang | 6 | 2 |
| Menanjak | 10 | 0,8 |

Turunan di atas 9% juga diberi hukuman kecil, karena turunan curam di jalan kampung Bandung lebih berbahaya daripada menyenangkan.

## Akibatnya

- Rute santai memilih lembah dan sisi bukit yang landai, rute menanjak tidak takut naik.
- Faktor tanjakan tidak pernah di bawah 1. Faktor jalan bisa turun sampai 0,8 (jalur sepeda), jadi heuristik A* perlu dikalikan 0,8 supaya tidak melebihi biaya sebenarnya.
- Semua angka di atas adalah penilaian saya, belum diukur dari data perjalanan. Rencananya disetel dari rekaman GPX sendiri.
