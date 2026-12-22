# Automasi Visual Playwright — TMS SPJ US-34 (`TC0265` – `TC0271`)

Pengujian visual untuk Task `#152937` (**Ekspor Hasil Planning Excel Dan PDF**, rujukan `#152924`) pada staging `https://tms-spj.merapi.javan.id`.

## Urutan Eksekusi Aman
1. **Tahap 1 — View (`--stage=readonly`):** `TC0265` (tombol Ekspor aktif & pilihan Excel/PDF).
2. **Tahap 2 — Negative (`--stage=negative`):** `TC0266` – `TC0268` (akses tanpa login ditolak, tanggal tanpa rencana tombol nonaktif, tanggal invalid HTTP 400 & simulasi server error 500 menampilkan pesan gagal).
3. **Tahap 3 — Positive Ekspor (`--stage=positive`):** `TC0269` – `TC0271` (unduh `Rencana_2026-09-09.xlsx`, unduh `Rencana_2026-09-09.pdf`, dan verifikasi bebas catatan harga/remarks).

## Cara Menjalankan
```powershell
npm run test:all        # Semua 7 TC (auto-login + jeda ENTER untuk Jam.dev)
npm run test:slow       # Tempo pelan untuk rekaman Jam.dev
npm run test:readonly   # Tahap 1 saja
npm run test:negative   # Tahap 2 saja
npm run test:positive   # Tahap 3 saja
npm run test:record     # Rekam .webm otomatis di folder ./videos
```
