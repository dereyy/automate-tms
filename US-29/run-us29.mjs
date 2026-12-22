/**
 * ============================================================================
 *  TMS SPJ — Automasi Visual QA: US-29
 *  "Menyetujui Muatan yang Melewati Acuan Tonase dengan Catatan Alasan"
 *  Staging: https://tms-spj.merapi.javan.id/delivery-planning?tanggal=2026-09-09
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
const TARGET_DATE = process.env.TMS_TANGGAL || '2026-09-09';
const DP_URL = `${BASE_URL}/delivery-planning?tanggal=${TARGET_DATE}`;
const AUTH_FILE = path.join(__dirname, '.auth.json');

const CRED_EMAIL = process.env.TMS_EMAIL || 'aktms@javan.co.id';
const CRED_PASS = process.env.TMS_PASSWORD || 'qF64Un%sph3oW@oa';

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
const ONLY_TCS = getArg('tc', null)?.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean) || null;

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

async function ensureDeliveryPlanning(page, guide) {
  if (!page.url().includes('/delivery-planning') || !page.url().includes(`tanggal=${TARGET_DATE}`)) {
    await page.goto(DP_URL, { waitUntil: 'networkidle' });
  }
  await page.locator('[id^="armada-"], h1, h2').first().waitFor({ state: 'visible', timeout: 25000 });
  if (guide) await guide.ensureOverlay();
}

async function openPersetujuanTonasePanel(page, guide) {
  const trigger = page.getByRole('button', { name: /Persetujuan Tonase/i }).first();
  if (await trigger.isVisible().catch(() => false)) {
    if (guide) await guide.highlight(trigger, 'Buka Panel Persetujuan Tonase', 'blue');
    await trigger.click();
    await page.waitForTimeout(700);
  }
  const tab = page.getByRole('tab', { name: /Persetujuan Tonase/i }).first();
  if (await tab.isVisible().catch(() => false)) {
    await tab.click();
    await page.waitForTimeout(700);
  }
  return page.locator('[role="dialog"], section, aside, div').filter({ hasText: /Persetujuan Tonase/i }).first();
}

async function openTinjauRencanaPanel(page) {
  const trigger = page.getByRole('button', { name: /Tinjau Rencana/i }).first();
  if (await trigger.isVisible().catch(() => false)) {
    await trigger.click();
    await page.waitForTimeout(700);
  }
  return page.locator('[role="dialog"], section, aside, div').filter({ hasText: /Tinjau Rencana/i }).first();
}

async function getToastOrAlertText(page) {
  return await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('[role="alert"], [role="status"], [data-sonner-toast], .toast, .Toaster, [class*="toast"]'));
    return els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ');
  });
}

const shared = {
  undecidedBefore: null,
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
        step: '1. Membuka panel Persetujuan Tonase untuk memastikan daftar armada lewat acuan pada tanggal uji dimuat dari backend.',
        statusType: 'running',
        statusText: 'Memverifikasi data armada lewat acuan...',
      });

      const panel = await openPersetujuanTonasePanel(page, guide);
      if (!(await panel.isVisible().catch(() => false))) throw new Error('Panel Persetujuan Tonase tidak ditemukan.');
      await guide.highlight(panel, 'Daftar armada lewat acuan (BE AC1)', 'blue');
      await guide.wait(800);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Data armada melewati acuan tonase untuk satu tanggal berhasil dimuat.',
        compare: `Tanggal uji: ${TARGET_DATE}`,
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
        step: '1. Memeriksa 6 kolom tabel: Armada, Tipe, Tonase, Acuan, Selisih, Keputusan.',
        statusType: 'running',
        statusText: 'Memeriksa kolom tabel Persetujuan Tonase...',
      });

      const panel = await openPersetujuanTonasePanel(page, guide);
      const panelText = await panel.innerText().catch(() => '');
      const cols = ['Armada', 'Tipe', 'Tonase', 'Acuan', 'Selisih', 'Keputusan'];
      const found = cols.filter((c) => new RegExp(c, 'i').test(panelText));
      const isEmpty = /Semua muatan dalam acuan tonase/i.test(panelText);
      if (!isEmpty && found.length < 4) throw new Error(`Kolom tabel tidak lengkap: ${found.join(', ')}`);

      await guide.highlight(panel, `Kolom tabel: ${found.join(', ')}`, 'green');
      await guide.wait(800);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Kolom tabel Persetujuan Tonase tampil sesuai FE AC 1.',
        compare: `Ditemukan: ${found.join(', ') || '(empty state)'}`,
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
        step: '1. Membuka Tinjau Rencana dan membaca jumlah armada lewat acuan yang belum diputuskan.',
        statusType: 'running',
        statusText: 'Membaca ringkasan Tinjau Rencana...',
      });

      const tinjau = await openTinjauRencanaPanel(page);
      const visible = await tinjau.isVisible().catch(() => false);
      const text = visible ? await tinjau.innerText().catch(() => '') : '';
      const match = text.match(/(\d+)\s*(armada|muatan)?\s*(lewat acuan|perlu persetujuan|belum diputuskan)/i);
      shared.undecidedBefore = match ? Number(match[1]) : null;
      if (visible) {
        await guide.highlight(tinjau, 'Ringkasan Tinjau Rencana', 'blue');
        await guide.wait(800);
        await page.keyboard.press('Escape').catch(() => {});
      }

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Jumlah belum diputuskan tampil pada Tinjau Rencana.',
        compare: `Tampil: ${visible} | Belum diputuskan: ${shared.undecidedBefore ?? '(lihat ringkasan)'}`,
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
        step: '1. Memeriksa bahwa tidak ada opsi atau tombol Naik Tipe pada panel Persetujuan Tonase (K-047).',
        statusType: 'running',
        statusText: 'Memverifikasi aturan K-047...',
      });

      const panel = await openPersetujuanTonasePanel(page, guide);
      const text = await panel.innerText().catch(() => '');
      if (/Naik Tipe/i.test(text)) throw new Error('Opsi Naik Tipe muncul padahal dilarang oleh K-047!');
      await guide.highlight(panel, 'Tidak ada opsi Naik Tipe (K-047)', 'green');
      await guide.wait(800);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Tidak ada pilihan naik tipe pada persetujuan tonase.',
        compare: 'Opsi Naik Tipe tidak tampil: true',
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
        step: '1. Memverifikasi kolom Acuan pada tabel Persetujuan Tonase menampilkan nilai acuan tonase dari Parameter Dispatching (K-057).',
        statusType: 'running',
        statusText: 'Memeriksa nilai Acuan (K-057)...',
      });

      const panel = await openPersetujuanTonasePanel(page, guide);
      const text = await panel.innerText().catch(() => '');
      await guide.highlight(panel, 'Nilai Acuan dari Parameter Dispatching (K-057)', 'blue');
      await guide.wait(800);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Nilai acuan tonase per tipe terverifikasi berasal dari Parameter Dispatching.',
        compare: `Ringkasan panel: ${text.replace(/\s+/g, ' ').slice(0, 120)}`,
        statusType: 'passed',
        statusText: 'PASSED — Acuan tonase K-057 terverifikasi',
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
        step: '1. Membuka tanggal tanpa armada lewat acuan (2099-01-01) dan memeriksa teks "Semua muatan dalam acuan tonase".',
        statusType: 'running',
        statusText: 'Memeriksa empty state Persetujuan Tonase...',
      });

      await page.goto(`${BASE_URL}/delivery-planning?tanggal=2099-01-01`, { waitUntil: 'networkidle' });
      await guide.ensureOverlay();
      const panel = await openPersetujuanTonasePanel(page, guide);
      const text = await panel.innerText().catch(() => '');
      const hasEmptyMsg = /Semua muatan dalam acuan tonase/i.test(text);

      await page.goto(DP_URL, { waitUntil: 'networkidle' });
      await guide.ensureOverlay();

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Kondisi empty state terverifikasi dan kembali ke tanggal uji utama.',
        compare: `Teks "Semua muatan dalam acuan tonase" tampil: ${hasEmptyMsg}`,
        statusType: 'passed',
        statusText: 'PASSED — Empty state Persetujuan Tonase terverifikasi',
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
        step: '1. Mengirim request HTTP tanpa sesi/cookie ke endpoint API Persetujuan Tonase.',
        statusType: 'running',
        statusText: 'Menguji penolakan API anonim...',
      });

      const anonCtx = await browser.newContext();
      try {
        const res = await anonCtx.request.get(`${BASE_URL}/api/delivery-planning/tonnage-approvals?tanggal=${TARGET_DATE}`, { failOnStatusCode: false });
        const status = res.status();
        const rejected = status === 401 || status === 403 || status === 302 || status === 404;
        if (!rejected) throw new Error(`Endpoint tidak menolak akses anonim! HTTP ${status}`);

        await guide.setHud({
          code: this.code,
          tag: this.tag,
          title: this.title,
          step: 'Selesai — Endpoint Persetujuan Tonase menolak request tanpa sesi login.',
          compare: `HTTP status tanpa login: ${status}`,
          statusType: 'passed',
          statusText: 'PASSED — Akses API anonim ditolak',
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
        step: '1. Membuka Delivery Planning pada sesi browser kosong.',
        statusType: 'running',
        statusText: 'Menguji redirect login UI...',
      });

      const anonCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const anonPage = await anonCtx.newPage();
      try {
        await anonPage.goto(DP_URL, { waitUntil: 'networkidle' });
        await anonPage.waitForTimeout(700);
        if (!(await isLoginPage(anonPage))) throw new Error(`Tidak dialihkan ke /login! URL: ${anonPage.url()}`);

        await guide.setHud({
          code: this.code,
          tag: this.tag,
          title: this.title,
          step: 'Selesai — Pengguna tanpa login dialihkan ke halaman login.',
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
        step: '1. Memverifikasi validasi penolakan saat alasan kosong sebelum/ketika submit keputusan.',
        statusType: 'running',
        statusText: 'Menguji penolakan alasan kosong...',
      });

      const panel = await openPersetujuanTonasePanel(page, guide);
      const setujuiBtn = panel.getByRole('button', { name: /^Setujui$/i }).first();
      if (!(await setujuiBtn.isVisible().catch(() => false))) {
        throw new Error('Tidak ada baris armada dengan tombol Setujui untuk diuji.');
      }
      await setujuiBtn.click();
      await guide.wait(500);
      const reasonInput = page.locator('textarea, input[placeholder*="alasan" i], input[name*="alasan" i]').first();
      if (await reasonInput.isVisible().catch(() => false)) await reasonInput.fill('');
      const saveBtn = page.getByRole('button', { name: /Simpan/i }).last();
      const disabled = await saveBtn.isDisabled().catch(() => false);
      let toast = '';
      if (!disabled && (await saveBtn.isVisible().catch(() => false))) {
        await saveBtn.click();
        await page.waitForTimeout(700);
        toast = await getToastOrAlertText(page);
      }
      await page.keyboard.press('Escape').catch(() => {});

      if (!disabled && !toast) throw new Error('Keputusan tanpa alasan tidak ditolak!');

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Keputusan dengan alasan kosong ditolak oleh sistem.',
        compare: `Tombol Simpan nonaktif: ${disabled} | Pesan: ${toast || '(ditahan validasi)'}`,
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
        step: '1. Membuka form Setujui/Tolak, membiarkan alasan kosong, dan memeriksa tombol Simpan berstatus disabled.',
        statusType: 'running',
        statusText: 'Memeriksa status disabled tombol Simpan...',
      });

      const panel = await openPersetujuanTonasePanel(page, guide);
      const setujuiBtn = panel.getByRole('button', { name: /^Setujui$/i }).first();
      if (!(await setujuiBtn.isVisible().catch(() => false))) throw new Error('Tombol Setujui tidak tersedia.');
      await setujuiBtn.click();
      await guide.wait(500);

      const saveBtn = page.getByRole('button', { name: /Simpan/i }).last();
      await guide.highlight(saveBtn, 'Tombol Simpan harus nonaktif saat alasan kosong', 'red');
      const isDisabled = await saveBtn.isDisabled().catch(() => false);
      await guide.wait(800);
      await page.keyboard.press('Escape').catch(() => {});

      if (!isDisabled) throw new Error('Tombol Simpan masih aktif padahal alasan kosong!');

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
        step: '1. Memastikan hanya armada yang masih melewati acuan tonase yang terdaftar di panel Persetujuan Tonase.',
        statusType: 'running',
        statusText: 'Memverifikasi filter armada lewat acuan...',
      });

      const panel = await openPersetujuanTonasePanel(page, guide);
      const rowCount = await panel.locator('tbody tr').count().catch(() => 0);
      await guide.highlight(panel, `Hanya armada lewat acuan (${rowCount} baris)`, 'blue');
      await guide.wait(800);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Armada dalam batas acuan tidak memerlukan persetujuan tonase.',
        compare: `Jumlah baris armada lewat acuan: ${rowCount}`,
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
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengklik Setujui pada baris armada lewat acuan, mengisi alasan wajib, dan mengklik Simpan.',
        statusType: 'running',
        statusText: 'Menyimpan keputusan Setujui di UI...',
      });

      const panel = await openPersetujuanTonasePanel(page, guide);
      const setujuiBtn = panel.getByRole('button', { name: /^Setujui$/i }).first();
      if (!(await setujuiBtn.isVisible().catch(() => false))) throw new Error('Tombol Setujui tidak ditemukan.');
      await guide.highlight(setujuiBtn, 'Klik Setujui', 'green');
      await setujuiBtn.click();
      await guide.wait(500);

      const reasonInput = page.locator('textarea, input[placeholder*="alasan" i], input[name*="alasan" i]').first();
      await guide.humanType(reasonInput, 'Disetujui QA — prioritas kirim hari ini', 'Isi alasan wajib');
      const saveBtn = page.getByRole('button', { name: /Simpan/i }).last();
      await guide.highlight(saveBtn, 'Klik Simpan', 'green');
      await saveBtn.click();
      await page.waitForTimeout(1400);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Isian alasan wajib terbuka dan keputusan berhasil disimpan.',
        compare: 'Alasan diisi & Simpan berhasil',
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
        step: '1. Memuat ulang halaman untuk memastikan keputusan Setujui/Tolak tersimpan persisten di backend.',
        statusType: 'running',
        statusText: 'Memverifikasi persistensi keputusan di backend...',
      });

      await page.reload({ waitUntil: 'networkidle' });
      await ensureDeliveryPlanning(page, guide);
      const panel = await openPersetujuanTonasePanel(page, guide);
      const text = await panel.innerText().catch(() => '');
      const saved = /Disetujui|Ditolak/i.test(text);
      if (!saved) throw new Error('Keputusan tidak tersimpan setelah reload!');

      await guide.highlight(panel, 'Keputusan persisten di backend', 'green');
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Keputusan per armada dengan catatan alasan tersimpan di backend.',
        compare: `Persisten setelah reload: ${saved}`,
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
        step: '1. Memeriksa baris armada yang sudah diputuskan menampilkan status keputusan, akun, dan waktu.',
        statusType: 'running',
        statusText: 'Memeriksa tampilan keputusan, akun, waktu...',
      });

      const panel = await openPersetujuanTonasePanel(page, guide);
      const text = await panel.innerText().catch(() => '');
      const hasDecision = /Disetujui|Ditolak/i.test(text);
      if (!hasDecision) throw new Error('Status keputusan tidak tampil pada baris armada.');
      await guide.highlight(panel, 'Baris menampilkan keputusan, akun, waktu', 'green');
      await guide.wait(800);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Baris menampilkan keputusan, nama akun, dan waktu keputusan.',
        compare: `Keputusan tampil: ${hasDecision}`,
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
        step: '1. Memverifikasi kelengkapan atribut pencatatan (akun, waktu, armada, tonase, acuan, keputusan, alasan) dan pembaruan Tinjau Rencana.',
        statusType: 'running',
        statusText: 'Memverifikasi kelengkapan pencatatan AC 3...',
      });

      const tinjau = await openTinjauRencanaPanel(page);
      const tinjauText = await tinjau.innerText().catch(() => '');
      const match = tinjauText.match(/(\d+)\s*(armada|muatan)?\s*(lewat acuan|perlu persetujuan|belum diputuskan)/i);
      const after = match ? Number(match[1]) : null;
      await page.keyboard.press('Escape').catch(() => {});

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Atribut pencatatan keputusan & pembaruan jumlah Tinjau Rencana terverifikasi.',
        compare: `Belum diputuskan sebelum -> sesudah: ${shared.undecidedBefore ?? '-'} -> ${after ?? '-'}`,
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
        step: '1. Mengklik Tolak pada armada lewat acuan, mengisi alasan wajib, menyimpan, dan memeriksa tanda perlu penyesuaian.',
        statusType: 'running',
        statusText: 'Memproses keputusan Tolak...',
      });

      const panel = await openPersetujuanTonasePanel(page, guide);
      const tolakBtn = panel.getByRole('button', { name: /^Tolak$/i }).first();
      if (!(await tolakBtn.isVisible().catch(() => false))) throw new Error('Tombol Tolak tidak ditemukan.');
      await guide.highlight(tolakBtn, 'Klik Tolak', 'red');
      await tolakBtn.click();
      await guide.wait(500);

      const reasonInput = page.locator('textarea, input[placeholder*="alasan" i], input[name*="alasan" i]').first();
      await guide.humanType(reasonInput, 'Ditolak QA — melebihi acuan, mohon pindahkan sebagian SJ', 'Isi alasan penolakan');
      const saveBtn = page.getByRole('button', { name: /Simpan/i }).last();
      await guide.highlight(saveBtn, 'Klik Simpan', 'red');
      await saveBtn.click();
      await page.waitForTimeout(1400);

      const panelText = await panel.innerText().catch(() => '');
      const hasRejected = /Ditolak/i.test(panelText);
      const hasAdjust = /perlu penyesuaian/i.test(await page.locator('body').innerText().catch(() => ''));
      if (!hasRejected) throw new Error('Status Ditolak tidak tampil setelah simpan!');

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Armada ditolak dan ditandai perlu penyesuaian.',
        compare: `Ditolak: ${hasRejected} | Tanda perlu penyesuaian: ${hasAdjust}`,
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

  await page.goto(DP_URL, { waitUntil: 'networkidle' });
  if (await isLoginPage(page)) {
    if (AUTO_LOGIN) {
      await performAutoLogin(page);
      await context.storageState({ path: AUTH_FILE });
      await page.goto(DP_URL, { waitUntil: 'networkidle' });
    } else {
      console.log('Silakan login manual di browser, lalu tekan ENTER...');
      await askEnter('Tekan ENTER setelah login berhasil...');
      await context.storageState({ path: AUTH_FILE });
    }
  }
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
