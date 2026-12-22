/**
 * Automasi Visual Playwright — TMS SPJ US-27 (TC0388 – TC0398)
 * Fitur: Kartu Mobil Box B01 & B02 Manual Tanpa Cek Kapasitas & Tanpa 3D
 * Rujukan Task: #152981
 *
 * Urutan eksekusi aman:
 *   1. --stage=readonly : TC0388, TC0389, TC0390
 *   2. --stage=negative : TC0391, TC0392, TC0393, TC0394
 *   3. --stage=positive : TC0395, TC0396, TC0397, TC0398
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
const DASHBOARD_URL = `${BASE_URL}/?tanggal=${TEST_DATE}`;
const MASTER_ARMADA_URL = `${BASE_URL}/master/kendaraan`;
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

async function gotoUrl(page, guide, url, waitSelector = 'main') {
  await page.goto(url, { waitUntil: 'networkidle' });
  if (await isLoginPage(page)) {
    if (AUTO_LOGIN) {
      await performAutoLogin(page);
      await page.goto(url, { waitUntil: 'networkidle' });
    } else {
      throw new Error('Belum login. Jalankan dengan --auto-login atau --use-auth.');
    }
  }
  await page.locator(waitSelector).first().waitFor({ state: 'visible', timeout: 20000 });
  await guide.ensureOverlay();
}

async function ensureDeliveryPlanning(page, guide) {
  if (!page.url().includes('/delivery-planning') || !page.url().includes(`tanggal=${TEST_DATE}`)) {
    await gotoUrl(page, guide, DP_URL, '#armada-B01');
  } else {
    await page.locator('#armada-B01').waitFor({ state: 'visible', timeout: 20000 });
    await guide.ensureOverlay();
  }
}

async function expandUnplottedSection(page) {
  const details = page.locator('details', { hasText: /Perlu keputusan planner/i }).first();
  const isOpen = await details.evaluate((el) => el.hasAttribute('open')).catch(() => false);
  if (!isOpen) {
    await details.locator('summary').first().click();
    await page.waitForTimeout(450);
  }
  return details;
}

async function getFirstUnplottedSj(page, preferred = 'SS-26091284') {
  const details = await expandUnplottedSection(page);
  const prefChip = details.locator('[draggable="true"]', { hasText: preferred }).first();
  if (await prefChip.isVisible().catch(() => false)) {
    return { sjCode: preferred, locator: prefChip };
  }
  const firstChip = details.locator('[draggable="true"]').first();
  const text = (await firstChip.innerText()).trim();
  return { sjCode: text, locator: firstChip };
}

async function getBoxInfo(page, boxId) {
  return await page.evaluate((id) => {
    const card = document.getElementById(id);
    if (!card) return null;
    const text = card.innerText.replace(/\s+/g, ' ').trim();
    const sjs = Array.from(card.querySelectorAll('[draggable="true"]')).map((el) => el.innerText.trim());
    const beratMatch = text.match(/([\d.,]+)\s*kg/i);
    return {
      id,
      visible: true,
      hasManualBadge: /\bManual\b/i.test(text),
      isEmpty: /Belum ada SJ/i.test(text) || sjs.length === 0,
      sjCount: sjs.length,
      sjs,
      berat: beratMatch ? beratMatch[1] : '0',
      has3DButton: /3D|Simulasi/i.test(text),
      hasPercentBar: /%|Volume bak|Tonase/i.test(text),
      text,
    };
  }, boxId);
}

async function html5DragAndDrop(page, sourceLocator, targetLocator, { drop = true, holdMs = 600 } = {}) {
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
  const sawLoader = await loader.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
  if (sawLoader) {
    await loader.waitFor({ state: 'hidden', timeout: timeoutMs }).catch(() => {});
  }
  await page.waitForTimeout(900);
  return sawLoader;
}

async function toggleB02StatusInMaster(page, guide, targetActive) {
  await gotoUrl(page, guide, MASTER_ARMADA_URL, 'tbody tr');
  const search = page.locator('input[placeholder*="Cari kode"]').first();
  await search.click();
  await search.fill('');
  await search.fill('B02');
  await page.waitForTimeout(1200);

  const row = page.locator('tbody tr', { hasText: 'B02' }).first();
  await row.waitFor({ state: 'visible', timeout: 15000 });
  const rowText = await row.innerText();
  const currentlyActive = /\bAktif\b/.test(rowText) && !/\bNonaktif\b/.test(rowText);

  if (currentlyActive === targetActive) return false;

  const actionBtn = page.locator('button[aria-label="Aksi untuk armada B02"]').first();
  await actionBtn.click();
  await page.waitForTimeout(450);

  const menuPattern = targetActive ? /Aktifkan/i : /Nonaktifkan/i;
  const menuItem = page.locator('[role="menuitem"]').filter({ hasText: menuPattern }).first();
  if (await menuItem.isVisible().catch(() => false)) {
    await menuItem.click();
    await page.waitForTimeout(600);
    // Konfirmasi dialog jika ada
    const confirmBtn = page.locator('[role="dialog"] button, [role="alertdialog"] button').filter({ hasText: /Ya|Simpan|Konfirmasi|Nonaktifkan|Aktifkan/i }).last();
    if (await confirmBtn.isVisible().catch(() => false)) {
      await confirmBtn.click();
    }
    await page.waitForTimeout(1500);
    return true;
  }

  return false;
}

const shared = {
  movedUnplottedSj: null,
  moved1167ToB01: false,
};

// ============================================================================
// Daftar 11 Test Case US-27 (TC0388 – TC0398)
// ============================================================================
const TEST_CASES = [
  // -------------------- TAHAP 1: READONLY --------------------
  {
    code: 'TC0388',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Melihat Kartu Mobil Box B01 & B02 Tampil Terpisah Berlabel Manual',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0388',
        tag: 'POSITIVE',
        title: this.title,
        step: '1. Memeriksa kartu Box B01 & B02 berlabel Manual di Delivery Planning.',
        statusType: 'running',
        statusText: 'Memeriksa kartu Box di Delivery Planning...',
      });

      const b01 = await getBoxInfo(page, 'armada-B01');
      const b02 = await getBoxInfo(page, 'armada-B02');
      if (!b01 || !b02) throw new Error('Kartu Box B01 atau B02 tidak tampil di Delivery Planning!');
      if (!b01.hasManualBadge || !b02.hasManualBadge) throw new Error('Label "Manual" tidak ditemukan pada B01/B02!');

      await guide.highlight(page.locator('#armada-B01'), 'Kartu Box B01 (Label Manual)', 'blue');
      await guide.highlight(page.locator('#armada-B02'), 'Kartu Box B02 (Label Manual)', 'green', { clearPrevious: false });
      await guide.wait(1100);

      // Cek juga di Dashboard
      await guide.setHud({
        code: 'TC0388',
        tag: 'POSITIVE',
        title: this.title,
        step: '2. Membuka Dashboard untuk memastikan B01 & B02 juga tampil terpisah.',
        statusType: 'running',
        statusText: 'Memeriksa kartu Box di Dashboard...',
      });
      await gotoUrl(page, guide, DASHBOARD_URL, 'article');
      const dashBoxes = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll('article')).map((a) => a.innerText.replace(/\s+/g, ' ').trim());
        return {
          hasB01: cards.some((t) => /\bB01\b/.test(t) && /Manual/i.test(t)),
          hasB02: cards.some((t) => /\bB02\b/.test(t) && /Manual/i.test(t)),
        };
      });
      if (!dashBoxes.hasB01 || !dashBoxes.hasB02) {
        throw new Error(`Kartu Box B01/B02 tidak lengkap di Dashboard: ${JSON.stringify(dashBoxes)}`);
      }
      await guide.highlight(page.locator('article', { hasText: 'B01' }).first(), 'Box B01 di Dashboard', 'blue');
      await guide.highlight(page.locator('article', { hasText: 'B02' }).first(), 'Box B02 di Dashboard', 'green', { clearPrevious: false });
      await guide.wait(1100);

      await guide.setHud({
        code: 'TC0388',
        tag: 'POSITIVE',
        title: this.title,
        step: 'Selesai — Kartu Box B01 & B02 tampil terpisah berlabel Manual di kedua halaman.',
        compare: `Delivery Planning: B01 Manual=${b01.hasManualBadge}, B02 Manual=${b02.hasManualBadge}\nDashboard: B01=${dashBoxes.hasB01}, B02=${dashBoxes.hasB02}`,
        statusType: 'passed',
        statusText: 'PASSED — Kartu Mobil Box tampil terpisah & berlabel Manual',
      });
      await guide.wait(1200);
    },
  },

  {
    code: 'TC0389',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Memastikan Kartu Mobil Box Tanpa Cek Muatan, Tombol 3D, Maupun Bar Persen',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0389',
        tag: 'POSITIVE',
        title: this.title,
        step: '1. Membandingkan kartu Box (tanpa 3D & persen) dengan kartu truk reguler D01.',
        statusType: 'running',
        statusText: 'Memeriksa elemen kartu Box vs Truk Reguler...',
      });

      const b01 = await getBoxInfo(page, 'armada-B01');
      const b02 = await getBoxInfo(page, 'armada-B02');
      const d01HasPercent = await page.locator('#armada-D01').innerText().then((t) => /Volume bak|Tonase/i.test(t));

      if (b01.has3DButton || b02.has3DButton || b01.hasPercentBar || b02.hasPercentBar) {
        throw new Error(`Kartu Box seharusnya tanpa tombol 3D dan tanpa bar persen! B01=${JSON.stringify(b01)}, B02=${JSON.stringify(b02)}`);
      }

      await guide.highlight(page.locator('#armada-B02'), 'Box B02: Hanya daftar SJ & berat, tanpa 3D/persen', 'blue');
      await guide.wait(900);
      await guide.highlight(page.locator('#armada-D01'), 'Truk Reguler D01: Memiliki bar persen & cek kapasitas', 'amber', { clearPrevious: false });
      await guide.wait(1000);

      await guide.setHud({
        code: 'TC0389',
        tag: 'POSITIVE',
        title: this.title,
        step: 'Selesai — Kartu Box tidak memiliki tombol 3D maupun bar persen kapasitas.',
        compare: `B01/B02 ada 3D: false | ada %: false\nTruk Reguler D01 ada %: ${d01HasPercent}`,
        statusType: 'passed',
        statusText: 'PASSED — Kartu Box bersih tanpa cek muatan & 3D',
      });
      await guide.wait(1200);
    },
  },

  {
    code: 'TC0390',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Memastikan Perencanaan Otomatis Algoritma Tidak Mengisi Mobil Box',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0390',
        tag: 'POSITIVE',
        title: this.title,
        step: '1. Memeriksa bahwa algoritma tidak mengisi kartu Box (B02 kosong meski masih ada SJ belum terplot).',
        statusType: 'running',
        statusText: 'Memeriksa kondisi kartu Box & SJ belum terplot...',
      });

      const b02 = await getBoxInfo(page, 'armada-B02');
      const b01 = await getBoxInfo(page, 'armada-B01');
      if (!b02.isEmpty) {
        throw new Error(`Kartu Box B02 seharusnya kosong (Belum ada SJ), tetapi berisi: ${b02.sjs.join(', ')}`);
      }

      await guide.highlight(page.locator('#armada-B02'), 'Box B02: Belum ada SJ (tidak diisi algoritma)', 'green');
      await guide.wait(1100);

      await guide.setHud({
        code: 'TC0390',
        tag: 'POSITIVE',
        title: this.title,
        step: 'Selesai — Kartu Box B02 kosong ("Belum ada SJ") dan tidak pernah diisi otomatis oleh algoritma.',
        compare: `B02 kosong: ${b02.isEmpty} ("Belum ada SJ")\nB01 SJ saat ini (manual): ${b01.sjs.length > 0 ? b01.sjs.join(', ') : '0 SJ'}`,
        statusType: 'passed',
        statusText: 'PASSED — Algoritma tidak mengisi mobil Box secara otomatis',
      });
      await guide.wait(1200);
    },
  },

  // -------------------- TAHAP 2: NEGATIVE --------------------
  {
    code: 'TC0391',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Gagal Mengakses Delivery Planning & Fitur Box Saat Belum Login',
    async run(page, guide, { browser }) {
      await guide.setHud({
        code: 'TC0391',
        tag: 'NEGATIVE',
        title: this.title,
        step: '1. Membuka Delivery Planning di sesi Incognito tanpa login.',
        statusType: 'running',
        statusText: 'Menguji redirect ke /login...',
      });

      const anonCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const anonPage = await anonCtx.newPage();
      try {
        await anonPage.goto(DP_URL, { waitUntil: 'networkidle' });
        await anonPage.waitForTimeout(800);
        const landedUrl = anonPage.url();
        const hasLogin = await anonPage.locator('#akun').isVisible().catch(() => false);
        const hasBox = await anonPage.locator('#armada-B01').isVisible().catch(() => false);

        if (!landedUrl.includes('/login') && !hasLogin) {
          throw new Error(`Tidak diarahkan ke /login! URL: ${landedUrl}`);
        }
        if (hasBox) throw new Error('Kartu Box B01 masih terlihat tanpa login!');

        await guide.setHud({
          code: 'TC0391',
          tag: 'NEGATIVE',
          title: this.title,
          step: 'Selesai — Akses tanpa login ditolak dan dialihkan ke halaman Login.',
          compare: `URL akhir: ${landedUrl}\nForm login tampil: ${hasLogin}\nKartu Box tersembunyi: ${!hasBox}`,
          statusType: 'passed',
          statusText: 'PASSED — Proteksi autentikasi berjalan dengan benar',
        });
        await guide.wait(1200);
      } finally {
        await anonCtx.close();
      }
    },
  },

  {
    code: 'TC0392',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Membatalkan Penempatan Saat SJ Dilepas Di Luar Kartu Mobil Box',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0392',
        tag: 'NEGATIVE',
        title: this.title,
        step: '1. Membuka daftar SJ belum terpasang, menyeret satu SJ lalu melepasnya di luar kartu Box.',
        statusType: 'running',
        statusText: 'Menguji pembatalan drop di luar kartu Box...',
      });

      const { sjCode, locator } = await getFirstUnplottedSj(page);
      const beforeB01 = await getBoxInfo(page, 'armada-B01');
      const beforeB02 = await getBoxInfo(page, 'armada-B02');

      await guide.highlight(locator, `Seret ${sjCode} lalu lepas di luar Box`, 'amber');
      await guide.wait(600);

      await html5DragAndDrop(page, locator, page.locator('h1').first(), { drop: true, holdMs: 600 });
      await guide.wait(800);

      const afterB01 = await getBoxInfo(page, 'armada-B01');
      const afterB02 = await getBoxInfo(page, 'armada-B02');
      if (afterB01.sjCount !== beforeB01.sjCount || afterB02.sjCount !== beforeB02.sjCount) {
        throw new Error('Jumlah SJ di B01/B02 berubah padahal SJ dilepas di luar kartu!');
      }

      await guide.setHud({
        code: 'TC0392',
        tag: 'NEGATIVE',
        title: this.title,
        step: `Selesai — ${sjCode} tetap di daftar belum terpasang dan B01/B02 tidak berubah.`,
        compare: `SJ uji: ${sjCode}\nB01 SJ: ${beforeB01.sjCount} -> ${afterB01.sjCount}\nB02 SJ: ${beforeB02.sjCount} -> ${afterB02.sjCount}`,
        statusType: 'passed',
        statusText: 'PASSED — Lepas di luar kartu Box membatalkan penempatan',
      });
      await guide.wait(1200);
    },
  },

  {
    code: 'TC0393',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Tidak Dapat Menyeret SJ Belum Terpasang Ke Kartu Truk Reguler (Redup)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0393',
        tag: 'NEGATIVE',
        title: this.title,
        step: '1. Menyeret SJ belum terpasang dan memeriksa kartu truk reguler (D01) tampil redup.',
        statusType: 'running',
        statusText: 'Memeriksa status redup truk reguler saat drag unplotted SJ...',
      });

      const { sjCode, locator } = await getFirstUnplottedSj(page);
      const chipHandle = await locator.elementHandle();

      await page.evaluate((el) => {
        const dt = new DataTransfer();
        el.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      }, chipHandle);
      await guide.wait(500);

      const states = await page.evaluate(() => {
        const d01Sec = document.querySelector('#armada-D01 section');
        const b02Card = document.getElementById('armada-B02');
        return {
          d01Dimmed: d01Sec?.className.includes('opacity-40') || false,
          b02Active: !(b02Card?.closest('section')?.className.includes('opacity-40') || false),
        };
      });

      await guide.highlight(page.locator('#armada-D01'), 'Truk Reguler D01 — Tampil Redup/Nonaktif', 'red');
      await guide.wait(1000);

      await page.evaluate((el) => {
        el.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
      }, chipHandle);

      // Coba drop ke D01 rit 1 untuk memastikan ditolak
      await html5DragAndDrop(page, locator, page.locator('#armada-D01 section').first(), { drop: true, holdMs: 400 });
      await guide.wait(700);

      const inD01 = await page.locator('#armada-D01 [draggable="true"]', { hasText: sjCode }).count();
      if (inD01 > 0) throw new Error(`${sjCode} tidak seharusnya bisa masuk ke truk reguler D01!`);

      await guide.setHud({
        code: 'TC0393',
        tag: 'NEGATIVE',
        title: this.title,
        step: `Selesai — Kartu truk reguler tampil redup dan menolak ${sjCode}, sementara Box tetap aktif.`,
        compare: `SJ uji: ${sjCode}\nD01 redup (opacity-40): ${states.d01Dimmed}\nBox B02 aktif: ${states.b02Active}\nMasuk ke D01: false`,
        statusType: 'passed',
        statusText: 'PASSED — Truk reguler tidak menerima SJ belum terpasang',
      });
      await guide.wait(1200);
    },
  },

  {
    code: 'TC0394',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Tidak Menampilkan Kartu Mobil Box Saat Box Dinonaktifkan Di Master Armada',
    async run(page, guide) {
      await guide.setHud({
        code: 'TC0394',
        tag: 'NEGATIVE',
        title: this.title,
        step: '1. Menonaktifkan Box B02 di Master Armada lalu memeriksa Delivery Planning & Dashboard.',
        statusType: 'running',
        statusText: 'Menonaktifkan B02 di Master Armada...',
      });

      let toggledOff = false;
      try {
        toggledOff = await toggleB02StatusInMaster(page, guide, false);
        if (!toggledOff) {
          throw new Error('Gagal mengubah status B02 menjadi Nonaktif di Master Armada.');
        }

        // Cek Delivery Planning — B02 harus hilang, B01 tetap tampil
        await gotoUrl(page, guide, DP_URL, '#armada-B01');
        const b02InDp = await page.locator('#armada-B02').isVisible().catch(() => false);
        const b01InDp = await page.locator('#armada-B01').isVisible().catch(() => false);
        await guide.highlight(page.locator('#armada-B01'), 'Hanya B01 yang tampil (B02 nonaktif disembunyikan)', 'amber');
        await guide.wait(1000);

        // Cek Dashboard — B02 harus hilang
        await gotoUrl(page, guide, DASHBOARD_URL, 'article');
        const b02InDash = await page.locator('article', { hasText: 'B02' }).isVisible().catch(() => false);

        if (b02InDp || b02InDash) {
          throw new Error(`Kartu B02 masih muncul meski sudah Nonaktif! DP=${b02InDp}, Dash=${b02InDash}`);
        }

        await guide.setHud({
          code: 'TC0394',
          tag: 'NEGATIVE',
          title: this.title,
          step: '2. Memulihkan B02 kembali Aktif di Master Armada agar data uji tetap lengkap.',
          statusType: 'running',
          statusText: 'Mengaktifkan kembali B02...',
        });
      } finally {
        if (toggledOff) {
          await toggleB02StatusInMaster(page, guide, true);
        }
      }

      // Pastikan B02 kembali tampil di Delivery Planning
      await gotoUrl(page, guide, DP_URL, '#armada-B02');
      await guide.highlight(page.locator('#armada-B02'), 'B02 kembali aktif & tampil di Delivery Planning', 'green');
      await guide.setHud({
        code: 'TC0394',
        tag: 'NEGATIVE',
        title: this.title,
        step: 'Selesai — B02 tersembunyi saat Nonaktif di DP & Dashboard, lalu dipulihkan kembali Aktif.',
        compare: `Saat Nonaktif -> Tampil di DP: false | Tampil di Dashboard: false\nSetelah dipulihkan Aktif -> B02 tampil kembali: true`,
        statusType: 'passed',
        statusText: 'PASSED — Visibilitas kartu Box mengikuti status Master Armada',
      });
      await guide.wait(1200);
    },
  },

  // -------------------- TAHAP 3: POSITIVE --------------------
  {
    code: 'TC0395',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Berhasil Menyeret SJ Dari Daftar Belum Terpasang Ke Kartu Box Tanpa Cek Muatan',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0395',
        tag: 'POSITIVE',
        title: this.title,
        step: '1. Menyeret SJ dari daftar belum terpasang ke kartu Box B01 tanpa cek kapasitas.',
        statusType: 'running',
        statusText: 'Menyeret SJ belum terpasang ke Box B01...',
      });

      const beforeB01 = await getBoxInfo(page, 'armada-B01');
      const { sjCode, locator } = await getFirstUnplottedSj(page, 'SS-26091284');
      const b01Card = page.locator('#armada-B01');

      await guide.highlight(locator, `SJ Belum Terpasang: ${sjCode}`, 'amber');
      await guide.wait(600);
      await guide.highlight(b01Card, 'Target: Kartu Box B01', 'green', { clearPrevious: false });
      await guide.wait(600);

      await html5DragAndDrop(page, locator, b01Card, { drop: true, holdMs: 600 });
      await waitForMoveCompletion(page, 20000);

      const afterB01 = await getBoxInfo(page, 'armada-B01');
      if (!afterB01.sjs.includes(sjCode)) {
        throw new Error(`${sjCode} gagal masuk ke kartu Box B01!`);
      }
      shared.movedUnplottedSj = sjCode;

      await guide.highlight(b01Card, `Box B01 memuat ${sjCode} (${afterB01.berat} kg)`, 'green');
      await guide.setHud({
        code: 'TC0395',
        tag: 'POSITIVE',
        title: this.title,
        step: `Selesai — ${sjCode} langsung diterima di Box B01 dan total berat diperbarui.`,
        compare: `SJ ditambahkan: ${sjCode}\nBerat B01: ${beforeB01.berat} kg -> ${afterB01.berat} kg\nDaftar SJ B01: ${afterB01.sjs.join(', ')}`,
        statusType: 'passed',
        statusText: 'PASSED — Penempatan SJ belum terpasang ke Box B01 berhasil',
      });
      await guide.wait(1200);
    },
  },

  {
    code: 'TC0396',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Berhasil Memindahkan SJ Dari Armada Lain (D03) Ke Kartu Box B01 & Hitung Ulang D03',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: 'TC0396',
        tag: 'POSITIVE',
        title: this.title,
        step: '1. Menyeret SS-26091167 dari armada D03 ke Box B01 dan memverifikasi hitung ulang D03.',
        statusType: 'running',
        statusText: 'Memindahkan SS-26091167 dari D03 ke Box B01...',
      });

      const d03BeforeText = await page.locator('#armada-D03').innerText();
      const d03BeforeBerat = (d03BeforeText.match(/Berat \(kg\)\s*([\d.,]+)/i) || [])[1] || '-';
      const beforeB01 = await getBoxInfo(page, 'armada-B01');

      const chip1167 = page.locator('#armada-D03 [draggable="true"]', { hasText: 'SS-26091167' }).first();
      const b01Card = page.locator('#armada-B01');

      await guide.highlight(chip1167, 'SS-26091167 di D03', 'amber');
      await guide.wait(600);
      await guide.highlight(b01Card, 'Target: Kartu Box B01', 'green', { clearPrevious: false });
      await guide.wait(600);

      await html5DragAndDrop(page, chip1167, b01Card, { drop: true, holdMs: 600 });
      await waitForMoveCompletion(page, 25000);

      const afterB01 = await getBoxInfo(page, 'armada-B01');
      const d03AfterText = await page.locator('#armada-D03').innerText();
      const d03AfterBerat = (d03AfterText.match(/Berat \(kg\)\s*([\d.,]+)/i) || [])[1] || '-';
      const goneFromD03 = !d03AfterText.includes('SS-26091167');

      if (!afterB01.sjs.includes('SS-26091167') || !goneFromD03) {
        throw new Error('SS-26091167 gagal berpindah dari D03 ke Box B01!');
      }
      shared.moved1167ToB01 = true;

      await guide.highlight(b01Card, `Box B01 gabungan: ${afterB01.berat} kg`, 'green');
      await guide.setHud({
        code: 'TC0396',
        tag: 'POSITIVE',
        title: this.title,
        step: 'Selesai — SS-26091167 masuk ke Box B01 dan kartu D03 dihitung ulang otomatis.',
        compare: `B01 Berat: ${beforeB01.berat} -> ${afterB01.berat} kg (${afterB01.sjs.length} SJ)\nD03 Berat: ${d03BeforeBerat} -> ${d03AfterBerat} kg\nHilang dari D03: ${goneFromD03}`,
        statusType: 'passed',
        statusText: 'PASSED — Pindah SJ dari armada reguler ke Box B01 berhasil',
      });
      await guide.wait(1200);
    },
  },

  {
    code: 'TC0397',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Berhasil Menampilkan SJ Mobil Box Di Dashboard, Resep Digital, Serta Ekspor Excel & PDF',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      const dpB01 = await getBoxInfo(page, 'armada-B01');

      // 1. Cek Resep Digital B01
      await guide.setHud({
        code: 'TC0397',
        tag: 'POSITIVE',
        title: this.title,
        step: '1. Membuka Resep Digital untuk Box B01 di Delivery Planning.',
        statusType: 'running',
        statusText: 'Membuka modal Lihat Resep B01...',
      });
      const resepBtn = page.locator('#armada-B01 button', { hasText: /Lihat Resep/i }).first();
      await guide.highlight(resepBtn, 'Klik Lihat Resep Box B01', 'blue');
      await resepBtn.click();
      const resepDialog = page.locator('[role="dialog"]').first();
      await resepDialog.waitFor({ state: 'visible', timeout: 10000 });
      await resepDialog.getByText(/Memuat resep/i).waitFor({ state: 'hidden', timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(400);
      const resepText = await resepDialog.innerText();
      const resepHasB01Sj = dpB01.sjs.every((sj) => resepText.includes(sj));
      await guide.wait(1000);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);

      // 2. Uji Ekspor Excel & PDF
      await guide.setHud({
        code: 'TC0397',
        tag: 'POSITIVE',
        title: this.title,
        step: '2. Mengunduh hasil Ekspor Excel dan PDF dari halaman Delivery Planning.',
        statusType: 'running',
        statusText: 'Menguji tombol Ekspor Excel & PDF...',
      });

      const eksporBtn = page.getByRole('button', { name: /^Ekspor$/i }).first();
      await eksporBtn.click();
      await page.waitForTimeout(350);
      const [dlExcel] = await Promise.all([
        page.waitForEvent('download', { timeout: 20000 }).catch(() => null),
        page.getByText(/^Excel$/i).last().click(),
      ]);
      const excelName = dlExcel ? dlExcel.suggestedFilename() : '(tidak terunduh)';

      await page.waitForTimeout(600);
      await eksporBtn.click();
      await page.waitForTimeout(350);
      const [dlPdf] = await Promise.all([
        page.waitForEvent('download', { timeout: 20000 }).catch(() => null),
        page.getByText(/^PDF$/i).last().click(),
      ]);
      const pdfName = dlPdf ? dlPdf.suggestedFilename() : '(tidak terunduh)';

      // 3. Cek Dashboard
      await guide.setHud({
        code: 'TC0397',
        tag: 'POSITIVE',
        title: this.title,
        step: '3. Memeriksa kartu Box B01 pada halaman Dashboard.',
        statusType: 'running',
        statusText: 'Memverifikasi Box B01 di Dashboard...',
      });
      await gotoUrl(page, guide, DASHBOARD_URL, 'article');
      const dashB01Card = page.locator('article', { hasText: 'B01' }).first();
      await dashB01Card.waitFor({ state: 'visible', timeout: 20000 });
      const dashB01Text = await dashB01Card.innerText();
      const dashHasB01Sj = dpB01.sjs.every((sj) => dashB01Text.includes(sj));
      await guide.highlight(dashB01Card, 'Box B01 di Dashboard sesuai', 'green');
      await guide.wait(1000);

      if (!resepHasB01Sj || !dashHasB01Sj || !dlExcel || !dlPdf) {
        throw new Error(`Verifikasi output belum lengkap! Resep=${resepHasB01Sj}, Dash=${dashHasB01Sj}, Excel=${excelName}, PDF=${pdfName}`);
      }

      await guide.setHud({
        code: 'TC0397',
        tag: 'POSITIVE',
        title: this.title,
        step: 'Selesai — Dashboard, Resep Digital, Excel, dan PDF seluruhnya memuat data Box B01.',
        compare: `Dashboard B01 cocok: ${dashHasB01Sj}\nResep Digital B01 cocok: ${resepHasB01Sj}\nExcel: ${excelName}\nPDF: ${pdfName}`,
        statusType: 'passed',
        statusText: 'PASSED — Dashboard, Resep, Excel & PDF terverifikasi',
      });
      await guide.wait(1200);
    },
  },

  {
    code: 'TC0398',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Memastikan SJ Manual Di Mobil Box Bertahan & Box Kosong Tidak Diisi Setelah Reload',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      const beforeB01 = await getBoxInfo(page, 'armada-B01');

      await guide.setHud({
        code: 'TC0398',
        tag: 'POSITIVE',
        title: this.title,
        step: '1. Memuat ulang (Reload) halaman Delivery Planning lalu memeriksa B01 & B02.',
        statusType: 'running',
        statusText: 'Memuat ulang halaman...',
      });

      await page.reload({ waitUntil: 'networkidle' });
      await page.locator('#armada-B01').waitFor({ state: 'visible', timeout: 20000 });
      await guide.ensureOverlay();

      const afterB01 = await getBoxInfo(page, 'armada-B01');
      const afterB02 = await getBoxInfo(page, 'armada-B02');

      const b01Preserved = beforeB01.sjs.every((sj) => afterB01.sjs.includes(sj)) && beforeB01.berat === afterB01.berat;
      if (!b01Preserved || !afterB02.isEmpty) {
        throw new Error(`Persistensi gagal! B01 preserved=${b01Preserved}, B02 empty=${afterB02.isEmpty}`);
      }

      await guide.highlight(page.locator('#armada-B01'), `B01 tetap bertahan (${afterB01.berat} kg)`, 'green');
      await guide.highlight(page.locator('#armada-B02'), 'B02 tetap kosong (Belum ada SJ)', 'blue', { clearPrevious: false });
      await guide.wait(1000);

      // Cleanup: kembalikan SS-26091167 ke D03 rit 1 agar data D03 tetap utuh
      if (shared.moved1167ToB01) {
        await guide.setHud({
          code: 'TC0398',
          tag: 'POSITIVE',
          title: this.title,
          step: '2. (Cleanup) Mengembalikan SS-26091167 dari B01 kembali ke D03 rit 1.',
          statusType: 'running',
          statusText: 'Memulihkan SS-26091167 ke D03...',
        });
        const chipInB01 = page.locator('#armada-B01 [draggable="true"]', { hasText: 'SS-26091167' }).first();
        if (await chipInB01.isVisible().catch(() => false)) {
          await html5DragAndDrop(page, chipInB01, page.locator('#armada-D03 section').first(), { drop: true, holdMs: 400 });
          await waitForMoveCompletion(page, 25000);
          shared.moved1167ToB01 = false;
        }
      }

      await guide.setHud({
        code: 'TC0398',
        tag: 'POSITIVE',
        title: this.title,
        step: 'Selesai — SJ manual di B01 bertahan setelah reload dan B02 tetap kosong.',
        compare: `B01 bertahan (${afterB01.sjs.length} SJ, ${afterB01.berat} kg): ${b01Preserved}\nB02 tetap kosong: ${afterB02.isEmpty}`,
        statusType: 'passed',
        statusText: 'PASSED — Persistensi Box manual & kekosongan B02 terverifikasi',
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
  console.log(`  TMS SPJ — Automasi Visual US-27 (${selected.length} TC)`);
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

  console.log('\n===================== RINGKASAN US-27 =====================');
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
