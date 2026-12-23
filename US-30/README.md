# TMS SPJ — Visual QA Automation: US-30 (#152984)

Script automasi visual QA berbasis Playwright untuk **US-30 — Melihat Audit Trail Perubahan Rencana** (`TC0538` – `TC0550`, 13 Test Case).

## Urutan Eksekusi (Prioritas Wajib)
1. **Read-only (`readonly`)**: `TC0538`, `TC0539`, `TC0540`, `TC0541`
2. **Negatif (`negative`)**: `TC0542`, `TC0543`, `TC0544`, `TC0545`, `TC0546`
3. **Positif (`positive`)**: `TC0547`, `TC0548`, `TC0549`, `TC0550`

## Cara Menjalankan
```bash
npm run test:all
# atau per tahap:
npm run test:readonly
npm run test:negative
npm run test:positive
# mode headless tanpa jeda ENTER (CI/verifikasi):
node run-us30.mjs --stage=all --auto-login --headless --no-pause
```

## Catatan Staging
- Jika `/audit-trail` (`#152970/#152971`) belum ter-deploy di staging (`404`), script otomatis menandai TC terkait sebagai `BLOCKED` dan tidak mengubah nilai `/parameter` agar data staging tetap bersih. Setelah `#152970/#152971` ter-deploy, `TC0549` akan mengubah parameter sementara, memverifikasi Audit Trail, lalu mengembalikan ke nilai semula secara otomatis.
