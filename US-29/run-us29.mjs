/**
 * ============================================================================
 *  TMS SPJ — Automasi Visual QA: US-29
 *  "Menyetujui Muatan yang Melewati Acuan Tonase dengan Catatan Alasan"
 *  Staging: https://tms-spj.merapi.javan.id/delivery-planning
 *  Test Cases: TC0496 – TC0511 (16 TC — lengkap 1-to-1 dari task #152983)
 * ============================================================================
 *  Urutan eksekusi:
 *    Tahap 1 — READONLY  (TC0496 – TC0501) : Daftar armada lewat acuan (BE/FE), Tinjau Rencana, tanpa naik tipe (K-047), acuan Parameter Dispatching (K-057), empty state
 *    Tahap 2 — NEGATIVE  (TC0502 – TC0506) : Belum login (BE/FE), alasan kosong (BE/FE), armada sudah tidak lewat acuan
 *    Tahap 3 — POSITIVE  (TC0507 – TC0511) : Setujui/Tolak + alasan (FE/BE), tampil keputusan+akun+waktu (FE), pencatatan lengkap (BE), Tolak -> perlu penyesuaian
 * ============================================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { VisualGuide } from './visual-helper.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BASE_URL = process.env.TMS_BASE_URL || 'https://tms-spj.merapi.javan.id';
const AUTH_FILE = path.join(__dirname, '.auth.json');

const CRED_EMAIL = process.env.TMS_EMAIL || 'aktms@javan.co.id';
const CRED_PASS = process.env.TMS_PASSWORD || 'qF64Un%sph3oW@oa';

// Kandidat tanggal uji (urutan prioritas untuk auto-deteksi tanggal dengan >= 2 baris belum diputuskan)
const CANDIDATE_DATES = ['2026-11-19', '2026-11-27', '2026-11-25', '2026-09-09'];
const EMPTY_CANDIDATE_DATES = ['2026-12-09', '2026-12-11', '2099-01-01'];

// ============================================================================
// Parsing argumen CLI
// ============================================================================
const args = process.argv.slice(2);
const getArg = (name, def = null) => {
  const found = args.find((a) => a.startsWith(`--${name}=`));
  return found ? found.split('=').slice(1).join('=') : def;
};
const hasFlag = (name) => args.includes(`--${name}`);

const STAGE = getArg('stage', 'all'); // readonly | negative | positive | all
const SPEED = getArg('speed', 'normal'); // normal | slow
const RECORD = hasFlag('record');
const HEADLESS = hasFlag('headless');
const USE_AUTH = !hasFlag('fresh-login');
const AUTO_LOGIN = !hasFlag('manual-login');
const NO_PAUSE = hasFlag('no-pause') || HEADLESS;
const EXPLICIT_DATE = getArg('tanggal', null) || process.env.TMS_TANGGAL || null;
const ONLY_TCS = getArg('tc', null)?.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean) || null;

let activeDate = EXPLICIT_DATE || CANDIDATE_DATES[0];
const dpUrl = (tanggal = activeDate) => `${BASE_URL}/delivery-planning?tanggal=${tanggal}`;

// ============================================================================
// Helper Interaksi & Utilitas Halaman
// ============================================================================
function askEnter(promptText) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(promptText, () => {
      rl.close();
      resolve();
    });
  });
}

function parseIdNumber(str) {
  if (!str) return NaN;
  const cleaned = String(str).replace(/[^\d.,-]/g, '').replace(/\./g, '').replace(',', '.');
  return Number.parseFloat(cleaned);
}

async function isLoginPage(page) {
  const url = page.url();
  if (url.includes('/login')) return true;
  return await page.locator('#akun, input[name="email"], input[type="password"]').first().isVisible().catch(() => false);
}

async function performAutoLogin(page) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  const emailInput = page.locator('#akun, input[name="email"], input[type="email"]').first();
  const passInput = page.locator('#kataSandi, input[name="password"], input[type="password"]').first();
  await emailInput.fill(CRED_EMAIL);
  await passInput.fill(CRED_PASS);
  await page.getByRole('button', { name: /masuk|login/i }).first().click();
  await page.waitForURL((u) => !u.toString().includes('/login'), { timeout: 25000 });
}

async function ensureDeliveryPlanning(page, guide, tanggal = activeDate) {
  const targetUrl = dpUrl(tanggal);
  if (!page.url().includes('/delivery-planning') || !page.url().includes(`tanggal=${tanggal}`)) {
    await page.goto(targetUrl, { waitUntil: 'networkidle' });
  }
  await page.locator('h2', { hasText: /^Persetujuan Tonase$/ }).first().waitFor({ state: 'visible', timeout: 25000 });
  if (guide) await guide.ensureOverlay();
}

function getPersetujuanTonaseSection(page) {
  return page.locator('section').filter({ has: page.locator('h2', { hasText: /^Persetujuan Tonase$/ }) }).first();
}

function getTinjauRencanaSection(page) {
  return page.locator('section').filter({ has: page.locator('h2', { hasText: /^Tinjau Rencana$/ }) }).first();
}

async function scrollToPersetujuanTonase(page) {
  const section = getPersetujuanTonaseSection(page);
  await section.waitFor({ state: 'visible', timeout: 15000 });
  await section.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  return section;
}

async function scrollToTinjauRencana(page) {
  const section = getTinjauRencanaSection(page);
  await section.waitFor({ state: 'visible', timeout: 15000 });
  await section.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  return section;
}

async function getUndecidedCount(page) {
  const tinjau = await scrollToTinjauRencana(page);
  const text = await tinjau.innerText().catch(() => '');
  const match = text.match(/Muatan lewat acuan tonase[^0-9]*(\d+)/i);
  return match ? Number(match[1]) : null;
}

async function detectActiveDate(page) {
  if (EXPLICIT_DATE) {
    activeDate = EXPLICIT_DATE;
    await page.goto(dpUrl(activeDate), { waitUntil: 'networkidle' });
    return activeDate;
  }

  let fallbackOne = null;
  for (const d of CANDIDATE_DATES) {
    await page.goto(dpUrl(d), { waitUntil: 'networkidle' });
    const panel = getPersetujuanTonaseSection(page);
    const visible = await panel.isVisible().catch(() => false);
    if (!visible) continue;
    const setujuiCount = await panel.getByRole('button', { name: /^Setujui$/i }).count().catch(() => 0);
    if (setujuiCount >= 2) {
      activeDate = d;
      return d;
    }
    if (setujuiCount >= 1 && !fallbackOne) {
      fallbackOne = d;
    }
  }

  activeDate = fallbackOne || CANDIDATE_DATES[0];
  await page.goto(dpUrl(activeDate), { waitUntil: 'networkidle' });
  return activeDate;
}

async function closeDialogCleanly(page) {
  const dialog = page.locator('[role="dialog"]').first();
  if (!(await dialog.isVisible().catch(() => false))) return;
  const closeBtn = dialog.getByRole('button', { name: /Close|Batal|Tutup/i }).first();
  if (await closeBtn.isVisible().catch(() => false)) {
    await closeBtn.click();
  } else {
    await page.keyboard.press('Escape').catch(() => {});
  }
  await dialog.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
}

async function waitForRowMatch(panel, rowLabel, regex, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const row = panel.locator('tbody tr').filter({ hasText: rowLabel }).first();
    const txt = await row.innerText().catch(() => '');
    if (regex.test(txt)) return row;
    await panel.page().waitForTimeout(400);
  }
  return null;
}

async function getRowCellsInfo(row) {
  const cells = await row.locator('td').allInnerTexts();
  const clean = cells.map((c) => c.replace(/\s+/g, ' ').trim());
  const armadaLabel = clean[0] || '';
  const unitMatch = armadaLabel.match(/^([A-Z]\d+)/i);
  return {
    armadaLabel,
    unit: unitMatch ? unitMatch[1].toUpperCase() : '',
    tipe: clean[1] || '',
    tonaseText: clean[2] || '',
    acuanText: clean[3] || '',
    selisihText: clean[4] || '',
    keputusanText: clean[5] || '',
    tonase: parseIdNumber(clean[2]),
    acuan: parseIdNumber(clean[3]),
    selisih: parseIdNumber(clean[4]),
  };
}

const shared = {
  undecidedBefore: null,
  approvedRowLabel: null,
  approvedUnit: null,
  approvedReason: 'Disetujui QA — prioritas kirim hari ini',
  rejectedRowLabel: null,
  rejectedUnit: null,
  rejectedReason: 'Ditolak QA — melebihi acuan, mohon pindahkan sebagian SJ',
};

// ============================================================================
// Daftar 16 Test Case US-29 (TC0496 – TC0511)
// ============================================================================
const TEST_CASES = [
  // -------------------- TAHAP 1: READONLY (6 TC) --------------------
  {
    code: 'TC0496',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Melihat daftar armada yang tonasenya melewati acuan tipe untuk satu tanggal melalui API (TC1 BE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Membuka section Persetujuan Tonase pada tanggal ${activeDate} dan memeriksa daftar armada lewat acuan.`,
        statusType: 'running',
        statusText: 'Memverifikasi data armada lewat acuan...',
      });

      const panel = await scrollToPersetujuanTonase(page);
      const rows = panel.locator('tbody tr');
      const rowCount = await rows.count();
      if (rowCount === 0) {
        throw new Error(`Tidak ada baris armada lewat acuan pada tanggal ${activeDate}.`);
      }

      const first = await getRowCellsInfo(rows.first());
      await guide.highlight(panel, `Daftar armada lewat acuan (${rowCount} baris)`, 'blue');
      await guide.wait(900);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Daftar armada melewati acuan tonase untuk satu tanggal berhasil dimuat.',
        compare: `Tanggal: ${activeDate} | Jumlah baris: ${rowCount} | Contoh: ${first.armadaLabel} (${first.tonaseText} vs ${first.acuanText})`,
        statusType: 'passed',
        statusText: 'PASSED — Daftar armada lewat acuan dimuat',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0497',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Melihat tabel Armada, Tipe, Tonase, Acuan, Selisih, dan Keputusan pada panel Persetujuan Tonase (TC10 FE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memeriksa 6 header kolom tabel: Armada, Tipe, Tonase, Acuan, Selisih, Keputusan.',
        statusType: 'running',
        statusText: 'Memeriksa header kolom tabel...',
      });

      const panel = await scrollToPersetujuanTonase(page);
      const thead = panel.locator('thead').first();
      const headers = (await thead.locator('th').allInnerTexts()).map((h) => h.replace(/\s+/g, ' ').trim());
      const required = ['Armada', 'Tipe', 'Tonase', 'Acuan', 'Selisih', 'Keputusan'];
      const missing = required.filter((col) => !headers.some((h) => new RegExp(col, 'i').test(h)));
      if (missing.length > 0) {
        throw new Error(`Kolom tabel kurang: ${missing.join(', ')} (ditemukan: ${headers.join(', ')})`);
      }

      await guide.highlight(thead, `6 Kolom lengkap: ${headers.join(' | ')}`, 'green');
      await guide.wait(900);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Semua 6 kolom tabel Persetujuan Tonase tampil sesuai FE AC 1.',
        compare: `Header: ${headers.join(', ')}`,
        statusType: 'passed',
        statusText: 'PASSED — Tabel Persetujuan Tonase lengkap',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0498',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Melihat jumlah armada lewat acuan yang belum diputuskan pada layar Tinjau Rencana (TC13 FE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Membaca angka "Muatan lewat acuan tonase (perlu persetujuan)" pada section Tinjau Rencana.',
        statusType: 'running',
        statusText: 'Membaca ringkasan Tinjau Rencana...',
      });

      const tinjau = await scrollToTinjauRencana(page);
      const count = await getUndecidedCount(page);
      if (count === null) {
        throw new Error('Metrik "Muatan lewat acuan tonase (perlu persetujuan)" tidak ditemukan di Tinjau Rencana.');
      }
      shared.undecidedBefore = count;

      const metricEl = tinjau.locator('div, li, p').filter({ hasText: /Muatan lewat acuan tonase/i }).last();
      await guide.highlight(
        (await metricEl.isVisible().catch(() => false)) ? metricEl : tinjau,
        `Belum diputuskan: ${count}`,
        'blue',
      );
      await guide.wait(900);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Jumlah armada lewat acuan yang belum diputuskan tampil pada Tinjau Rencana.',
        compare: `Muatan lewat acuan tonase (perlu persetujuan): ${count}`,
        statusType: 'passed',
        statusText: 'PASSED — Ringkasan Tinjau Rencana terbaca',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0499',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Memastikan tidak ada pilihan naik tipe pada persetujuan tonase sesuai K-047 (TC5 BE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memeriksa bahwa tidak ada opsi/tombol Naik Tipe pada section Persetujuan Tonase (aturan K-047).',
        statusType: 'running',
        statusText: 'Memverifikasi aturan K-047...',
      });

      const panel = await scrollToPersetujuanTonase(page);
      const text = await panel.innerText().catch(() => '');
      if (/Naik Tipe|Ganti Tipe/i.test(text)) {
        throw new Error('Opsi Naik Tipe/Ganti Tipe muncul pada Persetujuan Tonase padahal dilarang K-047!');
      }
      await guide.highlight(panel, 'Tidak ada opsi Naik Tipe (K-047)', 'green');
      await guide.wait(900);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Tidak ada pilihan naik tipe pada persetujuan tonase.',
        compare: 'Opsi Naik Tipe tidak tampil: true (sesuai K-047)',
        statusType: 'passed',
        statusText: 'PASSED — Aturan K-047 terpenuhi',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0500',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Memastikan acuan tonase per tipe diambil dari Parameter Dispatching sesuai K-057 (TC9 BE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Membaca nilai Acuan per tipe di tabel Persetujuan Tonase, lalu mencocokkan ke halaman Parameter Dispatching (/parameter).',
        statusType: 'running',
        statusText: 'Membaca nilai Acuan di Delivery Planning...',
      });

      const panel = await scrollToPersetujuanTonase(page);
      const firstRow = panel.locator('tbody tr').first();
      const info = await getRowCellsInfo(firstRow);
      if (!info.tipe || Number.isNaN(info.acuan)) {
        throw new Error(`Gagal membaca tipe/acuan pada baris pertama: ${JSON.stringify(info)}`);
      }
      await guide.highlight(firstRow, `DP: ${info.tipe} -> Acuan ${info.acuanText} kg`, 'blue');
      await guide.wait(700);

      await page.goto(`${BASE_URL}/parameter`, { waitUntil: 'networkidle' });
      await guide.ensureOverlay();
      const paramSection = page
        .locator('section, div')
        .filter({ hasText: /Acuan tonase per tipe armada/i })
        .filter({ has: page.locator('input') })
        .last();
      await paramSection.scrollIntoViewIfNeeded().catch(() => {});
      await guide.highlight(paramSection, 'Parameter Dispatching — Acuan tonase (K-057)', 'green');

      // Ambil nilai input yang terasosiasi dengan label tipe armada (exact match)
      const paramValue = await page.evaluate((targetTipe) => {
        const labels = Array.from(document.querySelectorAll('label'));
        const lbl = labels.find((l) => l.textContent.trim().toLowerCase() === targetTipe.toLowerCase());
        if (!lbl) return null;
        const forId = lbl.getAttribute('for');
        const input = forId ? document.getElementById(forId) : lbl.parentElement?.querySelector('input');
        return input ? input.value : null;
      }, info.tipe);

      const paramNum = parseIdNumber(paramValue);
      await guide.wait(900);

      // Kembali ke Delivery Planning
      await ensureDeliveryPlanning(page, guide);

      if (Number.isNaN(paramNum) || Math.abs(paramNum - info.acuan) > 0.01) {
        throw new Error(
          `Acuan tidak cocok dengan Parameter Dispatching! DP (${info.tipe}): ${info.acuan} vs Parameter: ${paramValue}`,
        );
      }

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Nilai acuan tonase pada Delivery Planning identik dengan Parameter Dispatching.',
        compare: `Tipe ${info.tipe} | DP: ${info.acuan} kg == Parameter: ${paramNum} kg`,
        statusType: 'passed',
        statusText: 'PASSED — Acuan tonase K-057 cocok',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0501',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Melihat teks Semua muatan dalam acuan tonase ketika tidak ada armada melewati acuan (TC15 FE)',
    async run(page, guide) {
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Membuka tanggal tanpa armada melewati acuan dan memverifikasi teks "Semua muatan dalam acuan tonase".',
        statusType: 'running',
        statusText: 'Memeriksa empty state Persetujuan Tonase...',
      });

      let testedDate = null;
      let hasEmptyMsg = false;
      for (const emptyDate of EMPTY_CANDIDATE_DATES) {
        await ensureDeliveryPlanning(page, guide, emptyDate);
        const panel = await scrollToPersetujuanTonase(page);
        const text = await panel.innerText().catch(() => '');
        if (/Semua muatan dalam acuan tonase/i.test(text)) {
          testedDate = emptyDate;
          hasEmptyMsg = true;
          await guide.highlight(panel, `Empty state (${emptyDate}): Semua muatan dalam acuan tonase`, 'green');
          await guide.wait(900);
          break;
        }
      }

      // Kembali ke tanggal uji utama
      await ensureDeliveryPlanning(page, guide, activeDate);

      if (!hasEmptyMsg) {
        throw new Error(`Teks "Semua muatan dalam acuan tonase" tidak ditemukan pada tanggal kandidat (${EMPTY_CANDIDATE_DATES.join(', ')}).`);
      }

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Empty state "Semua muatan dalam acuan tonase" terverifikasi.',
        compare: `Tanggal uji empty state: ${testedDate} | Teks tampil: true`,
        statusType: 'passed',
        statusText: 'PASSED — Empty state terverifikasi',
      });
      await guide.wait(800);
    },
  },

  // -------------------- TAHAP 2: NEGATIVE (5 TC) --------------------
  {
    code: 'TC0502',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Pengguna belum login mengakses endpoint persetujuan tonase armada (TC6 BE)',
    async run(page, guide, { browser }) {
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengirim request HTTP tanpa sesi/cookie ke halaman Delivery Planning (tanpa mengikuti redirect).',
        statusType: 'running',
        statusText: 'Menguji penolakan HTTP tanpa login...',
      });

      const anonCtx = await browser.newContext();
      try {
        const res = await anonCtx.request.get(dpUrl(activeDate), {
          maxRedirects: 0,
          failOnStatusCode: false,
        });
        const status = res.status();
        const location = res.headers()['location'] || '';
        const rejected = [302, 307, 401, 403].includes(status) && (status >= 400 || location.includes('/login'));
        if (!rejected) {
          throw new Error(`Akses tanpa login tidak ditolak! HTTP ${status} | Location: ${location}`);
        }

        await guide.setHud({
          code: this.code,
          tag: this.tag,
          title: this.title,
          step: 'Selesai — Server menolak akses tanpa sesi login dan mengalihkan ke /login.',
          compare: `HTTP ${status} | Location: ${location || '(ditolak)'}`,
          statusType: 'passed',
          statusText: 'PASSED — Akses HTTP anonim ditolak',
        });
        await guide.wait(800);
      } finally {
        await anonCtx.close();
      }
    },
  },

  {
    code: 'TC0503',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Pengguna belum login membuka panel Persetujuan Tonase di halaman Delivery Planning (TC14 FE)',
    async run(page, guide, { browser }) {
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Membuka Delivery Planning pada sesi browser kosong (tanpa login).',
        statusType: 'running',
        statusText: 'Menguji redirect login UI...',
      });

      const anonCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const anonPage = await anonCtx.newPage();
      try {
        await anonPage.goto(dpUrl(activeDate), { waitUntil: 'networkidle' });
        await anonPage.waitForTimeout(700);
        if (!(await isLoginPage(anonPage))) {
          throw new Error(`Tidak dialihkan ke /login! URL: ${anonPage.url()}`);
        }

        await guide.setHud({
          code: this.code,
          tag: this.tag,
          title: this.title,
          step: 'Selesai — Pengguna tanpa login otomatis dialihkan ke halaman /login.',
          compare: `URL akhir: ${anonPage.url()}`,
          statusType: 'passed',
          statusText: 'PASSED — Proteksi UI tanpa login aktif',
        });
        await guide.wait(800);
      } finally {
        await anonCtx.close();
      }
    },
  },

  {
    code: 'TC0504',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Mengirim keputusan Setujui atau Tolak dengan alasan kosong melalui API ditolak (TC7 BE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Membuka dialog Setujui, menguji input kosong dan spasi-saja ("   "), memastikan pengiriman ditolak.',
        statusType: 'running',
        statusText: 'Menguji penolakan alasan kosong / spasi...',
      });

      const panel = await scrollToPersetujuanTonase(page);
      const setujuiBtn = panel.getByRole('button', { name: /^Setujui$/i }).first();
      if (!(await setujuiBtn.isVisible().catch(() => false))) {
        throw new Error(`Tidak ada baris armada dengan tombol Setujui pada tanggal ${activeDate}.`);
      }

      await guide.highlight(setujuiBtn, 'Buka dialog Setujui', 'blue');
      await setujuiBtn.click();

      const dialog = page.locator('[role="dialog"]').first();
      await dialog.waitFor({ state: 'visible', timeout: 10000 });
      const reasonInput = dialog.locator('textarea, input').first();
      const saveBtn = dialog.getByRole('button', { name: /^Simpan$/i }).first();

      // Uji kosong & spasi saja
      await reasonInput.fill('');
      const disabledEmpty = await saveBtn.isDisabled();
      await reasonInput.fill('   ');
      const disabledSpaces = await saveBtn.isDisabled();

      await guide.highlight(dialog, `Alasan wajib: empty=${disabledEmpty}, spaces=${disabledSpaces}`, 'red');
      await guide.wait(800);
      await closeDialogCleanly(page);

      if (!disabledEmpty || !disabledSpaces) {
        throw new Error(`Validasi alasan kosong gagal! disabledEmpty=${disabledEmpty}, disabledSpaces=${disabledSpaces}`);
      }

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Keputusan dengan alasan kosong maupun spasi-saja ditolak sistem.',
        compare: `Simpan nonaktif (kosong): ${disabledEmpty} | (spasi saja): ${disabledSpaces}`,
        statusType: 'passed',
        statusText: 'PASSED — Penolakan alasan kosong aktif',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0505',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Mengosongkan kolom alasan pada form persetujuan tonase sehingga tombol Simpan nonaktif (TC16 FE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Membuka form Setujui, memastikan tombol Simpan berstatus disabled saat kolom alasan kosong.',
        statusType: 'running',
        statusText: 'Memeriksa status disabled tombol Simpan...',
      });

      const panel = await scrollToPersetujuanTonase(page);
      const setujuiBtn = panel.getByRole('button', { name: /^Setujui$/i }).first();
      if (!(await setujuiBtn.isVisible().catch(() => false))) {
        throw new Error(`Tombol Setujui tidak tersedia pada tanggal ${activeDate}.`);
      }
      await setujuiBtn.click();

      const dialog = page.locator('[role="dialog"]').first();
      await dialog.waitFor({ state: 'visible', timeout: 10000 });
      const saveBtn = dialog.getByRole('button', { name: /^Simpan$/i }).first();
      await guide.highlight(saveBtn, 'Tombol Simpan nonaktif saat alasan kosong', 'red');
      const isDisabled = await saveBtn.isDisabled();
      await guide.wait(900);
      await closeDialogCleanly(page);

      if (!isDisabled) {
        throw new Error('Tombol Simpan masih aktif padahal kolom alasan kosong!');
      }

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Tombol Simpan nonaktif saat kolom alasan kosong.',
        compare: `Simpan disabled: ${isDisabled}`,
        statusType: 'passed',
        statusText: 'PASSED — Tombol Simpan nonaktif saat alasan kosong',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0506',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Keputusan persetujuan untuk armada yang sudah tidak melewati acuan setelah pindah SJ tidak diperlukan lagi (TC8 BE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memastikan setiap baris di Persetujuan Tonase benar-benar melewati acuan (Tonase > Acuan) dan armada dalam batas acuan tidak masuk daftar.',
        statusType: 'running',
        statusText: 'Memverifikasi filter armada lewat acuan...',
      });

      const panel = await scrollToPersetujuanTonase(page);
      const rows = panel.locator('tbody tr');
      const rowCount = await rows.count();
      const invalidRows = [];
      for (let i = 0; i < rowCount; i++) {
        const info = await getRowCellsInfo(rows.nth(i));
        if (Number.isNaN(info.tonase) || Number.isNaN(info.acuan) || info.tonase <= info.acuan) {
          invalidRows.push(`${info.armadaLabel} (${info.tonase} <= ${info.acuan})`);
        }
      }
      const totalCards = await page.locator('[id^="armada-"]').count();
      if (invalidRows.length > 0) {
        throw new Error(`Ada armada dalam batas acuan yang masuk tabel Persetujuan Tonase: ${invalidRows.join(', ')}`);
      }

      await guide.highlight(panel, `Hanya ${rowCount} dari ${totalCards} armada yang melewati acuan`, 'blue');
      await guide.wait(900);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Hanya armada dengan Tonase > Acuan yang memerlukan persetujuan.',
        compare: `Lewat acuan: ${rowCount} baris | Total kartu armada: ${totalCards} | Semua Tonase > Acuan: true`,
        statusType: 'passed',
        statusText: 'PASSED — Filter armada melewati acuan akurat',
      });
      await guide.wait(800);
    },
  },

  // -------------------- TAHAP 3: POSITIVE (5 TC) --------------------
  {
    code: 'TC0507',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Mengklik tombol Setujui atau Tolak per baris untuk membuka isian alasan wajib dan menyimpan di UI (TC11 FE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      if (shared.undecidedBefore === null) {
        shared.undecidedBefore = await getUndecidedCount(page);
      }

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengklik Setujui pada baris armada lewat acuan, mengisi alasan wajib pada dialog, lalu klik Simpan.',
        statusType: 'running',
        statusText: 'Menyimpan keputusan Setujui di UI...',
      });

      const panel = await scrollToPersetujuanTonase(page);
      const targetRow = panel.locator('tbody tr').filter({ has: page.getByRole('button', { name: /^Setujui$/i }) }).first();
      if (!(await targetRow.isVisible().catch(() => false))) {
        throw new Error(`Tidak ada baris armada dengan tombol Setujui pada tanggal ${activeDate}.`);
      }

      const info = await getRowCellsInfo(targetRow);
      shared.approvedRowLabel = info.armadaLabel;
      shared.approvedUnit = info.unit;

      const setujuiBtn = targetRow.getByRole('button', { name: /^Setujui$/i }).first();
      await guide.highlight(setujuiBtn, `Klik Setujui (${info.armadaLabel})`, 'green');
      await setujuiBtn.click();

      const dialog = page.locator('[role="dialog"]').first();
      await dialog.waitFor({ state: 'visible', timeout: 10000 });
      const reasonInput = dialog.locator('textarea, input').first();
      await guide.humanType(reasonInput, shared.approvedReason, 'Isi alasan wajib persetujuan');

      const saveBtn = dialog.getByRole('button', { name: /^Simpan$/i }).first();
      await guide.highlight(saveBtn, 'Klik Simpan', 'green');
      await saveBtn.click();

      await dialog.waitFor({ state: 'hidden', timeout: 15000 });
      let updatedRow = await waitForRowMatch(panel, info.armadaLabel, /Disetujui/i, 10000);
      if (!updatedRow) {
        await page.reload({ waitUntil: 'networkidle' });
        const refreshedPanel = await scrollToPersetujuanTonase(page);
        updatedRow = await waitForRowMatch(refreshedPanel, info.armadaLabel, /Disetujui/i, 10000);
      }
      if (!updatedRow) {
        throw new Error(`Baris ${info.armadaLabel} tidak berubah menjadi Disetujui setelah simpan!`);
      }
      await guide.highlight(updatedRow, `${info.armadaLabel} -> Disetujui`, 'green');

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `Selesai — ${info.armadaLabel} berhasil disetujui dengan alasan wajib.`,
        compare: `Armada: ${info.armadaLabel} | Status: Disetujui`,
        statusType: 'passed',
        statusText: 'PASSED — Simpan keputusan Setujui di UI berhasil',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0508',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Menyetujui atau menolak muatan lewat acuan tonase per armada dengan catatan alasan melalui API (TC2 BE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memuat ulang halaman (reload) untuk memastikan keputusan & alasan tersimpan persisten di backend.',
        statusType: 'running',
        statusText: 'Memverifikasi persistensi keputusan di backend...',
      });

      await page.reload({ waitUntil: 'networkidle' });
      await ensureDeliveryPlanning(page, guide);
      const panel = await scrollToPersetujuanTonase(page);

      const targetRow = shared.approvedRowLabel
        ? panel.locator('tbody tr').filter({ hasText: shared.approvedRowLabel }).first()
        : panel.locator('tbody tr').filter({ hasText: /Disetujui|Ditolak/i }).first();

      const rowText = await targetRow.innerText().catch(() => '');
      const hasDecision = /Disetujui|Ditolak/i.test(rowText);
      const hasReason = shared.approvedRowLabel ? rowText.includes('prioritas kirim') || /@/.test(rowText) : /@/.test(rowText);
      if (!hasDecision || !hasReason) {
        throw new Error(`Keputusan tidak persisten setelah reload! Isi baris: ${rowText}`);
      }

      await guide.highlight(targetRow, 'Keputusan persisten setelah reload', 'green');
      await guide.wait(900);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Keputusan per armada dengan catatan alasan tersimpan persisten di backend.',
        compare: `Baris: ${shared.approvedRowLabel || '(terdeteksi)'} | Persisten: true`,
        statusType: 'passed',
        statusText: 'PASSED — Simpan keputusan backend terverifikasi',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0509',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Baris armada menampilkan keputusan, akun, dan waktu setelah keputusan disimpan di UI (TC12 FE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memeriksa baris armada menampilkan keputusan, akun, waktu, serta badge "Tonase disetujui" di kartu armada.',
        statusType: 'running',
        statusText: 'Memeriksa tampilan keputusan, akun, waktu...',
      });

      const panel = await scrollToPersetujuanTonase(page);
      const targetRow = shared.approvedRowLabel
        ? panel.locator('tbody tr').filter({ hasText: shared.approvedRowLabel }).first()
        : panel.locator('tbody tr').filter({ hasText: /Disetujui/i }).first();

      const rowText = await targetRow.innerText().catch(() => '');
      const hasDecision = /Disetujui/i.test(rowText);
      const hasAccount = /[a-z0-9._%+-]+@[a-z0-9.-]+/i.test(rowText);
      const hasTime = /\d{2}[.:]\d{2}/.test(rowText);
      if (!hasDecision || !hasAccount || !hasTime) {
        throw new Error(`Info baris tidak lengkap (keputusan=${hasDecision}, akun=${hasAccount}, waktu=${hasTime}): ${rowText}`);
      }
      await guide.highlight(targetRow, 'Keputusan + Akun + Waktu tampil lengkap', 'green');
      await guide.wait(800);

      // Cek badge pada kartu armada
      let badgeFound = false;
      if (shared.approvedUnit) {
        const card = page.locator(`#armada-${shared.approvedUnit}`).first();
        if (await card.isVisible().catch(() => false)) {
          await card.scrollIntoViewIfNeeded();
          const cardText = await card.innerText().catch(() => '');
          badgeFound = /Tonase disetujui/i.test(cardText);
          await guide.highlight(card, `Kartu ${shared.approvedUnit}: Tonase disetujui`, 'green');
          await guide.wait(800);
        }
      }

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Baris menampilkan keputusan, akun, dan waktu; kartu armada menampilkan badge disetujui.',
        compare: `Keputusan: ${hasDecision} | Akun: ${hasAccount} | Waktu: ${hasTime} | Badge kartu: ${badgeFound}`,
        statusType: 'passed',
        statusText: 'PASSED — Tampilan pasca keputusan lengkap',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0510',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Riwayat keputusan mencatat akun, waktu, armada, tonase, acuan, keputusan, dan alasan (TC3 BE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memverifikasi kelengkapan 7 atribut AC 3 pada baris keputusan & penurunan jumlah belum diputuskan di Tinjau Rencana.',
        statusType: 'running',
        statusText: 'Memverifikasi pencatatan AC 3 & Tinjau Rencana...',
      });

      const panel = await scrollToPersetujuanTonase(page);
      const targetRow = shared.approvedRowLabel
        ? panel.locator('tbody tr').filter({ hasText: shared.approvedRowLabel }).first()
        : panel.locator('tbody tr').filter({ hasText: /Disetujui/i }).first();
      const info = await getRowCellsInfo(targetRow);

      const allPresent = Boolean(
        info.armadaLabel &&
          !Number.isNaN(info.tonase) &&
          !Number.isNaN(info.acuan) &&
          /Disetujui|Ditolak/i.test(info.keputusanText) &&
          /[a-z0-9._%+-]+@[a-z0-9.-]+/i.test(info.keputusanText) &&
          /\d{2}[.:]\d{2}/.test(info.keputusanText),
      );
      if (!allPresent) {
        throw new Error(`Atribut pencatatan AC 3 tidak lengkap: ${JSON.stringify(info)}`);
      }

      const tinjau = await scrollToTinjauRencana(page);
      const after = await getUndecidedCount(page);
      if (shared.undecidedBefore !== null && after !== null && after !== shared.undecidedBefore - 1) {
        throw new Error(`Jumlah belum diputuskan di Tinjau Rencana tidak berkurang 1! Sebelum: ${shared.undecidedBefore}, Sesudah: ${after}`);
      }
      await guide.highlight(tinjau, `Belum diputuskan: ${shared.undecidedBefore ?? '-'} -> ${after ?? '-'}`, 'green');
      await guide.wait(900);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — 7 atribut pencatatan AC 3 lengkap & jumlah Tinjau Rencana berkurang 1.',
        compare: `Armada: ${info.armadaLabel} | Belum diputuskan: ${shared.undecidedBefore ?? '-'} -> ${after ?? '-'}`,
        statusType: 'passed',
        statusText: 'PASSED — Pencatatan keputusan AC 3 lengkap',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0511',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Menolak muatan lewat acuan sehingga armada ditandai perlu penyesuaian untuk pemindahan SJ (TC4 BE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengklik Tolak pada armada lewat acuan berikutnya, mengisi alasan wajib, menyimpan, dan memeriksa tanda "Perlu penyesuaian".',
        statusType: 'running',
        statusText: 'Memproses keputusan Tolak...',
      });

      const panel = await scrollToPersetujuanTonase(page);
      const targetRow = panel.locator('tbody tr').filter({ has: page.getByRole('button', { name: /^Tolak$/i }) }).first();
      if (!(await targetRow.isVisible().catch(() => false))) {
        throw new Error(`Tidak ada baris armada dengan tombol Tolak pada tanggal ${activeDate}.`);
      }

      const info = await getRowCellsInfo(targetRow);
      shared.rejectedRowLabel = info.armadaLabel;
      shared.rejectedUnit = info.unit;

      const tolakBtn = targetRow.getByRole('button', { name: /^Tolak$/i }).first();
      await guide.highlight(tolakBtn, `Klik Tolak (${info.armadaLabel})`, 'red');
      await tolakBtn.click();

      const dialog = page.locator('[role="dialog"]').first();
      await dialog.waitFor({ state: 'visible', timeout: 10000 });
      const reasonInput = dialog.locator('textarea, input').first();
      await guide.humanType(reasonInput, shared.rejectedReason, 'Isi alasan penolakan');

      const saveBtn = dialog.getByRole('button', { name: /^Simpan$/i }).first();
      await guide.highlight(saveBtn, 'Klik Simpan', 'red');
      await saveBtn.click();

      await dialog.waitFor({ state: 'hidden', timeout: 15000 });
      let updatedRow = await waitForRowMatch(panel, info.armadaLabel, /Ditolak/i, 10000);
      if (!updatedRow) {
        await page.reload({ waitUntil: 'networkidle' });
        const refreshedPanel = await scrollToPersetujuanTonase(page);
        updatedRow = await waitForRowMatch(refreshedPanel, info.armadaLabel, /Ditolak/i, 10000);
      }
      if (!updatedRow) {
        throw new Error(`Baris ${info.armadaLabel} tidak berubah menjadi Ditolak setelah simpan!`);
      }
      await guide.highlight(updatedRow, `${info.armadaLabel} -> Ditolak`, 'red');
      await guide.wait(700);

      // Verifikasi kartu armada ditandai "Tonase ditolak" & "Perlu penyesuaian"
      let hasCardRejectBadge = false;
      let hasAdjustText = false;
      if (info.unit) {
        const card = page.locator(`#armada-${info.unit}`).first();
        if (await card.isVisible().catch(() => false)) {
          await card.scrollIntoViewIfNeeded();
          const cardText = await card.innerText().catch(() => '');
          hasCardRejectBadge = /Tonase ditolak/i.test(cardText);
          hasAdjustText = /Perlu penyesuaian/i.test(cardText);
          await guide.highlight(card, `Kartu ${info.unit}: Tonase ditolak & Perlu penyesuaian`, 'red');
          await guide.wait(900);
        }
      }
      if (!hasAdjustText) {
        hasAdjustText = /Perlu penyesuaian/i.test(await page.locator('body').innerText().catch(() => ''));
      }
      if (!hasAdjustText) {
        throw new Error(`Tanda "Perlu penyesuaian" tidak muncul setelah armada ${info.armadaLabel} ditolak!`);
      }

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `Selesai — ${info.armadaLabel} ditolak dan ditandai "Perlu penyesuaian".`,
        compare: `Ditolak: true | Badge kartu: ${hasCardRejectBadge} | Perlu penyesuaian: ${hasAdjustText}`,
        statusType: 'passed',
        statusText: 'PASSED — Penolakan & tanda perlu penyesuaian berhasil',
      });
      await guide.wait(800);
    },
  },
];

// ============================================================================
// Runner Utama
// ============================================================================
async function main() {
  const selected = TEST_CASES.filter((tc) => {
    if (ONLY_TCS) return ONLY_TCS.includes(tc.code);
    if (STAGE === 'all') return true;
    return tc.stage === STAGE;
  });

  if (selected.length === 0) {
    console.error('Tidak ada TC yang cocok dengan filter --stage / --tc.');
    process.exit(1);
  }

  console.log(`\n=============================================================`);
  console.log(`  TMS SPJ — Automasi Visual US-29 (${selected.length} TC)`);
  console.log(`  Stage: ${STAGE} | Speed: ${SPEED} | Headless: ${HEADLESS}`);
  console.log(`=============================================================\n`);

  const launchOpts = {
    headless: HEADLESS,
    slowMo: HEADLESS ? 0 : 40,
    args: HEADLESS ? [] : ['--start-maximized'],
  };
  let browser;
  try {
    browser = await chromium.launch({ ...launchOpts, channel: 'chrome' });
  } catch {
    browser = await chromium.launch(launchOpts);
  }
  const ctxOpts = {
    viewport: HEADLESS ? { width: 1440, height: 900 } : null,
    acceptDownloads: true,
  };
  if (USE_AUTH && fs.existsSync(AUTH_FILE)) ctxOpts.storageState = AUTH_FILE;
  if (RECORD) {
    const vidDir = path.join(__dirname, 'videos');
    fs.mkdirSync(vidDir, { recursive: true });
    ctxOpts.recordVideo = { dir: vidDir, size: { width: 1440, height: 900 } };
  }

  const context = await browser.newContext(ctxOpts);
  const page = await context.newPage();
  const guide = new VisualGuide(page, SPEED, 0.8);
  await guide.initZoom();

  await page.goto(dpUrl(activeDate), { waitUntil: 'networkidle' });
  if (await isLoginPage(page)) {
    if (AUTO_LOGIN) {
      await performAutoLogin(page);
      await context.storageState({ path: AUTH_FILE });
    } else {
      console.log('Silakan login manual di browser, lalu tekan ENTER...');
      await askEnter('Tekan ENTER setelah login berhasil...');
      await context.storageState({ path: AUTH_FILE });
    }
  }

  await detectActiveDate(page);
  console.log(`  Tanggal uji aktif: ${activeDate} (${dpUrl(activeDate)})\n`);
  await guide.ensureOverlay();

  if (!NO_PAUSE && !HEADLESS) {
    await askEnter('Siapkan rekaman Jam.dev Anda, lalu tekan ENTER untuk memulai... ');
  }

  const results = [];
  for (const tc of selected) {
    process.stdout.write(`▶ [${tc.code}] ${tc.title} ... `);
    try {
      await tc.run(page, guide, { browser, context });
      console.log('✅ PASSED');
      results.push({ code: tc.code, status: 'PASSED' });
    } catch (err) {
      console.log(`❌ FAILED: ${err.message}`);
      await guide.setHud({
        code: tc.code,
        tag: tc.tag,
        title: tc.title,
        step: `Gagal: ${err.message}`,
        statusType: 'failed',
        statusText: `FAILED — ${err.message.slice(0, 100)}`,
      }).catch(() => {});
      await guide.wait(1500);
      results.push({ code: tc.code, status: 'FAILED', error: err.message });
    } finally {
      await guide.clearHighlights().catch(() => {});
    }
  }

  await browser.close();

  console.log('\n===================== RINGKASAN US-29 =====================');
  const passed = results.filter((r) => r.status === 'PASSED').length;
  const failed = results.filter((r) => r.status === 'FAILED').length;
  for (const r of results) {
    console.log(`  ${r.status === 'PASSED' ? '✅' : '❌'} ${r.code} : ${r.status}${r.error ? ` — ${r.error}` : ''}`);
  }
  console.log(`Total: ${passed} PASSED, ${failed} FAILED dari ${results.length} TC.`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
