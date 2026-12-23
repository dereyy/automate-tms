# Visual QA Automation — Filter Tipe Armada di Dashboard (#159194)

Script automasi visual QA berbasis Playwright untuk task **#159194** (*Filter Tipe Armada di Dashboard Menampilkan Kartu Tipe Terpilih*).

## Daftar Test Case (`TC0560` – `TC0568`)
Urutan eksekusi: **Read-only → Negatif → Positif**

| Tahap | Kode TC | Ringkasan |
|---|---|---|
| Read-only | `TC0560` | 7 tombol filter tipe armada urut hierarki + jumlah unit aktif |
| Read-only | `TC0561` | 4 kartu ringkasan Dashboard tetap total 1 tanggal saat filter tipe aktif |
| Negatif | `TC0562` | Belum login buka `/?tanggal=...&tipe=FUSO` → redirect `/login` |
| Negatif | `TC0563` | Tipe 0 unit nonaktif abu-abu & `tipe=TIDAK_DIKENAL` fallback ke `Semua` |
| Negatif | `TC0564` | Tanggal belum direncanakan kosong namun bar filter tipe tetap tampil |
| Positif | `TC0565` | Pilih `Fuso` → hanya kartu Fuso tampil + teks `Menampilkan X dari Y armada` |
| Positif | `TC0566` | Parameter `tipe=FUSO` tersimpan di URL & bertahan saat reload/geser tanggal |
| Positif | `TC0567` | Bagian Box hanya tampil pada `Semua` & `Box`, tersembunyi pada tipe lain |
| Positif | `TC0568` | Klik kartu armada terfilter → buka halaman `/delivery-planning` |

## Cara Menjalankan
```bash
npm install
npm run test:all
```
Opsi lain: `npm run test:readonly`, `npm run test:negative`, `npm run test:positive`, `npm run test:slow`, atau filter TC tertentu `node run-dashboard-filter-tipe.mjs --tc=TC0560,TC0565 --auto-login`.
