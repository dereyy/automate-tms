# Automasi Visual QA — US-18 (`TC0220` – `TC0227`)

Skrip Playwright untuk menguji **Pembagian Rit Bergilir Antar Armada** (`/delivery-planning?tanggal=2026-09-09` & `/master/kendaraan`) di staging TMS SPJ (`https://tms-spj.merapi.javan.id`) dengan tampilan visual yang **jelas untuk manusia** saat direkam (Jam.dev maupun rekaman lokal `.webm`).

## Fitur Visual agar Video Mudah Dipahami
- **Panel Storyboard (HUD)** di sisi kanan layar (dapat diseret, di-resize, dan di-minimize) yang menampilkan:
  - Kode TC (`TC0220`–`TC0227`) & Tag (`POSITIVE` / `NEGATIVE`)
  - Judul & langkah yang sedang berjalan
  - Ringkasan bukti & perbandingan data aktual
  - Badge hasil (`PASSED` / `FAILED`)
- **Spotlight & Label** pada badge jumlah armada aktif, ringkasan `Total rit`, banner peringatan kuning (`> 54 rit`, `rit ke-4`, `tidak terkejar`), kartu armada (`D01`–`F05`), blok `Rit 1`–`Rit 4`, armada `Nonaktif` (`F06`), serta pemindahan rit (`D10`, `D14`) dan lencana merah `Rit tidak terkejar`.
- **Urutan aman & non-destruktif** (tidak mengubah/menghabiskan data uji):
  1. **Read-Only / Positif** (`TC0220`, `TC0221`, `TC0222`, `TC0223`)
  2. **Kasus Gagal / Negatif** (`TC0225`, `TC0226`, `TC0227`)
  3. **Tanpa Login / Incognito** (`TC0224`)

## Instalasi (Sekali Saja)
Buka PowerShell di folder ini, lalu jalankan:
```powershell
npm install
npx playwright install chromium
```

## Cara Menjalankan
1. **Semua TC (urutan aman)**:
   ```powershell
   npm run test:all
   ```
   *(Pada run pertama, jika belum login, browser akan berhenti di halaman `/login` sampai kamu login manual sekali; sesi otomatis disimpan ke `auth.json` agar run berikutnya bisa pakai `--use-auth`.)*

   ```powershell
   # Jalankan dengan tempo lebih pelan / simpan video .webm otomatis
   node run-us18.mjs --stage=all --speed=slow --record
   ```

2. **Jalankan per tahap**:
   ```powershell
   npm run test:readonly   # Hanya TC0220-TC0223 (lihat data & deterministik)
   npm run test:negative   # Hanya TC0225-TC0227 (rit ke-4, armada nonaktif, tidak terkejar)
   npm run test:unauth     # Hanya TC0224 (akses /delivery-planning tanpa login)
   ```

3. **Jalankan TC tertentu saja**:
   ```powershell
   node run-us18.mjs --tc=TC0220
   node run-us18.mjs --tc=TC0225,TC0226,TC0227
   ```

4. **Atur tempo kecepatan** (`fast`, `normal`, `slow`):
   ```powershell
   node run-us18.mjs --stage=all --speed=slow
   ```

5. **Rekam video otomatis (`.webm`) ke folder `./videos`**:
   ```powershell
   npm run test:record
   ```
