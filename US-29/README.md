# Automasi Visual QA — US-29 (`TC0496` – `TC0511`)

**User Story:** Menyetujui Muatan yang Melewati Acuan Tonase dengan Catatan Alasan  
**ActiveCollab:** https://work.javan.id/projects/850?modal=Task-152983-850  
**Target Staging:** `https://tms-spj.merapi.javan.id/delivery-planning?tanggal=2026-09-09`  
**Total Test Case:** 16 TC (lengkap 1-to-1 dari task `#152983`)

## Cara Menjalankan

```powershell
cd "C:\Users\Dea\OneDrive\Documents\javan cipta solusi\TMS SPJ\automate\US-29"
npm install
npm run test:all
```

Opsi lain:
- `npm run test:readonly` — Tahap 1 Read-Only (`TC0496` – `TC0501`)
- `npm run test:negative` — Tahap 2 Negative (`TC0502` – `TC0506`)
- `npm run test:positive` — Tahap 3 Positive (`TC0507` – `TC0511`)
- `npm run test:slow` — Mode lambat untuk rekaman Jam.dev
- `node run-us29.mjs --tc=TC0496,TC0507 --auto-login --no-pause` — Jalankan TC tertentu

## Daftar Test Case

| Urutan | Case Code | Asal Task | Tahap | Ringkasan |
|---|---|---|---|---|
| 1 | `TC0496` | TC1 (BE) | Read-Only | Daftar armada yang tonasenya melewati acuan tipe untuk satu tanggal |
| 2 | `TC0497` | TC10 (FE) | Read-Only | Panel Persetujuan Tonase berisi tabel: Armada, Tipe, Tonase, Acuan, Selisih, Keputusan |
| 3 | `TC0498` | TC13 (FE) | Read-Only | Jumlah belum diputuskan tampil di Tinjau Rencana |
| 4 | `TC0499` | TC5 (BE) | Read-Only | Tidak ada pilihan naik tipe (K-047) |
| 5 | `TC0500` | TC9 (BE) | Read-Only | Acuan tonase per tipe diambil dari Parameter Dispatching (K-057) |
| 6 | `TC0501` | TC15 (FE) | Read-Only | Tidak ada armada lewat acuan -> teks "Semua muatan dalam acuan tonase" |
| 7 | `TC0502` | TC6 (BE) | Negative | Belum login akses endpoint persetujuan tonase ditolak |
| 8 | `TC0503` | TC14 (FE) | Negative | Belum login buka panel Persetujuan Tonase di UI ditolak |
| 9 | `TC0504` | TC7 (BE) | Negative | Kirim keputusan dengan alasan kosong melalui API ditolak |
| 10 | `TC0505` | TC16 (FE) | Negative | Alasan kosong di UI -> tombol Simpan nonaktif |
| 11 | `TC0506` | TC8 (BE) | Negative | Armada sudah tidak melewati acuan setelah pindah SJ -> persetujuan tidak diperlukan lagi |
| 12 | `TC0507` | TC11 (FE) | Positive | Tombol Setujui/Tolak per baris membuka isian alasan wajib dan simpan di UI |
| 13 | `TC0508` | TC2 (BE) | Positive | Setujui atau Tolak per armada dengan alasan wajib melalui API |
| 14 | `TC0509` | TC12 (FE) | Positive | Setelah keputusan: baris menampilkan keputusan, akun, waktu |
| 15 | `TC0510` | TC3 (BE) | Positive | Tercatat lengkap: akun, waktu, armada, tonase, acuan, keputusan, alasan |
| 16 | `TC0511` | TC4 (BE) | Positive | Ditolak -> armada ditandai perlu penyesuaian (planner memindahkan SJ) |
