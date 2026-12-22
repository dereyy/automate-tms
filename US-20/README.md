# Automasi Visual QA — US-20 (`TC0161` – `TC0170`)

Skrip Playwright untuk menguji **Pemeriksaan Muatan Berdasarkan Volume Dan Luas Lantai, Lalu Tonase** (`/parameter`, `/delivery-planning?tanggal=2026-09-08`, `/delivery-planning?tanggal=2026-09-05`, `/master/barang`, dan `/do-management?tanggal=2026-09-08`) di staging TMS SPJ (`https://tms-spj.merapi.javan.id`) dengan tampilan visual yang **jelas untuk manusia** saat direkam (Jam.dev maupun rekaman lokal `.webm`).

## Fitur Visual agar Video Mudah Dipahami
- **Panel Storyboard (HUD)** di sisi kanan layar (dapat diseret, di-resize, dan di-minimize) yang menampilkan:
  - Kode TC (`TC0161`–`TC0170`) & Tag (`POSITIVE` / `NEGATIVE`)
  - Judul & langkah yang sedang berjalan
  - Ringkasan bukti & perbandingan data aktual
  - Badge hasil (`PASSED` / `FAILED`)
- **Spotlight & Label** pada:
  - 5 acuan tonase resmi SPJ (K-057) di `Parameter Dispatching` (`Fuso 11.000`, `Double Panjang 7.000`, `Double 6.000`, `Engkel Panjang 4.000`, `Engkel 3.500 kg`)
  - Tampilan `Lihat Muatan 3D` (persen volume, ukuran bak, kolom `Tonase terhadap acuan`, serta peringatan kuning)
  - Pencarian dimensi barang `131001A` (`120 × 102 × 5,5 cm`) di `Master Barang`
  - Daftar `Perlu keputusan planner` (`SS-26090904`, `SS-26090863`) & rincian berat/tipe truk di `Daftar SJ`
  - Kartu `F05` (`5 Sep 2026`) bertanda `Perlu persetujuan` (`13.584,61 / 11.000,00 kg` / `123,5%`)
  - Kartu bertanda `Cek fisik` (`D05`, `D09`, `F03`, `F05`) & validasi tidak ada kartu `Box`
  - Validasi input kosong & `0` pada `Tonase Double` di `Parameter Dispatching` (ditolak sistem, nilai tetap `6.000 kg`)
- **Urutan aman & non-destruktif** (tidak mengubah/menghabiskan data uji):
  1. **Read-Only / Lihat Saja (Positif)**: `TC0161`, `TC0162`, `TC0163`, `TC0164`, `TC0166`
  2. **Kasus Gagal / Negatif**: `TC0165`, `TC0167`, `TC0168`, `TC0169`
  3. **Tanpa Login / Sesi Kosong**: `TC0170`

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
   *(Pada run pertama, jika belum login, browser akan berhenti di halaman `/login` sampai kamu login manual sekali — atau tambahkan `--auto-login` untuk login otomatis — lalu sesi otomatis disimpan ke `auth.json` agar run berikutnya bisa pakai `--use-auth`.)*

   ```powershell
   # Jalankan dengan tempo lebih pelan & simpan video .webm otomatis
   node run-us20.mjs --stage=all --speed=slow --record

   # Jalankan otomatis tanpa jeda ENTER (cocok untuk eksekusi cepat)
   node run-us20.mjs --stage=all --auto-login --no-pause
   ```

2. **Jalankan per tahap**:
   ```powershell
   npm run test:readonly   # Hanya TC0161, TC0162, TC0163, TC0164, TC0166 (lihat data saja)
   npm run test:negative   # Hanya TC0165, TC0167, TC0168, TC0169 (kasus gagal & validasi negatif)
   npm run test:unauth     # Hanya TC0170 (akses /delivery-planning tanpa login)
   ```

3. **Jalankan TC tertentu saja**:
   ```powershell
   node run-us20.mjs --tc=TC0161
   node run-us20.mjs --tc=TC0163,TC0166,TC0169
   ```

4. **Atur tempo kecepatan** (`fast`, `normal`, `slow`):
   ```powershell
   node run-us20.mjs --stage=all --speed=slow
   ```

5. **Rekam video otomatis (`.webm`) ke folder `./videos`**:
   ```powershell
   npm run test:record
   ```
