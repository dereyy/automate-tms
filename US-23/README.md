# Automasi Visual Playwright — TMS SPJ US-23 (`TC0272` – `TC0283`)

Pengujian visual untuk Task `#152977` (**Melihat Dashboard Ringkas 27 Armada Beserta Muatan Dan Statusnya**, rujukan `#152959` BE & `#152960` FE) pada staging `https://tms-spj.merapi.javan.id`.

## Urutan Eksekusi Aman
1. **Tahap 1 — Lihat Saja (`--stage=readonly`):** `TC0272` – `TC0276` (tampilan awal Dashboard & 4 ringkasan, rincian kartu armada & per rit, konsistensi total berat rencana, tanda keterisian 80%/50%, kartu Box B01/B02 label Manual).
2. **Tahap 2 — Negatif & Kasus Tepi (`--stage=negative`):** `TC0277` – `TC0280` (akses Dashboard tanpa login dialihkan ke `/login`, tanggal tanpa rencana `2026-09-13`, bar merah >100% di `F05` rit 2, Box B01/B02 tidak dapat diklik).
3. **Tahap 3 — Positif Interaktif (`--stage=positive`):** `TC0281` – `TC0283` (navigasi tanggal kanan atas, hover ikon peringatan di `D01`, klik kartu armada membuka & menyorot armada di Delivery Planning).

## Cara Menjalankan
```powershell
npm run test:all        # Semua 12 TC (auto-login + jeda ENTER untuk Jam.dev)
npm run test:slow       # Tempo pelan untuk rekaman Jam.dev
npm run test:readonly   # Tahap 1 saja
npm run test:negative   # Tahap 2 saja
npm run test:positive   # Tahap 3 saja
npm run test:record     # Rekam .webm otomatis di folder ./videos
```
