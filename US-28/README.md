# TMS SPJ — Visual QA Automation: US-28 (#152982)

Script automasi visual QA berbasis Playwright untuk **US-28 — Mengunci Final Semua Armada Setelah Jam Closing 17.00** (`TC0524` – `TC0537`, 14 Test Case).

## Urutan Eksekusi (Prioritas Wajib)
1. **Read-only (`readonly`)**: `TC0524`, `TC0525`
2. **Negatif (`negative`)**: `TC0526`, `TC0527`, `TC0528`, `TC0529`, `TC0530`, `TC0531`, `TC0532`, `TC0533`
3. **Positif (`positive`)**: `TC0534`, `TC0535`, `TC0536`, `TC0537`

## Cara Menjalankan
```bash
npm run test:all
# atau per tahap:
npm run test:readonly
npm run test:negative
npm run test:positive
# mode headless tanpa jeda ENTER (CI/verifikasi):
node run-us28.mjs --stage=all --auto-login --headless --no-pause
```

## Catatan Staging
- `TC0525` (pratinjau `Lihat Resep`) dan `TC0526` (redirect unauthenticated `/login`) sudah berjalan langsung di staging.
- Test case yang bergantung pada tombol/endpoint `Kunci Final` (`#152967`) otomatis ditandai `BLOCKED` selama `#152967` belum ter-deploy di staging.
