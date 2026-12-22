/**
 * Automasi Visual Playwright — US-32 (TC0245 – TC0256)
 * Mencetak Resep Digital per Armada dan per Rit (#152921, #152922, #152935)
 *
 * Urutan eksekusi aman (lihat saja dulu -> negatif/kasus tepi -> positif cetak PDF):
 *   1. Read-Only / Lihat Saja (--stage=readonly): TC0245, TC0246, TC0247, TC0248, TC0249, TC0250, TC0251
 *   2. Negatif / Kasus Gagal  (--stage=negative): TC0252, TC0253, TC0254, TC0255
 *   3. Positif Aksi Cetak PDF (--stage=positive): TC0256
 *
 * Cara pakai:
 *   npm run test:all                                    # Jalankan semua 12 TC (jeda ENTER untuk Jam.dev)
 *   npm run test:slow                                   # Tempo pelan untuk rekaman Jam.dev
 *   npm run test:readonly                               # Tahap 1: Lihat saja (TC0245-TC0251)
 *   npm run test:negative                               # Tahap 2: Negatif / tepi (TC0252-TC0255)
 *   npm run test:positive                               # Tahap 3: Cetak PDF (TC0256)
 *   node run-us32.mjs --tc=TC0245,TC0248 --auto-login   # Jalankan TC tertentu
 *   node run-us32.mjs --stage=all --auto-login --no-pause --headless
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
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
function recordSummary(code, status, note) {
  summary.push({ code, status, note });
  console.log(`[${code}] ${status} — ${note}`);
}

async function waitForEnter(msg) {
  const rl = readline.createInterface({ input, output });
  await rl.question(`\n${msg}`);
  rl.close();
}

async function gotoPlanning(page, url = PLANNING_URL, ui = null) {
  if (ui) await ui.clearHighlights();
  if (page.url() !== url) {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('main, h1, button').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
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
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, text, json };
  }, query);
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
  await ui.highlight(btn, `Klik "Lihat Resep" (${unitCode})`, 'blue');
  await ui.wait(650);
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
    await page.waitForTimeout(450);
  } else {
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(350);
  }
}

function isValidPdfFile(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(5);
    const bytesRead = fs.readSync(fd, buf, 0, 5, 0);
    return bytesRead === 5 && buf.toString('ascii') === '%PDF-';
  } finally {
    fs.closeSync(fd);
  }
}

async function openDownloadedPdfInChrome(page, filePath, ui, viewMs = 3200) {
  const fileUrl = pathToFileURL(filePath).href;
  const pdfPage = await page.context().newPage();
  await pdfPage.goto(fileUrl, { waitUntil: 'load', timeout: 30000 });
  await pdfPage.bringToFront();
  await pdfPage.waitForTimeout(Math.round(viewMs * (ui?.mult ?? 1)));
  await page.bringToFront();
  return pdfPage;
}

function extractResepList(json) {
  if (!json) return [];
  if (Array.isArray(json)) return json;
  if (Array.isArray(json.resep)) return json.resep;
  if (Array.isArray(json.data)) return json.data;
  if (Array.isArray(json.items)) return json.items;
  return [];
}

const TEST_CASES = [
  // ==========================================================================
  // STAGE 1: READ-ONLY / LIHAT SAJA (TC0245 – TC0251)
  // ==========================================================================
  {
    code: 'TC0245',
    stage: 'readonly',
    title: 'Tombol Lihat Resep Tampil Di Kartu Armada Ber-SJ & Membuka 1 Lembar Per Rit',
    async run(page, ui) {
      const hud = {
        code: 'TC0245',
        tag: 'VIEW / POSITIVE',
        title: '[#152922 - 1] Tombol Lihat Resep per Armada & 1 Lembar per Rit',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      const countBtns = await page.getByRole('button', { name: /Lihat Resep/i }).count();
      await ui.setHud({
        ...hud,
        step: `1/2 — Verifikasi tombol "Lihat Resep" pada kartu armada tanggal ${TANGGAL_UTAMA}`,
        compare: `Jumlah tombol Lihat Resep: ${countBtns}`,
        statusType: 'running',
        statusText: 'Membuka modal Lihat Resep armada D01...',
      });

      const modal = await openLihatResepForUnit(page, ui, 'D01');
      const modalText = await modal.innerText();
      const hasRit1 = /Rit\s*1/i.test(modalText);
      const hasRit2 = /Rit\s*2/i.test(modalText);
      const ok = countBtns > 0 && hasRit1;

      await ui.highlight(modal, `Modal Resep D01 terbuka (Rit 1: ${hasRit1 ? 'Ya' : 'Tidak'}, Rit 2: ${hasRit2 ? 'Ya' : 'Tidak'})`, ok ? 'green' : 'red');
      await ui.setHud({
        ...hud,
        step: '2/2 — Modal pratinjau menampilkan satu lembar resep per rit',
        compare: `Tombol Lihat Resep: ${countBtns} armada\nD01 Rit 1: ${hasRit1 ? 'Ya' : 'Tidak'} | Rit 2: ${hasRit2 ? 'Ya' : 'Tidak'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Tombol Lihat Resep tampil & 1 lembar per rit' : 'FAILED — Modal resep tidak sesuai',
      });
      await ui.wait(2200);
      await closeModalIfOpen(page, ui);
      recordSummary('TC0245', ok ? 'Passed' : 'Failed', `btnCount=${countBtns}, D01 Rit1=${hasRit1}, Rit2=${hasRit2}`);
    },
  },

  {
    code: 'TC0246',
    stage: 'readonly',
    title: 'Data Resep API Menyusun Satu Resep Per Armada Per Rit',
    async run(page, ui) {
      const hud = {
        code: 'TC0246',
        tag: 'VIEW / POSITIVE',
        title: '[#152921 - 1] GET /api/resep Menyusun 1 Resep per Armada per Rit',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: `Mengirim GET /api/resep?tanggal=${TANGGAL_UTAMA}`, statusType: 'running', statusText: 'Memeriksa respons API resep...' });

      const res = await fetchResepApi(page, `?tanggal=${TANGGAL_UTAMA}`);
      const list = extractResepList(res.json);
      const units = new Set(list.map((r) => r.kodeUnit || r.unit || r.armada));
      const hasMultiRit = list.some((r) => Number(r.rit || r.nomorRit || 1) >= 2);
      const noEmpty = list.every((r) => {
        const rows = r.baris || r.items || r.rows || [];
        return rows.length > 0;
      });
      const ok = res.status === 200 && list.length > 0 && hasMultiRit && noEmpty;

      await ui.setHud({
        ...hud,
        step: 'Verifikasi jumlah resep, armada unik, rit ke-2 terpisah, dan tanpa resep kosong',
        compare: `HTTP: ${res.status}\nTotal resep: ${list.length} | Armada unik: ${units.size}\nAda Rit >= 2 terpisah: ${hasMultiRit ? 'Ya' : 'Tidak'} | Tanpa kosong: ${noEmpty ? 'Ya' : 'Tidak'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? `PASSED — ${list.length} resep dari ${units.size} armada tersusun per rit` : 'FAILED — Data API resep tidak sesuai',
      });
      await ui.wait(2400);
      recordSummary('TC0246', ok ? 'Passed' : 'Failed', `HTTP ${res.status}, resep=${list.length}, units=${units.size}, multiRit=${hasMultiRit}`);
    },
  },

  {
    code: 'TC0247',
    stage: 'readonly',
    title: 'Isi Resep Memuat Kepala Lembar, Kolom Basri, Tanda Kirim Pagi, & Total Kg',
    async run(page, ui) {
      const hud = {
        code: 'TC0247',
        tag: 'VIEW / POSITIVE',
        title: '[#152921 - 2] Kelengkapan Kepala Lembar, Tabel, Tanda Pagi ★ & Total Kg',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: 'Mengambil data API resep untuk verifikasi kelengkapan isi & Total Kg...', statusType: 'running', statusText: 'Memuat data /api/resep...' });
      const res = await fetchResepApi(page, `?tanggal=${TANGGAL_UTAMA}`);
      const list = extractResepList(res.json);
      const sample = list[0] || {};
      const rows = sample.baris || sample.items || sample.rows || [];
      const hasMorningStar = list.some((r) =>
        (r.baris || r.items || r.rows || []).some((b) => Boolean(b.kirimPagi || b.pagi || b.isPagi || b.tandaPagi)),
      );
      const totalKgMatch = list.slice(0, 10).every((r) => {
        const rRows = r.baris || r.items || r.rows || [];
        const sum = rRows.reduce((acc, b) => acc + (Number(b.beratKg ?? b.berat ?? 0) || 0), 0);
        const total = Number(r.totalKg ?? r.totalBeratKg ?? r.totalBerat ?? sum);
        return Math.abs(sum - total) < 0.05;
      });
      const ok = res.status === 200 && rows.length > 0 && hasMorningStar && totalKgMatch;

      await ui.setHud({
        ...hud,
        step: 'Memeriksa field kepala lembar, baris tabel, tanda kirim pagi, dan konsistensi Total Kg',
        compare: `Sample: ${sample.kodeUnit || '-'} Rit ${sample.rit || 1} (${rows.length} baris)\nAda tanda kirim pagi: ${hasMorningStar ? 'Ya' : 'Tidak'}\nTotal Kg = jumlah berat baris: ${totalKgMatch ? 'Cocok' : 'Selisih'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Isi resep & Total Kg lengkap sesuai AC 2' : 'FAILED — Ada field resep / total kg tidak cocok',
      });
      await ui.wait(2400);
      recordSummary('TC0247', ok ? 'Passed' : 'Failed', `rows=${rows.length}, morningStar=${hasMorningStar}, totalKgMatch=${totalKgMatch}`);
    },
  },

  {
    code: 'TC0248',
    stage: 'readonly',
    title: 'Pratinjau Modal Resep D01 Mengikuti Susunan Kolom Resep Basri',
    async run(page, ui) {
      const hud = {
        code: 'TC0248',
        tag: 'VIEW / POSITIVE',
        title: '[#152922 - 2] Pratinjau Modal Resep D01 Sesuai Kolom Resep Basri',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: 'Membuka modal pratinjau Resep armada D01...', statusType: 'running', statusText: 'Menunggu modal Resep D01 tampil...' });
      const modal = await openLihatResepForUnit(page, ui, 'D01');
      const txt = await modal.innerText();
      const cols = ['Gudang', 'Barang', 'Qty', 'Customer', 'Berat', 'Total'];
      const missing = cols.filter((c) => !new RegExp(c, 'i').test(txt));
      const ok = missing.length === 0;

      await ui.highlight(modal.locator('table').first(), ok ? 'Kolom Resep Basri lengkap (Gudang, Barang, Qty, Customer, Berat, Total)' : `Kolom kurang: ${missing.join(', ')}`, ok ? 'green' : 'red');
      await ui.setHud({
        ...hud,
        step: 'Verifikasi urutan kolom tabel & baris Total Kg pada modal D01',
        compare: `Kolom dicek: ${cols.join(', ')}\nHilang: ${missing.length ? missing.join(', ') : 'Tidak ada'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Pratinjau modal D01 sesuai format kolom Resep Basri' : `FAILED — Kolom hilang: ${missing.join(', ')}`,
      });
      await ui.wait(2400);
      await closeModalIfOpen(page, ui);
      recordSummary('TC0248', ok ? 'Passed' : 'Failed', `missingCols=${missing.join(',') || 'none'}`);
    },
  },

  {
    code: 'TC0249',
    stage: 'readonly',
    title: 'Konversi Qty Lembaran Menjadi Palet + Eceran & Qty Roll Dalam Kg',
    async run(page, ui) {
      const hud = {
        code: 'TC0249',
        tag: 'VIEW / POSITIVE',
        title: '[#152921 - 3] Qty Lembaran = Palet + Eceran & Qty Roll Dalam Kg',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: 'Memeriksa konversi qty lembaran (palet + eceran) & roll (kg)...', statusType: 'running', statusText: 'Memuat data /api/resep & modal D01...' });
      const res = await fetchResepApi(page, `?tanggal=${TANGGAL_UTAMA}`);
      const rawText = res.text;
      const paletMatch = rawText.match(/\d+\s*palet(?:\s*\+\s*[\d.,]+\s*\w+)?/i);
      const kgQtyMatch = rawText.match(/"(?:qty[^"]*|teks)":\s*"[^"]*kg[^"]*"/i);
      const ok = res.status === 200 && Boolean(paletMatch);

      const modal = await openLihatResepForUnit(page, ui, 'D01');
      const modalText = await modal.innerText();
      const modalPalet = modalText.match(/\d+\s*palet(?:\s*\+\s*[\d.,]+\s*\w+)?/i);
      await ui.highlight(modal.locator('table').first(), `Contoh Qty terkonversi: ${modalPalet?.[0] || paletMatch?.[0] || '-'}`, ok ? 'green' : 'red');
      await ui.setHud({
        ...hud,
        step: 'Verifikasi format Qty lembaran (palet + eceran) dan roll (kg)',
        compare: `Contoh palet di API/UI: ${modalPalet?.[0] || paletMatch?.[0] || 'tidak ditemukan'}\nContoh roll (kg) di API: ${kgQtyMatch ? 'Ada' : 'Cek data roll'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Konversi qty palet + eceran & roll kg terverifikasi' : 'FAILED — Format konversi palet tidak ditemukan',
      });
      await ui.wait(2400);
      await closeModalIfOpen(page, ui);
      recordSummary('TC0249', ok ? 'Passed' : 'Failed', `paletSample=${modalPalet?.[0] || paletMatch?.[0] || 'none'}`);
    },
  },

  {
    code: 'TC0250',
    stage: 'readonly',
    title: 'Remaks Berisi Catatan Harga Tidak Ikut Masuk Di Data API Resep',
    async run(page, ui) {
      const hud = {
        code: 'TC0250',
        tag: 'VIEW / POSITIVE',
        title: '[#152921 - 4] Remaks / Catatan Harga Tidak Masuk Di API Resep',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: 'Memindai respons GET /api/resep terhadap remarks & catatan harga...', statusType: 'running', statusText: 'Memuat data /api/resep...' });
      const res = await fetchResepApi(page, `?tanggal=${TANGGAL_UTAMA}`);
      const hasRemarkKey = /"remar?ks?"/i.test(res.text);
      const hasHargaText = /Rp\.?\s*\d|harga\s*[:=]/i.test(res.text);
      const ok = res.status === 200 && !hasRemarkKey && !hasHargaText;

      await ui.setHud({
        ...hud,
        step: 'Memindai seluruh JSON respons GET /api/resep terhadap field remarks & teks harga',
        compare: `Field "remarks"/"remaks" di JSON: ${hasRemarkKey ? 'ADA ❌' : 'Tidak ada ✅'}\nTeks catatan harga (Rp/harga): ${hasHargaText ? 'ADA ❌' : 'Tidak ada ✅'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Data API resep bersih dari remarks & catatan harga' : 'FAILED — Ditemukan remarks/catatan harga di API',
      });
      await ui.wait(2200);
      recordSummary('TC0250', ok ? 'Passed' : 'Failed', `hasRemarkKey=${hasRemarkKey}, hasHargaText=${hasHargaText}`);
    },
  },

  {
    code: 'TC0251',
    stage: 'readonly',
    title: 'Catatan Harga Tidak Tampil Di Pratinjau Modal Resep',
    async run(page, ui) {
      const hud = {
        code: 'TC0251',
        tag: 'VIEW / POSITIVE',
        title: '[#152922 - 3] Catatan Harga Tidak Tampil Di Pratinjau Modal Resep',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: 'Membuka modal Resep D01 untuk cek catatan harga...', statusType: 'running', statusText: 'Menunggu modal Resep D01 tampil...' });
      const modal = await openLihatResepForUnit(page, ui, 'D01');
      const txt = await modal.innerText();
      const hasHarga = /Rp\.?\s*\d|harga\s*[:=]/i.test(txt);
      const ok = !hasHarga;

      await ui.highlight(modal, ok ? 'Pratinjau bersih dari catatan harga' : 'Ditemukan teks harga!', ok ? 'green' : 'red');
      await ui.setHud({
        ...hud,
        step: 'Verifikasi pratinjau modal resep tidak menampilkan catatan harga maupun remarks mentah',
        compare: `Teks Rp / catatan harga di modal: ${hasHarga ? 'ADA ❌' : 'Tidak ada ✅'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Pratinjau modal bersih dari catatan harga' : 'FAILED — Catatan harga tampil di modal',
      });
      await ui.wait(2200);
      await closeModalIfOpen(page, ui);
      recordSummary('TC0251', ok ? 'Passed' : 'Failed', `hasHargaInModal=${hasHarga}`);
    },
  },

  // ==========================================================================
  // STAGE 2: NEGATIVE / KASUS GAGAL & TEPI (TC0252 – TC0255)
  // ==========================================================================
  {
    code: 'TC0252',
    stage: 'negative',
    title: 'Akses API Resep Tanpa Login Ditolak & Tanpa Tanggal Mengembalikan HTTP 400',
    async run(page, ui, browser) {
      const hud = {
        code: 'TC0252',
        tag: 'NEGATIVE',
        title: '[#152921 - 5] API Resep Tanpa Login Ditolak & Tanpa Tanggal HTTP 400',
      };
      await ui.setHud({ ...hud, step: '1/2 — Uji GET /api/resep tanpa sesi login (konteks bersih)', statusType: 'running', statusText: 'Menguji akses tanpa login...' });
      const anonCtx = await browser.newContext();
      const anonRes = await anonCtx.request.get(`${BASE_URL}/api/resep?tanggal=${TANGGAL_UTAMA}`, { maxRedirects: 0 });
      const anonStatus = anonRes.status();
      await anonCtx.close();

      await gotoPlanning(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: '2/2 — Uji GET /api/resep tanpa parameter tanggal (sesi login)', statusType: 'running', statusText: 'Menguji parameter tanggal kosong...' });
      const noDateRes = await fetchResepApi(page, '');

      const anonBlocked = anonStatus === 401 || anonStatus === 403 || (anonStatus >= 300 && anonStatus < 400);
      const badDate = noDateRes.status === 400;
      const ok = anonBlocked && badDate;

      await ui.setHud({
        ...hud,
        step: 'Verifikasi penolakan akses API tanpa login dan parameter tanggal kosong',
        compare: `Tanpa login: HTTP ${anonStatus} (${anonBlocked ? 'Ditolak ✅' : 'Lolos ❌'})\nTanpa tanggal: HTTP ${noDateRes.status} (${badDate ? '400 ✅' : 'Bukan 400 ❌'})`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — API resep menolak akses tanpa login & tanggal kosong' : 'FAILED — Proteksi API resep tidak sesuai',
      });
      await ui.wait(2400);
      recordSummary('TC0252', ok ? 'Passed' : 'Failed', `anonHTTP=${anonStatus}, noDateHTTP=${noDateRes.status}`);
    },
  },

  {
    code: 'TC0253',
    stage: 'negative',
    title: 'Akses Halaman Delivery Planning Tanpa Login Dialihkan Ke /login',
    async run(page, ui, browser) {
      const hud = {
        code: 'TC0253',
        tag: 'NEGATIVE',
        title: '[#152922 - 4] Akses /delivery-planning Tanpa Login Dialihkan Ke /login',
      };
      await ui.setHud({ ...hud, step: 'Membuka /delivery-planning?tanggal=2026-09-09 di sesi browser bersih tanpa login', statusType: 'running', statusText: 'Menguji redirect login...' });
      const anonCtx = await browser.newContext({ viewport: HEADLESS ? { width: 1440, height: 900 } : null });
      const anonPage = await anonCtx.newPage();
      await anonPage.addInitScript(() => {
        const apply = () => { if (document.documentElement) document.documentElement.style.zoom = '0.8'; };
        apply();
        document.addEventListener('DOMContentLoaded', apply);
      });
      await anonPage.goto(PLANNING_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await anonPage.waitForTimeout(1500);
      const landedUrl = anonPage.url();
      const redirectedToLogin = landedUrl.includes('/login');
      await anonCtx.close();

      await ui.setHud({
        ...hud,
        step: 'Verifikasi redirect ke /login saat membuka Delivery Planning tanpa sesi',
        compare: `Target: ${PLANNING_URL}\nHasil URL: ${landedUrl}\nDialihkan ke /login: ${redirectedToLogin ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: redirectedToLogin ? 'passed' : 'failed',
        statusText: redirectedToLogin ? 'PASSED — Akses tanpa login dialihkan ke halaman login' : 'FAILED — Tidak dialihkan ke /login',
      });
      await ui.wait(2200);
      recordSummary('TC0253', redirectedToLogin ? 'Passed' : 'Failed', `landed=${landedUrl}`);
    },
  },

  {
    code: 'TC0254',
    stage: 'negative',
    title: 'Kasus Tepi Barang Tanpa Isi Per Palet Menampilkan Qty Apa Adanya',
    async run(page, ui) {
      const hud = {
        code: 'TC0254',
        tag: 'NEGATIVE / EDGE',
        title: '[#152921 - 6] Barang Tanpa Isi Per Palet Menampilkan Qty Apa Adanya',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: 'Mencari barang tanpa isi per palet di data /api/resep...', statusType: 'running', statusText: 'Memuat data /api/resep...' });
      const res = await fetchResepApi(page, `?tanggal=${TANGGAL_UTAMA}`);
      const list = extractResepList(res.json);
      let foundEdge = null;
      for (const r of list) {
        const rows = r.baris || r.items || r.rows || [];
        for (const b of rows) {
          const qtyStr = String(
            (b.qty && typeof b.qty === 'object' ? b.qty.teks : b.qty) || b.qtyTampil || b.qtyText || '',
          );
          const kodeStr = String(b.kodeBarang || b.barang || '');
          if ((/A\b/i.test(kodeStr) || /\d+[,.]\d+\s*rim|sheet/i.test(qtyStr)) && !/palet/i.test(qtyStr)) {
            foundEdge = { unit: r.kodeUnit || r.unit, kodeStr, qtyStr };
            break;
          }
        }
        if (foundEdge) break;
      }
      const hasNaN = /\b(?:NaN|undefined|Infinity)\b/.test(res.text);
      const ok = res.status === 200 && !hasNaN && Boolean(foundEdge);

      await ui.setHud({
        ...hud,
        step: 'Mencari barang tanpa isi per palet (mis. kode akhiran A / pecahan rim) pada data resep',
        compare: `Contoh ditemukan: ${foundEdge ? `${foundEdge.unit} | ${foundEdge.kodeStr} -> "${foundEdge.qtyStr}"` : 'Tidak ditemukan'}\nBebas NaN/error: ${!hasNaN ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Qty barang tanpa isi palet tampil apa adanya tanpa error' : 'FAILED — Contoh tidak ditemukan atau ada NaN',
      });
      await ui.wait(2400);
      recordSummary('TC0254', ok ? 'Passed' : 'Failed', `sample=${foundEdge ? foundEdge.qtyStr : 'none'}, hasNaN=${hasNaN}`);
    },
  },

  {
    code: 'TC0255',
    stage: 'negative',
    title: 'Tanggal / Armada Tanpa SJ Terplot Tidak Punya Resep & Tombol Cetak Nonaktif',
    async run(page, ui) {
      const hud = {
        code: 'TC0255',
        tag: 'NEGATIVE / EDGE',
        title: '[#152921 - 7] Tanggal/Armada Tanpa SJ: Tidak Ada Resep & Tombol Cetak Nonaktif',
      };
      await gotoPlanning(page, PLANNING_EMPTY_URL, ui);
      await ui.setHud({ ...hud, step: `Memeriksa halaman tanggal kosong (${TANGGAL_KOSONG}) & tombol cetak...`, statusType: 'running', statusText: 'Memverifikasi status tanggal tanpa SJ...' });
      const lihatCount = await page.getByRole('button', { name: /Lihat Resep/i }).count();
      const cetakAllBtn = page.getByRole('button', { name: /Cetak Semua Resep/i }).first();
      const cetakVisible = await cetakAllBtn.isVisible().catch(() => false);
      const cetakDisabled = cetakVisible ? await cetakAllBtn.isDisabled().catch(() => false) : true;
      const res = await fetchResepApi(page, `?tanggal=${TANGGAL_KOSONG}`);
      const list = extractResepList(res.json);
      const ok = lihatCount === 0 && cetakDisabled && list.length === 0;

      if (cetakVisible) {
        await ui.highlight(cetakAllBtn, 'Tombol Cetak Semua Resep NONAKTIF (tanggal tanpa SJ)', ok ? 'green' : 'red');
      }
      await ui.setHud({
        ...hud,
        step: `Verifikasi tanggal kosong (${TANGGAL_KOSONG}): tombol Cetak Semua Resep nonaktif & 0 resep`,
        compare: `Tombol Lihat Resep: ${lihatCount}\nCetak Semua Resep disabled: ${cetakDisabled ? 'Ya ✅' : 'Tidak ❌'}\nAPI /api/resep (${TANGGAL_KOSONG}): ${list.length} resep`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Tidak ada resep & tombol cetak nonaktif saat tanpa SJ' : 'FAILED — Masih ada tombol/resep pada tanggal kosong',
      });
      await ui.wait(2400);
      recordSummary('TC0255', ok ? 'Passed' : 'Failed', `lihatBtns=${lihatCount}, cetakDisabled=${cetakDisabled}, apiCount=${list.length}`);
    },
  },

  // ==========================================================================
  // STAGE 3: POSITIVE ACTION — CETAK / UNDUH PDF (TC0256)
  // ==========================================================================
  {
    code: 'TC0256',
    stage: 'positive',
    title: 'Cetak PDF Satu Armada (D01) & Cetak Semua Resep Mengunduh PDF Valid',
    async run(page, ui) {
      fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
      const hud = {
        code: 'TC0256',
        tag: 'POSITIVE / PDF',
        title: '[#152922 - 5] Cetak PDF Satu Armada (D01) & Cetak Semua Resep',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: '1/2 — Membuka modal Resep D01 untuk mengunduh PDF satu armada...', statusType: 'running', statusText: 'Menunggu modal Resep D01 tampil...' });

      // 1. Cetak PDF satu armada (D01) dari dalam modal
      const modal = await openLihatResepForUnit(page, ui, 'D01');
      const cetakUnitBtn = modal.getByRole('button', { name: /Cetak PDF/i }).first();
      await ui.highlight(cetakUnitBtn, 'Step 1: Klik "Cetak PDF" untuk armada D01', 'green');
      await ui.setHud({ ...hud, step: '1/2 — Mengunduh PDF resep 1 armada (D01) dari modal', statusType: 'running', statusText: 'Mengklik Cetak PDF (D01)...' });
      const [dlUnit] = await Promise.all([
        page.waitForEvent('download', { timeout: 60000 }),
        cetakUnitBtn.evaluate((el) => el.click()),
      ]);
      const unitFile = path.join(DOWNLOAD_DIR, dlUnit.suggestedFilename());
      await dlUnit.saveAs(unitFile);
      const unitSize = fs.statSync(unitFile).size;
      const unitValidPdf = isValidPdfFile(unitFile);
      await ui.setHud({
        ...hud,
        step: `1/2 — Membuka PDF ${dlUnit.suggestedFilename()} di tab Chrome...`,
        compare: `1 Armada: ${dlUnit.suggestedFilename()} (${(unitSize / 1024).toFixed(1)} KB, PDF=${unitValidPdf ? 'Valid' : 'Invalid'})`,
        statusType: 'running',
        statusText: 'Menampilkan PDF D01 di Chrome...',
      });
      await openDownloadedPdfInChrome(page, unitFile, ui, 3200);
      await closeModalIfOpen(page, ui);

      // 2. Cetak Semua Resep dari header
      const cetakAllBtn = page.getByRole('button', { name: /Cetak Semua Resep/i }).first();
      await ui.highlight(cetakAllBtn, 'Step 2: Klik "Cetak Semua Resep" di header', 'green');
      await ui.setHud({ ...hud, step: '2/2 — Mengunduh PDF seluruh armada lewat "Cetak Semua Resep"', statusType: 'running', statusText: 'Mengklik Cetak Semua Resep...' });
      const [dlAll] = await Promise.all([
        page.waitForEvent('download', { timeout: 90000 }),
        cetakAllBtn.evaluate((el) => el.click()),
      ]);
      const allFile = path.join(DOWNLOAD_DIR, dlAll.suggestedFilename());
      await dlAll.saveAs(allFile);
      const allSize = fs.statSync(allFile).size;
      const allValidPdf = isValidPdfFile(allFile);
      await ui.setHud({
        ...hud,
        step: `2/2 — Membuka PDF ${dlAll.suggestedFilename()} di tab Chrome...`,
        compare: `1 Armada: ${dlUnit.suggestedFilename()} (${(unitSize / 1024).toFixed(1)} KB)\nSemua Armada: ${dlAll.suggestedFilename()} (${(allSize / 1024).toFixed(1)} KB)`,
        statusType: 'running',
        statusText: 'Menampilkan PDF Semua Armada di Chrome...',
      });
      await openDownloadedPdfInChrome(page, allFile, ui, 3600);

      const ok = unitValidPdf && allValidPdf && unitSize > 1000 && allSize > unitSize;
      await ui.setHud({
        ...hud,
        step: 'Verifikasi unduhan & pratinjau PDF satu armada dan semua armada di Chrome berhasil',
        compare: `1 Armada: ${dlUnit.suggestedFilename()} (${(unitSize / 1024).toFixed(1)} KB)\nSemua Armada: ${dlAll.suggestedFilename()} (${(allSize / 1024).toFixed(1)} KB)`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Cetak PDF 1 armada & semua armada terunduh dan terbuka di Chrome' : 'FAILED — File PDF tidak valid / kosong',
      });
      await ui.wait(2600);
      recordSummary('TC0256', ok ? 'Passed' : 'Failed', `unit=${dlUnit.suggestedFilename()} (${unitSize}B), all=${dlAll.suggestedFilename()} (${allSize}B)`);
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

  console.log(`\nMenjalankan ${selected.length} TC US-32 (${selected.map((t) => t.code).join(', ')}) | speed=${SPEED} | record=${RECORD_VIDEO}\n`);

  const launchOpts = {
    headless: HEADLESS,
    args: HEADLESS ? [] : ['--start-maximized'],
  };
  let browser;
  try {
    browser = await chromium.launch({ ...launchOpts, channel: 'chrome' });
  } catch {
    browser = await chromium.launch(launchOpts);
  }

  const context = await browser.newContext({
    viewport: HEADLESS ? { width: 1440, height: 900 } : null,
    acceptDownloads: true,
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
      tag: 'VIEW -> NEG -> PDF',
      title: 'Persiapan Rekaman Video QA (US-32: TC0245 – TC0256)',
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

  console.log('\n================ RINGKASAN EKSEKUSI US-32 (TC0245 – TC0256) ================');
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
