# Automasi Visual Playwright — TMS SPJ US-27 (`TC0388` – `TC0398`)

Pengujian visual untuk Task `#152981` (**Kartu Mobil Box B01 & B02 Manual Tanpa Cek Kapasitas & Tanpa 3D**) pada staging `https://tms-spj.merapi.javan.id`.

## Urutan Eksekusi Aman
1. **Tahap 1 — Lihat Saja (`--stage=readonly`):** `TC0388` – `TC0390` (kartu Box B01 & B02 tampil terpisah berlabel `Manual` di Delivery Planning & Dashboard, tanpa tombol 3D / bar persen kapasitas, dan algoritma tidak mengisi Box otomatis).
2. **Tahap 2 — Negatif & Kasus Tepi (`--stage=negative`):** `TC0391` – `TC0394` (akses tanpa login dialihkan ke `/login`, batal lepas SJ di luar kartu Box, seret SJ belum terpasang ke truk reguler redup/ditolak, dan nonaktifkan B02 di Master Armada menyembunyikan kartu B02 lalu dipulihkan aktif kembali).
3. **Tahap 3 — Positif Interaktif (`--stage=positive`):** `TC0395` – `TC0398` (seret SJ dari daftar belum terpasang ke Box B01 tanpa cek muatan, pindah SJ `SS-26091167` dari `D03` ke `B01` & hitung ulang `D03`, cek tampilan di Dashboard, Resep Digital B01, serta Ekspor Excel & PDF, dan persistensi setelah reload).

## Cara Menjalankan
```powershell
npm run test:all        # Semua 11 TC (auto-login + jeda ENTER untuk Jam.dev)
npm run test:slow       # Tempo pelan untuk rekaman Jam.dev
npm run test:readonly   # Tahap 1 saja
npm run test:negative   # Tahap 2 saja
npm run test:positive   # Tahap 3 saja
npm run test:record     # Rekam .webm otomatis di folder ./videos
```
