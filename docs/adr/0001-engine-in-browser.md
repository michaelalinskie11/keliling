# 0001. Mesin rute jalan di browser

Diterima, November 2026.

## Masalah

Versi pertama memakai server Python (`server.py`) yang menjalankan `src/loops.py`. Hosting gratis untuk server Python makin sedikit, dan yang ada biasanya tidur kalau sepi, sehingga pengunjung pertama menunggu server menyala. Untuk alat yang dibuka sebentar lalu ditutup, jeda itu cukup untuk membuat orang pergi.

## Keputusan

Mesin rute ditulis ulang dalam JavaScript (`web/engine.js`) dan dijalankan di Web Worker. Situsnya jadi statis: Hugging Face Spaces hanya menyajikan berkas.

## Akibatnya

- Tidak ada server yang perlu dibayar atau dibangunkan. Tiap pengunjung memakai CPU-nya sendiri.
- Titik awal dan rute tidak pernah keluar dari browser.
- Pengunjung mengunduh sekitar 10 MB sekali (graf 7 MB, peta 3 MB). Setelah itu data disimpan di Cache API, dan kunjungan berikutnya tidak mengunduh ulang.
- Ada dua implementasi yang harus tetap sama perilakunya. `tests/js/test_parity.test.js` menjalankan keduanya pada kasus yang sama.
- Di ponsel lama, satu pencarian bisa terasa lambat. Belum diukur di perangkat seperti itu.

`server.py` masih ada untuk pengembangan lokal, situs live tidak memakainya.
