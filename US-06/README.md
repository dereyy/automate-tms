# Automasi Visual QA — US-06 (`TC0208` – `TC0219`)

Skrip Playwright untuk menguji **Parameter Dispatching** (`/parameter`) di staging TMS SPJ (`https://tms-spj.merapi.javan.id`) dengan tampilan visual yang **jelas untuk manusia** saat direkam (Jam.dev maupun rekaman lokal `.webm`).

## Fitur Visual agar Video Mudah Dipahami
- **Panel Storyboard (HUD)** di sisi kanan layar (area kosong layout PlanoRoute, tidak menutupi form) yang selalu menampilkan:
  - Kode TC & Tag (`POSITIVE` / `NEGATIVE`)
  - Judul & langkah yang sedang berjalan
  - Perbandingan **Sebelum → Sesudah**
  - Badge hasil (`PASSED` / `BLOCKED` / `FAILED`)
- **Spotlight & Label** pada setiap field, pesan validasi merah, notifikasi simpan, baris `Riwayat perubahan`, dan badge `Delivery Planning`.
- **Auto-scroll kembali ke field** setelah klik `Simpan sebagai versi baru` supaya pesan validasi dan nilai field tidak terpotong di atas layar.
- **Menunggu data termuat penuh** pada `Delivery Planning` sebelum lanjut (tidak meninggalkan layar loading kosong).
- **Urutan aman**: Read-Only (`TC0208`) → Validasi Negatif (`TC0214`–`TC0219`, tidak mengubah data) → Input & Simpan (`TC0209`, `TC0211`, `TC0210`, `TC0212`, otomatis dikembalikan ke default `80/50/3/60/60`) → Tanpa Login (`TC0213` di sesi incognito terpisah).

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
   *(Pada run pertama, jika belum login, browser akan berhenti di halaman `/login` sampai kamu login manual sekali; sesi otomatis disimpan ke `auth.json` untuk run berikutnya.)*

    # Atau jalankan dengan tempo lebih pelan / simpan video .webm otomatis
    node run-us06.mjs --stage=all --speed=slow --record

2. **Jalankan per tahap**:
   ```powershell
   npm run test:readonly   # Hanya TC0208 (lihat 5 parameter awal)
   npm run test:negative   # Hanya TC0214-TC0219 (validasi negatif, tanpa ubah data)
   npm run test:positive   # Hanya TC0209, TC0211, TC0210, TC0212 (ubah + restore default)
   npm run test:unauth     # Hanya TC0213 (akses /parameter tanpa login)
   ```

3. **Jalankan TC tertentu saja**:
   ```powershell
   node run-us06.mjs --tc=TC0208
   node run-us06.mjs --tc=TC0209,TC0211
   ```

4. **Atur tempo kecepatan** (`fast`, `normal`, `slow`):
   ```powershell
   node run-us06.mjs --stage=all --speed=slow
   ```

5. **Rekam video otomatis (`.webm`) ke folder `./videos`**:
   ```powershell
   npm run test:record
   ```
