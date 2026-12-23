# Visual QA Automation — Tab Log NAV di Laporan (#159193)

Script automasi visual QA berbasis Playwright untuk task **#159193** (*Tab Log NAV di Laporan dengan Filter Jenis dan Empat Angka Ringkasan*).

## Daftar Test Case (`TC0551` – `TC0559`)
Urutan eksekusi: **Read-only → Negatif → Positif**

| Tahap | Kode TC | Ringkasan |
|---|---|---|
| Read-only | `TC0551` | `/laporan` buka tab bawaan `Log NAV` tanpa angka contoh PoC |
| Read-only | `TC0552` | Menu `Log NAV` hilang dari sidebar & `/log-nav` redirect ke `/laporan?tab=log-nav` |
| Read-only | `TC0553` | 4 angka ringkasan + tabel Log NAV + rincian baris + paginasi 20 |
| Negatif | `TC0554` | Belum login buka `/laporan` & `/log-nav` → redirect `/login` |
| Negatif | `TC0555` | `/laporan?tab=tidak-dikenal` → fallback ke tab bawaan `Log NAV` |
| Negatif | `TC0556` | Filter tanpa hasil → pesan `Tidak ada catatan yang cocok dengan filter.` + tombol Reset |
| Positif | `TC0557` | Pilih filter `Jenis` & `Hasil` → URL berubah, halaman kembali ke 1, tombol Reset muncul |
| Positif | `TC0558` | 4 angka ringkasan pakai 7 hari terakhir tanpa filter tanggal & 3 angka ikut filter aktif |
| Positif | `TC0559` | Klik `Reset` → hapus semua filter aktif, URL bersih, tombol Reset hilang |

## Cara Menjalankan
```bash
npm install
npm run test:all
```
Opsi lain: `npm run test:readonly`, `npm run test:negative`, `npm run test:positive`, `npm run test:slow`, atau filter TC tertentu `node run-laporan-log-nav.mjs --tc=TC0551,TC0557 --auto-login`.
