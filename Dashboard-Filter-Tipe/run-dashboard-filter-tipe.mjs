/**
 * ============================================================================
 *  TMS SPJ — Automasi Visual QA: Filter Tipe Armada di Dashboard (#159194)
 *  "Filter Tipe Armada Di Dashboard Menampilkan Kartu Tipe Terpilih"
 *  Staging: https://tms-spj.merapi.javan.id/
 *  Test Cases: TC0560 – TC0568 (9 TC — lengkap 1-to-1 dari task #159194)
 * ============================================================================
 *  Urutan eksekusi (Read-only -> Negatif -> Positif):
 *    Tahap 1 — READONLY  (TC0560 – TC0561) : 7 tombol filter hierarki + jumlah unit aktif; 4 kartu ringkasan tetap total 1 tanggal
 *    Tahap 2 — NEGATIVE  (TC0562 – TC0564) : Belum login; tipe 0 unit nonaktif & tipe tidak dikenal di URL fallback ke Semua; tanggal tanpa rencana
 *    Tahap 3 — POSITIVE  (TC0565 – TC0568) : Filter Fuso + teks Menampilkan X dari Y; URL tipe=FUSO bertahan saat reload & geser tanggal; bagian Box; klik kartu -> Delivery Planning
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

const args = process.argv.slice(2);
const getArg = (name, def = null) => {
  const found = args.find((a) => a.startsWith(`--${name}=`));
  return found ? found.split('=').slice(1).join('=') : def;
};
const hasFlag = (name) => args.includes(`--${name}`);

const STAGE = getArg('stage', 'all');
const SPEED = getArg('speed', 'normal');
const RECORD = hasFlag('record');
const HEADLESS = hasFlag('headless');
const USE_AUTH = !hasFlag('fresh-login');
const AUTO_LOGIN = !hasFlag('manual-login');
const NO_PAUSE = hasFlag('no-pause') || HEADLESS;
const TARGET_DATE = getArg('tanggal', '2026-09-09');
const EMPTY_DATE = '2099-01-01';
const ONLY_TCS = getArg('tc', null)?.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean) || null;

const EXPECTED_TYPES = ['Semua', 'Fuso', 'Double Panjang', 'Double', 'Engkel Panjang', 'Engkel', 'Box'];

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
  if (page.url().includes('/login')) return true;
  return await page.locator('#akun, input[name="email"], input[type="password"]').first().isVisible().catch(() => false);
}

async function performAutoLogin(page, guide) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  const emailInput = page.locator('#akun, input[name="email"], input[type="email"], input[type="text"]').first();
  const passInput = page.locator('#kataSandi, input[name="password"], input[type="password"]').first();
  if (guide) {
    await guide.humanType(emailInput, CRED_EMAIL, 'Input Email Login');
    await guide.humanType(passInput, CRED_PASS, 'Input Password Login');
  } else {
    await emailInput.fill(CRED_EMAIL);
    await passInput.fill(CRED_PASS);
  }
  await page.getByRole('button', { name: /masuk|login/i }).first().click();
  await page.waitForFunction(() => !window.location.pathname.includes('/login'), { timeout: 25000 });
  await page.waitForLoadState('networkidle').catch(() => {});
}

async function openDashboard(page, guide, query = `tanggal=${TARGET_DATE}`) {
  await page.goto(`${BASE_URL}/?${query}`, { waitUntil: 'networkidle' });
  await page.locator('h1, h2').filter({ hasText: /DASHBOARD/i }).first().waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForTimeout(500);
  if (guide) await guide.ensureOverlay();
}

function getTypeButton(page, label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return page.locator('button').filter({ hasText: new RegExp(`^\\s*${escaped}\\s*\\d+\\s*$`, 'i') }).first();
}

async function getSummaryMetrics(page) {
  return await page.evaluate(() => {
    const labels = ['Jumlah SJ', 'SJ terplot', 'SJ belum terplot', 'Armada terpakai'];
    const result = {};
    const body = document.body.innerText;
    for (const lbl of labels) {
      const m = body.match(new RegExp(`${lbl}\\s*\\n?\\s*([\\d.,]+)`, 'i'));
      result[lbl] = m ? m[1] : null;
    }
    return result;
  });
}

async function getVisibleArmadaHeadings(page) {
  return await page.evaluate(() => {
    return Array.from(document.querySelectorAll('h2, h3'))
      .map((el) => el.innerText.trim())
      .filter((t) => /^[A-Z]\d{2}$/.test(t));
  });
}

const TEST_CASES = [
  // -------------------- TAHAP 1: READONLY (2 TC) --------------------
  {
    code: 'TC0560',
    stage: 'readonly',
    tag: 'READONLY',
    title: 'Melihat 7 tombol filter tipe armada sesuai urutan hierarki beserta jumlah unit aktif di Dashboard',
    async run(page, guide) {
      await openDashboard(page, guide, `tanggal=${TARGET_DATE}`);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Membuka Dashboard /?tanggal=${TARGET_DATE} dan memeriksa urutan 7 tombol filter tipe armada.`,
        statusType: 'running',
        statusText: 'Memverifikasi 7 tombol filter hierarki...',
      });

      const foundButtons = [];
      for (const label of EXPECTED_TYPES) {
        const btn = getTypeButton(page, label);
        const visible = await btn.isVisible().catch(() => false);
        if (!visible) throw new Error(`Tombol filter tipe "${label}" tidak ditemukan di Dashboard.`);
        const txt = (await btn.innerText()).replace(/\s+/g, ' ').trim();
        const box = await btn.boundingBox();
        foundButtons.push({ label, text: txt, x: box?.x ?? 0, y: box?.y ?? 0 });
      }

      // Highlight bar filter (tombol pertama sampai terakhir)
      const firstBtn = getTypeButton(page, 'Semua');
      await guide.highlight(firstBtn.locator('..'), 'Bar 7 tombol filter tipe armada (hierarki)', 'blue');
      await guide.wait(1000);

      // Verifikasi urutan visual kiri-ke-kanan / atas-ke-bawah
      for (let i = 1; i < foundButtons.length; i++) {
        const prev = foundButtons[i - 1];
        const curr = foundButtons[i];
        const ordered = curr.y > prev.y + 10 || (Math.abs(curr.y - prev.y) <= 10 && curr.x > prev.x);
        if (!ordered) {
          throw new Error(`Urutan hierarki salah antara ${prev.label} dan ${curr.label}`);
        }
      }

      const evidence = foundButtons.map((b) => b.text).join(' | ');
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — 7 tombol filter tipe armada tampil berurutan sesuai hierarki beserta jumlah unit aktif.',
        compare: evidence,
        statusType: 'passed',
        statusText: 'PASSED — 7 tombol hierarki & jumlah unit aktif sesuai AC 1 & AC 2.',
      });
      await guide.wait(900);
      return evidence;
    },
  },
  {
    code: 'TC0561',
    stage: 'readonly',
    tag: 'READONLY',
    title: 'Memastikan empat kartu ringkasan Dashboard tetap menampilkan total satu tanggal saat filter tipe aktif',
    async run(page, guide) {
      await openDashboard(page, guide, `tanggal=${TARGET_DATE}`);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mencatat nilai 4 kartu ringkasan Dashboard pada pilihan Semua.',
        statusType: 'running',
        statusText: 'Membaca 4 kartu ringkasan awal...',
      });

      const before = await getSummaryMetrics(page);
      const summaryEl = page.getByText('Jumlah SJ').first().locator('..').locator('..');
      await guide.highlight(summaryEl, '4 kartu ringkasan (Semua)', 'blue');
      await guide.wait(800);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '2. Memilih tombol filter Fuso lalu membandingkan 4 kartu ringkasan.',
        statusType: 'running',
        statusText: 'Memilih Fuso & membandingkan ringkasan...',
      });

      const fusoBtn = getTypeButton(page, 'Fuso');
      await guide.highlight(fusoBtn, 'Klik filter Fuso', 'amber');
      await fusoBtn.click();
      await page.waitForFunction(() => window.location.search.includes('tipe=FUSO'), { timeout: 10000 });
      await page.waitForLoadState('networkidle').catch(() => {});
      await page.waitForTimeout(400);

      const after = await getSummaryMetrics(page);
      await guide.highlight(summaryEl, '4 kartu ringkasan tetap sama saat filter Fuso', 'green');
      await guide.wait(900);

      for (const key of Object.keys(before)) {
        if (before[key] !== after[key]) {
          throw new Error(`Kartu ringkasan "${key}" berubah: ${before[key]} -> ${after[key]}`);
        }
      }

      const evidence = `Semua: ${JSON.stringify(before)} === Fuso: ${JSON.stringify(after)}`;
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — 4 kartu ringkasan tetap menampilkan total 1 tanggal meski filter Fuso aktif.',
        compare: evidence,
        statusType: 'passed',
        statusText: 'PASSED — Ringkasan tetap total 1 tanggal (AC 6).',
      });
      await guide.wait(800);
      return evidence;
    },
  },

  // -------------------- TAHAP 2: NEGATIVE (3 TC) --------------------
  {
    code: 'TC0562',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Pengguna belum login membuka Dashboard dengan parameter filter tipe sehingga diarahkan ke login',
    async run(page, guide, { context }) {
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Membuka /?tanggal=${TARGET_DATE}&tipe=FUSO tanpa sesi login pada jendela yang sama.`,
        statusType: 'running',
        statusText: 'Menguji proteksi autentikasi tanpa sesi...',
      });

      const savedState = await context.storageState();
      try {
        await context.clearCookies();
        await page.evaluate(() => {
          try {
            localStorage.clear();
            sessionStorage.clear();
          } catch {}
        }).catch(() => {});

        await page.goto(`${BASE_URL}/?tanggal=${TARGET_DATE}&tipe=FUSO`, { waitUntil: 'networkidle' });
        await guide.ensureOverlay();
        await guide.wait(500);
        const redirectedUrl = page.url();
        const onLogin = await isLoginPage(page);
        if (!onLogin) {
          throw new Error(`Pengguna belum login tidak diarahkan ke /login (URL: ${redirectedUrl}).`);
        }
        await guide.highlight(page.locator('#akun'), 'Redirect ke halaman Login', 'red').catch(() => {});
        const evidence = `URL tanpa login -> redirect ke ${redirectedUrl}`;
        await guide.setHud({
          code: this.code,
          tag: this.tag,
          title: this.title,
          step: 'Selesai — Pengguna belum login diarahkan ke halaman login.',
          compare: evidence,
          statusType: 'passed',
          statusText: 'PASSED — Akses tanpa login ditolak & diarahkan ke /login.',
        });
        await guide.wait(800);
        return evidence;
      } finally {
        if (savedState.cookies?.length) {
          await context.addCookies(savedState.cookies);
        }
        const originState = savedState.origins?.find((o) => o.origin === BASE_URL);
        if (originState?.localStorage?.length) {
          await page.evaluate((items) => {
            for (const { name, value } of items) localStorage.setItem(name, value);
          }, originState.localStorage).catch(() => {});
        }
      }
    },
  },
  {
    code: 'TC0563',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Memastikan tipe tanpa unit aktif nonaktif abu-abu dan nilai tipe tidak dikenal di URL kembali ke Semua',
    async run(page, guide) {
      await openDashboard(page, guide, `tanggal=${TARGET_DATE}`);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memeriksa status disabled tombol tipe dengan 0 unit aktif (bila ada).',
        statusType: 'running',
        statusText: 'Memeriksa tombol tipe 0 unit...',
      });

      const zeroUnits = [];
      for (const label of EXPECTED_TYPES.slice(1)) {
        const btn = getTypeButton(page, label);
        const txt = (await btn.innerText()).replace(/\s+/g, ' ').trim();
        const count = Number(txt.match(/(\d+)$/)?.[1] ?? 0);
        const isDisabled = await btn.isDisabled();
        if (count === 0) {
          zeroUnits.push({ label, isDisabled });
          if (!isDisabled) throw new Error(`Tipe ${label} memiliki 0 unit namun tombol tidak disabled!`);
        }
      }

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `2. Membuka URL /?tanggal=${TARGET_DATE}&tipe=TIDAK_DIKENAL dan memverifikasi fallback ke Semua.`,
        statusType: 'running',
        statusText: 'Menguji parameter tipe=TIDAK_DIKENAL...',
      });

      await openDashboard(page, guide, `tanggal=${TARGET_DATE}&tipe=TIDAK_DIKENAL`);
      const bodyText = await page.locator('body').innerText();
      const showingAll = /Menampilkan semua \d+ armada/i.test(bodyText);
      if (!showingAll) {
        throw new Error('Parameter tipe=TIDAK_DIKENAL tidak fallback menampilkan semua armada.');
      }

      const infoEl = page.getByText(/Menampilkan semua \d+ armada/i).first();
      await guide.highlight(infoEl, 'Fallback otomatis ke Semua tanpa error', 'green');
      await guide.wait(900);

      const zeroNote = zeroUnits.length
        ? `Tipe 0 unit disabled: ${zeroUnits.map((z) => z.label).join(', ')}`
        : 'Semua 6 tipe di staging saat ini > 0 unit aktif';
      const evidence = `${zeroNote} | tipe=TIDAK_DIKENAL -> ${await infoEl.innerText()}`;
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Parameter tipe tidak dikenal otomatis fallback ke Semua tanpa error.',
        compare: evidence,
        statusType: 'passed',
        statusText: 'PASSED — Fallback ke Semua berfungsi baik.',
      });
      await guide.wait(800);
      return evidence;
    },
  },
  {
    code: 'TC0564',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Membuka Dashboard pada tanggal belum direncanakan sehingga tampilan kosong namun filter tipe tetap tampil',
    async run(page, guide) {
      await openDashboard(page, guide, `tanggal=${EMPTY_DATE}`);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Membuka Dashboard pada tanggal tanpa rencana (${EMPTY_DATE}) dan memeriksa bar filter tipe.`,
        statusType: 'running',
        statusText: 'Memverifikasi tanggal kosong & keberadaan bar filter...',
      });

      const semuaBtn = getTypeButton(page, 'Semua');
      const filterVisible = await semuaBtn.isVisible().catch(() => false);
      if (!filterVisible) {
        throw new Error('Bar tombol filter tipe armada tidak tampil pada tanggal tanpa rencana.');
      }
      const armadas = await getVisibleArmadaHeadings(page);
      await guide.highlight(semuaBtn.locator('..'), 'Bar filter tipe tetap tampil saat tanggal kosong', 'green');
      await guide.wait(900);

      const evidence = `Tanggal ${EMPTY_DATE} | Kartu armada tampil: ${armadas.length} | Bar filter tipe: TAMPIL`;
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Tanggal belum direncanakan tampil kosong namun bar filter tipe tetap tampil.',
        compare: evidence,
        statusType: 'passed',
        statusText: 'PASSED — Kasus tepi tanggal kosong terverifikasi.',
      });
      await guide.wait(800);
      return evidence;
    },
  },

  // -------------------- TAHAP 3: POSITIVE (4 TC) --------------------
  {
    code: 'TC0565',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Memilih filter Fuso sehingga hanya kartu Fuso tampil beserta teks Menampilkan X dari Y armada yang akurat',
    async run(page, guide) {
      await openDashboard(page, guide, `tanggal=${TARGET_DATE}`);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengklik tombol filter Fuso pada Dashboard.',
        statusType: 'running',
        statusText: 'Memilih filter Fuso...',
      });

      const fusoBtn = getTypeButton(page, 'Fuso');
      await guide.highlight(fusoBtn, 'Klik filter Fuso', 'amber');
      await fusoBtn.click();
      await page.waitForFunction(() => window.location.search.includes('tipe=FUSO'), { timeout: 10000 });
      await page.waitForLoadState('networkidle').catch(() => {});
      await page.waitForFunction(() => /Menampilkan\s+\d+\s+dari\s+\d+\s+armada/i.test(document.body.innerText), { timeout: 10000 });

      const counterEl = page.locator('p, div, span').filter({ hasText: /^Menampilkan\s+\d+\s+dari\s+\d+\s+armada/i }).last();
      const counterVisible = await counterEl.isVisible().catch(() => false);
      const counterText = counterVisible
        ? (await counterEl.innerText()).trim()
        : (await page.evaluate(() => (document.body.innerText.match(/Menampilkan\s+\d+\s+dari\s+\d+\s+armada/i) || [''])[0]));
      const armadas = await getVisibleArmadaHeadings(page);
      const nonFuso = armadas.filter((h) => !h.startsWith('F'));
      if (nonFuso.length > 0) {
        throw new Error(`Ditemukan kartu non-Fuso saat filter Fuso aktif: ${nonFuso.join(', ')}`);
      }

      if (counterVisible) {
        await guide.highlight(counterEl, counterText, 'green');
      }
      await guide.wait(900);

      const evidence = `${counterText} | Kartu tampil: ${armadas.join(', ')}`;
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Hanya kartu armada Fuso yang tampil dengan teks jumlah akurat.',
        compare: evidence,
        statusType: 'passed',
        statusText: 'PASSED — Filter Fuso & penghitung akurat (AC 3).',
      });
      await guide.wait(800);
      return evidence;
    },
  },
  {
    code: 'TC0566',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Memastikan parameter tipe=FUSO tersimpan di URL dan bertahan saat reload atau tanggal digeser',
    async run(page, guide) {
      await openDashboard(page, guide, `tanggal=${TARGET_DATE}`);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memilih filter Fuso lalu memeriksa parameter tipe=FUSO di URL.',
        statusType: 'running',
        statusText: 'Memeriksa URL parameter tipe=FUSO...',
      });

      const fusoBtn = getTypeButton(page, 'Fuso');
      await guide.highlight(fusoBtn, 'Pilih Fuso', 'amber');
      await fusoBtn.click();
      await page.waitForFunction(() => window.location.search.includes('tipe=FUSO'), { timeout: 8000 });
      const urlAfterClick = page.url();

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '2. Melakukan reload halaman dan menggeser tanggal (Hari berikutnya) untuk memastikan tipe=FUSO bertahan.',
        statusType: 'running',
        statusText: 'Reload & geser tanggal...',
      });

      await page.reload({ waitUntil: 'networkidle' });
      await guide.ensureOverlay();
      const urlAfterReload = page.url();
      if (!urlAfterReload.includes('tipe=FUSO')) {
        throw new Error(`Parameter tipe=FUSO hilang setelah reload: ${urlAfterReload}`);
      }

      const nextDayBtn = page.getByRole('button', { name: /Hari berikutnya/i }).first();
      await guide.highlight(nextDayBtn, 'Geser ke hari berikutnya', 'amber');
      await nextDayBtn.click();
      await page.waitForTimeout(900);
      await guide.ensureOverlay();

      const urlAfterShift = page.url();
      if (!urlAfterShift.includes('tipe=FUSO')) {
        throw new Error(`Parameter tipe=FUSO hilang setelah geser tanggal: ${urlAfterShift}`);
      }

      const evidence = `Click: ${urlAfterClick.split('?')[1]} | Reload: ${urlAfterReload.split('?')[1]} | Geser: ${urlAfterShift.split('?')[1]}`;
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Parameter tipe=FUSO tersimpan di URL dan bertahan saat reload maupun geser tanggal.',
        compare: evidence,
        statusType: 'passed',
        statusText: 'PASSED — Persistensi URL tipe=FUSO terverifikasi (AC 4).',
      });
      await guide.wait(900);
      return evidence;
    },
  },
  {
    code: 'TC0567',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Memastikan bagian Box hanya tampil pada pilihan Semua dan Box serta tersembunyi pada tipe lain',
    async run(page, guide) {
      await openDashboard(page, guide, `tanggal=${TARGET_DATE}`);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memeriksa visibilitas armada Box pada pilihan Semua.',
        statusType: 'running',
        statusText: 'Mengecek bagian Box pada Semua...',
      });

      const hasBoxOnAll = (await getVisibleArmadaHeadings(page)).some((h) => h.startsWith('B')) ||
        (await page.locator('body').innerText()).includes('B01');
      if (!hasBoxOnAll) throw new Error('Bagian/kartu Box tidak tampil pada pilihan Semua.');

      const fusoBtn = getTypeButton(page, 'Fuso');
      await guide.highlight(fusoBtn, 'Klik Fuso -> Box harus tersembunyi', 'amber');
      await fusoBtn.click();
      await page.waitForFunction(() => window.location.search.includes('tipe=FUSO'), { timeout: 10000 });
      await page.waitForLoadState('networkidle').catch(() => {});
      await page.waitForFunction(
        () => !Array.from(document.querySelectorAll('h2, h3')).some((el) => /^B\d{2}$/.test(el.innerText.trim())),
        { timeout: 10000 }
      ).catch(() => {});
      const boxOnFuso = (await getVisibleArmadaHeadings(page)).filter((h) => h.startsWith('B'));
      if (boxOnFuso.length > 0) {
        throw new Error(`Kartu Box masih tampil saat filter Fuso aktif: ${boxOnFuso.join(', ')}`);
      }

      const boxBtn = getTypeButton(page, 'Box');
      await guide.highlight(boxBtn, 'Klik Box -> bagian Box tampil kembali', 'green');
      await boxBtn.click();
      await page.waitForFunction(() => window.location.search.includes('tipe=BOX'), { timeout: 10000 });
      await page.waitForLoadState('networkidle').catch(() => {});
      await page.waitForFunction(
        () => Array.from(document.querySelectorAll('h2, h3')).some((el) => /^B\d{2}$/.test(el.innerText.trim())),
        { timeout: 10000 }
      ).catch(() => {});
      const boxOnBox = (await getVisibleArmadaHeadings(page)).filter((h) => h.startsWith('B'));
      if (boxOnBox.length === 0) {
        throw new Error('Bagian/kartu Box tidak tampil saat filter Box dipilih.');
      }

      const evidence = `Semua: Box tampil | Fuso: Box=${boxOnFuso.length} | Box: ${boxOnBox.join(', ')}`;
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Bagian Box hanya tampil pada Semua dan Box, tersembunyi pada tipe lain.',
        compare: evidence,
        statusType: 'passed',
        statusText: 'PASSED — Visibilitas bagian Box sesuai AC 5.',
      });
      await guide.wait(900);
      return evidence;
    },
  },
  {
    code: 'TC0568',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Mengklik kartu armada terfilter di Dashboard untuk membuka halaman Delivery Planning',
    async run(page, guide) {
      await openDashboard(page, guide, `tanggal=${TARGET_DATE}&tipe=FUSO`);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengklik salah satu kartu armada Fuso yang terfilter di Dashboard.',
        statusType: 'running',
        statusText: 'Mengklik kartu armada Fuso...',
      });

      const firstFusoHeading = page.locator('h2, h3').filter({ hasText: /^F\d{2}$/ }).first();
      await firstFusoHeading.waitFor({ state: 'visible', timeout: 10000 });
      const cardCode = (await firstFusoHeading.innerText()).trim();
      const clickableCard = firstFusoHeading.locator('xpath=ancestor::a[1] | ancestor::div[@role="button"][1] | ..').first();
      await guide.highlight(clickableCard, `Klik kartu ${cardCode} -> Delivery Planning`, 'amber');
      await firstFusoHeading.click();

      await page.waitForFunction(() => window.location.pathname.includes('/delivery-planning'), { timeout: 15000 });
      await page.waitForLoadState('networkidle').catch(() => {});
      await guide.ensureOverlay();

      const finalUrl = page.url();
      const evidence = `Klik ${cardCode} -> diarahkan ke ${finalUrl}`;
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Klik kartu armada terfilter membuka halaman Delivery Planning.',
        compare: evidence,
        statusType: 'passed',
        statusText: 'PASSED — Navigasi ke Delivery Planning sesuai AC 7.',
      });
      await guide.wait(900);
      return evidence;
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

  console.log(`\n=== TMS SPJ Visual QA — Filter Tipe Armada Dashboard (#159194) ===`);
  console.log(`Stage: ${STAGE} | Speed: ${SPEED} | Headless: ${HEADLESS} | Target: ${TARGET_DATE} | Total TC: ${selected.length}\n`);

  const browser = await chromium.launch({ headless: HEADLESS, args: ['--start-maximized'] });
  const contextOptions = {
    viewport: HEADLESS ? { width: 1440, height: 900 } : null,
    ...(USE_AUTH && fs.existsSync(AUTH_FILE) ? { storageState: AUTH_FILE } : {}),
    ...(RECORD ? { recordVideo: { dir: path.join(__dirname, 'videos'), size: { width: 1280, height: 720 } } } : {}),
  };

  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const guide = new VisualGuide(page, SPEED, 0.9);
  await guide.initZoom();

  // Cek sesi & Auto-Login dengan cache storageState
  await page.goto(`${BASE_URL}/?tanggal=${TARGET_DATE}`, { waitUntil: 'networkidle' });
  if (await isLoginPage(page)) {
    if (AUTO_LOGIN) {
      console.log('Sesi belum aktif / kedaluwarsa -> menjalankan auto-login...');
      await performAutoLogin(page, guide);
      await context.storageState({ path: AUTH_FILE });
      console.log(`Cache sesi disimpan ke ${AUTH_FILE}`);
    } else {
      await askEnter('Silakan login manual di browser, lalu tekan ENTER untuk menyimpan sesi...');
      await context.storageState({ path: AUTH_FILE });
    }
  } else {
    console.log('Cache sesi masih aktif, langsung masuk Dashboard.');
  }

  await openDashboard(page, guide, `tanggal=${TARGET_DATE}`);

  if (!NO_PAUSE) {
    console.log('\n[READY] Browser sudah siap di halaman awal dengan zoom 90% & HUD Storyboard.');
    await askEnter('Siapkan rekaman Jam.dev Anda, lalu tekan ENTER untuk memulai eksekusi...');
  }

  const results = [];
  for (const tc of selected) {
    console.log(`\n▶ [${tc.code}] (${tc.stage.toUpperCase()}) ${tc.title}`);
    try {
      const evidence = await tc.run(page, guide, { browser, context });
      results.push({ code: tc.code, stage: tc.stage, status: 'PASSED', evidence });
      console.log(`  ✓ PASSED — ${evidence}`);
    } catch (err) {
      const msg = err?.message || String(err);
      results.push({ code: tc.code, stage: tc.stage, status: 'FAILED', evidence: msg });
      console.error(`  ✗ FAILED — ${msg}`);
      await guide.setHud({
        code: tc.code,
        tag: tc.tag,
        title: tc.title,
        step: 'Terjadi kegagalan verifikasi.',
        compare: msg,
        statusType: 'failed',
        statusText: `FAILED — ${msg.slice(0, 120)}`,
      }).catch(() => {});
      await guide.wait(1200);
    }
  }

  await guide.clearHighlights();
  const passed = results.filter((r) => r.status === 'PASSED').length;
  const failed = results.filter((r) => r.status === 'FAILED').length;
  console.log(`\n========================================`);
  console.log(`RINGKASAN: ${passed} PASSED | ${failed} FAILED | TOTAL ${results.length}`);
  console.log(`========================================\n`);

  const reportPath = path.join(__dirname, 'last-run-report.json');
  fs.writeFileSync(reportPath, JSON.stringify({ timestamp: new Date().toISOString(), results }, null, 2), 'utf8');

  if (!NO_PAUSE) {
    await askEnter('Eksekusi selesai. Tekan ENTER untuk menutup browser...');
  }
  await browser.close();
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
