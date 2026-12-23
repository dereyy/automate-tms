# TMS SPJ — Visual QA Automation: US-26 (#152980)

Script automasi visual QA berbasis Playwright untuk **US-26 — Mengeluarkan SJ dari Rencana atau Menarik SJ ke Armada Tertentu** (`TC0512` – `TC0523`, 12 Test Case).

## Urutan Eksekusi (Prioritas Wajib)
1. **Read-only (`readonly`)**: `TC0512`, `TC0513`
2. **Negatif (`negative`)**: `TC0514`, `TC0515`, `TC0516`, `TC0517`
3. **Positif (`positive`)**: `TC0518`, `TC0519`, `TC0520`, `TC0521`, `TC0522`, `TC0523`

## Cara Menjalankan
```bash
npm run test:all
# atau per tahap:
npm run test:readonly
npm run test:negative
npm run test:positive
# mode lambat / rekam Jam.dev:
npm run test:slow
# mode headless tanpa jeda ENTER (CI/verifikasi):
node run-us26.mjs --stage=all --auto-login --headless --no-pause
```

## Catatan Staging
- Jika fitur `#152965` (US-26) atau `#152970/#152971` (Audit Trail) belum ter-deploy di `https://tms-spj.merapi.javan.id`, test case terkait otomatis ditandai `BLOCKED` dengan bukti observasi staging yang jelas, sedangkan test case yang sudah live (mis. `TC0514` redirect unauthenticated `/login`) tetap berjalan dan `PASSED`.
