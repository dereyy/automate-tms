# Automasi Visual Playwright — TMS SPJ US-24 (`TC0345` – `TC0358`)

Pengujian visual untuk Task `#152978` (**Memindahkan SJ Antar Armada Dengan Drag-And-Drop Dan Menghitung Ulang Otomatis**) pada staging `https://tms-spj.merapi.javan.id`.

## Urutan Eksekusi Aman
1. **Tahap 1 — Lihat Saja (`--stage=readonly`):** `TC0345` – `TC0346` (tampilan daftar kartu armada & chip SJ yang dapat diseret, serta pratinjau kartu tujuan redup saat `SS-26091138` diseret tanpa dilepas).
2. **Tahap 2 — Negatif & Kasus Tepi (`--stage=negative`):** `TC0347` – `TC0352` (akses tanpa login dialihkan ke `/login`, batal lepas di luar kartu, tolak pindah ke bak tidak muat `SS-26091285` ke `E01` rit 1, tolak pindah ke armada redup `D07`, gagal saat offline & rollback, serta kondisi dua tab tidak sinkron).
3. **Tahap 3 — Positif Interaktif (`--stage=positive`):** `TC0353` – `TC0358` (pindah `SS-26091302` dari `D01` rit 1 ke `D02` rit 1 beserta indikator memuat, hitung ulang berat/volume/tonase/3D/rute, pembaruan penanda `<80%` / `17.00` / eceran, penanda `dipindah planner` bertahan setelah reload, penanda `Perlu cek fisik` & `Perlu persetujuan`, lalu pemulihan posisi awal agar dapat dijalankan ulang).

## Cara Menjalankan
```powershell
npm run test:all        # Semua 14 TC (auto-login + jeda ENTER untuk Jam.dev)
npm run test:slow       # Tempo pelan untuk rekaman Jam.dev
npm run test:readonly   # Tahap 1 saja
npm run test:negative   # Tahap 2 saja
npm run test:positive   # Tahap 3 saja
npm run test:record     # Rekam .webm otomatis di folder ./videos
```
