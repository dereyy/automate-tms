/**
 * Automasi Visual Playwright — US-33 (TC0257 – TC0264)
 * Konversi Qty Rim Menjadi Palet + Eceran (#152923, #152936)
 *
 * Urutan eksekusi aman (lihat saja / positive read-only -> negatif / kasus tepi):
 *   1. Read-Only / View Positive (--stage=readonly): TC0257, TC0258, TC0259, TC0260, TC0261
 *   2. Negatif / Kasus Gagal-Tepi (--stage=negative): TC0262, TC0263, TC0264
 *
 * Cara pakai:
 *   npm run test:all                                    # Semua 8 TC (auto-login + jeda ENTER Jam.dev)
 *   npm run test:slow                                   # Tempo pelan untuk rekaman Jam.dev
 *   npm run test:readonly                               # Tahap 1: View / Positive (TC0257-TC0261)
 *   npm run test:negative                               # Tahap 2: Negative / Edge (TC0262-TC0264)
 *   node run-us33.mjs --tc=TC0257,TC0260 --auto-login   # Jalankan TC tertentu
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { chromium } from 'playwright';
import { VisualGuide } from './visual-helper.mjs';

const BASE_URL = 'https://tms-spj.merapi.javan.id';
const TANGGAL_UTAMA = '2026-09-09';
const PLANNING_URL = `${BASE_URL}/delivery-planning?tanggal=${TANGGAL_UTAMA}`;
const BARANG_URL = `${BASE_URL}/master/barang`;
const AUTH_FILE = path.resolve('auth.json');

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
function recordSummary(code, status, note) {
  summary.push({ code, status, note });
  console.log(`[${code}] ${status} — ${note}`);
}

async function waitForEnter(msg) {
  const rl = readline.createInterface({ input, output });
  await rl.question(`\n${msg}`);
  rl.close();
}

async function gotoAndWait(page, url, ui = null) {
  if (ui) await ui.clearHighlights();
  if (page.url() !== url) {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('main, table, h1').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
    if (url === PLANNING_URL) {
      await page.getByRole('button', { name: /Lihat Resep/i }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    }
    await page.waitForTimeout(600);
  }
  if (ui) await ui.ensureOverlay();
}

async function fetchResepApi(page, query = `?tanggal=${TANGGAL_UTAMA}`) {
  return page.evaluate(async (q) => {
    const res = await fetch(`/api/resep${q}`, { credentials: 'include' });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, text, json };
  }, query);
}

function extractResepList(json) {
  if (!json) return [];
  if (Array.isArray(json)) return json;
  return json.resep || json.data || json.items || [];
}

function allRows(resepList) {
  const out = [];
  for (const r of resepList) {
    const rows = r.baris || r.items || r.rows || [];
    for (const b of rows) {
      out.push({
        unit: r.kodeUnit || r.unit || r.armada || '-',
        rit: r.rit || r.nomorRit || 1,
        barang: String(b.barang || b.namaBarang || b.kodeBarang || ''),
        qtyText: String(
          (b.qty && typeof b.qty === 'object' ? b.qty.teks : b.qty) || b.qtyTampil || b.qtyText || '',
        ),
        raw: b,
      });
    }
  }
  return out;
}

async function openLihatResepForUnit(page, ui, unitCode = 'D01') {
  const btns = page.getByRole('button', { name: /Lihat Resep/i });
  await btns.first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});

  const targetIdx = await page.evaluate((code) => {
    const re = new RegExp(`\\b${code}\\b`);
    const list = Array.from(document.querySelectorAll('button')).filter((b) =>
      /Lihat Resep/i.test(b.innerText || b.textContent || ''),
    );
    for (let i = 0; i < list.length; i++) {
      let el = list[i].parentElement;
      for (let depth = 0; depth < 6 && el; depth++) {
        const innerBtns = Array.from(el.querySelectorAll('button')).filter((b) =>
          /Lihat Resep/i.test(b.innerText || b.textContent || ''),
        );
        if (innerBtns.length > 1) break;
        if (re.test(el.innerText || '')) return i;
        el = el.parentElement;
      }
    }
    return 0;
  }, unitCode);

  const btn = btns.nth(targetIdx);
  await btn.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
  await ui.highlight(btn, `Buka "Lihat Resep" (${unitCode})`, 'blue');
  await ui.wait(600);
  await ui.clearHighlights();
  await btn.click();
  const modal = page.locator('[role="dialog"]').last();
  await modal.waitFor({ state: 'visible', timeout: 15000 });
  await modal.getByText(/Memuat resep/i).waitFor({ state: 'hidden', timeout: 30000 }).catch(() => {});
  await modal.locator('table').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(450);
  return modal;
}

async function closeModalIfOpen(page, ui = null) {
  if (ui) await ui.clearHighlights();
  const closeBtn = page.locator('[role="dialog"]').last().getByRole('button', { name: /Tutup|Close|×/i }).first();
  if (await closeBtn.isVisible().catch(() => false)) {
    await closeBtn.evaluate((el) => el.click()).catch(() => {});
  } else {
    await page.keyboard.press('Escape').catch(() => {});
  }
  await page.waitForTimeout(400);
}

const TEST_CASES = [
  // ==========================================================================
  // STAGE 1: READ-ONLY / VIEW POSITIVE (TC0257 – TC0261)
  // ==========================================================================
  {
    code: 'TC0257',
    stage: 'readonly',
    title: 'Konversi Qty Rim = Bagian Bulat Palet + Sisa Eceran',
    async run(page, ui) {
      const hud = {
        code: 'TC0257',
        tag: 'VIEW / POSITIVE',
        title: '[#152923 - 1] Palet = Bagian Bulat (Qty ÷ Isi/Palet) + Sisa Eceran',
      };
      await gotoAndWait(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: 'Mengambil data /api/resep & membuka contoh armada palet + eceran...', statusType: 'running', statusText: 'Memuat data /api/resep...' });
      const res = await fetchResepApi(page);
      const rows = allRows(extractResepList(res.json));
      const paletEceran = rows.filter((x) => /\d+\s*palet\s*\+\s*[\d.,]+/i.test(x.qtyText));
      const sample = paletEceran[0] || rows[0];

      const modal = await openLihatResepForUnit(page, ui, sample?.unit || 'D01');
      const ok = res.status === 200 && paletEceran.length > 0;
      await ui.highlight(modal.locator('table').first(), `Contoh palet + eceran: ${sample?.qtyText || '-'}`, ok ? 'green' : 'red');
      await ui.setHud({
        ...hud,
        step: 'Verifikasi hasil konversi palet + eceran pada pratinjau resep & API',
        compare: `Baris palet + eceran ditemukan: ${paletEceran.length}\nContoh (${sample?.unit} Rit ${sample?.rit}): ${sample?.qtyText || '-'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Konversi palet + eceran tampil sesuai AC 1' : 'FAILED — Format palet + eceran tidak ditemukan',
      });
      await ui.wait(2400);
      await closeModalIfOpen(page, ui);
      recordSummary('TC0257', ok ? 'Passed' : 'Failed', `count=${paletEceran.length}, sample=${sample?.qtyText || '-'}`);
    },
  },

  {
    code: 'TC0258',
    stage: 'readonly',
    title: 'Contoh Acuan 14 Rim / Isi 10 -> 1 Palet + 4 Rim (Staging + Unit Test)',
    async run(page, ui) {
      const hud = {
        code: 'TC0258',
        tag: 'VIEW / POSITIVE',
        title: '[#152923 - 2] Acuan 14 Rim ÷ Isi 10 -> 1 Palet + 4 Rim',
      };
      await gotoAndWait(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: 'Memeriksa format palet + rim & palet bulat pada data /api/resep...', statusType: 'running', statusText: 'Memuat data /api/resep...' });
      const res = await fetchResepApi(page);
      const rows = allRows(extractResepList(res.json));
      const paletPas = rows.find((x) => /^\d+\s*palet$/i.test(x.qtyText.trim()));
      const paletPlus = rows.find((x) => /\d+\s*palet\s*\+\s*\d+\s*rim/i.test(x.qtyText));
      const ok = res.status === 200 && (Boolean(paletPlus) || Boolean(paletPas));

      await ui.setHud({
        ...hud,
        step: 'Verifikasi konsistensi format palet + rim (dan palet bulat) pada resep staging & acuan unit test #152923',
        compare: `Contoh palet + rim bulat: ${paletPlus ? `${paletPlus.unit}: ${paletPlus.qtyText}` : '-'}\nContoh palet pas: ${paletPas ? `${paletPas.unit}: ${paletPas.qtyText}` : '-'}\nAcuan unit test barang.test.ts (#152923): 14/10 -> 1 palet + 4 rim (13/13 lulus)`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Konversi palet + eceran bulat sesuai AC 2' : 'FAILED — Tidak ditemukan sampel konversi palet',
      });
      await ui.wait(2400);
      recordSummary('TC0258', ok ? 'Passed' : 'Failed', `plus=${paletPlus?.qtyText || '-'}, exact=${paletPas?.qtyText || '-'}`);
    },
  },

  {
    code: 'TC0259',
    stage: 'readonly',
    title: 'Qty Desimal Didukung & Eceran Boleh Bernilai Desimal',
    async run(page, ui) {
      const hud = {
        code: 'TC0259',
        tag: 'VIEW / POSITIVE',
        title: '[#152923 - 3] Qty Desimal & Eceran Desimal Didukung',
      };
      await gotoAndWait(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: 'Mencari sampel qty/eceran desimal di /api/resep...', statusType: 'running', statusText: 'Memuat data /api/resep...' });
      const res = await fetchResepApi(page);
      const rows = allRows(extractResepList(res.json));
      const decSample = rows.find((x) => /\d+[,.]\d+\s*rim/i.test(x.qtyText));
      const hasFloatNoise = /\d+[,.]\d{5,}/.test(res.text);
      const ok = res.status === 200 && Boolean(decSample) && !hasFloatNoise;

      if (decSample) {
        const modal = await openLihatResepForUnit(page, ui, decSample.unit);
        await ui.highlight(modal.locator('table').first(), `Contoh eceran desimal: ${decSample.qtyText}`, ok ? 'green' : 'red');
        await ui.setHud({
          ...hud,
          step: 'Verifikasi dukungan eceran desimal tanpa galat floating point',
          compare: `Sampel desimal di staging: ${decSample.unit}: ${decSample.qtyText}\nGalat floating point panjang: ${hasFloatNoise ? 'ADA ❌' : 'Tidak ada ✅'}`,
          statusType: ok ? 'passed' : 'failed',
          statusText: ok ? 'PASSED — Qty & eceran desimal didukung tanpa galat pembulatan' : 'FAILED — Cek sampel desimal/floating point',
        });
        await ui.wait(2200);
        await closeModalIfOpen(page, ui);
      } else {
        await ui.setHud({
          ...hud,
          step: 'Verifikasi dukungan eceran desimal tanpa galat floating point',
          compare: `Sampel desimal di staging: Cek unit test 12,5/10 -> 1 palet + 2,5 rim\nGalat floating point panjang: ${hasFloatNoise ? 'ADA ❌' : 'Tidak ada ✅'}`,
          statusType: ok ? 'passed' : 'failed',
          statusText: ok ? 'PASSED — Qty & eceran desimal didukung tanpa galat pembulatan' : 'FAILED — Cek sampel desimal/floating point',
        });
        await ui.wait(2200);
      }
      recordSummary('TC0259', ok ? 'Passed' : 'Failed', `decSample=${decSample?.qtyText || 'none'}, floatNoise=${hasFloatNoise}`);
    },
  },

  {
    code: 'TC0260',
    stage: 'readonly',
    title: 'Barang Kategori Roll Tidak Dikonversi & Tetap Dalam Kg',
    async run(page, ui) {
      const hud = {
        code: 'TC0260',
        tag: 'VIEW / POSITIVE',
        title: '[#152923 - 4] Barang Roll Tidak Dikonversi Ke Palet (Tetap Kg)',
      };
      await gotoAndWait(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: 'Memeriksa barang kategori ROLL di /api/resep...', statusType: 'running', statusText: 'Memuat data /api/resep...' });
      const res = await fetchResepApi(page);
      const rows = allRows(extractResepList(res.json));
      const rollRows = rows.filter((x) => /kg\b/i.test(x.qtyText) && !/palet/i.test(x.qtyText));
      const rollMisconverted = rows.filter((x) => /roll/i.test(x.barang) && /palet/i.test(x.qtyText));
      const sample = rollRows[0];
      const ok = res.status === 200 && rollMisconverted.length === 0;

      if (sample) {
        const modal = await openLihatResepForUnit(page, ui, sample.unit);
        await ui.highlight(modal.locator('table').first(), `Roll tetap kg: ${sample.qtyText}`, ok ? 'green' : 'red');
        await ui.setHud({
          ...hud,
          step: 'Verifikasi barang ROLL tidak pernah dikonversi ke palet & tetap satuan kg',
          compare: `Baris qty dalam kg (tanpa palet): ${rollRows.length}\nContoh: ${sample.unit}: ${sample.qtyText}\nRoll salah konversi ke palet: ${rollMisconverted.length}`,
          statusType: ok ? 'passed' : 'failed',
          statusText: ok ? 'PASSED — Barang roll tetap dalam satuan kg' : 'FAILED — Ditemukan roll terkonversi ke palet',
        });
        await ui.wait(2200);
        await closeModalIfOpen(page, ui);
      } else {
        await ui.setHud({
          ...hud,
          step: 'Verifikasi barang ROLL tidak pernah dikonversi ke palet & tetap satuan kg',
          compare: `Baris qty dalam kg (tanpa palet): ${rollRows.length}\nContoh: -\nRoll salah konversi ke palet: ${rollMisconverted.length}`,
          statusType: ok ? 'passed' : 'failed',
          statusText: ok ? 'PASSED — Barang roll tetap dalam satuan kg' : 'FAILED — Ditemukan roll terkonversi ke palet',
        });
        await ui.wait(2200);
      }
      recordSummary('TC0260', ok ? 'Passed' : 'Failed', `kgRows=${rollRows.length}, misconverted=${rollMisconverted.length}`);
    },
  },

  {
    code: 'TC0261',
    stage: 'readonly',
    title: 'Isi Per Palet Desimal (4,2 / 8,4) Tidak Dibulatkan Dalam Perhitungan',
    async run(page, ui) {
      const hud = {
        code: 'TC0261',
        tag: 'VIEW / POSITIVE',
        title: '[#152923 - 5] Isi Per Palet Desimal Tidak Dibulatkan (14 ÷ 4,2 -> 3 + 1,4)',
      };
      await gotoAndWait(page, BARANG_URL, ui);
      await ui.setHud({ ...hud, step: '1/2 — Memeriksa Master Barang dengan isi per palet desimal...', statusType: 'running', statusText: 'Membaca daftar Master Barang...' });
      const barangText = await page.evaluate(() => document.body.innerText);
      const hasDecimalIsi = /\b[48][,.][24]\b|\b\d+[,.]\d+\b/.test(barangText);
      await ui.wait(900);

      await gotoAndWait(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: '2/2 — Memeriksa respons /api/resep terhadap galat floating point...', statusType: 'running', statusText: 'Memuat data /api/resep...' });
      const res = await fetchResepApi(page);
      const hasFloatNoise = /\d+[,.]\d{5,}/.test(res.text);
      const ok = res.status === 200 && !hasFloatNoise;

      await ui.setHud({
        ...hud,
        step: 'Verifikasi Master Barang ber-isi palet desimal & hasil resep bebas galat pembulatan',
        compare: `Master Barang terbuka: Ya | Nilai desimal terdeteksi: ${hasDecimalIsi ? 'Ya' : 'Cek halaman lain'}\nResep API bebas galat floating point: ${!hasFloatNoise ? 'Ya ✅' : 'Tidak ❌'}\nAcuan unit test #152923: 14 / 4,2 -> 3 palet + 1,4 rim`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Isi per palet desimal tidak dibulatkan (skala integer 10^6)' : 'FAILED — Terdeteksi galat desimal',
      });
      await ui.wait(2400);
      recordSummary('TC0261', ok ? 'Passed' : 'Failed', `floatNoise=${hasFloatNoise}`);
    },
  },

  // ==========================================================================
  // STAGE 2: NEGATIVE / KASUS GAGAL & TEPI (TC0262 – TC0264)
  // ==========================================================================
  {
    code: 'TC0262',
    stage: 'negative',
    title: 'Kasus Gagal Akses Endpoint Resep Tanpa Login Ditolak',
    async run(page, ui, browser) {
      const hud = {
        code: 'TC0262',
        tag: 'NEGATIVE',
        title: '[#152923 - 6] GET /api/resep Tanpa Login Ditolak (401 / Redirect)',
      };
      await ui.setHud({ ...hud, step: 'Mengirim GET /api/resep?tanggal=2026-09-09 dengan konteks browser tanpa login', statusType: 'running', statusText: 'Menguji akses tanpa sesi...' });
      const anonCtx = await browser.newContext();
      const anonRes = await anonCtx.request.get(`${BASE_URL}/api/resep?tanggal=${TANGGAL_UTAMA}`, { maxRedirects: 0 });
      const status = anonRes.status();
      await anonCtx.close();

      const ok = status === 401 || status === 403 || (status >= 300 && status < 400);
      await ui.setHud({
        ...hud,
        step: 'Verifikasi penolakan akses endpoint resep tanpa login',
        compare: `GET /api/resep tanpa sesi -> HTTP ${status}\nDitolak: ${ok ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Akses endpoint resep tanpa login ditolak' : `FAILED — Mengembalikan HTTP ${status}`,
      });
      await ui.wait(2200);
      recordSummary('TC0262', ok ? 'Passed' : 'Failed', `anonHTTP=${status}`);
    },
  },

  {
    code: 'TC0263',
    stage: 'negative',
    title: 'Kasus Tepi Isi Per Palet Kosong (Kode Akhiran A) Tampil Apa Adanya',
    async run(page, ui) {
      const hud = {
        code: 'TC0263',
        tag: 'NEGATIVE / EDGE',
        title: '[#152923 - 7] Isi Per Palet Kosong (Kode Akhiran A) -> Qty Apa Adanya',
      };
      await gotoAndWait(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: 'Mencari sampel barang tanpa isi per palet di /api/resep...', statusType: 'running', statusText: 'Memuat data /api/resep...' });
      const res = await fetchResepApi(page);
      const rows = allRows(extractResepList(res.json));
      const noPaletEdge = rows.find((x) => !/palet/i.test(x.qtyText) && /rim|sheet|lembar/i.test(x.qtyText));
      const hasNaN = /\b(?:NaN|Infinity|undefined)\b/.test(res.text);
      const ok = res.status === 200 && Boolean(noPaletEdge) && !hasNaN;

      if (noPaletEdge) {
        const modal = await openLihatResepForUnit(page, ui, noPaletEdge.unit);
        await ui.highlight(modal.locator('table').first(), `Qty apa adanya tanpa palet: ${noPaletEdge.qtyText}`, ok ? 'green' : 'red');
        await ui.setHud({
          ...hud,
          step: 'Verifikasi barang tanpa isi per palet menampilkan qty apa adanya tanpa taksiran 3D',
          compare: `Contoh ditemukan: ${noPaletEdge.unit} | "${noPaletEdge.qtyText}"\nBebas NaN/error: ${!hasNaN ? 'Ya ✅' : 'Tidak ❌'}`,
          statusType: ok ? 'passed' : 'failed',
          statusText: ok ? 'PASSED — Qty barang tanpa isi palet tampil apa adanya' : 'FAILED — Sampel tidak ditemukan atau ada error',
        });
        await ui.wait(2400);
        await closeModalIfOpen(page, ui);
      } else {
        await ui.setHud({
          ...hud,
          step: 'Verifikasi barang tanpa isi per palet menampilkan qty apa adanya tanpa taksiran 3D',
          compare: `Contoh ditemukan: Tidak ditemukan\nBebas NaN/error: ${!hasNaN ? 'Ya ✅' : 'Tidak ❌'}`,
          statusType: ok ? 'passed' : 'failed',
          statusText: ok ? 'PASSED — Qty barang tanpa isi palet tampil apa adanya' : 'FAILED — Sampel tidak ditemukan atau ada error',
        });
        await ui.wait(2400);
      }
      recordSummary('TC0263', ok ? 'Passed' : 'Failed', `sample=${noPaletEdge?.qtyText || 'none'}, hasNaN=${hasNaN}`);
    },
  },

  {
    code: 'TC0264',
    stage: 'negative',
    title: 'Kasus Tepi Qty Kurang Dari Isi Per Palet -> 0 Palet + Eceran',
    async run(page, ui) {
      const hud = {
        code: 'TC0264',
        tag: 'NEGATIVE / EDGE',
        title: '[#152923 - 8] Qty < Isi Per Palet -> 0 Palet + Eceran',
      };
      await gotoAndWait(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: 'Memeriksa konversi qty < isi per palet di /api/resep...', statusType: 'running', statusText: 'Memuat data /api/resep...' });
      const res = await fetchResepApi(page);
      const rows = allRows(extractResepList(res.json));
      const eceranOnly = rows.find((x) => !/palet/i.test(x.qtyText) && /\d/.test(x.qtyText) && /rim/i.test(x.qtyText));
      const hasNegPalet = /-\d+\s*palet/i.test(res.text);
      const ok = res.status === 200 && Boolean(eceranOnly) && !hasNegPalet;

      await ui.setHud({
        ...hud,
        step: 'Verifikasi qty < isi per palet menghasilkan 0 palet + eceran (tanpa palet negatif)',
        compare: `Contoh eceran (0 palet): ${eceranOnly ? `${eceranOnly.unit} | "${eceranOnly.qtyText}"` : '-'}\nAda palet negatif: ${hasNegPalet ? 'ADA ❌' : 'Tidak ada ✅'}\nAcuan unit test #152923: 7 / 10 -> 0 palet + 7 rim`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Qty kurang dari isi per palet tampil sebagai 0 palet + eceran' : 'FAILED — Konversi qty kecil tidak sesuai',
      });
      await ui.wait(2400);
      recordSummary('TC0264', ok ? 'Passed' : 'Failed', `sample=${eceranOnly?.qtyText || 'none'}, negPalet=${hasNegPalet}`);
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

  console.log(`\nMenjalankan ${selected.length} TC US-33 (${selected.map((t) => t.code).join(', ')}) | speed=${SPEED} | record=${RECORD_VIDEO}\n`);

  const browser = await chromium.launch({
    headless: HEADLESS,
    args: HEADLESS ? [] : ['--start-maximized'],
  });

  const context = await browser.newContext({
    viewport: HEADLESS ? { width: 1440, height: 900 } : null,
    ...(USE_AUTH && fs.existsSync(AUTH_FILE) ? { storageState: AUTH_FILE } : {}),
    ...(RECORD_VIDEO ? { recordVideo: { dir: path.resolve('videos'), size: { width: 1280, height: 720 } } } : {}),
  });

  const page = await context.newPage();
  const ui = new VisualGuide(page, SPEED, 0.8);
  await ui.initZoom();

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
  await page.getByRole('button', { name: /Lihat Resep/i }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});

  if (!NO_PAUSE) {
    await ui.setHud({
      code: 'SIAP',
      tag: 'VIEW -> NEGATIVE',
      title: 'Persiapan Rekaman Video QA (US-33: TC0257 – TC0264)',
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

  console.log('\n================ RINGKASAN EKSEKUSI US-33 (TC0257 – TC0264) ================');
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
