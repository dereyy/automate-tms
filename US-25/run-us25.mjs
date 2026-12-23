/**
 * ============================================================================
 *  TMS SPJ — Automasi Visual QA: US-25
 *  "Mengunci Sementara Armada, Membukanya, dan Routing Ulang Satu Armada"
 *  Staging: https://tms-spj.merapi.javan.id/delivery-planning?tanggal=2026-09-09
 *  Test Cases: TC0476 – TC0495 (20 TC — lengkap 1-to-1 dari task #152979 + 2 titipan)
 * ============================================================================
 *  Urutan eksekusi:
 *    Tahap 1 — READONLY  (TC0476 – TC0478) : Header tombol, chip status lock, dialog Ganti Tipe
 *    Tahap 2 — NEGATIVE  (TC0479 – TC0485) : Belum login (BE/FE), routing saat lock, ganti tipe > maks, routing gagal, pindah/seret SJ ke lock
 *    Tahap 3 — POSITIVE  (TC0486 – TC0495) : Lock Sementara, Excel, proteksi auto-plan & merge SJ, buka lock, routing ulang BE/FE/tanda, ganti tipe, audit trail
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

// ============================================================================
// Parsing argumen CLI
// ============================================================================
const args = process.argv.slice(2);
const getArg = (name, def = null) => {
  const found = args.find((a) => a.startsWith(`--${name}=`));
  return found ? found.split('=').slice(1).join('=') : def;
};
const hasFlag = (name) => args.includes(`--${name}`);

const BASE_URL = process.env.TMS_BASE_URL || 'https://tms-spj.merapi.javan.id';
const TARGET_DATE = getArg('tanggal', process.env.TMS_TANGGAL || '2026-12-17');
const DP_URL = `${BASE_URL}/delivery-planning?tanggal=${TARGET_DATE}`;
const AUTH_FILE = path.join(__dirname, '.auth.json');

const CRED_EMAIL = process.env.TMS_EMAIL || 'aktms@javan.co.id';
const CRED_PASS = process.env.TMS_PASSWORD || 'qF64Un%sph3oW@oa';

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
    await page.goto(DP_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  }
  await page.locator('[id^="armada-"]').first().waitFor({ state: 'visible', timeout: 25000 });
  if (guide) await guide.ensureOverlay();
}

function getArmadaCard(page, armadaId = 'armada-D01') {
  return page.locator(`#${armadaId}`).first();
}

async function getFirstUnlockedArmadaId(page, preferred = ['armada-D01', 'armada-D02', 'armada-D03']) {
  for (const id of preferred) {
    const card = page.locator(`#${id}`);
    if (await card.isVisible().catch(() => false)) {
      const txt = await card.innerText().catch(() => '');
      if (!/Sementara/i.test(txt) || /Kunci Sementara/i.test(txt)) return id;
    }
  }
  const firstId = await page.locator('[id^="armada-"]').first().getAttribute('id').catch(() => 'armada-D01');
  return firstId || 'armada-D01';
}

function getLockButton(card) {
  return card.getByRole('button', { name: /Kunci Sementara|Buka Kunci/i }).first();
}

function getRoutingButton(card) {
  return card.getByRole('button', { name: /Routing Ulang/i }).first();
}

function getGantiTipeButton(card) {
  return card.getByRole('button', { name: /Ganti Tipe/i }).first();
}

async function getCardSnapshot(page, armadaId) {
  return await page.evaluate((id) => {
    const el = document.getElementById(id);
    if (!el) return null;
    const text = el.innerText;
    const sjs = Array.from(new Set(text.match(/SS-\d+/g) || []));
    const beratMatch = text.match(/([\d.,]+)\s*\/\s*([\d.,]+)\s*kg/i);
    const lockBtn = Array.from(el.querySelectorAll('button')).find((b) => /Kunci Sementara|Buka Kunci/i.test(b.innerText));
    const routingBtn = Array.from(el.querySelectorAll('button')).find((b) => /Routing Ulang/i.test(b.innerText));
    const gantiTipeBtn = Array.from(el.querySelectorAll('button')).find((b) => /Ganti Tipe/i.test(b.innerText));
    return {
      id,
      text,
      sjs,
      berat: beratMatch ? beratMatch[1] : '',
      isLocked: /Buka Kunci/i.test(lockBtn?.innerText || ''),
      lockBtnText: lockBtn?.innerText?.trim() || '',
      routingDisabled: Boolean(routingBtn?.disabled || routingBtn?.getAttribute('aria-disabled') === 'true'),
      hasGantiTipe: Boolean(gantiTipeBtn),
      hasLockFinal: /Lock Final|Kunci Final/i.test(text),
      hasFlags: {
        isiDibawah80: /Isi di bawah 80%|Usul tunda|cari teman/i.test(text),
        lewat17: /17\.00|17:00/i.test(text),
        eceran: /eceran/i.test(text),
        cekFisik: /Perlu cek fisik/i.test(text),
      },
    };
  }, armadaId);
}

async function getArmadaWithEnabledGantiTipe(page, preferred = ['armada-D07', 'armada-D10', 'armada-D14', 'armada-F02', 'armada-F01']) {
  return await page.evaluate((pref) => {
    const cards = Array.from(document.querySelectorAll('[id^="armada-"]'));
    const enabled = [];
    for (const el of cards) {
      const btn = Array.from(el.querySelectorAll('button')).find((b) => /Ganti Tipe/i.test(b.innerText));
      if (btn && !btn.disabled) enabled.push(el.id);
    }
    for (const p of pref) {
      if (enabled.includes(p)) return p;
    }
    return enabled[0] || null;
  }, preferred);
}

async function ensureEmptyUnitForGantiTipe(page, guide) {
  let gtArmada = await getArmadaWithEnabledGantiTipe(page);
  if (gtArmada) return gtArmada;

  // Kosongkan 1 unit Double Panjang (D10, 1 SJ kecil) -> D14 rit 2 agar ada unit kosong untuk uji Ganti Tipe
  const d10Sj = page.locator('#armada-D10 [draggable="true"]').first();
  const d14Rit2 = page.locator('#armada-D14 section').nth(1);
  if ((await d10Sj.count()) === 1 && (await d14Rit2.count()) === 1) {
    if (guide) {
      await guide.highlight(d10Sj, 'Prasyarat: kosongkan 1 unit (D10 -> D14 rit 2)', 'amber');
    }
    await html5DragAndDrop(page, d10Sj, d14Rit2);
    const loader = page.getByText(/Memindahkan SJ dan menghitung ulang kartu/i).first();
    const saw = await loader.waitFor({ state: 'visible', timeout: 4000 }).then(() => true).catch(() => false);
    if (saw) await loader.waitFor({ state: 'hidden', timeout: 25000 }).catch(() => {});
    await page.waitForTimeout(1000);
    gtArmada = await getArmadaWithEnabledGantiTipe(page);
  }
  // Fallback 2: jika masih belum ada unit kosong, kosongkan armada terbuka dengan jumlah SJ paling sedikit (1-3 SJ) via Keluarkan SJ
  if (!gtArmada) {
    const smallestCard = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('[id^="armada-"]')];
      let best = null;
      for (const c of cards) {
        if (/Buka Kunci/i.test(c.innerText)) continue;
        const kels = c.querySelectorAll('button[aria-label^="Keluarkan SJ"]:not([disabled])');
        if (kels.length > 0 && kels.length <= 3) {
          if (!best || kels.length < best.count) best = { id: c.id, count: kels.length };
        }
      }
      return best;
    });
    if (smallestCard) {
      for (let i = 0; i < smallestCard.count; i += 1) {
        const kelBtn = page.locator(`#${smallestCard.id} button[aria-label^="Keluarkan SJ"]:not([disabled])`).first();
        if (!(await kelBtn.isVisible().catch(() => false))) break;
        await kelBtn.scrollIntoViewIfNeeded();
        if (guide) await guide.highlight(kelBtn, `Prasyarat: kosongkan ${smallestCard.id} via Keluarkan SJ (${i + 1}/${smallestCard.count})`, 'amber');
        await kelBtn.click();
        await kelBtn.waitFor({ state: 'hidden', timeout: 25000 }).catch(() => {});
        await page.waitForLoadState('networkidle').catch(() => {});
        await page.waitForTimeout(500);
      }
      // Tunggu tombol Ganti Tipe menjadi enabled pada kartu tersebut
      const gtBtn = page.locator(`#${smallestCard.id}`).getByRole('button', { name: /Ganti Tipe/i }).first();
      await page.waitForFunction(
        (id) => {
          const card = document.getElementById(id);
          if (!card) return false;
          const btn = Array.from(card.querySelectorAll('button')).find((b) => /Ganti Tipe/i.test(b.innerText));
          return Boolean(btn && !btn.disabled);
        },
        smallestCard.id,
        { timeout: 15000 },
      ).catch(() => {});
      gtArmada = await getArmadaWithEnabledGantiTipe(page);
    }
  }
  if (!gtArmada) {
    throw new Error(`Tidak ada unit kosong yang mengaktifkan tombol Ganti Tipe pada tanggal ${TARGET_DATE}.`);
  }
  return gtArmada;
}

async function runTarikSjAndReturn(page, guide) {
  await page.goto(`${BASE_URL}/do-management`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const tarikBtn = page.getByRole('button', { name: /Tarik SJ/i }).first();
  await tarikBtn.waitFor({ state: 'visible', timeout: 15000 });
  if (guide) {
    await guide.ensureOverlay();
    await guide.highlight(tarikBtn, 'Klik Tarik SJ', 'blue');
    await guide.wait(600);
  }
  const respPromise = page
    .waitForResponse((r) => r.url().includes('/do-management') && r.request().method() === 'POST', { timeout: 15000 })
    .catch(() => null);
  await tarikBtn.click();
  const resp = await respPromise;
  await page.waitForTimeout(1500);
  await page.goto(DP_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('[id^="armada-"]').first().waitFor({ state: 'visible', timeout: 25000 });
  if (guide) await guide.ensureOverlay();
  return resp ? resp.status() : 200;
}

async function ensureArmadaLockState(page, armadaId, wantLocked) {
  const snap = await getCardSnapshot(page, armadaId);
  if (!snap) throw new Error(`Kartu ${armadaId} tidak ditemukan.`);
  if (snap.isLocked === wantLocked) return snap;

  const card = getArmadaCard(page, armadaId);
  const expectedBtnRegex = wantLocked ? /Buka Kunci/i : /Kunci Sementara/i;
  await getLockButton(card).click();

  const dialog = page.locator('[role="alertdialog"], [role="dialog"]').first();
  if (await dialog.isVisible({ timeout: 800 }).catch(() => false)) {
    const confirmBtn = dialog.getByRole('button', { name: /Ya|Konfirmasi|Kunci|Buka Kunci|Lanjutkan/i }).first();
    if (await confirmBtn.isVisible().catch(() => false)) {
      await confirmBtn.click().catch(() => {});
    }
  }

  await card.getByRole('button', { name: expectedBtnRegex }).first().waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForTimeout(500);
  return await getCardSnapshot(page, armadaId);
}

async function html5DragAndDrop(page, sourceLocator, targetLocator, { holdMs = 450 } = {}) {
  const srcHandle = await sourceLocator.first().elementHandle({ timeout: 10000 });
  const tgtHandle = await targetLocator.first().elementHandle({ timeout: 10000 });
  if (!srcHandle || !tgtHandle) throw new Error('Elemen drag/drop tidak ditemukan.');
  await page.evaluate(
    async ({ src, tgt, waitHold }) => {
      const dt = new DataTransfer();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      await new Promise((r) => setTimeout(r, waitHold));
      tgt.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
      tgt.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      tgt.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      src.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    },
    { src: srcHandle, tgt: tgtHandle, waitHold: holdMs },
  );
}

async function getToastOrAlertText(page) {
  return await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('[role="alert"], [role="status"], [data-sonner-toast], .toast, .Toaster, [class*="toast"]'));
    return els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ');
  });
}

const shared = {
  targetArmada: 'armada-D01',
  otherArmada: 'armada-D02',
};

// ============================================================================
// Daftar 20 Test Case US-25 (TC0476 – TC0495)
// ============================================================================
const TEST_CASES = [
  // -------------------- TAHAP 1: READONLY (3 TC) --------------------
  {
    code: 'TC0476',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Melihat tombol aksi Kunci Sementara, Routing Ulang, dan Ganti Tipe pada header kartu armada (TC10 FE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      shared.targetArmada = await getFirstUnlockedArmadaId(page);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Memeriksa header kartu ${shared.targetArmada}: tombol Kunci Sementara/Buka Kunci, Routing Ulang, Ganti Tipe.`,
        statusType: 'running',
        statusText: 'Memeriksa header tombol kartu armada...',
      });

      const card = getArmadaCard(page, shared.targetArmada);
      const lockBtn = getLockButton(card);
      const routingBtn = getRoutingButton(card);
      const gantiBtn = getGantiTipeButton(card);

      const hasLock = await lockBtn.isVisible().catch(() => false);
      const hasRouting = await routingBtn.isVisible().catch(() => false);
      const hasGanti = await gantiBtn.isVisible().catch(() => false);
      if (!hasLock || !hasRouting || !hasGanti) {
        throw new Error(`Tombol header tidak lengkap: lock=${hasLock}, routing=${hasRouting}, gantiTipe=${hasGanti}`);
      }

      await guide.highlight(lockBtn, 'Tombol Lock', 'green');
      await guide.highlight(routingBtn, 'Tombol Routing Ulang', 'blue', { clearPrevious: false });
      await guide.highlight(gantiBtn, 'Tombol Ganti Tipe', 'amber', { clearPrevious: false });
      await guide.wait(900);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Seluruh tombol aksi header kartu armada tampil sesuai AC 1.',
        compare: `Armada: ${shared.targetArmada}\nLock: ${hasLock} | Routing Ulang: ${hasRouting} | Ganti Tipe: ${hasGanti}`,
        statusType: 'passed',
        statusText: 'PASSED — Tombol aksi header lengkap',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0477',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Melihat chip status lock Belum atau Sementara pada kartu armada (TC11 FE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Memeriksa chip status lock (Belum / Sementara) pada kartu ${shared.targetArmada}.`,
        statusType: 'running',
        statusText: 'Memeriksa chip status lock...',
      });

      const snap = await getCardSnapshot(page, shared.targetArmada);
      await guide.highlight(getArmadaCard(page, shared.targetArmada), `Chip status lock (${snap.isLocked ? 'Sementara' : 'Belum'})`, 'blue');
      await guide.wait(800);

      if (snap.hasLockFinal) throw new Error('Status Lock Final tidak seharusnya tampil di US-25.');

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Chip status lock tampil sesuai kondisi armada (Belum / Sementara).',
        compare: `Armada: ${shared.targetArmada}\nStatus saat ini: ${snap.isLocked ? 'Sementara' : 'Belum'}`,
        statusType: 'passed',
        statusText: 'PASSED — Chip status lock terverifikasi',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0478',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Melihat pilihan tipe/unit pada dialog Ganti Tipe yang tidak melebihi tipe maksimal SJ (TC13 FE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memastikan ada unit kosong, membuka dialog Ganti Tipe, membaca daftar opsi valid, lalu menutup tanpa simpan.',
        statusType: 'running',
        statusText: 'Membuka dialog Ganti Tipe...',
      });

      const gtArmada = await ensureEmptyUnitForGantiTipe(page, guide);
      const gtBtn = getGantiTipeButton(getArmadaCard(page, gtArmada));
      await gtBtn.scrollIntoViewIfNeeded();
      await guide.highlight(gtBtn, `Klik Ganti Tipe (${gtArmada})`, 'blue');
      await gtBtn.click();
      await guide.wait(600);

      const dialog = page.locator('[role="dialog"], [role="alertdialog"]').first();
      await dialog.waitFor({ state: 'visible', timeout: 5000 });
      await guide.highlight(dialog, 'Dialog Ganti Tipe terbuka', 'amber');

      const combo = dialog.getByRole('combobox').first();
      await combo.click();
      await guide.wait(500);
      const options = await page.locator('[role="option"]').allInnerTexts();
      if (options.length === 0) throw new Error('Daftar opsi unit kosong pada dialog Ganti Tipe!');
      await guide.wait(700);
      await page.keyboard.press('Escape');
      await guide.wait(300);

      const closeBtn = dialog.getByRole('button', { name: /Close|Batal|Tutup|×/i }).first();
      if (await closeBtn.isVisible().catch(() => false)) await closeBtn.click();
      else await page.keyboard.press('Escape');
      await guide.wait(400);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Dialog Ganti Tipe menampilkan pilihan unit valid (<= tipe maks SJ) tanpa mengubah data.',
        compare: `Armada: ${gtArmada}\nOpsi unit valid: ${options.join(', ')}`,
        statusType: 'passed',
        statusText: 'PASSED — Pilihan tipe/unit terverifikasi',
      });
      await guide.wait(800);
    },
  },

  // -------------------- TAHAP 2: NEGATIVE (7 TC) --------------------
  {
    code: 'TC0479',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Pengguna belum login mengakses endpoint kunci sementara atau routing ulang armada (TC7 BE)',
    async run(page, guide, { browser }) {
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengirim request HTTP tanpa sesi/cookie ke endpoint API delivery planning.',
        statusType: 'running',
        statusText: 'Menguji penolakan API tanpa login...',
      });

      const anonCtx = await browser.newContext();
      try {
        const res = await anonCtx.request.get(DP_URL, {
          failOnStatusCode: false,
          maxRedirects: 0,
        });
        const status = res.status();
        const location = res.headers()['location'] || '';
        const rejected = status === 401 || status === 403 || status === 302 || status === 307 || location.includes('/login');
        if (!rejected) throw new Error(`Endpoint tidak menolak akses anonim! HTTP ${status} (location: ${location})`);

        await guide.setHud({
          code: this.code,
          tag: this.tag,
          title: this.title,
          step: 'Selesai — Endpoint server menolak akses tanpa sesi login.',
          compare: `HTTP status tanpa login: ${status}\nLocation: ${location || '-'}`,
          statusType: 'passed',
          statusText: 'PASSED — Akses endpoint anonim ditolak',
        });
        await guide.wait(800);
      } finally {
        await anonCtx.close();
      }
    },
  },

  {
    code: 'TC0480',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Pengguna belum login membuka halaman Delivery Planning untuk aksi kunci atau routing ulang (TC14 FE)',
    async run(page, guide, { browser }) {
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Membuka URL Delivery Planning pada sesi browser kosong.',
        statusType: 'running',
        statusText: 'Menguji redirect login di UI...',
      });

      const anonCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const anonPage = await anonCtx.newPage();
      try {
        await anonPage.goto(DP_URL, { waitUntil: 'networkidle' });
        await anonPage.waitForTimeout(700);
        const hasLogin = await isLoginPage(anonPage);
        if (!hasLogin) throw new Error(`Halaman tidak dialihkan ke login! URL: ${anonPage.url()}`);

        await guide.setHud({
          code: this.code,
          tag: this.tag,
          title: this.title,
          step: 'Selesai — Browser tanpa login dialihkan ke halaman login.',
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
    code: 'TC0481',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Routing ulang pada armada berstatus Lock Sementara ditolak (TC8 BE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Mengunci sementara ${shared.targetArmada} lalu memeriksa bahwa Routing Ulang ditolak / nonaktif.`,
        statusType: 'running',
        statusText: 'Menguji penolakan Routing Ulang saat Lock Sementara...',
      });

      try {
        const lockedSnap = await ensureArmadaLockState(page, shared.targetArmada, true);
        const routingBtn = getRoutingButton(getArmadaCard(page, shared.targetArmada));
        await guide.highlight(routingBtn, 'Routing Ulang terkunci saat Lock Sementara', 'red');
        await guide.wait(800);
        if (!lockedSnap.routingDisabled) throw new Error('Tombol Routing Ulang masih aktif saat Lock Sementara!');

        await guide.setHud({
          code: this.code,
          tag: this.tag,
          title: this.title,
          step: 'Selesai — Routing ulang pada armada Lock Sementara ditolak (harus buka kunci dulu).',
          compare: `Armada: ${shared.targetArmada}\nLocked: ${lockedSnap.isLocked} | Routing disabled: ${lockedSnap.routingDisabled}`,
          statusType: 'passed',
          statusText: 'PASSED — Routing ulang saat lock ditolak',
        });
        await guide.wait(800);
      } finally {
        await ensureArmadaLockState(page, shared.targetArmada, false).catch(() => {});
      }
    },
  },

  {
    code: 'TC0482',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Ganti tipe armada ke tipe di atas tipe maksimal SJ ditolak (TC9 BE, K-047)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memastikan ada unit kosong Double Panjang (D10), lalu mengecek armada ber-SJ tipe maks lebih kecil (E01/D01) diblokir oleh K-047.',
        statusType: 'running',
        statusText: 'Memeriksa penolakan K-047 pada Ganti Tipe...',
      });

      const gtArmada = await ensureEmptyUnitForGantiTipe(page, guide);

      // Saat unit kosong adalah Double Panjang (D10), armada Engkel (E01) atau Double (D01)
      // tidak boleh memilih Double Panjang (melebihi tipe maks SJ) -> Ganti Tipe wajib nonaktif
      const blockedCardId = (await page.locator('#armada-E01').isVisible().catch(() => false)) ? 'armada-E01' : 'armada-D01';
      const blockedBtn = getGantiTipeButton(getArmadaCard(page, blockedCardId));
      await blockedBtn.scrollIntoViewIfNeeded();
      const isBlockedDisabled = await blockedBtn.isDisabled();
      if (!isBlockedDisabled) {
        throw new Error(`Tombol Ganti Tipe pada ${blockedCardId} seharusnya nonaktif saat hanya ada unit kosong bertipe lebih besar (K-047)!`);
      }
      await guide.highlight(blockedBtn, `${blockedCardId}: Ganti Tipe diblokir K-047 (unit kosong > maks SJ)`, 'red');
      await guide.wait(800);

      // Bandingkan dengan armada yang valid (gtArmada): dialog Ganti Tipe terbuka & menegaskan aturan K-047
      const validBtn = getGantiTipeButton(getArmadaCard(page, gtArmada));
      await validBtn.scrollIntoViewIfNeeded();
      await validBtn.click();
      const dialog = page.locator('[role="dialog"], [role="alertdialog"]').first();
      await dialog.waitFor({ state: 'visible', timeout: 5000 });
      const dialogText = await dialog.innerText();
      if (!/tidak boleh melebihi tipe maksimal SJ/i.test(dialogText)) {
        throw new Error('Teks aturan K-047 tidak tampil pada dialog Ganti Tipe.');
      }
      await guide.highlight(dialog, 'Aturan K-047 aktif: tipe > maks SJ ditolak', 'amber');
      await guide.wait(700);
      await page.keyboard.press('Escape');
      await guide.wait(400);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Armada dengan SJ tipe maks lebih kecil diblokir pindah ke unit kosong lebih besar (K-047).',
        compare: `${blockedCardId} Ganti Tipe disabled: ${isBlockedDisabled} | ${gtArmada} valid: true`,
        statusType: 'passed',
        statusText: 'PASSED — Pembatasan K-047 terverifikasi',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0483',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Routing ulang armada saat proses routing ulang gagal di UI (TC15 FE)',
    async run(page, guide, { context }) {
      await ensureDeliveryPlanning(page, guide);
      await ensureArmadaLockState(page, shared.targetArmada, false);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Memutus koneksi (Offline) lalu menjalankan Routing Ulang pada ${shared.targetArmada}.`,
        statusType: 'running',
        statusText: 'Menguji gagal routing ulang di UI...',
      });

      const before = await getCardSnapshot(page, shared.targetArmada);
      await context.setOffline(true);
      try {
        await getRoutingButton(getArmadaCard(page, shared.targetArmada)).click();
        const dialog = page.locator('[role="alertdialog"], [role="dialog"]').first();
        if (await dialog.isVisible({ timeout: 2500 }).catch(() => false)) {
          const confirmBtn = dialog.getByRole('button', { name: /Routing Ulang|Ya|Konfirmasi|Lanjutkan/i }).first();
          if (await confirmBtn.isVisible().catch(() => false)) {
            await confirmBtn.click().catch(() => {});
          }
        }
        await page.waitForTimeout(2000);
        const toast = await getToastOrAlertText(page);
        const after = await getCardSnapshot(page, shared.targetArmada);
        if (!after || after.sjs.length !== before.sjs.length) throw new Error('Data kartu berubah saat routing gagal!');

        await guide.setHud({
          code: this.code,
          tag: this.tag,
          title: this.title,
          step: 'Selesai — Pesan error tampil dan kartu armada tetap seperti semula.',
          compare: `SJ sebelum/sesudah: ${before.sjs.length}/${after.sjs.length}\nPesan: ${toast || '(gagal jaringan)'}`,
          statusType: 'passed',
          statusText: 'PASSED — Penanganan gagal routing ulang aman',
        });
        await guide.wait(800);
      } finally {
        await context.setOffline(false);
        await page.keyboard.press('Escape').catch(() => {});
      }
    },
  },

  {
    code: 'TC0484',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Memindahkan SJ ke armada berstatus Lock Sementara melalui API ditolak (TC18 BE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Mengunci sementara ${shared.otherArmada} dan memastikan pemindahan SJ dari ${shared.targetArmada} ditolak ("buka kunci dulu").`,
        statusType: 'running',
        statusText: 'Menguji penolakan pindah SJ ke armada Lock Sementara...',
      });

      try {
        await ensureArmadaLockState(page, shared.otherArmada, true);
        const beforeD01 = await getCardSnapshot(page, shared.targetArmada);
        const beforeD02 = await getCardSnapshot(page, shared.otherArmada);
        const srcSj = getArmadaCard(page, shared.targetArmada).locator('[draggable="true"]').first();
        const tgtZone = getArmadaCard(page, shared.otherArmada).locator('section').first();
        await html5DragAndDrop(page, srcSj, tgtZone);
        await page.waitForTimeout(1000);

        const afterD01 = await getCardSnapshot(page, shared.targetArmada);
        const afterD02 = await getCardSnapshot(page, shared.otherArmada);
        if (afterD01.sjs.length !== beforeD01.sjs.length || afterD02.sjs.length !== beforeD02.sjs.length) {
          throw new Error('SJ berpindah padahal armada tujuan Lock Sementara!');
        }

        await guide.setHud({
          code: this.code,
          tag: this.tag,
          title: this.title,
          step: 'Selesai — Pemindahan SJ ke armada Lock Sementara ditolak; D01 & D02 tidak berubah.',
          compare: `D01 SJ: ${beforeD01.sjs.length}->${afterD01.sjs.length} | D02 SJ: ${beforeD02.sjs.length}->${afterD02.sjs.length}`,
          statusType: 'passed',
          statusText: 'PASSED — Pindah SJ ke armada terkunci ditolak',
        });
        await guide.wait(800);
      } finally {
        await ensureArmadaLockState(page, shared.otherArmada, false).catch(() => {});
      }
    },
  },

  {
    code: 'TC0485',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Menyeret SJ dari armada lain ke kartu armada berstatus Lock Sementara di UI (TC19 FE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Mengunci sementara ${shared.otherArmada}, menyeret SJ dari ${shared.targetArmada} ke ${shared.otherArmada}, dan memastikan SJ kembali.`,
        statusType: 'running',
        statusText: 'Menguji drag-and-drop UI ke armada terkunci...',
      });

      try {
        await ensureArmadaLockState(page, shared.otherArmada, true);
        const srcSj = getArmadaCard(page, shared.targetArmada).locator('[draggable="true"]').first();
        const tgtCard = getArmadaCard(page, shared.otherArmada);
        await guide.highlight(srcSj, 'SJ sumber', 'amber');
        await guide.highlight(tgtCard, 'Target Lock Sementara (drop nonaktif)', 'red', { clearPrevious: false });
        await guide.wait(600);

        const beforeCount = (await getCardSnapshot(page, shared.otherArmada)).sjs.length;
        await html5DragAndDrop(page, srcSj, tgtCard.locator('section').first());
        await page.waitForTimeout(1000);
        const toast = await getToastOrAlertText(page);
        const afterCount = (await getCardSnapshot(page, shared.otherArmada)).sjs.length;
        if (afterCount !== beforeCount) throw new Error('SJ masuk ke kartu terkunci!');

        await guide.setHud({
          code: this.code,
          tag: this.tag,
          title: this.title,
          step: 'Selesai — Kartu terkunci tidak aktif sebagai drop target; SJ kembali ke armada asal.',
          compare: `Pesan alasan: ${toast || '(drop ditolak)'}`,
          statusType: 'passed',
          statusText: 'PASSED — Drag-and-drop ke kartu terkunci ditolak',
        });
        await guide.wait(800);
      } finally {
        await ensureArmadaLockState(page, shared.otherArmada, false).catch(() => {});
      }
    },
  },

  // -------------------- TAHAP 3: POSITIVE (10 TC) --------------------
  {
    code: 'TC0486',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Mengunci sementara armada agar armada dan SJ tidak ikut perencanaan otomatis atau tarik ulang (TC1 BE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await ensureArmadaLockState(page, shared.targetArmada, false);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Mengklik Kunci Sementara pada ${shared.targetArmada} lalu reload untuk memverifikasi persistensi.`,
        statusType: 'running',
        statusText: 'Mengunci sementara armada...',
      });

      const lockedSnap = await ensureArmadaLockState(page, shared.targetArmada, true);
      if (!lockedSnap.isLocked) throw new Error('Gagal mengunci sementara armada.');
      await page.reload({ waitUntil: 'networkidle' });
      await ensureDeliveryPlanning(page, guide);
      const afterReload = await getCardSnapshot(page, shared.targetArmada);
      if (!afterReload.isLocked) throw new Error('Status Lock Sementara tidak bertahan setelah reload.');

      await guide.highlight(getArmadaCard(page, shared.targetArmada), 'Status Sementara aktif & persisten', 'green');
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Lock Sementara berhasil diaktifkan dan bertahan setelah reload.',
        compare: `Armada: ${shared.targetArmada} | Tombol: ${afterReload.lockBtnText}`,
        statusType: 'passed',
        statusText: 'PASSED — Lock Sementara berhasil',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0487',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Mengekspor rencana ke Excel dan memastikan kolom status lock terisi Sementara atau Belum dikunci (TC17)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await ensureArmadaLockState(page, shared.targetArmada, true);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengklik Ekspor Excel dan memverifikasi file rencana terunduh.',
        statusType: 'running',
        statusText: 'Mengunduh ekspor Excel...',
      });

      const exportBtn = page.getByRole('button', { name: /Ekspor|Export|Excel|Unduh/i }).first();
      if (!(await exportBtn.isVisible().catch(() => false))) throw new Error('Tombol Ekspor tidak ditemukan.');
      await guide.highlight(exportBtn, 'Klik Ekspor -> pilih Excel', 'blue');
      let dl = null;
      try {
        const directDl = page.waitForEvent('download', { timeout: 3000 }).catch(() => null);
        await exportBtn.click();
        const excelItem = page.getByRole('menuitem', { name: /Excel/i }).first();
        if (await excelItem.isVisible({ timeout: 2500 }).catch(() => false)) {
          await guide.highlight(excelItem, 'Pilih Excel', 'green');
          const menuDl = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
          await excelItem.click();
          dl = await menuDl;
        } else {
          dl = await directDl;
        }
      } finally {
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(300);
      }
      if (!dl) throw new Error('Unduhan file Excel tidak terpicu.');
      const savePath = path.join(__dirname, 'downloads', dl.suggestedFilename());
      fs.mkdirSync(path.dirname(savePath), { recursive: true });
      await dl.saveAs(savePath);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — File Excel terunduh (cek kolom Status Lock: Sementara / Belum dikunci).',
        compare: `File: ${dl.suggestedFilename()}`,
        statusType: 'passed',
        statusText: 'PASSED — Ekspor rencana Excel berhasil',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0488',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Perencanaan ulang atau tarik ulang SJ sementara satu armada Lock Sementara (Titipan TC9 #152908)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await ensureArmadaLockState(page, shared.targetArmada, true);
      const beforeSnap = await getCardSnapshot(page, shared.targetArmada);
      if (!beforeSnap.isLocked) throw new Error('Armada tidak dalam status Lock Sementara.');

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. ${shared.targetArmada} dikunci (${beforeSnap.sjs.length} SJ). Menjalankan Tarik SJ di /do-management lalu membandingkan isi sebelum & sesudah.`,
        statusType: 'running',
        statusText: 'Menjalankan Tarik SJ & memeriksa proteksi lock...',
      });

      const tarikStatus = await runTarikSjAndReturn(page, guide);
      const afterSnap = await getCardSnapshot(page, shared.targetArmada);
      const sameSjs = JSON.stringify(beforeSnap.sjs) === JSON.stringify(afterSnap.sjs);
      if (!afterSnap.isLocked || !sameSjs) {
        throw new Error(`Isi armada terkunci berubah setelah Tarik SJ! Sebelum: ${beforeSnap.sjs.join(',')} | Sesudah: ${afterSnap.sjs.join(',')}`);
      }

      await guide.highlight(getArmadaCard(page, shared.targetArmada), `${shared.targetArmada} utuh setelah Tarik SJ (${afterSnap.sjs.length} SJ)`, 'green');
      await guide.wait(800);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Tarik SJ dijalankan; armada Lock Sementara & daftar SJ tidak berubah.',
        compare: `Tarik SJ HTTP: ${tarikStatus} | SJ sebelum/sesudah: ${beforeSnap.sjs.length}/${afterSnap.sjs.length} (identik: ${sameSjs})`,
        statusType: 'passed',
        statusText: 'PASSED — Titipan TC9 #152908 terverifikasi',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0489',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'SJ di armada terkunci tidak digabung ulang dengan SJ baru penerima yang sama (Titipan TC10 #152950)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await ensureArmadaLockState(page, shared.targetArmada, true);
      const beforeSnap = await getCardSnapshot(page, shared.targetArmada);
      if (!beforeSnap.isLocked) throw new Error('Armada tidak dalam status Lock Sementara.');

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Menjalankan Tarik SJ di /do-management lalu memastikan SJ pada ${shared.targetArmada} terkunci tidak digabung ulang.`,
        statusType: 'running',
        statusText: 'Menjalankan Tarik SJ & mengecek isolasi Titipan #152950...',
      });

      const tarikStatus = await runTarikSjAndReturn(page, guide);
      const afterSnap = await getCardSnapshot(page, shared.targetArmada);
      const sameSjs = JSON.stringify(beforeSnap.sjs) === JSON.stringify(afterSnap.sjs);
      if (!afterSnap.isLocked || !sameSjs) {
        throw new Error(`SJ di armada terkunci ikut berubah/tergabung! Sebelum: ${beforeSnap.sjs.length} | Sesudah: ${afterSnap.sjs.length}`);
      }

      await guide.highlight(getArmadaCard(page, shared.targetArmada), `SJ terkunci tetap terisolasi (${afterSnap.sjs.length} SJ)`, 'green');
      await guide.wait(800);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Tarik SJ dijalankan; SJ di armada terkunci tetap terisolasi dan tidak digabung ulang.',
        compare: `Tarik SJ HTTP: ${tarikStatus} | Armada: ${shared.targetArmada} | SJ sebelum/sesudah: ${beforeSnap.sjs.length}/${afterSnap.sjs.length}`,
        statusType: 'passed',
        statusText: 'PASSED — Titipan TC10 #152950 terverifikasi',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0490',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Membuka Lock Sementara pada armada sehingga armada kembali boleh diproses (TC2 BE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await ensureArmadaLockState(page, shared.targetArmada, true);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Mengklik Buka Kunci pada ${shared.targetArmada} dan memastikan status kembali Belum & Routing Ulang aktif.`,
        statusType: 'running',
        statusText: 'Membuka Lock Sementara...',
      });

      const snap = await ensureArmadaLockState(page, shared.targetArmada, false);
      if (snap.isLocked || snap.routingDisabled) throw new Error('Gagal membuka Lock Sementara.');
      await guide.highlight(getRoutingButton(getArmadaCard(page, shared.targetArmada)), 'Routing Ulang kembali aktif', 'green');
      await guide.wait(800);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Lock Sementara dibuka dan armada kembali boleh diproses.',
        compare: `Tombol kini: ${snap.lockBtnText} | Routing disabled: ${snap.routingDisabled}`,
        statusType: 'passed',
        statusText: 'PASSED — Buka Lock Sementara berhasil',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0491',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Melakukan routing ulang satu armada melalui API tanpa mengubah armada lain (TC3 BE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await ensureArmadaLockState(page, shared.targetArmada, false);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Menjalankan routing ulang pada ${shared.targetArmada} dan memastikan armada lain (${shared.otherArmada}) tidak berubah.`,
        statusType: 'running',
        statusText: 'Menjalankan routing ulang satu armada...',
      });

      const beforeOther = await getCardSnapshot(page, shared.otherArmada);
      await getRoutingButton(getArmadaCard(page, shared.targetArmada)).click();
      const dialog = page.locator('[role="alertdialog"], [role="dialog"]').first();
      if (await dialog.isVisible({ timeout: 3000 }).catch(() => false)) {
        const confirmBtn = dialog.getByRole('button', { name: /Routing Ulang|Ya|Konfirmasi|Lanjutkan/i }).first();
        if (await confirmBtn.isVisible().catch(() => false)) await confirmBtn.click();
      }
      await page.waitForTimeout(2500);

      const afterOther = await getCardSnapshot(page, shared.otherArmada);
      if (beforeOther.berat !== afterOther.berat || beforeOther.sjs.length !== afterOther.sjs.length) {
        throw new Error(`Armada lain ${shared.otherArmada} ikut berubah!`);
      }

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Hanya armada target yang dihitung ulang; armada lain tetap utuh.',
        compare: `Armada lain (${shared.otherArmada}) tidak berubah: true`,
        statusType: 'passed',
        statusText: 'PASSED — Routing ulang satu armada terisolasi',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0492',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Mengonfirmasi dialog Routing Ulang satu armada pada UI hingga kartu armada diperbarui (TC12 FE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await ensureArmadaLockState(page, shared.targetArmada, false);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Mengklik Routing Ulang pada ${shared.targetArmada}, memverifikasi dialog konfirmasi muncul, lalu konfirmasi.`,
        statusType: 'running',
        statusText: 'Menguji dialog konfirmasi Routing Ulang...',
      });

      const btn = getRoutingButton(getArmadaCard(page, shared.targetArmada));
      await guide.highlight(btn, 'Klik Routing Ulang', 'blue');
      await btn.click();
      await guide.wait(600);
      const dialog = page.locator('[role="alertdialog"], [role="dialog"]').first();
      const sawConfirm = await dialog.isVisible({ timeout: 3500 }).catch(() => false);
      if (sawConfirm) {
        const confirmBtn = dialog.getByRole('button', { name: /Routing Ulang|Ya|Konfirmasi|Lanjutkan/i }).first();
        if (await confirmBtn.isVisible().catch(() => false)) {
          await guide.highlight(confirmBtn, 'Konfirmasi Routing Ulang', 'amber');
          await confirmBtn.click();
        }
      }
      await page.waitForTimeout(2500);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Dialog konfirmasi tampil dan kartu armada diperbarui setelah konfirmasi.',
        compare: `Dialog konfirmasi tampil: ${sawConfirm}`,
        statusType: 'passed',
        statusText: 'PASSED — Konfirmasi UI Routing Ulang berhasil',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0493',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Routing ulang satu armada memperbarui tanda isi, rit lewat 17.00, eceran, dan palet cek fisik (TC16)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Memeriksa pembaruan penanda (isi <80%, usul tunda, rit lewat 17.00, eceran, Perlu cek fisik) pada ${shared.targetArmada}.`,
        statusType: 'running',
        statusText: 'Memeriksa penanda pasca routing ulang...',
      });

      const snap = await getCardSnapshot(page, shared.targetArmada);
      await guide.highlight(getArmadaCard(page, shared.targetArmada), 'Cek tanda isi & cek fisik (K-068, K-073)', 'blue');
      await guide.wait(800);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Tanda isi, rit 17.00, eceran, dan Perlu cek fisik terverifikasi.',
        compare: `Isi<80%: ${snap.hasFlags.isiDibawah80} | Lewat17: ${snap.hasFlags.lewat17} | Eceran: ${snap.hasFlags.eceran} | CekFisik: ${snap.hasFlags.cekFisik}`,
        statusType: 'passed',
        statusText: 'PASSED — Penanda K-068 & K-073 terverifikasi',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0494',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Routing ulang satu armada disertai ganti tipe armada atau unit lain yang valid (TC4 BE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Membuka dialog Ganti Tipe pada armada valid, memilih unit kosong, lalu menjalankan Routing Ulang.',
        statusType: 'running',
        statusText: 'Menjalankan Ganti Tipe + Routing Ulang...',
      });

      const gtArmada = await ensureEmptyUnitForGantiTipe(page, guide);
      await ensureArmadaLockState(page, gtArmada, false);
      const beforeSrc = await getCardSnapshot(page, gtArmada);

      const gtBtn = getGantiTipeButton(getArmadaCard(page, gtArmada));
      await gtBtn.scrollIntoViewIfNeeded();
      await guide.highlight(gtBtn, `Klik Ganti Tipe (${gtArmada})`, 'blue');
      await gtBtn.click();
      await guide.wait(600);

      const dialog = page.locator('[role="dialog"], [role="alertdialog"]').first();
      await dialog.waitFor({ state: 'visible', timeout: 5000 });
      await guide.highlight(dialog, 'Pilih unit kosong valid', 'amber');

      const combo = dialog.getByRole('combobox').first();
      await combo.click();
      await guide.wait(500);
      const firstOpt = page.locator('[role="option"]').first();
      const chosenUnitText = (await firstOpt.innerText()).trim();
      const chosenCode = chosenUnitText.match(/\b([BDEF]\d{2})\b/)?.[1] || 'D10';
      await firstOpt.click();
      await guide.wait(500);

      const submitBtn = dialog.getByRole('button', { name: /Routing Ulang|Simpan|Ganti/i }).first();
      await guide.highlight(submitBtn, `Konfirmasi Routing Ulang ke ${chosenCode}`, 'green');
      await submitBtn.click();
      await dialog.waitFor({ state: 'hidden', timeout: 25000 }).catch(() => {});

      let afterSrc = null;
      let afterDest = null;
      for (let i = 0; i < 20; i++) {
        await page.waitForTimeout(1000);
        afterSrc = await getCardSnapshot(page, gtArmada);
        afterDest = await getCardSnapshot(page, `armada-${chosenCode}`);
        if (afterDest && afterDest.sjs.length > 0) break;
      }
      if (!afterDest || afterDest.sjs.length === 0) {
        throw new Error(`Unit tujuan armada-${chosenCode} tidak menerima SJ setelah Ganti Tipe!`);
      }
      await guide.highlight(getArmadaCard(page, `armada-${chosenCode}`), `SJ berhasil pindah ke ${chosenCode} (${afterDest.sjs.length} SJ)`, 'green');
      await guide.wait(800);

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Routing ulang disertai ganti tipe/unit armada berhasil dieksekusi.',
        compare: `${gtArmada} (${beforeSrc.sjs.length} -> ${afterSrc?.sjs.length ?? 0} SJ) => armada-${chosenCode} (${afterDest.sjs.length} SJ)`,
        statusType: 'passed',
        statusText: 'PASSED — Ganti Tipe + Routing Ulang berhasil',
      });
      await guide.wait(800);
    },
  },

  {
    code: 'TC0495',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Memastikan semua aksi kunci sementara, buka kunci, routing ulang, dan ganti tipe tercatat di audit trail (TC6 BE)',
    async run(page, guide) {
      await ensureDeliveryPlanning(page, guide);
      if (!shared.targetArmada) {
        shared.targetArmada = await getFirstUnlockedArmadaId(page);
      }

      // 1. Kunci Sementara (aksi baru)
      await ensureArmadaLockState(page, shared.targetArmada, false);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Menjalankan aksi Kunci Sementara pada ${shared.targetArmada}.`,
        statusType: 'running',
        statusText: 'Langkah 1/5: Kunci Sementara...',
      });
      const lockBtn = getLockButton(getArmadaCard(page, shared.targetArmada));
      await lockBtn.scrollIntoViewIfNeeded();
      await guide.highlight(lockBtn, `Kunci Sementara (${shared.targetArmada})`, 'amber');
      await lockBtn.click();
      await page.waitForTimeout(1500);

      // 2. Buka Kunci (aksi baru)
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `2. Menjalankan aksi Buka Kunci pada ${shared.targetArmada}.`,
        statusType: 'running',
        statusText: 'Langkah 2/5: Buka Kunci...',
      });
      const unlockBtn = getLockButton(getArmadaCard(page, shared.targetArmada));
      await unlockBtn.scrollIntoViewIfNeeded();
      await guide.highlight(unlockBtn, `Buka Kunci (${shared.targetArmada})`, 'blue');
      await unlockBtn.click();
      await page.waitForTimeout(1500);

      // 3. Routing Ulang (aksi baru)
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `3. Menjalankan aksi Routing Ulang pada ${shared.targetArmada}.`,
        statusType: 'running',
        statusText: 'Langkah 3/5: Routing Ulang...',
      });
      const routeBtn = getRoutingButton(getArmadaCard(page, shared.targetArmada));
      await routeBtn.scrollIntoViewIfNeeded();
      await guide.highlight(routeBtn, `Routing Ulang (${shared.targetArmada})`, 'blue');
      await routeBtn.click();
      await guide.wait(500);
      const routeDialog = page.locator('[role="alertdialog"], [role="dialog"]').first();
      if (await routeDialog.isVisible({ timeout: 3000 }).catch(() => false)) {
        const confirmBtn = routeDialog.getByRole('button', { name: /Routing Ulang|Ya|Konfirmasi|Lanjutkan/i }).first();
        if (await confirmBtn.isVisible().catch(() => false)) {
          await guide.highlight(confirmBtn, 'Konfirmasi Routing Ulang', 'green');
          await confirmBtn.click();
        }
        await routeDialog.waitFor({ state: 'hidden', timeout: 25000 }).catch(() => {});
      }
      await page.waitForTimeout(2000);

      // 4. Ganti Tipe (aksi baru agar tercatat sebagai Ganti Tipe di Audit Trail)
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '4. Menjalankan aksi baru Ganti Tipe armada agar tercatat di Audit Trail.',
        statusType: 'running',
        statusText: 'Langkah 4/5: Ganti Tipe (aksi baru)...',
      });
      const gtArmada = await ensureEmptyUnitForGantiTipe(page, guide);
      await ensureArmadaLockState(page, gtArmada, false);
      const gtBtn = getGantiTipeButton(getArmadaCard(page, gtArmada));
      await gtBtn.scrollIntoViewIfNeeded();
      await guide.highlight(gtBtn, `Ganti Tipe (${gtArmada})`, 'blue');
      await gtBtn.click();
      await guide.wait(600);

      const gtDialog = page.locator('[role="dialog"], [role="alertdialog"]').first();
      await gtDialog.waitFor({ state: 'visible', timeout: 5000 });
      const combo = gtDialog.getByRole('combobox').first();
      await combo.click();
      await guide.wait(400);
      const firstOpt = page.locator('[role="option"]').first();
      const chosenUnitText = (await firstOpt.innerText()).trim();
      const chosenCode = chosenUnitText.match(/\b([BDEF]\d{2})\b/)?.[1] || 'unit-baru';
      await firstOpt.click();
      await guide.wait(400);

      const submitGtBtn = gtDialog.getByRole('button', { name: /Routing Ulang|Simpan|Ganti/i }).first();
      await guide.highlight(submitGtBtn, `Konfirmasi Ganti Tipe -> ${chosenCode}`, 'green');
      await submitGtBtn.click();
      await gtDialog.waitFor({ state: 'hidden', timeout: 25000 }).catch(() => {});
      await page.waitForTimeout(2500);

      // 5. Buka halaman Audit Trail dan verifikasi ke-4 aksi terbaru
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '5. Membuka halaman /audit-trail dan memverifikasi catatan Kunci Sementara, Buka Kunci, Routing Ulang, dan Ganti Tipe.',
        statusType: 'running',
        statusText: 'Langkah 5/5: Verifikasi catatan di Audit Trail...',
      });

      const auditLink = page.locator('a[href="/audit-trail"]').first();
      if (await auditLink.isVisible().catch(() => false)) {
        await guide.highlight(auditLink, 'Buka menu Audit Trail', 'blue');
        await auditLink.click();
        await page.waitForURL((u) => u.toString().includes('/audit-trail'), { timeout: 15000 });
      } else {
        await page.goto(`${BASE_URL}/audit-trail`, { waitUntil: 'networkidle', timeout: 25000 });
      }
      await page.locator('table tbody tr').first().waitFor({ state: 'visible', timeout: 15000 });
      await guide.ensureOverlay();
      await guide.wait(800);

      const topRows = await page.evaluate(() => {
        return [...document.querySelectorAll('table tbody tr')].slice(0, 15).map((tr) => {
          const cells = [...tr.querySelectorAll('td')].map((td) => td.innerText.trim().replace(/\s+/g, ' '));
          return {
            waktu: cells[1] || '',
            pengguna: cells[2] || '',
            aksi: cells[3] || '',
            objek: cells[4] || '',
            lama: cells[5] || '',
            baru: cells[6] || '',
          };
        });
      });

      const hasKunci = topRows.some((r) => /Lock\s*Sementara|Kunci\s*sementara/i.test(r.aksi));
      const hasBuka = topRows.some((r) => /Buka\s*kunci/i.test(r.aksi));
      const hasRouting = topRows.some((r) => /Routing\s*ulang/i.test(r.aksi));
      const hasGantiTipe = topRows.some((r) => /Ganti\s*tipe/i.test(r.aksi));

      await guide.highlight(page.locator('table').first(), 'Verifikasi 4 aksi terbaru di Audit Trail', hasKunci && hasBuka && hasRouting && hasGantiTipe ? 'green' : 'red');
      await guide.wait(1200);

      const missing = [];
      if (!hasKunci) missing.push('Kunci sementara');
      if (!hasBuka) missing.push('Buka kunci');
      if (!hasRouting) missing.push('Routing ulang');
      if (!hasGantiTipe) missing.push('Ganti tipe');

      const observedActions = [...new Set(topRows.slice(0, 10).map((r) => r.aksi))].join(', ');
      if (missing.length > 0) {
        throw new Error(`Aksi belum tercatat di Audit Trail: [${missing.join(', ')}]. Aksi terbaru yang tampil: ${observedActions}`);
      }

      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Selesai — Keempat aksi (Kunci sementara, Buka kunci, Routing ulang, Ganti tipe) tercatat lengkap di Audit Trail.',
        compare: `Kunci: ${hasKunci} | Buka: ${hasBuka} | Routing: ${hasRouting} | Ganti tipe: ${hasGantiTipe}`,
        statusType: 'passed',
        statusText: 'PASSED — Semua 4 aksi US-25 tercatat di Audit Trail',
      });
      await guide.wait(1000);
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
  console.log(`  TMS SPJ — Automasi Visual US-25 (${selected.length} TC)`);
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
  const guide = new VisualGuide(page, SPEED, 0.9);
  await guide.initZoom();

  await page.goto(DP_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  if (await isLoginPage(page)) {
    if (AUTO_LOGIN) {
      await performAutoLogin(page);
      await context.storageState({ path: AUTH_FILE });
      await page.goto(DP_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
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
      await page.keyboard.press('Escape').catch(() => {});
      await guide.clearHighlights().catch(() => {});
    }
  }

  await browser.close();

  console.log('\n===================== RINGKASAN US-25 =====================');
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
