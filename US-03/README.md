# Automasi Visual QA — US-03 (`TC0228` – `TC0244`)

Skrip Playwright untuk menguji **Pull Master Customer, Alamat Kirim, dan Ekspedisi dari NAV** (`#157670` & `#157671`) di staging TMS SPJ (`https://tms-spj.merapi.javan.id`) dengan tampilan visual yang **jelas untuk manusia** saat direkam (Jam.dev maupun rekaman lokal `.webm`).

## Urutan Aman 17 Test Case (Sesuai Sheet `US-03`)
Dijalankan berurutan mulai dari **lihat saja (read-only)** → **kasus negatif** → **positif pull** → **positif input data uji** (dengan *auto-cleanup/restore* di blok `finally` agar data staging tetap bersih):

1. **Tahap 1 — Read-Only / Lihat Saja (`--stage=readonly`)**:
   - `TC0231` *(TC4)* — Filter status `Nonaktif` di `/master/pelanggan` (customer diblokir di NAV tampil nonaktif)
   - `TC0238` *(TC11)* — Verifikasi catatan `Pull Customer`, `Pull Alamat Kirim`, dan `Pull Ekspedisi` di `/log-nav` (waktu, pengguna, jumlah)
   - `TC0240` *(TC13)* — Regresi `/delivery-planning?tanggal=2026-09-09` tampil tanpa error & rit tetap terhitung
   - `TC0243` *(TC16)* — Kasus tepi: rincian `datanya kurang` pada Pull Alamat Kirim (`7` duplikat `C000720` dilaporkan; alamat tanpa customer: `tidak ada data`)
   - `TC0244` *(TC17)* — Kasus gagal koneksi NAV: menampilkan `/pengaturan/nav` (*read-only*, tidak diubah) & bukti 889 unit test lulus di komentar `#157670`

2. **Tahap 2 — Kasus Gagal / Negatif (`--stage=negative`)**:
   - `TC0242` *(TC15)* — Pull ganda dari Tab 2 saat Pull pertama di Tab 1 masih berjalan ditolak dengan pesan `Pull customer sedang berjalan`
   - `TC0241` *(TC14)* — Akses `/master/pelanggan`, `/master/ekspedisi`, dan `/log-nav` tanpa login ditolak & dialihkan ke `/login`

3. **Tahap 3 — Positif Pull & Verifikasi Idempoten (`--stage=pull`)**:
   - `TC0228` *(TC1)* — Pull Customer dari NAV di `/master/pelanggan` (ringkasan tampil, jumlah sesuai NAV, tanpa kode ganda)
   - `TC0229` *(TC2)* — Pull Customer ulang segera setelahnya (`0 baru, 0 berubah`, jumlah tetap)
   - `TC0232` *(TC5)* — Pull Alamat Kirim terhubung ke customer pemiliknya & memiliki kode ship-to (`C000005`)
   - `TC0233` *(TC6)* — `CV. Sagitarius Offset Printing`: alamat manual mendapat kode ship-to `BANDENGAN`, koordinat tetap, tanpa duplikat
   - `TC0235` *(TC8)* — Pull Master Ekspedisi di `/master/ekspedisi`: kolom `KODE` tampil & ekspedisi lama terisi kodenya tanpa duplikat
   - `TC0236` *(TC9)* — Ekspedisi `RED EXPRES`: koordinat & alamat tidak hilang setelah Pull dari NAV

4. **Tahap 4 — Positif Input Data Uji & Auto-Cleanup (`--stage=input`)**:
   - `TC0230` *(TC3)* — Mengisi jam buka/tutup & catatan TMS di `CV. Sagitarius Offset Printing`, Pull, verifikasi 4 isian TMS tetap utuh, lalu restore otomatis
   - `TC0234` *(TC7)* — Menambah alamat kirim manual `UJI QC`, Pull, verifikasi tetap ada, lalu nonaktifkan otomatis
   - `TC0237` *(TC10)* — Menambah customer manual `UJI QC`, Pull, verifikasi tidak dihapus, lalu nonaktifkan otomatis
   - `TC0239` *(TC12)* — Impor Excel 1 baris uji `UJI QC`, verifikasi masuk ke Master Customer, lalu bersihkan otomatis

## Cara Menjalankan
Buka PowerShell di folder `automate\US-03`:
```powershell
npm install
npx playwright install chromium
```

Lalu jalankan:
```powershell
# Semua 17 TC (urutan aman: readonly -> negative -> pull -> input)
node run-us03.mjs --stage=all --auto-login --speed=normal

# Jalankan per tahap
npm run test:readonly   # TC0231, TC0238, TC0240, TC0243, TC0244
npm run test:negative   # TC0242, TC0241
npm run test:pull       # TC0228, TC0229, TC0232, TC0233, TC0235, TC0236
npm run test:input      # TC0230, TC0234, TC0237, TC0239

# Jalankan TC tertentu saja
node run-us03.mjs --tc=TC0231,TC0238,TC0242 --auto-login --no-pause

# Rekam video otomatis ke ./videos
node run-us03.mjs --stage=all --auto-login --speed=slow --record
```
