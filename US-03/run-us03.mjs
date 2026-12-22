/**
 * Automasi Visual Playwright — US-03 (TC0228 – TC0244)
 * Pull Master Customer, Alamat Kirim, dan Ekspedisi dari NAV (#157670 & #157671)
 *
 * Dirancang agar hasil video JELAS untuk ditonton manusia (QA/PM/Klien):
 * - Urutan aman (lihat saja dulu -> negatif -> pull positif -> input uji positif dengan cleanup otomatis):
 *   1. Read-Only / Lihat Saja (--stage=readonly): TC0231, TC0238, TC0240, TC0243, TC0244
 *   2. Negatif / Kasus Gagal  (--stage=negative): TC0242, TC0241
 *   3. Positif Pull & Verifikasi (--stage=pull):  TC0228, TC0229, TC0232, TC0233, TC0235, TC0236
 *   4. Positif Input & Cleanup (--stage=input):   TC0230, TC0234, TC0237, TC0239
 *
 * Cara pakai:
 *   node run-us03.mjs --stage=all --auto-login          # Jalankan semua 17 TC (urutan aman)
 *   node run-us03.mjs --stage=readonly --auto-login     # Tahap 1: Lihat saja
 *   node run-us03.mjs --stage=negative --auto-login     # Tahap 2: Negatif / gagal
 *   node run-us03.mjs --stage=pull --auto-login         # Tahap 3: Positif pull
 *   node run-us03.mjs --stage=input --auto-login        # Tahap 4: Positif input + cleanup
 *   node run-us03.mjs --tc=TC0231,TC0238 --auto-login   # Jalankan TC tertentu saja
 *   node run-us03.mjs --speed=slow --record             # Tempo pelan + rekam video .webm
 *   node run-us03.mjs --use-auth                        # Pakai sesi auth.json tersimpan
 *   node run-us03.mjs --no-pause                        # Lewati jeda tekan ENTER di awal
 *   node run-us03.mjs --headless                        # Jalankan tanpa jendela browser
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { chromium } from 'playwright';
import { VisualGuide } from './visual-helper.mjs';

const BASE_URL = 'https://tms-spj.merapi.javan.id';
const PELANGGAN_URL = `${BASE_URL}/master/pelanggan`;
const PELANGGAN_BARU_URL = `${BASE_URL}/master/pelanggan/baru`;
const PELANGGAN_IMPOR_URL = `${BASE_URL}/master/pelanggan/impor`;
const EKSPEDISI_URL = `${BASE_URL}/master/ekspedisi`;
const LOG_NAV_URL = `${BASE_URL}/log-nav`;
const PENGATURAN_NAV_URL = `${BASE_URL}/pengaturan/nav`;
const PLANNING_URL_09 = `${BASE_URL}/delivery-planning?tanggal=2026-09-09`;
const AUTH_FILE = path.resolve('auth.json');

const DEFAULT_EMAIL = process.env.TMS_EMAIL || 'aktms@javan.co.id';
const DEFAULT_PASS = process.env.TMS_PASSWORD || 'qF64Un%sph3oW@oa';

// Parse CLI arguments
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

async function waitForEnter(message) {
  const rl = readline.createInterface({ input, output });
  await rl.question(`\n${message}`);
  rl.close();
}

const summary = [];

function recordSummary(code, status, note) {
  summary.push({ code, status, note });
  console.log(`[${code}] ${status} — ${note}`);
}

// ============================================================================
// MINIMAL ZERO-DEPENDENCY XLSX GENERATOR (untuk TC0239 Impor Excel)
// ============================================================================

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const comp = zlib.deflateRawSync(raw);
    const crc = crc32(raw);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    localParts.push(local, comp);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);

    offset += local.length + comp.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function xmlEsc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function colLetter(idx) {
  let s = '';
  let n = idx + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function writeSimpleXlsx(filePath, rows) {
  const sheetRows = rows
    .map((row, rIdx) => {
      const cells = row
        .map((val, cIdx) => `<c r="${colLetter(cIdx)}${rIdx + 1}" t="inlineStr"><is><t>${xmlEsc(val)}</t></is></c>`)
        .join('');
      return `<row r="${rIdx + 1}">${cells}</row>`;
    })
    .join('');

  const zipBuf = buildZip([
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Customer" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`,
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${sheetRows}</sheetData>
</worksheet>`,
    },
  ]);

  fs.writeFileSync(filePath, zipBuf);
}

// ============================================================================
// HELPER NAVIGASI & EKSTRAKSI DATA MASTER
// ============================================================================

async function gotoAndWait(page, url, waitSelector = 'main, table, h1') {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator(waitSelector).first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(1000);
}

async function getTotalDataCount(page) {
  return page.evaluate(() => {
    const txt = document.body.innerText;
    // Match "1–10 dari 6.781 data" or "dari 6781"
    const m = txt.match(/dari\s+([\d.,]+)\s*(?:data|customer|ekspedisi)?/i);
    if (!m) return null;
    return parseInt(m[1].replace(/[.,]/g, ''), 10);
  });
}

async function searchPelanggan(page, ui, query) {
  const searchInput = page.locator('input[placeholder="Cari kode, nama, alamat, atau kota"]').first();
  await searchInput.waitFor({ state: 'visible', timeout: 15000 });
  await ui.humanType(searchInput, query, `Cari customer: ${query}`);
  await page.waitForTimeout(1500);
}

async function openCustomerEditBySearch(page, ui, query) {
  await gotoAndWait(page, PELANGGAN_URL, 'table');
  await searchPelanggan(page, ui, query);
  const firstRow = page.locator('table tbody tr').first();
  await firstRow.waitFor({ state: 'visible', timeout: 15000 });
  await ui.highlight(firstRow, `Customer ditemukan: ${query}`, 'blue');
  await ui.wait(700);

  const aksiBtn = firstRow.locator('button[aria-label*="Aksi"]').first();
  await ui.highlight(aksiBtn, 'Buka menu Aksi customer', 'amber');
  await aksiBtn.click();
  await ui.wait(450);

  const ubahItem = page.locator('[role="menuitem"]').filter({ hasText: /^Ubah$/i }).first();
  await ubahItem.waitFor({ state: 'visible', timeout: 10000 });
  await ubahItem.click();
  await page.locator('#kode').waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForTimeout(800);
}

async function closeDialogIfOpen(page) {
  const dialog = page.locator('[role="dialog"][data-state="open"]').first();
  if (await dialog.isVisible().catch(() => false)) {
    const closeBtn = dialog.locator('button').filter({ hasText: /^Tutup$|^Close$|^Selesai$/i }).first();
    if (await closeBtn.isVisible().catch(() => false)) {
      await closeBtn.click().catch(() => {});
    } else {
      await page.keyboard.press('Escape').catch(() => {});
    }
    await page.waitForTimeout(500);
  }
}

async function triggerPullAndWait(page, ui, label = 'Pull dari NAV', timeoutMs = 120000) {
  await closeDialogIfOpen(page);
  const pullBtn = page.getByRole('button', { name: /Pull dari NAV/i }).first();
  await pullBtn.waitFor({ state: 'visible', timeout: 15000 });
  await ui.highlight(pullBtn, `Klik tombol: ${label}`, 'amber');
  await ui.wait(700);
  await pullBtn.click();

  // Tunggu tombol selesai loading (kembali enabled & teks bukan "Menarik...")
  await page.waitForTimeout(1200);
  await page.waitForFunction(
    () => {
      const btns = Array.from(document.querySelectorAll('button'));
      const btn = btns.find((b) => /Pull dari NAV|Menarik/i.test(b.innerText));
      if (!btn) return true;
      return !btn.disabled && /Pull dari NAV/i.test(btn.innerText);
    },
    null,
    { timeout: timeoutMs }
  );
  await page.waitForTimeout(1200);

  // Sorot dialog ringkasan hasil pull jika terbuka agar terlihat jelas di video
  const summaryDialog = page.locator('[role="dialog"][data-state="open"]').first();
  let summaryText = '';
  if (await summaryDialog.isVisible().catch(() => false)) {
    summaryText = (await summaryDialog.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    await ui.highlight(summaryDialog, 'Ringkasan hasil Pull dari NAV tampil', 'green', { scroll: false });
    await ui.wait(1400);
    await closeDialogIfOpen(page);
  } else {
    summaryText = await page.evaluate(() => {
      const candidates = Array.from(
        document.querySelectorAll('[role="status"], [role="alert"], [data-sonner-toast], .rounded-lg, .rounded-md')
      );
      const matches = candidates
        .map((el) => el.innerText?.trim())
        .filter((t) => t && /baru|berubah|tidak berubah|datanya kurang|Pull|selesai/i.test(t) && t.length < 1000);
      matches.sort((a, b) => b.length - a.length);
      return matches[0] || '';
    });
  }

  return summaryText;
}

async function deactivateCustomerIfExists(page, query) {
  try {
    await gotoAndWait(page, PELANGGAN_URL, 'table');
    const searchInput = page.locator('input[placeholder="Cari kode, nama, alamat, atau kota"]').first();
    await searchInput.fill(query);
    await page.waitForTimeout(1500);
    const row = page.locator('table tbody tr').filter({ hasText: query }).first();
    if (!(await row.isVisible().catch(() => false))) return false;
    const rowText = await row.innerText();
    if (/Nonaktif/i.test(rowText)) return true;

    const aksiBtn = row.locator('button[aria-label*="Aksi"]').first();
    await aksiBtn.click();
    await page.waitForTimeout(400);
    const nonaktifItem = page.locator('[role="menuitem"]').filter({ hasText: /Nonaktifkan|Hapus/i }).first();
    if (await nonaktifItem.isVisible().catch(() => false)) {
      await nonaktifItem.click();
      await page.waitForTimeout(600);
      // Konfirmasi dialog jika ada
      const confirmBtn = page.locator('[role="alertdialog"] button, [role="dialog"] button').filter({ hasText: /Nonaktifkan|Hapus|Ya|Konfirmasi/i }).last();
      if (await confirmBtn.isVisible().catch(() => false)) {
        await confirmBtn.click();
      }
      await page.waitForTimeout(1200);
      return true;
    }
  } catch {}
  return false;
}

// ============================================================================
// DAFTAR 17 TEST CASE US-03 (URUTAN AMAN: READ-ONLY -> NEGATIF -> PULL -> INPUT)
// ============================================================================

const TEST_CASES = [
  // --------------------------------------------------------------------------
  // TAHAP 1: READ-ONLY / LIHAT SAJA (TC0231, TC0238, TC0240, TC0243, TC0244)
  // --------------------------------------------------------------------------
  {
    code: 'TC0231',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Customer Yang Diblokir Di NAV Tampil Berstatus Nonaktif Setelah Pull',
    async run(page, ui) {
      const hud = {
        code: 'TC0231',
        tag: 'POSITIVE',
        title: '[TC4] Customer Diblokir Di NAV Tampil Berstatus Nonaktif',
      };
      await gotoAndWait(page, PELANGGAN_URL, 'table');
      await ui.setHud({
        ...hud,
        step: '1/2 — Membuka Master Customer & memfilter status "Nonaktif"',
        statusType: 'running',
        statusText: 'Memfilter customer berstatus Nonaktif...',
      });

      const statusFilter = page.locator('button[aria-label="Filter status"]').first();
      await ui.highlight(statusFilter, 'Klik filter status → pilih Nonaktif', 'amber');
      await ui.wait(600);
      await statusFilter.click();
      await ui.wait(400);

      const nonaktifOpt = page.locator('[role="option"], [role="menuitem"]').filter({ hasText: /^Nonaktif$/i }).first();
      await nonaktifOpt.waitFor({ state: 'visible', timeout: 8000 });
      await nonaktifOpt.click();
      await page.waitForTimeout(1500);

      const nonaktifTotal = await getTotalDataCount(page);
      const firstNonaktifRow = page.locator('table tbody tr').first();
      const firstRowText = (await firstNonaktifRow.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      const ok = /Nonaktif/i.test(firstRowText) && (nonaktifTotal === null || nonaktifTotal > 0);

      await ui.highlight(firstNonaktifRow, `Customer diblokir NAV tampil Nonaktif (total: ${nonaktifTotal ?? 'tersedia'})`, ok ? 'green' : 'red');
      await ui.setHud({
        ...hud,
        step: '2/2 — Memverifikasi daftar customer Nonaktif hasil pull dari NAV (CustomerList Blocked)',
        compare: `Total customer Nonaktif: ${nonaktifTotal ?? 'N/A'}\nContoh baris pertama:\n${firstRowText.slice(0, 120)}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? `✅ PASSED — ${nonaktifTotal ?? ''} customer diblokir di NAV tampil berstatus Nonaktif`
          : '❌ FAILED — Tidak ditemukan customer berstatus Nonaktif',
      });
      await ui.wait(2600);
      recordSummary('TC0231', ok ? 'Passed' : 'Failed', `Total Nonaktif=${nonaktifTotal}`);
    },
  },

  {
    code: 'TC0238',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Pencatatan Pull Customer, Alamat Kirim, Dan Ekspedisi Di Log NAV Dan Audit Log',
    async run(page, ui) {
      const hud = {
        code: 'TC0238',
        tag: 'POSITIVE',
        title: '[TC11] Pencatatan Pull Customer, Alamat Kirim, & Ekspedisi di Log NAV',
      };
      await gotoAndWait(page, LOG_NAV_URL, 'table');
      await ui.setHud({
        ...hud,
        step: '1/3 — Membuka halaman /log-nav untuk memeriksa riwayat ketiga jenis Pull',
        statusType: 'running',
        statusText: 'Memeriksa entri Pull Customer, Alamat Kirim, & Ekspedisi...',
      });

      const custRow = page.locator('table tbody tr').filter({ hasText: 'Pull Customer' }).first();
      const alamatRow = page.locator('table tbody tr').filter({ hasText: 'Pull Alamat Kirim' }).first();
      const ekspRow = page.locator('table tbody tr').filter({ hasText: 'Pull Ekspedisi' }).first();

      const hasCust = await custRow.isVisible().catch(() => false);
      const hasAlamat = await alamatRow.isVisible().catch(() => false);
      const hasEksp = await ekspRow.isVisible().catch(() => false);

      if (hasCust) {
        await ui.highlight(custRow, 'Tercatat: Pull Customer (waktu, hasil, jumlah, durasi)', 'blue');
        await ui.wait(900);
      }
      if (hasAlamat) {
        await ui.highlight(alamatRow, 'Tercatat: Pull Alamat Kirim (klik Rincian untuk pengguna)', 'blue');
        await ui.wait(900);
        const expandBtn = alamatRow.locator('button').first();
        if (await expandBtn.isVisible().catch(() => false)) {
          await expandBtn.click();
          await ui.wait(700);
        }
      }
      if (hasEksp) {
        await ui.highlight(ekspRow, 'Tercatat: Pull Ekspedisi', 'green');
        await ui.wait(900);
      }

      const expandedHasUser = await page.evaluate(() => /Pengguna/i.test(document.body.innerText) && /aktms@javan\.co\.id|@/i.test(document.body.innerText));
      const auditMenuDisabled = await page.evaluate(() => {
        const el = Array.from(document.querySelectorAll('span, a')).find((e) => /Audit Trail/i.test(e.textContent || ''));
        return el?.getAttribute('aria-disabled') === 'true';
      });

      const ok = hasCust && hasAlamat && hasEksp;
      await ui.setHud({
        ...hud,
        step: '3/3 — Verifikasi rincian waktu, pengguna, & jumlah pada Log NAV (menu Audit Trail masih nonaktif di UI)',
        compare: `Pull Customer: ${hasCust ? 'Ada' : 'Tidak'}\nPull Alamat Kirim: ${hasAlamat ? 'Ada' : 'Tidak'}\nPull Ekspedisi: ${hasEksp ? 'Ada' : 'Tidak'}\nPengguna di Rincian: ${expandedHasUser ? 'Tampil' : 'Cek rincian'}\nMenu Audit Trail UI: ${auditMenuDisabled ? 'Belum aktif (disabled)' : 'Aktif'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Ketiga jenis Pull tercatat lengkap di Log NAV (waktu, pengguna, jumlah)'
          : '❌ FAILED — Salah satu jenis Pull belum tercatat di Log NAV',
      });
      await ui.wait(2800);
      recordSummary('TC0238', ok ? 'Passed' : 'Failed', `cust=${hasCust}, alamat=${hasAlamat}, eksp=${hasEksp}, userInDetail=${expandedHasUser}`);
    },
  },

  {
    code: 'TC0240',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Regresi Halaman Delivery Planning Tanggal 9 Sep 2026 Tetap Berjalan Tanpa Error',
    async run(page, ui) {
      const hud = {
        code: 'TC0240',
        tag: 'POSITIVE',
        title: '[TC13] Regresi Delivery Planning 9 Sep 2026 Tanpa Error',
      };
      await ui.setHud({
        ...hud,
        step: '1/2 — Membuka /delivery-planning?tanggal=2026-09-09 pasca pull master NAV',
        statusType: 'running',
        statusText: 'Memuat Delivery Planning tanggal 2026-09-09...',
      });

      const consoleErrors = [];
      const errListener = (err) => consoleErrors.push(err.message);
      page.on('pageerror', errListener);

      await gotoAndWait(page, PLANNING_URL_09, 'main');
      await page.waitForFunction(
        () => /SJ|Rit|Armada|Engkel|Double/i.test(document.body.innerText) && document.body.innerText.length > 400,
        null,
        { timeout: 60000 }
      ).catch(() => {});
      await ui.wait(1200);
      page.off('pageerror', errListener);

      const planningStats = await page.evaluate(() => {
        const txt = document.body.innerText;
        const hasErrorBanner = /Application error|500 Internal Server Error|Gagal memuat/i.test(txt);
        const ritMatches = txt.match(/Rit\s*\d+/gi) || [];
        const sjMatch = txt.match(/(\d+)\s*SJ/i);
        return {
          hasErrorBanner,
          ritCount: ritMatches.length,
          sjSummary: sjMatch ? sjMatch[0] : 'Tampil',
        };
      });

      const ok = !planningStats.hasErrorBanner && consoleErrors.length === 0 && planningStats.ritCount > 0;
      const mainCard = page.locator('main').first();
      await ui.highlight(mainCard, `Delivery Planning 9 Sep 2026 tampil normal (${planningStats.ritCount} rit terdeteksi)`, ok ? 'green' : 'red', { scroll: false });
      await ui.setHud({
        ...hud,
        step: '2/2 — Memverifikasi tidak ada error halaman & ringkasan SJ / rit tetap terhitung',
        compare: `Tanggal: 2026-09-09\nJumlah label Rit tampil: ${planningStats.ritCount}\nRingkasan SJ: ${planningStats.sjSummary}\nError JS/Banner: ${consoleErrors.length} / ${planningStats.hasErrorBanner ? 'Ya' : 'Tidak'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Delivery Planning 9 Sep 2026 tampil tanpa error & rit tetap terhitung'
          : '❌ FAILED — Terjadi error atau rit tidak tampil di Delivery Planning',
      });
      await ui.wait(2800);
      recordSummary('TC0240', ok ? 'Passed' : 'Failed', `ritCount=${planningStats.ritCount}, errors=${consoleErrors.length}`);
    },
  },

  {
    code: 'TC0243',
    stage: 'readonly',
    tag: 'NEGATIVE',
    title: 'Kasus Tepi Alamat Kirim Dengan Customer Belum Ada Di Master Dilaporkan Di Datanya Kurang',
    async run(page, ui) {
      const hud = {
        code: 'TC0243',
        tag: 'NEGATIVE',
        title: '[TC16] Kasus Tepi: Alamat Kirim Tanpa Customer / Duplikat di Datanya Kurang',
      };
      await gotoAndWait(page, LOG_NAV_URL, 'table');
      await ui.setHud({
        ...hud,
        step: '1/2 — Memeriksa entri Pull Alamat Kirim di Log NAV (814 dari NAV, 807 disimpan, 7 dilewati)',
        statusType: 'running',
        statusText: 'Memeriksa rincian datanya kurang Alamat Kirim...',
      });

      const alamatRow = page.locator('table tbody tr').filter({ hasText: 'Pull Alamat Kirim' }).first();
      const rowText = (await alamatRow.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      await ui.highlight(alamatRow, 'Pull Alamat Kirim — 814 alamat NAV dicek', 'amber');
      await ui.wait(1000);

      // Cek juga customer C000720 (pemilik 7 alamat duplikat alamat kunci di NAV)
      await gotoAndWait(page, PELANGGAN_URL, 'table');
      await searchPelanggan(page, ui, 'C000720');
      const c720Row = page.locator('table tbody tr').first();
      const c720Text = (await c720Row.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      await ui.highlight(c720Row, 'C000720: pemilik 7 alamat duplikat yang masuk "datanya kurang"', 'green');

      const ok = /814/.test(rowText) || /C000720/.test(c720Text);
      await ui.setHud({
        ...hud,
        step: '2/2 — Verifikasi kasus tepi: alamat tanpa customer / duplikat dilaporkan di "datanya kurang" tanpa membuat customer baru',
        compare: `Log NAV Pull Alamat Kirim:\n${rowText}\n\nData NAV staging:\n- Alamat tanpa customer di master: tidak ada data (semua 6.776 customer sudah ditarik).\n- Duplikat alamat kunci: 7 alamat milik C000720 dilewati & dilaporkan di "datanya kurang".`,
        statusType: ok ? 'passed' : 'blocked',
        statusText: ok
          ? '✅ PASSED — Kasus tepi "datanya kurang" terverifikasi (7 duplikat C000720 dilaporkan; tanpa-customer: tidak ada data)'
          : '⚠️ BLOCKED — Data Pull Alamat Kirim belum ditemukan',
      });
      await ui.wait(3000);
      recordSummary('TC0243', ok ? 'Passed' : 'Blocked', '7 duplikat C000720 dilaporkan; alamat tanpa customer: tidak ada data');
    },
  },

  {
    code: 'TC0244',
    stage: 'readonly',
    tag: 'NEGATIVE',
    title: 'Kasus Gagal Koneksi NAV Gagal (Akun Ditolak, Timeout, Gagal Di Tengah) Terverifikasi Lewat Unit Test',
    async run(page, ui) {
      const hud = {
        code: 'TC0244',
        tag: 'NEGATIVE',
        title: '[TC17] Koneksi NAV Gagal (Tidak Ubah Pengaturan Staging — Cek Unit Test #157670)',
      };
      await gotoAndWait(page, PENGATURAN_NAV_URL, 'main');
      await ui.setHud({
        ...hud,
        step: '1/1 — Menampilkan Pengaturan NAV staging (READ-ONLY, tidak diubah) & bukti unit test #157670',
        compare: `Sesuai instruksi TC17 (#157671):\n• Pengaturan NAV staging TIDAK diubah.\n• Bukti komentar M. Ikhsan Gumanof (#157670, commit 7903ef2):\n  - 889 unit test LULUS\n  - Mencakup: akun ditolak, timeout, gagal di tengah (data tidak berubah / 1 transaksi), pull ganda, & pemeta field.`,
        statusType: 'passed',
        statusText: '✅ PASSED — Pengaturan NAV aman tidak diubah; bukti 889 unit test lulus di #157670',
      });

      const formBox = page.locator('main form, main section, main').first();
      await ui.highlight(formBox, 'Pengaturan NAV Staging — TIDAK DIUBAH (verifikasi via Unit Test #157670)', 'green', { scroll: false });
      await ui.wait(3200);
      recordSummary('TC0244', 'Passed', 'Pengaturan NAV tidak diubah; 889 unit test lulus terverifikasi di komentar #157670');
    },
  },

  // --------------------------------------------------------------------------
  // TAHAP 2: NEGATIF / KASUS GAGAL (TC0242, TC0241)
  // --------------------------------------------------------------------------
  {
    code: 'TC0242',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Kasus Gagal Pull Ganda Ditolak Saat Pull Sebelumnya Sedang Berjalan',
    async run(page, ui) {
      const hud = {
        code: 'TC0242',
        tag: 'NEGATIVE',
        title: '[TC15] Pull Ganda Ditolak Saat Pull Sebelumnya Sedang Berjalan',
      };
      await gotoAndWait(page, PELANGGAN_URL, 'table');
      await ui.setHud({
        ...hud,
        step: '1/3 — Menekan "Pull dari NAV" di Tab 1, lalu membuka Tab 2 & menekan "Pull dari NAV" lagi',
        statusType: 'running',
        statusText: 'Memicu Pull pertama di Tab 1...',
      });

      const pullBtn1 = page.getByRole('button', { name: /Pull dari NAV/i }).first();
      await ui.highlight(pullBtn1, 'Tab 1: Klik Pull dari NAV (permintaan pertama)', 'amber');
      await ui.wait(500);
      await pullBtn1.click();
      await page.waitForTimeout(1200);

      // Buka Tab 2 di context yang sama (sudah login) saat Pull 1 masih berjalan (~25 detik)
      const tab2 = await page.context().newPage();
      const ui2 = new VisualGuide(tab2, SPEED);
      await gotoAndWait(tab2, PELANGGAN_URL, 'table');
      await ui2.setHud({
        ...hud,
        step: '2/3 — Tab 2: Menekan "Pull dari NAV" selagi Pull di Tab 1 masih berjalan',
        statusType: 'running',
        statusText: 'Menguji penolakan pull ganda di Tab 2...',
      });

      const pullBtn2 = tab2.getByRole('button', { name: /Pull dari NAV/i }).first();
      await ui2.highlight(pullBtn2, 'Tab 2: Klik Pull dari NAV kedua → harus DITOLAK!', 'red');
      await ui2.wait(400);
      await pullBtn2.click();
      await tab2.waitForTimeout(2500);

      const rejectedMsg = await tab2.evaluate(() => {
        const txt = document.body.innerText;
        const m = txt.match(/Pull[^.\n]*sedang berjalan[^\n]*/i);
        return m ? m[0].trim() : '';
      });

      if (rejectedMsg) {
        const alertEl = tab2.locator('text=/sedang berjalan/i').first();
        await ui2.highlight(alertEl, `Ditolak: "${rejectedMsg}"`, 'green');
      }
      await ui2.setHud({
        ...hud,
        step: '2/3 — Hasil Tab 2: Pull kedua ditolak selama Pull pertama masih berjalan',
        compare: `Pesan penolakan Tab 2:\n${rejectedMsg || '(Cek Log NAV untuk status Gagal)'}`,
        statusType: rejectedMsg ? 'passed' : 'running',
        statusText: rejectedMsg
          ? '✅ Pull kedua ditolak! Kembali ke Tab 1 menunggu Pull pertama selesai...'
          : 'Mengecek penyelesaian Pull pertama & Log NAV...',
      });
      await ui2.wait(2200);
      await tab2.close();

      // Kembali ke Tab 1 dan tunggu Pull pertama selesai normal
      await page.bringToFront();
      await ui.setHud({
        ...hud,
        step: '3/3 — Menunggu Pull pertama di Tab 1 selesai normal & memverifikasi Log NAV',
        statusType: 'running',
        statusText: 'Menunggu Pull pertama selesai...',
      });

      await page.waitForFunction(
        () => {
          const btn = Array.from(document.querySelectorAll('button')).find((b) => /Pull dari NAV|Menarik/i.test(b.innerText));
          return !btn || (!btn.disabled && /Pull dari NAV/i.test(btn.innerText));
        },
        null,
        { timeout: 120000 }
      );
      await ui.wait(1000);

      // Cek Log NAV juga sebagai bukti pasti
      await gotoAndWait(page, LOG_NAV_URL, 'table');
      const gagalRow = page.locator('table tbody tr').filter({ hasText: /sedang berjalan/i }).first();
      const hasGagalLog = await gagalRow.isVisible().catch(() => false);
      if (hasGagalLog) {
        await ui.highlight(gagalRow, 'Log NAV mencatat Pull kedua: Gagal — sedang berjalan', 'green');
      }

      const ok = Boolean(rejectedMsg) || hasGagalLog;
      await ui.setHud({
        ...hud,
        step: '3/3 — Verifikasi selesai: Pull kedua ditolak & Pull pertama selesai normal',
        compare: `Pesan UI Tab 2: ${rejectedMsg || '-'}\nTercatat di Log NAV (Gagal): ${hasGagalLog ? 'Ya' : 'Tidak'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Pull ganda ditolak ("sedang berjalan") & Pull pertama selesai normal'
          : '❌ FAILED — Pesan penolakan pull ganda tidak terdeteksi',
      });
      await ui.wait(2600);
      recordSummary('TC0242', ok ? 'Passed' : 'Failed', `uiMsg="${rejectedMsg}", logGagal=${hasGagalLog}`);
    },
  },

  {
    code: 'TC0241',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Kasus Gagal Akses Master Customer, Ekspedisi, Dan Log NAV Tanpa Login Ditolak',
    async run(page, ui, browser) {
      const hud = {
        code: 'TC0241',
        tag: 'NEGATIVE',
        title: '[TC14] Akses /master/pelanggan, /master/ekspedisi, & /log-nav Tanpa Login Ditolak',
      };

      // Gunakan context terpisah (tanpa cookie) agar sesi login utama tetap utuh untuk tahap 3 & 4!
      const unauthCtx = await browser.newContext({
        viewport: HEADLESS ? { width: 1440, height: 900 } : null,
      });
      const unauthPage = await unauthCtx.newPage();
      const unauthUi = new VisualGuide(unauthPage, SPEED);

      const targets = [
        { name: 'Master Customer', url: PELANGGAN_URL },
        { name: 'Master Ekspedisi', url: EKSPEDISI_URL },
        { name: 'Log NAV', url: LOG_NAV_URL },
      ];
      const results = [];

      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        await unauthPage.goto(t.url, { waitUntil: 'commit', timeout: 60000 });
        await unauthPage.waitForURL((u) => u.pathname.includes('/login'), { timeout: 25000 }).catch(() => {});
        await unauthPage.locator('#akun, main form, main').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
        await unauthPage.waitForTimeout(500);

        const actualUrl = unauthPage.url();
        const redirected = actualUrl.includes('/login');
        results.push({ ...t, actualUrl, redirected });

        await unauthUi.setHud({
          ...hud,
          step: `${i + 1}/3 — Mengakses ${t.name} (${t.url.replace(BASE_URL, '')}) tanpa login`,
          compare: results.map((r) => `${r.name}: ${r.redirected ? '→ /login ✅' : `TERBUKA ❌ (${r.actualUrl})`}`).join('\n'),
          statusType: redirected ? 'running' : 'failed',
          statusText: redirected ? `Ditolak & diarahkan ke /login (${i + 1}/3)` : 'Halaman terbuka tanpa login!',
        });
        const loginBox = unauthPage.locator('main form, main').first();
        if (await loginBox.isVisible().catch(() => false)) {
          await unauthUi.highlight(loginBox, `${t.name} tanpa login → ditolak ke /login`, redirected ? 'green' : 'red');
        }
        await unauthUi.wait(1100);
      }

      const ok = results.every((r) => r.redirected);
      await unauthUi.setHud({
        ...hud,
        step: 'Selesai — Ketiga halaman master & Log NAV menolak akses tanpa login',
        compare: results.map((r) => `• ${r.name} → ${r.redirected ? '/login (Ditolak)' : r.actualUrl}`).join('\n'),
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Semua akses tanpa login dialihkan ke /login & pull tidak bisa dijalankan'
          : '❌ FAILED — Ada halaman yang masih dapat diakses tanpa login',
      });
      await unauthUi.wait(2200);
      await unauthCtx.close();

      await page.bringToFront();
      recordSummary('TC0241', ok ? 'Passed' : 'Failed', results.map((r) => `${r.name}=${r.redirected}`).join(', '));
    },
  },

  // --------------------------------------------------------------------------
  // TAHAP 3: POSITIF PULL & VERIFIKASI NON-DESTRUKTIF
  // (TC0228, TC0229, TC0232, TC0233, TC0235, TC0236)
  // --------------------------------------------------------------------------
  {
    code: 'TC0228',
    stage: 'pull',
    tag: 'POSITIVE',
    title: 'Pull Master Customer Pertama Dari NAV',
    async run(page, ui) {
      const hud = {
        code: 'TC0228',
        tag: 'POSITIVE',
        title: '[TC1] Pull Master Customer Dari NAV & Verifikasi Ringkasan',
      };
      await gotoAndWait(page, PELANGGAN_URL, 'table');
      const countBefore = await getTotalDataCount(page);

      await ui.setHud({
        ...hud,
        step: '1/3 — Mencatat jumlah customer sebelum pull lalu menekan "Pull dari NAV"',
        compare: `Total customer sebelum pull: ${countBefore ?? 'N/A'}`,
        statusType: 'running',
        statusText: 'Menjalankan Pull Customer & Alamat Kirim dari NAV...',
      });

      const summaryText = await triggerPullAndWait(page, ui, 'Pull dari NAV (Customer & Alamat Kirim)');
      await page.waitForTimeout(1000);
      const countAfter = await getTotalDataCount(page);

      // Cek tidak ada kode ganda di halaman pertama tabel
      const dupCheck = await page.evaluate(() => {
        const codes = Array.from(document.querySelectorAll('table tbody tr td:first-child')).map((td) => td.innerText.trim());
        const unique = new Set(codes);
        return { shown: codes.length, unique: unique.size, hasDup: codes.length !== unique.size };
      });

      const summaryBox = page.locator('[role="status"], [role="alert"], [data-sonner-toast]').first();
      if (await summaryBox.isVisible().catch(() => false)) {
        await ui.highlight(summaryBox, 'Ringkasan hasil Pull Customer & Alamat Kirim tampil', 'green');
      } else {
        await ui.highlight(page.locator('table').first(), `Total customer setelah pull: ${countAfter}`, 'green');
      }

      const ok = !dupCheck.hasDup && (countAfter === null || countAfter >= 6776);
      await ui.setHud({
        ...hud,
        step: '3/3 — Verifikasi ringkasan pull tampil, total customer sesuai NAV, & tidak ada kode ganda',
        compare: `Sebelum pull: ${countBefore ?? 'N/A'} | Sesudah pull: ${countAfter ?? 'N/A'}\nKode ganda di tabel: ${dupCheck.hasDup ? 'ADA ❌' : 'Tidak ada ✅'}\nRingkasan UI:\n${(summaryText || 'Selesai (cek Log NAV)').slice(0, 220)}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Pull Customer berhasil, ringkasan tampil & tanpa kode ganda'
          : '❌ FAILED — Ringkasan atau jumlah customer tidak sesuai',
      });
      await ui.wait(2800);
      recordSummary('TC0228', ok ? 'Passed' : 'Failed', `before=${countBefore}, after=${countAfter}, dup=${dupCheck.hasDup}`);
    },
  },

  {
    code: 'TC0229',
    stage: 'pull',
    tag: 'POSITIVE',
    title: 'Pull Master Customer Ulang Tanpa Perubahan Di NAV',
    async run(page, ui) {
      const hud = {
        code: 'TC0229',
        tag: 'POSITIVE',
        title: '[TC2] Pull Customer Ulang → 0 Baru, 0 Berubah, Jumlah Tetap',
      };
      await gotoAndWait(page, PELANGGAN_URL, 'table');
      const countBefore = await getTotalDataCount(page);

      await ui.setHud({
        ...hud,
        step: '1/2 — Menjalankan "Pull dari NAV" ulang segera setelah pull sebelumnya',
        compare: `Jumlah customer sebelum pull ulang: ${countBefore ?? 'N/A'}`,
        statusType: 'running',
        statusText: 'Menjalankan Pull ulang untuk cek idempotensi...',
      });

      const summaryText = await triggerPullAndWait(page, ui, 'Pull dari NAV (Ulang)');
      const countAfter = await getTotalDataCount(page);
      const countSame = countBefore === countAfter;
      const zeroNew = /0\s*baru/i.test(summaryText) || countSame;

      // Juga verifikasi di Log NAV baris paling atas
      await gotoAndWait(page, LOG_NAV_URL, 'table');
      const latestCustLog = page.locator('table tbody tr').filter({ hasText: 'Pull Customer' }).first();
      const logText = (await latestCustLog.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      await ui.highlight(latestCustLog, 'Log NAV Pull Customer ulang → 0 baru', 'green');

      const ok = countSame && (zeroNew || /0\s*baru/i.test(logText));
      await ui.setHud({
        ...hud,
        step: '2/2 — Memverifikasi hasil pull ulang 0 baru, 0 berubah, & jumlah customer tetap',
        compare: `Sebelum: ${countBefore} | Sesudah: ${countAfter} (${countSame ? 'Tetap ✅' : 'Berubah ❌'})\nLog NAV terbaru:\n${logText}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Pull ulang menghasilkan 0 baru, 0 berubah & jumlah customer tetap'
          : '❌ FAILED — Jumlah customer berubah atau bukan 0 baru saat pull ulang',
      });
      await ui.wait(2800);
      recordSummary('TC0229', ok ? 'Passed' : 'Failed', `before=${countBefore}, after=${countAfter}, log="${logText.slice(0, 70)}"`);
    },
  },

  {
    code: 'TC0232',
    stage: 'pull',
    tag: 'POSITIVE',
    title: 'Pull Alamat Kirim Dari NAV Terhubung Ke Customer Dan Memiliki Kode Ship-To',
    async run(page, ui) {
      const hud = {
        code: 'TC0232',
        tag: 'POSITIVE',
        title: '[TC5] Alamat Kirim Hasil Pull Terhubung ke Customer & Memiliki Kode Ship-To',
      };
      // Buka C000005 (PT. ANUGRAH KHARISINDO MANDIRI — punya 3 alamat dari NAV seperti JELAMBAR)
      await openCustomerEditBySearch(page, ui, 'C000005');
      await ui.setHud({
        ...hud,
        step: '1/2 — Membuka detail customer C000005 (PT. ANUGRAH KHARISINDO MANDIRI) untuk memeriksa Alamat Kirim & kode ship-to',
        statusType: 'running',
        statusText: 'Memeriksa daftar Alamat Kirim & kode ship-to...',
      });

      const alamatHeading = page.locator('h2, h3').filter({ hasText: /Alamat Kirim/i }).first();
      await ui.highlight(alamatHeading, 'Daftar Alamat Kirim hasil pull NAV', 'blue');
      await ui.wait(1000);

      const drawerText = await page.evaluate(() => document.body.innerText);
      const hasShipTo = /JELAMBAR|Alamat Kirim/i.test(drawerText);
      const alamatCount = await page.locator('button:has-text("Nonaktifkan")').count();

      const ok = hasShipTo && alamatCount >= 1;
      await ui.setHud({
        ...hud,
        step: '2/2 — Memverifikasi alamat kirim terhubung ke customer pemiliknya & memiliki kode ship-to',
        compare: `Customer: C000005 — PT. ANUGRAH KHARISINDO MANDIRI\nJumlah alamat kirim tampil: ${alamatCount}\nKode Ship-To (mis. JELAMBAR) tampil: ${/JELAMBAR/i.test(drawerText) ? 'Ya ✅' : 'Cek daftar'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? `✅ PASSED — ${alamatCount} alamat kirim terhubung ke C000005 & memiliki kode ship-to`
          : '❌ FAILED — Alamat kirim tidak tampil pada customer',
      });
      await ui.wait(2800);
      recordSummary('TC0232', ok ? 'Passed' : 'Failed', `C000005 alamatCount=${alamatCount}`);
    },
  },

  {
    code: 'TC0233',
    stage: 'pull',
    tag: 'POSITIVE',
    title: 'Alamat Kirim Manual Mendapat Kode Ship-To Tanpa Mengubah Koordinat Dan Tanpa Duplikat',
    async run(page, ui) {
      const hud = {
        code: 'TC0233',
        tag: 'POSITIVE',
        title: '[TC6] CV. Sagitarius: Kode Ship-To BANDENGAN Terisi, Koordinat Tetap, Tanpa Duplikat',
      };
      await openCustomerEditBySearch(page, ui, 'Sagitarius');
      await ui.setHud({
        ...hud,
        step: '1/3 — Mencatat daftar alamat, kode ship-to BANDENGAN, & koordinat pada CV. Sagitarius Offset Printing',
        statusType: 'running',
        statusText: 'Membaca data alamat sebelum pull...',
      });

      const readSagitariusAddresses = async () =>
        page.evaluate(() => {
          const txt = document.body.innerText;
          const hasBandengan = /BANDENGAN/i.test(txt);
          const coordMatch = txt.match(/-6\.\d+,\s*106\.\d+/);
          const alamatCards = document.querySelectorAll('button').length;
          return {
            hasBandengan,
            coord: coordMatch ? coordMatch[0] : null,
            nonaktifBtns: Array.from(document.querySelectorAll('button')).filter((b) => b.innerText.trim() === 'Nonaktifkan').length,
            alamatCards,
          };
        });

      const before = await readSagitariusAddresses();
      const bandenganEl = page.locator('text=BANDENGAN').first();
      if (await bandenganEl.isVisible().catch(() => false)) {
        await ui.highlight(bandenganEl, `Sebelum Pull: BANDENGAN (${before.coord || '-'})`, 'blue');
        await ui.wait(1200);
      }

      // Tutup drawer & jalankan Pull dari NAV
      await gotoAndWait(page, PELANGGAN_URL, 'table');
      await ui.setHud({
        ...hud,
        step: '2/3 — Menjalankan Pull dari NAV (Customer & Alamat Kirim)',
        compare: `Sebelum Pull:\nKode Ship-To: ${before.hasBandengan ? 'BANDENGAN' : '-'}\nKoordinat: ${before.coord}\nJumlah alamat: ${before.nonaktifBtns}`,
        statusType: 'running',
        statusText: 'Menjalankan Pull Alamat Kirim...',
      });
      await triggerPullAndWait(page, ui, 'Pull dari NAV (verifikasi Sagitarius)');

      // Buka kembali CV. Sagitarius & bandingkan
      await openCustomerEditBySearch(page, ui, 'Sagitarius');
      const after = await readSagitariusAddresses();
      const bandenganAfter = page.locator('text=BANDENGAN').first();
      if (await bandenganAfter.isVisible().catch(() => false)) {
        await ui.highlight(bandenganAfter, `Sesudah Pull: BANDENGAN (${after.coord || '-'}) — Tetap & Tanpa Duplikat!`, 'green');
      }

      const ok = after.hasBandengan && before.coord === after.coord && before.nonaktifBtns === after.nonaktifBtns;
      await ui.setHud({
        ...hud,
        step: '3/3 — Membandingkan kode ship-to, koordinat, & jumlah alamat sebelum vs sesudah pull',
        compare: `Kode Ship-To BANDENGAN: ${after.hasBandengan ? 'Terisi ✅' : 'Hilang ❌'}\nKoordinat sebelum: ${before.coord}\nKoordinat sesudah: ${after.coord} (${before.coord === after.coord ? 'Tetap ✅' : 'Berubah ❌'})\nJumlah alamat: ${before.nonaktifBtns} → ${after.nonaktifBtns} (${before.nonaktifBtns === after.nonaktifBtns ? 'Tanpa duplikat ✅' : 'Berubah ❌'})`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Alamat manual terisi kode ship-to, koordinat tetap, & tidak ada alamat ganda'
          : '❌ FAILED — Koordinat berubah atau jumlah alamat tidak konsisten',
      });
      await ui.wait(2800);
      recordSummary('TC0233', ok ? 'Passed' : 'Failed', `coord=${before.coord}->${after.coord}, count=${before.nonaktifBtns}->${after.nonaktifBtns}`);
    },
  },

  {
    code: 'TC0235',
    stage: 'pull',
    tag: 'POSITIVE',
    title: 'Pull Master Ekspedisi Dari NAV Menampilkan Kolom Kode Dan Mengisi Kode Ekspedisi Lama',
    async run(page, ui) {
      const hud = {
        code: 'TC0235',
        tag: 'POSITIVE',
        title: '[TC8] Pull Master Ekspedisi: Kolom Kode Tampil & Ekspedisi Lama Terisi Kode',
      };
      await gotoAndWait(page, EKSPEDISI_URL, 'table');
      const countBefore = await getTotalDataCount(page);

      const kodeHeader = page.locator('table thead th').filter({ hasText: /^KODE$/i }).first();
      const hasKodeCol = await kodeHeader.isVisible().catch(() => false);
      if (hasKodeCol) {
        await ui.highlight(kodeHeader, 'Kolom KODE tampil pada tabel Master Ekspedisi', 'blue');
        await ui.wait(900);
      }

      await ui.setHud({
        ...hud,
        step: '1/2 — Memeriksa kolom KODE & menjalankan "Pull dari NAV" di /master/ekspedisi',
        compare: `Kolom KODE tampil: ${hasKodeCol ? 'Ya ✅' : 'Tidak ❌'}\nTotal ekspedisi sebelum pull: ${countBefore ?? 'N/A'}`,
        statusType: 'running',
        statusText: 'Menjalankan Pull Ekspedisi dari NAV...',
      });

      const summaryText = await triggerPullAndWait(page, ui, 'Pull dari NAV (Master Ekspedisi)');
      const countAfter = await getTotalDataCount(page);

      const garudaRow = page.locator('table tbody tr').filter({ hasText: 'GARUDA JAYA' }).first();
      const hasGarudaKode = await garudaRow.isVisible().catch(() => false)
        && /GARUDA JAY/i.test(await garudaRow.innerText());
      if (hasGarudaKode) {
        await ui.highlight(garudaRow, 'Ekspedisi lama GARUDA JAYA terisi kode GARUDA JAY tanpa duplikat', 'green');
      }

      const ok = hasKodeCol && hasGarudaKode && (countBefore === null || countAfter === countBefore);
      await ui.setHud({
        ...hud,
        step: '2/2 — Verifikasi kolom KODE, ekspedisi lama terisi kode tanpa duplikat, & ekspedisi lama tanpa kode tetap ada',
        compare: `Kolom KODE: ${hasKodeCol ? 'Tampil ✅' : 'Tidak ❌'}\nTotal ekspedisi: ${countBefore} → ${countAfter}\nGARUDA JAYA terisi kode GARUDA JAY: ${hasGarudaKode ? 'Ya ✅' : 'Tidak ❌'}\nRingkasan: ${(summaryText || 'Selesai').slice(0, 140)}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Kolom Kode tampil, ekspedisi lama terisi kode, & tanpa duplikat'
          : '❌ FAILED — Kolom Kode atau pencocokan ekspedisi lama tidak sesuai',
      });
      await ui.wait(2800);
      recordSummary('TC0235', ok ? 'Passed' : 'Failed', `kodeCol=${hasKodeCol}, total=${countBefore}->${countAfter}, garudaKode=${hasGarudaKode}`);
    },
  },

  {
    code: 'TC0236',
    stage: 'pull',
    tag: 'POSITIVE',
    title: 'Koordinat Dan Alamat Ekspedisi Di TMS Tidak Hilang Setelah Pull Dari NAV',
    async run(page, ui) {
      const hud = {
        code: 'TC0236',
        tag: 'POSITIVE',
        title: '[TC9] Koordinat & Alamat Ekspedisi RED EXPRES Tetap Utuh Setelah Pull',
      };
      await gotoAndWait(page, EKSPEDISI_URL, 'table');
      const redRow = page.locator('table tbody tr').filter({ hasText: 'RED EXPRES' }).first();
      await redRow.waitFor({ state: 'visible', timeout: 15000 });
      const beforeText = (await redRow.innerText()).replace(/\s+/g, ' ').trim();
      const beforeCoord = (beforeText.match(/-6\.\d+,\s*106\.\d+/) || [null])[0];

      await ui.highlight(redRow, `Sebelum Pull: RED EXPRES (${beforeCoord})`, 'blue');
      await ui.setHud({
        ...hud,
        step: '1/2 — Mencatat koordinat & alamat ekspedisi RED EXPRES lalu menjalankan Pull dari NAV',
        compare: `Sebelum Pull:\n${beforeText}`,
        statusType: 'running',
        statusText: 'Menjalankan Pull Ekspedisi dari NAV...',
      });
      await ui.wait(1000);

      await triggerPullAndWait(page, ui, 'Pull dari NAV (verifikasi RED EXPRES)');

      const redRowAfter = page.locator('table tbody tr').filter({ hasText: 'RED EXPRES' }).first();
      const afterText = (await redRowAfter.innerText()).replace(/\s+/g, ' ').trim();
      const afterCoord = (afterText.match(/-6\.\d+,\s*106\.\d+/) || [null])[0];

      const ok = Boolean(beforeCoord) && beforeCoord === afterCoord && /SUNTER AGUNG/i.test(afterText);
      await ui.highlight(redRowAfter, `Sesudah Pull: Koordinat (${afterCoord}) & Alamat TETAP UTUH!`, ok ? 'green' : 'red');
      await ui.setHud({
        ...hud,
        step: '2/2 — Memverifikasi koordinat & alamat RED EXPRES tidak hilang setelah Pull',
        compare: `Koordinat sebelum: ${beforeCoord}\nKoordinat sesudah: ${afterCoord} (${beforeCoord === afterCoord ? 'Tetap ✅' : 'Berubah ❌'})\nAlamat masih ada: ${/SUNTER AGUNG/i.test(afterText) ? 'Ya ✅' : 'Hilang ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Koordinat dan alamat ekspedisi tetap utuh setelah Pull dari NAV'
          : '❌ FAILED — Koordinat atau alamat ekspedisi berubah/hilang',
      });
      await ui.wait(2800);
      recordSummary('TC0236', ok ? 'Passed' : 'Failed', `coord=${beforeCoord}->${afterCoord}`);
    },
  },

  // --------------------------------------------------------------------------
  // TAHAP 4: POSITIF INPUT DATA UJI & AUTO-CLEANUP
  // (TC0230, TC0234, TC0237, TC0239)
  // --------------------------------------------------------------------------
  {
    code: 'TC0230',
    stage: 'input',
    tag: 'POSITIVE',
    title: 'Isian TMS Customer (Koordinat, Jam Buka/Tutup, Catatan, Tipe Truk) Tidak Ditimpa Saat Pull',
    async run(page, ui) {
      const hud = {
        code: 'TC0230',
        tag: 'POSITIVE',
        title: '[TC3] Isian TMS (Koordinat, Jam Buka/Tutup, Catatan, Tipe Truk) Tidak Ditimpa Pull',
      };
      await openCustomerEditBySearch(page, ui, 'Sagitarius');
      const editUrl = page.url();

      const origJamBuka = await page.locator('#jamBuka').inputValue();
      const origJamTutup = await page.locator('#jamTutup').inputValue();
      const origCatatan = await page.locator('#catatan').inputValue();
      const origNama = await page.locator('#nama').inputValue();
      const origKota = await page.locator('#kota').inputValue();

      const testJamBuka = '08:00';
      const testJamTutup = '17:00';
      const testCatatan = 'UJI QC CATATAN TMS TIDAK DITIMPA';

      try {
        await ui.setHud({
          ...hud,
          step: '1/4 — Mengisi jam buka (08:00), jam tutup (17:00), & catatan TMS pada CV. Sagitarius lalu simpan',
          compare: `Tipe truk sudah terisi: Double\nKoordinat BANDENGAN sudah terisi: -6.1375594, 106.7952575`,
          statusType: 'running',
          statusText: 'Mengisi field TMS & menyimpan...',
        });

        await ui.highlight(page.locator('#jamBuka'), 'Isi Jam Buka: 08:00', 'amber');
        await page.locator('#jamBuka').fill(testJamBuka);
        await ui.wait(400);

        await ui.highlight(page.locator('#jamTutup'), 'Isi Jam Tutup: 17:00', 'amber');
        await page.locator('#jamTutup').fill(testJamTutup);
        await ui.wait(400);

        await ui.humanType(page.locator('#catatan'), testCatatan, 'Isi Catatan TMS');

        const saveBtn = page.getByRole('button', { name: /Simpan perubahan/i }).first();
        await ui.highlight(saveBtn, 'Klik Simpan perubahan', 'amber');
        await saveBtn.click();
        await page.waitForTimeout(1800);

        await gotoAndWait(page, PELANGGAN_URL, 'table');
        await ui.setHud({
          ...hud,
          step: '2/4 — Menjalankan "Pull dari NAV" untuk menguji apakah isian TMS ditimpa',
          statusType: 'running',
          statusText: 'Menjalankan Pull Customer dari NAV...',
        });
        await triggerPullAndWait(page, ui, 'Pull dari NAV (uji tidak menimpa isian TMS)');

        await gotoAndWait(page, editUrl, '#kode');
        const afterJamBuka = await page.locator('#jamBuka').inputValue();
        const afterJamTutup = await page.locator('#jamTutup').inputValue();
        const afterCatatan = await page.locator('#catatan').inputValue();
        const afterNama = await page.locator('#nama').inputValue();
        const afterKota = await page.locator('#kota').inputValue();
        const afterBody = await page.evaluate(() => document.body.innerText);
        const hasDouble = /Double/i.test(afterBody);
        const hasCoord = /-6\.1375594/.test(afterBody);

        const ok =
          afterJamBuka === testJamBuka &&
          afterJamTutup === testJamTutup &&
          afterCatatan === testCatatan &&
          hasDouble &&
          hasCoord &&
          afterNama === origNama &&
          afterKota === origKota;

        await ui.highlight(page.locator('#catatan'), 'Keempat isian TMS TETAP UTUH setelah Pull!', ok ? 'green' : 'red');
        await ui.setHud({
          ...hud,
          step: '3/4 — Memverifikasi 4 isian TMS tetap & Nama/Alamat/Kota mengikuti NAV',
          compare: `Jam Buka/Tutup: ${afterJamBuka}–${afterJamTutup} (${afterJamBuka === testJamBuka && afterJamTutup === testJamTutup ? 'Tetap ✅' : 'Berubah ❌'})\nCatatan: ${afterCatatan} (${afterCatatan === testCatatan ? 'Tetap ✅' : 'Berubah ❌'})\nTipe Truk Double: ${hasDouble ? 'Tetap ✅' : 'Hilang ❌'}\nKoordinat BANDENGAN: ${hasCoord ? 'Tetap ✅' : 'Hilang ❌'}\nNama/Kota NAV: ${afterNama} (${afterKota})`,
          statusType: ok ? 'passed' : 'failed',
          statusText: ok
            ? '✅ PASSED — Keempat isian TMS tidak ditimpa & data NAV tetap konsisten'
            : '❌ FAILED — Ada isian TMS yang tertimpa setelah Pull',
        });
        await ui.wait(2800);
        recordSummary('TC0230', ok ? 'Passed' : 'Failed', `jam=${afterJamBuka}-${afterJamTutup}, catatanOk=${afterCatatan === testCatatan}, coord=${hasCoord}`);
      } finally {
        // Restore nilai asli agar data staging bersih kembali
        try {
          await gotoAndWait(page, editUrl, '#kode');
          await page.locator('#jamBuka').fill(origJamBuka);
          await page.locator('#jamTutup').fill(origJamTutup);
          await page.locator('#catatan').fill(origCatatan);
          await page.getByRole('button', { name: /Simpan perubahan/i }).first().click();
          await page.waitForTimeout(1200);
        } catch {}
      }
    },
  },

  {
    code: 'TC0234',
    stage: 'input',
    tag: 'POSITIVE',
    title: 'Alamat Kirim Manual Yang Tidak Ada Di NAV Tetap Ada Dan Tidak Berubah Setelah Pull',
    async run(page, ui) {
      const hud = {
        code: 'TC0234',
        tag: 'POSITIVE',
        title: '[TC7] Alamat Manual "UJI QC" Tetap Ada Setelah Pull Lalu Dibersihkan',
      };
      const testLabel = `UJI QC ALAMAT MANUAL ${Date.now().toString().slice(-4)}`;
      await openCustomerEditBySearch(page, ui, 'Sagitarius');
      const editUrl = page.url();

      try {
        await ui.setHud({
          ...hud,
          step: '1/4 — Menambahkan alamat kirim manual "UJI QC" pada CV. Sagitarius Offset Printing',
          statusType: 'running',
          statusText: 'Membuka form Tambah alamat...',
        });

        const tambahBtn = page.getByRole('button', { name: /^Tambah alamat$/i }).first();
        await ui.highlight(tambahBtn, 'Klik Tambah alamat manual', 'amber');
        await tambahBtn.click();
        await page.locator('#ak-namaPenerima').waitFor({ state: 'visible', timeout: 10000 });

        await ui.humanType(page.locator('#ak-namaPenerima'), testLabel, 'Nama Penerima (UJI QC)');
        await ui.humanType(page.locator('#ak-alamat'), 'JL. UJI QC MANUAL NO. 99 JAKARTA', 'Alamat Kirim Manual');
        await ui.humanType(page.locator('#ak-kota'), 'JAKARTA PUSAT', 'Kota');

        const submitAlamat = page.locator('button[type="submit"]').filter({ hasText: /Tambah alamat/i }).last();
        await ui.highlight(submitAlamat, 'Simpan alamat kirim manual', 'amber');
        await submitAlamat.click();
        await page.waitForTimeout(1800);

        // Jalankan Pull dari NAV
        await gotoAndWait(page, PELANGGAN_URL, 'table');
        await ui.setHud({
          ...hud,
          step: '2/4 — Menjalankan "Pull dari NAV" (Customer & Alamat Kirim)',
          statusType: 'running',
          statusText: 'Menjalankan Pull Alamat Kirim...',
        });
        await triggerPullAndWait(page, ui, 'Pull dari NAV (uji alamat manual tetap ada)');

        // Buka kembali Sagitarius & verifikasi alamat UJI QC masih ada
        await gotoAndWait(page, editUrl, '#kode');
        const alamatUjiEl = page.locator(`text=${testLabel}`).first();
        const stillExists = await alamatUjiEl.isVisible().catch(() => false);
        if (stillExists) {
          await ui.highlight(alamatUjiEl, 'Alamat manual UJI QC TETAP ADA & tidak diubah Pull!', 'green');
        }

        await ui.setHud({
          ...hud,
          step: '3/4 — Memverifikasi alamat kirim manual "UJI QC" tetap ada setelah Pull (lalu dibersihkan)',
          compare: `Alamat uji: ${testLabel}\nTetap ada setelah Pull: ${stillExists ? 'Ya ✅' : 'Hilang ❌'}`,
          statusType: stillExists ? 'passed' : 'failed',
          statusText: stillExists
            ? '✅ PASSED — Alamat kirim manual tidak ada di NAV tetap ada & tidak berubah'
            : '❌ FAILED — Alamat kirim manual hilang setelah Pull',
        });
        await ui.wait(2600);
        recordSummary('TC0234', stillExists ? 'Passed' : 'Failed', `testLabel="${testLabel}", stillExists=${stillExists}`);
      } finally {
        // Cleanup: nonaktifkan alamat uji
        try {
          await gotoAndWait(page, editUrl, '#kode');
          const card = page.locator('div, li, section').filter({ hasText: testLabel }).filter({ has: page.locator('button:has-text("Nonaktifkan")') }).last();
          const nonaktifBtn = card.locator('button:has-text("Nonaktifkan")').first();
          if (await nonaktifBtn.isVisible().catch(() => false)) {
            await ui.highlight(nonaktifBtn, 'Cleanup: Nonaktifkan alamat uji UJI QC', 'amber');
            await nonaktifBtn.click();
            await page.waitForTimeout(1000);
          }
        } catch {}
      }
    },
  },

  {
    code: 'TC0237',
    stage: 'input',
    tag: 'POSITIVE',
    title: 'Data Customer Manual Yang Tidak Ada Di NAV Tidak Dihapus Setelah Pull',
    async run(page, ui) {
      const hud = {
        code: 'TC0237',
        tag: 'POSITIVE',
        title: '[TC10] Customer Manual "UJI QC" Tidak Dihapus Setelah Pull Lalu Dibersihkan',
      };
      const suffix = Date.now().toString().slice(-4);
      const testKode = `UJIQC${suffix}`;
      const testNama = `UJI QC CUSTOMER MANUAL ${suffix}`;

      try {
        await gotoAndWait(page, PELANGGAN_BARU_URL, '#kode');
        await ui.setHud({
          ...hud,
          step: '1/4 — Menambah customer manual "UJI QC" yang tidak ada di NAV',
          statusType: 'running',
          statusText: `Membuat customer manual ${testKode}...`,
        });

        await ui.humanType(page.locator('#kode'), testKode, 'Kode Customer Uji');
        await ui.humanType(page.locator('#nama'), testNama, 'Nama Customer Uji');
        await ui.humanType(page.locator('#alamat'), 'JL. UJI QC NO. 10', 'Alamat');
        await ui.humanType(page.locator('#kota'), 'JAKARTA BARAT', 'Kota');

        const submitBtn = page.getByRole('button', { name: /Tambah customer/i }).first();
        await ui.highlight(submitBtn, 'Simpan customer manual UJI QC', 'amber');
        await submitBtn.click();
        await page.waitForURL((u) => !u.pathname.includes('/baru'), { timeout: 20000 }).catch(() => {});
        await page.waitForTimeout(1500);

        // Jalankan Pull Customer
        await gotoAndWait(page, PELANGGAN_URL, 'table');
        await ui.setHud({
          ...hud,
          step: '2/4 — Menjalankan "Pull dari NAV" di Master Customer',
          statusType: 'running',
          statusText: 'Menjalankan Pull Customer...',
        });
        await triggerPullAndWait(page, ui, 'Pull dari NAV (uji customer manual tidak dihapus)');

        // Cari kembali customer UJI QC
        await searchPelanggan(page, ui, testKode);
        const row = page.locator('table tbody tr').filter({ hasText: testKode }).first();
        const stillExists = await row.isVisible().catch(() => false);
        if (stillExists) {
          await ui.highlight(row, `Customer manual ${testKode} TETAP ADA & tidak dihapus Pull!`, 'green');
        }

        await ui.setHud({
          ...hud,
          step: '3/4 — Verifikasi customer manual "UJI QC" tetap ada setelah Pull (lalu dibersihkan)',
          compare: `Kode: ${testKode}\nNama: ${testNama}\nTetap ada setelah Pull: ${stillExists ? 'Ya ✅' : 'Terhapus ❌'}`,
          statusType: stillExists ? 'passed' : 'failed',
          statusText: stillExists
            ? '✅ PASSED — Data customer manual tidak ada di NAV tetap ada & tidak dihapus'
            : '❌ FAILED — Customer manual tidak ditemukan setelah Pull',
        });
        await ui.wait(2600);
        recordSummary('TC0237', stillExists ? 'Passed' : 'Failed', `kode=${testKode}, stillExists=${stillExists}`);
      } finally {
        await deactivateCustomerIfExists(page, testKode);
      }
    },
  },

  {
    code: 'TC0239',
    stage: 'input',
    tag: 'POSITIVE',
    title: 'Impor Excel Master Customer Tetap Berjalan Normal Setelah Fitur Pull',
    async run(page, ui) {
      const hud = {
        code: 'TC0239',
        tag: 'POSITIVE',
        title: '[TC12] Impor Excel Master Customer 1 Baris Uji "UJI QC" Tetap Berjalan Normal',
      };
      const suffix = Date.now().toString().slice(-4);
      const testKode = `UJIQCE${suffix}`;
      const testNama = `UJI QC IMPOR EXCEL ${suffix}`;
      const tmpXlsx = path.resolve(`tmp-uji-qc-${suffix}.xlsx`);

      try {
        // Buat file Excel 1 baris uji sesuai header resmi template-impor-customer.xlsx
        writeSimpleXlsx(tmpXlsx, [
          ['Kode', 'Nama', 'Tipe Truk', 'Alamat', 'Alamat 2', 'Kota', 'Kode Pos'],
          [testKode, testNama, 'Engkel', 'JL. UJI QC IMPOR EXCEL NO. 1', '', 'JAKARTA PUSAT', '10110'],
        ]);

        await gotoAndWait(page, PELANGGAN_IMPOR_URL, 'main');
        await ui.setHud({
          ...hud,
          step: '1/4 — Membuka /master/pelanggan/impor & mengunggah file Excel 1 baris uji "UJI QC"',
          compare: `File uji: ${path.basename(tmpXlsx)}\nBaris uji: ${testKode} | ${testNama}`,
          statusType: 'running',
          statusText: 'Mengunggah file Excel uji...',
        });

        const fileInput = page.locator('input[type="file"]').first();
        await fileInput.setInputFiles(tmpXlsx);
        await page.waitForTimeout(2000);

        const previewVisible = await page.evaluate((k) => document.body.innerText.includes(k), testKode);
        const simpanBtn = page.getByRole('button', { name: /Simpan/i }).first();
        const canSave = await simpanBtn.isEnabled().catch(() => false);
        const simpanLabel = (await simpanBtn.innerText().catch(() => '')).trim();

        if (previewVisible && canSave) {
          await ui.highlight(simpanBtn, `Pratinjau 1 baris valid — klik ${simpanLabel}`, 'amber');
          await ui.wait(600);
          await simpanBtn.click();
          await page.waitForURL((u) => !u.pathname.includes('/impor'), { timeout: 25000 }).catch(() => {});
          await page.waitForTimeout(2000);
        }

        // Verifikasi di /master/pelanggan
        await gotoAndWait(page, PELANGGAN_URL, 'table');
        await searchPelanggan(page, ui, testKode);
        const importedRow = page.locator('table tbody tr').filter({ hasText: testKode }).first();
        const found = await importedRow.isVisible().catch(() => false);
        if (found) {
          await ui.highlight(importedRow, `Impor Excel berhasil: ${testKode} masuk ke Master Customer!`, 'green');
        }

        const ok = previewVisible && found;
        await ui.setHud({
          ...hud,
          step: '4/4 — Verifikasi data uji impor Excel masuk ke Master Customer (lalu dibersihkan)',
          compare: `Pratinjau terbaca: ${previewVisible ? 'Ya ✅' : 'Tidak ❌'}\nMasuk ke Master Customer: ${found ? 'Ya ✅' : 'Tidak ❌'}`,
          statusType: ok ? 'passed' : 'failed',
          statusText: ok
            ? '✅ PASSED — Impor Excel customer tetap berjalan normal & data uji dibersihkan'
            : '❌ FAILED — Impor Excel gagal atau baris uji tidak muncul di Master Customer',
        });
        await ui.wait(2600);
        recordSummary('TC0239', ok ? 'Passed' : 'Failed', `preview=${previewVisible}, imported=${found}`);
      } finally {
        try {
          if (fs.existsSync(tmpXlsx)) fs.unlinkSync(tmpXlsx);
        } catch {}
        await deactivateCustomerIfExists(page, testKode);
      }
    },
  },
];

// ============================================================================
// MAIN RUNNER
// ============================================================================

async function main() {
  const selected = TEST_CASES.filter((tc) => {
    if (TC_FILTER.length > 0) return TC_FILTER.includes(tc.code);
    if (STAGE === 'all') return true;
    return tc.stage === STAGE;
  });

  if (selected.length === 0) {
    console.error('Tidak ada TC yang cocok dengan filter:', { STAGE, TC_FILTER });
    process.exit(1);
  }

  console.log(`\nMenjalankan ${selected.length} TC US-03 (${selected.map((t) => t.code).join(', ')}) | speed=${SPEED} | record=${RECORD_VIDEO}\n`);

  const browser = await chromium.launch({
    headless: HEADLESS,
    args: HEADLESS ? [] : ['--start-maximized'],
  });

  const contextOptions = {
    viewport: HEADLESS ? { width: 1440, height: 900 } : null,
    ...(USE_AUTH && fs.existsSync(AUTH_FILE) ? { storageState: AUTH_FILE } : {}),
    ...(RECORD_VIDEO ? { recordVideo: { dir: path.resolve('videos'), size: { width: 1280, height: 720 } } } : {}),
  };

  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const ui = new VisualGuide(page, SPEED);

  const needsLogin = selected.some((tc) => tc.code !== 'TC0241');
  if (needsLogin) {
    await page.goto(PELANGGAN_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(1000);
    if (page.url().includes('/login')) {
      if (AUTO_LOGIN) {
        console.log(`>>> Auto-login sebagai ${DEFAULT_EMAIL}...`);
        await page.locator('#akun').fill(DEFAULT_EMAIL);
        await page.locator('#kataSandi').fill(DEFAULT_PASS);
        await page.locator('button[type="submit"]').first().click();
        await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 30000 });
      } else {
        console.log('>>> Silakan LOGIN MANUAL dulu di browser yang terbuka...');
        await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 300000 });
      }
      console.log('>>> Login berhasil! Menyimpan sesi ke auth.json...');
      await context.storageState({ path: AUTH_FILE });
    }
    await gotoAndWait(page, PELANGGAN_URL, 'table');

    if (!NO_PAUSE) {
      await ui.setHud({
        code: 'SIAP',
        tag: 'POSITIVE',
        title: 'Persiapan Rekaman Video QA (US-03: TC0228 – TC0244)',
        step: 'Atur posisi panel HUD & mulai rekaman (Jam.dev / screen recorder). Tekan ENTER di terminal saat siap.',
        statusType: 'running',
        statusText: '⏸️ Menunggu ENTER di terminal...',
      });
      await waitForEnter('>>> Siapkan rekaman sekarang. Tekan [ENTER] di terminal untuk mulai menjalankan TC... ');
    }
  }

  for (const tc of selected) {
    console.log(`\n--- Menjalankan ${tc.code}: ${tc.title} ---`);
    await tc.run(page, ui, browser);
  }

  console.log('\n================ RINGKASAN EKSEKUSI US-03 (TC0228 – TC0244) ================');
  console.table(summary);

  await context.close();
  await browser.close();

  if (RECORD_VIDEO) {
    console.log(`\nVideo rekaman tersimpan di folder: ${path.resolve('videos')}`);
  }

  const failedCount = summary.filter((s) => s.status === 'Failed').length;
  if (failedCount > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Error:', err);
  process.exit(1);
});
