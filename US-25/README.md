# Automasi Visual QA — US-25 (`TC0476` – `TC0495`)

**User Story:** Mengunci Sementara Armada, Membukanya, dan Routing Ulang Satu Armada  
**ActiveCollab:** https://work.javan.id/projects/850?modal=Task-152979-850  
**Target Staging:** `https://tms-spj.merapi.javan.id/delivery-planning?tanggal=2026-09-09`  
**Total Test Case:** 20 TC (18 TC utama + 2 TC titipan `#152908` & `#152950`)

## Cara Menjalankan

```powershell
cd "C:\Users\Dea\OneDrive\Documents\javan cipta solusi\TMS SPJ\automate\US-25"
npm install
npm run test:all
```

Opsi lain:
- `npm run test:readonly` — Tahap 1 Read-Only (`TC0476` – `TC0478`)
- `npm run test:negative` — Tahap 2 Negative (`TC0479` – `TC0485`)
- `npm run test:positive` — Tahap 3 Positive (`TC0486` – `TC0495`)
- `npm run test:slow` — Mode lambat untuk rekaman Jam.dev
- `node run-us25.mjs --tc=TC0476,TC0486 --auto-login --no-pause` — Jalankan TC tertentu

## Daftar Test Case

| Urutan | Case Code | Asal Task | Tahap | Ringkasan |
|---|---|---|---|---|
| 1 | `TC0476` | TC10 (FE) | Read-Only | Header kartu armada berisi tombol Kunci Sementara / Buka Kunci, Routing Ulang, Ganti Tipe |
| 2 | `TC0477` | TC11 (FE) | Read-Only | Chip status lock di kartu (Belum / Sementara) |
| 3 | `TC0478` | TC13 (FE) | Read-Only | Dialog Ganti Tipe menampilkan pilihan tipe/unit <= tipe maksimal SJ |
| 4 | `TC0479` | TC7 (BE) | Negative | Belum login akses endpoint kunci/routing ulang ditolak |
| 5 | `TC0480` | TC14 (FE) | Negative | Belum login buka Delivery Planning ditolak |
| 6 | `TC0481` | TC8 (BE) | Negative | Routing ulang armada Lock Sementara ditolak |
| 7 | `TC0482` | TC9 (BE) | Negative | Ganti tipe di atas tipe maksimal SJ ditolak (K-047) |
| 8 | `TC0483` | TC15 (FE) | Negative | Routing ulang gagal di UI — pesan tampil, kartu tetap semula |
| 9 | `TC0484` | TC18 (BE) | Negative | Pindah SJ ke armada Lock Sementara ditolak ("buka kunci dulu") |
| 10 | `TC0485` | TC19 (FE) | Negative | Seret SJ ke kartu armada Lock Sementara ditolak, SJ kembali |
| 11 | `TC0486` | TC1 (BE) | Positive | Lock Sementara armada dan SJ tidak ikut perencanaan otomatis / tarik ulang |
| 12 | `TC0487` | TC17 | Positive | Ekspor rencana Excel menyertakan kolom status lock (Sementara / Belum dikunci) |
| 13 | `TC0488` | Titipan TC9 `#152908` | Positive | SJ di armada Lock Sementara tidak ikut perencanaan ulang / tarik ulang SJ |
| 14 | `TC0489` | Titipan TC10 `#152950` | Positive | SJ di armada terkunci tidak digabung ulang dengan SJ baru penerima sama |
| 15 | `TC0490` | TC2 (BE) | Positive | Buka Lock Sementara — armada kembali boleh diproses |
| 16 | `TC0491` | TC3 (BE) | Positive | Routing ulang satu armada — armada lain tidak berubah |
| 17 | `TC0492` | TC12 (FE) | Positive | Routing Ulang meminta konfirmasi, selesai -> kartu diperbarui |
| 18 | `TC0493` | TC16 | Positive | Routing ulang satu armada memperbarui tanda isi, rit 17.00, eceran, Perlu cek fisik |
| 19 | `TC0494` | TC4 (BE) | Positive | Routing ulang satu armada disertai ganti tipe armada / unit lain |
| 20 | `TC0495` | TC6 (BE) | Positive | Semua aksi tercatat di audit trail |
