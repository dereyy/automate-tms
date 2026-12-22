# Automasi Visual Playwright — TMS SPJ US-33 (`TC0257` – `TC0264`)

Pengujian visual untuk Task `#152936` (**Konversi Qty Resep Palet Dan Eceran**, rujukan `#152923` BE) pada staging `https://tms-spj.merapi.javan.id`.

## Urutan Eksekusi Aman
1. **Tahap 1 — View / Positive (`--stage=readonly`):** `TC0257` – `TC0261` (bagian bulat palet + sisa eceran, contoh 14/10, qty/eceran desimal, roll tetap kg, isi per palet desimal tidak dibulatkan).
2. **Tahap 2 — Negative / Kasus Tepi (`--stage=negative`):** `TC0262` – `TC0264` (endpoint resep tanpa login ditolak, isi per palet kosong tampil apa adanya, qty < isi per palet -> 0 palet + eceran).

## Cara Menjalankan
```powershell
npm run test:all        # Semua 8 TC (auto-login + jeda ENTER untuk Jam.dev)
npm run test:slow       # Tempo pelan untuk rekaman Jam.dev
npm run test:readonly   # Tahap 1 saja
npm run test:negative   # Tahap 2 saja
npm run test:record     # Rekam .webm otomatis di folder ./videos
```
