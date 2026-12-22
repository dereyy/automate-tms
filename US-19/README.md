# Automasi Visual QA — US-19 (`TC0193` – `TC0206`)

Skrip Playwright untuk menguji **Rit Jauh Dipasangkan Dengan Rit Dekat Pada Armada Yang Sama** (`#152944` & titipan `#152934`) di staging TMS SPJ (`https://tms-spj.merapi.javan.id`) dengan tampilan visual yang **jelas untuk manusia** saat direkam (Jam.dev maupun rekaman lokal `.webm`).

## Daftar 14 Test Case (Sesuai Sheet `US-19`)
Urutan aman (non-destruktif; setiap perubahan parameter di `/parameter` selalu dikembalikan otomatis ke nilai awal di blok `finally`):

1. **Tahap 1 — Read-Only / Positif (`--stage=readonly`)**:
   - `TC0193` — Menghitung jarak rit dari gudang ke customer terjauh dalam rit
   - `TC0194` — Mengklasifikasikan rit jauh (> 40 km) & rit dekat (≤ 40 km) berdasarkan jarak saja
   - `TC0195` — Menyerahkan SJ luar Jabodetabek ke "Perlu keputusan planner" (K-064) tanpa otomatis dihitung rit jauh
   - `TC0196` — Memasangkan armada dengan rit jauh & rit dekat pada unit yang sama tanpa tanda "Rit jauh tanpa pasangan"
   - `TC0197` — Membatasi rit pasangan maksimal 2 customer bila armada memiliki satu rit eceran (batas 3 customer)
   - `TC0198` — Memasangkan dua rit bukan eceran tanpa label "Rit eceran" & tanpa tanda "Pasangan rit eceran"
   - `TC0199` — Memverifikasi susunan rit & tanda pada kasus D01 (Sanusi) dan D05 data 8 September (tanggal kirim 9 Sep)
   - `TC0200` — Membaca wilayah Jabodetabek & luar Jabodetabek dari kata kunci alamat (Titipan `#152934`)
   - `TC0201` — Memverifikasi penanganan 5 SJ luar Jabodetabek tanggal kirim 9 Sep (Titipan `#152934`)
2. **Tahap 2 — Kasus Gagal / Negatif (`--stage=negative`)**:
   - `TC0202` — Validasi customer tanpa koordinat memakai jarak proxy titik tengah kota & menampilkan peringatan
   - `TC0204` — Validasi sisa rit jauh tanpa pasangan ditandai "Rit jauh tanpa pasangan" (ubah `batasJauhKm` → `10`, lalu kembalikan ke `40`)
   - `TC0205` — Validasi kondisi tidak ada susunan rit eceran tetap direncanakan dengan tanda "Pasangan rit eceran" (ubah `batasRitEceran` → `2`, lalu kembalikan ke `3`)
3. **Tahap 3 — Parameter Dispatching (`--stage=param`)**:
   - `TC0206` — Mengambil batas jarak rit jauh dari Parameter Dispatching (ubah `batasJauhKm` `40` → `20`, verifikasi status berubah ke "Rit jauh", lalu kembalikan ke `40`)
4. **Tahap 4 — Tanpa Login (`--stage=unauth`)**:
   - `TC0203` — Validasi akses perencanaan pasangan rit jauh-dekat tanpa login ditolak & diarahkan ke `/login`

## Cara Menjalankan
Buka PowerShell di folder `automate\US-19`:
```powershell
npm install
npx playwright install chromium
```

Lalu jalankan:
```powershell
# Semua TC (14 TC, urutan aman)
node run-us19.mjs --stage=all --auto-login --speed=normal

# Jalankan per tahap
npm run test:readonly   # TC0193–TC0201
npm run test:negative   # TC0202, TC0204, TC0205
npm run test:param      # TC0206
npm run test:unauth     # TC0203

# Jalankan TC tertentu saja
node run-us19.mjs --tc=TC0193,TC0194,TC0206 --auto-login

# Rekam video otomatis ke ./videos
node run-us19.mjs --stage=all --auto-login --speed=slow --record
```
