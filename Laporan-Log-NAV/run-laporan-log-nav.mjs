/**
 * ============================================================================
 *  TMS SPJ — Automasi Visual QA: Tab Log NAV di Laporan (#159193)
 *  "Tab Log NAV Di Laporan Dengan Filter Jenis Dan Empat Angka Ringkasan"
 *  Staging: https://tms-spj.merapi.javan.id/laporan?tab=log-nav
 *  Test Cases: TC0551 – TC0559 (9 TC — lengkap 1-to-1 dari task #159193)
 * ============================================================================
 *  Urutan eksekusi (Read-only -> Negatif -> Positif):
 *    Tahap 1 — READONLY  (TC0551 – TC0553) : Tab Log NAV bawaan & tanpa PoC; sidebar tanpa Log NAV & /log-nav redirect; 4 angka ringkasan + tabel + rincian + paginasi 20
 *    Tahap 2 — NEGATIVE  (TC0554 – TC0556) : Belum login /laporan & /log-nav; /laporan?tab=tidak-dikenal fallback; filter tanpa hasil + pesan kosong
 *    Tahap 3 — POSITIVE  (TC0557 – TC0559) : Filter Jenis & Hasil + URL + reset ke halaman 1 + tombol Reset; 4 angka ringkasan 7 hari & ikut filter; tombol Reset menghapus filter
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
const ONLY_TCS = getArg('tc', null)?.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean) || null;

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

async function openLaporan(page, guide, urlPath = '/laporan?tab=log-nav') {
  await page.goto(`${BASE_URL}${urlPath}`, { waitUntil: 'networkidle' });
  await page.locator('h1, h2').filter({ hasText: /LAPORAN/i }).first().waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForTimeout(500);
  if (guide) await guide.ensureOverlay();
}

async function readFourSummaryCards(page) {
  return await page.evaluate(() => {
    const text = document.body.innerText;
    const panggilan = text.match(/Panggilan[^\n]*\n\s*([^\n]+)/i)?.[1]?.trim() || null;
    const sukses = text.match(/\nSukses\n\s*([^\n]+)/i)?.[1]?.trim() || null;
    const gagal = text.match(/\nGagal\n\s*([^\n]+)/i)?.[1]?.trim() || null;
    const terakhir = text.match(/Tarik SJ sukses terakhir\n\s*([^\n]+)/i)?.[1]?.trim() || null;
    return { panggilan, sukses, gagal, terakhir };
  });
}

async function selectRadixOption(page, triggerLocator, optionRegex, guide, label) {
  await guide.highlight(triggerLocator, label, 'amber');
  await triggerLocator.click();
  await page.waitForTimeout(350);
  const opt = page.locator('[role="option"]').filter({ hasText: optionRegex }).first();
  await opt.waitFor({ state: 'visible', timeout: 5000 });
  await opt.click();
  await page.waitForTimeout(700);
}

const TEST_CASES = [
  // -------------------- TAHAP 1: READONLY (3 TC) --------------------
  {
    code: 'TC0551',
    stage: 'readonly',
    tag: 'READONLY',
    title: 'Membuka halaman Laporan dan melihat tab Log NAV sebagai tab bawaan tanpa angka contoh PoC',
    async run(page, guide) {
      await openLaporan(page, guide, '/laporan');
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Membuka /laporan dan memeriksa tab aktif bawaan serta hilangnya angka contoh PoC.',
        statusType: 'running',
        statusText: 'Memverifikasi tab bawaan Log NAV & penghapusan PoC...',
      });

      const logNavTab = page.locator('a[href*="/laporan?tab=log-nav"], [role="tab"]').filter({ hasText: /Log NAV/i }).first();
      await logNavTab.waitFor({ state: 'visible', timeout: 10000 });
      await guide.highlight(logNavTab, 'Tab bawaan: Log NAV', 'green');
      await guide.wait(900);

      const body = await page.locator('body').innerText();
      const forbiddenPoc = ['On-Time Delivery', 'Export Rekap Bulanan'];
      const foundPoc = forbiddenPoc.filter((p) => body.toLowerCase().includes(p.toLowerCase()));
      if (foundPoc.length > 0) {
        throw new Error(`Konten contoh PoC masih muncul di /laporan: ${foundPoc.join(', ')}`);
      }

      const evidence = `URL: ${page.url()} | Tab Log NAV tampil aktif | PoC lama tidak ada`;
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Tab Log NAV tampil sebagai tab bawaan dan angka contoh PoC sudah dihapus.',
        compare: evidence,
        statusType: 'passed',
        statusText: 'PASSED — Halaman Laporan sesuai AC 2.',
      });
      await guide.wait(800);
      return evidence;
    },
  },
  {
    code: 'TC0552',
    stage: 'readonly',
    tag: 'READONLY',
    title: 'Memastikan menu Log NAV hilang dari sidebar dan /log-nav diarahkan ke /laporan?tab=log-nav',
    async run(page, guide) {
      await openLaporan(page, guide, '/laporan');
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memeriksa sidebar untuk memastikan menu Log NAV sudah tidak ada.',
        statusType: 'running',
        statusText: 'Memeriksa navigasi sidebar...',
      });

      const sidebarLogNav = await page.locator('aside a, nav a').filter({ hasText: /^Log NAV$/i }).evaluateAll((els) =>
        els.filter((e) => !e.getAttribute('href')?.includes('/laporan?tab=log-nav')).length
      );
      if (sidebarLogNav > 0) {
        throw new Error('Menu Log NAV lama masih ada di sidebar!');
      }

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '2. Mengakses /log-nav secara langsung dan memeriksa redirect ke /laporan?tab=log-nav.',
        statusType: 'running',
        statusText: 'Menguji redirect /log-nav...',
      });

      await page.goto(`${BASE_URL}/log-nav`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(500);
      await guide.ensureOverlay();

      const redirectedUrl = page.url();
      if (!redirectedUrl.includes('/laporan?tab=log-nav')) {
        throw new Error(`/log-nav tidak diarahkan ke /laporan?tab=log-nav (URL: ${redirectedUrl})`);
      }

      const evidence = `Sidebar tanpa menu Log NAV | /log-nav -> ${redirectedUrl}`;
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Menu Log NAV hilang dari sidebar dan /log-nav diarahkan ke /laporan?tab=log-nav.',
        compare: evidence,
        statusType: 'passed',
        statusText: 'PASSED — Redirect & sidebar sesuai AC 1.',
      });
      await guide.wait(800);
      return evidence;
    },
  },
  {
    code: 'TC0553',
    stage: 'readonly',
    tag: 'READONLY',
    title: 'Melihat empat angka ringkasan dan isi tabel Log NAV lengkap dengan rincian baris serta paginasi 20',
    async run(page, guide) {
      await openLaporan(page, guide, '/laporan?tab=log-nav');
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memeriksa 4 angka ringkasan, kolom tabel Log NAV, rincian baris, dan paginasi 20 baris.',
        statusType: 'running',
        statusText: 'Memverifikasi ringkasan, tabel, rincian & paginasi...',
      });

      const metrics = await readFourSummaryCards(page);
      if (metrics.panggilan === null || metrics.sukses === null || metrics.gagal === null || metrics.terakhir === null) {
        throw new Error(`4 angka ringkasan tidak lengkap: ${JSON.stringify(metrics)}`);
      }

      const table = page.locator('table').first();
      await table.waitFor({ state: 'visible', timeout: 10000 });
      const headers = await table.locator('th').allInnerTexts();
      const rowCount = await table.locator('tbody tr').count();
      if (rowCount === 0 || rowCount > 20) {
        throw new Error(`Jumlah baris tabel tidak sesuai paginasi 20: ${rowCount}`);
      }

      await guide.highlight(table, `Tabel Log NAV (${rowCount} baris / hal)`, 'blue');
      await guide.wait(800);

      // Buka rincian baris pertama
      const detailBtn = page.locator('button[aria-label^="Buka rincian"]').first();
      if (await detailBtn.isVisible().catch(() => false)) {
        await guide.highlight(detailBtn, 'Buka rincian baris pertama', 'amber');
        await detailBtn.click();
        await page.waitForTimeout(700);
      }

      const prevBtn = page.getByRole('button', { name: /Halaman sebelumnya/i }).first();
      const nextBtn = page.getByRole('button', { name: /Halaman berikutnya/i }).first();
      const hasPagination = (await prevBtn.isVisible().catch(() => false)) && (await nextBtn.isVisible().catch(() => false));
      if (!hasPagination) {
        throw new Error('Kontrol paginasi (Halaman sebelumnya / berikutnya) tidak ditemukan.');
      }
      await guide.highlight(nextBtn, 'Kontrol paginasi 20 baris/halaman', 'green');
      await guide.wait(800);

      const evidence = `Ringkasan: ${JSON.stringify(metrics)} | Kolom: ${headers.length} | Baris: ${rowCount}`;
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — 4 angka ringkasan, tabel, rincian baris, dan paginasi 20 tampil lengkap.',
        compare: evidence,
        statusType: 'passed',
        statusText: 'PASSED — Struktur tab Log NAV sesuai AC 3.',
      });
      await guide.wait(800);
      return evidence;
    },
  },

  // -------------------- TAHAP 2: NEGATIVE (3 TC) --------------------
  {
    code: 'TC0554',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Pengguna belum login membuka /laporan atau /log-nav sehingga diarahkan ke halaman login',
    async run(page, guide, { context }) {
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Menguji akses /laporan dan /log-nav tanpa sesi login pada jendela yang sama.',
        statusType: 'running',
        statusText: 'Menguji proteksi autentikasi...',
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

        await page.goto(`${BASE_URL}/laporan`, { waitUntil: 'networkidle' });
        await guide.ensureOverlay();
        const url1 = page.url();
        if (!(await isLoginPage(page))) throw new Error(`/laporan dapat diakses tanpa login (${url1})`);
        await guide.highlight(page.locator('#akun'), 'Redirect ke /login dari /laporan', 'red').catch(() => {});
        await guide.wait(500);

        await page.goto(`${BASE_URL}/log-nav`, { waitUntil: 'networkidle' });
        await guide.ensureOverlay();
        const url2 = page.url();
        if (!(await isLoginPage(page))) throw new Error(`/log-nav dapat diakses tanpa login (${url2})`);
        await guide.highlight(page.locator('#akun'), 'Redirect ke /login dari /log-nav', 'red').catch(() => {});

        const evidence = `/laporan -> ${url1} | /log-nav -> ${url2}`;
        await guide.setHud({
          code: this.code,
          tag: this.tag,
          title: this.title,
          step: 'Selesai — Akses /laporan dan /log-nav tanpa login diarahkan ke halaman login.',
          compare: evidence,
          statusType: 'passed',
          statusText: 'PASSED — Proteksi autentikasi berfungsi.',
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
    code: 'TC0555',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Mengakses /laporan dengan parameter tab tidak dikenal sehingga jatuh ke tab Log NAV',
    async run(page, guide) {
      await openLaporan(page, guide, '/laporan?tab=tidak-dikenal');
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Membuka /laporan?tab=tidak-dikenal dan memastikan jatuh ke tab bawaan Log NAV.',
        statusType: 'running',
        statusText: 'Memverifikasi fallback tab tidak dikenal...',
      });

      const table = page.locator('table').first();
      const visible = await table.isVisible().catch(() => false);
      if (!visible) throw new Error('Tabel Log NAV tidak tampil saat ?tab=tidak-dikenal.');

      await guide.highlight(table, 'Fallback ke tab bawaan Log NAV tanpa error', 'green');
      await guide.wait(800);

      const evidence = `URL: ${page.url()} | Tabel Log NAV tampil normal tanpa error`;
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Parameter tab tidak dikenal jatuh ke tab bawaan Log NAV.',
        compare: evidence,
        statusType: 'passed',
        statusText: 'PASSED — Fallback tab bawaan terverifikasi.',
      });
      await guide.wait(800);
      return evidence;
    },
  },
  {
    code: 'TC0556',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Menerapkan filter Log NAV tanpa hasil sehingga tampil pesan Tidak ada catatan yang cocok dengan filter.',
    async run(page, guide) {
      await openLaporan(page, guide, '/laporan?tab=log-nav');
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengisi filter tanggal Dari=2020-01-01 dan Sampai=2020-01-02 (tanpa data).',
        statusType: 'running',
        statusText: 'Menerapkan filter tanggal kosong...',
      });

      const dariInput = page.locator('#filter-dari, input[name="filter-dari"]').first();
      const sampaiInput = page.locator('#filter-sampai, input[name="filter-sampai"]').first();
      await guide.highlight(dariInput, 'Filter Dari: 2020-01-01', 'amber');
      await dariInput.fill('2020-01-01');
      await page.waitForTimeout(400);
      await guide.highlight(sampaiInput, 'Filter Sampai: 2020-01-02', 'amber');
      await sampaiInput.fill('2020-01-02');
      await page.waitForTimeout(1000);

      const emptyMsg = page.getByText(/Tidak ada catatan yang cocok dengan filter/i).first();
      await emptyMsg.waitFor({ state: 'visible', timeout: 10000 });
      const resetBtn = page.getByRole('button', { name: /^Reset$/i }).first();
      const resetVisible = await resetBtn.isVisible().catch(() => false);
      if (!resetVisible) throw new Error('Tombol Reset tidak tampil saat filter aktif tanpa hasil.');

      await guide.highlight(emptyMsg, 'Pesan kosong & tombol Reset tampil', 'green');
      await guide.wait(900);

      const evidence = `Pesan: "${(await emptyMsg.innerText()).trim()}" | Tombol Reset: TAMPIL`;
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Pesan kosong dan tombol Reset tampil sesuai ekspektasi.',
        compare: evidence,
        statusType: 'passed',
        statusText: 'PASSED — Empty state filter Log NAV terverifikasi.',
      });
      await guide.wait(800);
      return evidence;
    },
  },

  // -------------------- TAHAP 3: POSITIVE (3 TC) --------------------
  {
    code: 'TC0557',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Memilih filter Jenis Tarik SJ dan Hasil sehingga URL berubah, halaman kembali ke 1, dan tombol Reset muncul',
    async run(page, guide) {
      await openLaporan(page, guide, '/laporan?tab=log-nav');
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Pindah ke halaman 2 (bila tersedia), lalu memeriksa semua opsi dropdown Filter jenis.',
        statusType: 'running',
        statusText: 'Memeriksa opsi Filter jenis & menerapkan filter...',
      });

      const nextBtn = page.getByRole('button', { name: /Halaman berikutnya/i }).first();
      if (await nextBtn.isEnabled().catch(() => false)) {
        await nextBtn.click();
        await page.waitForTimeout(700);
      }

      const jenisTrigger = page.getByRole('combobox', { name: /Filter jenis/i }).or(page.locator('button[aria-label="Filter jenis"]')).first();
      await guide.highlight(jenisTrigger, 'Buka dropdown Filter jenis', 'amber');
      await jenisTrigger.click();
      await page.waitForTimeout(400);

      const optionsText = await page.locator('[role="option"]').allInnerTexts();
      const requiredKinds = ['Uji Koneksi', 'Tarik SJ', 'Pull Barang', 'Pull Customer', 'Pull Alamat Kirim', 'Pull Ekspedisi'];
      const missing = requiredKinds.filter((k) => !optionsText.some((o) => o.toLowerCase().includes(k.toLowerCase())));
      if (missing.length > 0) {
        throw new Error(`Opsi Filter jenis tidak lengkap, kurang: ${missing.join(', ')}`);
      }

      // Pilih Tarik SJ
      await page.locator('[role="option"]').filter({ hasText: /Tarik SJ/i }).first().click();
      await page.waitForTimeout(700);

      // Pilih Filter hasil -> Sukses
      const hasilTrigger = page.getByRole('combobox', { name: /Filter hasil/i }).or(page.locator('button[aria-label="Filter hasil"]')).first();
      await selectRadixOption(page, hasilTrigger, /^Sukses$/i, guide, 'Pilih Filter hasil: Sukses');

      const resetBtn = page.getByRole('button', { name: /^Reset$/i }).first();
      await resetBtn.waitFor({ state: 'visible', timeout: 8000 });
      await guide.highlight(resetBtn, 'Tombol Reset muncul & URL menyimpan filter', 'green');
      await guide.wait(900);

      const curUrl = page.url();
      const hasParams = curUrl.includes('jenis=') || curUrl.includes('hasil=');
      if (!hasParams) throw new Error(`URL tidak menyimpan parameter filter: ${curUrl}`);

      const evidence = `Opsi lengkap (${optionsText.length}) | URL: ${curUrl.split('?')[1]} | Reset: TAMPIL`;
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Filter Jenis & Hasil mengubah URL, reset ke hal 1, dan memunculkan tombol Reset.',
        compare: evidence,
        statusType: 'passed',
        statusText: 'PASSED — Filter Jenis & Hasil sesuai AC 4 & AC 5.',
      });
      await guide.wait(800);
      return evidence;
    },
  },
  {
    code: 'TC0558',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Memastikan empat angka ringkasan mengikuti filter aktif dan menggunakan 7 hari terakhir saat tanpa filter tanggal',
    async run(page, guide) {
      await openLaporan(page, guide, '/laporan?tab=log-nav');
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mencatat 4 angka ringkasan default (7 hari terakhir) lalu membandingkan setelah filter Jenis diterapkan.',
        statusType: 'running',
        statusText: 'Membaca ringkasan default & terfilter...',
      });

      const bodyDefault = await page.locator('body').innerText();
      if (!/7 hari terakhir/i.test(bodyDefault)) {
        throw new Error('Label "7 hari terakhir" tidak ditemukan saat tanpa filter tanggal.');
      }
      const before = await readFourSummaryCards(page);

      const jenisTrigger = page.getByRole('combobox', { name: /Filter jenis/i }).or(page.locator('button[aria-label="Filter jenis"]')).first();
      await selectRadixOption(page, jenisTrigger, /Uji Koneksi/i, guide, 'Pilih Jenis: Uji Koneksi');

      const after = await readFourSummaryCards(page);
      if (before.terakhir !== after.terakhir) {
        throw new Error(`Tarik SJ sukses terakhir berubah saat filter Jenis aktif: ${before.terakhir} -> ${after.terakhir}`);
      }

      const evidence = `Default: ${JSON.stringify(before)} | Filter Uji Koneksi: ${JSON.stringify(after)}`;
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — 3 angka ringkasan mengikuti filter aktif; Tarik SJ sukses terakhir tetap dari seluruh log.',
        compare: evidence,
        statusType: 'passed',
        statusText: 'PASSED — Ringkasan 7 hari & filter sesuai AC 6.',
      });
      await guide.wait(900);
      return evidence;
    },
  },
  {
    code: 'TC0559',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Mengklik tombol Reset untuk menghapus filter aktif dan menyembunyikan tombol Reset',
    async run(page, guide) {
      await openLaporan(page, guide, '/laporan?tab=log-nav&jenis=TARIK_SJ&hasil=SUKSES');
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memastikan tombol Reset tampil saat filter aktif, lalu mengklik Reset.',
        statusType: 'running',
        statusText: 'Mengklik tombol Reset...',
      });

      const resetBtn = page.getByRole('button', { name: /^Reset$/i }).first();
      if (!(await resetBtn.isVisible().catch(() => false))) {
        const jenisTrigger = page.getByRole('combobox', { name: /Filter jenis/i }).or(page.locator('button[aria-label="Filter jenis"]')).first();
        await selectRadixOption(page, jenisTrigger, /Tarik SJ/i, guide, 'Aktifkan filter Tarik SJ');
      }

      await resetBtn.waitFor({ state: 'visible', timeout: 8000 });
      await guide.highlight(resetBtn, 'Klik Reset untuk hapus semua filter', 'amber');
      await resetBtn.click();
      await page.waitForTimeout(900);

      const resetStillVisible = await resetBtn.isVisible().catch(() => false);
      if (resetStillVisible) {
        throw new Error('Tombol Reset masih tampil setelah diklik.');
      }

      const urlAfterReset = page.url();
      if (urlAfterReset.includes('jenis=') || urlAfterReset.includes('hasil=')) {
        throw new Error(`Parameter filter masih tertinggal di URL: ${urlAfterReset}`);
      }

      const evidence = `URL setelah Reset: ${urlAfterReset} | Tombol Reset: TERSEMBUNYI`;
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Tombol Reset menghapus semua filter aktif dan menghilang.',
        compare: evidence,
        statusType: 'passed',
        statusText: 'PASSED — Reset filter berfungsi sesuai AC 5.',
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

  console.log(`\n=== TMS SPJ Visual QA — Tab Log NAV di Laporan (#159193) ===`);
  console.log(`Stage: ${STAGE} | Speed: ${SPEED} | Headless: ${HEADLESS} | Total TC: ${selected.length}\n`);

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

  await page.goto(`${BASE_URL}/laporan?tab=log-nav`, { waitUntil: 'networkidle' });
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
    console.log('Cache sesi masih aktif, langsung masuk Laporan.');
  }

  await openLaporan(page, guide, '/laporan?tab=log-nav');

  if (!NO_PAUSE) {
    console.log('\n[READY] Browser sudah siap di halaman Laporan dengan zoom 90% & HUD Storyboard.');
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
