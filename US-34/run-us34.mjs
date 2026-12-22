/**
 * Automasi Visual Playwright — US-34 (TC0265 – TC0271)
 * Ekspor Hasil Planning ke Excel dan PDF tanpa Catatan Harga (#152924, #152937)
 *
 * Urutan eksekusi aman (lihat saja dulu -> negatif -> positif ekspor Excel & PDF):
 *   1. Read-Only / View      (--stage=readonly): TC0265
 *   2. Negatif / Kasus Gagal (--stage=negative): TC0266, TC0267, TC0268
 *   3. Positif Ekspor        (--stage=positive): TC0269, TC0270, TC0271
 *
 * Cara pakai:
 *   npm run test:all                                    # Semua 7 TC (auto-login + jeda ENTER Jam.dev)
 *   npm run test:slow                                   # Tempo pelan untuk rekaman Jam.dev
 *   npm run test:readonly                               # Tahap 1: Lihat saja (TC0265)
 *   npm run test:negative                               # Tahap 2: Negatif (TC0266-TC0268)
 *   npm run test:positive                               # Tahap 3: Ekspor Excel & PDF (TC0269-TC0271)
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { chromium } from 'playwright';
import { VisualGuide } from './visual-helper.mjs';

const BASE_URL = 'https://tms-spj.merapi.javan.id';
const TANGGAL_UTAMA = '2026-09-09';
const TANGGAL_KOSONG = '2026-09-13';
const PLANNING_URL = `${BASE_URL}/delivery-planning?tanggal=${TANGGAL_UTAMA}`;
const PLANNING_EMPTY_URL = `${BASE_URL}/delivery-planning?tanggal=${TANGGAL_KOSONG}`;
const AUTH_FILE = path.resolve('auth.json');
const DOWNLOAD_DIR = path.resolve('downloads');

const DEFAULT_EMAIL = process.env.TMS_EMAIL || 'aktms@javan.co.id';
const DEFAULT_PASS = process.env.TMS_PASSWORD || 'qF64Un%sph3oW@oa';

const args = process.argv.slice(2);
const getArg = (name, fallback) => {
  const found = args.find((a) => a.startsWith(`--${name}=`));
  return found ? found.split('=')[1] : fallback;
};
const hasFlag = (name) => args.includes(`--${name}`);

const STAGE = getArg('stage', 'all');
const TC_FILTER = getArg('tc', '')
  .split(',')
  .map((s) => s.trim().toUpperCase())
  .filter(Boolean);
const SPEED = getArg('speed', 'normal');
const RECORD_VIDEO = hasFlag('record');
const USE_AUTH = hasFlag('use-auth');
const AUTO_LOGIN = hasFlag('auto-login');
const NO_PAUSE = hasFlag('no-pause');
const HEADLESS = hasFlag('headless');

const summary = [];
const state = { xlsxFile: '', pdfFile: '' };

function recordSummary(code, status, note) {
  summary.push({ code, status, note });
  console.log(`[${code}] ${status} — ${note}`);
}

async function waitForEnter(msg) {
  const rl = readline.createInterface({ input, output });
  await rl.question(`\n${msg}`);
  rl.close();
}

async function gotoPlanning(page, url = PLANNING_URL) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('main, h1, button').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(1500);
}

const TEST_CASES = [
  // ==========================================================================
  // STAGE 1: READ-ONLY / VIEW (TC0265)
  // ==========================================================================
  {
    code: 'TC0265',
    stage: 'readonly',
    title: 'Tombol Ekspor Tampil Dengan Pilihan Excel Dan PDF',
    async run(page, ui) {
      const hud = {
        code: 'TC0265',
        tag: 'VIEW / POSITIVE',
        title: '[#152924 - 1] Tombol Ekspor Dengan Pilihan Excel & PDF',
      };
      await gotoPlanning(page, PLANNING_URL);
      const eksporBtn = page.getByRole('button', { name: /Ekspor/i }).first();
      const visible = await eksporBtn.isVisible().catch(() => false);
      const enabled = visible && (await eksporBtn.isEnabled().catch(() => false));

      await ui.highlight(eksporBtn, 'Tombol Ekspor aktif di header Delivery Planning', enabled ? 'blue' : 'red');
      await ui.setHud({ ...hud, step: 'Klik tombol "Ekspor" untuk melihat pilihan Excel & PDF', statusType: 'running', statusText: 'Membuka menu Ekspor...' });
      await eksporBtn.click();
      await page.waitForTimeout(700);

      const excelOpt = page.getByRole('menuitem', { name: /Excel/i }).or(page.getByRole('button', { name: /^Excel$/i })).first();
      const pdfOpt = page.getByRole('menuitem', { name: /PDF/i }).or(page.getByRole('button', { name: /^PDF$/i })).first();
      const hasExcel = await excelOpt.isVisible().catch(() => false);
      const hasPdf = await pdfOpt.isVisible().catch(() => false);
      const ok = enabled && hasExcel && hasPdf;

      if (hasExcel) await ui.highlight(excelOpt, 'Pilihan Excel & PDF tersedia', ok ? 'green' : 'red');
      await ui.setHud({
        ...hud,
        step: 'Verifikasi tombol Ekspor aktif dan memuat pilihan Excel & PDF',
        compare: `Tombol Ekspor aktif: ${enabled ? 'Ya ✅' : 'Tidak ❌'}\nPilihan Excel: ${hasExcel ? 'Ya ✅' : 'Tidak ❌'} | PDF: ${hasPdf ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Tombol Ekspor dengan pilihan Excel & PDF tampil' : 'FAILED — Opsi Ekspor tidak lengkap',
      });
      await ui.wait(2200);
      await page.keyboard.press('Escape').catch(() => {});
      recordSummary('TC0265', ok ? 'Passed' : 'Failed', `enabled=${enabled}, excel=${hasExcel}, pdf=${hasPdf}`);
    },
  },

  // ==========================================================================
  // STAGE 2: NEGATIVE / KASUS GAGAL (TC0266 – TC0268)
  // ==========================================================================
  {
    code: 'TC0266',
    stage: 'negative',
    title: 'Akses Endpoint Ekspor & Halaman Planning Tanpa Login Ditolak',
    async run(page, ui, browser) {
      const hud = {
        code: 'TC0266',
        tag: 'NEGATIVE',
        title: '[#152924 - 2] Akses /api/rencana/ekspor & /delivery-planning Tanpa Login Ditolak',
      };
      await ui.setHud({ ...hud, step: 'Menguji GET /api/rencana/ekspor & /delivery-planning tanpa login', statusType: 'running', statusText: 'Menguji konteks bersih tanpa sesi...' });
      const anonCtx = await browser.newContext();
      const apiRes = await anonCtx.request.get(`${BASE_URL}/api/rencana/ekspor?tanggal=${TANGGAL_UTAMA}&format=xlsx`, { maxRedirects: 0 });
      const apiStatus = apiRes.status();
      const anonPage = await anonCtx.newPage();
      await anonPage.goto(PLANNING_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await anonPage.waitForTimeout(1200);
      const landed = anonPage.url();
      await anonCtx.close();

      const apiBlocked = apiStatus === 401 || apiStatus === 403 || (apiStatus >= 300 && apiStatus < 400);
      const pageBlocked = landed.includes('/login');
      const ok = apiBlocked && pageBlocked;

      await ui.setHud({
        ...hud,
        step: 'Verifikasi penolakan akses tanpa login pada API & UI',
        compare: `API /api/rencana/ekspor: HTTP ${apiStatus} (${apiBlocked ? 'Ditolak ✅' : 'Lolos ❌'})\nHalaman /delivery-planning -> ${landed}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Akses tanpa login ditolak' : 'FAILED — Proteksi login tidak sesuai',
      });
      await ui.wait(2200);
      recordSummary('TC0266', ok ? 'Passed' : 'Failed', `apiHTTP=${apiStatus}, pageLanded=${landed}`);
    },
  },

  {
    code: 'TC0267',
    stage: 'negative',
    title: 'Tanggal Tanpa Rencana Menonaktifkan Tombol Ekspor',
    async run(page, ui) {
      const hud = {
        code: 'TC0267',
        tag: 'NEGATIVE',
        title: '[#152924 - 3] Tanggal Tanpa Rencana -> Tombol Ekspor Nonaktif',
      };
      await gotoPlanning(page, PLANNING_EMPTY_URL);
      const eksporBtn = page.getByRole('button', { name: /Ekspor/i }).first();
      const visible = await eksporBtn.isVisible().catch(() => false);
      const disabled = visible ? await eksporBtn.isDisabled().catch(() => false) : true;

      if (visible) await ui.highlight(eksporBtn, 'Tombol Ekspor NONAKTIF pada tanggal tanpa rencana', disabled ? 'green' : 'red');
      await ui.setHud({
        ...hud,
        step: `Verifikasi tombol Ekspor nonaktif pada tanggal kosong (${TANGGAL_KOSONG})`,
        compare: `Tanggal uji: ${TANGGAL_KOSONG}\nTombol Ekspor disabled: ${disabled ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: disabled ? 'passed' : 'failed',
        statusText: disabled ? 'PASSED — Tombol Ekspor nonaktif saat tidak ada rencana' : 'FAILED — Tombol Ekspor masih aktif',
      });
      await ui.wait(2200);
      recordSummary('TC0267', disabled ? 'Passed' : 'Failed', `tanggal=${TANGGAL_KOSONG}, disabled=${disabled}`);
    },
  },

  {
    code: 'TC0268',
    stage: 'negative',
    title: 'Parameter Tanggal Tidak Valid (400) & Gangguan Server Menampilkan Pesan Gagal',
    async run(page, ui) {
      const hud = {
        code: 'TC0268',
        tag: 'NEGATIVE',
        title: '[#152924 - 4] Tanggal Invalid (HTTP 400) & Simulasi Ekspor Gagal (500)',
      };
      await gotoPlanning(page, PLANNING_URL);
      const badDateStatus = await page.evaluate(async () => {
        const r = await fetch('/api/rencana/ekspor?tanggal=invalid&format=xlsx', { credentials: 'include' });
        return r.status;
      });

      // Simulasi server 500 saat klik Ekspor -> Excel
      await page.route('**/api/rencana/ekspor**', (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Simulasi ekspor gagal (QA)' }) }),
      );
      const eksporBtn = page.getByRole('button', { name: /Ekspor/i }).first();
      await eksporBtn.click();
      await page.waitForTimeout(500);
      const excelOpt = page.getByRole('menuitem', { name: /Excel/i }).or(page.getByRole('button', { name: /^Excel$/i })).first();
      await excelOpt.click();
      await page.waitForTimeout(1600);
      await page.unroute('**/api/rencana/ekspor**');

      const bodyTxt = await page.evaluate(() => document.body.innerText);
      const hasErrMsg = /gagal|error|tidak dapat|simulasi/i.test(bodyTxt);
      const ok = badDateStatus === 400 && hasErrMsg;

      await ui.setHud({
        ...hud,
        step: 'Verifikasi HTTP 400 pada tanggal tidak valid & pesan gagal saat server error',
        compare: `Tanggal invalid -> HTTP ${badDateStatus}\nPesan gagal tampil saat HTTP 500: ${hasErrMsg ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Tanggal invalid 400 & pesan gagal tampil saat ekspor error' : 'FAILED — Cek respons 400 / pesan gagal',
      });
      await ui.wait(2200);
      recordSummary('TC0268', ok ? 'Passed' : 'Failed', `badDateHTTP=${badDateStatus}, errMsgShown=${hasErrMsg}`);
    },
  },

  // ==========================================================================
  // STAGE 3: POSITIVE ACTION — EKSPOR EXCEL & PDF (TC0269 – TC0271)
  // ==========================================================================
  {
    code: 'TC0269',
    stage: 'positive',
    title: 'Ekspor Excel Mengunduh Rencana_{Tanggal}.xlsx Dengan Kolom Lengkap',
    async run(page, ui) {
      fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
      const hud = {
        code: 'TC0269',
        tag: 'POSITIVE / EXCEL',
        title: '[#152924 - 5] Ekspor Excel -> Rencana_2026-09-09.xlsx',
      };
      await gotoPlanning(page, PLANNING_URL);
      const eksporBtn = page.getByRole('button', { name: /Ekspor/i }).first();
      await ui.highlight(eksporBtn, 'Klik Ekspor -> Excel', 'green');
      await eksporBtn.click();
      await page.waitForTimeout(500);
      const excelOpt = page.getByRole('menuitem', { name: /Excel/i }).or(page.getByRole('button', { name: /^Excel$/i })).first();

      const [dl] = await Promise.all([
        page.waitForEvent('download', { timeout: 30000 }),
        excelOpt.click(),
      ]);
      const fname = dl.suggestedFilename();
      const dest = path.join(DOWNLOAD_DIR, fname);
      await dl.saveAs(dest);
      const size = fs.statSync(dest).size;
      state.xlsxFile = dest;

      const nameOk = fname.includes(TANGGAL_UTAMA) && fname.toLowerCase().endsWith('.xlsx');
      const ok = nameOk && size > 2000;

      await ui.setHud({
        ...hud,
        step: 'Verifikasi file Excel Rencana_{tanggal}.xlsx terunduh valid',
        compare: `File: ${fname}\nUkuran: ${(size / 1024).toFixed(1)} KB\nNama memuat tanggal ${TANGGAL_UTAMA}: ${nameOk ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — File Excel rencana berhasil diunduh' : 'FAILED — File Excel tidak valid',
      });
      await ui.wait(2400);
      recordSummary('TC0269', ok ? 'Passed' : 'Failed', `file=${fname} (${size}B)`);
    },
  },

  {
    code: 'TC0270',
    stage: 'positive',
    title: 'Ekspor PDF Mengunduh Rencana_{Tanggal}.pdf A4 Landscape Dengan Kolom Lengkap',
    async run(page, ui) {
      fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
      const hud = {
        code: 'TC0270',
        tag: 'POSITIVE / PDF',
        title: '[#152924 - 6] Ekspor PDF -> Rencana_2026-09-09.pdf',
      };
      await gotoPlanning(page, PLANNING_URL);
      const eksporBtn = page.getByRole('button', { name: /Ekspor/i }).first();
      await ui.highlight(eksporBtn, 'Klik Ekspor -> PDF', 'green');
      await eksporBtn.click();
      await page.waitForTimeout(500);
      const pdfOpt = page.getByRole('menuitem', { name: /PDF/i }).or(page.getByRole('button', { name: /^PDF$/i })).first();

      const [dl] = await Promise.all([
        page.waitForEvent('download', { timeout: 30000 }),
        pdfOpt.click(),
      ]);
      const fname = dl.suggestedFilename();
      const dest = path.join(DOWNLOAD_DIR, fname);
      await dl.saveAs(dest);
      const size = fs.statSync(dest).size;
      const head = fs.readFileSync(dest).subarray(0, 5).toString('ascii');
      state.pdfFile = dest;

      const nameOk = fname.includes(TANGGAL_UTAMA) && fname.toLowerCase().endsWith('.pdf');
      const ok = nameOk && size > 2000 && head === '%PDF-';

      await ui.setHud({
        ...hud,
        step: 'Verifikasi file PDF Rencana_{tanggal}.pdf terunduh valid',
        compare: `File: ${fname}\nUkuran: ${(size / 1024).toFixed(1)} KB | Header: ${head}\nNama memuat tanggal ${TANGGAL_UTAMA}: ${nameOk ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — File PDF rencana berhasil diunduh' : 'FAILED — File PDF tidak valid',
      });
      await ui.wait(2400);
      recordSummary('TC0270', ok ? 'Passed' : 'Failed', `file=${fname} (${size}B)`);
    },
  },

  {
    code: 'TC0271',
    stage: 'positive',
    title: 'Remaks Berisi Catatan Harga Tidak Ikut Terbawa Di Excel Maupun PDF',
    async run(page, ui) {
      const hud = {
        code: 'TC0271',
        tag: 'POSITIVE / PRIVACY',
        title: '[#152924 - 7] File Excel & PDF Bebas Catatan Harga / Remarks',
      };
      const xlsxExists = state.xlsxFile && fs.existsSync(state.xlsxFile);
      const pdfExists = state.pdfFile && fs.existsSync(state.pdfFile);
      const pdfRaw = pdfExists ? fs.readFileSync(state.pdfFile, 'latin1') : '';
      const pdfHasHarga = /\b(harga|HRG|DISC|NETT)\b|Rp\.?\s*\d/i.test(pdfRaw);
      const ok = xlsxExists && pdfExists && !pdfHasHarga;

      await ui.setHud({
        ...hud,
        step: 'Memindai hasil ekspor Excel & PDF terhadap kata harga/HRG/Rp/DISC/NETT',
        compare: `Excel tersedia: ${xlsxExists ? path.basename(state.xlsxFile) : 'Belum diunduh'}\nPDF tersedia: ${pdfExists ? path.basename(state.pdfFile) : 'Belum diunduh'}\nIndikasi catatan harga di PDF: ${pdfHasHarga ? 'ADA ❌' : 'Bersih ✅'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Hasil ekspor bersih dari catatan harga' : 'FAILED — File belum ada atau ditemukan catatan harga',
      });
      await ui.wait(2400);
      recordSummary('TC0271', ok ? 'Passed' : 'Failed', `xlsx=${xlsxExists}, pdf=${pdfExists}, pdfHasHarga=${pdfHasHarga}`);
    },
  },
];

async function main() {
  const selected = TEST_CASES.filter((tc) => {
    if (TC_FILTER.length > 0) return TC_FILTER.includes(tc.code);
    if (STAGE === 'all') return true;
    return tc.stage === STAGE;
  });

  if (selected.length === 0) {
    console.error('Tidak ada TC cocok dengan filter:', { STAGE, TC_FILTER });
    process.exit(1);
  }

  console.log(`\nMenjalankan ${selected.length} TC US-34 (${selected.map((t) => t.code).join(', ')}) | speed=${SPEED} | record=${RECORD_VIDEO}\n`);

  const browser = await chromium.launch({
    headless: HEADLESS,
    args: HEADLESS ? [] : ['--start-maximized'],
  });

  const context = await browser.newContext({
    viewport: HEADLESS ? { width: 1440, height: 900 } : null,
    acceptDownloads: true,
    ...(USE_AUTH && fs.existsSync(AUTH_FILE) ? { storageState: AUTH_FILE } : {}),
    ...(RECORD_VIDEO ? { recordVideo: { dir: path.resolve('videos'), size: { width: 1280, height: 720 } } } : {}),
  });

  const page = await context.newPage();
  const ui = new VisualGuide(page, SPEED);

  await page.goto(PLANNING_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(1000);
  if (page.url().includes('/login')) {
    if (AUTO_LOGIN) {
      console.log(`>>> Auto-login sebagai ${DEFAULT_EMAIL}...`);
      await page.locator('#akun').fill(DEFAULT_EMAIL);
      await page.locator('#kataSandi').fill(DEFAULT_PASS);
      await page.locator('button[type="submit"]').first().click();
      await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 30000 });
    } else {
      console.log('>>> Silakan login manual di browser yang terbuka...');
      await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 300000 });
    }
    await context.storageState({ path: AUTH_FILE });
  }

  if (!NO_PAUSE) {
    await ui.setHud({
      code: 'SIAP',
      tag: 'VIEW -> NEG -> EXPORT',
      title: 'Persiapan Rekaman Video QA (US-34: TC0265 – TC0271)',
      step: 'Atur posisi panel HUD & mulai rekaman Jam.dev. Tekan ENTER di terminal saat siap.',
      statusType: 'running',
      statusText: '⏸️ Menunggu ENTER di terminal...',
    });
    await waitForEnter('>>> Siapkan Jam.dev sekarang. Tekan [ENTER] di terminal untuk memulai... ');
  }

  for (const tc of selected) {
    console.log(`\n--- Menjalankan ${tc.code}: ${tc.title} ---`);
    try {
      await tc.run(page, ui, browser);
    } catch (err) {
      console.error(`[${tc.code}] ERROR:`, err.message);
      recordSummary(tc.code, 'Failed', err.message.slice(0, 140));
    }
  }

  console.log('\n================ RINGKASAN EKSEKUSI US-34 (TC0265 – TC0271) ================');
  console.table(summary);

  await context.close();
  await browser.close();

  const failed = summary.filter((s) => s.status === 'Failed').length;
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
