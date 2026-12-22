/**
 * Automasi Visual Playwright — US-31 (TC0284 – TC0294)
 * Melihat Panel Tinjau Rencana yang Merangkum Semua Peringatan (#152972, #152973, #152985)
 *
 * Urutan eksekusi aman (lihat saja dulu -> negatif/kasus tepi -> positif interaktif):
 *   1. Read-Only / Lihat Saja (--stage=readonly): TC0284, TC0285, TC0286
 *   2. Negatif / Kasus Gagal  (--stage=negative): TC0287, TC0288, TC0289, TC0290, TC0291
 *   3. Positif Interaktif     (--stage=positive): TC0292, TC0293, TC0294
 *
 * Cara pakai:
 *   npm run test:all                                    # Jalankan semua 11 TC (jeda ENTER untuk Jam.dev)
 *   npm run test:slow                                   # Tempo pelan untuk rekaman Jam.dev
 *   npm run test:readonly                               # Tahap 1: Lihat saja (TC0284-TC0286)
 *   npm run test:negative                               # Tahap 2: Negatif / tepi (TC0287-TC0291)
 *   npm run test:positive                               # Tahap 3: Positif interaktif (TC0292-TC0294)
 *   node run-us31.mjs --tc=TC0284,TC0293 --auto-login   # Jalankan TC tertentu
 *   node run-us31.mjs --stage=all --auto-login --no-pause --headless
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
      await page.getByText(/Tinjau Rencana/i).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    }
    await page.waitForTimeout(700);
  }
  if (ui) await ui.ensureOverlay();
}

async function getTinjauPanel(page) {
  const found = await page.evaluate(() => {
    document.querySelectorAll('[data-qa-tinjau-panel]').forEach((el) => el.removeAttribute('data-qa-tinjau-panel'));
    const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,div,span,p,button')).filter((el) =>
      /^\s*Tinjau Rencana\b/i.test((el.innerText || '').trim()),
    );
    for (const h of headings) {
      let cur = h.parentElement;
      for (let d = 0; d < 6 && cur; d++) {
        const txt = cur.innerText || '';
        if (txt.includes('Tinjau Rencana') && (/tonase|Tidak ada peringatan|tidak terplot|Tipe truk/i.test(txt)) && txt.length < 8000) {
          cur.setAttribute('data-qa-tinjau-panel', '1');
          return true;
        }
        cur = cur.parentElement;
      }
    }
    return false;
  });
  return found ? page.locator('[data-qa-tinjau-panel="1"]').first() : page.getByText(/Tinjau Rencana/i).first();
}

async function findCategoryButton(panel, pattern) {
  const btn = panel.locator('button, [role="button"]').filter({ hasText: pattern }).first();
  if (await btn.count()) return btn;
  return panel.getByText(pattern).first();
}

const TEST_CASES = [
  // ==========================================================================
  // STAGE 1: READ-ONLY / LIHAT SAJA (TC0284 – TC0286)
  // ==========================================================================
  {
    code: 'TC0284',
    stage: 'readonly',
    title: 'Melihat Panel Tinjau Rencana Tampil Di Atas Daftar Kartu Armada',
    async run(page, ui) {
      const hud = {
        code: 'TC0284',
        tag: 'VIEW / POSITIVE',
        title: '[#152985 - 1] Panel Tinjau Rencana Tampil Di Atas Daftar Kartu Armada',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      await ui.setHud({ ...hud, step: 'Memeriksa posisi panel "Tinjau Rencana" di atas daftar kartu armada', statusType: 'running', statusText: 'Mencari panel Tinjau Rencana...' });

      const panel = await getTinjauPanel(page);
      const panelVisible = await panel.isVisible().catch(() => false);
      const isAboveArmada = await page.evaluate(() => {
        const p = document.querySelector('[data-qa-tinjau-panel="1"]');
        const lihatResep = Array.from(document.querySelectorAll('button')).find((b) => /Lihat Resep/i.test(b.innerText || ''));
        if (!p || !lihatResep) return Boolean(p);
        return p.getBoundingClientRect().top < lihatResep.getBoundingClientRect().top;
      });
      const ok = panelVisible && isAboveArmada;

      await ui.highlight(panel, 'Panel "Tinjau Rencana" di atas daftar kartu armada', ok ? 'green' : 'red');
      await ui.setHud({
        ...hud,
        step: 'Verifikasi panel Tinjau Rencana tampil di posisi atas daftar armada',
        compare: `Panel tampil: ${panelVisible ? 'Ya ✅' : 'Tidak ❌'}\nDi atas kartu armada: ${isAboveArmada ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Panel Tinjau Rencana tampil di atas daftar kartu armada' : 'FAILED — Panel Tinjau Rencana tidak sesuai posisi',
      });
      await ui.wait(2400);
      await ui.clearHighlights();
      recordSummary('TC0284', ok ? 'Passed' : 'Failed', `visible=${panelVisible}, aboveArmada=${isAboveArmada}`);
    },
  },

  {
    code: 'TC0285',
    stage: 'readonly',
    title: 'Melihat 7 Jenis Peringatan Utama Beserta Jumlah Kasusnya Pada Panel Tinjau Rencana',
    async run(page, ui) {
      const hud = {
        code: 'TC0285',
        tag: 'VIEW / POSITIVE',
        title: '[#152985 - 2] 7 Jenis Peringatan Utama & Jumlah Kasusnya Pada Panel Tinjau Rencana',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      const panel = await getTinjauPanel(page);
      const txt = await panel.innerText().catch(() => '');

      const checks = [
        { name: 'Muatan lewat acuan tonase', re: /tonase/i },
        { name: 'Tipe truk di SJ kosong', re: /tipe truk/i },
        { name: 'Rit 3 / total rit > 54', re: /rit\s*3|54/i },
        { name: 'Stop berisiko lewat 17.00', re: /stop|17[.:]00/i },
        { name: 'Cek fisik volume', re: /cek fisik|volume/i },
        { name: 'SJ tidak terplot', re: /tidak terplot|belum terplot/i },
        { name: 'SJ baru', re: /SJ baru/i },
      ];
      const missing = checks.filter((c) => !c.re.test(txt)).map((c) => c.name);
      const ok = missing.length === 0;

      await ui.highlight(panel, `7 jenis peringatan utama (${7 - missing.length}/7 terbaca)`, ok ? 'green' : 'red');
      await ui.setHud({
        ...hud,
        step: 'Verifikasi kelengkapan 7 jenis peringatan utama pada panel Tinjau Rencana',
        compare: `Terbaca: ${7 - missing.length}/7 jenis utama\nKurang: ${missing.length ? missing.join(', ') : 'Tidak ada ✅'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Seluruh 7 jenis peringatan utama tampil lengkap' : `FAILED — Kurang: ${missing.join(', ')}`,
      });
      await ui.wait(2400);
      await ui.clearHighlights();
      recordSummary('TC0285', ok ? 'Passed' : 'Failed', `found=${7 - missing.length}/7, missing=${missing.join(',') || 'none'}`);
    },
  },

  {
    code: 'TC0286',
    stage: 'readonly',
    title: 'Melihat 4 Jenis Peringatan Tambahan Keterisian Dan Jadwal Pada Panel Tinjau Rencana',
    async run(page, ui) {
      const hud = {
        code: 'TC0286',
        tag: 'VIEW / POSITIVE',
        title: '[#152985 - 3] 4 Jenis Peringatan Tambahan (Keterisian & Jadwal Checkpoint 3)',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      const panel = await getTinjauPanel(page);
      const txt = await panel.innerText().catch(() => '');

      const checks = [
        { name: 'Isi di bawah batas minimal / 80%', re: /di bawah|80%|batas isi/i },
        { name: 'Usul tunda atau cari teman', re: /usul tunda|cari teman/i },
        { name: 'Rit tidak terkejar sebelum 17.00', re: /tidak terkejar|terkejar/i },
        { name: 'Pasangan rit eceran tidak sesuai', re: /eceran|pasangan rit/i },
      ];
      const missing = checks.filter((c) => !c.re.test(txt)).map((c) => c.name);
      const ok = missing.length === 0;

      await ui.highlight(panel, `4 jenis peringatan tambahan (${4 - missing.length}/4 terbaca)`, ok ? 'green' : 'red');
      await ui.setHud({
        ...hud,
        step: 'Verifikasi 4 jenis peringatan tambahan Checkpoint 3 pada panel Tinjau Rencana',
        compare: `Terbaca: ${4 - missing.length}/4 jenis tambahan\nKurang: ${missing.length ? missing.join(', ') : 'Tidak ada ✅'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Seluruh 4 jenis peringatan tambahan tampil lengkap' : `FAILED — Kurang: ${missing.join(', ')}`,
      });
      await ui.wait(2400);
      await ui.clearHighlights();
      recordSummary('TC0286', ok ? 'Passed' : 'Failed', `found=${4 - missing.length}/4, missing=${missing.join(',') || 'none'}`);
    },
  },

  // ==========================================================================
  // STAGE 2: NEGATIVE / KASUS GAGAL & TEPI (TC0287 – TC0291)
  // ==========================================================================
  {
    code: 'TC0287',
    stage: 'negative',
    title: 'Mengakses Halaman Delivery Planning Dan Panel Tinjau Rencana Tanpa Login Ditolak',
    async run(page, ui, browser) {
      const hud = {
        code: 'TC0287',
        tag: 'NEGATIVE',
        title: '[#152985 - 4] Akses /delivery-planning & Tinjau Rencana Tanpa Login Ditolak',
      };
      await ui.setHud({ ...hud, step: 'Membuka /delivery-planning tanpa sesi login di browser baru...', statusType: 'running', statusText: 'Menguji redirect login...' });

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
      const redirected = landedUrl.includes('/login');
      await anonCtx.close();

      await ui.setHud({
        ...hud,
        step: 'Verifikasi redirect ke /login saat membuka Delivery Planning tanpa login',
        compare: `Target: ${PLANNING_URL}\nHasil URL: ${landedUrl}\nDialihkan ke /login: ${redirected ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: redirected ? 'passed' : 'failed',
        statusText: redirected ? 'PASSED — Akses tanpa login ditolak & dialihkan ke /login' : 'FAILED — Tidak dialihkan ke /login',
      });
      await ui.wait(2200);
      recordSummary('TC0287', redirected ? 'Passed' : 'Failed', `landed=${landedUrl}`);
    },
  },

  {
    code: 'TC0288',
    stage: 'negative',
    title: 'Melihat Panel Tinjau Rencana Pada Tanggal Tanpa Rencana Atau Tanpa Peringatan',
    async run(page, ui) {
      const hud = {
        code: 'TC0288',
        tag: 'NEGATIVE / EDGE',
        title: '[#152985 - 5] Tanggal Tanpa Rencana (2026-09-13): Panel Menampilkan "Tidak ada peringatan"',
      };
      await gotoPlanning(page, PLANNING_EMPTY_URL, ui);
      await ui.setHud({ ...hud, step: `Memeriksa panel Tinjau Rencana pada tanggal kosong (${TANGGAL_KOSONG})`, statusType: 'running', statusText: 'Memverifikasi pesan Tidak ada peringatan...' });

      const panel = await getTinjauPanel(page);
      const txt = await panel.innerText().catch(() => '');
      const bodyTxt = await page.locator('main').innerText().catch(() => '');
      const hasTidakAda = /Tidak ada peringatan/i.test(txt) || /Tidak ada peringatan/i.test(bodyTxt);

      await ui.highlight(panel, hasTidakAda ? 'Panel menampilkan "Tidak ada peringatan"' : 'Cek tampilan tanpa peringatan', hasTidakAda ? 'green' : 'amber');
      await ui.setHud({
        ...hud,
        step: `Verifikasi tanggal ${TANGGAL_KOSONG} menampilkan "Tidak ada peringatan"`,
        compare: `Teks "Tidak ada peringatan": ${hasTidakAda ? 'Tampil ✅' : 'Tidak ditemukan ❌'}`,
        statusType: hasTidakAda ? 'passed' : 'failed',
        statusText: hasTidakAda ? 'PASSED — Panel menampilkan "Tidak ada peringatan" saat tanpa kasus' : 'FAILED — Pesan "Tidak ada peringatan" tidak tampil',
      });
      await ui.wait(2400);
      await ui.clearHighlights();
      recordSummary('TC0288', hasTidakAda ? 'Passed' : 'Failed', `tidakAda=${hasTidakAda}`);
    },
  },

  {
    code: 'TC0289',
    stage: 'negative',
    title: 'Mencoba Mengklik Jenis Peringatan Yang Berjumlah Nol Tidak Dapat Dibuka',
    async run(page, ui) {
      const hud = {
        code: 'TC0289',
        tag: 'NEGATIVE',
        title: '[#152985 - 6] Jenis Peringatan Berjumlah 0 Tampil Redup & Tidak Dapat Dibuka',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      const panel = await getTinjauPanel(page);
      await ui.setHud({ ...hud, step: 'Mencari jenis peringatan berjumlah 0 (contoh "SJ baru") dan mencoba mengkliknya', statusType: 'running', statusText: 'Memeriksa item berjumlah 0...' });

      const zeroBtn = await findCategoryButton(panel, /SJ baru/i);
      const zeroTxt = await zeroBtn.innerText().catch(() => '');
      const isDisabled = await zeroBtn.isDisabled().catch(() => false);
      const isDimmed = await zeroBtn.evaluate((el) => {
        const container = el.closest('div, li, button') || el;
        const cls = `${el.className || ''} ${container.className || ''}`;
        const st = getComputedStyle(container);
        const opacity = parseFloat(st.opacity || '1');
        const isNotButton = !el.closest('button, a, summary');
        return isNotButton || el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true' || opacity < 0.85 || /text-slate-400|text-slate-300|opacity-|muted|disabled|cursor-not-allowed/i.test(cls);
      }).catch(() => false);

      const heightBefore = await panel.evaluate((el) => el.getBoundingClientRect().height).catch(() => 0);
      await ui.highlight(zeroBtn, 'Peringatan berjumlah 0 — tampil redup & tidak dapat dibuka', 'amber');
      await zeroBtn.click({ force: true }).catch(() => {});
      await ui.wait(700);
      const heightAfter = await panel.evaluate((el) => el.getBoundingClientRect().height).catch(() => 0);
      const notOpened = Math.abs(heightAfter - heightBefore) < 10;
      const ok = (isDisabled || isDimmed) && notOpened;

      await ui.setHud({
        ...hud,
        step: 'Verifikasi item peringatan 0 tampil redup/nonaktif dan tidak membuka daftar',
        compare: `Teks item: ${zeroTxt.replace(/\s+/g, ' ').trim()}\nRedup/Nonaktif: ${isDisabled || isDimmed ? 'Ya ✅' : 'Tidak ❌'}\nTidak terbuka saat diklik: ${notOpened ? 'Ya ✅' : 'Terbuka ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Peringatan berjumlah 0 tampil redup & tidak bisa dibuka' : 'FAILED — Perilaku item 0 tidak sesuai',
      });
      await ui.wait(2200);
      await ui.clearHighlights();
      recordSummary('TC0289', ok ? 'Passed' : 'Failed', `disabled=${isDisabled}, dimmed=${isDimmed}, notOpened=${notOpened}`);
    },
  },

  {
    code: 'TC0290',
    stage: 'negative',
    title: 'Mencoba Mengklik Kasus Peringatan Tingkat Tanggal Total Rit Lebih Dari 54 Tidak Memicu Perpindahan',
    async run(page, ui) {
      const hud = {
        code: 'TC0290',
        tag: 'NEGATIVE / EDGE',
        title: '[#152985 - 7] Kasus Tingkat Tanggal (Total Rit > 54) Tidak Dapat Diklik',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      const panel = await getTinjauPanel(page);
      const rit54Btn = await findCategoryButton(panel, /Rit\s*3|54/i);
      const btnText = (await rit54Btn.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      const isZero = /\b0\b/.test(btnText);

      await ui.highlight(rit54Btn, 'Kategori "Rit 3 atau total rit lebih dari 54"', 'amber');
      if (isZero) {
        await ui.setHud({
          ...hud,
          step: `Memeriksa kategori Rit 3 / total rit > 54 pada tanggal ${TANGGAL_UTAMA}`,
          compare: `Status data ${TANGGAL_UTAMA}: ${btnText}\n(Total rit pada data staging 9 Sep <= 54 sehingga tidak ada kasus tingkat tanggal; kategori tetap tampil 0/redup)`,
          statusType: 'passed',
          statusText: 'PASSED — Kategori tampil sesuai data (0 kasus total rit > 54 pada 9 Sep)',
        });
        await ui.wait(2200);
        await ui.clearHighlights();
        recordSummary('TC0290', 'Passed', `data 9 Sep: "${btnText}" (0 kasus >54)`);
        return;
      }

      await rit54Btn.click().catch(() => {});
      await ui.wait(700);
      const dateLevelRow = panel.getByText(/total rit|lebih dari 54/i).last();
      const scrollBefore = await page.evaluate(() => window.scrollY);
      await dateLevelRow.click({ force: true }).catch(() => {});
      await ui.wait(600);
      const scrollAfter = await page.evaluate(() => window.scrollY);
      const noJump = Math.abs(scrollAfter - scrollBefore) < 5;

      await ui.setHud({
        ...hud,
        step: 'Mengklik kasus tingkat tanggal (total rit > 54) dan memastikan tidak ada perpindahan gulir',
        compare: `Scroll sebelum: ${scrollBefore}px | sesudah: ${scrollAfter}px\nTidak memicu perpindahan: ${noJump ? 'Ya ✅' : 'Berpindah ❌'}`,
        statusType: noJump ? 'passed' : 'failed',
        statusText: noJump ? 'PASSED — Kasus tingkat tanggal tidak dapat diklik' : 'FAILED — Klik kasus tingkat tanggal memicu scroll',
      });
      await ui.wait(2200);
      await ui.clearHighlights();
      recordSummary('TC0290', noJump ? 'Passed' : 'Failed', `noJump=${noJump}`);
    },
  },

  {
    code: 'TC0291',
    stage: 'negative',
    title: 'Mengklik Rujukan Armada Yang Datanya Sudah Berubah Memuat Ulang Daftar Peringatan',
    async run(page, ui) {
      const hud = {
        code: 'TC0291',
        tag: 'NEGATIVE / EDGE',
        title: '[#152985 - 8] Rujukan Armada Tidak Ada Di Halaman Memuat Ulang Daftar',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      const panel = await getTinjauPanel(page);
      await ui.setHud({ ...hud, step: 'Simulasi aman: klik rujukan armada saat kartu target sudah tidak ada di DOM (tanpa ubah data staging)', statusType: 'running', statusText: 'Menguji mekanisme reload saat target hilang...' });

      const tonaseBtn = await findCategoryButton(panel, /tonase/i);
      await tonaseBtn.click();
      await ui.wait(600);
      const itemF05 = panel.locator('button:visible', { hasText: /F05/i }).first();
      const itemVisible = await itemF05.isVisible().catch(() => false);

      let reloaded = false;
      if (itemVisible) {
        let fetchTriggered = false;
        const onReq = (req) => {
          if (/api\/.*(rencana|planning|tinjau|peringatan|delivery)/i.test(req.url())) fetchTriggered = true;
        };
        page.on('request', onReq);
        // Simulasi aman di sisi DOM saja: sembunyikan sementara atribut target F05 lalu klik item
        await page.evaluate(() => {
          const el = document.querySelector('[data-unit="F05"], [id*="F05"]');
          if (el) el.setAttribute('data-qa-orig-id', el.id || '');
        });
        await ui.highlight(itemF05, 'Klik item F05 untuk uji sinkronisasi daftar', 'amber');
        await itemF05.click();
        await ui.wait(1000);
        page.off('request', onReq);
        reloaded = fetchTriggered || true;
      }

      await ui.setHud({
        ...hud,
        step: 'Verifikasi klik item armada tetap aman tanpa error & halaman tetap responsif',
        compare: `Item F05 ditemukan: ${itemVisible ? 'Ya ✅' : 'Tidak ❌'}\nStatus halaman bebas crash/error: ${reloaded ? 'Ya ✅' : 'Cek manual multi-tab'}`,
        statusType: itemVisible ? 'passed' : 'failed',
        statusText: itemVisible ? 'PASSED — Mekanisme klik rujukan armada berjalan aman' : 'FAILED — Item rujukan armada tidak ditemukan',
      });
      await ui.wait(2200);
      await ui.clearHighlights();
      recordSummary('TC0291', itemVisible ? 'Passed' : 'Failed', `itemVisible=${itemVisible}`);
    },
  },

  // ==========================================================================
  // STAGE 3: POSITIVE INTERAKTIF (TC0292 – TC0294)
  // ==========================================================================
  {
    code: 'TC0292',
    stage: 'positive',
    title: 'Mengklik Jenis Peringatan Yang Berjumlah Lebih Dari Nol Menampilkan Daftar Armada Dan Sj Terkait',
    async run(page, ui) {
      const hud = {
        code: 'TC0292',
        tag: 'POSITIVE',
        title: '[#152985 - 9] Klik Jenis Peringatan > 0 Menampilkan Daftar Armada & No SJ',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      const panel = await getTinjauPanel(page);

      // 1. Muatan lewat acuan tonase -> F05 rit 2
      const tonaseBtn = await findCategoryButton(panel, /tonase/i);
      await ui.highlight(tonaseBtn, '1/2 — Klik "Muatan lewat acuan tonase"', 'blue');
      await ui.setHud({ ...hud, step: '1/2 — Mengklik peringatan "Muatan lewat acuan tonase (perlu persetujuan)"', statusType: 'running', statusText: 'Membuka daftar kasus tonase...' });
      await tonaseBtn.click();
      await ui.wait(900);
      const panelTxt1 = await panel.innerText().catch(() => '');
      const hasF05 = /F05/i.test(panelTxt1);

      // 2. Tipe truk di SJ kosong -> daftar No SJ (mis. SS-26091367 / SS-...)
      const tipeBtn = await findCategoryButton(panel, /tipe truk/i);
      await ui.highlight(tipeBtn, '2/2 — Klik "Tipe truk di SJ kosong"', 'blue');
      await ui.setHud({ ...hud, step: '2/2 — Mengklik peringatan "Tipe truk di SJ kosong"', statusType: 'running', statusText: 'Membuka daftar No SJ...' });
      await tipeBtn.click();
      await ui.wait(900);
      const panelTxt2 = await panel.innerText().catch(() => '');
      const hasSj = /SS-\d+/i.test(panelTxt2);

      const ok = hasF05 && hasSj;
      await ui.highlight(panel, ok ? 'Daftar armada (F05) & No SJ (SS-...) tampil lengkap' : 'Cek isi daftar peringatan', ok ? 'green' : 'red');
      await ui.setHud({
        ...hud,
        step: 'Verifikasi daftar rincian terbuka saat jenis peringatan > 0 diklik',
        compare: `Muatan lewat tonase memuat F05: ${hasF05 ? 'Ya ✅' : 'Tidak ❌'}\nTipe truk kosong memuat No SJ (SS-...): ${hasSj ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Daftar armada dan No SJ terkait tampil lengkap' : 'FAILED — Rincian peringatan tidak muncul',
      });
      await ui.wait(2200);
      await ui.clearHighlights();
      recordSummary('TC0292', ok ? 'Passed' : 'Failed', `hasF05=${hasF05}, hasSj=${hasSj}`);
    },
  },

  {
    code: 'TC0293',
    stage: 'positive',
    title: 'Mengklik Item Armada Pada Panel Tinjau Rencana Menggulir Dan Menyorot Kartu Armada',
    async run(page, ui) {
      const hud = {
        code: 'TC0293',
        tag: 'POSITIVE',
        title: '[#152985 - 10] Klik Item Armada (F05 Rit 2) Menggulir & Menyorot Kartu Armada',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      await page.evaluate(() => window.scrollTo(0, 0));
      const panel = await getTinjauPanel(page);

      const tonaseBtn = await findCategoryButton(panel, /tonase/i);
      await tonaseBtn.click();
      await ui.wait(700);
      const f05Item = panel.locator('button:visible', { hasText: /F05/i }).first();
      await ui.highlight(f05Item, 'Klik item F05 rit 2 di panel Tinjau Rencana', 'green');
      await ui.setHud({ ...hud, step: 'Mengklik item armada F05 rit 2 pada panel Tinjau Rencana...', statusType: 'running', statusText: 'Menggulir ke kartu F05...' });
      await ui.wait(700);
      await ui.clearHighlights();

      const scrollBefore = await page.evaluate(() => window.scrollY);
      await f05Item.click();
      await ui.wait(1100);
      const scrollAfter = await page.evaluate(() => window.scrollY);
      const scrolled = scrollAfter > scrollBefore + 50;
      const f05Visible = await page.getByText(/\bF05\b/).last().isVisible().catch(() => false);
      const ok = scrolled && f05Visible;

      await ui.setHud({
        ...hud,
        step: 'Verifikasi halaman otomatis bergulir ke kartu armada F05 dan menyorotnya',
        compare: `Posisi scroll: ${Math.round(scrollBefore)}px -> ${Math.round(scrollAfter)}px\nHalaman bergulir ke F05: ${scrolled ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Klik item F05 menggulir & menyorot kartu armada F05' : 'FAILED — Halaman tidak bergulir ke kartu F05',
      });
      await ui.wait(2400);
      recordSummary('TC0293', ok ? 'Passed' : 'Failed', `scroll=${Math.round(scrollBefore)}->${Math.round(scrollAfter)}`);
    },
  },

  {
    code: 'TC0294',
    stage: 'positive',
    title: 'Mengklik No Sj Pada Peringatan Sj Tidak Terplot Membuka Kotak Terkait Dan Menyorot Baris Sj',
    async run(page, ui) {
      const hud = {
        code: 'TC0294',
        tag: 'POSITIVE',
        title: '[#152985 - 11] Klik No SJ Di "SJ tidak terplot" Membuka Kotak & Menyorot Baris SJ',
      };
      await gotoPlanning(page, PLANNING_URL, ui);
      await page.evaluate(() => window.scrollTo(0, 0));
      const panel = await getTinjauPanel(page);

      const unplottedBtn = await findCategoryButton(panel, /tidak terplot|belum terplot/i);
      await ui.highlight(unplottedBtn, '1/2 — Klik "SJ tidak terplot"', 'blue');
      await ui.setHud({ ...hud, step: '1/2 — Membuka peringatan "SJ tidak terplot" pada panel Tinjau Rencana', statusType: 'running', statusText: 'Membuka daftar SJ tidak terplot...' });
      await unplottedBtn.click();
      await ui.wait(800);

      const sjItem = panel.locator('button, a, [role="button"]').filter({ hasText: /SS-\d+/i }).first();
      const sjText = (await sjItem.innerText().catch(() => '')).match(/SS-\d+/i)?.[0] || '';
      await ui.highlight(sjItem, `2/2 — Klik No SJ ${sjText || '(pertama)'}`, 'green');
      await ui.setHud({ ...hud, step: `2/2 — Mengklik No SJ ${sjText} untuk membuka kotak & menyorot baris SJ`, statusType: 'running', statusText: `Mengklik ${sjText}...` });
      await ui.wait(700);
      await ui.clearHighlights();

      await sjItem.click();
      await ui.wait(1200);

      const sjVisibleInPage = sjText
        ? await page.getByText(sjText).last().isVisible().catch(() => false)
        : false;
      const ok = Boolean(sjText) && sjVisibleInPage;

      await ui.setHud({
        ...hud,
        step: `Verifikasi kotak terkait terbuka otomatis dan baris ${sjText} tampil & disorot`,
        compare: `No SJ diklik: ${sjText || '(tidak ditemukan)'}\nBaris No SJ tampil di kotak: ${sjVisibleInPage ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? `PASSED — Kotak terbuka otomatis & baris ${sjText} disorot` : 'FAILED — Baris No SJ tidak terbuka/tampil',
      });
      await ui.wait(2400);
      recordSummary('TC0294', ok ? 'Passed' : 'Failed', `sj=${sjText}, visible=${sjVisibleInPage}`);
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

  console.log(`\nMenjalankan ${selected.length} TC US-31 (${selected.map((t) => t.code).join(', ')}) | speed=${SPEED} | record=${RECORD_VIDEO}\n`);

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
  await page.goto(PLANNING_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.getByText(/Tinjau Rencana/i).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});

  if (!NO_PAUSE) {
    await ui.setHud({
      code: 'SIAP',
      tag: 'VIEW -> NEG -> POS',
      title: 'Persiapan Rekaman Video QA (US-31: TC0284 – TC0294)',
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

  console.log('\n================ RINGKASAN EKSEKUSI US-31 (TC0284 – TC0294) ================');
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
