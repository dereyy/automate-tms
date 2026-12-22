# Automasi Visual Playwright — TMS SPJ US-31 (`TC0284` – `TC0294`)

Pengujian visual untuk Task `#152985` (**Melihat Panel Tinjau Rencana Yang Merangkum Semua Peringatan**, rujukan `#152972` BE & `#152973` FE) pada staging `https://tms-spj.merapi.javan.id`.

## Urutan Eksekusi Aman
1. **Tahap 1 — Lihat Saja (`--stage=readonly`):** `TC0284` – `TC0286` (posisi panel Tinjau Rencana di atas daftar kartu armada, 7 jenis peringatan utama, dan 4 jenis peringatan tambahan Checkpoint 3).
2. **Tahap 2 — Negatif & Kasus Tepi (`--stage=negative`):** `TC0287` – `TC0291` (akses tanpa login dialihkan ke `/login`, tanggal tanpa rencana `2026-09-13` menampilkan `"Tidak ada peringatan"`, jenis peringatan berjumlah 0 redup & tidak bisa dibuka, kasus tingkat tanggal total rit > 54 tidak dapat diklik, rujukan armada yang berubah memuat ulang daftar).
3. **Tahap 3 — Positif Interaktif (`--stage=positive`):** `TC0292` – `TC0294` (klik jenis peringatan > 0 membuka daftar armada/SJ, klik item armada `F05` rit 2 menggulir & menyorot kartu armada, klik No SJ di `"SJ tidak terplot"` otomatis membuka kotak tertutup & menyorot baris No SJ).

## Cara Menjalankan
```powershell
npm run test:all        # Semua 11 TC (auto-login + jeda ENTER untuk Jam.dev)
npm run test:slow       # Tempo pelan untuk rekaman Jam.dev
npm run test:readonly   # Tahap 1 saja
npm run test:negative   # Tahap 2 saja
npm run test:positive   # Tahap 3 saja
npm run test:record     # Rekam .webm otomatis di folder ./videos
```
