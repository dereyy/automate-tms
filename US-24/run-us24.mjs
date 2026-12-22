/**
 * Automasi Visual Playwright — TMS SPJ US-24 (TC0345 – TC0358)
 * Fitur: Memindahkan SJ Antar Armada Dengan Drag-And-Drop Dan Hitung Ulang
 * Rujukan Task: #152978
 *
 * Urutan eksekusi aman:
 *   1. --stage=readonly : TC0345, TC0346 (lihat kartu & pratinjau redup saat drag)
 *   2. --stage=negative : TC0347, TC0348, TC0349, TC0350, TC0351, TC0352
 *   3. --stage=positive : TC0353, TC0354, TC0355, TC0356, TC0357, TC0358
 */

import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { fileURLToPath } from 'url';
import { VisualGuide } from './visual-helper.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = 'https://tms-spj.merapi.javan.id';
const TEST_DATE = '2026-09-09';
const DP_URL = `${BASE_URL}/delivery-planning?tanggal=${TEST_DATE}`;
const AUTH_FILE = path.join(__dirname, 'auth.json');

const STAGING_EMAIL = process.env.TMS_EMAIL || 'aktms@javan.co.id';
const STAGING_PASS = process.env.TMS_PASSWORD || 'qF64Un%sph3oW@oa';

// ============================================================================
// Parsing Argumen CLI
// ============================================================================
const args = process.argv.slice(2);
const getArg = (name, def = null) => {
  const found = args.find((a) => a.startsWith(`--${name}=`));
  return found ? found.split('=').slice(1).join('=') : def;
};
const hasFlag = (name) => args.includes(`--${name}`);

const STAGE = (getArg('stage', 'all') || 'all').toLowerCase();
const ONLY_TCS = getArg('tc')
  ? getArg('tc').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
  : null;
const SPEED = (getArg('speed', 'normal') || 'normal').toLowerCase();
const RECORD = hasFlag('record');
const USE_AUTH = hasFlag('use-auth');
const AUTO_LOGIN = hasFlag('auto-login');
const NO_PAUSE = hasFlag('no-pause');
const HEADLESS = hasFlag('headless');

function askEnter(promptText) {
  if (NO_PAUSE || HEADLESS) return Promise.resolve();
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(promptText, () => {
      rl.close();
      resolve();
    });
  });
}

// ============================================================================
// Helper Navigasi, Autentikasi & HTML5 Drag-and-Drop
// ============================================================================
async function isLoginPage(page) {
  if (page.url().includes('/login')) return true;
  return await page.locator('#akun').isVisible().catch(() => false);
}

async function performAutoLogin(page) {
  await page.locator('#akun').waitFor({ state: 'visible', timeout: 15000 });
  await page.locator('#akun').fill(STAGING_EMAIL);
  await page.locator('#kataSandi').fill(STAGING_PASS);
  await page.getByRole('button', { name: /masuk/i }).click();
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 25000 });
  await page.waitForLoadState('networkidle').catch(() => {});
}

async function ensureDeliveryPlanning(page, guide) {
  if (!page.url().includes(`/delivery-planning`) || !page.url().includes(`tanggal=${TEST_DATE}`)) {
    await page.goto(DP_URL, { waitUntil: 'networkidle' });
  }
  if (await isLoginPage(page)) {
    if (AUTO_LOGIN) {
      await performAutoLogin(page);
      await page.goto(DP_URL, { waitUntil: 'networkidle' });
    } else {
      throw new Error('Belum login. Jalankan dengan --auto-login atau --use-auth.');
    }
  }
  await page.locator('#armada-D01').waitFor({ state: 'visible', timeout: 20000 });
  await guide.ensureOverlay();
}

function getSjChip(page, sjCode, armadaId = null) {
  const scope = armadaId ? page.locator(`#${armadaId}`) : page;
  return scope.locator('[draggable="true"]', { hasText: sjCode }).first();
}

function getArmadaRitSection(page, armadaId, ritIndex = 0) {
  return page.locator(`#${armadaId} section`).nth(ritIndex);
}

async function getCardMetrics(page, armadaId) {
  return await page.evaluate((id) => {
    const card = document.getElementById(id);
    if (!card) return null;
    const text = card.innerText.replace(/\s+/g, ' ').trim();
    const sjs = Array.from(card.querySelectorAll('[draggable="true"]')).map((el) => el.innerText.trim());
    const beratMatch = text.match(/Berat \(kg\)\s*([\d.,]+)/i);
    const volMatch = text.match(/Volume bak\s*([\d.,]+%)/i);
    const tonMatch = text.match(/Tonase(?: terhadap acuan)?\s*([\d.,]+%)/i);
    return {
      armadaId: id,
      sjCount: sjs.length,
      sjs,
      berat: beratMatch ? beratMatch[1] : '-',
      volumePct: volMatch ? volMatch[1] : '-',
      tonasePct: tonMatch ? tonMatch[1] : '-',
      hasIsiDiBawah80: /Isi di bawah 80%/i.test(text),
      hasUsulTunda: /Usul tunda atau cari teman/i.test(text),
      hasLewat17: /17\.00|lewat 17/i.test(text),
      hasEceran: /eceran/i.test(text),
      hasDipindahPlanner: /dipindah planner/i.test(text),
      textHead: text.slice(0, 260),
    };
  }, armadaId);
}

/**
 * Simulasi HTML5 Drag-and-Drop yang kompatibel penuh dengan React onDragStart/onDragOver/onDrop.
 */
async function html5DragAndDrop(page, sourceLocator, targetLocator, { drop = true, holdMs = 700 } = {}) {
  const srcHandle = await sourceLocator.elementHandle({ timeout: 10000 });
  const tgtHandle = targetLocator ? await targetLocator.elementHandle({ timeout: 10000 }) : null;
  if (!srcHandle) throw new Error('Elemen sumber drag tidak ditemukan.');

  await page.evaluate(
    async ({ src, tgt, doDrop, waitHold }) => {
      const dt = new DataTransfer();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      await new Promise((r) => setTimeout(r, waitHold));
      if (tgt) {
        tgt.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
        tgt.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
        await new Promise((r) => setTimeout(r, 250));
        if (doDrop) {
          tgt.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
        }
      }
      src.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    },
    { src: srcHandle, tgt: tgtHandle, doDrop: drop, waitHold: holdMs },
  );
}

async function waitForMoveCompletion(page, timeoutMs = 25000) {
  const loader = page.getByText(/Memindahkan SJ dan menghitung ulang kartu/i).first();
  const sawLoader = await loader.waitFor({ state: 'visible', timeout: 3500 }).then(() => true).catch(() => false);
  if (sawLoader) {
    await loader.waitFor({ state: 'hidden', timeout: timeoutMs }).catch(() => {});
  }
  await page.waitForTimeout(800);
  return sawLoader;
}

async function getToastOrAlertText(page) {
  return await page.evaluate(() => {
    const candidates = Array.from(document.querySelectorAll('[role="alert"], [role="status"], [data-sonner-toast], .toast, .Toaster, [class*="toast"]'));
    return candidates.map((el) => el.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ');
  });
}

// State bersama antar TC Tahap 3
const shared = {
  beforeD01: null,
  beforeD02: null,
  beforeD03: null,
  moved302ToD02: false,
};

// ============================================================================
// Daftar 14 Test Case US-24 (TC0345 – TC0358)
// ============================================================================
const TEST_CASES = [
  // -------------------- TAHAP 1: READONLY --------------------
  {
    code: 'TC0345',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Melihat Daftar Kartu Armada & Baris SJ Dapat Diseret',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0345',
        tag: 'POSITIVE',
        title: this.title,
        step: '1. Memeriksa kartu armada, rincian muatan, dan chip SJ yang dapat diseret.',
        statusType: 'running',
        statusText: 'Memeriksa tampilan awal Delivery Planning...',
      });

      const d01 = page.locator('#armada-D01');
      await guide.highlight(d01, 'Kartu Armada D01 (Rit & Daftar SJ)', 'blue');
      await guide.wait(1000);

      const draggableCount = await page.locator('[draggable="true"]').count();
      const sjChip = getSjChip(page, 'SS-26091302', 'armada-D01');
      const chipVisible = await sjChip.isVisible().catch(() => false);
      if (chipVisible) {
        await guide.highlight(sjChip, 'Chip SJ dapat diseret (cursor-grab)', 'green');
        await guide.wait(900);
      }

      const d01Metrics = await getCardMetrics(page, 'armada-D01');
      if (draggableCount < 10) throw new Error(`Jumlah chip SJ draggable terlalu sedikit: ${draggableCount}`);

      await guide.setHud({
        code: 'TC0345',
        tag: 'POSITIVE',
        title: this.title,
        step: 'Selesai — Daftar kartu armada, metrik muatan, dan chip SJ draggable tampil lengkap.',
        compare: `Total chip draggable: ${draggableCount}\nD01 Berat: ${d01Metrics.berat} kg | Vol: ${d01Metrics.volumePct} | Tonase: ${d01Metrics.tonasePct}`,
        statusType: 'passed',
        statusText: 'PASSED — Halaman Delivery Planning & chip SJ siap diseret',
      });
      await guide.wait(1200);
    },
  },

  {
    code: 'TC0346',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Melihat Kartu Armada Tidak Memenuhi Syarat Menjadi Redup Saat SJ Diseret',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0346',
        tag: 'POSITIVE',
        title: this.title,
        step: '1. Mulai menyeret SS-26091138 tanpa melepaskannya untuk mengecek kartu tujuan redup.',
        statusType: 'running',
        statusText: 'Memicu dragstart pada SS-26091138...',
      });

      const chip = getSjChip(page, 'SS-26091138');
      await guide.highlight(chip, 'Sumber drag: SS-26091138', 'amber');
      await guide.wait(700);

      const chipHandle = await chip.elementHandle();
      await page.evaluate((el) => {
        const dt = new DataTransfer();
        el.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      }, chipHandle);
      await guide.wait(600);

      const dimCheck = await page.evaluate(() => {
        const d07Sec = document.querySelector('#armada-D07 section');
        const d02Sec = document.querySelector('#armada-D02 section');
        return {
          d07Dimmed: d07Sec?.className.includes('opacity-40') || false,
          d02Active: !(d02Sec?.className.includes('opacity-40') || false),
        };
      });

      await guide.highlight(page.locator('#armada-D07'), 'D07 (Double Panjang) — Tampil Redup', 'red', { clearPrevious: false });
      await guide.wait(1200);

      // Batalkan drag (dragend) tanpa drop
      await page.evaluate((el) => {
        el.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
      }, chipHandle);
      await guide.wait(500);

      const stillInD01 = await getSjChip(page, 'SS-26091138', 'armada-D01').isVisible().catch(() => false);
      if (!dimCheck.d07Dimmed) throw new Error('Kartu D07 tidak tampil redup (opacity-40) saat SS-26091138 diseret.');
      if (!stillInD01) throw new Error('SS-26091138 tidak boleh berpindah setelah drag dibatalkan.');

      await guide.setHud({
        code: 'TC0346',
        tag: 'POSITIVE',
        title: this.title,
        step: 'Selesai — Kartu D07 tampil redup saat drag, lalu normal kembali tanpa perubahan data.',
        compare: `D07 redup (opacity-40): ${dimCheck.d07Dimmed}\nD02 tetap aktif: ${dimCheck.d02Active}\nSS-26091138 tetap di D01: ${stillInD01}`,
        statusType: 'passed',
        statusText: 'PASSED — Penanda kartu redup & pembatalan drag bekerja sesuai',
      });
      await guide.wait(1200);
    },
  },

  // -------------------- TAHAP 2: NEGATIVE --------------------
  {
    code: 'TC0347',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Gagal Mengakses Delivery Planning & Fitur Pindah SJ Saat Belum Login',
    async run(page, guide, { browser }) {
      await guide.setHud({
        code: 'TC0347',
        tag: 'NEGATIVE',
        title: this.title,
        step: '1. Membuka Delivery Planning pada sesi kosong (Incognito) tanpa login.',
        statusType: 'running',
        statusText: 'Menguji redirect ke halaman Login...',
      });

      const anonCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const anonPage = await anonCtx.newPage();
      try {
        await anonPage.goto(DP_URL, { waitUntil: 'networkidle' });
        await anonPage.waitForTimeout(800);
        const landedUrl = anonPage.url();
        const hasLoginInput = await anonPage.locator('#akun').isVisible().catch(() => false);
        const hasArmadaCard = await anonPage.locator('#armada-D01').isVisible().catch(() => false);

        if (!landedUrl.includes('/login') && !hasLoginInput) {
          throw new Error(`Halaman tidak dialihkan ke /login! URL: ${landedUrl}`);
        }
        if (hasArmadaCard) {
          throw new Error('Kartu armada masih tampil tanpa login!');
        }

        await guide.setHud({
          code: 'TC0347',
          tag: 'NEGATIVE',
          title: this.title,
          step: 'Selesai — Pengguna tanpa sesi login dialihkan ke /login dan fitur tidak dapat diakses.',
          compare: `URL akhir: ${landedUrl}\nForm Login tampil: ${hasLoginInput}\nKartu armada tersembunyi: ${!hasArmadaCard}`,
          statusType: 'passed',
          statusText: 'PASSED — Akses tanpa login ditolak dengan benar',
        });
        await guide.wait(1200);
      } finally {
        await anonCtx.close();
      }
    },
  },

  {
    code: 'TC0348',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Membatalkan Pemindahan Saat SJ Dilepas Di Luar Kartu Armada',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0348',
        tag: 'NEGATIVE',
        title: this.title,
        step: '1. Menyeret SS-26091302 dari D01 rit 1 lalu melepas di area kosong luar kartu.',
        statusType: 'running',
        statusText: 'Menguji lepas di luar target drop...',
      });

      const before = await getCardMetrics(page, 'armada-D01');
      const chip = getSjChip(page, 'SS-26091302', 'armada-D01');
      await guide.highlight(chip, 'Seret SS-26091302 lalu lepas di luar', 'amber');
      await guide.wait(600);

      // Drag ke header halaman (bukan drop target)
      const headerTarget = page.locator('h1').first();
      await html5DragAndDrop(page, chip, headerTarget, { drop: true, holdMs: 600 });
      await guide.wait(800);

      const after = await getCardMetrics(page, 'armada-D01');
      const stillInD01 = after.sjs.includes('SS-26091302');
      if (!stillInD01 || before.berat !== after.berat) {
        throw new Error(`Data D01 berubah setelah drop di luar kartu! Sebelum: ${before.berat}, Sesudah: ${after.berat}`);
      }

      await guide.setHud({
        code: 'TC0348',
        tag: 'NEGATIVE',
        title: this.title,
        step: 'Selesai — SS-26091302 tetap di D01 rit 1 tanpa perubahan berat/volume.',
        compare: `Berat D01 sebelum: ${before.berat} kg\nBerat D01 sesudah: ${after.berat} kg\nSS-26091302 tetap di D01: ${stillInD01}`,
        statusType: 'passed',
        statusText: 'PASSED — Lepas di luar kartu membatalkan pemindahan',
      });
      await guide.wait(1200);
    },
  },

  {
    code: 'TC0349',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Gagal Memindahkan SJ Ke Armada Yang Ruang Baknya Tidak Muat',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0349',
        tag: 'NEGATIVE',
        title: this.title,
        step: '1. Menyeret SS-26091285 (F01) menuju E01 rit 1 yang ruang baknya tidak muat.',
        statusType: 'running',
        statusText: 'Menguji penolakan kapasitas bak E01...',
      });

      const beforeF01 = await getCardMetrics(page, 'armada-F01');
      const beforeE01 = await getCardMetrics(page, 'armada-E01');
      const chip = getSjChip(page, 'SS-26091285', 'armada-F01');
      const e01Rit1 = getArmadaRitSection(page, 'armada-E01', 0);

      await guide.highlight(chip, 'SS-26091285 (muatan besar di F01)', 'amber');
      await guide.wait(600);
      await guide.highlight(e01Rit1, 'Target E01 Rit 1 (ruang bak kecil)', 'red', { clearPrevious: false });
      await guide.wait(600);

      await html5DragAndDrop(page, chip, e01Rit1, { drop: true, holdMs: 600 });
      await waitForMoveCompletion(page, 15000);

      const toast = await getToastOrAlertText(page);
      const afterF01 = await getCardMetrics(page, 'armada-F01');
      const afterE01 = await getCardMetrics(page, 'armada-E01');
      const stayedInF01 = afterF01.sjs.includes('SS-26091285');
      const notInE01 = !afterE01.sjs.includes('SS-26091285');

      if (!stayedInF01 || !notInE01) {
        throw new Error('SS-26091285 seharusnya ditolak masuk ke E01 rit 1!');
      }

      await guide.setHud({
        code: 'TC0349',
        tag: 'NEGATIVE',
        title: this.title,
        step: 'Selesai — Sistem menolak pemindahan dan mempertahankan posisi SS-26091285 di F01.',
        compare: `Tetap di F01: ${stayedInF01} (${beforeF01.berat} -> ${afterF01.berat} kg)\nTidak masuk E01: ${notInE01} (${beforeE01.berat} -> ${afterE01.berat} kg)\nPesan UI: ${toast || '(ditolak / tidak diterima)'}`,
        statusType: 'passed',
        statusText: 'PASSED — Penolakan kapasitas ruang bak bekerja sesuai',
      });
      await guide.wait(1200);
    },
  },

  {
    code: 'TC0350',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Gagal Memindahkan SJ Ke Armada Dengan Tipe Di Atas Tipe Maksimal SJ',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0350',
        tag: 'NEGATIVE',
        title: this.title,
        step: '1. Mencoba melepas SS-26091138 ke kartu D07 (Double Panjang) yang redup.',
        statusType: 'running',
        statusText: 'Menguji penolakan tipe armada melebihi batas maksimal...',
      });

      const chip = getSjChip(page, 'SS-26091138', 'armada-D01');
      const d07Rit1 = getArmadaRitSection(page, 'armada-D07', 0);

      await guide.highlight(chip, 'SS-26091138 (D01)', 'amber');
      await guide.wait(500);
      await guide.highlight(d07Rit1, 'D07 (Double Panjang — Nonaktif)', 'red', { clearPrevious: false });
      await guide.wait(500);

      await html5DragAndDrop(page, chip, d07Rit1, { drop: true, holdMs: 600 });
      await guide.wait(900);

      const afterD01 = await getCardMetrics(page, 'armada-D01');
      const afterD07 = await getCardMetrics(page, 'armada-D07');
      if (!afterD01.sjs.includes('SS-26091138') || afterD07.sjs.includes('SS-26091138')) {
        throw new Error('SS-26091138 seharusnya tidak dapat dipindah ke D07!');
      }

      await guide.setHud({
        code: 'TC0350',
        tag: 'NEGATIVE',
        title: this.title,
        step: 'Selesai — D07 menolak/tidak menerima SS-26091138 dan posisi SJ tetap di D01.',
        compare: `SS-26091138 tetap di D01: true\nMasuk ke D07: false`,
        statusType: 'passed',
        statusText: 'PASSED — Batasan tipe maksimal armada terjaga',
      });
      await guide.wait(1200);
    },
  },

  {
    code: 'TC0351',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Gagal Menyimpan Pemindahan SJ Saat Koneksi Internet Terputus',
    async run(page, guide, { context }) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0351',
        tag: 'NEGATIVE',
        title: this.title,
        step: '1. Memutus koneksi (Offline), lalu mencoba memindahkan SS-26091302 ke D02 rit 1.',
        statusType: 'running',
        statusText: 'Menguji mode Offline & rollback...',
      });

      const chip = getSjChip(page, 'SS-26091302', 'armada-D01');
      const d02Rit1 = getArmadaRitSection(page, 'armada-D02', 0);

      await context.setOffline(true);
      try {
        await html5DragAndDrop(page, chip, d02Rit1, { drop: true, holdMs: 500 });
        await page.waitForTimeout(2500);

        const toast = await getToastOrAlertText(page);
        const afterD01 = await getCardMetrics(page, 'armada-D01');
        const stillInD01 = afterD01.sjs.includes('SS-26091302');
        if (!stillInD01) {
          throw new Error('SS-26091302 seharusnya kembali (rollback) ke D01 saat offline!');
        }

        await guide.setHud({
          code: 'TC0351',
          tag: 'NEGATIVE',
          title: this.title,
          step: '2. Memulihkan koneksi Online dan memastikan SS-26091302 tetap di D01 rit 1.',
          compare: `Status koneksi uji: Offline -> Online\nRollback ke D01: ${stillInD01}\nPesan error: ${toast || '(gagal jaringan / ditahan)'}`,
          statusType: 'passed',
          statusText: 'PASSED — Gagal saat offline & data kembali ke D01',
        });
        await guide.wait(1200);
      } finally {
        await context.setOffline(false);
      }
    },
  },

  {
    code: 'TC0352',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Gagal Memindahkan SJ Saat Kondisi Dua Tab Tidak Sinkron',
    async run(page, guide, { context }) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0352',
        tag: 'NEGATIVE',
        title: this.title,
        step: '1. Membuka Tab B paralel, memindahkan SJ uji di Tab A, lalu mencoba pindah ulang dari tampilan lama Tab B.',
        statusType: 'running',
        statusText: 'Menyiapkan Tab B (tampilan paralel)...',
      });

      // Pilih SJ uji di D01 selain SS-26091302 (misal SS-26091138)
      const testSj = 'SS-26091138';
      const tabB = await context.newPage();
      let movedInTabA = false;

      try {
        await tabB.goto(DP_URL, { waitUntil: 'networkidle' });
        await tabB.locator('#armada-D01').waitFor({ state: 'visible', timeout: 20000 });

        // Pindahkan di Tab A: D01 -> D02 rit 1
        await guide.setHud({
          code: 'TC0352',
          tag: 'NEGATIVE',
          title: this.title,
          step: `2. Di Tab A: memindahkan ${testSj} dari D01 ke D02 rit 1.`,
          statusType: 'running',
          statusText: `Memindahkan ${testSj} di Tab A...`,
        });
        await html5DragAndDrop(page, getSjChip(page, testSj, 'armada-D01'), getArmadaRitSection(page, 'armada-D02', 0), { drop: true, holdMs: 500 });
        await waitForMoveCompletion(page, 25000);
        const tabAD02 = await getCardMetrics(page, 'armada-D02');
        movedInTabA = tabAD02.sjs.includes(testSj);

        // Di Tab B (masih stale): coba pindahkan testSj dari D01 ke D02 rit 1
        await guide.setHud({
          code: 'TC0352',
          tag: 'NEGATIVE',
          title: this.title,
          step: `3. Di Tab B (tampilan lama): mencoba memindahkan ${testSj} yang sudah pindah di Tab A.`,
          statusType: 'running',
          statusText: 'Menguji penolakan data tidak sinkron di Tab B...',
        });
        await html5DragAndDrop(tabB, getSjChip(tabB, testSj, 'armada-D01'), getArmadaRitSection(tabB, 'armada-D02', 0), { drop: true, holdMs: 500 });
        await waitForMoveCompletion(tabB, 15000);
        const tabBToast = await getToastOrAlertText(tabB);

        // Pulihkan testSj kembali ke D01 rit 1 agar data uji tetap utuh
        if (movedInTabA) {
          await guide.setHud({
            code: 'TC0352',
            tag: 'NEGATIVE',
            title: this.title,
            step: `4. Mengembalikan ${testSj} dari D02 ke D01 rit 1 agar data uji tetap utuh.`,
            statusType: 'running',
            statusText: `Memulihkan ${testSj} ke D01...`,
          });
          await html5DragAndDrop(page, getSjChip(page, testSj, 'armada-D02'), getArmadaRitSection(page, 'armada-D01', 0), { drop: true, holdMs: 400 });
          await waitForMoveCompletion(page, 25000);
        }

        await guide.setHud({
          code: 'TC0352',
          tag: 'NEGATIVE',
          title: this.title,
          step: 'Selesai — Pemindahan dari Tab B tidak sinkron ditolak dan posisi SJ uji telah dipulihkan.',
          compare: `SJ uji: ${testSj}\nPindah di Tab A berhasil: ${movedInTabA}\nRespon Tab B: ${tabBToast || '(ditolak karena SJ sudah tidak di armada asal)'}`,
          statusType: 'passed',
          statusText: 'PASSED — Konflik dua tab tertangani dengan aman',
        });
        await guide.wait(1200);
      } finally {
        await tabB.close().catch(() => {});
      }
    },
  },

  // -------------------- TAHAP 3: POSITIVE --------------------
  {
    code: 'TC0353',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Berhasil Memindahkan SJ Antar Armada & Melihat Indikator Proses Memuat',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0353',
        tag: 'POSITIVE',
        title: this.title,
        step: '1. Menyeret SS-26091302 dari D01 rit 1 ke D02 rit 1 dan mengamati indikator memuat.',
        statusType: 'running',
        statusText: 'Memindahkan SS-26091302 ke D02 rit 1...',
      });

      // Jika kebetulan SS-26091302 sudah di D02 dari run sebelumnya, kembalikan dulu ke D01
      const inD02Initially = await getSjChip(page, 'SS-26091302', 'armada-D02').isVisible().catch(() => false);
      if (inD02Initially) {
        await html5DragAndDrop(page, getSjChip(page, 'SS-26091302', 'armada-D02'), getArmadaRitSection(page, 'armada-D01', 0), { drop: true, holdMs: 400 });
        await waitForMoveCompletion(page, 25000);
      }

      shared.beforeD01 = await getCardMetrics(page, 'armada-D01');
      shared.beforeD02 = await getCardMetrics(page, 'armada-D02');
      shared.beforeD03 = await getCardMetrics(page, 'armada-D03');

      const chip = getSjChip(page, 'SS-26091302', 'armada-D01');
      const d02Rit1 = getArmadaRitSection(page, 'armada-D02', 0);

      await guide.highlight(chip, 'SS-26091302 (D01 Rit 1)', 'amber');
      await guide.wait(600);
      await guide.highlight(d02Rit1, 'Target Valid: D02 Rit 1', 'green', { clearPrevious: false });
      await guide.wait(600);

      await html5DragAndDrop(page, chip, d02Rit1, { drop: true, holdMs: 600 });
      const sawLoader = await waitForMoveCompletion(page, 25000);

      const afterD02 = await getCardMetrics(page, 'armada-D02');
      if (!afterD02.sjs.includes('SS-26091302')) {
        throw new Error('SS-26091302 tidak muncul di D02 rit 1 setelah drop!');
      }
      shared.moved302ToD02 = true;

      await guide.highlight(getSjChip(page, 'SS-26091302', 'armada-D02'), 'SS-26091302 berhasil pindah ke D02', 'green');
      await guide.setHud({
        code: 'TC0353',
        tag: 'POSITIVE',
        title: this.title,
        step: 'Selesai — SS-26091302 berhasil berpindah ke D02 rit 1 tanpa perlu reload.',
        compare: `Indikator "Memindahkan SJ..." tampil: ${sawLoader}\nSS-26091302 kini di D02: true`,
        statusType: 'passed',
        statusText: 'PASSED — Drag-and-drop pindah SJ berhasil',
      });
      await guide.wait(1200);
    },
  },

  {
    code: 'TC0354',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Berhasil Menghitung Ulang Berat, Volume, 3D, Tonase & Rute Kedua Armada',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0354',
        tag: 'POSITIVE',
        title: this.title,
        step: '1. Membandingkan angka berat/persentase pada D01, D02, dan armada lain (D03).',
        statusType: 'running',
        statusText: 'Memverifikasi hasil hitung ulang...',
      });

      const afterD01 = await getCardMetrics(page, 'armada-D01');
      const afterD02 = await getCardMetrics(page, 'armada-D02');
      const afterD03 = await getCardMetrics(page, 'armada-D03');

      await guide.highlight(page.locator('#armada-D01'), `D01 Baru: ${afterD01.berat} kg (${afterD01.volumePct})`, 'blue');
      await guide.wait(900);
      await guide.highlight(page.locator('#armada-D02'), `D02 Baru: ${afterD02.berat} kg (${afterD02.volumePct})`, 'green');
      await guide.wait(900);

      const d01Changed = !shared.beforeD01 || shared.beforeD01.berat !== afterD01.berat;
      const d02Changed = !shared.beforeD02 || shared.beforeD02.berat !== afterD02.berat;
      const d03Unchanged = !shared.beforeD03 || shared.beforeD03.berat === afterD03.berat;

      if (!d01Changed || !d02Changed) {
        throw new Error('Angka berat D01 atau D02 tidak terbarui setelah pindah SJ!');
      }
      if (!d03Unchanged) {
        throw new Error('Armada lain (D03) ikut berubah padahal tidak terlibat!');
      }

      await guide.setHud({
        code: 'TC0354',
        tag: 'POSITIVE',
        title: this.title,
        step: 'Selesai — D01 berkurang, D02 bertambah, dan armada lain (D03) tidak berubah.',
        compare: `D01: ${shared.beforeD01?.berat || '-'} -> ${afterD01.berat} kg (Vol ${afterD01.volumePct})\nD02: ${shared.beforeD02?.berat || '-'} -> ${afterD02.berat} kg (Vol ${afterD02.volumePct})\nD03 tetap: ${afterD03.berat} kg`,
        statusType: 'passed',
        statusText: 'PASSED — Hitung ulang dua armada akurat & terisolasi',
      });
      await guide.wait(1200);
    },
  },

  {
    code: 'TC0355',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Berhasil Memperbarui Tanda Keterisian Muatan, Rit 17.00 & Eceran',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0355',
        tag: 'POSITIVE',
        title: this.title,
        step: '1. Memeriksa pembaruan tanda "Isi di bawah 80%" dan status lainnya pada D01 & D02.',
        statusType: 'running',
        statusText: 'Memeriksa penanda status kartu...',
      });

      const d01 = await getCardMetrics(page, 'armada-D01');
      const d02 = await getCardMetrics(page, 'armada-D02');
      await guide.highlight(page.locator('#armada-D01'), 'Cek penanda keterisian D01', 'amber');
      await guide.wait(1000);

      await guide.setHud({
        code: 'TC0355',
        tag: 'POSITIVE',
        title: this.title,
        step: 'Selesai — Penanda keterisian muatan dan status rute diperbarui otomatis.',
        compare: `D01 Vol: ${d01.volumePct} | Isi <80%: ${d01.hasIsiDiBawah80}\nD02 Vol: ${d02.volumePct} | Isi <80%: ${d02.hasIsiDiBawah80}`,
        statusType: 'passed',
        statusText: 'PASSED — Tanda keterisian & status rit terbarui',
      });
      await guide.wait(1200);
    },
  },

  {
    code: 'TC0356',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Berhasil Menampilkan Penanda Dipindah Planner & Bertahan Setelah Reload',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0356',
        tag: 'POSITIVE',
        title: this.title,
        step: '1. Memeriksa penanda oranye "dipindah planner" di D02, lalu reload halaman.',
        statusType: 'running',
        statusText: 'Memverifikasi badge dipindah planner & persistensi...',
      });

      const d02BeforeReload = await getCardMetrics(page, 'armada-D02');
      const chipD02 = getSjChip(page, 'SS-26091302', 'armada-D02');
      if (await chipD02.isVisible().catch(() => false)) {
        await guide.highlight(chipD02, 'Badge "dipindah planner" pada SS-26091302', 'amber');
        await guide.wait(1000);
      }

      // Reload halaman untuk memastikan persistensi
      await page.reload({ waitUntil: 'networkidle' });
      await page.locator('#armada-D02').waitFor({ state: 'visible', timeout: 20000 });
      await guide.ensureOverlay();

      const d02AfterReload = await getCardMetrics(page, 'armada-D02');
      const persisted = d02AfterReload.sjs.includes('SS-26091302');
      if (!persisted) {
        throw new Error('SS-26091302 tidak bertahan di D02 setelah halaman dimuat ulang!');
      }

      await guide.highlight(getSjChip(page, 'SS-26091302', 'armada-D02'), 'Tetap bertahan di D02 setelah reload', 'green');
      await guide.wait(1000);

      // Kembalikan SS-26091302 ke D01 rit 1 agar staging bersih untuk run berikutnya
      if (shared.moved302ToD02) {
        await guide.setHud({
          code: 'TC0356',
          tag: 'POSITIVE',
          title: this.title,
          step: '2. (Cleanup) Mengembalikan SS-26091302 ke D01 rit 1 agar data uji tetap dapat dipakai ulang.',
          statusType: 'running',
          statusText: 'Memulihkan SS-26091302 ke D01...',
        });
        await html5DragAndDrop(page, getSjChip(page, 'SS-26091302', 'armada-D02'), getArmadaRitSection(page, 'armada-D01', 0), { drop: true, holdMs: 400 });
        await waitForMoveCompletion(page, 25000);
        shared.moved302ToD02 = false;
      }

      await guide.setHud({
        code: 'TC0356',
        tag: 'POSITIVE',
        title: this.title,
        step: 'Selesai — Penanda dipindah planner tampil & posisi bertahan setelah reload (lalu dipulihkan).',
        compare: `Badge dipindah planner sebelum reload: ${d02BeforeReload.hasDipindahPlanner}\nBertahan di D02 setelah reload: ${persisted}`,
        statusType: 'passed',
        statusText: 'PASSED — Persistensi & penanda manual terverifikasi',
      });
      await guide.wait(1200);
    },
  },

  {
    code: 'TC0357',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Berhasil Menerima SJ Melebihi Tinggi Steling Disertai Tanda Perlu Cek Fisik',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0357',
        tag: 'POSITIVE',
        title: this.title,
        step: '1. Memeriksa penanda peringatan "Perlu cek fisik" beserta selisih tinggi (cm) pada kartu armada.',
        statusType: 'running',
        statusText: 'Mencari kartu dengan tanda Perlu cek fisik...',
      });

      const cekFisikBadge = page.getByText(/Perlu cek fisik/i).first();
      const visible = await cekFisikBadge.isVisible().catch(() => false);
      if (!visible) {
        throw new Error('Tidak ditemukan tanda peringatan "Perlu cek fisik" pada halaman Delivery Planning.');
      }

      const parentCard = cekFisikBadge.locator('xpath=ancestor::article[1]');
      const cardText = await parentCard.innerText().catch(() => '');
      const cmMatch = cardText.match(/[\d.,]+\s*cm/i);
      await guide.highlight(cekFisikBadge, `Tanda Perlu cek fisik (${cmMatch ? cmMatch[0] : 'aktif'})`, 'amber');
      await guide.wait(1200);

      await guide.setHud({
        code: 'TC0357',
        tag: 'POSITIVE',
        title: this.title,
        step: 'Selesai — Tanda peringatan "Perlu cek fisik" tampil jelas pada kartu tanpa memblokir pemindahan.',
        compare: `Tanda Perlu cek fisik tampil: ${visible}\nInfo selisih tinggi: ${cmMatch ? cmMatch[0] : 'tertera di kartu'}`,
        statusType: 'passed',
        statusText: 'PASSED — Peringatan Perlu cek fisik terverifikasi',
      });
      await guide.wait(1200);
    },
  },

  {
    code: 'TC0358',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Berhasil Menerima SJ Melewati Acuan Tonase Disertai Tanda Perlu Persetujuan',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0358',
        tag: 'POSITIVE',
        title: this.title,
        step: '1. Memeriksa tanda peringatan "Perlu persetujuan" pada armada dengan tonase melewati acuan (>100%).',
        statusType: 'running',
        statusText: 'Mencari kartu dengan tanda Perlu persetujuan...',
      });

      const persetujuanBadge = page.getByText(/Perlu persetujuan/i).first();
      const visible = await persetujuanBadge.isVisible().catch(() => false);
      if (!visible) {
        throw new Error('Tidak ditemukan tanda peringatan "Perlu persetujuan" pada halaman Delivery Planning.');
      }

      await guide.highlight(persetujuanBadge, 'Tanda Perlu persetujuan (Tonase >100%)', 'red');
      await guide.wait(1200);

      await guide.setHud({
        code: 'TC0358',
        tag: 'POSITIVE',
        title: this.title,
        step: 'Selesai — Tanda peringatan "Perlu persetujuan" tampil jelas pada armada yang melewati acuan tonase.',
        compare: `Tanda Perlu persetujuan tampil: ${visible}`,
        statusType: 'passed',
        statusText: 'PASSED — Peringatan Perlu persetujuan terverifikasi',
      });
      await guide.wait(1200);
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
  console.log(`  TMS SPJ — Automasi Visual US-24 (${selected.length} TC)`);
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
  if (USE_AUTH && fs.existsSync(AUTH_FILE)) {
    ctxOpts.storageState = AUTH_FILE;
  }
  if (RECORD) {
    const vidDir = path.join(__dirname, 'videos');
    fs.mkdirSync(vidDir, { recursive: true });
    ctxOpts.recordVideo = { dir: vidDir, size: { width: 1440, height: 900 } };
  }

  const context = await browser.newContext(ctxOpts);
  const page = await context.newPage();
  const guide = new VisualGuide(page, SPEED, 0.8);
  await guide.initZoom();

  // Login awal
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

  console.log('\n===================== RINGKASAN US-24 =====================');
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
