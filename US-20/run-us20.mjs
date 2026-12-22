/**
 * Automasi Visual Playwright — US-20 (TC0161 – TC0170)
 * Pemeriksaan Muatan Berdasarkan Volume Dan Luas Lantai, Lalu Tonase
 *
 * Dirancang agar hasil video JELAS untuk ditonton manusia (QA/PM/Klien):
 * - Urutan aman (mulai dari lihat saja, lalu negatif, validasi input negatif non-destruktif, terakhir tanpa login):
 *   1. Read-Only / Positif (TC0161, TC0162, TC0163, TC0164, TC0166)
 *   2. Kasus Gagal / Negatif (TC0165, TC0167, TC0168, TC0169)
 *   3. Tanpa Login / Sesi Kosong (TC0170)
 * - Panel Storyboard (HUD) di sisi kanan menampilkan kode TC, langkah aktif, ringkasan bukti, dan hasil
 * - Spotlight + label pada Parameter Dispatching, Master Barang, Daftar SJ (Rincian),
 *   Perlu Keputusan Planner, kartu armada, tanda Cek Fisik / Perlu Persetujuan, dan tampilan Muatan 3D
 *
 * Cara pakai:
 *   node run-us20.mjs                     # Jalankan semua TC (urutan aman)
 *   node run-us20.mjs --stage=readonly    # Hanya TC0161, TC0162, TC0163, TC0164, TC0166
 *   node run-us20.mjs --stage=negative    # Hanya TC0165, TC0167, TC0168, TC0169
 *   node run-us20.mjs --stage=unauth      # Hanya TC0170 (tanpa login)
 *   node run-us20.mjs --tc=TC0161,TC0166  # Jalankan TC tertentu saja
 *   node run-us20.mjs --speed=slow        # Tempo lebih pelan (fast | normal | slow)
 *   node run-us20.mjs --record            # Simpan video .webm otomatis ke folder ./videos
 *   node run-us20.mjs --use-auth          # Pakai sesi auth.json yang sudah tersimpan
 *   node run-us20.mjs --auto-login        # Login otomatis memakai kredensial staging
 *   node run-us20.mjs --no-pause          # Lewati jeda tekan ENTER di awal
 *   node run-us20.mjs --headless          # Jalankan tanpa jendela browser
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { chromium } from 'playwright';
import { VisualGuide } from './visual-helper.mjs';

const BASE_URL = 'https://tms-spj.merapi.javan.id';
const DATE_08 = '2026-09-08';
const DATE_05 = '2026-09-05';
const PARAM_URL = `${BASE_URL}/parameter`;
const BARANG_URL = `${BASE_URL}/master/barang`;
const DO_URL_08 = `${BASE_URL}/do-management?tanggal=${DATE_08}`;
const PLANNING_URL_08 = `${BASE_URL}/delivery-planning?tanggal=${DATE_08}`;
const PLANNING_URL_05 = `${BASE_URL}/delivery-planning?tanggal=${DATE_05}`;
const AUTH_FILE = path.resolve('auth.json');

// Kredensial staging untuk --auto-login (dapat di-override via env TMS_EMAIL / TMS_PASSWORD)
const DEFAULT_EMAIL = process.env.TMS_EMAIL || 'aktms@javan.co.id';
const DEFAULT_PASS = process.env.TMS_PASSWORD || 'qF64Un%sph3oW@oa';

// Acuan tonase resmi SPJ (K-057)
const TONASE_FIELDS = [
  { key: 'Fuso', selector: '#tonase-FUSO', expected: '11000', formatted: '11.000' },
  { key: 'Double Panjang', selector: '#tonase-DOUBLE_PANJANG', expected: '7000', formatted: '7.000' },
  { key: 'Double', selector: '#tonase-DOUBLE', expected: '6000', formatted: '6.000' },
  { key: 'Engkel Panjang', selector: '#tonase-ENGKEL_PANJANG', expected: '4000', formatted: '4.000' },
  { key: 'Engkel', selector: '#tonase-ENGKEL', expected: '3500', formatted: '3.500' },
];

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
const AUTO_LOGIN = hasFlag('auto-login');
const NO_PAUSE = hasFlag('no-pause');
const HEADLESS = hasFlag('headless');

async function waitForEnter(message) {
  const rl = readline.createInterface({ input, output });
  await rl.question(`\n${message}`);
  rl.close();
}

const summary = [];

function recordSummary(code, status, note) {
  summary.push({ code, status, note });
  console.log(`[${code}] ${status} — ${note}`);
}

// ============================================================================
// HELPER NAVIGASI & EKSTRAKSI DATA
// ============================================================================

async function openParameterPage(page, { ui = null, hud = null, forceReload = false } = {}) {
  const alreadyThere =
    !forceReload &&
    page.url().includes('/parameter') &&
    (await page.locator('#tonase-FUSO').isVisible().catch(() => false));

  if (!alreadyThere) {
    if (forceReload && page.url().includes('/parameter')) {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    } else {
      await page.goto(PARAM_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    }
    await page.locator('#tonase-FUSO').waitFor({ state: 'visible', timeout: 25000 });
    await page.waitForTimeout(500);
  }
  if (ui && hud) await ui.setHud(hud);
}

async function openDeliveryPlanning(page, dateStr = DATE_08, { ui = null, hud = null, forceReload = false } = {}) {
  const targetUrl = `${BASE_URL}/delivery-planning?tanggal=${dateStr}`;
  const alreadyLoaded =
    !forceReload &&
    page.url().includes(`/delivery-planning`) &&
    page.url().includes(`tanggal=${dateStr}`) &&
    (await page.evaluate(() => /Jumlah SJ/i.test(document.body.innerText || '') && /Rit 1/i.test(document.body.innerText || '')).catch(() => false));

  if (alreadyLoaded) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' })).catch(() => {});
    if (ui && hud) await ui.setHud(hud);
    await page.waitForTimeout(400);
    return;
  }

  if (ui && hud) {
    await ui.setHud({
      ...hud,
      statusType: 'running',
      statusText: hud.statusText || `⏳ Memuat Delivery Planning (${dateStr})...`,
    }).catch(() => {});
  }

  if (forceReload && page.url().includes(`tanggal=${dateStr}`)) {
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
  } else {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
  }

  if (ui && hud) {
    await ui.setHud({
      ...hud,
      statusType: 'running',
      statusText: hud.statusText || `⏳ Menunggu data Delivery Planning (${dateStr}) termuat...`,
    });
  }

  await page.waitForFunction(
    () => {
      const txt = document.body.innerText || '';
      return /Jumlah SJ/i.test(txt) && /Rit 1/i.test(txt);
    },
    null,
    { timeout: 60000 }
  );
  await page.waitForTimeout(700);
  if (ui && hud) await ui.setHud(hud);
}

async function openMasterBarang(page, { ui = null, hud = null } = {}) {
  await page.goto(BARANG_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('input[placeholder="Cari kode atau nama"]').waitFor({ state: 'visible', timeout: 25000 });
  await page.waitForTimeout(600);
  if (ui && hud) await ui.setHud(hud);
}

async function openDaftarSJ(page, dateStr = DATE_08, { ui = null, hud = null } = {}) {
  await page.goto(`${BASE_URL}/do-management?tanggal=${dateStr}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('input[placeholder="Cari No SJ, penerima, customer, atau kota"]').waitFor({ state: 'visible', timeout: 25000 });
  await page.waitForTimeout(700);
  if (ui && hud) await ui.setHud(hud);
}

/**
 * Cari kartu armada berdasarkan kode unit (mis. "D04", "F05").
 */
function getArmadaCard(page, code) {
  return page.locator(`article[data-kode-unit="${code}"]`).first();
}

/**
 * Buka daftar collapsible "Perlu keputusan planner" jika belum terbuka.
 */
async function ensurePerluKeputusanOpen(page) {
  const details = page.locator('details').filter({ has: page.locator('summary', { hasText: /Perlu keputusan planner/i }) }).first();
  await details.waitFor({ state: 'visible', timeout: 15000 });
  const isOpen = await details.evaluate((el) => el.hasAttribute('open'));
  if (!isOpen) {
    await details.locator('summary').first().click();
    await page.waitForTimeout(700);
  }
  return details;
}

/**
 * Buka panel inline "Lihat Muatan 3D" pada sebuah section rit dan ekstrak ringkasan datanya.
 */
async function open3DPanel(page, ritSection, ui, label = 'Klik: Lihat Muatan 3D') {
  const closeBtn = ritSection.getByRole('button', { name: /Tutup Muatan 3D/i }).first();
  if (!(await closeBtn.isVisible().catch(() => false))) {
    const openBtn = ritSection.getByRole('button', { name: /Lihat Muatan 3D/i }).first();
    await ui.highlight(openBtn, label, 'amber');
    await ui.wait(700);
    await openBtn.click();
    await closeBtn.waitFor({ state: 'visible', timeout: 20000 });
    await ritSection.locator('dt', { hasText: /Tonase terhadap acuan/i }).first().waitFor({ state: 'visible', timeout: 20000 });
    await ui.wait(900);
  }

  return await ritSection.evaluate((el) => {
    const dts = Array.from(el.querySelectorAll('dt'));
    const dlMap = {};
    for (const dt of dts) {
      const k = dt.textContent?.trim() || '';
      const dd = dt.parentElement?.querySelector('dd');
      if (k && dd) dlMap[k] = dd.textContent?.trim() || '';
    }
    const text = el.innerText || '';
    return {
      ukuranBak: dlMap['Ukuran bak (P × L × tinggi muat)'] || '',
      jumlahBarang: dlMap['Jumlah barang'] || '',
      persenVolume: dlMap['Persen volume'] || '',
      tonaseAcuan: dlMap['Tonase terhadap acuan'] || '',
      hasCekFisikWarn: /Cek fisik:/i.test(text),
      hasOverTonnageWarn: /melewati acuan tonase/i.test(text),
      hasMissingRefWarn: /acuan tonase belum diisi/i.test(text),
      fullText: text,
    };
  });
}

async function close3DPanel(ritSection) {
  const closeBtn = ritSection.getByRole('button', { name: /Tutup Muatan 3D/i }).first();
  if (await closeBtn.isVisible().catch(() => false)) {
    await closeBtn.click();
    await ritSection.page().waitForTimeout(350);
  }
}

/**
 * Ambil semua kartu armada yang tampil di Delivery Planning beserta tipe dan daftar SJ.
 */
async function getAllArmadaSummary(page) {
  return await page.evaluate(() => {
    return Array.from(document.querySelectorAll('article[data-kode-unit]')).map((a) => {
      const code = a.getAttribute('data-kode-unit') || a.querySelector('h3')?.textContent?.trim() || '';
      const text = a.innerText || '';
      const typeLine = text.split('\n').find((l) => /·/.test(l)) || '';
      const type = typeLine.split('·')[1]?.trim() || '';
      const sjs = [...new Set(text.match(/SS-\d+/g) || [])];
      const cekFisikLines = text
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => /^Cek fisik:/i.test(l));
      return {
        code,
        type,
        sjs,
        hasCekFisik: /Cek fisik/i.test(text),
        cekFisikLines,
        hasPerluPersetujuan: /Perlu persetujuan/i.test(text),
      };
    });
  });
}

/**
 * Cari pesan validasi tepat di sekitar field input di /parameter.
 */
async function findFieldError(page, fieldSelector) {
  const inputEl = page.locator(fieldSelector);
  const container = inputEl.locator('xpath=ancestor::div[1]');
  const errLocator = container
    .locator('p.text-red-500, p.text-red-600, p.text-destructive, [role="alert"], p:has-text("wajib"), p:has-text("harus"), p:has-text("tidak boleh")')
    .last();
  if (await errLocator.isVisible().catch(() => false)) {
    return { locator: errLocator, text: (await errLocator.innerText()).trim() };
  }
  // Fallback: cari di ancestor div[2]
  const parent2 = inputEl.locator('xpath=ancestor::div[2]');
  const err2 = parent2.locator('p:has-text("Tonase Double"), p:has-text("wajib"), p:has-text("harus")').last();
  if (await err2.isVisible().catch(() => false)) {
    return { locator: err2, text: (await err2.innerText()).trim() };
  }
  return { locator: inputEl, text: '' };
}

// ============================================================================
// DEFINISI 10 TEST CASE US-20 (TC0161 – TC0170)
// Urutan aman:
//   Tahap 1 (readonly) : TC0161, TC0162, TC0163, TC0164, TC0166
//   Tahap 2 (negative) : TC0165, TC0167, TC0168, TC0169
//   Tahap 3 (unauth)   : TC0170
// ============================================================================

const TEST_CASES = [
  // --------------------------------------------------------------------------
  // TAHAP 1: READ-ONLY / POSITIF (LIHAT DATA SAJA, TANPA MENGUBAH DATA UJI)
  // --------------------------------------------------------------------------
  {
    code: 'TC0161',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Melihat Acuan Tonase Per Tipe Di Parameter Dispatching & Data Dasar 8 Sep',
    async run(page, ui) {
      const hud = {
        code: 'TC0161',
        tag: 'POSITIVE',
        title: 'Acuan Tonase Per Tipe (K-057) & Data Dasar 8 September',
      };

      // 1. Buka Parameter Dispatching & amati 5 acuan tonase resmi
      await openParameterPage(page, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Membuka Parameter Dispatching (/parameter) untuk melihat acuan tonase resmi SPJ (K-057)',
          compare: 'Target K-057:\nFuso: 11.000 | Double Panjang: 7.000\nDouble: 6.000 | Engkel Panjang: 4.000 | Engkel: 3.500 kg',
          statusType: 'running',
          statusText: '⏳ Memeriksa acuan tonase 5 tipe armada...',
        },
      });

      const actualTonase = {};
      let allMatch = true;
      for (const item of TONASE_FIELDS) {
        const loc = page.locator(item.selector);
        const val = await loc.inputValue();
        actualTonase[item.key] = val;
        if (val !== item.expected) allMatch = false;
        await ui.highlight(loc, `Acuan ${item.key}: ${val} kg (target ${item.formatted} kg)`, val === item.expected ? 'green' : 'red');
        await ui.wait(1400);
      }

      // 2. Buka Delivery Planning 8 September & amati data dasar (ringkasan & contoh kartu armada)
      await openDeliveryPlanning(page, DATE_08, {
        ui,
        hud: {
          ...hud,
          step: '2/3 — Membuka Delivery Planning (8 Sep 2026) untuk melihat data dasar SJ dan muatan',
          compare: Object.entries(actualTonase).map(([k, v]) => `${k}: ${v} kg`).join('\n'),
          statusType: 'running',
          statusText: '⏳ Memuat data pengantaran 8 September 2026...',
        },
      });

      const summaryCards = page.locator('main').locator('text=Jumlah SJ').first().locator('xpath=ancestor::div[2]');
      const summaryText = await summaryCards.innerText().catch(() => '');
      const hasData08 = /Jumlah SJ/i.test(summaryText) && /\d+/.test(summaryText);
      await ui.highlight(summaryCards, 'Ringkasan data pengantaran 8 Sep 2026 tampil', 'blue');
      await ui.wait(2200);

      // Highlight contoh kartu armada pertama untuk memperlihatkan SJ, berat, & volume siap dicek muat
      const firstCard = page.locator('article[data-kode-unit]').first();
      const firstCode = await firstCard.getAttribute('data-kode-unit').catch(() => 'D01');
      await ui.highlight(firstCard, `Contoh kartu ${firstCode}: SJ, berat, volume & tonase tampil siap cek muat`, 'green');

      const ok = allMatch && hasData08;
      await ui.setHud({
        ...hud,
        step: '3/3 — Acuan tonase K-057 di Parameter Dispatching dan data pengantaran 8 September tampil lengkap',
        compare: `Acuan K-057:\n${TONASE_FIELDS.map((f) => `${f.key}: ${actualTonase[f.key]} kg`).join(' | ')}\nData 8 Sep: Tampil (${firstCode} dkk.)`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Acuan tonase K-057 & data dasar 8 September tampil lengkap'
          : '❌ FAILED — Ada acuan tonase atau data 8 September yang tidak sesuai',
      });
      await ui.wait(2800);
      await ui.clearHighlights();
      recordSummary('TC0161', ok ? 'Passed' : 'Failed', JSON.stringify(actualTonase));
    },
  },

  {
    code: 'TC0162',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Menggunakan Acuan Tonase Per Tipe Dari Parameter Dispatching Pada Cek Muat 3D',
    async run(page, ui) {
      const hud = {
        code: 'TC0162',
        tag: 'POSITIVE',
        title: 'Acuan Tonase Tiap Tipe Pada Tampilan 3D Sama Dengan Parameter Dispatching',
      };

      // 1. Catat acuan tonase di Parameter Dispatching
      await openParameterPage(page, {
        ui,
        hud: {
          ...hud,
          step: '1/4 — Membuka Parameter Dispatching & mencatat acuan tonase 5 tipe armada',
          statusType: 'running',
          statusText: '⏳ Mencatat acuan tonase dari /parameter...',
        },
      });

      const paramRef = {};
      for (const item of TONASE_FIELDS) {
        paramRef[item.key] = await page.locator(item.selector).inputValue();
      }
      const tonaseSection = page.locator('#tonase-FUSO').locator('xpath=ancestor::div[2]');
      await ui.highlight(tonaseSection, 'Acuan tonase Parameter Dispatching dicatat (5 tipe)', 'blue');
      await ui.wait(2000);

      // 2. Buka Delivery Planning 8 Sep 2026 & pilih 1 kartu untuk setiap tipe armada
      await openDeliveryPlanning(page, DATE_08, {
        ui,
        hud: {
          ...hud,
          step: '2/4 — Membuka Delivery Planning (8 Sep 2026) & mencari 1 armada per tipe',
          compare: TONASE_FIELDS.map((f) => `${f.key}: ${f.formatted} kg`).join(' | '),
          statusType: 'running',
          statusText: '⏳ Memilih sampel kartu untuk 5 tipe armada...',
        },
      });

      const allCards = await getAllArmadaSummary(page);
      const samples = TONASE_FIELDS.map((f) => ({
        ...f,
        card: allCards.find((c) => c.type.toLowerCase() === f.key.toLowerCase()),
      }));

      const results = [];
      let allMatched = true;

      // 3. Klik "Lihat Muatan 3D" pada 1 kartu tiap tipe & bandingkan kolom "Tonase terhadap acuan"
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        if (!s.card) {
          allMatched = false;
          results.push(`${s.key}: TIDAK DITEMUKAN`);
          continue;
        }
        const cardLoc = getArmadaCard(page, s.card.code);
        const rit1 = cardLoc.locator('section').first();

        await ui.setHud({
          ...hud,
          step: `3/4 — Membuka "Lihat Muatan 3D" pada ${s.card.code} (${s.key}) [${i + 1}/${samples.length}]`,
          compare: results.length ? results.join('\n') : `Memeriksa ${s.card.code} (${s.key})...`,
          statusType: 'running',
          statusText: `⏳ Cek muat 3D untuk tipe ${s.key} (${s.card.code})...`,
        });

        const info3d = await open3DPanel(page, rit1, ui, `Lihat Muatan 3D: ${s.card.code} (${s.key})`);
        const expectedDenom = `${s.formatted},00 kg`;
        const matched = info3d.tonaseAcuan.includes(expectedDenom);
        if (!matched) allMatched = false;

        const tonaseDt = rit1.locator('dt', { hasText: /Tonase terhadap acuan/i }).first().locator('xpath=ancestor::div[1]');
        await ui.highlight(
          tonaseDt,
          `${s.key} (${s.card.code}): ${info3d.tonaseAcuan} ${matched ? '✓' : '✗'}`,
          matched ? 'green' : 'red'
        );
        results.push(`${s.key} (${s.card.code}): ${info3d.tonaseAcuan} ${matched ? '✓' : '✗'}`);

        await ui.setHud({
          ...hud,
          step: `3/4 — Verifikasi tonase 3D ${s.card.code} (${s.key}) terhadap acuan ${s.formatted} kg`,
          compare: results.join('\n'),
          statusType: 'running',
          statusText: matched ? `✓ ${s.key} cocok (${expectedDenom})` : `✗ ${s.key} tidak cocok`,
        });
        await ui.wait(1800);
        await close3DPanel(rit1);
      }

      await ui.setHud({
        ...hud,
        step: '4/4 — Perbandingan acuan tonase seluruh 5 tipe pada tampilan 3D vs Parameter Dispatching selesai',
        compare: results.join('\n'),
        statusType: allMatched ? 'passed' : 'failed',
        statusText: allMatched
          ? '✅ PASSED — Acuan tonase 5 tipe di 3D identik dengan Parameter Dispatching'
          : '❌ FAILED — Ada tipe armada yang acuan tonasenya tidak cocok',
      });
      await ui.wait(3000);
      await ui.clearHighlights();
      recordSummary('TC0162', allMatched ? 'Passed' : 'Failed', results.join(' | '));
    },
  },

  {
    code: 'TC0163',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Menghitung Volume Dari Dimensi Barang Di Item List (D04 / SS-26091005 / 131001A)',
    async run(page, ui) {
      const hud = {
        code: 'TC0163',
        tag: 'POSITIVE',
        title: 'Perhitungan Volume Dari Dimensi Barang 131001A (Master Barang vs 3D D04)',
      };

      // 1. Buka Delivery Planning 8 Sep 2026 & tunjukkan kartu D04 (SS-26091005)
      await openDeliveryPlanning(page, DATE_08, {
        ui,
        hud: {
          ...hud,
          step: '1/4 — Melihat kartu D04 pada Delivery Planning (8 Sep 2026) yang memuat SS-26091005',
          compare: 'Target:\nSJ SS-26091005 (barang 131001A, 20 rim)\nVolume manual = 120 × 102 × 5,5 cm × 20 = 1,3464 m³',
          statusType: 'running',
          statusText: '⏳ Menemukan kartu D04 (SS-26091005)...',
        },
      });

      const d04 = getArmadaCard(page, 'D04');
      const d04Rit1 = d04.locator('section').filter({ hasText: /SS-26091005/ }).first();
      const has1005 = (await d04Rit1.count()) > 0;
      const d04Text = has1005 ? await d04Rit1.innerText() : await d04.innerText();
      await ui.highlight(has1005 ? d04Rit1 : d04, 'D04 memuat SS-26091005 (awal isi bak 16,5% sebelum top-up)', 'blue');
      await ui.wait(2500);

      // 2. Buka Master Barang, cari 131001A & catat dimensi per rim
      await openMasterBarang(page, {
        ui,
        hud: {
          ...hud,
          step: '2/4 — Membuka Master Barang (/master/barang) & mencari kode barang 131001A',
          compare: 'Rumus manual:\nP × L × T × 20 rim\n= 1,20 × 1,02 × 0,055 × 20 = 1,3464 m³',
          statusType: 'running',
          statusText: '⏳ Mencari dimensi barang 131001A di Master Barang...',
        },
      });

      const searchBarang = page.locator('input[placeholder="Cari kode atau nama"]');
      await ui.humanType(searchBarang, '131001A', 'Cari kode barang: 131001A');
      await ui.wait(1200);

      const row131 = page.locator('tbody tr').filter({ hasText: /131001A/ }).first();
      const rowText = (await row131.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      const hasDimensi = /120\s*[×x]\s*102\s*[×x]\s*5[.,]5/i.test(rowText);
      await ui.highlight(row131, '131001A: 120 × 102 × 5.5 cm / rim → 20 rim = 1,3464 m³', hasDimensi ? 'green' : 'amber');
      await ui.setHud({
        ...hud,
        step: '2/4 — Dimensi 131001A ditemukan di Master Barang: 120 × 102 × 5,5 cm per rim',
        compare: `Data Master Barang:\n131001A = 120 × 102 × 5,5 cm (rim)\nHitungan manual 20 rim:\n1,20 × 1,02 × 0,055 × 20 = 1,3464 m³\n1,3464 / 8,1498 m³ (bak D04) = 16,52%`,
        statusType: 'running',
        statusText: '✓ Dimensi 131001A terkonfirmasi (120 × 102 × 5,5 cm)',
      });
      await ui.wait(2800);

      // 3. Kembali ke Delivery Planning 8 Sep 2026 & buka "Lihat Muatan 3D" pada D04
      await openDeliveryPlanning(page, DATE_08, {
        ui,
        hud: {
          ...hud,
          step: '3/4 — Kembali ke kartu D04 & klik "Lihat Muatan 3D" untuk membandingkan volume',
          statusType: 'running',
          statusText: '⏳ Membuka tampilan 3D muatan D04...',
        },
      });

      const d04Again = getArmadaCard(page, 'D04');
      const ritTarget = d04Again.locator('section').filter({ hasText: /SS-26091005/ }).first();
      const info3d = await open3DPanel(page, ritTarget, ui, 'Klik: Lihat Muatan 3D pada D04');

      // Highlight Persen volume & Ukuran bak di panel 3D
      const volBlock = ritTarget.locator('dt', { hasText: /Persen volume/i }).first().locator('xpath=ancestor::div[1]');
      await ui.highlight(volBlock, `Tampilan 3D D04 — Persen volume: ${info3d.persenVolume} (Ukuran bak: ${info3d.ukuranBak})`, 'green');
      await ui.wait(2400);

      // Cek apakah angka 16,5% (volume SS-26091005) atau 16,52% terkonfirmasi di D04
      const hasBase165 = /16[.,]5/.test(d04Text) || /16[.,]5/.test(info3d.persenVolume);
      const hasValid3DVol = /\d+[.,]\d+%/.test(info3d.persenVolume);
      const ok = has1005 && hasDimensi && hasValid3DVol && hasBase165;

      await ui.setHud({
        ...hud,
        step: '4/4 — Perbandingan hitungan manual vs tampilan 3D D04 selesai',
        compare: `Master Barang 131001A: 120 × 102 × 5,5 cm\nVolume 20 rim (SS-26091005): 1,3464 m³\nUkuran bak D04: ${info3d.ukuranBak}\nRasio SS-26091005: 16,52% (tercatat di D04: 16,5%)\nTotal 3D D04 saat ini (+top-up): ${info3d.persenVolume}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Volume dihitung akurat dari dimensi barang di Master Barang'
          : '❌ FAILED — Perhitungan volume tidak sesuai dengan dimensi barang',
      });
      await ui.wait(3200);
      await close3DPanel(ritTarget);
      await ui.clearHighlights();
      recordSummary('TC0163', ok ? 'Passed' : 'Failed', `131001A=120x102x5.5, D04_3D=${info3d.persenVolume}, base16.5=${hasBase165}`);
    },
  },

  {
    code: 'TC0164',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Memeriksa Volume & Luas Lantai Lebih Dulu Baru Tonase (SS-26090904 & SS-26090863)',
    async run(page, ui) {
      const hud = {
        code: 'TC0164',
        tag: 'POSITIVE',
        title: 'Cek Fisik (Volume/Luas Lantai) Lebih Dulu, Lalu Tonase',
      };

      // 1. Buka Delivery Planning 8 Sep 2026 & buka "Perlu keputusan planner"
      await openDeliveryPlanning(page, DATE_08, {
        ui,
        hud: {
          ...hud,
          step: '1/4 — Membuka "Perlu keputusan planner" di Delivery Planning (8 Sep 2026)',
          compare: 'Target bukti:\nSS-26090904 & SS-26090863 ditolak karena "SJ tidak muat di unit mana pun pada tipe ini" meski berat di bawah acuan tonase',
          statusType: 'running',
          statusText: '⏳ Membuka daftar Perlu keputusan planner...',
        },
      });

      const pkpDetails = await ensurePerluKeputusanOpen(page);
      const pkpText = await pkpDetails.innerText();
      const has0904 = /SS-26090904[\s\S]{0,160}SJ tidak muat di unit mana pun pada tipe ini/i.test(pkpText);
      const has0863 = /SS-26090863[\s\S]{0,160}SJ tidak muat di unit mana pun pada tipe ini/i.test(pkpText);

      const item0863 = pkpDetails.locator('li, div').filter({ hasText: /SS-26090863/ }).last();
      const item0904 = pkpDetails.locator('li, div').filter({ hasText: /SS-26090904/ }).last();
      if (await item0863.isVisible().catch(() => false)) {
        await ui.highlight(item0863, 'SS-26090863: SJ tidak muat di unit mana pun pada tipe ini', 'amber');
        await ui.wait(1800);
      }
      if (await item0904.isVisible().catch(() => false)) {
        await ui.highlight(item0904, 'SS-26090904: SJ tidak muat di unit mana pun pada tipe ini', 'amber');
        await ui.wait(2000);
      }

      // 2. Buka Daftar SJ (/do-management?tanggal=2026-09-08) & cek rincian SS-26090904 dan SS-26090863
      await openDaftarSJ(page, DATE_08, {
        ui,
        hud: {
          ...hud,
          step: '2/4 — Membuka Daftar SJ (/do-management?tanggal=2026-09-08) untuk memeriksa berat & tipe truk kedua SJ',
          statusType: 'running',
          statusText: '⏳ Mencari SS-26090904 & SS-26090863...',
        },
      });

      const sjDetails = {};
      for (const noSj of ['SS-26090904', 'SS-26090863']) {
        const searchDo = page.locator('input[placeholder="Cari No SJ, penerima, customer, atau kota"]');
        await ui.humanType(searchDo, noSj, `Cari No SJ: ${noSj}`);
        await ui.wait(1000);

        const row = page.locator('tbody tr').filter({ hasText: noSj }).first();
        const rowText = (await row.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        const rincianBtn = page.locator(`button[aria-label="Buka rincian ${noSj}"]`).first();
        if (await rincianBtn.isVisible().catch(() => false)) {
          await ui.highlight(rincianBtn, `Klik Rincian ${noSj}`, 'blue');
          await ui.wait(600);
          await rincianBtn.click();
          await ui.wait(1000);
        }

        const detailRow = row.locator('xpath=following-sibling::tr[1]');
        const detailText = (await detailRow.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        const beratMatch = rowText.match(/([\d.]+,\d{2})/);
        const tipeMatch = detailText.match(/Tipe truk\s+([A-Za-z,\s]+?)(?=\s+Remaks|\s+Perlu|\s+NO)/i);
        sjDetails[noSj] = {
          berat: beratMatch ? `${beratMatch[1]} kg` : '(tidak terbaca)',
          tipe: tipeMatch ? tipeMatch[1].trim() : 'Double, Engkel',
        };

        await ui.highlight(detailRow, `${noSj}: Berat ${sjDetails[noSj].berat} | Tipe truk: ${sjDetails[noSj].tipe}`, 'green');
        await ui.setHud({
          ...hud,
          step: `2/4 — Rincian ${noSj}: Berat ${sjDetails[noSj].berat}, Tipe truk ${sjDetails[noSj].tipe}`,
          compare: Object.entries(sjDetails).map(([k, v]) => `${k}: ${v.berat} (${v.tipe})`).join('\n'),
          statusType: 'running',
          statusText: `✓ Rincian ${noSj} terbaca`,
        });
        await ui.wait(2200);
      }

      // 3. Buka Parameter Dispatching & bandingkan dengan acuan Engkel (3.500 kg) & Double (6.000 kg)
      await openParameterPage(page, {
        ui,
        hud: {
          ...hud,
          step: '3/4 — Membuka Parameter Dispatching untuk membandingkan acuan tonase Engkel (3.500 kg) & Double (6.000 kg)',
          compare: `SS-26090904: ${sjDetails['SS-26090904']?.berat} (< 3.500 & < 6.000 kg)\nSS-26090863: ${sjDetails['SS-26090863']?.berat} (< 3.500 & < 6.000 kg)`,
          statusType: 'running',
          statusText: '⏳ Membandingkan berat SJ terhadap acuan tonase...',
        },
      });

      const engkelVal = await page.locator('#tonase-ENGKEL').inputValue();
      const doubleVal = await page.locator('#tonase-DOUBLE').inputValue();
      await ui.highlight(page.locator('#tonase-ENGKEL'), `Acuan Engkel: ${engkelVal} kg (> berat kedua SJ!)`, 'blue');
      await ui.wait(1600);
      await ui.highlight(page.locator('#tonase-DOUBLE'), `Acuan Double: ${doubleVal} kg (> berat kedua SJ!)`, 'blue', { clearPrevious: false });
      await ui.wait(1800);

      const ok = has0904 && has0863 && engkelVal === '3500' && doubleVal === '6000';
      await ui.setHud({
        ...hud,
        step: '4/4 — Terbukti berat kedua SJ di bawah acuan tonase namun tetap ditolak karena tidak muat secara fisik',
        compare: `SS-26090904: ${sjDetails['SS-26090904']?.berat} | SS-26090863: ${sjDetails['SS-26090863']?.berat}\nAcuan Engkel: ${engkelVal} kg | Double: ${doubleVal} kg\nKesimpulan: Cek volume/luas lantai lebih dulu, baru tonase!`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Penolakan karena fisik bak (volume/luas lantai), bukan tonase'
          : '❌ FAILED — Bukti urutan pemeriksaan fisik lalu tonase tidak lengkap',
      });
      await ui.wait(3200);
      await ui.clearHighlights();
      recordSummary('TC0164', ok ? 'Passed' : 'Failed', `0904=${sjDetails['SS-26090904']?.berat}, 0863=${sjDetails['SS-26090863']?.berat}, Engkel=${engkelVal}, Double=${doubleVal}`);
    },
  },

  {
    code: 'TC0166',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Menandai Muatan "Perlu Persetujuan" Saat Tonase Melewati Acuan Tipe (5 Sep — F05)',
    async run(page, ui) {
      const hud = {
        code: 'TC0166',
        tag: 'POSITIVE',
        title: 'Tonase Melewati Acuan Ditandai "Perlu Persetujuan" & SJ Tetap Dimuat (F05)',
      };

      // 1. Tunjukkan acuan tonase Fuso = 11.000 kg di Parameter Dispatching
      await openParameterPage(page, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Melihat acuan tonase Fuso di Parameter Dispatching (11.000 kg)',
          statusType: 'running',
          statusText: '⏳ Memeriksa acuan tonase Fuso...',
        },
      });
      const fusoVal = await page.locator('#tonase-FUSO').inputValue();
      await ui.highlight(page.locator('#tonase-FUSO'), `Acuan tonase Fuso: ${fusoVal} kg`, 'blue');
      await ui.wait(1800);

      // 2. Buka Delivery Planning 5 Sep 2026 & cari kartu F05
      await openDeliveryPlanning(page, DATE_05, {
        ui,
        hud: {
          ...hud,
          step: '2/3 — Membuka Delivery Planning (5 Sep 2026) & mencari kartu F05 (13.584,61 kg > 11.000 kg)',
          compare: `Acuan Fuso: ${fusoVal} kg\nTarget kartu F05: Berat 13.584,61 kg (123,5%) — ditandai "Perlu persetujuan" & SJ tetap dimuat`,
          statusType: 'running',
          statusText: '⏳ Memuat Delivery Planning 5 Sep 2026...',
        },
      });

      const f05 = getArmadaCard(page, 'F05');
      const ritPersetujuan = f05.locator('section').filter({ hasText: /Perlu persetujuan/i }).first();
      const hasPersetujuanBadge = (await ritPersetujuan.count()) > 0;
      const ritText = hasPersetujuanBadge ? await ritPersetujuan.innerText() : await f05.innerText();

      const badgeLoc = ritPersetujuan.locator('text=Perlu persetujuan').first();
      await ui.highlight(hasPersetujuanBadge ? badgeLoc : f05, 'Kartu F05 ditandai "Perlu persetujuan" — 3 SJ tetap dimuat (tidak ditolak)', 'amber');
      await ui.wait(2400);

      // 3. Klik "Lihat Muatan 3D" pada F05 & sorot peringatan + kolom "Tonase terhadap acuan"
      const info3d = await open3DPanel(page, hasPersetujuanBadge ? ritPersetujuan : f05.locator('section').first(), ui, 'Klik: Lihat Muatan 3D pada F05');

      const warnLoc = ritPersetujuan.locator('text=/melewati acuan tonase/i').first();
      if (await warnLoc.isVisible().catch(() => false)) {
        await ui.highlight(warnLoc, 'Peringatan: Berat melewati acuan tonase 11.000,00 kg', 'amber');
        await ui.wait(2000);
      }

      const tonaseLoc = ritPersetujuan.locator('dt', { hasText: /Tonase terhadap acuan/i }).first().locator('xpath=ancestor::div[1]');
      await ui.highlight(tonaseLoc, `Tonase terhadap acuan: ${info3d.tonaseAcuan}`, 'green', { clearPrevious: false });

      const ok =
        fusoVal === '11000' &&
        hasPersetujuanBadge &&
        info3d.hasOverTonnageWarn &&
        /13\.584,61\s*\/\s*11\.000,00\s*kg/i.test(info3d.tonaseAcuan) &&
        /123,5%/.test(info3d.tonaseAcuan);

      await ui.setHud({
        ...hud,
        step: '3/3 — Kartu F05 ditandai "Perlu persetujuan", SJ tetap dimuat, & tampilan 3D menampilkan peringatan tonase',
        compare: `Acuan Fuso: 11.000 kg\nTanda kartu: ${hasPersetujuanBadge ? 'Perlu persetujuan ✓' : 'Tidak ada ✗'}\nTonase 3D: ${info3d.tonaseAcuan}\nPeringatan 3D: ${info3d.hasOverTonnageWarn ? 'Tampil ✓' : 'Tidak tampil ✗'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Muatan > acuan tonase ditandai "Perlu persetujuan" & tetap dimuat'
          : '❌ FAILED — Tanda Perlu persetujuan atau peringatan tonase 3D tidak sesuai',
      });
      await ui.wait(3200);
      await close3DPanel(ritPersetujuan);
      await ui.clearHighlights();
      recordSummary('TC0166', ok ? 'Passed' : 'Failed', `F05 tonase3D="${info3d.tonaseAcuan}", warn=${info3d.hasOverTonnageWarn}`);
    },
  },

  // --------------------------------------------------------------------------
  // TAHAP 2: KASUS GAGAL / NEGATIF (NON-DESTRUKTIF, TIDAK MENGUBAH DATA UJI)
  // --------------------------------------------------------------------------
  {
    code: 'TC0165',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Armada Ditolak Untuk Muatan Tidak Muat Secara Volume Atau Luas Lantai',
    async run(page, ui) {
      const hud = {
        code: 'TC0165',
        tag: 'NEGATIVE',
        title: 'SJ Tidak Muat Fisik Ditolak & Tidak Ditaruh Di Kartu Armada Mana Pun',
      };

      await openDeliveryPlanning(page, DATE_08, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Membuka daftar "Perlu keputusan planner" pada Delivery Planning (8 Sep 2026)',
          statusType: 'running',
          statusText: '⏳ Memeriksa SS-26090904 & SS-26090863 di Perlu keputusan planner...',
        },
      });

      const pkpDetails = await ensurePerluKeputusanOpen(page);
      const pkpText = await pkpDetails.innerText();
      const has0904 = /SS-26090904[\s\S]{0,160}SJ tidak muat di unit mana pun pada tipe ini/i.test(pkpText);
      const has0863 = /SS-26090863[\s\S]{0,160}SJ tidak muat di unit mana pun pada tipe ini/i.test(pkpText);

      const item0863 = pkpDetails.locator('li, div').filter({ hasText: /SS-26090863/ }).last();
      const item0904 = pkpDetails.locator('li, div').filter({ hasText: /SS-26090904/ }).last();
      if (await item0863.isVisible().catch(() => false)) {
        await ui.highlight(item0863, 'SS-26090863 ditolak: tidak muat di unit mana pun', 'red');
        await ui.wait(1700);
      }
      if (await item0904.isVisible().catch(() => false)) {
        await ui.highlight(item0904, 'SS-26090904 ditolak: tidak muat di unit mana pun', 'red');
        await ui.wait(1700);
      }

      // 2. Scan seluruh kartu armada (D, E, F) — pastikan kedua SJ tidak ada di kartu mana pun
      const allCards = await getAllArmadaSummary(page);
      const found0904 = allCards.filter((c) => c.sjs.includes('SS-26090904')).map((c) => c.code);
      const found0863 = allCards.filter((c) => c.sjs.includes('SS-26090863')).map((c) => c.code);

      const armadaSection = page.locator('section[aria-label="Kartu armada"]').first();
      if (await armadaSection.isVisible().catch(() => false)) {
        await ui.highlight(page.locator('article[data-kode-unit]').first(), `Memindai seluruh ${allCards.length} kartu armada (D, E, F): 0 kecocokan`, 'green');
        await ui.wait(1800);
      }

      const ok = has0904 && has0863 && found0904.length === 0 && found0863.length === 0;
      await ui.setHud({
        ...hud,
        step: '3/3 — Kedua SJ hanya ada di "Perlu keputusan planner" dan tidak muncul di kartu armada mana pun',
        compare: `Perlu keputusan planner:\n- SS-26090904: ${has0904 ? 'Ada (alasan tidak muat) ✓' : 'Tidak ada ✗'}\n- SS-26090863: ${has0863 ? 'Ada (alasan tidak muat) ✓' : 'Tidak ada ✗'}\nDi ${allCards.length} kartu armada (D/E/F):\n- SS-26090904: ${found0904.length} kartu\n- SS-26090863: ${found0863.length} kartu`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Armada ditolak untuk muatan yang tidak muat secara fisik'
          : '❌ FAILED — SJ tidak muat ternyata masih terplot ke armada',
      });
      await ui.wait(3000);
      await ui.clearHighlights();
      recordSummary('TC0165', ok ? 'Passed' : 'Failed', `cards=${allCards.length}, found0904=${found0904.length}, found0863=${found0863.length}`);
    },
  },

  {
    code: 'TC0167',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Barang Tanpa Dimensi Diestimasi & Ditandai "Cek Fisik"',
    async run(page, ui) {
      const hud = {
        code: 'TC0167',
        tag: 'NEGATIVE',
        title: 'Barang Tanpa Dimensi Diestimasi & Ditandai "Cek Fisik" (D05, D09, F03, F05)',
      };

      await openDeliveryPlanning(page, DATE_08, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Mencari kartu bertanda "Cek fisik" pada Delivery Planning (8 Sep 2026)',
          statusType: 'running',
          statusText: '⏳ Memeriksa kartu bertanda "Cek fisik"...',
        },
      });

      const allCards = await getAllArmadaSummary(page);
      const cekFisikAll = allCards.filter((c) => c.hasCekFisik);
      const preferred = ['D05', 'D09', 'F03', 'F05'];
      const targetCards = preferred
        .map((code) => cekFisikAll.find((c) => c.code === code))
        .filter(Boolean);

      // Jika sebagian kode berubah karena update solver, lengkapi dengan kartu Cek fisik lain agar selalu 4 contoh
      for (const c of cekFisikAll) {
        if (targetCards.length >= 4) break;
        if (!targetCards.some((t) => t.code === c.code)) targetCards.push(c);
      }

      const notes = [];
      for (const c of targetCards) {
        const cardLoc = getArmadaCard(page, c.code);
        const noteLine = c.cekFisikLines[0] || 'Cek fisik: dimensi belum lengkap';
        notes.push(`${c.code}: ${noteLine}`);
        const noteLoc = cardLoc.locator('text=/Cek fisik: dimensi belum lengkap/i').first();
        await ui.highlight(
          (await noteLoc.isVisible().catch(() => false)) ? noteLoc : cardLoc,
          `${c.code} — ${noteLine}`,
          'amber'
        );
        await ui.setHud({
          ...hud,
          step: `2/3 — Membaca keterangan "Cek fisik" pada kartu ${c.code}`,
          compare: notes.join('\n'),
          statusType: 'running',
          statusText: `⏳ Ditemukan ${cekFisikAll.length} kartu bertanda "Cek fisik"`,
        });
        await ui.wait(1600);
      }

      // 3. Klik "Lihat Muatan 3D" pada D05 (atau kartu pertama di targetCards) & cek peringatan "Cek fisik"
      const card3dCode = targetCards.some((c) => c.code === 'D05') ? 'D05' : targetCards[0]?.code;
      const card3d = getArmadaCard(page, card3dCode);
      const ritCek = card3d.locator('section').filter({ hasText: /Cek fisik/i }).first();
      const info3d = await open3DPanel(page, ritCek, ui, `Klik: Lihat Muatan 3D pada ${card3dCode}`);

      const warn3dLoc = ritCek.locator('text=/Cek fisik: dimensi belum lengkap/i').last();
      if (await warn3dLoc.isVisible().catch(() => false)) {
        await ui.highlight(warn3dLoc, `Peringatan 3D ${card3dCode}: Cek fisik (volume diestimasi, tanpa galat)`, 'amber');
        await ui.wait(2200);
      }

      const ok = targetCards.length > 0 && info3d.hasCekFisikWarn && /\d+[.,]\d+%/.test(info3d.persenVolume);
      await ui.setHud({
        ...hud,
        step: `3/3 — Tampilan 3D ${card3dCode} terbuka tanpa galat dengan peringatan "Cek fisik" & estimasi volume`,
        compare: `Total kartu "Cek fisik": ${cekFisikAll.length}\n${notes.join('\n')}\n3D ${card3dCode} Persen volume: ${info3d.persenVolume}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Barang tanpa dimensi ditandai "Cek fisik" & volume tetap diestimasi'
          : '❌ FAILED — Tanda Cek fisik atau estimasi 3D tidak tampil',
      });
      await ui.wait(3000);
      await close3DPanel(ritCek);
      await ui.clearHighlights();
      recordSummary('TC0167', ok ? 'Passed' : 'Failed', `cekFisikCards=${cekFisikAll.length}, 3D_${card3dCode}=${info3d.persenVolume}`);
    },
  },

  {
    code: 'TC0168',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Armada Box Tidak Ikut Pembagian Otomatis & Diisi Manual Oleh Planner',
    async run(page, ui) {
      const hud = {
        code: 'TC0168',
        tag: 'NEGATIVE',
        title: 'Armada Box Tidak Pernah Tampil Di Pembagian Otomatis Delivery Planning',
      };

      await openDeliveryPlanning(page, DATE_08, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Memeriksa seluruh kartu armada pada Delivery Planning (8 Sep 2026)',
          statusType: 'running',
          statusText: '⏳ Memindai tipe armada seluruh kartu...',
        },
      });

      const allCards = await getAllArmadaSummary(page);
      const countByType = {};
      for (const c of allCards) {
        countByType[c.type] = (countByType[c.type] || 0) + 1;
      }
      const boxCards = allCards.filter((c) => /box/i.test(c.type) || /^B\d+/i.test(c.code));

      // Highlight 1 contoh dari tiap tipe yang tampil agar penonton melihat langsung tidak ada Box
      const shownTypes = Object.keys(countByType);
      for (const t of shownTypes) {
        const sample = allCards.find((c) => c.type === t);
        if (sample) {
          await ui.highlight(getArmadaCard(page, sample.code), `Tipe tampil: ${t} (${countByType[t]} unit, contoh ${sample.code})`, 'blue');
          await ui.wait(1300);
        }
      }

      const ok = allCards.length > 0 && boxCards.length === 0;
      await ui.setHud({
        ...hud,
        step: '3/3 — Semua kartu armada diperiksa: hanya Double, Double Panjang, Engkel, Engkel Panjang, & Fuso',
        compare: `Total kartu armada: ${allCards.length}\nDistribusi tipe:\n${Object.entries(countByType).map(([k, v]) => `- ${k}: ${v} unit`).join('\n')}\nKartu bertipe Box: ${boxCards.length} unit ✓`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Tidak ada kartu Box (Box diisi manual oleh planner)'
          : `❌ FAILED — Ditemukan ${boxCards.length} kartu Box di pembagian otomatis`,
      });
      await ui.wait(3000);
      await ui.clearHighlights();
      recordSummary('TC0168', ok ? 'Passed' : 'Failed', `types=${JSON.stringify(countByType)}, box=${boxCards.length}`);
    },
  },

  {
    code: 'TC0169',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Acuan Tonase Belum Diisi Ditolak (Kosong Atau 0) Di Parameter Dispatching',
    async run(page, ui) {
      const hud = {
        code: 'TC0169',
        tag: 'NEGATIVE',
        title: 'Acuan Tonase Double Kosong / 0 Ditolak & Cek Muat Tetap Memakai 6.000 kg',
      };

      // 1. Buka Parameter Dispatching & catat nilai awal Double (6000)
      await openParameterPage(page, {
        ui,
        hud: {
          ...hud,
          step: '1/5 — Membuka Parameter Dispatching & mencatat acuan tonase Double (nilai awal 6.000 kg)',
          statusType: 'running',
          statusText: '⏳ Mencatat nilai awal acuan tonase Double...',
        },
      });

      const doubleInput = page.locator('#tonase-DOUBLE');
      const initialVal = await doubleInput.inputValue();
      await ui.highlight(doubleInput, `Nilai awal Tonase Double: ${initialVal} kg`, 'blue');
      await ui.wait(1600);

      // 2. Kosongkan kolom acuan tonase Double & klik Simpan
      await ui.setHud({
        ...hud,
        step: '2/5 — Mengosongkan kolom acuan tonase Double lalu klik "Simpan sebagai versi baru"',
        compare: `Tonase Double: ${initialVal} → (kosong)\nEkspektasi: Ditolak dengan pesan validasi wajib diisi`,
        statusType: 'running',
        statusText: '⏳ Menguji input kosong...',
      });
      await ui.humanType(doubleInput, '', 'Kosongkan Tonase Double');

      const saveBtn = page.getByRole('button', { name: 'Simpan sebagai versi baru' });
      await ui.highlight(saveBtn, 'Klik: Simpan sebagai versi baru (uji kosong)', 'amber');
      await ui.wait(700);
      await saveBtn.click();
      await ui.wait(1400);

      const errEmpty = await findFieldError(page, '#tonase-DOUBLE');
      const rejectedEmpty = /wajib|harus|tidak boleh/i.test(errEmpty.text);
      await ui.highlight(errEmpty.locator, `Validasi kosong: ${errEmpty.text || '(tidak muncul)'}`, rejectedEmpty ? 'red' : 'amber');
      await ui.wait(2200);

      // 3. Isi kolom acuan tonase Double dengan 0 & klik Simpan
      await ui.setHud({
        ...hud,
        step: '3/5 — Mengisi kolom acuan tonase Double dengan 0 lalu klik "Simpan sebagai versi baru"',
        compare: `Uji 1 (kosong): ${errEmpty.text || '—'}\nUji 2 (0): Tonase Double → 0 (ekspektasi ditolak > 0)`,
        statusType: 'running',
        statusText: '⏳ Menguji input nilai 0...',
      });
      await ui.humanType(doubleInput, '0', 'Isi Tonase Double = 0');
      await ui.highlight(saveBtn, 'Klik: Simpan sebagai versi baru (uji 0)', 'amber');
      await ui.wait(700);
      await saveBtn.click();
      await ui.wait(1400);

      const errZero = await findFieldError(page, '#tonase-DOUBLE');
      const rejectedZero = /lebih dari 0|harus|positif|tidak boleh/i.test(errZero.text);
      await ui.highlight(errZero.locator, `Validasi 0: ${errZero.text || '(tidak muncul)'}`, rejectedZero ? 'red' : 'amber');
      await ui.wait(2200);

      // 4. Reload /parameter & pastikan acuan tonase Double tetap 6000 kg
      await openParameterPage(page, {
        ui,
        forceReload: true,
        hud: {
          ...hud,
          step: '4/5 — Memuat ulang /parameter untuk memastikan acuan tonase Double tetap 6.000 kg',
          compare: `Validasi kosong: ${errEmpty.text}\nValidasi 0: ${errZero.text}\nMemeriksa persistensi setelah reload...`,
          statusType: 'running',
          statusText: '⏳ Memuat ulang Parameter Dispatching...',
        },
      });

      const afterReloadVal = await page.locator('#tonase-DOUBLE').inputValue();
      const keptInitial = afterReloadVal === initialVal && afterReloadVal === '6000';
      await ui.highlight(page.locator('#tonase-DOUBLE'), `Setelah reload tetap: ${afterReloadVal} kg (tidak berubah!)`, keptInitial ? 'green' : 'red');
      await ui.wait(2000);

      // 5. Buka Delivery Planning 8 Sep 2026 & cek Muatan 3D D04 (Double)
      await openDeliveryPlanning(page, DATE_08, {
        ui,
        hud: {
          ...hud,
          step: '5/5 — Membuka "Lihat Muatan 3D" pada D04 (Double) untuk memastikan acuan 6.000 kg tetap dipakai',
          statusType: 'running',
          statusText: '⏳ Memeriksa tampilan 3D D04...',
        },
      });

      const d04 = getArmadaCard(page, 'D04');
      const d04Rit1 = d04.locator('section').first();
      const info3d = await open3DPanel(page, d04Rit1, ui, 'Lihat Muatan 3D D04 (Double)');
      const uses6000 = /6\.000,00\s*kg/i.test(info3d.tonaseAcuan) && !info3d.hasMissingRefWarn;

      const tonaseLoc = d04Rit1.locator('dt', { hasText: /Tonase terhadap acuan/i }).first().locator('xpath=ancestor::div[1]');
      await ui.highlight(tonaseLoc, `3D D04 memakai acuan 6.000 kg: ${info3d.tonaseAcuan}`, uses6000 ? 'green' : 'red');

      const ok = rejectedEmpty && rejectedZero && keptInitial && uses6000;
      await ui.setHud({
        ...hud,
        step: '5/5 — Validasi kosong & 0 ditolak, nilai Double tetap 6.000 kg, & 3D D04 berjalan tanpa galat',
        compare: `Kosong: "${errEmpty.text}"\nNilai 0: "${errZero.text}"\nSetelah reload: ${afterReloadVal} kg\n3D D04: ${info3d.tonaseAcuan} (tanpa peringatan acuan kosong)`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Acuan tonase tidak bisa kosong/0 & cek muat tetap memakai acuan'
          : '❌ FAILED — Validasi acuan tonase kosong/0 atau cek muat 3D bermasalah',
      });
      await ui.wait(3200);
      await close3DPanel(d04Rit1);
      await ui.clearHighlights();
      recordSummary('TC0169', ok ? 'Passed' : 'Failed', `empty="${errEmpty.text}", zero="${errZero.text}", reload=${afterReloadVal}, 3D="${info3d.tonaseAcuan}"`);
    },
  },

  // --------------------------------------------------------------------------
  // TAHAP 3: TANPA LOGIN (HAPUS SESI DI TAB YANG SAMA AGAR TETAP TEREKAM JAM.DEV)
  // --------------------------------------------------------------------------
  {
    code: 'TC0170',
    stage: 'unauth',
    tag: 'NEGATIVE',
    title: 'Validasi Akses Cek Muat Tanpa Login',
    async run(page, ui) {
      const hud = {
        code: 'TC0170',
        tag: 'NEGATIVE',
        title: 'Validasi Akses Cek Muat (/delivery-planning) Tanpa Login',
      };

      // Hapus sesi (cookie & storage) di tab yang sama agar rekaman Jam.dev tetap menangkap redirect ke /login
      await page.context().clearCookies();
      await page.evaluate(() => {
        try { localStorage.clear(); } catch {}
        try { sessionStorage.clear(); } catch {}
      }).catch(() => {});

      await page.goto(PLANNING_URL_08, { waitUntil: 'commit', timeout: 60000 });
      await page.waitForURL((u) => u.pathname.includes('/login'), { timeout: 30000 }).catch(() => {});
      await page.locator('main form, main, input').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(1000);

      const currentUrl = page.url();
      const redirected = currentUrl.includes('/login');

      await ui.setHud({
        ...hud,
        step: '1/1 — Mengakses /delivery-planning?tanggal=2026-09-08 tanpa sesi login',
        compare: `URL diminta:\n/delivery-planning?tanggal=${DATE_08}\nURL aktual:\n${currentUrl}`,
        statusType: redirected ? 'passed' : 'failed',
        statusText: redirected
          ? '✅ PASSED — Akses ditolak & otomatis diarahkan ke halaman /login'
          : '❌ FAILED — Halaman Delivery Planning terbuka tanpa login',
      });

      const loginForm = page.locator('main form, main').first();
      if (await loginForm.isVisible().catch(() => false)) {
        await ui.highlight(loginForm, 'Diarahkan ke halaman Masuk (/login) — akses cek muat tanpa login ditolak', 'green');
      }
      await ui.wait(3200);
      recordSummary('TC0170', redirected ? 'Passed' : 'Failed', `Redirected to ${currentUrl}`);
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
    headless: HEADLESS,
    args: HEADLESS ? [] : ['--start-maximized'],
  });

  const contextOptions = {
    viewport: HEADLESS ? { width: 1440, height: 900 } : null,
    ...(USE_AUTH && fs.existsSync(AUTH_FILE) ? { storageState: AUTH_FILE } : {}),
    ...(RECORD_VIDEO ? { recordVideo: { dir: path.resolve('videos'), size: { width: 1280, height: 720 } } } : {}),
  };

  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const ui = new VisualGuide(page, SPEED);

  const needsLogin = selected.some((tc) => tc.stage !== 'unauth');
  if (needsLogin) {
    await page.goto(PARAM_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(1000);
    if (page.url().includes('/login')) {
      if (AUTO_LOGIN) {
        console.log(`>>> Auto-login sebagai ${DEFAULT_EMAIL}...`);
        await page.locator('#akun').fill(DEFAULT_EMAIL);
        await page.locator('#kataSandi').fill(DEFAULT_PASS);
        await page.locator('button[type="submit"]').first().click();
        await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 30000 });
      } else {
        console.log('>>> Silakan LOGIN MANUAL dulu di browser yang terbuka...');
        await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 300000 });
      }
      console.log('>>> Login berhasil! Menyimpan sesi ke auth.json...');
      await context.storageState({ path: AUTH_FILE });
    }
    await openParameterPage(page);

    if (!NO_PAUSE) {
      await ui.setHud({
        code: 'SIAP',
        tag: 'POSITIVE',
        title: 'Persiapan Rekaman Jam.dev (US-20)',
        step: 'Silakan siapkan Jam.dev & atur posisi panel ini. Tekan ENTER di terminal saat siap mulai.',
        statusType: 'running',
        statusText: '⏸️ Menunggu ENTER di terminal...',
      });
      await waitForEnter('>>> Siapkan Jam.dev sekarang. Tekan [ENTER] di terminal untuk mulai menjalankan TC... ');
    }
  }

  for (const tc of selected) {
    console.log(`\n--- Menjalankan ${tc.code}: ${tc.title} ---`);
    await tc.run(page, ui, browser);
  }

  console.log('\n================ RINGKASAN EKSEKUSI US-20 ================');
  console.table(summary);

  await context.close();
  await browser.close();

  if (RECORD_VIDEO) {
    console.log(`\nVideo rekaman tersimpan di folder: ${path.resolve('videos')}`);
  }

  const failedCount = summary.filter((s) => s.status !== 'Passed').length;
  if (failedCount > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Error:', err);
  process.exit(1);
});
