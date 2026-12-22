# Automasi Visual QA — US-22 (`TC0207` – `TC0225`)

Skrip Playwright untuk menguji **Rute, Jarak Jalan, ETA Tiap Rit Dan Tanda Risiko Lewat Jam Tutup** (`#152949` & `#152948`) di staging TMS SPJ (`https://tms-spj.merapi.javan.id`) dengan tampilan visual yang **jelas untuk manusia** saat direkam (Jam.dev maupun rekaman lokal `.webm`).

## Daftar 19 Test Case (Sesuai Sheet `US-22`)
Urutan aman (non-destruktif; setiap perubahan parameter di `/parameter` & pemblokiran tile di `TC0219` selalu dikembalikan otomatis di blok `finally`):

1. **Tahap 1 — Read-Only / Positif (`--stage=readonly`)**:
   - `TC0207` — Membuka & menutup peta rute dari tombol `Lihat Peta` & `Sembunyikan Peta` di kartu armada `E01`
   - `TC0208` — Menampilkan garis rute, penanda gudang (`G`), dan nomor stop customer (`1, 2, ...`) pada peta Leaflet
   - `TC0209` — Menampilkan daftar stop di samping peta berisi urutan, penerima, ETA, jam selesai, & jam kembali ke gudang
   - `TC0210` — Menampilkan tanda peringatan `Berisiko lewat 17:00` pada stop yang melewati jam tutup
   - `TC0211` — Menampilkan jarak total rit pada kartu armada & konsisten dengan tampilan peta
   - `TC0212` — Menampilkan label `Jarak estimasi` bila jarak masih estimasi garis lurus *(ditandai `Blocked` jika staging sudah aktif memakai `Jarak jalan`)*
   - `TC0213` — Menyusun urutan rute dimulai dari semua gudang ambil dulu (`G`) lalu ke customer (`E04` rit 1 multi-gudang)
   - `TC0214` — Menghitung jarak total rit & ETA per stop secara konsisten dan berurutan
   - `TC0215` — Memberi tanda peringatan `Berisiko lewat 17:00` tanpa membatalkan rencana rit & SJ
   - `TC0216` — Menggunakan antarmuka adapter layanan peta agar engine routing dapat diganti (verifikasi output terstruktur di seluruh armada)
   - `TC0217` — Menghitung ETA dengan waktu muat 60 mnt (sekali di gudang pertama) + waktu bongkar 60 mnt per customer + estafet jam rit berikutnya
2. **Tahap 2 — Kasus Gagal / Negatif (`--stage=negative`)**:
   - `TC0218` — Validasi tombol `Lihat Peta` nonaktif (`disabled`) pada armada kosong (`/delivery-planning?tanggal=2026-12-13`)
   - `TC0219` — Validasi pesan `Peta gagal dimuat. Daftar stop tetap bisa dipakai.` & daftar stop tetap tampil saat tile peta diblokir
   - `TC0221` — Validasi jarak garis lurus & tanda `Jarak estimasi` selama engine rute belum diputuskan *(ditandai `Blocked` jika staging sudah aktif memakai `Jarak jalan`)*
   - `TC0222` — Validasi koordinat customer kosong menggunakan proxy titik tengah kota beserta peringatan (`CHANDRA OFFSET` / `D09` & `D07`)
   - `TC0223` — Validasi fallback garis lurus & rencana tetap tersimpan saat layanan peta server-side gagal *(ditandai `Blocked` bila tidak disimulasikan di sisi backend)*
3. **Tahap 3 — Parameter Dispatching (`--stage=param`)**:
   - `TC0225` — Mengubah `Waktu bongkar per customer (menit)` (`60` → `30`) & memverifikasi ETA stop berikutnya dan jam kembali lebih cepat 30 mnt per customer, lalu mengembalikan ke `60`
4. **Tahap 4 — Tanpa Login (`--stage=unauth`)**:
   - `TC0220` — Validasi akses tampilan peta rute & ETA tanpa login ditolak & diarahkan ke `/login`
   - `TC0224` — Validasi akses perhitungan rute & ETA tanpa login (halaman & endpoint ditolak)

## Cara Menjalankan
Buka PowerShell di folder `automate\US-22`:
```powershell
npm install
npx playwright install chromium
```

Lalu jalankan:
```powershell
# Semua TC (19 TC, urutan aman)
node run-us22.mjs --stage=all --auto-login --speed=normal

# Jalankan per tahap
npm run test:readonly   # TC0207–TC0217
npm run test:negative   # TC0218, TC0219, TC0221, TC0222, TC0223
npm run test:param      # TC0225
npm run test:unauth     # TC0220, TC0224

# Jalankan TC tertentu saja
node run-us22.mjs --tc=TC0207,TC0217,TC0219,TC0225 --auto-login

# Rekam video otomatis ke ./videos
node run-us22.mjs --stage=all --auto-login --speed=slow --record
```
