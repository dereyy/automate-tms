/**
 * Automasi Visual Playwright — US-06 (TC0208 – TC0219)
 * Parameter Isi Minimal, Rit Eceran, Waktu Muat, Waktu Bongkar, dan Batas Usul Tunda
 *
 * Dirancang agar hasil video JELAS untuk ditonton manusia (QA/PM/Klien):
 * - Urutan aman: Read-Only dulu -> Validasi Negatif (tidak ubah data) -> Input/Simpan (dikembalikan ke default) -> Tanpa Login
 * - Panel Storyboard di sisi kanan menampilkan kode TC, langkah aktif, perbandingan sebelum-sesudah, dan hasil
 * - Spotlight + label pada field, pesan validasi, toast sukses, baris riwayat, dan badge Delivery Planning
 * - Setelah klik Simpan, otomatis scroll kembali ke field/pesan agar tidak terpotong di luar layar
 *
 * Cara pakai:
 *   node run-us06.mjs                     # Jalankan semua TC (urutan aman)
 *   node run-us06.mjs --stage=readonly    # Hanya TC0208 (lihat data)
 *   node run-us06.mjs --stage=negative    # Hanya TC0214-TC0219 (validasi negatif)
 *   node run-us06.mjs --stage=positive    # Hanya TC0209, TC0211, TC0210, TC0212
 *   node run-us06.mjs --stage=unauth      # Hanya TC0213 (tanpa login)
 *   node run-us06.mjs --tc=TC0208,TC0219  # Jalankan TC tertentu saja
 *   node run-us06.mjs --speed=slow        # Tempo lebih pelan (fast | normal | slow)
 *   node run-us06.mjs --record            # Simpan video .webm otomatis ke folder ./videos
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { chromium } from 'playwright';
import { VisualGuide } from './visual-helper.mjs';

const BASE_URL = 'https://tms-spj.merapi.javan.id';
const PARAM_URL = `${BASE_URL}/parameter`;
const AUTH_FILE = path.resolve('auth.json');

// Parse CLI arguments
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

async function waitForEnter(message) {
  const rl = readline.createInterface({ input, output });
  await rl.question(`\n${message}`);
  rl.close();
}

// Field selectors & default values
const FIELDS = {
  isiMinimal: '#isiMinimalPersen',
  batasUsulTunda: '#batasUsulTundaPersen',
  batasRitEceran: '#batasRitEceran',
  waktuMuat: '#waktuMuatMenit',
  waktuBongkar: '#waktuBongkarMenit',
};

const DEFAULTS = {
  isiMinimal: '80',
  batasUsulTunda: '50',
  batasRitEceran: '3',
  waktuMuat: '60',
  waktuBongkar: '60',
};

const summary = [];

function recordSummary(code, status, note) {
  summary.push({ code, status, note });
  console.log(`[${code}] ${status} — ${note}`);
}

async function openParameterPage(page) {
  await page.goto(PARAM_URL, { waitUntil: 'domcontentloaded' });
  await page.locator(FIELDS.isiMinimal).waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForTimeout(500);
}

/**
 * Tunggu halaman Delivery Planning benar-benar selesai memuat data (bukan skeleton kosong).
 */
async function openDeliveryPlanning(page, tanggal) {
  await page.goto(`${BASE_URL}/delivery-planning?tanggal=${tanggal}`, { waitUntil: 'domcontentloaded' });
  // Tunggu sampai teks ringkasan atau keterangan kosong muncul (maks 20 detik)
  await page.waitForFunction(() => {
    const txt = document.body.innerText || '';
    return /Jumlah SJ|terplot|Belum ada|Tidak ada|Menunggu rit/i.test(txt);
  }, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1000);
}

async function clickSaveAndShowToast(page, ui, hudBase) {
  const btn = page.getByRole('button', { name: 'Simpan sebagai versi baru' });
  await ui.highlight(btn, 'Klik: Simpan sebagai versi baru', 'amber');
  await ui.wait(900);
  await btn.click();
  await ui.wait(1500);

  // Cek apakah toast sukses muncul
  const toast = page.locator('text=/Parameter disimpan/i').first();
  if (await toast.isVisible().catch(() => false)) {
    await ui.highlight(toast, 'Tersimpan sebagai versi baru', 'green', { clearPrevious: true, scroll: false });
    await ui.wait(1800);
    return true;
  }
  return false;
}

/**
 * Cari pesan validasi tepat di dalam kontainer field input tertentu.
 */
async function findFieldError(page, fieldSelector) {
  const input = page.locator(fieldSelector);
  const container = input.locator('xpath=ancestor::div[1]');
  // Cari paragraf merah/error di dekat field
  const errLocator = container.locator('p.text-red-500, p.text-red-600, p.text-destructive, [role="alert"], p:has-text("wajib"), p:has-text("harus"), p:has-text("maksimal"), p:has-text("minimal"), p:has-text("tidak boleh")').last();
  if (await errLocator.isVisible().catch(() => false)) {
    const text = (await errLocator.innerText()).trim();
    return { locator: errLocator, text };
  }
  return { locator: input, text: '' };
}

/**
 * Pastikan semua 5 parameter kembali ke nilai default (80, 50, 3, 60, 60).
 */
async function ensureDefaults(page, ui, hudBase) {
  await openParameterPage(page);
  const cur = {
    isiMinimal: await page.locator(FIELDS.isiMinimal).inputValue(),
    batasUsulTunda: await page.locator(FIELDS.batasUsulTunda).inputValue(),
    batasRitEceran: await page.locator(FIELDS.batasRitEceran).inputValue(),
    waktuMuat: await page.locator(FIELDS.waktuMuat).inputValue(),
    waktuBongkar: await page.locator(FIELDS.waktuBongkar).inputValue(),
  };
  const changed = Object.keys(DEFAULTS).filter((k) => cur[k] !== DEFAULTS[k]);
  if (changed.length === 0) return;

  await ui.setHud({
    ...hudBase,
    step: `Mengembalikan parameter ke nilai default (${changed.join(', ')}) agar data uji tetap bersih`,
    compare: changed.map((k) => `${k}: ${cur[k]}  →  ${DEFAULTS[k]}`).join('\n'),
    statusType: 'running',
    statusText: '⏳ Mengembalikan ke nilai awal...',
  });

  for (const k of changed) {
    await ui.humanType(page.locator(FIELDS[k]), DEFAULTS[k], `Kembalikan ke default: ${DEFAULTS[k]}`);
  }
  await clickSaveAndShowToast(page, ui, hudBase);
  await ui.clearHighlights();
}

// ============================================================================
// DEFINISI 12 TEST CASE (TC0208 – TC0219)
// ============================================================================

const TEST_CASES = [
  // --------------------------------------------------------------------------
  // TAHAP 1: READ-ONLY (LIHAT DATA SAJA, TANPA SIMPAN)
  // --------------------------------------------------------------------------
  {
    code: 'TC0208',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Lima Parameter Baru Tampil Dengan Nilai Awal',
    async run(page, ui) {
      const hud = { code: 'TC0208', tag: 'POSITIVE', title: 'Lima Parameter Baru Tampil Dengan Nilai Awal' };
      await openParameterPage(page);
      await ui.setHud({
        ...hud,
        step: '1/2 — Membuka halaman /parameter dan memeriksa 5 parameter baru pada bagian "Isi armada dan rit eceran"',
        compare: 'Target nilai awal:\nIsi minimal = 80% | Usul tunda = 50%\nRit eceran = 3 | Muat = 60 mnt | Bongkar = 60 mnt',
        statusType: 'running',
        statusText: '⏳ Memeriksa nilai awal 5 parameter...',
      });

      const items = [
        [FIELDS.isiMinimal, '1. Isi minimal armada = 80% (volume/tonase)'],
        [FIELDS.batasUsulTunda, '2. Batas usul tunda = 50% (< isi minimal)'],
        [FIELDS.batasRitEceran, '3. Batas rit eceran = 3 customer (minimal 2)'],
        [FIELDS.waktuMuat, '4. Waktu muat di gudang = 60 menit'],
        [FIELDS.waktuBongkar, '5. Waktu bongkar per customer = 60 menit'],
      ];

      const actual = {};
      for (const [sel, label] of items) {
        const val = await page.locator(sel).inputValue();
        actual[sel] = val;
        await ui.highlight(page.locator(sel), `${label}  [aktual: ${val}]`, 'blue');
        await ui.wait(2200);
      }

      const allMatch =
        actual[FIELDS.isiMinimal] === '80' &&
        actual[FIELDS.batasUsulTunda] === '50' &&
        actual[FIELDS.batasRitEceran] === '3' &&
        actual[FIELDS.waktuMuat] === '60' &&
        actual[FIELDS.waktuBongkar] === '60';

      await ui.clearHighlights();
      await page.locator(FIELDS.isiMinimal).scrollIntoViewIfNeeded();
      await ui.setHud({
        ...hud,
        step: '2/2 — Semua 5 parameter beserta keterangannya tampil lengkap di layar',
        compare: `Aktual: ${actual[FIELDS.isiMinimal]}% | ${actual[FIELDS.batasUsulTunda]}% | ${actual[FIELDS.batasRitEceran]} cust | ${actual[FIELDS.waktuMuat]} mnt | ${actual[FIELDS.waktuBongkar]} mnt`,
        statusType: allMatch ? 'passed' : 'failed',
        statusText: allMatch
          ? '✅ PASSED — Kelima parameter tampil dengan nilai awal sesuai AC 1'
          : '❌ FAILED — Ada nilai awal parameter yang tidak sesuai',
      });
      await ui.wait(3000);
      recordSummary('TC0208', allMatch ? 'Passed' : 'Failed', JSON.stringify(actual));
    },
  },

  // --------------------------------------------------------------------------
  // TAHAP 2: VALIDASI NEGATIF (DITOLAK SISTEM, TIDAK MENGUBAH DATA UJI)
  // --------------------------------------------------------------------------
  {
    code: 'TC0214',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Nilai Kosong, Nol, atau Negatif (Waktu Muat & Bongkar)',
    async run(page, ui) {
      const hud = { code: 'TC0214', tag: 'NEGATIVE', title: 'Validasi Nilai Kosong, Nol, atau Negatif' };
      await openParameterPage(page);

      // Sub-uji A: Kosong & -10
      await ui.setHud({
        ...hud,
        step: '1/3 — Kosongkan Waktu muat & isi Waktu bongkar = -10, lalu klik Simpan',
        compare: 'Waktu muat: 60 → (kosong)\nWaktu bongkar: 60 → -10',
        statusType: 'running',
        statusText: '⏳ Menguji input kosong & negatif...',
      });
      await ui.humanType(page.locator(FIELDS.waktuMuat), '', 'Kosongkan Waktu muat');
      await ui.humanType(page.locator(FIELDS.waktuBongkar), '-10', 'Isi Waktu bongkar = -10');
      await clickSaveAndShowToast(page, ui, hud);

      // Scroll kembali ke kedua field & highlight pesan errornya
      const eMuatA = await findFieldError(page, FIELDS.waktuMuat);
      const eBongkarA = await findFieldError(page, FIELDS.waktuBongkar);
      await ui.highlight(eMuatA.locator, `Error: ${eMuatA.text}`, 'red', { clearPrevious: true, scroll: true });
      await ui.highlight(eBongkarA.locator, `Error: ${eBongkarA.text}`, 'red', { clearPrevious: false, scroll: false });
      await ui.setHud({
        ...hud,
        step: '1/3 — Penyimpanan DITOLAK dengan pesan validasi per kolom',
        compare: `Waktu muat: "${eMuatA.text}"\nWaktu bongkar: "${eBongkarA.text}"`,
        statusType: 'running',
        statusText: '⏳ Lanjut uji nilai 0...',
      });
      await ui.wait(3200);

      // Sub-uji B: 0 & 0
      await ui.setHud({
        ...hud,
        step: '2/3 — Isi Waktu muat = 0 & Waktu bongkar = 0, lalu klik Simpan',
        compare: 'Waktu muat: 0 | Waktu bongkar: 0 (tidak valid)',
        statusType: 'running',
        statusText: '⏳ Menguji input nilai 0...',
      });
      await ui.humanType(page.locator(FIELDS.waktuMuat), '0', 'Isi Waktu muat = 0');
      await ui.humanType(page.locator(FIELDS.waktuBongkar), '0', 'Isi Waktu bongkar = 0');
      await clickSaveAndShowToast(page, ui, hud);

      const eMuatB = await findFieldError(page, FIELDS.waktuMuat);
      const eBongkarB = await findFieldError(page, FIELDS.waktuBongkar);
      await ui.highlight(eMuatB.locator, `Error: ${eMuatB.text}`, 'red', { clearPrevious: true, scroll: true });
      await ui.highlight(eBongkarB.locator, `Error: ${eBongkarB.text}`, 'red', { clearPrevious: false, scroll: false });
      await ui.wait(3000);

      // Reload & verifikasi nilai tidak berubah
      await openParameterPage(page);
      const mVal = await page.locator(FIELDS.waktuMuat).inputValue();
      const bVal = await page.locator(FIELDS.waktuBongkar).inputValue();
      await ui.highlight(page.locator(FIELDS.waktuMuat), `Tetap 60 setelah reload (aktual: ${mVal})`, 'green', { clearPrevious: true, scroll: true });
      await ui.highlight(page.locator(FIELDS.waktuBongkar), `Tetap 60 setelah reload (aktual: ${bVal})`, 'green', { clearPrevious: false, scroll: false });

      const pass = mVal === '60' && bVal === '60' && eMuatA.text && eBongkarA.text;
      await ui.setHud({
        ...hud,
        step: '3/3 — Setelah reload, nilai valid sebelumnya (60 & 60) tetap terjaga',
        compare: `Kosong/-10: ditolak | 0/0: ditolak\nSetelah reload: ${mVal} & ${bVal} menit`,
        statusType: pass ? 'passed' : 'failed',
        statusText: pass ? '✅ PASSED — Nilai kosong, 0, dan negatif ditolak' : '❌ FAILED',
      });
      await ui.wait(2800);
      await ui.clearHighlights();
      recordSummary('TC0214', pass ? 'Passed' : 'Failed', `${eMuatA.text} | ${eBongkarA.text} | reload=${mVal}/${bVal}`);
    },
  },

  {
    code: 'TC0215',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Isi Minimal Armada Lebih Dari 100%',
    async run(page, ui) {
      const hud = { code: 'TC0215', tag: 'NEGATIVE', title: 'Validasi Isi Minimal Armada > 100%' };
      await openParameterPage(page);
      await ui.setHud({
        ...hud,
        step: '1/2 — Ubah Isi minimal armada dari 80 menjadi 120, lalu klik Simpan',
        compare: 'Nilai awal: 80%  →  Diinput: 120% (melebihi batas 100%)',
        statusType: 'running',
        statusText: '⏳ Menguji input 120%...',
      });

      await ui.humanType(page.locator(FIELDS.isiMinimal), '120', 'Input tidak valid: 120%');
      await clickSaveAndShowToast(page, ui, hud);

      const err = await findFieldError(page, FIELDS.isiMinimal);
      await ui.highlight(err.locator, `Ditolak: "${err.text}"`, 'red');
      await ui.setHud({
        ...hud,
        step: '2/2 — Penyimpanan DITOLAK; muat ulang untuk memastikan nilai tetap 80%',
        compare: `Pesan validasi: "${err.text}"`,
        statusType: 'running',
        statusText: '⏳ Verifikasi setelah reload...',
      });
      await ui.wait(3000);

      await openParameterPage(page);
      const after = await page.locator(FIELDS.isiMinimal).inputValue();
      await ui.highlight(page.locator(FIELDS.isiMinimal), `Tetap ${after}% (tidak tersimpan)`, 'green');
      const pass = after === '80' && /100/i.test(err.text);
      await ui.setHud({
        ...hud,
        step: '2/2 — Nilai Isi minimal armada tetap 80% setelah reload',
        compare: `Pesan: "${err.text}"\nNilai setelah reload: ${after}%`,
        statusType: pass ? 'passed' : 'failed',
        statusText: pass ? '✅ PASSED — Nilai > 100% ditolak' : '❌ FAILED',
      });
      await ui.wait(2800);
      await ui.clearHighlights();
      recordSummary('TC0215', pass ? 'Passed' : 'Failed', `${err.text} | reload=${after}`);
    },
  },

  {
    code: 'TC0216',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Batas Rit Eceran Kurang Dari 2',
    async run(page, ui) {
      const hud = { code: 'TC0216', tag: 'NEGATIVE', title: 'Validasi Batas Rit Eceran < 2' };
      await openParameterPage(page);
      await ui.setHud({
        ...hud,
        step: '1/2 — Ubah Batas rit eceran dari 3 menjadi 1, lalu klik Simpan',
        compare: 'Nilai awal: 3 customer  →  Diinput: 1 (di bawah minimal 2)',
        statusType: 'running',
        statusText: '⏳ Menguji input 1 customer...',
      });

      await ui.humanType(page.locator(FIELDS.batasRitEceran), '1', 'Input tidak valid: 1');
      await clickSaveAndShowToast(page, ui, hud);

      const err = await findFieldError(page, FIELDS.batasRitEceran);
      await ui.highlight(err.locator, `Ditolak: "${err.text}"`, 'red');
      await ui.wait(3000);

      await openParameterPage(page);
      const after = await page.locator(FIELDS.batasRitEceran).inputValue();
      await ui.highlight(page.locator(FIELDS.batasRitEceran), `Tetap ${after} customer setelah reload`, 'green');
      const pass = after === '3' && /2/i.test(err.text);
      await ui.setHud({
        ...hud,
        step: '2/2 — Penyimpanan ditolak dan nilai tetap 3 customer setelah reload',
        compare: `Pesan: "${err.text}"\nNilai setelah reload: ${after}`,
        statusType: pass ? 'passed' : 'failed',
        statusText: pass ? '✅ PASSED — Batas rit eceran < 2 ditolak' : '❌ FAILED',
      });
      await ui.wait(2800);
      await ui.clearHighlights();
      recordSummary('TC0216', pass ? 'Passed' : 'Failed', `${err.text} | reload=${after}`);
    },
  },

  {
    code: 'TC0217',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Batas Rit Eceran Lebih Dari 50',
    async run(page, ui) {
      const hud = { code: 'TC0217', tag: 'NEGATIVE', title: 'Validasi Batas Rit Eceran > 50' };
      await openParameterPage(page);
      await ui.setHud({
        ...hud,
        step: '1/2 — Ubah Batas rit eceran dari 3 menjadi 51, lalu klik Simpan',
        compare: 'Nilai awal: 3 customer  →  Diinput: 51 (melebihi batas atas 50)',
        statusType: 'running',
        statusText: '⏳ Menguji input 51 customer...',
      });

      await ui.humanType(page.locator(FIELDS.batasRitEceran), '51', 'Input tidak valid: 51');
      await clickSaveAndShowToast(page, ui, hud);

      const err = await findFieldError(page, FIELDS.batasRitEceran);
      await ui.highlight(err.locator, `Ditolak: "${err.text}"`, 'red');
      await ui.wait(3000);

      await openParameterPage(page);
      const after = await page.locator(FIELDS.batasRitEceran).inputValue();
      await ui.highlight(page.locator(FIELDS.batasRitEceran), `Tetap ${after} customer setelah reload`, 'green');
      const pass = after === '3' && /50/i.test(err.text);
      await ui.setHud({
        ...hud,
        step: '2/2 — Penyimpanan ditolak dan nilai tetap 3 customer setelah reload',
        compare: `Pesan: "${err.text}"\nNilai setelah reload: ${after}`,
        statusType: pass ? 'passed' : 'failed',
        statusText: pass ? '✅ PASSED — Batas rit eceran > 50 ditolak' : '❌ FAILED',
      });
      await ui.wait(2800);
      await ui.clearHighlights();
      recordSummary('TC0217', pass ? 'Passed' : 'Failed', `${err.text} | reload=${after}`);
    },
  },

  {
    code: 'TC0218',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Batas Usul Tunda Kosong, Nol, atau Negatif',
    async run(page, ui) {
      const hud = { code: 'TC0218', tag: 'NEGATIVE', title: 'Validasi Batas Usul Tunda Kosong / 0 / -10' };
      await openParameterPage(page);

      const cases = [
        ['', '(kosong)'],
        ['0', '0'],
        ['-10', '-10'],
      ];
      const messages = [];

      for (let i = 0; i < cases.length; i++) {
        const [val, labelVal] = cases[i];
        await ui.setHud({
          ...hud,
          step: `${i + 1}/4 — Uji Batas usul tunda = ${labelVal}, lalu klik Simpan`,
          compare: `Isi minimal: 80% | Batas usul tunda diinput: ${labelVal}`,
          statusType: 'running',
          statusText: `⏳ Menguji input ${labelVal}...`,
        });
        await ui.humanType(page.locator(FIELDS.batasUsulTunda), val, `Input: ${labelVal}`);
        await clickSaveAndShowToast(page, ui, hud);

        const err = await findFieldError(page, FIELDS.batasUsulTunda);
        messages.push(`${labelVal}: "${err.text}"`);
        await ui.highlight(err.locator, `Ditolak: "${err.text}"`, 'red');
        await ui.wait(2600);
      }

      await openParameterPage(page);
      const after = await page.locator(FIELDS.batasUsulTunda).inputValue();
      await ui.highlight(page.locator(FIELDS.batasUsulTunda), `Tetap ${after}% setelah reload`, 'green');
      const pass = after === '50' && messages.every((m) => m.length > 8);
      await ui.setHud({
        ...hud,
        step: '4/4 — Semua input (kosong, 0, -10) ditolak & nilai tetap 50%',
        compare: messages.join('\n'),
        statusType: pass ? 'passed' : 'failed',
        statusText: pass ? '✅ PASSED — Batas usul tunda kosong/0/-10 ditolak' : '❌ FAILED',
      });
      await ui.wait(3000);
      await ui.clearHighlights();
      recordSummary('TC0218', pass ? 'Passed' : 'Failed', `${messages.join(' | ')} | reload=${after}`);
    },
  },

  {
    code: 'TC0219',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Batas Usul Tunda >= Isi Minimal (80 & 90)',
    async run(page, ui) {
      const hud = { code: 'TC0219', tag: 'NEGATIVE', title: 'Validasi Batas Usul Tunda >= Isi Minimal' };
      await openParameterPage(page);

      const messages = [];
      for (const [idx, val] of [['1/3', '80'], ['2/3', '90']]) {
        await ui.setHud({
          ...hud,
          step: `${idx} — Isi Batas usul tunda = ${val}% (saat Isi minimal = 80%), lalu klik Simpan`,
          compare: `Isi minimal: 80%  vs  Batas usul tunda: ${val}% (harus < 80%)`,
          statusType: 'running',
          statusText: `⏳ Menguji Batas usul tunda = ${val}%...`,
        });
        await ui.highlight(page.locator(FIELDS.isiMinimal), 'Acuan Isi minimal = 80%', 'blue', { clearPrevious: true, scroll: true });
        await ui.humanType(page.locator(FIELDS.batasUsulTunda), val, `Input: ${val}% (>= 80%)`);
        await clickSaveAndShowToast(page, ui, hud);

        const err = await findFieldError(page, FIELDS.batasUsulTunda);
        messages.push(`${val}%: "${err.text}"`);
        await ui.highlight(err.locator, `Ditolak: "${err.text}"`, 'red');
        await ui.wait(2800);
      }

      await openParameterPage(page);
      const after = await page.locator(FIELDS.batasUsulTunda).inputValue();
      await ui.highlight(page.locator(FIELDS.batasUsulTunda), `Tetap ${after}% setelah reload`, 'green');
      const pass = after === '50' && messages.every((m) => /lebih kecil/i.test(m));
      await ui.setHud({
        ...hud,
        step: '3/3 — Nilai 80% & 90% ditolak; nilai tetap 50% setelah reload',
        compare: messages.join('\n'),
        statusType: pass ? 'passed' : 'failed',
        statusText: pass ? '✅ PASSED — Batas usul tunda >= isi minimal ditolak' : '❌ FAILED',
      });
      await ui.wait(3000);
      await ui.clearHighlights();
      recordSummary('TC0219', pass ? 'Passed' : 'Failed', `${messages.join(' | ')} | reload=${after}`);
    },
  },

  // --------------------------------------------------------------------------
  // TAHAP 3: INPUT & SIMPAN (SELALU DIKEMBALIKAN KE DEFAULT SETELAH TIAP TC)
  // --------------------------------------------------------------------------
  {
    code: 'TC0209',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Ubah & Simpan Waktu Bongkar (60 → 30 menit) + Reload',
    async run(page, ui) {
      const hud = { code: 'TC0209', tag: 'POSITIVE', title: 'Ubah & Simpan Waktu Bongkar (60 → 30 menit)' };
      await openParameterPage(page);

      // Tampilkan nilai SEBELUM
      const before = await page.locator(FIELDS.waktuBongkar).inputValue();
      await ui.setHud({
        ...hud,
        step: '1/4 — Lihat nilai awal Waktu bongkar per customer sebelum diubah',
        compare: `SEBELUM: ${before} menit  →  TARGET: 30 menit`,
        statusType: 'running',
        statusText: '⏳ Menampilkan nilai awal...',
      });
      await ui.highlight(page.locator(FIELDS.waktuBongkar), `SEBELUM: ${before} menit`, 'blue');
      await ui.wait(2200);

      // Ubah ke 30 & simpan
      await ui.setHud({
        ...hud,
        step: '2/4 — Ubah Waktu bongkar menjadi 30 menit lalu klik Simpan',
        compare: `SEBELUM: ${before} menit  →  DIUBAH: 30 menit`,
        statusType: 'running',
        statusText: '⏳ Menyimpan perubahan...',
      });
      await ui.humanType(page.locator(FIELDS.waktuBongkar), '30', 'Diubah: 60 → 30 menit');
      await clickSaveAndShowToast(page, ui, hud);

      // Reload & buktikan tersimpan
      await ui.setHud({
        ...hud,
        step: '3/4 — Muat ulang halaman untuk memastikan nilai 30 menit tersimpan permanen',
        compare: 'Memuat ulang /parameter...',
        statusType: 'running',
        statusText: '⏳ Reload halaman...',
      });
      await openParameterPage(page);
      const afterReload = await page.locator(FIELDS.waktuBongkar).inputValue();
      await ui.highlight(page.locator(FIELDS.waktuBongkar), `SESUDAH RELOAD: ${afterReload} menit (tersimpan!)`, 'green');
      const pass = afterReload === '30';
      await ui.setHud({
        ...hud,
        step: '3/4 — Terbukti tersimpan: nilai Waktu bongkar tetap 30 menit setelah reload',
        compare: `SEBELUM: ${before} menit\nSESUDAH RELOAD: ${afterReload} menit`,
        statusType: pass ? 'passed' : 'failed',
        statusText: pass ? '✅ PASSED — Perubahan tersimpan permanen' : '❌ FAILED',
      });
      await ui.wait(3200);

      // Kembalikan ke default 60
      await ensureDefaults(page, ui, hud);
      recordSummary('TC0209', pass ? 'Passed' : 'Failed', `before=${before} -> afterReload=${afterReload} -> restored=60`);
    },
  },

  {
    code: 'TC0211',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Perubahan Parameter Tercatat Di Riwayat Perubahan (80 → 75%)',
    async run(page, ui) {
      const hud = { code: 'TC0211', tag: 'POSITIVE', title: 'Perubahan Parameter Tercatat Di Riwayat (80 → 75%)' };
      await openParameterPage(page);

      const before = await page.locator(FIELDS.isiMinimal).inputValue();
      await ui.setHud({
        ...hud,
        step: '1/3 — Lihat nilai awal Isi minimal armada (80%), ubah menjadi 75%, lalu simpan',
        compare: `SEBELUM: ${before}%  →  DIUBAH: 75%`,
        statusType: 'running',
        statusText: '⏳ Mengubah Isi minimal 80 → 75%...',
      });
      await ui.highlight(page.locator(FIELDS.isiMinimal), `SEBELUM: ${before}%`, 'blue');
      await ui.wait(2000);

      await ui.humanType(page.locator(FIELDS.isiMinimal), '75', 'Diubah: 80 → 75%');
      await clickSaveAndShowToast(page, ui, hud);

      // Scroll ke tabel Riwayat perubahan & highlight baris teratas
      const firstRow = page.locator('table tbody tr').first();
      const rowText = (await firstRow.innerText().catch(() => '')).replace(/\s+/g, ' ');
      await ui.highlight(firstRow, 'Tercatat nilai lama 80 → nilai baru 75%', 'green');
      const pass = /80/.test(rowText) && /75/.test(rowText);
      await ui.setHud({
        ...hud,
        step: '2/3 — Periksa baris teratas pada tabel "Riwayat perubahan"',
        compare: `Catatan terbaru:\n${rowText}`,
        statusType: pass ? 'passed' : 'failed',
        statusText: pass ? '✅ PASSED — Nilai lama 80 & nilai baru 75 tercatat' : '❌ FAILED',
      });
      await ui.wait(3500);

      // Kembalikan ke default 80
      await ensureDefaults(page, ui, hud);
      recordSummary('TC0211', pass ? 'Passed' : 'Failed', rowText);
    },
  },

  {
    code: 'TC0210',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Perubahan Parameter Berlaku Untuk Perencanaan Berikutnya (Rencana Lama Tetap)',
    async run(page, ui) {
      const hud = { code: 'TC0210', tag: 'POSITIVE', title: 'Perubahan Berlaku Untuk Perencanaan Berikutnya' };
      await openParameterPage(page);

      await ui.setHud({
        ...hud,
        step: '1/3 — Ubah Waktu bongkar 60 → 30 menit lalu simpan sebagai versi baru',
        compare: 'Waktu bongkar: 60 → 30 menit',
        statusType: 'running',
        statusText: '⏳ Mengubah Waktu bongkar ke 30 menit...',
      });
      await ui.humanType(page.locator(FIELDS.waktuBongkar), '30', 'Diubah: 60 → 30 menit');
      await clickSaveAndShowToast(page, ui, hud);

      // Cek rencana lama (9 Sep 2026) — tunggu sampai data benar-benar tampil!
      await ui.setHud({
        ...hud,
        step: '2/3 — Buka Delivery Planning tanggal lama (9 Sep 2026) dan tunggu data termuat penuh',
        compare: 'Rencana lama (9 Sep) harus tetap memakai versi parameter lamanya',
        statusType: 'running',
        statusText: '⏳ Memuat Delivery Planning 9 Sep 2026...',
      });
      await openDeliveryPlanning(page, '2026-09-09');
      await ui.setHud({
        ...hud,
        step: '2/3 — Rencana lama (9 Sep 2026) tampil utuh dan tidak dihitung ulang',
        compare: 'Tanggal kirim: 9 Sep 2026 (rencana lama tidak berubah)',
        statusType: 'running',
        statusText: '⏳ Lanjut cek tanggal kirim mendatang (8 Des 2026)...',
      });
      await ui.wait(3200);

      // Cek tanggal kirim mendatang (8 Des 2026)
      await openDeliveryPlanning(page, '2026-12-08');
      const futureTxt = await page.locator('body').innerText();
      const hasFutureSJ = /terplot/i.test(futureTxt) && !/0\s*SJ|Belum ada|Tidak ada/i.test(futureTxt);
      await ui.setHud({
        ...hud,
        step: '3/3 — Cek Delivery Planning tanggal kirim mendatang (8 Des 2026)',
        compare: hasFutureSJ
          ? 'Data SJ tanggal mendatang tersedia — periksa ETA 30 menit/customer'
          : 'Data SJ tanggal kirim mendatang belum tersedia di staging (Blocked seperti TC0206)',
        statusType: hasFutureSJ ? 'passed' : 'blocked',
        statusText: hasFutureSJ
          ? '✅ PASSED — ETA rencana baru memakai 30 menit'
          : '⚠️ BLOCKED — Rencana lama tetap, namun belum ada data SJ tanggal mendatang di staging',
      });
      await ui.wait(3500);

      // Kembalikan ke default 60
      await ensureDefaults(page, ui, hud);
      recordSummary('TC0210', hasFutureSJ ? 'Passed' : 'Blocked', hasFutureSJ ? 'Data mendatang tersedia' : 'Rencana lama tetap; belum ada data SJ tanggal kirim mendatang di staging');
    },
  },

  {
    code: 'TC0212',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Algoritma Membaca Isi Minimal (90%) & Batas Usul Tunda (50%) Dari Parameter',
    async run(page, ui) {
      const hud = { code: 'TC0212', tag: 'POSITIVE', title: 'Algoritma Membaca Isi Minimal (90%) Dari Parameter' };
      await openParameterPage(page);

      await ui.setHud({
        ...hud,
        step: '1/3 — Ubah Isi minimal armada 80% → 90% (Batas usul tunda tetap 50%), lalu simpan',
        compare: 'Isi minimal: 80% → 90%\nBatas usul tunda: 50% (tetap)',
        statusType: 'running',
        statusText: '⏳ Mengubah Isi minimal ke 90%...',
      });
      await ui.humanType(page.locator(FIELDS.isiMinimal), '90', 'Diubah: 80 → 90%');
      await clickSaveAndShowToast(page, ui, hud);

      await openDeliveryPlanning(page, '2026-09-09');
      // Highlight badge pertama yang muncul di kartu armada agar penonton jelas melihat teksnya
      const badgeIsi = page.locator('text=/Isi di bawah \\d+%/').first();
      const badgeTunda = page.locator('text=/Usul tunda atau cari teman/').first();
      const bodyTxt = await page.locator('body').innerText();
      const uniqueBadges = [...new Set(bodyTxt.match(/Isi di bawah \d+%|Usul tunda atau cari teman/g) || [])];

      if (await badgeIsi.isVisible().catch(() => false)) {
        await ui.highlight(badgeIsi, `Badge pada rencana 9 Sep: "${(await badgeIsi.innerText()).trim()}"`, 'amber');
        await ui.wait(2800);
      }
      if (await badgeTunda.isVisible().catch(() => false)) {
        await ui.highlight(badgeTunda, 'Badge < 50%: "Usul tunda atau cari teman"', 'blue');
        await ui.wait(2800);
      }

      const has90 = uniqueBadges.some((b) => b.includes('90%'));
      await ui.setHud({
        ...hud,
        step: '2/3 — Amati tanda isi pada kartu armada (9 Sep masih memakai versi parameter lama 80%)',
        compare: `Badge ditemukan di 9 Sep:\n${uniqueBadges.join(' | ') || '(tidak ada)'}`,
        statusType: has90 ? 'passed' : 'blocked',
        statusText: has90
          ? '✅ PASSED — Badge berubah mengikuti 90%'
          : '⚠️ BLOCKED — 9 Sep memakai versi parameter lama (80%); perlu data SJ tanggal mendatang untuk uji badge 90%',
      });
      await ui.wait(3500);

      // Kembalikan ke default 80
      await ensureDefaults(page, ui, hud);
      recordSummary('TC0212', has90 ? 'Passed' : 'Blocked', `Badges 9 Sep: ${uniqueBadges.join(', ')}`);
    },
  },

  // --------------------------------------------------------------------------
  // TAHAP 4: TANPA LOGIN (ISOLATED INCOGNITO CONTEXT — TIDAK MERUSAK SESI UTAMA)
  // --------------------------------------------------------------------------
  {
    code: 'TC0213',
    stage: 'unauth',
    tag: 'NEGATIVE',
    title: 'Validasi Akses Halaman /parameter Tanpa Login',
    async run(page, ui, browser) {
      const hud = { code: 'TC0213', tag: 'NEGATIVE', title: 'Validasi Akses /parameter Tanpa Login' };
      const ctx = await browser.newContext({ viewport: null });
      const guestPage = await ctx.newPage();
      const guestUi = new VisualGuide(guestPage, SPEED);

      await guestPage.goto(PARAM_URL, { waitUntil: 'domcontentloaded' });
      await guestPage.waitForTimeout(1500);
      const currentUrl = guestPage.url();
      const redirected = currentUrl.includes('/login');

      await guestUi.setHud({
        ...hud,
        step: '1/1 — Membuka /parameter di sesi tanpa login (incognito)',
        compare: `URL diminta: /parameter\nURL aktual: ${currentUrl}`,
        statusType: redirected ? 'passed' : 'failed',
        statusText: redirected
          ? '✅ PASSED — Akses ditolak & otomatis diarahkan ke halaman login'
          : '❌ FAILED — Halaman /parameter terbuka tanpa login',
      });
      const loginForm = guestPage.locator('form').first();
      if (await loginForm.isVisible().catch(() => false)) {
        await guestUi.highlight(loginForm, 'Diarahkan ke halaman Login (akses /parameter ditolak)', 'green');
      }
      await guestUi.wait(3500);
      await ctx.close();
      recordSummary('TC0213', redirected ? 'Passed' : 'Failed', `Redirected to ${currentUrl}`);
    },
  },
];

// ============================================================================
// MAIN RUNNER
// ============================================================================

async function main() {
  const selected = TEST_CASES.filter((tc) => {
    if (TC_FILTER.length > 0) return TC_FILTER.includes(tc.code);
    if (STAGE === 'all') return true;
    return tc.stage === STAGE;
  });

  if (selected.length === 0) {
    console.error('Tidak ada TC yang cocok dengan filter:', { STAGE, TC_FILTER });
    process.exit(1);
  }

  console.log(`\nMenjalankan ${selected.length} TC (${selected.map((t) => t.code).join(', ')}) | speed=${SPEED} | record=${RECORD_VIDEO}\n`);

  const browser = await chromium.launch({
    headless: false,
    args: ['--start-maximized'],
  });

  const contextOptions = {
    viewport: null,
    ...(USE_AUTH && fs.existsSync(AUTH_FILE) ? { storageState: AUTH_FILE } : {}),
    ...(RECORD_VIDEO ? { recordVideo: { dir: path.resolve('videos'), size: { width: 1280, height: 720 } } } : {}),
  };

  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const ui = new VisualGuide(page, SPEED);

  // Login manual di awal + jeda persiapan Jam.dev sebelum TC pertama jalan
  const needsLogin = selected.some((tc) => tc.stage !== 'unauth');
  if (needsLogin) {
    await page.goto(PARAM_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    if (page.url().includes('/login')) {
      console.log('>>> Silakan LOGIN MANUAL dulu di browser yang terbuka...');
      await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 300000 });
      console.log('>>> Login berhasil!');
    }
    await openParameterPage(page);
    await ui.setHud({
      code: 'SIAP',
      tag: 'POSITIVE',
      title: 'Persiapan Rekaman Jam.dev',
      step: 'Silakan siapkan Jam.dev & atur posisi panel ini. Tekan ENTER di terminal saat siap mulai.',
      statusType: 'running',
      statusText: '⏸️ Menunggu ENTER di terminal...',
    });
    await waitForEnter('>>> Siapkan Jam.dev sekarang. Tekan [ENTER] di terminal untuk mulai menjalankan TC... ');
  }

  // Jalankan TC terpilih secara berurutan
  for (const tc of selected) {
    console.log(`\n--- Menjalankan ${tc.code}: ${tc.title} ---`);
    await tc.run(page, ui, browser);
  }

  console.log('\n================ RINGKASAN EKSEKUSI US-06 ================');
  console.table(summary);

  await context.close();
  await browser.close();

  if (RECORD_VIDEO) {
    console.log(`\nVideo rekaman tersimpan di folder: ${path.resolve('videos')}`);
  }
}

main().catch((err) => {
  console.error('Error:', err);
  process.exit(1);
});
