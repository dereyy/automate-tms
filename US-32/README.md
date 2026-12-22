# Automasi Visual Playwright — TMS SPJ US-32 (`TC0245` – `TC0256`)

Pengujian visual untuk Task `#152935` (**Mencetak Resep Digital Per Armada Dan Per Rit**, rujukan `#152921` BE & `#152922` FE) pada staging `https://tms-spj.merapi.javan.id`.

## Urutan Eksekusi Aman
1. **Tahap 1 — Lihat Saja (`--stage=readonly`):** `TC0245` – `TC0251` (tombol Lihat Resep, struktur API, isi resep & total kg, kolom Resep Basri, konversi qty palet/roll, cek bebas catatan harga di API & modal).
2. **Tahap 2 — Negatif & Kasus Tepi (`--stage=negative`):** `TC0252` – `TC0255` (akses API & halaman tanpa login, tanggal kosong HTTP 400, barang tanpa isi palet tampil apa adanya, tanggal tanpa SJ).
3. **Tahap 3 — Positif Aksi Cetak PDF (`--stage=positive`):** `TC0256` (unduh PDF satu armada `D01` & unduh semua resep).

## Cara Menjalankan
```powershell
npm run test:all        # Semua 12 TC (auto-login + jeda ENTER untuk Jam.dev)
npm run test:slow       # Tempo pelan untuk rekaman Jam.dev
npm run test:readonly   # Tahap 1 saja
npm run test:negative   # Tahap 2 saja
npm run test:positive   # Tahap 3 saja
npm run test:record     # Rekam .webm otomatis di folder ./videos
```
