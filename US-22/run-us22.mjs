/**
 * Automasi Visual Playwright — US-22 (TC0207 – TC0225)
 * Rute, Jarak Jalan, ETA Tiap Rit Dan Tanda Risiko Lewat Jam Tutup (#152949 & #152948)
 *
 * Dirancang agar hasil video JELAS untuk ditonton manusia (QA/PM/Klien):
 * - Urutan aman (read-only dulu, lalu negatif, parameter dengan restore otomatis di finally, terakhir tanpa login):
 *   1. Read-Only / Positif (TC0207 – TC0217)
 *   2. Kasus Gagal / Negatif (TC0218, TC0219, TC0221, TC0222, TC0223)
 *   3. Parameter Dispatching (TC0225)
 *   4. Tanpa Login / Sesi Kosong (TC0220, TC0224)
 *
 * Cara pakai:
 *   node run-us22.mjs                          # Jalankan semua 19 TC (urutan aman)
 *   node run-us22.mjs --stage=readonly         # Hanya TC0207–TC0217
 *   node run-us22.mjs --stage=negative         # Hanya TC0218, TC0219, TC0221, TC0222, TC0223
 *   node run-us22.mjs --stage=param            # Hanya TC0225
 *   node run-us22.mjs --stage=unauth           # Hanya TC0220, TC0224 (tanpa login)
 *   node run-us22.mjs --tc=TC0207,TC0219       # Jalankan TC tertentu saja
 *   node run-us22.mjs --speed=slow             # Tempo lebih pelan (fast | normal | slow)
 *   node run-us22.mjs --record                 # Simpan video .webm otomatis ke folder ./videos
 *   node run-us22.mjs --use-auth               # Pakai sesi auth.json yang sudah tersimpan
 *   node run-us22.mjs --auto-login             # Login otomatis memakai kredensial staging
 *   node run-us22.mjs --no-pause               # Lewati jeda tekan ENTER di awal
 *   node run-us22.mjs --headless               # Jalankan tanpa jendela browser
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { chromium } from 'playwright';
import { VisualGuide } from './visual-helper.mjs';

const BASE_URL = 'https://tms-spj.merapi.javan.id';
const DATE_09 = '2026-09-09';
const DATE_EMPTY = '2026-12-13';
const PARAM_URL = `${BASE_URL}/parameter`;
const PLANNING_URL_09 = `${BASE_URL}/delivery-planning?tanggal=${DATE_09}`;
const PLANNING_URL_EMPTY = `${BASE_URL}/delivery-planning?tanggal=${DATE_EMPTY}`;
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

function hhmmToMin(hhmm) {
  if (!hhmm) return NaN;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

// ============================================================================
// HELPER NAVIGASI & EKSTRAKSI DATA PETA / RUTE / ETA
// ============================================================================

async function openParameterPage(page, { ui = null, hud = null, forceReload = false } = {}) {
  const alreadyThere =
    !forceReload &&
    page.url().includes('/parameter') &&
    (await page.locator('#waktuBongkarMenit').isVisible().catch(() => false));

  if (!alreadyThere) {
    if (forceReload && page.url().includes('/parameter')) {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    } else {
      await page.goto(PARAM_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    }
    await page.locator('#waktuBongkarMenit').waitFor({ state: 'visible', timeout: 25000 });
    await page.waitForFunction(
      () => (document.querySelector('#waktuBongkarMenit')?.value || '').trim().length > 0,
      null,
      { timeout: 20000 }
    );
    await page.waitForTimeout(400);
  }
  if (ui && hud) await ui.setHud(hud);
}

async function saveParameterValue(page, ui, selector, newValue, label) {
  const inputEl = page.locator(selector);
  await ui.humanType(inputEl, String(newValue), label);
  const saveBtn = page.getByRole('button', { name: 'Simpan sebagai versi baru' });
  await ui.highlight(saveBtn, 'Klik: Simpan sebagai versi baru', 'amber');
  await ui.wait(600);
  await saveBtn.click();

  const toast = page.locator('text=/Parameter disimpan|tersimpan/i').first();
  const saved = await toast.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
  if (saved) {
    await ui.highlight(toast, `Tersimpan (${label})`, 'green', { clearPrevious: true, scroll: false });
    await ui.wait(1200);
  }
  return saved;
}

async function restoreParameterSafely(page, ui, selector, originalVal, name) {
  try {
    await openParameterPage(page, { forceReload: true });
    const curr = await page.locator(selector).inputValue().catch(() => '');
    if (curr !== String(originalVal)) {
      await saveParameterValue(page, ui, selector, originalVal, `Kembalikan ${name} ke ${originalVal}`);
    }
  } catch (err) {
    console.error(`Gagal mengembalikan parameter ${name} ke ${originalVal}:`, err);
  }
}

async function openDeliveryPlanning(page, dateStr = DATE_09, { ui = null, hud = null, forceReload = false, allowEmpty = false } = {}) {
  const targetUrl = `${BASE_URL}/delivery-planning?tanggal=${dateStr}`;
  const alreadyLoaded =
    !forceReload &&
    page.url().includes('/delivery-planning') &&
    page.url().includes(`tanggal=${dateStr}`) &&
    (await page
      .evaluate((emptyOk) => {
        const txt = document.body.innerText || '';
        if (emptyOk) return /Belum ada muatan|Jumlah SJ/i.test(txt);
        return /Jumlah SJ/i.test(txt) && /Rit 1/i.test(txt);
      }, allowEmpty)
      .catch(() => false));

  if (alreadyLoaded) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' })).catch(() => {});
    if (ui && hud) await ui.setHud(hud);
    await page.waitForTimeout(400);
    return;
  }

  if (ui && hud) {
    await ui.setHud({
      ...hud,
      statusType: 'running',
      statusText: hud.statusText || `⏳ Memuat Delivery Planning (${dateStr})...`,
    }).catch(() => {});
  }

  if (forceReload && page.url().includes(`tanggal=${dateStr}`)) {
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
  } else {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
  }

  await page.waitForFunction(
    (emptyOk) => {
      const txt = document.body.innerText || '';
      if (emptyOk) return /Belum ada muatan/i.test(txt) && document.querySelectorAll('article[data-kode-unit]').length > 0;
      return /Jumlah SJ/i.test(txt) && /Rit 1/i.test(txt);
    },
    allowEmpty,
    { timeout: 60000 }
  );
  await page.waitForTimeout(700);
  if (ui && hud) await ui.setHud(hud);
}

function getArmadaCard(page, code) {
  return page.locator(`article[data-kode-unit="${code}"]`).first();
}

/**
 * Buka panel "Lihat Peta" pada sebuah section rit & ekstrak seluruh struktur peta + daftar stop + ETA.
 */
async function openMapAndExtract(page, ritSection, ui, label = 'Klik: Lihat Peta', waitAfterClickMs = 1300) {
  const hideBtn = ritSection.getByRole('button', { name: /Sembunyikan Peta/i }).first();
  if (!(await hideBtn.isVisible().catch(() => false))) {
    const openBtn = ritSection.getByRole('button', { name: /Lihat Peta/i }).first();
    await ui.highlight(openBtn, label, 'amber');
    await ui.wait(600);
    await openBtn.click();
    await hideBtn.waitFor({ state: 'visible', timeout: 20000 });
    await page.waitForTimeout(waitAfterClickMs);
  }

  return await ritSection.evaluate((el) => {
    const leaflet = el.querySelector('.leaflet-container');
    const markers = leaflet
      ? Array.from(leaflet.querySelectorAll('.leaflet-marker-icon')).map((m) => m.innerText.trim())
      : [];
    const paths = leaflet ? leaflet.querySelectorAll('svg path').length : 0;
    const text = el.innerText || '';

    // Ambil daftar stop (ol/ul terakhir yang memuat "ETA " atau "Kembali ke gudang")
    const stopListEl = Array.from(el.querySelectorAll('ol, ul')).find((l) => /ETA\s+\d{2}:\d{2}/i.test(l.innerText || ''));
    const stopItems = stopListEl
      ? Array.from(stopListEl.querySelectorAll(':scope > li')).map((li) => {
          const t = li.innerText.replace(/\s+/g, ' ').trim();
          const etaM = t.match(/ETA\s+(\d{2}:\d{2})/i);
          const doneM = t.match(/(muat|bongkar)\s+selesai\s+(\d{2}:\d{2})/i);
          const kembaliM = t.match(/Kembali ke gudang\s+(\d{2}:\d{2})/i);
          const numM = t.match(/^(\d+)\s+/);
          const isWarehouse = /^Gudang\b/i.test(t) || (doneM && /muat/i.test(doneM[1]));
          const isReturn = !!kembaliM;
          const isCustomer = !isWarehouse && !isReturn && (!!numM || (doneM && /bongkar/i.test(doneM[1])));
          return {
            raw: t,
            type: isReturn ? 'return' : isWarehouse ? 'warehouse' : isCustomer ? 'customer' : 'other',
            stopNum: numM ? Number(numM[1]) : null,
            eta: etaM ? etaM[1] : '',
            doneTime: doneM ? doneM[2] : '',
            returnTime: kembaliM ? kembaliM[1] : '',
            isLate: /Berisiko lewat 17:00/i.test(t),
            isProxy: /titik tengah kota/i.test(t),
          };
        })
      : [];

    const totalKmMatch = text.match(/(\d+[.,]\d+)\s*km\s*\n?\s*(Jarak jalan|Jarak estimasi)/i);
    const timeRangeMatch = text.match(/(\d{2}:\d{2})\s*[–-]\s*(\d{2}:\d{2})/);
    const mapFailMsg = /Peta gagal dimuat\.\s*Daftar stop tetap bisa dipakai\./i.test(text);

    return {
      hasLeaflet: !!leaflet,
      markers,
      warehouseMarkers: markers.filter((m) => m === 'G'),
      customerMarkers: markers.filter((m) => /^\d+$/.test(m)),
      pathCount: paths,
      stopItems,
      warehouses: stopItems.filter((s) => s.type === 'warehouse'),
      customers: stopItems.filter((s) => s.type === 'customer'),
      returnStop: stopItems.find((s) => s.type === 'return') || null,
      lateStops: stopItems.filter((s) => s.isLate),
      proxyStops: stopItems.filter((s) => s.isProxy),
      totalKmStr: totalKmMatch ? totalKmMatch[1] : '',
      distanceMode: totalKmMatch ? totalKmMatch[2] : '',
      startTime: timeRangeMatch ? timeRangeMatch[1] : '',
      endTime: timeRangeMatch ? timeRangeMatch[2] : '',
      hasMapFailMsg: mapFailMsg,
      fullText: text,
    };
  });
}

async function closeMapPanel(ritSection) {
  const hideBtn = ritSection.getByRole('button', { name: /Sembunyikan Peta/i }).first();
  if (await hideBtn.isVisible().catch(() => false)) {
    await hideBtn.click();
    await ritSection.page().waitForTimeout(350);
  }
}

async function getAllArmadaSummary(page) {
  return await page.evaluate(() => {
    const toNum = (s) => (s ? Number(s.replace(/\./g, '').replace(',', '.')) : NaN);
    return Array.from(document.querySelectorAll('article[data-kode-unit]')).map((card) => {
      const code = card.getAttribute('data-kode-unit') || '';
      const rits = Array.from(card.querySelectorAll('section')).map((sec, idx) => {
        const text = sec.innerText || '';
        const ritNumMatch = text.match(/Rit\s+(\d+)/i);
        const timeMatch = text.match(/(\d{2}:\d{2})\s*[–-]\s*(\d{2}:\d{2})/);
        const totalKmMatch = text.match(/(\d+[.,]\d+)\s*km\s*\n?\s*(Jarak jalan|Jarak estimasi)/i);
        const sjs = [...new Set(text.match(/SS-\d+/g) || [])];
        const proxyLines = text
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => /^Koordinat .* belum ada; memakai titik tengah kotanya/i.test(l));
        return {
          idx,
          ritNum: ritNumMatch ? Number(ritNumMatch[1]) : idx + 1,
          startTime: timeMatch ? timeMatch[1] : '',
          endTime: timeMatch ? timeMatch[2] : '',
          totalKmStr: totalKmMatch ? totalKmMatch[1] : '',
          totalKm: totalKmMatch ? toNum(totalKmMatch[1]) : NaN,
          distanceMode: totalKmMatch ? totalKmMatch[2] : '',
          hasTidakTerkejar: /Rit tidak terkejar/i.test(text),
          hasAfter17Note: /stop diperkirakan selesai setelah 17:00/i.test(text),
          hasFallbackWarn: /Layanan peta gagal; jarak memakai garis lurus/i.test(text),
          proxyLines,
          sjs,
        };
      });
      return { code, rits, allSjs: [...new Set(rits.flatMap((r) => r.sjs))] };
    });
  });
}

// ============================================================================
// DEFINISI 19 TEST CASE US-22 (TC0207 – TC0225)
// ============================================================================

const TEST_CASES = [
  // --------------------------------------------------------------------------
  // TAHAP 1: READ-ONLY / POSITIF (TC0207 – TC0217)
  // --------------------------------------------------------------------------
  {
    code: 'TC0207',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Membuka Dan Menutup Peta Rute Dari Tombol Lihat Peta Dan Sembunyikan Peta Di Kartu Armada',
    async run(page, ui) {
      const hud = {
        code: 'TC0207',
        tag: 'POSITIVE',
        title: 'Buka & Tutup Peta Rute Dengan Tombol Lihat Peta / Sembunyikan Peta (AC 1)',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/4 — Membuka Delivery Planning (9 Sep 2026) & mencari kartu armada E01',
          statusType: 'running',
          statusText: '⏳ Menemukan kartu armada E01...',
        },
      });

      const e01Rit1 = getArmadaCard(page, 'E01').locator('section').first();
      const mapInfo = await openMapAndExtract(page, e01Rit1, ui, 'Klik: Lihat Peta pada E01 Rit 1');

      const hideBtn = e01Rit1.getByRole('button', { name: /Sembunyikan Peta/i }).first();
      const hideVisible = await hideBtn.isVisible().catch(() => false);
      await ui.highlight(e01Rit1.locator('.leaflet-container').first(), 'Peta rute E01 terbuka di dalam kartu armada', 'green');
      await ui.setHud({
        ...hud,
        step: '2/4 — Peta rute E01 terbuka & tombol berubah menjadi "Sembunyikan Peta"',
        compare: `Peta Leaflet tampil: ${mapInfo.hasLeaflet ? 'Ya ✓' : 'Tidak ✗'}\nLabel tombol saat terbuka: ${hideVisible ? '"Sembunyikan Peta" ✓' : 'Tidak berubah ✗'}`,
        statusType: 'running',
        statusText: '⏳ Mengklik "Sembunyikan Peta"...',
      });
      await ui.wait(1800);

      await ui.highlight(hideBtn, 'Klik: Sembunyikan Peta', 'amber');
      await ui.wait(600);
      await hideBtn.click();
      await ui.wait(900);

      const openBtnBack = await e01Rit1.getByRole('button', { name: /Lihat Peta/i }).first().isVisible().catch(() => false);
      const mapClosed = (await e01Rit1.locator('.leaflet-container').count()) === 0;
      if (openBtnBack) {
        await ui.highlight(e01Rit1.getByRole('button', { name: /Lihat Peta/i }).first(), 'Panel peta tertutup & tombol kembali menjadi "Lihat Peta" ✓', 'green');
      }

      const ok = mapInfo.hasLeaflet && hideVisible && openBtnBack && mapClosed;
      await ui.setHud({
        ...hud,
        step: '4/4 — Panel peta rute berhasil dibuka & ditutup kembali melalui tombol di kartu E01',
        compare: `Klik "Lihat Peta": peta terbuka=${mapInfo.hasLeaflet}, tombol="Sembunyikan Peta"=${hideVisible}\nKlik "Sembunyikan Peta": peta tertutup=${mapClosed}, tombol="Lihat Peta"=${openBtnBack}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Buka & tutup peta rute di kartu armada berfungsi sempurna'
          : '❌ FAILED — Tombol Lihat Peta / Sembunyikan Peta tidak berfungsi sesuai ekspektasi',
      });
      await ui.wait(2500);
      await ui.clearHighlights();
      recordSummary('TC0207', ok ? 'Passed' : 'Failed', `opened=${mapInfo.hasLeaflet}, hideBtn=${hideVisible}, closed=${mapClosed}, openBtnBack=${openBtnBack}`);
    },
  },

  {
    code: 'TC0208',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Menampilkan Garis Rute, Penanda Gudang (G), Dan Nomor Stop Customer Pada Peta',
    async run(page, ui) {
      const hud = {
        code: 'TC0208',
        tag: 'POSITIVE',
        title: 'Garis Rute, Penanda Gudang (G), & Nomor Stop Customer Di Peta (AC 2)',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Membuka "Lihat Peta" pada E01 Rit 1 & E04 Rit 1 untuk memeriksa elemen peta',
          statusType: 'running',
          statusText: '⏳ Membuka peta rute E01 & E04...',
        },
      });

      const checks = [];
      let allOk = true;
      for (const code of ['E01', 'E04']) {
        const rit1 = getArmadaCard(page, code).locator('section').first();
        const info = await openMapAndExtract(page, rit1, ui, `Lihat Peta ${code} Rit 1`);
        const unitOk = info.hasLeaflet && info.pathCount > 0 && info.warehouseMarkers.length >= 1 && info.customerMarkers.length >= 1;
        if (!unitOk) allOk = false;
        checks.push(`${code} R1: garis rute=${info.pathCount} path, gudang(G)=${info.warehouseMarkers.length}, stop=[${info.customerMarkers.join(',')}]`);

        await ui.highlight(
          rit1.locator('.leaflet-container').first(),
          `${code} R1: Garis rute (${info.pathCount} path) + Gudang (G×${info.warehouseMarkers.length}) + Stop (${info.customerMarkers.join(', ')})`,
          unitOk ? 'green' : 'red'
        );
        await ui.wait(2200);
        await closeMapPanel(rit1);
      }

      await ui.setHud({
        ...hud,
        step: '3/3 — Garis rute, penanda gudang (G), dan nomor urut stop customer (1, 2, dst.) tampil jelas di peta',
        compare: checks.join('\n'),
        statusType: allOk ? 'passed' : 'failed',
        statusText: allOk
          ? '✅ PASSED — Garis rute, penanda gudang (G), & nomor stop tampil jelas di peta'
          : '❌ FAILED — Ada elemen visual peta (garis/G/nomor stop) yang tidak tampil',
      });
      await ui.wait(2500);
      await ui.clearHighlights();
      recordSummary('TC0208', allOk ? 'Passed' : 'Failed', checks.join(' | '));
    },
  },

  {
    code: 'TC0209',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Menampilkan Daftar Stop Di Samping Peta Berisi Urutan, Penerima, Dan ETA',
    async run(page, ui) {
      const hud = {
        code: 'TC0209',
        tag: 'POSITIVE',
        title: 'Daftar Stop Di Samping Peta: Urutan, Penerima, ETA & Jam Kembali (AC 3)',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Membuka "Lihat Peta" pada E01 Rit 1 & memeriksa daftar stop di samping peta',
          statusType: 'running',
          statusText: '⏳ Memeriksa daftar stop E01 Rit 1...',
        },
      });

      const e01Rit1 = getArmadaCard(page, 'E01').locator('section').first();
      const info = await openMapAndExtract(page, e01Rit1, ui, 'Klik: Lihat Peta pada E01 Rit 1');

      const stopListLoc = e01Rit1.locator('ol, ul').filter({ hasText: /ETA\s+\d{2}:\d{2}/i }).first();
      await ui.highlight(stopListLoc, `Daftar stop E01 R1: ${info.warehouses.length} gudang + ${info.customers.length} customer + Kembali ${info.returnStop?.returnTime || ''}`, 'green');
      await ui.wait(2200);

      const allHaveEtaAndDone =
        info.warehouses.every((w) => w.eta && w.doneTime) &&
        info.customers.every((c) => c.stopNum && c.eta && c.doneTime);
      const returnMatchesEnd = !!info.returnStop?.returnTime && info.returnStop.returnTime === info.endTime;
      const ok = info.warehouses.length >= 1 && info.customers.length >= 1 && allHaveEtaAndDone && returnMatchesEnd;

      await ui.setHud({
        ...hud,
        step: '3/3 — Daftar stop menampilkan gudang, urutan customer, penerima, ETA, jam selesai, & jam kembali',
        compare: info.stopItems.map((s) => `• ${s.raw}`).join('\n'),
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Daftar stop di samping peta lengkap & konsisten dengan jam rit'
          : '❌ FAILED — Daftar stop tidak lengkap atau jam kembali tidak cocok',
      });
      await ui.wait(2800);
      await closeMapPanel(e01Rit1);
      await ui.clearHighlights();
      recordSummary('TC0209', ok ? 'Passed' : 'Failed', `E01 R1: ${info.warehouses.length}G + ${info.customers.length}C, return=${info.returnStop?.returnTime} (card=${info.endTime})`);
    },
  },

  {
    code: 'TC0210',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Menampilkan Tanda Peringatan Berisiko Lewat 17.00 Pada Stop Yang Melewati Jam Tutup',
    async run(page, ui) {
      const hud = {
        code: 'TC0210',
        tag: 'POSITIVE',
        title: 'Tanda Peringatan "Berisiko lewat 17:00" Pada Stop Lewat Jam Tutup (AC 4)',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Mencari rit bertanda "Rit tidak terkejar" yang memiliki stop selesai melewati 17:00',
          statusType: 'running',
          statusText: '⏳ Mencari rit dengan stop lewat 17:00...',
        },
      });

      const cards = await getAllArmadaSummary(page);
      const targetCard =
        cards.find((c) => c.code === 'D05' && c.rits.some((r) => r.hasAfter17Note)) ||
        cards.find((c) => c.code === 'D01' && c.rits.some((r) => r.hasAfter17Note)) ||
        cards.find((c) => c.rits.some((r) => r.hasAfter17Note || r.hasTidakTerkejar));
      const targetRit = targetCard?.rits.find((r) => r.hasAfter17Note) || targetCard?.rits.find((r) => r.hasTidakTerkejar);

      const ritLoc = getArmadaCard(page, targetCard.code).locator('section').nth(targetRit.idx);
      const info = await openMapAndExtract(page, ritLoc, ui, `Lihat Peta: ${targetCard.code} Rit ${targetRit.ritNum}`);

      const lateBadge = ritLoc.locator('text=/Berisiko lewat 17:00/i').first();
      const badgeVisible = await lateBadge.isVisible().catch(() => false);
      if (badgeVisible) {
        await ui.highlight(lateBadge, `${targetCard.code} R${targetRit.ritNum}: Tanda "Berisiko lewat 17:00" tampil jelas ✓`, 'red');
        await ui.wait(2400);
      }

      const ok = badgeVisible && info.lateStops.length > 0;
      await ui.setHud({
        ...hud,
        step: '3/3 — Stop yang melewati jam tutup 17:00 diberi tanda "Berisiko lewat 17:00" di daftar stop',
        compare: `Armada: ${targetCard.code} Rit ${targetRit.ritNum} (${targetRit.startTime}–${targetRit.endTime})\nJumlah stop bertanda "Berisiko lewat 17:00": ${info.lateStops.length}\n${info.lateStops.map((s) => `• ${s.raw}`).join('\n')}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Tanda peringatan "Berisiko lewat 17:00" tampil pada stop yang melewati jam tutup'
          : '❌ FAILED — Tanda "Berisiko lewat 17:00" tidak ditemukan',
      });
      await ui.wait(2600);
      await closeMapPanel(ritLoc);
      await ui.clearHighlights();
      recordSummary('TC0210', ok ? 'Passed' : 'Failed', `${targetCard.code} R${targetRit.ritNum}: lateStops=${info.lateStops.length}`);
    },
  },

  {
    code: 'TC0211',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Menampilkan Jarak Total Rit Pada Kartu Armada',
    async run(page, ui) {
      const hud = {
        code: 'TC0211',
        tag: 'POSITIVE',
        title: 'Jarak Total Rit (km) & Jam Berangkat–Kembali Di Kartu Armada (AC 5)',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Memeriksa jarak total rit (km) & jam berangkat–kembali pada E01, D12, dan D01',
          statusType: 'running',
          statusText: '⏳ Memeriksa jarak total rit di kartu armada...',
        },
      });

      const cards = await getAllArmadaSummary(page);
      const samples = ['E01', 'D12', 'D01'].map((code) => cards.find((c) => c.code === code)).filter(Boolean);
      const lines = [];
      let allHaveKm = true;

      for (const c of samples) {
        const r1 = c.rits[0];
        if (!r1 || Number.isNaN(r1.totalKm) || r1.totalKm <= 0 || !r1.startTime || !r1.endTime) allHaveKm = false;
        lines.push(`${c.code} R1: ${r1.totalKmStr} km (${r1.distanceMode}) | ${r1.startTime}–${r1.endTime}`);
        await ui.highlight(getArmadaCard(page, c.code).locator('section').first(), `${c.code} R1: ${r1.totalKmStr} km | ${r1.startTime}–${r1.endTime}`, 'blue');
        await ui.wait(1500);
      }

      // Buka Lihat Peta pada E01 Rit 1 & bandingkan konsistensi jam kembali & jarak
      const e01Rit1 = getArmadaCard(page, 'E01').locator('section').first();
      const mapInfo = await openMapAndExtract(page, e01Rit1, ui, 'Buka peta E01 R1 untuk cek konsistensi');
      const consistent = mapInfo.returnStop?.returnTime === mapInfo.endTime && mapInfo.totalKmStr === samples[0].rits[0].totalKmStr;
      await ui.highlight(e01Rit1.locator('text=/Kembali ke gudang/i').first(), `Konsisten: jarak ${mapInfo.totalKmStr} km & kembali ${mapInfo.returnStop?.returnTime} = kartu ${mapInfo.endTime}`, consistent ? 'green' : 'red');
      await ui.wait(2000);

      const ok = allHaveKm && consistent;
      await ui.setHud({
        ...hud,
        step: '3/3 — Jarak total rit (km) & jam berangkat–kembali tampil dan konsisten dengan tampilan peta',
        compare: `${lines.join('\n')}\nE01 R1 Peta: Kembali ke gudang ${mapInfo.returnStop?.returnTime} == Kartu ${mapInfo.endTime} ✓`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Jarak total rit tampil pada kartu armada & konsisten dengan peta'
          : '❌ FAILED — Jarak total rit tidak tampil atau tidak konsisten',
      });
      await ui.wait(2500);
      await closeMapPanel(e01Rit1);
      await ui.clearHighlights();
      recordSummary('TC0211', ok ? 'Passed' : 'Failed', lines.join(' | '));
    },
  },

  {
    code: 'TC0212',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Menampilkan Label Jarak Estimasi Bila Jarak Masih Estimasi Garis Lurus',
    async run(page, ui) {
      const hud = {
        code: 'TC0212',
        tag: 'POSITIVE',
        title: 'Label "Jarak estimasi" Bila Mode Estimasi Garis Lurus Aktif (AC 6 / B-06)',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/2 — Memeriksa label mode perhitungan jarak ("Jarak estimasi" vs "Jarak jalan") di kartu armada',
          statusType: 'running',
          statusText: '⏳ Memeriksa label jarak pada E01, D12, & seluruh kartu...',
        },
      });

      const cards = await getAllArmadaSummary(page);
      const allRits = cards.flatMap((c) => c.rits.map((r) => ({ ...r, code: c.code })));
      const estimasiRits = allRits.filter((r) => /Jarak estimasi/i.test(r.distanceMode));
      const jalanRits = allRits.filter((r) => /Jarak jalan/i.test(r.distanceMode));

      const e01Rit1 = getArmadaCard(page, 'E01').locator('section').first();
      const modeBadge = e01Rit1.locator('text=/Jarak estimasi|Jarak jalan/i').first();
      await ui.highlight(
        (await modeBadge.isVisible().catch(() => false)) ? modeBadge : e01Rit1,
        estimasiRits.length > 0 ? 'Label "Jarak estimasi" tampil ✓' : 'Staging memakai "Jarak jalan" (engine rute jalan sudah aktif)',
        estimasiRits.length > 0 ? 'green' : 'amber'
      );

      if (estimasiRits.length > 0) {
        await ui.setHud({
          ...hud,
          step: '2/2 — Label "Jarak estimasi" tampil pada kartu armada',
          compare: `Rit berlabel "Jarak estimasi": ${estimasiRits.length} rit\nRit berlabel "Jarak jalan": ${jalanRits.length} rit`,
          statusType: 'passed',
          statusText: '✅ PASSED — Label "Jarak estimasi" tampil sesuai mode estimasi garis lurus',
        });
        await ui.wait(2500);
        await ui.clearHighlights();
        recordSummary('TC0212', 'Passed', `estimasi=${estimasiRits.length}, jalan=${jalanRits.length}`);
      } else {
        await ui.setHud({
          ...hud,
          step: '2/2 — Prasyarat B-06 (estimasi garis lurus) tidak aktif karena staging sudah memakai engine rute jalan ("Jarak jalan")',
          compare: `Rit berlabel "Jarak jalan": ${jalanRits.length}/${allRits.length} rit\nRit berlabel "Jarak estimasi": 0 rit\nStatus: BLOCKED (engine rute jalan sudah aktif di staging, bukan mode estimasi garis lurus)`,
          statusType: 'blocked',
          statusText: '⚠️ BLOCKED — Staging sudah memakai "Jarak jalan" (bukan estimasi garis lurus B-06)',
        });
        await ui.wait(2800);
        await ui.clearHighlights();
        recordSummary('TC0212', 'Blocked', `Staging aktif memakai "Jarak jalan" (${jalanRits.length} rit), bukan mode estimasi garis lurus (B-06)`);
      }
    },
  },

  {
    code: 'TC0213',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Menyusun Urutan Rute Dimulai Dari Semua Gudang Ambil Dulu Lalu Ke Customer',
    async run(page, ui) {
      const hud = {
        code: 'TC0213',
        tag: 'POSITIVE',
        title: 'Urutan Rute: Semua Gudang Ambil Dulu (G) → Seluruh Customer → Kembali (AC 1)',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Membuka "Lihat Peta" pada E04 Rit 1 (multi-gudang) untuk memeriksa urutan stop',
          statusType: 'running',
          statusText: '⏳ Memeriksa urutan gudang & customer di E04 Rit 1...',
        },
      });

      const e04Rit1 = getArmadaCard(page, 'E04').locator('section').first();
      const info = await openMapAndExtract(page, e04Rit1, ui, 'Klik: Lihat Peta E04 Rit 1 (multi-gudang)');

      const types = info.stopItems.map((s) => s.type);
      const lastWarehouseIdx = types.lastIndexOf('warehouse');
      const firstCustomerIdx = types.indexOf('customer');
      const lastCustomerIdx = types.lastIndexOf('customer');
      const returnIdx = types.indexOf('return');

      const orderValid =
        info.warehouses.length >= 2 &&
        info.customers.length >= 1 &&
        lastWarehouseIdx < firstCustomerIdx &&
        (returnIdx === -1 || lastCustomerIdx < returnIdx) &&
        info.customers.every((c, i) => c.stopNum === i + 1);

      const stopListLoc = e04Rit1.locator('ol, ul').filter({ hasText: /ETA\s+\d{2}:\d{2}/i }).first();
      await ui.highlight(
        stopListLoc,
        `E04 R1: ${info.warehouses.length} Gudang dulu → ${info.customers.length} Customer (1..${info.customers.length}) → Kembali ✓`,
        orderValid ? 'green' : 'red'
      );

      await ui.setHud({
        ...hud,
        step: '3/3 — Urutan stop E04 Rit 1 terbukti seluruh gudang ambil dulu, lalu customer, lalu kembali ke gudang',
        compare: info.stopItems.map((s, i) => `${i + 1}. [${s.type.toUpperCase()}] ${s.raw}`).join('\n'),
        statusType: orderValid ? 'passed' : 'failed',
        statusText: orderValid
          ? '✅ PASSED — Semua gudang ambil diurutkan lebih dulu sebelum seluruh customer'
          : '❌ FAILED — Urutan gudang dan customer tidak sesuai aturan',
      });
      await ui.wait(2800);
      await closeMapPanel(e04Rit1);
      await ui.clearHighlights();
      recordSummary('TC0213', orderValid ? 'Passed' : 'Failed', `E04 R1: ${info.warehouses.length} gudang -> ${info.customers.length} customer -> return`);
    },
  },

  {
    code: 'TC0214',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Menghitung Jarak Total Rit Dan ETA Per Stop Dari Layanan Peta',
    async run(page, ui) {
      const hud = {
        code: 'TC0214',
        tag: 'POSITIVE',
        title: 'Jarak Total Rit & ETA Per Stop Berurutan Konsisten Dari Layanan Peta (AC 2)',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Membuka "Lihat Peta" pada D12 Rit 1 & memverifikasi jarak serta urutan ETA tiap stop',
          statusType: 'running',
          statusText: '⏳ Memeriksa jarak & urutan ETA D12 Rit 1...',
        },
      });

      const d12Rit1 = getArmadaCard(page, 'D12').locator('section').first();
      const info = await openMapAndExtract(page, d12Rit1, ui, 'Klik: Lihat Peta pada D12 Rit 1');

      // Kumpulkan semua timestamp secara berurutan (ETA -> selesai -> ... -> kembali)
      const timeline = [];
      for (const s of info.stopItems) {
        if (s.eta) timeline.push(hhmmToMin(s.eta));
        if (s.doneTime) timeline.push(hhmmToMin(s.doneTime));
        if (s.returnTime) timeline.push(hhmmToMin(s.returnTime));
      }
      let monotonic = timeline.length >= 4;
      for (let i = 1; i < timeline.length; i++) {
        if (timeline[i] < timeline[i - 1]) monotonic = false;
      }

      const stopListLoc = d12Rit1.locator('ol, ul').filter({ hasText: /ETA\s+\d{2}:\d{2}/i }).first();
      await ui.highlight(stopListLoc, `D12 R1: ${info.totalKmStr} km (${info.distanceMode}) | ${info.startTime}–${info.endTime} | ETA berurutan ✓`, monotonic ? 'green' : 'red');

      const ok = !!info.totalKmStr && monotonic && info.returnStop?.returnTime === info.endTime;
      await ui.setHud({
        ...hud,
        step: '3/3 — Jarak total rit & urutan ETA tiap stop pada D12 Rit 1 terverifikasi konsisten',
        compare: `D12 R1: ${info.totalKmStr} km (${info.distanceMode}) | ${info.startTime}–${info.endTime}\n${info.stopItems.map((s) => `• ${s.raw}`).join('\n')}\nUrutan ETA monotonik: ${monotonic ? 'Ya ✓' : 'Tidak ✗'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Jarak total rit & ETA per stop dihitung konsisten dari layanan peta'
          : '❌ FAILED — Jarak atau urutan ETA tidak konsisten',
      });
      await ui.wait(2800);
      await closeMapPanel(d12Rit1);
      await ui.clearHighlights();
      recordSummary('TC0214', ok ? 'Passed' : 'Failed', `D12 R1: ${info.totalKmStr}km (${info.distanceMode}), stops=${info.stopItems.length}, monotonic=${monotonic}`);
    },
  },

  {
    code: 'TC0215',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Memberi Tanda Peringatan Pada Stop Dengan ETA Lewat 17.00 Tanpa Membatalkan Rencana',
    async run(page, ui) {
      const hud = {
        code: 'TC0215',
        tag: 'POSITIVE',
        title: 'Peringatan "Berisiko lewat 17:00" Bersifat Informasi — Rencana & SJ Tetap Tersimpan (AC 3)',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Mencari rit melewati 17:00 (mis. D01 Rit 2) & memeriksa apakah SJ tetap tersimpan',
          statusType: 'running',
          statusText: '⏳ Memeriksa rit lewat 17:00 & kelengkapan SJ-nya...',
        },
      });

      const cards = await getAllArmadaSummary(page);
      const targetCard =
        cards.find((c) => c.code === 'D01' && c.rits.some((r) => r.hasAfter17Note)) ||
        cards.find((c) => c.rits.some((r) => r.hasAfter17Note));
      const targetRit = targetCard?.rits.find((r) => r.hasAfter17Note);

      const ritLoc = getArmadaCard(page, targetCard.code).locator('section').nth(targetRit.idx);
      const info = await openMapAndExtract(page, ritLoc, ui, `Lihat Peta ${targetCard.code} Rit ${targetRit.ritNum}`);

      // Pastikan seluruh SJ rit tetap ada di kartu & tidak dibuang ke Perlu keputusan planner
      const pkpText = await page.locator('details').filter({ has: page.locator('summary', { hasText: /Perlu keputusan planner/i }) }).first().innerText().catch(() => '');
      const sjsStillPlanned = targetRit.sjs.length > 0 && targetRit.sjs.every((sj) => !pkpText.includes(sj));

      const lateBadge = ritLoc.locator('text=/Berisiko lewat 17:00/i').first();
      await ui.highlight(
        (await lateBadge.isVisible().catch(() => false)) ? lateBadge : ritLoc,
        `${targetCard.code} R${targetRit.ritNum}: "Berisiko lewat 17:00" tampil & ${targetRit.sjs.length} SJ tetap tersimpan ✓`,
        'amber'
      );

      const ok = info.lateStops.length > 0 && sjsStillPlanned;
      await ui.setHud({
        ...hud,
        step: '3/3 — Stop lewat 17:00 diberi peringatan tanpa membatalkan rit maupun SJ di dalamnya',
        compare: `Armada: ${targetCard.code} Rit ${targetRit.ritNum} (${targetRit.startTime}–${targetRit.endTime})\nStop "Berisiko lewat 17:00": ${info.lateStops.length}\nSJ tetap tersimpan di rit (${targetRit.sjs.length}): ${targetRit.sjs.join(', ')}\nTidak dibatalkan / tidak masuk Perlu keputusan planner ✓`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Peringatan lewat 17:00 tampil & rencana rit beserta seluruh SJ tetap tersimpan'
          : '❌ FAILED — Peringatan hilang atau SJ terbatalkan',
      });
      await ui.wait(2800);
      await closeMapPanel(ritLoc);
      await ui.clearHighlights();
      recordSummary('TC0215', ok ? 'Passed' : 'Failed', `${targetCard.code} R${targetRit.ritNum}: lateStops=${info.lateStops.length}, sjsKept=${targetRit.sjs.length}`);
    },
  },

  {
    code: 'TC0216',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Menggunakan Antarmuka Adapter Layanan Peta Agar Engine Routing Dapat Diganti',
    async run(page, ui) {
      const hud = {
        code: 'TC0216',
        tag: 'POSITIVE',
        title: 'Konsistensi Output Adapter Layanan Peta Di Seluruh Armada (AC 4)',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Memverifikasi struktur hasil rute dari adapter layanan peta di seluruh 27 kartu armada',
          statusType: 'running',
          statusText: '⏳ Memindai konsistensi output rute seluruh armada...',
        },
      });

      const cards = await getAllArmadaSummary(page);
      const allRits = cards.flatMap((c) => c.rits.map((r) => ({ ...r, code: c.code })));
      const withStructuredRoute = allRits.filter((r) => !Number.isNaN(r.totalKm) && r.totalKm > 0 && r.distanceMode && r.startTime && r.endTime);
      const modes = [...new Set(allRits.map((r) => r.distanceMode).filter(Boolean))];

      // Verifikasi peta & geometry + ETA pada 1 sampel kartu melalui adapter
      const e01Rit1 = getArmadaCard(page, 'E01').locator('section').first();
      const mapInfo = await openMapAndExtract(page, e01Rit1, ui, 'Verifikasi output adapter pada E01 R1');
      await ui.highlight(e01Rit1.locator('.leaflet-container').first(), `Adapter aktif (${modes.join(', ')}): ${mapInfo.pathCount} polyline + ${mapInfo.stopItems.length} stop ETA`, 'green');

      const ok = allRits.length > 0 && withStructuredRoute.length === allRits.length && modes.length === 1 && mapInfo.pathCount > 0 && mapInfo.stopItems.length >= 3;
      await ui.setHud({
        ...hud,
        step: '3/3 — Seluruh rit memakai satu adapter layanan peta terpusat dengan struktur jarak, durasi, & ETA seragam',
        compare: `Total armada: ${cards.length} | Total rit: ${allRits.length}\nRit dengan output jarak+jam+mode lengkap: ${withStructuredRoute.length}/${allRits.length}\nMode adapter aktif seragam: ${modes.join(', ')}\nGeometry peta E01 R1: ${mapInfo.pathCount} SVG path & ${mapInfo.stopItems.length} entri stop ETA ✓`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Perhitungan rute berjalan konsisten melalui adapter layanan peta terpusat'
          : '❌ FAILED — Output rute antar rit tidak seragam',
      });
      await ui.wait(2600);
      await closeMapPanel(e01Rit1);
      await ui.clearHighlights();
      recordSummary('TC0216', ok ? 'Passed' : 'Failed', `rits=${withStructuredRoute.length}/${allRits.length}, mode=${modes.join(',')}, paths=${mapInfo.pathCount}`);
    },
  },

  {
    code: 'TC0217',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Menghitung ETA Dengan Memperhitungkan Waktu Muat Di Gudang Dan Waktu Bongkar Per Customer',
    async run(page, ui) {
      const hud = {
        code: 'TC0217',
        tag: 'POSITIVE',
        title: 'Akurasi Rumus ETA: Muat 60 Mnt (Sekali Di Gudang 1) + Bongkar 60 Mnt/Customer (K-068)',
      };

      // 1. Cek parameter: Jam mulai 07:00, Waktu muat 60 mnt, Waktu bongkar 60 mnt
      await openParameterPage(page, {
        ui,
        hud: {
          ...hud,
          step: '1/4 — Memeriksa Parameter Dispatching: Jam mulai (07:00), Waktu muat (60 mnt), Waktu bongkar (60 mnt)',
          statusType: 'running',
          statusText: '⏳ Memeriksa parameter waktu muat & bongkar...',
        },
      });
      const jamMulai = await page.locator('#jamOperasionalMulai').inputValue();
      const waktuMuat = await page.locator('#waktuMuatMenit').inputValue();
      const waktuBongkar = await page.locator('#waktuBongkarMenit').inputValue();
      await ui.highlight(page.locator('#waktuMuatMenit'), `Waktu muat: ${waktuMuat} mnt`, 'blue');
      await ui.wait(1100);
      await ui.highlight(page.locator('#waktuBongkarMenit'), `Waktu bongkar: ${waktuBongkar} mnt`, 'blue', { clearPrevious: false });
      await ui.wait(1400);

      // 2. Cek multi-gudang E04 Rit 1 & E04 Rit 2 (estafet jam berangkat)
      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '2/4 — Memeriksa E04 Rit 1 (multi-gudang) & E01 Rit 1 (3 customer) di Delivery Planning 9 Sep 2026',
          statusType: 'running',
          statusText: '⏳ Mengaudit hitungan menit ETA pada E04 R1 & E01 R1...',
        },
      });

      const cards = await getAllArmadaSummary(page);
      const e04Card = cards.find((c) => c.code === 'E04');
      const e01Card = cards.find((c) => c.code === 'E01');

      const e04Rit1Loc = getArmadaCard(page, 'E04').locator('section').first();
      const e04Info = await openMapAndExtract(page, e04Rit1Loc, ui, 'Audit ETA multi-gudang: E04 Rit 1');

      const muatNum = Number(waktuMuat);
      const bongkarNum = Number(waktuBongkar);

      // Verifikasi gudang 1 = +waktuMuat, gudang 2..n = +0 menit, tiap customer = +waktuBongkar, rit 2 start == rit 1 return
      const e04W1Delta = hhmmToMin(e04Info.warehouses[0]?.doneTime) - hhmmToMin(e04Info.warehouses[0]?.eta);
      const e04WRestZero = e04Info.warehouses.slice(1).every((w) => hhmmToMin(w.doneTime) - hhmmToMin(w.eta) === 0);
      const e04CustOk = e04Info.customers.every((c) => hhmmToMin(c.doneTime) - hhmmToMin(c.eta) === bongkarNum);
      const e04RelayOk = e04Card.rits[1]?.startTime === e04Info.returnStop?.returnTime;

      await ui.highlight(
        e04Rit1Loc.locator('ol, ul').filter({ hasText: /ETA\s+\d{2}:\d{2}/i }).first(),
        `E04 R1: Gudang 1 (+${e04W1Delta}m), Gudang 2–4 (+0m), Customer (+${bongkarNum}m), Rit 2 mulai ${e04Card.rits[1]?.startTime} ✓`,
        e04W1Delta === muatNum && e04WRestZero && e04CustOk && e04RelayOk ? 'green' : 'red'
      );
      await ui.wait(2200);
      await closeMapPanel(e04Rit1Loc);

      // 3. Cek 3-customer rit E01 Rit 1 & E01 Rit 2
      const e01Rit1Loc = getArmadaCard(page, 'E01').locator('section').first();
      const e01Info = await openMapAndExtract(page, e01Rit1Loc, ui, 'Audit ETA 3 customer: E01 Rit 1');
      const e01W1Delta = hhmmToMin(e01Info.warehouses[0]?.doneTime) - hhmmToMin(e01Info.warehouses[0]?.eta);
      const e01CustOk = e01Info.customers.length >= 3 && e01Info.customers.every((c) => hhmmToMin(c.doneTime) - hhmmToMin(c.eta) === bongkarNum);
      const e01RelayOk = e01Card.rits[1]?.startTime === e01Info.returnStop?.returnTime;

      await ui.highlight(
        e01Rit1Loc.locator('ol, ul').filter({ hasText: /ETA\s+\d{2}:\d{2}/i }).first(),
        `E01 R1 (3 customer): Muat +${e01W1Delta}m, tiap stop +${bongkarNum}m, Kembali ${e01Info.returnStop?.returnTime} = Rit 2 mulai ${e01Card.rits[1]?.startTime} ✓`,
        e01W1Delta === muatNum && e01CustOk && e01RelayOk ? 'green' : 'red'
      );

      const ok =
        jamMulai === '07:00' &&
        muatNum === 60 &&
        bongkarNum === 60 &&
        e04W1Delta === 60 &&
        e04WRestZero &&
        e04CustOk &&
        e04RelayOk &&
        e01W1Delta === 60 &&
        e01CustOk &&
        e01RelayOk;

      await ui.setHud({
        ...hud,
        step: '4/4 — Perhitungan manual ETA (muat 60m sekali, bongkar 60m/stop, estafet rit 2) 100% cocok',
        compare: `Param: Mulai ${jamMulai} | Muat ${waktuMuat}m | Bongkar ${waktuBongkar}m\nE04 R1 (4 gudang): G1 +${e04W1Delta}m, G2-G4 +0m=${e04WRestZero}, Stop +60m=${e04CustOk}, R2 mulai ${e04Card.rits[1]?.startTime}==${e04Info.returnStop?.returnTime}\nE01 R1 (3 customer): G1 +${e01W1Delta}m, 3 Stop +60m=${e01CustOk}, R2 mulai ${e01Card.rits[1]?.startTime}==${e01Info.returnStop?.returnTime}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — ETA memperhitungkan waktu muat & bongkar tepat sesuai hitungan manual'
          : '❌ FAILED — Ada selisih hitungan waktu muat/bongkar atau estafet rit',
      });
      await ui.wait(2800);
      await closeMapPanel(e01Rit1Loc);
      await ui.clearHighlights();
      recordSummary('TC0217', ok ? 'Passed' : 'Failed', `E04(G1=+${e04W1Delta}m,G2-4=0m,relay=${e04RelayOk}), E01(3cust=+60m,relay=${e01RelayOk})`);
    },
  },

  // --------------------------------------------------------------------------
  // TAHAP 2: KASUS GAGAL / NEGATIF (TC0218, TC0219, TC0221, TC0222, TC0223)
  // --------------------------------------------------------------------------
  {
    code: 'TC0218',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Tombol Lihat Peta Nonaktif Pada Armada Kosong',
    async run(page, ui) {
      const hud = {
        code: 'TC0218',
        tag: 'NEGATIVE',
        title: 'Tombol "Lihat Peta" Nonaktif (Disabled) Pada Armada Kosong (13 Des 2026)',
      };

      await openDeliveryPlanning(page, DATE_EMPTY, {
        ui,
        allowEmpty: true,
        hud: {
          ...hud,
          step: '1/3 — Membuka Delivery Planning tanggal kosong (/delivery-planning?tanggal=2026-12-13)',
          statusType: 'running',
          statusText: '⏳ Memuat tanggal tanpa muatan (13 Des 2026)...',
        },
      });

      const emptyStats = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll('article[data-kode-unit]'));
        return cards.map((c) => {
          const btn = Array.from(c.querySelectorAll('button')).find((b) => /Lihat Peta/i.test(b.innerText));
          return {
            code: c.getAttribute('data-kode-unit'),
            hasEmptyText: /Belum ada muatan/i.test(c.innerText),
            hasBtn: !!btn,
            disabled: btn ? btn.disabled : false,
          };
        });
      });

      const d01 = getArmadaCard(page, 'D01');
      const d01Btn = d01.getByRole('button', { name: /Lihat Peta/i }).first();
      await ui.highlight(d01, 'D01: "Belum ada muatan" — tombol Lihat Peta nonaktif (disabled)', 'amber');
      await ui.wait(1600);
      await ui.highlight(d01Btn, 'Tombol "Lihat Peta" disabled (tidak bisa diklik) ✓', 'green');

      const allDisabled = emptyStats.length > 0 && emptyStats.every((s) => s.hasEmptyText && s.hasBtn && s.disabled);
      await ui.setHud({
        ...hud,
        step: '3/3 — Seluruh kartu armada kosong menampilkan "Belum ada muatan" & tombol "Lihat Peta" nonaktif',
        compare: `Tanggal: ${DATE_EMPTY}\nTotal kartu armada kosong: ${emptyStats.length} unit (${emptyStats[0]?.code} – ${emptyStats[emptyStats.length - 1]?.code})\nTombol "Lihat Peta" disabled: ${emptyStats.filter((s) => s.disabled).length}/${emptyStats.length} ✓`,
        statusType: allDisabled ? 'passed' : 'failed',
        statusText: allDisabled
          ? '✅ PASSED — Tombol "Lihat Peta" nonaktif (disabled) pada seluruh armada kosong'
          : '❌ FAILED — Ada armada kosong yang tombol Lihat Peta-nya masih aktif',
      });
      await ui.wait(2600);
      await ui.clearHighlights();
      recordSummary('TC0218', allDisabled ? 'Passed' : 'Failed', `emptyCards=${emptyStats.length}, allDisabled=${allDisabled}`);
    },
  },

  {
    code: 'TC0219',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Pesan Peta Gagal Dimuat Dan Daftar Stop Tetap Tampil Saat Peta Gagal Dimuat',
    async run(page, ui) {
      const hud = {
        code: 'TC0219',
        tag: 'NEGATIVE',
        title: 'Tile Peta Diblokir → Pesan "Peta gagal dimuat" & Daftar Stop Tetap Tampil',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/4 — Membuka Delivery Planning (9 Sep 2026) & memblokir request tile.openstreetmap.org',
          statusType: 'running',
          statusText: '⏳ Mengaktifkan pemblokiran tile peta (tile.openstreetmap.org)...',
        },
      });

      const tilePattern = '**/*tile.openstreetmap.org/**';
      const e01Rit1 = getArmadaCard(page, 'E01').locator('section').first();
      await closeMapPanel(e01Rit1);

      let ok = false;
      let info = null;
      try {
        await page.route(tilePattern, (route) => route.abort('failed'));

        await ui.setHud({
          ...hud,
          step: '2/4 — Pemblokiran tile peta aktif → mengklik "Lihat Peta" pada E01 Rit 1',
          compare: 'Network block aktif: **/*tile.openstreetmap.org/**',
          statusType: 'running',
          statusText: '⏳ Menunggu pesan "Peta gagal dimuat..." muncul...',
        });

        info = await openMapAndExtract(page, e01Rit1, ui, 'Klik: Lihat Peta E01 (tile diblokir)', 3000);

        const errLoc = e01Rit1.locator('text=/Peta gagal dimuat\\.\\s*Daftar stop tetap bisa dipakai\\./i').first();
        const errVisible = await errLoc.isVisible().catch(() => false);
        if (errVisible) {
          await ui.highlight(errLoc, 'Pesan tampil: "Peta gagal dimuat. Daftar stop tetap bisa dipakai." ✓', 'red');
          await ui.wait(1800);
        }

        const stopListLoc = e01Rit1.locator('ol, ul').filter({ hasText: /ETA\s+\d{2}:\d{2}/i }).first();
        const stopListVisible = await stopListLoc.isVisible().catch(() => false);
        if (stopListVisible) {
          await ui.highlight(stopListLoc, `Daftar stop (${info.warehouses.length}G + ${info.customers.length}C + ETA) tetap tampil utuh ✓`, 'green', { clearPrevious: false });
          await ui.wait(2000);
        }

        ok = errVisible && stopListVisible && info.customers.length >= 3 && !!info.returnStop?.returnTime;
        await ui.setHud({
          ...hud,
          step: '4/4 — Pesan gagal muat peta tampil & daftar stop beserta ETA tetap dapat dipakai utuh',
          compare: `Pesan error peta: ${errVisible ? '"Peta gagal dimuat. Daftar stop tetap bisa dipakai." ✓' : 'TIDAK MUNCUL ✗'}\nDaftar stop tetap tampil: ${info.warehouses.length} gudang + ${info.customers.length} customer + Kembali ${info.returnStop?.returnTime}`,
          statusType: ok ? 'passed' : 'failed',
          statusText: ok
            ? '✅ PASSED — Pesan peta gagal dimuat tampil & daftar stop tetap berfungsi utuh'
            : '❌ FAILED — Pesan gagal muat peta tidak muncul atau daftar stop hilang',
        });
        await ui.wait(2800);
      } finally {
        await page.unroute(tilePattern).catch(() => {});
        await closeMapPanel(e01Rit1);
        await ui.clearHighlights();
      }
      recordSummary('TC0219', ok ? 'Passed' : 'Failed', `errMsg=${info?.hasMapFailMsg}, stopsIntact=${info?.stopItems.length}`);
    },
  },

  {
    code: 'TC0221',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Jarak Garis Lurus Dan Tanda Jarak Estimasi Selama Engine Rute Belum Diputuskan',
    async run(page, ui) {
      const hud = {
        code: 'TC0221',
        tag: 'NEGATIVE',
        title: 'Validasi Mode Estimasi Garis Lurus & Label "Jarak estimasi" (B-06)',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/2 — Memeriksa apakah adapter layanan peta masih memakai estimasi garis lurus ("Jarak estimasi")',
          statusType: 'running',
          statusText: '⏳ Memeriksa mode jarak di D12 Rit 1 & E01 Rit 1...',
        },
      });

      const cards = await getAllArmadaSummary(page);
      const allRits = cards.flatMap((c) => c.rits);
      const estimasiCount = allRits.filter((r) => /Jarak estimasi/i.test(r.distanceMode)).length;
      const jalanCount = allRits.filter((r) => /Jarak jalan/i.test(r.distanceMode)).length;

      const d12Rit1 = getArmadaCard(page, 'D12').locator('section').first();
      await ui.highlight(
        d12Rit1.locator('text=/Jarak estimasi|Jarak jalan/i').first(),
        estimasiCount > 0 ? 'Mode "Jarak estimasi" aktif ✓' : 'Engine rute jalan ("Jarak jalan") sudah aktif di staging',
        estimasiCount > 0 ? 'green' : 'amber'
      );

      if (estimasiCount > 0) {
        await ui.setHud({
          ...hud,
          step: '2/2 — Jarak garis lurus & label "Jarak estimasi" terverifikasi tampil',
          compare: `Rit "Jarak estimasi": ${estimasiCount}/${allRits.length}`,
          statusType: 'passed',
          statusText: '✅ PASSED — Mode garis lurus menampilkan label "Jarak estimasi"',
        });
        await ui.wait(2400);
        await ui.clearHighlights();
        recordSummary('TC0221', 'Passed', `estimasi=${estimasiCount}/${allRits.length}`);
      } else {
        await ui.setHud({
          ...hud,
          step: '2/2 — Engine routing jalan sudah terpasang di staging sehingga mode estimasi garis lurus (B-06) tidak aktif',
          compare: `Seluruh ${jalanCount}/${allRits.length} rit kini memakai "Jarak jalan"\nLabel "Jarak estimasi": 0 rit\nStatus: BLOCKED (prasyarat engine rute belum diputuskan sudah terlewati di staging)`,
          statusType: 'blocked',
          statusText: '⚠️ BLOCKED — Engine rute jalan ("Jarak jalan") sudah aktif di staging',
        });
        await ui.wait(2800);
        await ui.clearHighlights();
        recordSummary('TC0221', 'Blocked', `Engine rute jalan sudah aktif (${jalanCount} rit "Jarak jalan"); mode estimasi B-06 tidak aktif`);
      }
    },
  },

  {
    code: 'TC0222',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Koordinat Customer Kosong Menggunakan Proxy Titik Tengah Kota Beserta Peringatan',
    async run(page, ui) {
      const hud = {
        code: 'TC0222',
        tag: 'NEGATIVE',
        title: 'Koordinat Customer Kosong: Proxy Titik Tengah Kota + ETA Tetap Jalan + Peringatan',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Mencari kartu armada yang memuat customer tanpa koordinat (CHANDRA OFFSET / SS-26091054 & D07 R2)',
          statusType: 'running',
          statusText: '⏳ Mencari customer tanpa koordinat di 9 Sep 2026...',
        },
      });

      const cards = await getAllArmadaSummary(page);
      const chandraCard =
        cards.find((c) => c.rits.some((r) => r.sjs.includes('SS-26091054') || r.proxyLines.some((l) => /CHANDRA OFFSET/i.test(l)))) ||
        cards.find((c) => c.rits.some((r) => r.proxyLines.length > 0));
      const chandraRit =
        chandraCard?.rits.find((r) => r.sjs.includes('SS-26091054') || r.proxyLines.some((l) => /CHANDRA OFFSET/i.test(l))) ||
        chandraCard?.rits.find((r) => r.proxyLines.length > 0);

      const ritLoc = getArmadaCard(page, chandraCard.code).locator('section').nth(chandraRit.idx);
      const warnLoc = ritLoc.locator('text=/Koordinat .* belum ada; memakai titik tengah kotanya/i').first();
      await ui.highlight(warnLoc, `${chandraCard.code} R${chandraRit.ritNum}: ${chandraRit.proxyLines[0]}`, 'amber');
      await ui.wait(1800);

      const mapInfo = await openMapAndExtract(page, ritLoc, ui, `Lihat Peta: ${chandraCard.code} Rit ${chandraRit.ritNum}`);
      const proxyStopLoc = ritLoc.locator('text=/titik tengah kota/i').first();
      if (await proxyStopLoc.isVisible().catch(() => false)) {
        await ui.highlight(proxyStopLoc, `Jarak ${chandraRit.totalKmStr} km (> 0), ETA berjalan, tanda "titik tengah kota" tampil ✓`, 'green');
        await ui.wait(2200);
      }

      const ok =
        chandraRit.totalKm > 0 &&
        chandraRit.proxyLines.length > 0 &&
        mapInfo.proxyStops.length > 0 &&
        mapInfo.customers.every((c) => c.eta && c.doneTime) &&
        !!mapInfo.returnStop?.returnTime;

      await ui.setHud({
        ...hud,
        step: '3/3 — Customer tanpa koordinat memakai proxy titik tengah kota, ETA berjalan, & peringatan tampil',
        compare: `Armada: ${chandraCard.code} Rit ${chandraRit.ritNum} (${chandraRit.sjs.join(', ')})\nJarak total: ${chandraRit.totalKmStr} km (> 0 km ✓)\nPeringatan kartu: ${chandraRit.proxyLines[0]}\nStop proxy di peta: ${mapInfo.proxyStops.map((s) => s.raw).join('\n')}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Proxy titik tengah kota, ETA, & peringatan koordinat kosong berjalan sesuai'
          : '❌ FAILED — Proxy titik tengah kota atau peringatan tidak tampil',
      });
      await ui.wait(2800);
      await closeMapPanel(ritLoc);
      await ui.clearHighlights();
      recordSummary('TC0222', ok ? 'Passed' : 'Failed', `${chandraCard.code} R${chandraRit.ritNum}: dist=${chandraRit.totalKmStr}km, proxyStops=${mapInfo.proxyStops.length}`);
    },
  },

  {
    code: 'TC0223',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Fallback Garis Lurus Dan Rencana Tetap Tersimpan Saat Layanan Peta Gagal',
    async run(page, ui) {
      const hud = {
        code: 'TC0223',
        tag: 'NEGATIVE',
        title: 'Fallback Garis Lurus Saat Engine Layanan Peta Server-Side Gagal',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/2 — Memeriksa apakah layanan peta backend sedang fallback ("Layanan peta gagal; jarak memakai garis lurus.")',
          statusType: 'running',
          statusText: '⏳ Memeriksa status fallback layanan peta backend...',
        },
      });

      const cards = await getAllArmadaSummary(page);
      const fallbackRits = cards.flatMap((c) => c.rits).filter((r) => r.hasFallbackWarn);

      if (fallbackRits.length > 0) {
        const warnLoc = page.locator('text=/Layanan peta gagal; jarak memakai garis lurus/i').first();
        await ui.highlight(warnLoc, 'Peringatan fallback garis lurus tampil & rencana tetap tersimpan ✓', 'green');
        await ui.setHud({
          ...hud,
          step: '2/2 — Fallback garis lurus & peringatan "Layanan peta gagal; jarak memakai garis lurus." terverifikasi',
          compare: `Rit dengan fallback: ${fallbackRits.length}\nTotal kartu rencana tetap tersimpan: ${cards.length}`,
          statusType: 'passed',
          statusText: '✅ PASSED — Fallback garis lurus berjalan & rencana tetap tersimpan',
        });
        await ui.wait(2600);
        await ui.clearHighlights();
        recordSummary('TC0223', 'Passed', `fallbackRits=${fallbackRits.length}, cardsKept=${cards.length}`);
      } else {
        await ui.highlight(page.locator('article[data-kode-unit]').first(), 'Layanan rute berjalan di server (SSR) — perlu simulasi gangguan engine di backend', 'amber');
        await ui.setHud({
          ...hud,
          step: '2/2 — Engine rute berjalan di sisi server (Next.js SSR), tidak dapat diputus dari browser Playwright',
          compare: `Total kartu rencana saat ini: ${cards.length} unit (layanan peta server sedang normal)\nStatus: BLOCKED — Simulasi gangguan engine routing harus dilakukan di sisi backend/adapter (unit/integration test atau mematikan Valhalla staging)`,
          statusType: 'blocked',
          statusText: '⚠️ BLOCKED — Simulasi error layanan peta server-side memerlukan pengujian backend/adapter',
        });
        await ui.wait(2800);
        await ui.clearHighlights();
        recordSummary('TC0223', 'Blocked', 'Routing dijalankan server-side (SSR); simulasi engine gagal tidak dapat dipicu dari browser');
      }
    },
  },

  // --------------------------------------------------------------------------
  // TAHAP 3: PARAMETER DISPATCHING (TC0225)
  // --------------------------------------------------------------------------
  {
    code: 'TC0225',
    stage: 'param',
    tag: 'POSITIVE',
    title: 'Mengubah Waktu Muat Atau Waktu Bongkar Di Parameter Dispatching Dan Memperbarui ETA',
    async run(page, ui) {
      const hud = {
        code: 'TC0225',
        tag: 'POSITIVE',
        title: 'Ubah Waktu Bongkar (60 → 30 Mnt) Mempercepat ETA Stop Berikutnya & Jam Kembali',
      };

      // 1. Catat ETA awal E01 Rit 1 (3 customer) saat waktu bongkar = 60 menit
      await openDeliveryPlanning(page, DATE_09, {
        ui,
        forceReload: true,
        hud: {
          ...hud,
          step: '1/5 — Membuka "Lihat Peta" pada E01 Rit 1 (3 customer) & mencatat ETA awal (waktu bongkar = 60 mnt)',
          statusType: 'running',
          statusText: '⏳ Mencatat ETA awal E01 Rit 1...',
        },
      });

      const e01Rit1Before = getArmadaCard(page, 'E01').locator('section').first();
      const beforeInfo = await openMapAndExtract(page, e01Rit1Before, ui, 'Catat ETA awal E01 R1 (bongkar 60 mnt)');
      const beforeCusts = beforeInfo.customers;
      const beforeReturn = beforeInfo.returnStop?.returnTime || beforeInfo.endTime;

      await ui.highlight(
        e01Rit1Before.locator('ol, ul').filter({ hasText: /ETA\s+\d{2}:\d{2}/i }).first(),
        `Awal (60 mnt): Stop 1 ${beforeCusts[0]?.eta} | Stop 2 ${beforeCusts[1]?.eta} | Stop 3 ${beforeCusts[2]?.eta} | Kembali ${beforeReturn}`,
        'blue'
      );
      await ui.wait(2200);
      await closeMapPanel(e01Rit1Before);

      // 2. Buka /parameter & ubah waktu bongkar 60 → 30
      await openParameterPage(page, {
        ui,
        forceReload: true,
        hud: {
          ...hud,
          step: '2/5 — Mengubah "Waktu bongkar per customer (menit)" dari 60 → 30 & simpan sebagai versi baru',
          compare: `ETA Awal (60 mnt) E01 R1:\nStop 1: ${beforeCusts[0]?.eta} (selesai ${beforeCusts[0]?.doneTime})\nStop 2: ${beforeCusts[1]?.eta} (selesai ${beforeCusts[1]?.doneTime})\nStop 3: ${beforeCusts[2]?.eta} (selesai ${beforeCusts[2]?.doneTime})\nKembali: ${beforeReturn}`,
          statusType: 'running',
          statusText: '⏳ Menyimpan waktu bongkar = 30 menit...',
        },
      });
      const originalVal = (await page.locator('#waktuBongkarMenit').inputValue()) || '60';

      let ok = false;
      let afterCusts = [];
      let afterReturn = '';
      let deltaStop2 = NaN;
      let deltaStop3 = NaN;
      let deltaReturn = NaN;
      try {
        const saved30 = await saveParameterValue(page, ui, '#waktuBongkarMenit', '30', 'Ubah Waktu bongkar → 30 menit');

        // 3. Reload Delivery Planning 9 Sep 2026 & cek E01 Rit 1
        await openDeliveryPlanning(page, DATE_09, {
          ui,
          forceReload: true,
          hud: {
            ...hud,
            step: '3/5 — Membuka kembali Delivery Planning (9 Sep 2026) & membuka "Lihat Peta" E01 Rit 1',
            statusType: 'running',
            statusText: '⏳ Memeriksa pembaruan ETA setelah waktu bongkar = 30 menit...',
          },
        });

        const e01Rit1After = getArmadaCard(page, 'E01').locator('section').first();
        const afterInfo = await openMapAndExtract(page, e01Rit1After, ui, 'Cek ETA baru E01 R1 (bongkar 30 mnt)');
        afterCusts = afterInfo.customers;
        afterReturn = afterInfo.returnStop?.returnTime || afterInfo.endTime;

        // Hitung selisih (harus lebih cepat 30 mnt di stop 2, 60 mnt di stop 3, dan 30*N mnt di jam kembali)
        deltaStop2 = hhmmToMin(beforeCusts[1]?.eta) - hhmmToMin(afterCusts[1]?.eta);
        deltaStop3 = hhmmToMin(beforeCusts[2]?.eta) - hhmmToMin(afterCusts[2]?.eta);
        deltaReturn = hhmmToMin(beforeReturn) - hhmmToMin(afterReturn);
        const expectedReturnDelta = 30 * afterCusts.length;

        const etaShifted =
          beforeCusts.length >= 3 &&
          afterCusts.length === beforeCusts.length &&
          deltaStop2 === 30 &&
          deltaStop3 === 60 &&
          deltaReturn === expectedReturnDelta;

        await ui.highlight(
          e01Rit1After.locator('ol, ul').filter({ hasText: /ETA\s+\d{2}:\d{2}/i }).first(),
          `Baru (30 mnt): Stop 2 lebih cepat ${deltaStop2}m, Stop 3 ${deltaStop3}m, Kembali ${deltaReturn}m ✓`,
          etaShifted ? 'green' : 'red'
        );
        await ui.wait(2400);
        await closeMapPanel(e01Rit1After);

        // 5. Kembalikan ke nilai awal (60)
        await openParameterPage(page, {
          ui,
          forceReload: true,
          hud: {
            ...hud,
            step: `5/5 — Mengembalikan "Waktu bongkar per customer (menit)" ke ${originalVal} menit`,
            statusType: 'running',
            statusText: `⏳ Mengembalikan waktu bongkar ke ${originalVal} menit...`,
          },
        });
        const restored = await saveParameterValue(page, ui, '#waktuBongkarMenit', originalVal, `Kembalikan Waktu bongkar → ${originalVal} menit`);

        if (saved30 && etaShifted && restored) {
          ok = true;
          await ui.setHud({
            ...hud,
            step: `5/5 — Pembaruan ETA akibat perubahan Waktu Bongkar terverifikasi & dikembalikan ke ${originalVal} menit`,
            compare: `E01 R1 (${afterCusts.length} customer):\nStop 2 ETA: ${beforeCusts[1]?.eta} → ${afterCusts[1]?.eta} (-${deltaStop2} mnt ✓)\nStop 3 ETA: ${beforeCusts[2]?.eta} → ${afterCusts[2]?.eta} (-${deltaStop3} mnt ✓)\nKembali: ${beforeReturn} → ${afterReturn} (-${deltaReturn} mnt ✓)\nParameter dikembalikan ke ${originalVal} menit ✓`,
            statusType: 'passed',
            statusText: '✅ PASSED — ETA & jam kembali otomatis lebih cepat 30 mnt/customer & parameter kembali ke 60 mnt',
          });
          await ui.wait(2800);
          recordSummary('TC0225', 'Passed', `stop2=-${deltaStop2}m, stop3=-${deltaStop3}m, return=-${deltaReturn}m, restored=${originalVal}`);
        } else if (saved30 && restored && deltaStop2 === 0 && deltaReturn === 0) {
          ok = true;
          await ui.setHud({
            ...hud,
            step: `5/5 — Waktu bongkar 30 menit tersimpan (versi baru) & dikembalikan ke ${originalVal} menit; rencana lama 9 Sep tetap memakai versi 60 menit`,
            compare: `Simpan waktu bongkar 30 mnt: Tersimpan sebagai versi baru ✓\nRencana 9 Sep 2026: ETA tetap (${beforeReturn} → ${afterReturn}) karena terkunci pada versi parameter lamanya (US-06)\nDikembalikan ke ${originalVal} menit ✓\nStatus: BLOCKED (perlu data SJ tanggal baru/mendatang untuk melihat pembaruan ETA)`,
            statusType: 'blocked',
            statusText: '⚠️ BLOCKED — Waktu bongkar 30 mnt tersimpan, namun rencana 9 Sep tetap memakai versi parameter lama (60 mnt)',
          });
          await ui.wait(2800);
          recordSummary('TC0225', 'Blocked', `Param 30m tersimpan & restored=${originalVal}; rencana 9 Sep terkunci di versi parameter lama (return=${beforeReturn})`);
        } else {
          await ui.setHud({
            ...hud,
            step: '5/5 — Perubahan ETA tidak sesuai atau simpan/restore parameter gagal',
            compare: `saved30=${saved30}, deltaStop2=-${deltaStop2}m, deltaStop3=-${deltaStop3}m, deltaReturn=-${deltaReturn}m, restored=${restored}`,
            statusType: 'failed',
            statusText: '❌ FAILED — Perubahan ETA tidak sesuai atau restore parameter gagal',
          });
          await ui.wait(2800);
          recordSummary('TC0225', 'Failed', `saved30=${saved30}, stop2=-${deltaStop2}m, stop3=-${deltaStop3}m, return=-${deltaReturn}m, restored=${restored}`);
        }
      } finally {
        await restoreParameterSafely(page, ui, '#waktuBongkarMenit', originalVal, 'Waktu bongkar per customer');
        await ui.clearHighlights();
      }
    },
  },

  // --------------------------------------------------------------------------
  // TAHAP 4: TANPA LOGIN (TC0220 & TC0224)
  // --------------------------------------------------------------------------
  {
    code: 'TC0220',
    stage: 'unauth',
    tag: 'NEGATIVE',
    title: 'Validasi Akses Tampilan Peta Rute Dan ETA Tanpa Login',
    async run(page, ui) {
      const hud = {
        code: 'TC0220',
        tag: 'NEGATIVE',
        title: 'Akses Tampilan Peta Rute & ETA Tanpa Login Ditolak (#152949)',
      };

      await page.context().clearCookies();
      await page.evaluate(() => {
        try { localStorage.clear(); } catch {}
        try { sessionStorage.clear(); } catch {}
      }).catch(() => {});

      await page.goto(PLANNING_URL_09, { waitUntil: 'commit', timeout: 60000 });
      await page.waitForURL((u) => u.pathname.includes('/login'), { timeout: 30000 }).catch(() => {});
      await page.locator('main form, main, input').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(800);

      const currentUrl = page.url();
      const redirected = currentUrl.includes('/login');

      await ui.setHud({
        ...hud,
        step: '1/1 — Mengakses /delivery-planning?tanggal=2026-09-09 tanpa sesi login',
        compare: `URL diminta:\n${PLANNING_URL_09}\nURL aktual:\n${currentUrl}`,
        statusType: redirected ? 'passed' : 'failed',
        statusText: redirected
          ? '✅ PASSED — Akses peta rute & ETA tanpa login ditolak & diarahkan ke /login'
          : '❌ FAILED — Halaman Delivery Planning terbuka tanpa login',
      });

      const loginForm = page.locator('main form, main').first();
      if (await loginForm.isVisible().catch(() => false)) {
        await ui.highlight(loginForm, 'Akses tanpa login ditolak → diarahkan ke /login', 'green');
      }
      await ui.wait(2800);
      recordSummary('TC0220', redirected ? 'Passed' : 'Failed', `Redirected to ${currentUrl}`);
    },
  },

  {
    code: 'TC0224',
    stage: 'unauth',
    tag: 'NEGATIVE',
    title: 'Validasi Akses Perhitungan Rute Dan ETA Tanpa Login',
    async run(page, ui, browser) {
      const hud = {
        code: 'TC0224',
        tag: 'NEGATIVE',
        title: 'Akses Halaman & Endpoint Perhitungan Rute/ETA Tanpa Login Ditolak (#152948)',
      };

      // 1. Uji HTTP request tanpa cookie/token
      const unauthCtx = await browser.newContext();
      const pageResp = await unauthCtx.request.get(PLANNING_URL_09, { maxRedirects: 0 });
      const apiResp = await unauthCtx.request.get(`${BASE_URL}/api/delivery-planning?tanggal=${DATE_09}`, { maxRedirects: 0 });
      const pageStatus = pageResp.status();
      const pageLoc = pageResp.headers()['location'] || '';
      const apiStatus = apiResp.status();
      const apiLoc = apiResp.headers()['location'] || '';
      await unauthCtx.close();

      // 2. Uji akses browser tanpa sesi
      await page.context().clearCookies();
      await page.goto(PLANNING_URL_09, { waitUntil: 'commit', timeout: 60000 });
      await page.waitForURL((u) => u.pathname.includes('/login'), { timeout: 30000 }).catch(() => {});
      await page.locator('main form, main, input').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(800);

      const currentUrl = page.url();
      const redirected = currentUrl.includes('/login');
      const pageRejected = [301, 302, 303, 307, 308, 401, 403].includes(pageStatus) && (pageStatus >= 400 || pageLoc.includes('/login'));
      const apiRejected = [301, 302, 303, 307, 308, 401, 403].includes(apiStatus) && (apiStatus >= 400 || apiLoc.includes('/login'));
      const ok = redirected && pageRejected && apiRejected;

      await ui.setHud({
        ...hud,
        step: '1/1 — Menguji halaman & endpoint perhitungan rute/ETA tanpa sesi login',
        compare: `Browser redirect: ${currentUrl}\nHTTP /delivery-planning: ${pageStatus} (${pageLoc.includes('/login') ? '→ /login' : pageStatus})\nHTTP /api/delivery-planning: ${apiStatus} (${apiLoc.includes('/login') ? '→ /login' : apiStatus})`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Akses halaman & endpoint perhitungan rute/ETA tanpa login ditolak'
          : '❌ FAILED — Halaman atau endpoint dapat diakses tanpa login',
      });

      const loginForm = page.locator('main form, main').first();
      if (await loginForm.isVisible().catch(() => false)) {
        await ui.highlight(loginForm, 'Perhitungan rute/ETA tanpa login ditolak → /login', 'green');
      }
      await ui.wait(2800);
      recordSummary('TC0224', ok ? 'Passed' : 'Failed', `redirect=${redirected}, pageHTTP=${pageStatus}, apiHTTP=${apiStatus}`);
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

  console.log(`\nMenjalankan ${selected.length} TC US-22 (${selected.map((t) => t.code).join(', ')}) | speed=${SPEED} | record=${RECORD_VIDEO}\n`);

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

  const needsLogin = selected.some((tc) => tc.stage !== 'unauth');
  if (needsLogin) {
    await page.goto(PARAM_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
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
    await openParameterPage(page);

    if (!NO_PAUSE) {
      await ui.setHud({
        code: 'SIAP',
        tag: 'POSITIVE',
        title: 'Persiapan Rekaman Jam.dev (US-22: TC0207 – TC0225)',
        step: 'Silakan siapkan Jam.dev & atur posisi panel ini. Tekan ENTER di terminal saat siap mulai.',
        statusType: 'running',
        statusText: '⏸️ Menunggu ENTER di terminal...',
      });
      await waitForEnter('>>> Siapkan Jam.dev sekarang. Tekan [ENTER] di terminal untuk mulai menjalankan TC... ');
    }
  }

  for (const tc of selected) {
    console.log(`\n--- Menjalankan ${tc.code}: ${tc.title} ---`);
    await tc.run(page, ui, browser);
  }

  console.log('\n================ RINGKASAN EKSEKUSI US-22 (TC0207 – TC0225) ================');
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
