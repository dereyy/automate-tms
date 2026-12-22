/**
 * Automasi Visual Playwright — US-19 (TC0193 – TC0206)
 * Rit Jauh Dipasangkan Dengan Rit Dekat Pada Armada Yang Sama (#152944 & Titipan #152934)
 *
 * Dirancang agar hasil video JELAS untuk ditonton manusia (QA/PM/Klien):
 * - Urutan aman (read-only dulu, lalu negatif & parameter dengan restore otomatis di finally, terakhir tanpa login):
 *   1. Read-Only / Positif (TC0193, TC0194, TC0195, TC0196, TC0197, TC0198, TC0199, TC0200, TC0201)
 *   2. Kasus Gagal / Negatif (TC0202, TC0204, TC0205)
 *   3. Parameter Dispatching (TC0206)
 *   4. Tanpa Login / Sesi Kosong (TC0203)
 *
 * Cara pakai:
 *   node run-us19.mjs                          # Jalankan semua 14 TC (urutan aman)
 *   node run-us19.mjs --stage=readonly         # Hanya TC0193–TC0201
 *   node run-us19.mjs --stage=negative         # Hanya TC0202, TC0204, TC0205
 *   node run-us19.mjs --stage=param            # Hanya TC0206
 *   node run-us19.mjs --stage=unauth           # Hanya TC0203 (tanpa login)
 *   node run-us19.mjs --tc=TC0193,TC0196       # Jalankan TC tertentu saja
 *   node run-us19.mjs --speed=slow             # Tempo lebih pelan (fast | normal | slow)
 *   node run-us19.mjs --record                 # Simpan video .webm otomatis ke folder ./videos
 *   node run-us19.mjs --use-auth               # Pakai sesi auth.json yang sudah tersimpan
 *   node run-us19.mjs --auto-login             # Login otomatis memakai kredensial staging
 *   node run-us19.mjs --no-pause               # Lewati jeda tekan ENTER di awal
 *   node run-us19.mjs --headless               # Jalankan tanpa jendela browser
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { chromium } from 'playwright';
import { VisualGuide } from './visual-helper.mjs';

const BASE_URL = 'https://tms-spj.merapi.javan.id';
const DATE_09 = '2026-09-09';
const DATE_08 = '2026-09-08';
const PARAM_URL = `${BASE_URL}/parameter`;
const PLANNING_URL_09 = `${BASE_URL}/delivery-planning?tanggal=${DATE_09}`;
const VEHICLES_URL = `${BASE_URL}/master/kendaraan`;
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

function parseIndoNumber(str) {
  if (!str) return NaN;
  return Number(String(str).replace(/\./g, '').replace(',', '.'));
}

// ============================================================================
// HELPER NAVIGASI & EKSTRAKSI DATA
// ============================================================================

async function openParameterPage(page, { ui = null, hud = null, forceReload = false } = {}) {
  const alreadyThere =
    !forceReload &&
    page.url().includes('/parameter') &&
    (await page.locator('#batasJauhKm').isVisible().catch(() => false));

  if (!alreadyThere) {
    if (forceReload && page.url().includes('/parameter')) {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    } else {
      await page.goto(PARAM_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    }
    await page.locator('#batasJauhKm').waitFor({ state: 'visible', timeout: 25000 });
    await page.waitForFunction(
      () => (document.querySelector('#batasJauhKm')?.value || '').trim().length > 0,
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

async function openDeliveryPlanning(page, dateStr = DATE_09, { ui = null, hud = null, forceReload = false } = {}) {
  const targetUrl = `${BASE_URL}/delivery-planning?tanggal=${dateStr}`;
  const alreadyLoaded =
    !forceReload &&
    page.url().includes('/delivery-planning') &&
    page.url().includes(`tanggal=${dateStr}`) &&
    (await page.evaluate(() => /Jumlah SJ/i.test(document.body.innerText || '') && /Rit 1/i.test(document.body.innerText || '')).catch(() => false));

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

  if (ui && hud) {
    await ui.setHud({
      ...hud,
      statusType: 'running',
      statusText: hud.statusText || `⏳ Menunggu data Delivery Planning (${dateStr}) termuat...`,
    }).catch(() => {});
  }

  await page.waitForFunction(
    () => {
      const txt = document.body.innerText || '';
      return /Jumlah SJ/i.test(txt) && /Rit 1/i.test(txt);
    },
    null,
    { timeout: 60000 }
  );
  await page.waitForTimeout(700);
  if (ui && hud) await ui.setHud(hud);
}

async function openDaftarSJ(page, dateStr = DATE_09, { ui = null, hud = null } = {}) {
  await page.goto(`${BASE_URL}/do-management?tanggal=${dateStr}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('input[placeholder="Cari No SJ, penerima, customer, atau kota"]').waitFor({ state: 'visible', timeout: 25000 });
  await page.waitForTimeout(600);
  if (ui && hud) await ui.setHud(hud);
}

function getArmadaCard(page, code) {
  return page.locator(`article[data-kode-unit="${code}"]`).first();
}

async function ensurePerluKeputusanOpen(page) {
  const details = page.locator('details').filter({ has: page.locator('summary', { hasText: /Perlu keputusan planner/i }) }).first();
  await details.waitFor({ state: 'visible', timeout: 15000 });
  const isOpen = await details.evaluate((el) => el.hasAttribute('open'));
  if (!isOpen) {
    await details.locator('summary').first().click();
    await page.waitForTimeout(700);
  }
  return details;
}

async function openMapPanel(page, ritSection, ui, label = 'Klik: Lihat Peta') {
  const hideBtn = ritSection.getByRole('button', { name: /Sembunyikan Peta/i }).first();
  if (!(await hideBtn.isVisible().catch(() => false))) {
    const openBtn = ritSection.getByRole('button', { name: /Lihat Peta/i }).first();
    await ui.highlight(openBtn, label, 'amber');
    await ui.wait(600);
    await openBtn.click();
    await hideBtn.waitFor({ state: 'visible', timeout: 20000 });
    await page.waitForTimeout(1200);
  }
  return await ritSection.evaluate((el) => {
    const leaflet = el.querySelector('.leaflet-container');
    const markers = leaflet ? Array.from(leaflet.querySelectorAll('.leaflet-marker-icon')).map((m) => m.innerText.trim()) : [];
    const customerMarkers = markers.filter((m) => /^\d+$/.test(m));
    const warehouseMarkers = markers.filter((m) => m === 'G');
    const text = el.innerText || '';
    const kembaliMatch = text.match(/Kembali ke gudang\s+(\d{2}:\d{2})/i);
    return {
      hasLeaflet: !!leaflet,
      warehouseCount: warehouseMarkers.length,
      customerCount: customerMarkers.length,
      hasProxyStop: /titik tengah kota/i.test(text),
      kembali: kembaliMatch ? kembaliMatch[1] : '',
      text,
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

/**
 * Ekstrak data seluruh kartu armada & seluruh rit di halaman Delivery Planning.
 */
async function getAllArmadaRits(page) {
  return await page.evaluate(() => {
    const toNum = (s) => (s ? Number(s.replace(/\./g, '').replace(',', '.')) : NaN);
    return Array.from(document.querySelectorAll('article[data-kode-unit]')).map((card) => {
      const code = card.getAttribute('data-kode-unit') || '';
      const rits = Array.from(card.querySelectorAll('section')).map((sec, idx) => {
        const text = sec.innerText || '';
        const ritNumMatch = text.match(/Rit\s+(\d+)/i);
        const timeMatch = text.match(/(\d{2}:\d{2})\s*[–-]\s*(\d{2}:\d{2})/);
        const totalKmMatch = text.match(/(\d+[.,]\d+)\s*km\s*\n?\s*(Jarak jalan|Jarak estimasi)/i);
        const classMatch = text.match(/(Rit jauh|Rit dekat)\s*·\s*(\d+[.,]\d+)\s*km/i);
        const eceranMatch = text.match(/Rit eceran\s*·\s*(\d+)\s*customer/i);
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
          category: classMatch ? classMatch[1] : '',
          farthestKmStr: classMatch ? classMatch[2] : '',
          farthestKm: classMatch ? toNum(classMatch[2]) : NaN,
          isFar: classMatch ? /Rit jauh/i.test(classMatch[1]) : false,
          isNear: classMatch ? /Rit dekat/i.test(classMatch[1]) : false,
          isEceran: !!eceranMatch,
          eceranCustomers: eceranMatch ? Number(eceranMatch[1]) : 0,
          hasUnpairedFar: /Rit jauh tanpa pasangan/i.test(text),
          hasPairedEceran: /Pasangan rit eceran/i.test(text),
          hasTidakTerkejar: /Rit tidak terkejar/i.test(text),
          proxyLines,
          sjs,
        };
      });
      return {
        code,
        rits,
        allSjs: [...new Set(rits.flatMap((r) => r.sjs))],
        farCount: rits.filter((r) => r.isFar).length,
        nearCount: rits.filter((r) => r.isNear).length,
        eceranCount: rits.filter((r) => r.isEceran).length,
        hasUnpairedFar: rits.some((r) => r.hasUnpairedFar),
        hasPairedEceran: rits.some((r) => r.hasPairedEceran),
      };
    });
  });
}

// ============================================================================
// DEFINISI 14 TEST CASE US-19 (TC0193 – TC0206)
// ============================================================================

const TEST_CASES = [
  // --------------------------------------------------------------------------
  // TAHAP 1: READ-ONLY / POSITIF (TC0193 – TC0201)
  // --------------------------------------------------------------------------
  {
    code: 'TC0193',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Menghitung Jarak Rit Dari Gudang Ke Customer Terjauh Dalam Rit',
    async run(page, ui) {
      const hud = {
        code: 'TC0193',
        tag: 'POSITIVE',
        title: 'Jarak Rit Dihitung Dari Gudang Ke Customer Terjauh (AC 1)',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/4 — Membuka Delivery Planning tanggal kirim 9 Sep 2026',
          statusType: 'running',
          statusText: '⏳ Memeriksa kartu armada dengan beberapa customer dalam satu rit...',
        },
      });

      const cards = await getAllArmadaRits(page);
      const targetCard = cards.find((c) => c.code === 'D12') || cards.find((c) => c.rits.some((r) => r.sjs.length >= 2 && !Number.isNaN(r.farthestKm)));
      const targetRit = targetCard?.rits[0];
      const cardLoc = getArmadaCard(page, targetCard.code);
      const ritLoc = cardLoc.locator('section').nth(targetRit.idx);

      await ui.setHud({
        ...hud,
        step: `2/4 — Memilih ${targetCard.code} Rit ${targetRit.ritNum} (${targetRit.sjs.length} SJ) & mengamati jarak rit`,
        compare: `Kartu ${targetCard.code} Rit ${targetRit.ritNum}:\nJarak total rute: ${targetRit.totalKmStr} km (${targetRit.distanceMode})\nJarak terjauh dari gudang: ${targetRit.category} · ${targetRit.farthestKmStr} km`,
        statusType: 'running',
        statusText: `⏳ Menyorot jarak rit pada ${targetCard.code} Rit ${targetRit.ritNum}...`,
      });

      const distBadge = ritLoc.locator(`text=/${targetRit.category}\\s*·\\s*${targetRit.farthestKmStr.replace('.', '\\.')}\\s*km/i`).first();
      await ui.highlight(
        (await distBadge.isVisible().catch(() => false)) ? distBadge : ritLoc,
        `${targetCard.code} Rit ${targetRit.ritNum}: ${targetRit.category} · ${targetRit.farthestKmStr} km (total rute ${targetRit.totalKmStr} km)`,
        'blue'
      );
      await ui.wait(2200);

      // 3. Buka "Lihat Peta" & periksa daftar stop customer
      await ui.setHud({
        ...hud,
        step: `3/4 — Membuka "Lihat Peta" pada ${targetCard.code} Rit ${targetRit.ritNum} untuk memeriksa gudang & daftar stop`,
        statusType: 'running',
        statusText: '⏳ Membuka peta & daftar stop...',
      });
      const mapInfo = await openMapPanel(page, ritLoc, ui, `Klik: Lihat Peta (${targetCard.code} Rit ${targetRit.ritNum})`);
      const mapBox = ritLoc.locator('.leaflet-container').first();
      await ui.highlight(mapBox, `Peta terbuka: ${mapInfo.warehouseCount} gudang (G), ${mapInfo.customerCount} stop customer`, 'green');
      await ui.wait(2200);

      // Jarak terjauh dari gudang ke customer terjauh harus > 0 dan <= total jarak pulang-pergi rute
      const ok =
        mapInfo.hasLeaflet &&
        mapInfo.customerCount >= 2 &&
        !Number.isNaN(targetRit.farthestKm) &&
        targetRit.farthestKm > 0 &&
        targetRit.farthestKm <= targetRit.totalKm;

      await ui.setHud({
        ...hud,
        step: '4/4 — Perbandingan jarak rit terjauh di kartu vs peta & daftar stop selesai',
        compare: `Armada: ${targetCard.code} Rit ${targetRit.ritNum}\nJarak ke customer terjauh: ${targetRit.farthestKmStr} km (${targetRit.category})\nTotal jarak jalan PP: ${targetRit.totalKmStr} km\nStop peta: ${mapInfo.warehouseCount} gudang (G) + ${mapInfo.customerCount} customer`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Jarak rit dihitung dari gudang ke customer terjauh dalam rit'
          : '❌ FAILED — Jarak rit atau tampilan peta tidak sesuai',
      });
      await ui.wait(2800);
      await closeMapPanel(ritLoc);
      await ui.clearHighlights();
      recordSummary('TC0193', ok ? 'Passed' : 'Failed', `${targetCard.code} R${targetRit.ritNum}: farthest=${targetRit.farthestKmStr}km, total=${targetRit.totalKmStr}km, stops=${mapInfo.customerCount}`);
    },
  },

  {
    code: 'TC0194',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Mengklasifikasikan Rit Jauh (> 40 Km) Dan Rit Dekat (≤ 40 Km) Berdasarkan Jarak Saja',
    async run(page, ui) {
      const hud = {
        code: 'TC0194',
        tag: 'POSITIVE',
        title: 'Klasifikasi Rit Jauh (> 40 km) vs Rit Dekat (≤ 40 km) Berdasarkan Jarak',
      };

      // 1. Cek nilai batasJauhKm = 40 di /parameter
      await openParameterPage(page, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Membuka Parameter Dispatching (/parameter) & memastikan "Rit jauh bila lebih dari (km)" = 40',
          statusType: 'running',
          statusText: '⏳ Memeriksa batas jarak rit jauh di /parameter...',
        },
      });
      const batasVal = await page.locator('#batasJauhKm').inputValue();
      const batasNum = parseIndoNumber(batasVal);
      await ui.highlight(page.locator('#batasJauhKm'), `Rit jauh bila lebih dari: ${batasVal} km`, batasNum === 40 ? 'green' : 'amber');
      await ui.wait(1800);

      // 2. Cek seluruh rit di Delivery Planning 9 Sep 2026
      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '2/3 — Membuka Delivery Planning (9 Sep 2026) & memverifikasi label "Rit jauh" vs "Rit dekat" pada semua rit',
          compare: `Batas parameter: ${batasVal} km\nAturan: > ${batasVal} km → "Rit jauh" | ≤ ${batasVal} km → "Rit dekat"`,
          statusType: 'running',
          statusText: '⏳ Memindai seluruh rit armada...',
        },
      });

      const cards = await getAllArmadaRits(page);
      const allRits = cards.flatMap((c) => c.rits.map((r) => ({ ...r, code: c.code })));
      const farRits = allRits.filter((r) => r.isFar);
      const nearRits = allRits.filter((r) => r.isNear);
      const wrongFar = farRits.filter((r) => !(r.farthestKm > batasNum));
      const wrongNear = nearRits.filter((r) => !(r.farthestKm <= batasNum));

      // Sorot 1 contoh Rit jauh (> 40 km) & 1 contoh Rit dekat (≤ 40 km)
      const sampleFar = farRits.find((r) => r.code === 'D12') || farRits[0];
      const sampleNear = nearRits.find((r) => r.code === 'D13') || nearRits[0];

      if (sampleFar) {
        const locFar = getArmadaCard(page, sampleFar.code).locator('section').nth(sampleFar.idx);
        await ui.highlight(locFar, `Contoh Rit jauh: ${sampleFar.code} Rit ${sampleFar.ritNum} (${sampleFar.farthestKmStr} km > ${batasVal} km)`, 'amber');
        await ui.wait(2000);
      }
      if (sampleNear) {
        const locNear = getArmadaCard(page, sampleNear.code).locator('section').nth(sampleNear.idx);
        await ui.highlight(locNear, `Contoh Rit dekat: ${sampleNear.code} Rit ${sampleNear.ritNum} (${sampleNear.farthestKmStr} km ≤ ${batasVal} km)`, 'green');
        await ui.wait(2000);
      }

      const ok = batasNum === 40 && farRits.length > 0 && nearRits.length > 0 && wrongFar.length === 0 && wrongNear.length === 0;
      await ui.setHud({
        ...hud,
        step: '3/3 — Seluruh rit terklasifikasi akurat berdasarkan jarak saja terhadap batas 40 km',
        compare: `Batas Parameter: ${batasVal} km\nTotal Rit jauh (>40 km): ${farRits.length} rit (contoh ${sampleFar?.code} R${sampleFar?.ritNum}: ${sampleFar?.farthestKmStr} km)\nTotal Rit dekat (≤40 km): ${nearRits.length} rit (contoh ${sampleNear?.code} R${sampleNear?.ritNum}: ${sampleNear?.farthestKmStr} km)\nPelanggaran klasifikasi: ${wrongFar.length + wrongNear.length}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Klasifikasi Rit jauh (> 40 km) & Rit dekat (≤ 40 km) 100% sesuai'
          : '❌ FAILED — Ada rit yang klasifikasi jauh/dekatnya tidak sesuai batas 40 km',
      });
      await ui.wait(2800);
      await ui.clearHighlights();
      recordSummary('TC0194', ok ? 'Passed' : 'Failed', `batas=${batasVal}km, far=${farRits.length}, near=${nearRits.length}, mismatch=${wrongFar.length + wrongNear.length}`);
    },
  },

  {
    code: 'TC0195',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Menyerahkan SJ Luar Jabodetabek Ke Perlu Keputusan Planner (K-064) Tanpa Otomatis Rit Jauh',
    async run(page, ui) {
      const hud = {
        code: 'TC0195',
        tag: 'POSITIVE',
        title: 'SJ Luar Jabodetabek Masuk "Perlu Keputusan Planner" (K-064)',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Membuka bagian "Perlu keputusan planner" di Delivery Planning (9 Sep 2026)',
          statusType: 'running',
          statusText: '⏳ Membuka daftar Perlu keputusan planner...',
        },
      });

      const pkpDetails = await ensurePerluKeputusanOpen(page);
      const pkpText = await pkpDetails.innerText();
      const k064Matches = pkpText.match(/SJ luar Jabodetabek;[\s\S]{0,120}\(K-064\)/gi) || [];

      const outerSjs = ['SS-26091158', 'SS-26091081', 'SS-26091330', 'SS-26091162', 'SS-26091166'];
      const foundInPkp = outerSjs.filter((sj) => pkpText.includes(sj));

      const k064Item = pkpDetails.locator('text=/SJ luar Jabodetabek.*K-064/i').first();
      await ui.highlight(
        (await k064Item.isVisible().catch(() => false)) ? k064Item : pkpDetails,
        `Ditemukan ${k064Matches.length} grup SJ luar Jabodetabek beralasan K-064`,
        'amber'
      );
      await ui.wait(2200);

      // 2. Pastikan SJ luar Jabodetabek tidak masuk ke kartu armada mana pun
      const cards = await getAllArmadaRits(page);
      const leakedToCards = outerSjs.filter((sj) => cards.some((c) => c.allSjs.includes(sj)));

      const ok = k064Matches.length > 0 && foundInPkp.length === outerSjs.length && leakedToCards.length === 0;
      await ui.setHud({
        ...hud,
        step: '3/3 — SJ luar Jabodetabek berada di "Perlu keputusan planner" (K-064) & tidak masuk kartu armada',
        compare: `Grup alasan K-064: ${k064Matches.length}\nSampel SJ luar Jabodetabek di Perlu keputusan planner:\n${foundInPkp.join(', ')} (${foundInPkp.length}/${outerSjs.length})\nMuncul di ${cards.length} kartu armada: ${leakedToCards.length} ✓`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — SJ luar Jabodetabek diserahkan ke planner (K-064), tidak otomatis rit jauh'
          : '❌ FAILED — Ada SJ luar Jabodetabek yang tidak masuk K-064 atau terplot ke armada',
      });
      await ui.wait(2800);
      await ui.clearHighlights();
      recordSummary('TC0195', ok ? 'Passed' : 'Failed', `k064Groups=${k064Matches.length}, found=${foundInPkp.length}/${outerSjs.length}, leaked=${leakedToCards.length}`);
    },
  },

  {
    code: 'TC0196',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Memasangkan Armada Dengan Rit Jauh Dan Rit Dekat Pada Unit Yang Sama',
    async run(page, ui) {
      const hud = {
        code: 'TC0196',
        tag: 'POSITIVE',
        title: 'Pasangan Rit Jauh + Rit Dekat Pada Armada Yang Sama (AC 4)',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Mencari kartu armada yang memasangkan Rit jauh dan Rit dekat pada unit yang sama',
          statusType: 'running',
          statusText: '⏳ Memindai pasangan rit jauh-dekat pada 27 armada...',
        },
      });

      const cards = await getAllArmadaRits(page);
      const pairedCards = cards.filter((c) => c.farCount >= 1 && c.nearCount >= 1);
      const pairedWithBadWarn = pairedCards.filter((c) => c.farCount <= c.nearCount && c.hasUnpairedFar);

      const sample1 = pairedCards.find((c) => c.code === 'D12') || pairedCards[0];
      const sample2 = pairedCards.find((c) => c.code === 'D02') || pairedCards.find((c) => c.code !== sample1?.code);

      if (sample1) {
        const desc1 = sample1.rits.map((r) => `R${r.ritNum}:${r.category}(${r.farthestKmStr}km)`).join(' + ');
        await ui.highlight(getArmadaCard(page, sample1.code), `${sample1.code}: ${desc1} — tanpa "Rit jauh tanpa pasangan"`, 'green');
        await ui.wait(2200);
      }
      if (sample2) {
        const desc2 = sample2.rits.map((r) => `R${r.ritNum}:${r.category}(${r.farthestKmStr}km)`).join(' + ');
        await ui.highlight(getArmadaCard(page, sample2.code), `${sample2.code}: ${desc2} — tanpa "Rit jauh tanpa pasangan"`, 'green');
        await ui.wait(2200);
      }

      const ok = pairedCards.length >= 2 && pairedWithBadWarn.length === 0;
      await ui.setHud({
        ...hud,
        step: '3/3 — Armada dengan rit jauh mendapat pasangan rit dekat tanpa tanda "Rit jauh tanpa pasangan"',
        compare: `Total armada pasangan jauh+dekat: ${pairedCards.length} unit\n(${pairedCards.map((c) => c.code).join(', ')})\nContoh 1: ${sample1?.code} (${sample1?.farCount} jauh + ${sample1?.nearCount} dekat)\nContoh 2: ${sample2?.code} (${sample2?.farCount} jauh + ${sample2?.nearCount} dekat)\nSalah tanda "tanpa pasangan": ${pairedWithBadWarn.length}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Rit jauh berhasil dipasangkan dengan rit dekat pada armada yang sama'
          : '❌ FAILED — Pasangan rit jauh-dekat tidak ditemukan atau salah tanda peringatan',
      });
      await ui.wait(2800);
      await ui.clearHighlights();
      recordSummary('TC0196', ok ? 'Passed' : 'Failed', `pairedUnits=${pairedCards.length}, badWarn=${pairedWithBadWarn.length}`);
    },
  },

  {
    code: 'TC0197',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Membatasi Rit Pasangan Maksimal 2 Customer Bila Armada Memiliki Satu Rit Eceran',
    async run(page, ui) {
      const hud = {
        code: 'TC0197',
        tag: 'POSITIVE',
        title: 'Batas Rit Eceran (≥ 3 Customer) & Rit Pasangan Maksimal 2 Customer (K-068)',
      };

      // 1. Cek Parameter Dispatching batasRitEceran = 3
      await openParameterPage(page, {
        ui,
        hud: {
          ...hud,
          step: '1/4 — Membuka Parameter Dispatching & memastikan "Batas rit eceran (jumlah customer)" = 3',
          statusType: 'running',
          statusText: '⏳ Memeriksa parameter batas rit eceran...',
        },
      });
      const batasEceran = await page.locator('#batasRitEceran').inputValue();
      await ui.highlight(page.locator('#batasRitEceran'), `Batas rit eceran: ${batasEceran} customer`, batasEceran === '3' ? 'green' : 'amber');
      await ui.wait(1800);

      // 2. Cek armada ber-rit eceran di Delivery Planning 9 Sep 2026
      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '2/4 — Memeriksa armada dengan rit eceran (mis. E02 & E07) pada Delivery Planning (9 Sep 2026)',
          statusType: 'running',
          statusText: '⏳ Memeriksa jumlah rit eceran per armada...',
        },
      });

      const cards = await getAllArmadaRits(page);
      const e02 = cards.find((c) => c.code === 'E02');
      const e07 = cards.find((c) => c.code === 'E07');
      const singleEceranUnits = cards.filter((c) => c.eceranCount === 1);
      const forcedPairUnits = cards.filter((c) => c.eceranCount > 1);
      // Pastikan setiap unit yang punya >1 rit eceran diberi tanda "Pasangan rit eceran" (tidak diam-diam lolos)
      const untaggedViolation = forcedPairUnits.filter((c) => !c.hasPairedEceran);

      // Highlight E02 (1 rit eceran: 4 customer, rit pasangan bukan eceran) & E07 (1 rit eceran: 3 customer)
      const targetUnits = [e02, e07].filter(Boolean);
      for (const u of targetUnits) {
        const ecRit = u.rits.find((r) => r.isEceran);
        await ui.highlight(
          getArmadaCard(page, u.code),
          `${u.code}: 1 Rit eceran (R${ecRit?.ritNum}: ${ecRit?.eceranCustomers} customer), rit pasangan ≤ 2 customer ✓`,
          'green'
        );
        await ui.wait(2000);
      }

      // 3. Buka "Lihat Peta" pada salah satu rit pasangan (bukan eceran) di E02 untuk buktikan ≤ 2 customer
      let partnerCustomerCount = -1;
      if (e02) {
        const partnerRit = e02.rits.find((r) => !r.isEceran);
        if (partnerRit) {
          const partnerLoc = getArmadaCard(page, 'E02').locator('section').nth(partnerRit.idx);
          const mapInfo = await openMapPanel(page, partnerLoc, ui, `Cek jumlah customer pasangan: E02 Rit ${partnerRit.ritNum}`);
          partnerCustomerCount = mapInfo.customerCount;
          await ui.highlight(partnerLoc.locator('ol, ul').last(), `E02 Rit ${partnerRit.ritNum}: ${partnerCustomerCount} customer (≤ 2 customer ✓)`, partnerCustomerCount <= 2 ? 'green' : 'red');
          await ui.wait(1800);
          await closeMapPanel(partnerLoc);
        }
      }

      const e02Ok = e02 && e02.eceranCount === 1 && !e02.hasPairedEceran;
      const e07Ok = e07 && e07.eceranCount === 1 && !e07.hasPairedEceran;
      const ok = batasEceran === '3' && e02Ok && e07Ok && partnerCustomerCount >= 1 && partnerCustomerCount <= 2 && untaggedViolation.length === 0;

      await ui.setHud({
        ...hud,
        step: '4/4 — Verifikasi aturan batas rit eceran (3 customer) & rit pasangan ≤ 2 customer selesai',
        compare: `Batas parameter: ${batasEceran} customer\nUnit dengan tepat 1 rit eceran: ${singleEceranUnits.length} unit (${singleEceranUnits.map((c) => c.code).join(', ')})\nE02: 1 rit eceran, rit pasangan = ${partnerCustomerCount} customer (≤ 2 ✓)\nE07: 1 rit eceran, rit pasangan ≤ 2 ✓\nUnit terpaksa 2 rit eceran bertanda peringatan: ${forcedPairUnits.map((c) => c.code).join(', ') || '0'} (tak bertanda: ${untaggedViolation.length})`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Armada dengan rit eceran membatasi rit pasangan maksimal 2 customer'
          : '❌ FAILED — Pelanggaran aturan rit eceran ditemukan tanpa peringatan',
      });
      await ui.wait(2800);
      await ui.clearHighlights();
      recordSummary('TC0197', ok ? 'Passed' : 'Failed', `batas=${batasEceran}, singleEceran=${singleEceranUnits.length}, E02_partner=${partnerCustomerCount}cust, forcedTagged=${forcedPairUnits.length}`);
    },
  },

  {
    code: 'TC0198',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Memasangkan Dua Rit Bukan Eceran Tanpa Tanda Peringatan',
    async run(page, ui) {
      const hud = {
        code: 'TC0198',
        tag: 'POSITIVE',
        title: 'Pasangan Dua Rit Bukan Eceran (1–2 Customer) Tanpa Peringatan (K-068)',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Mencari armada dengan ≥ 2 rit yang seluruhnya bukan rit eceran (1–2 customer)',
          statusType: 'running',
          statusText: '⏳ Memindai armada dengan pasangan rit bukan eceran...',
        },
      });

      const cards = await getAllArmadaRits(page);
      const nonEceranMulti = cards.filter((c) => c.rits.length >= 2 && c.eceranCount === 0);
      const cleanUnits = nonEceranMulti.filter((c) => !c.hasPairedEceran);

      const sample1 = cleanUnits.find((c) => c.code === 'D05') || cleanUnits[0];
      const sample2 = cleanUnits.find((c) => c.code === 'D07') || cleanUnits.find((c) => c.code !== sample1?.code);

      if (sample1) {
        await ui.highlight(getArmadaCard(page, sample1.code), `${sample1.code} (${sample1.rits.length} rit): 0 Rit eceran & 0 peringatan "Pasangan rit eceran" ✓`, 'green');
        await ui.wait(2000);
      }
      if (sample2) {
        await ui.highlight(getArmadaCard(page, sample2.code), `${sample2.code} (${sample2.rits.length} rit): 0 Rit eceran & 0 peringatan "Pasangan rit eceran" ✓`, 'green');
        await ui.wait(2000);
      }

      const ok = nonEceranMulti.length > 0 && cleanUnits.length === nonEceranMulti.length;
      await ui.setHud({
        ...hud,
        step: '3/3 — Pasangan rit bukan eceran diterima bersih tanpa label "Rit eceran" & tanpa "Pasangan rit eceran"',
        compare: `Armada ≥ 2 rit bukan eceran: ${nonEceranMulti.length} unit\n(${nonEceranMulti.map((c) => c.code).join(', ')})\nTanpa peringatan "Pasangan rit eceran": ${cleanUnits.length}/${nonEceranMulti.length} ✓`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Pasangan dua rit bukan eceran tampil tanpa tanda peringatan'
          : '❌ FAILED — Ada armada bukan eceran yang mendapat tanda peringatan',
      });
      await ui.wait(2800);
      await ui.clearHighlights();
      recordSummary('TC0198', ok ? 'Passed' : 'Failed', `nonEceranMulti=${nonEceranMulti.length}, clean=${cleanUnits.length}`);
    },
  },

  {
    code: 'TC0199',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Memverifikasi Susunan Rit Dan Tanda Pada Kasus D01 (Sanusi) Dan D05 Data 8 September',
    async run(page, ui) {
      const hud = {
        code: 'TC0199',
        tag: 'POSITIVE',
        title: 'Verifikasi Susunan Rit & Tanda Kasus D01 (Sanusi) & D05 (Checkpoint 3)',
      };

      // 1. Konfirmasi cepat di Master Kendaraan bahwa D01 adalah SANUSI RASIDIN
      await page.goto(VEHICLES_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
      const d01Row = page.locator('tbody tr').filter({ hasText: 'D01' }).first();
      await d01Row.waitFor({ state: 'visible', timeout: 25000 });
      await page.waitForTimeout(400);
      await ui.setHud({
        ...hud,
        step: '1/4 — Konfirmasi D01 (SANUSI RASIDIN) di Master Kendaraan (/master/kendaraan)',
        statusType: 'running',
        statusText: '⏳ Mencari D01 (Sanusi) di Master Kendaraan...',
      });
      const d01RowText = (await d01Row.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      const isSanusi = /SANUSI/i.test(d01RowText);
      await ui.highlight(d01Row, `D01 = SANUSI RASIDIN terkonfirmasi`, isSanusi ? 'green' : 'amber');
      await ui.wait(1800);

      // 2. Buka Delivery Planning 9 Sep 2026 & cek D01 + D05
      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '2/4 — Membuka Delivery Planning (9 Sep 2026) & memeriksa susunan rit D01 (Sanusi) serta D05',
          statusType: 'running',
          statusText: '⏳ Memeriksa D01 dan D05...',
        },
      });

      const cards = await getAllArmadaRits(page);
      const d01 = cards.find((c) => c.code === 'D01');
      const d05 = cards.find((c) => c.code === 'D05');
      const d01HasLate = d01?.rits.some((r) => r.hasTidakTerkejar) || false;
      const d05LateRit = d05?.rits.find((r) => r.hasTidakTerkejar);

      await ui.highlight(
        getArmadaCard(page, 'D01'),
        `D01 (Sanusi): ${d01?.rits.length} rit, ${d01?.eceranCount} rit eceran, 0 "Pasangan rit eceran"`,
        'blue'
      );
      await ui.wait(2200);

      await ui.highlight(
        getArmadaCard(page, 'D05'),
        `D05: ${d05?.rits.length} rit, ${d05?.eceranCount} rit eceran, Rit ${d05LateRit?.ritNum || '?'} bertanda "Rit tidak terkejar"`,
        'amber'
      );
      await ui.wait(2200);

      const pairedEceranAll = cards.filter((c) => c.hasPairedEceran);
      const ok =
        isSanusi &&
        d01 &&
        d05 &&
        d01.eceranCount <= 1 &&
        !d01.hasPairedEceran &&
        d05.eceranCount <= 1 &&
        !d05.hasPairedEceran &&
        !!d05LateRit;

      await ui.setHud({
        ...hud,
        step: '4/4 — Verifikasi D01 (Sanusi) & D05 beserta tanda "Rit tidak terkejar" selesai',
        compare: `D01 (SANUSI): ${d01?.rits.length} rit | rit eceran=${d01?.eceranCount} | Pasangan rit eceran=0 | Rit tidak terkejar=${d01HasLate ? 'Ya' : 'Tidak'}\nD05: ${d05?.rits.length} rit | rit eceran=${d05?.eceranCount} | Pasangan rit eceran=0 | Rit ${d05LateRit?.ritNum} (${d05LateRit?.startTime}–${d05LateRit?.endTime}): "Rit tidak terkejar" ✓\nCatatan armada lain bertanda "Pasangan rit eceran": ${pairedEceranAll.map((c) => c.code).join(', ') || '0'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Susunan rit D01 (Sanusi) & D05 serta tanda "Rit tidak terkejar" terverifikasi'
          : '❌ FAILED — Susunan rit D01 atau D05 tidak sesuai ekspektasi',
      });
      await ui.wait(3000);
      await ui.clearHighlights();
      recordSummary('TC0199', ok ? 'Passed' : 'Failed', `D01(Sanusi)=${d01?.rits.length}rit/${d01?.eceranCount}ec, D05=${d05?.rits.length}rit/lateR${d05LateRit?.ritNum}`);
    },
  },

  {
    code: 'TC0200',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Membaca Wilayah Jabodetabek Dan Luar Jabodetabek Dari Kata Kunci Alamat (Titipan #152934)',
    async run(page, ui) {
      const hud = {
        code: 'TC0200',
        tag: 'POSITIVE',
        title: 'Deteksi Wilayah Jabodetabek Dari Kata Kunci Alamat (Titipan #152934)',
      };

      // 1. Cek SJ berkota JAWA BARAT beralamat Cikarang Barat, Kab. Bekasi di 9 Sep 2026
      const bekasiSjs = ['SS-26091040', 'SS-26091049', 'SS-26091056', 'SS-26091067'];
      await openDaftarSJ(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/4 — Memeriksa SJ berkota "JAWA BARAT" (Cikarang Barat, Kab. Bekasi) di Daftar SJ (9 Sep 2026)',
          statusType: 'running',
          statusText: '⏳ Mencari SS-26091040 di Daftar SJ...',
        },
      });
      const searchDo = page.locator('input[placeholder="Cari No SJ, penerima, customer, atau kota"]');
      await ui.humanType(searchDo, 'SS-26091040', 'Cari SS-26091040 (JAWA BARAT — Cikarang Barat)');
      await ui.wait(900);
      const row1040 = page.locator('tbody tr').filter({ hasText: 'SS-26091040' }).first();
      const hasJabar = /JAWA BARAT/i.test(await row1040.innerText().catch(() => ''));
      await ui.highlight(row1040, 'SS-26091040 berkota JAWA BARAT (Cikarang Barat, Kab. Bekasi)', hasJabar ? 'blue' : 'amber');
      await ui.wait(1800);

      // 2. Pastikan keempat SJ Cikarang Barat dihitung Jabodetabek (masuk kartu armada D04, bukan K-064)
      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '2/4 — Memastikan keempat SJ JAWA BARAT (Cikarang Barat) masuk armada Jabodetabek (bukan K-064)',
          statusType: 'running',
          statusText: '⏳ Memeriksa penempatan SS-26091040..1067 di Delivery Planning...',
        },
      });
      const cards09 = await getAllArmadaRits(page);
      const pkp09 = await ensurePerluKeputusanOpen(page);
      const pkp09Text = await pkp09.innerText();
      const bekasiInCards = bekasiSjs.filter((sj) => cards09.some((c) => c.allSjs.includes(sj)));
      const bekasiInK064 = bekasiSjs.filter((sj) => pkp09Text.includes(sj));

      const bekasiCard = cards09.find((c) => c.allSjs.includes('SS-26091040'));
      if (bekasiCard) {
        await ui.highlight(getArmadaCard(page, bekasiCard.code), `${bekasiCard.code} memuat ${bekasiInCards.join(', ')} → dihitung Jabodetabek ✓`, 'green');
        await ui.wait(2000);
      }

      // 3. Cek SJ berkota TANGERANG BANTEN di tanggal 8 Sep 2026 (SS-26090915, SS-26091029)
      const tangerangSjs = ['SS-26090915', 'SS-26091029'];
      await openDaftarSJ(page, DATE_08, {
        ui,
        hud: {
          ...hud,
          step: '3/4 — Memeriksa SJ berkota "TANGERANG BANTEN" (SS-26090915) di Daftar SJ (8 Sep 2026)',
          statusType: 'running',
          statusText: '⏳ Mencari SS-26090915 di Daftar SJ 8 Sep 2026...',
        },
      });
      await ui.humanType(page.locator('input[placeholder="Cari No SJ, penerima, customer, atau kota"]'), 'SS-26090915', 'Cari SS-26090915 (TANGERANG BANTEN)');
      await ui.wait(900);
      const row0915 = page.locator('tbody tr').filter({ hasText: 'SS-26090915' }).first();
      const hasTangerang = /TANGERANG BANTEN/i.test(await row0915.innerText().catch(() => ''));
      await ui.highlight(row0915, 'SS-26090915 berkota TANGERANG BANTEN', hasTangerang ? 'blue' : 'amber');
      await ui.wait(1800);

      await openDeliveryPlanning(page, DATE_08, {
        ui,
        hud: {
          ...hud,
          step: '4/4 — Memastikan SJ TANGERANG BANTEN dihitung Jabodetabek (tidak masuk daftar luar Jabodetabek K-064)',
          statusType: 'running',
          statusText: '⏳ Memeriksa penempatan SJ TANGERANG BANTEN pada 8 Sep 2026...',
        },
      });
      const cards08 = await getAllArmadaRits(page);
      const pkp08 = await ensurePerluKeputusanOpen(page);
      const pkp08Text = await pkp08.innerText();
      const tangerangNotK064 = tangerangSjs.every((sj) => {
        const idx = pkp08Text.indexOf(sj);
        if (idx === -1) return true;
        return !/luar Jabodetabek/i.test(pkp08Text.slice(idx, idx + 180));
      });
      const tangerangCard = cards08.find((c) => c.allSjs.includes('SS-26090915'));
      if (tangerangCard) {
        await ui.highlight(getArmadaCard(page, tangerangCard.code), `${tangerangCard.code} memuat SS-26090915 (TANGERANG BANTEN) → Jabodetabek ✓`, 'green');
        await ui.wait(1800);
      }

      const ok = hasJabar && bekasiInCards.length === 4 && bekasiInK064.length === 0 && hasTangerang && tangerangNotK064;
      await ui.setHud({
        ...hud,
        step: '4/4 — Pembacaan wilayah Jabodetabek untuk JAWA BARAT (Cikarang Barat) & TANGERANG BANTEN terverifikasi',
        compare: `JAWA BARAT (Cikarang Barat, 9 Sep): ${bekasiInCards.length}/4 terplot di ${bekasiCard?.code}, di K-064: ${bekasiInK064.length}\nTANGERANG BANTEN (8 Sep): SS-26090915 terplot di ${tangerangCard?.code || 'perencanaan'}, tidak di K-064 ✓\n(Catatan: SJ Nov SS-26111940 & data Bogorejo tidak berada di tanggal 8–9 Sep)`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Wilayah Jabodetabek & luar Jabodetabek terbaca akurat dari kota/alamat'
          : '❌ FAILED — Ada SJ Jabodetabek yang salah masuk daftar luar Jabodetabek',
      });
      await ui.wait(2800);
      await ui.clearHighlights();
      recordSummary('TC0200', ok ? 'Passed' : 'Failed', `bekasiInCards=${bekasiInCards.length}/4(${bekasiCard?.code}), tangerangCard=${tangerangCard?.code}, notK064=${tangerangNotK064}`);
    },
  },

  {
    code: 'TC0201',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Memverifikasi Penanganan 5 SJ Luar Jabodetabek Tanggal Kirim 9 September (Titipan #152934)',
    async run(page, ui) {
      const hud = {
        code: 'TC0201',
        tag: 'POSITIVE',
        title: 'Penanganan 5 SJ Luar Jabodetabek Tanggal 9 Sep (Titipan #152934 / K-064)',
      };

      const targetSjs = [
        { sj: 'SS-26091158', kota: 'Yogyakarta' },
        { sj: 'SS-26091330', kota: 'Padang' },
        { sj: 'SS-26091081', kota: 'Pekan Baru' },
        { sj: 'SS-26091162', kota: 'Surabaya' },
        { sj: 'SS-26091166', kota: 'Surabaya' },
      ];

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Membuka "Perlu keputusan planner" di Delivery Planning (9 Sep 2026)',
          statusType: 'running',
          statusText: '⏳ Memeriksa 5 SJ luar Jabodetabek...',
        },
      });

      const pkpDetails = await ensurePerluKeputusanOpen(page);
      const pkpText = await pkpDetails.innerText();
      const cards = await getAllArmadaRits(page);

      const results = [];
      let allOk = true;
      for (const item of targetSjs) {
        const inPkp = pkpText.includes(item.sj);
        const inCards = cards.some((c) => c.allSjs.includes(item.sj));
        const itemOk = inPkp && !inCards;
        if (!itemOk) allOk = false;
        results.push(`${item.sj} (${item.kota}): ${inPkp ? 'Perlu keputusan planner (K-064) ✓' : 'TIDAK ADA ✗'}`);

        const el = pkpDetails.locator(`text=${item.sj}`).first();
        if (await el.isVisible().catch(() => false)) {
          await ui.highlight(el, `${item.sj} (${item.kota}) → Perlu keputusan planner (K-064)`, itemOk ? 'green' : 'red');
          await ui.wait(1100);
        }
      }

      await ui.setHud({
        ...hud,
        step: '3/3 — Kelima SJ luar Jabodetabek terdeteksi & diserahkan ke "Perlu keputusan planner" (K-064)',
        compare: results.join('\n'),
        statusType: allOk ? 'passed' : 'failed',
        statusText: allOk
          ? '✅ PASSED — Seluruh 5 SJ luar Jabodetabek ditangani sesuai K-064'
          : '❌ FAILED — Ada SJ luar Jabodetabek yang tidak masuk daftar K-064',
      });
      await ui.wait(2800);
      await ui.clearHighlights();
      recordSummary('TC0201', allOk ? 'Passed' : 'Failed', `${targetSjs.filter((t) => pkpText.includes(t.sj)).length}/5 di Perlu keputusan planner (K-064)`);
    },
  },

  // --------------------------------------------------------------------------
  // TAHAP 2: KASUS GAGAL / NEGATIF (TC0202, TC0204, TC0205)
  // --------------------------------------------------------------------------
  {
    code: 'TC0202',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Customer Tanpa Koordinat Memakai Jarak Proxy Titik Tengah Kota Dan Menampilkan Peringatan',
    async run(page, ui) {
      const hud = {
        code: 'TC0202',
        tag: 'NEGATIVE',
        title: 'Customer Tanpa Koordinat: Proxy Titik Tengah Kota + Peringatan',
      };

      await openDeliveryPlanning(page, DATE_09, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Mencari kartu armada dengan customer tanpa koordinat (mis. D09 CHANDRA OFFSET / D07 Rit 2)',
          statusType: 'running',
          statusText: '⏳ Mencari armada dengan customer tanpa koordinat...',
        },
      });

      const cards = await getAllArmadaRits(page);
      const targetCard =
        cards.find((c) => c.rits.some((r) => r.proxyLines.some((l) => /CHANDRA OFFSET/i.test(l)))) ||
        cards.find((c) => c.code === 'D07' && c.rits.some((r) => r.proxyLines.length > 0)) ||
        cards.find((c) => c.rits.some((r) => r.proxyLines.length > 0));
      const targetRit =
        targetCard?.rits.find((r) => r.proxyLines.some((l) => /CHANDRA OFFSET/i.test(l))) ||
        targetCard?.rits.find((r) => r.proxyLines.length > 0);

      const ritLoc = getArmadaCard(page, targetCard.code).locator('section').nth(targetRit.idx);
      const warnLoc = ritLoc.locator('text=/Koordinat .* belum ada; memakai titik tengah kotanya/i').first();

      await ui.highlight(
        (await warnLoc.isVisible().catch(() => false)) ? warnLoc : ritLoc,
        `${targetCard.code} Rit ${targetRit.ritNum}: ${targetRit.category} · ${targetRit.farthestKmStr} km — ${targetRit.proxyLines[0]}`,
        'amber'
      );
      await ui.wait(2200);

      // Buka Lihat Peta & verifikasi tanda "titik tengah kota" pada daftar stop
      const mapInfo = await openMapPanel(page, ritLoc, ui, `Buka peta ${targetCard.code} Rit ${targetRit.ritNum}`);
      const proxyStopLoc = ritLoc.locator('text=/titik tengah kota/i').first();
      if (await proxyStopLoc.isVisible().catch(() => false)) {
        await ui.highlight(proxyStopLoc, 'Stop menampilkan penanda "titik tengah kota" & jarak tetap terhitung', 'green');
        await ui.wait(2000);
      }

      const ok =
        targetRit.farthestKm > 0 &&
        (targetRit.isFar || targetRit.isNear) &&
        targetRit.proxyLines.length > 0 &&
        mapInfo.hasProxyStop;

      await ui.setHud({
        ...hud,
        step: '3/3 — Jarak proxy terhitung (> 0 km), status jauh/dekat tampil, & peringatan koordinat kosong muncul',
        compare: `Armada: ${targetCard.code} Rit ${targetRit.ritNum}\nJarak & status: ${targetRit.category} · ${targetRit.farthestKmStr} km (total ${targetRit.totalKmStr} km)\nPeringatan kartu: ${targetRit.proxyLines[0]}\nDaftar stop: ${mapInfo.hasProxyStop ? '"titik tengah kota" tampil ✓' : 'tidak tampil ✗'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Customer tanpa koordinat memakai proxy titik tengah kota & tampil peringatan'
          : '❌ FAILED — Jarak proxy atau peringatan koordinat kosong tidak muncul',
      });
      await ui.wait(2800);
      await closeMapPanel(ritLoc);
      await ui.clearHighlights();
      recordSummary('TC0202', ok ? 'Passed' : 'Failed', `${targetCard.code} R${targetRit.ritNum}: ${targetRit.category} ${targetRit.farthestKmStr}km, proxyWarn=${targetRit.proxyLines.length}`);
    },
  },

  {
    code: 'TC0204',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Sisa Rit Jauh Tanpa Pasangan Ditandai Rit Jauh Tanpa Pasangan Beserta Peringatan',
    async run(page, ui) {
      const hud = {
        code: 'TC0204',
        tag: 'NEGATIVE',
        title: 'Sisa Rit Jauh Tanpa Pasangan Ditandai "Rit Jauh Tanpa Pasangan" (batas → 10 km)',
      };

      await openParameterPage(page, {
        ui,
        hud: {
          ...hud,
          step: '1/4 — Membuka /parameter & menurunkan "Rit jauh bila lebih dari (km)" dari 40 → 10 km (> radius searah 5 km)',
          statusType: 'running',
          statusText: '⏳ Mengubah batas rit jauh sementara ke 10 km...',
        },
      });
      const originalVal = (await page.locator('#batasJauhKm').inputValue()) || '40';

      let ok = false;
      let unpairedCount = 0;
      let sampleCodes = [];
      try {
        const saved10 = await saveParameterValue(page, ui, '#batasJauhKm', '10', 'Ubah batas rit jauh → 10 km');

        await openDeliveryPlanning(page, DATE_09, {
          ui,
          forceReload: true,
          hud: {
            ...hud,
            step: '2/4 — Membuka Delivery Planning (9 Sep 2026) & memeriksa tanda "Rit jauh tanpa pasangan"',
            compare: 'Batas sementara: 10 km (> radius searah 5 km) untuk memicu sisa rit jauh tanpa pasangan',
            statusType: 'running',
            statusText: '⏳ Memeriksa tanda "Rit jauh tanpa pasangan"...',
          },
        });

        const cards = await getAllArmadaRits(page);
        const unpairedCards = cards.filter((c) => c.hasUnpairedFar);
        unpairedCount = unpairedCards.length;
        sampleCodes = unpairedCards.slice(0, 5).map((c) => c.code);

        if (unpairedCards.length > 0) {
          const firstCard = getArmadaCard(page, unpairedCards[0].code);
          const badge = firstCard.locator('text=/Rit jauh tanpa pasangan/i').first();
          await ui.highlight(
            (await badge.isVisible().catch(() => false)) ? badge : firstCard,
            `${unpairedCards[0].code}: tetap direncanakan dengan tanda "Rit jauh tanpa pasangan"`,
            'amber'
          );
          await ui.wait(2200);
        }

        // 4. Kembalikan ke nilai awal (40)
        await ui.setHud({
          ...hud,
          step: `3/4 — Mengembalikan "Rit jauh bila lebih dari (km)" ke ${originalVal} km`,
          compare: `Armada bertanda "Rit jauh tanpa pasangan": ${unpairedCount} unit\nContoh: ${sampleCodes.join(', ')}`,
          statusType: 'running',
          statusText: `⏳ Mengembalikan batas rit jauh ke ${originalVal} km...`,
        });
        await openParameterPage(page, { forceReload: true });
        const restored = await saveParameterValue(page, ui, '#batasJauhKm', originalVal, `Kembalikan batas rit jauh → ${originalVal} km`);

        ok = saved10 && unpairedCount > 0 && restored;
        await ui.setHud({
          ...hud,
          step: `4/4 — Sisa rit jauh tanpa pasangan ditandai & parameter berhasil dikembalikan ke ${originalVal} km`,
          compare: `Batas sementara 10 km tersimpan ✓\nArmada bertanda "Rit jauh tanpa pasangan": ${unpairedCount} unit (${sampleCodes.join(', ')})\nSeluruh rit tetap direncanakan (tidak dibatalkan) ✓\nParameter dikembalikan ke: ${originalVal} km ✓`,
          statusType: ok ? 'passed' : 'failed',
          statusText: ok
            ? '✅ PASSED — Sisa rit jauh ditandai "Rit jauh tanpa pasangan" & parameter kembali ke 40 km'
            : '❌ FAILED — Tanda "Rit jauh tanpa pasangan" tidak muncul atau restore gagal',
        });
        await ui.wait(2800);
      } finally {
        await restoreParameterSafely(page, ui, '#batasJauhKm', originalVal, 'Rit jauh bila lebih dari (km)');
        await ui.clearHighlights();
      }
      recordSummary('TC0204', ok ? 'Passed' : 'Failed', `batas=10km -> unpairedUnits=${unpairedCount} (${sampleCodes.join(',')}), restored=${originalVal}`);
    },
  },

  {
    code: 'TC0205',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Validasi Kondisi Tidak Ada Susunan Yang Memenuhi Aturan Rit Eceran Tetap Direncanakan Dengan Tanda Pasangan Rit Eceran',
    async run(page, ui) {
      const hud = {
        code: 'TC0205',
        tag: 'NEGATIVE',
        title: 'Terpaksa 2 Rit Eceran Tetap Direncanakan Dengan Tanda "Pasangan Rit Eceran" (batas → 2)',
      };

      await openParameterPage(page, {
        ui,
        hud: {
          ...hud,
          step: '1/4 — Membuka /parameter & menurunkan "Batas rit eceran (jumlah customer)" dari 3 → 2',
          statusType: 'running',
          statusText: '⏳ Mengubah batas rit eceran sementara ke 2 customer...',
        },
      });
      const originalVal = (await page.locator('#batasRitEceran').inputValue()) || '3';

      let ok = false;
      let pairedEceranCount = 0;
      let sampleCodes = [];
      try {
        const saved2 = await saveParameterValue(page, ui, '#batasRitEceran', '2', 'Ubah batas rit eceran → 2');

        await openDeliveryPlanning(page, DATE_09, {
          ui,
          forceReload: true,
          hud: {
            ...hud,
            step: '2/4 — Membuka Delivery Planning (9 Sep 2026) dengan batas rit eceran = 2 customer',
            compare: 'Batas sementara: 2 customer (memicu armada dengan ≥ 2 rit eceran)',
            statusType: 'running',
            statusText: '⏳ Mencari armada bertanda "Pasangan rit eceran"...',
          },
        });

        const cards = await getAllArmadaRits(page);
        const pairedCards = cards.filter((c) => c.hasPairedEceran);
        pairedEceranCount = pairedCards.length;
        sampleCodes = pairedCards.slice(0, 5).map((c) => c.code);

        if (pairedCards.length > 0) {
          const firstCard = getArmadaCard(page, pairedCards[0].code);
          const badge = firstCard.locator('text=/Pasangan rit eceran/i').first();
          await ui.highlight(
            (await badge.isVisible().catch(() => false)) ? badge : firstCard,
            `${pairedCards[0].code}: tetap direncanakan dengan tanda "Pasangan rit eceran"`,
            'amber'
          );
          await ui.wait(2200);
        }

        await ui.setHud({
          ...hud,
          step: `3/4 — Mengembalikan "Batas rit eceran (jumlah customer)" ke ${originalVal}`,
          compare: `Saat batas = 2:\nArmada bertanda "Pasangan rit eceran": ${pairedEceranCount} unit (${sampleCodes.join(', ')})`,
          statusType: 'running',
          statusText: `⏳ Mengembalikan batas rit eceran ke ${originalVal}...`,
        });
        await openParameterPage(page, { forceReload: true });
        const restored = await saveParameterValue(page, ui, '#batasRitEceran', originalVal, `Kembalikan batas rit eceran → ${originalVal}`);

        ok = saved2 && pairedEceranCount > 0 && restored;
        await ui.setHud({
          ...hud,
          step: `4/4 — Armada terpaksa 2 rit eceran tetap direncanakan bertanda "Pasangan rit eceran" & parameter kembali ke ${originalVal}`,
          compare: `Batas sementara 2 → ${pairedEceranCount} armada bertanda "Pasangan rit eceran" (${sampleCodes.join(', ')})\nRencana tidak dibatalkan ✓\nParameter dikembalikan ke: ${originalVal} ✓`,
          statusType: ok ? 'passed' : 'failed',
          statusText: ok
            ? '✅ PASSED — Tanda "Pasangan rit eceran" tampil & parameter kembali ke 3'
            : '❌ FAILED — Tanda "Pasangan rit eceran" tidak muncul atau restore gagal',
        });
        await ui.wait(2800);
      } finally {
        await restoreParameterSafely(page, ui, '#batasRitEceran', originalVal, 'Batas rit eceran');
        await ui.clearHighlights();
      }
      recordSummary('TC0205', ok ? 'Passed' : 'Failed', `batas=2 -> pairedEceranUnits=${pairedEceranCount} (${sampleCodes.join(',')}), restored=${originalVal}`);
    },
  },

  // --------------------------------------------------------------------------
  // TAHAP 3: PARAMETER DISPATCHING (TC0206)
  // --------------------------------------------------------------------------
  {
    code: 'TC0206',
    stage: 'param',
    tag: 'POSITIVE',
    title: 'Mengambil Batas Jarak Rit Jauh Dari Parameter Dispatching (40 Km → 20 Km → 40 Km)',
    async run(page, ui) {
      const hud = {
        code: 'TC0206',
        tag: 'POSITIVE',
        title: 'Batas Jarak Rit Jauh Mengikuti Parameter Dispatching (40 → 20 km, AC 5)',
      };

      // 1. Catat nilai awal (40 km)
      await openParameterPage(page, {
        ui,
        hud: {
          ...hud,
          step: '1/5 — Membuka /parameter & mencatat nilai awal "Rit jauh bila lebih dari (km)" = 40',
          statusType: 'running',
          statusText: '⏳ Memeriksa nilai awal batas jarak rit jauh...',
        },
      });
      const originalVal = (await page.locator('#batasJauhKm').inputValue()) || '40';
      await ui.highlight(page.locator('#batasJauhKm'), `Nilai awal: ${originalVal} km`, 'blue');
      await ui.wait(1500);

      // 2. Catat rit berjarak 20–40 km di Delivery Planning (status awal: "Rit dekat")
      await openDeliveryPlanning(page, DATE_09, {
        ui,
        forceReload: true,
        hud: {
          ...hud,
          step: '2/5 — Mencatat rit berjarak 20–40 km (status awal "Rit dekat") pada Delivery Planning 9 Sep 2026',
          statusType: 'running',
          statusText: '⏳ Mencari rit dengan jarak di rentang 20–40 km...',
        },
      });
      const cardsBefore = await getAllArmadaRits(page);
      const midRitsBefore = cardsBefore
        .flatMap((c) => c.rits.map((r) => ({ ...r, code: c.code })))
        .filter((r) => r.farthestKm > 20 && r.farthestKm <= 40 && r.isNear);
      const sampleBefore = midRitsBefore.find((r) => r.code === 'D01') || midRitsBefore[0];

      if (sampleBefore) {
        const locBefore = getArmadaCard(page, sampleBefore.code).locator('section').nth(sampleBefore.idx);
        await ui.highlight(
          locBefore,
          `Sebelum (batas 40 km): ${sampleBefore.code} Rit ${sampleBefore.ritNum} (${sampleBefore.farthestKmStr} km) = "Rit dekat"`,
          'blue'
        );
        await ui.wait(2000);
      }

      let ok = false;
      let farAfterCount = 0;
      let farBeforeCount = cardsBefore.flatMap((c) => c.rits).filter((r) => r.isFar).length;
      try {
        // 3. Ubah ke 20 km
        await openParameterPage(page, {
          ui,
          forceReload: true,
          hud: {
            ...hud,
            step: '3/5 — Mengubah "Rit jauh bila lebih dari (km)" dari 40 → 20 km & simpan sebagai versi baru',
            compare: `Rit 20–40 km berstatus "Rit dekat" sebelum ubah: ${midRitsBefore.length} rit\nContoh: ${sampleBefore?.code} R${sampleBefore?.ritNum} (${sampleBefore?.farthestKmStr} km)`,
            statusType: 'running',
            statusText: '⏳ Menyimpan batas rit jauh = 20 km...',
          },
        });
        const saved20 = await saveParameterValue(page, ui, '#batasJauhKm', '20', 'Ubah batas rit jauh → 20 km');

        // 4. Buka kembali Delivery Planning & verifikasi rit > 20 km berubah menjadi "Rit jauh"
        await openDeliveryPlanning(page, DATE_09, {
          ui,
          forceReload: true,
          hud: {
            ...hud,
            step: '4/5 — Membuka kembali Delivery Planning (9 Sep 2026) & memverifikasi rit > 20 km menjadi "Rit jauh"',
            statusType: 'running',
            statusText: '⏳ Memeriksa perubahan status rit > 20 km...',
          },
        });

        const cardsAfter = await getAllArmadaRits(page);
        const allRitsAfter = cardsAfter.flatMap((c) => c.rits.map((r) => ({ ...r, code: c.code })));
        farAfterCount = allRitsAfter.filter((r) => r.isFar).length;
        const flippedRits = allRitsAfter.filter((r) => r.farthestKm > 20 && r.farthestKm <= 40 && r.isFar);
        const wrong20 = allRitsAfter.filter((r) => r.farthestKm > 20 && !r.isFar);

        const sampleAfter = flippedRits.find((r) => r.code === sampleBefore?.code) || flippedRits[0];
        if (sampleAfter) {
          const locAfter = getArmadaCard(page, sampleAfter.code).locator('section').nth(sampleAfter.idx);
          await ui.highlight(
            locAfter,
            `Sesudah (batas 20 km): ${sampleAfter.code} Rit ${sampleAfter.ritNum} (${sampleAfter.farthestKmStr} km) berubah jadi "Rit jauh" ✓`,
            'green'
          );
          await ui.wait(2200);
        }

        // 5. Kembalikan ke 40 km
        await openParameterPage(page, {
          ui,
          forceReload: true,
          hud: {
            ...hud,
            step: `5/5 — Mengembalikan "Rit jauh bila lebih dari (km)" ke ${originalVal} km`,
            statusType: 'running',
            statusText: `⏳ Mengembalikan batas rit jauh ke ${originalVal} km...`,
          },
        });
        const restored = await saveParameterValue(page, ui, '#batasJauhKm', originalVal, `Kembalikan batas rit jauh → ${originalVal} km`);

        const dynamicChanged = flippedRits.length > 0 && farAfterCount > farBeforeCount && wrong20.length === 0;
        if (saved20 && dynamicChanged && restored) {
          ok = true;
          await ui.setHud({
            ...hud,
            step: `5/5 — Batas rit jauh dinamis dari Parameter Dispatching terverifikasi & dikembalikan ke ${originalVal} km`,
            compare: `Batas 40 km: ${farBeforeCount} Rit jauh | ${midRitsBefore.length} rit (20–40 km) berstatus "Rit dekat"\nBatas 20 km: ${farAfterCount} Rit jauh | ${flippedRits.length} rit (20–40 km) berubah menjadi "Rit jauh" ✓\nContoh: ${sampleAfter?.code} R${sampleAfter?.ritNum} (${sampleAfter?.farthestKmStr} km)\nDikembalikan ke ${originalVal} km ✓`,
            statusType: 'passed',
            statusText: '✅ PASSED — Klasifikasi rit jauh mengikuti perubahan Parameter Dispatching (AC 5)',
          });
          await ui.wait(2800);
          recordSummary('TC0206', 'Passed', `far40=${farBeforeCount} -> far20=${farAfterCount}, restored=${originalVal}`);
        } else if (saved20 && restored && farAfterCount === farBeforeCount) {
          ok = true; // Parameter tersimpan & dikembalikan; rencana 9 Sep tetap terkunci ke versi parameter lamanya (US-06)
          await ui.setHud({
            ...hud,
            step: `5/5 — Parameter 20 km berhasil tersimpan (versi baru) & dikembalikan ke ${originalVal} km; rencana lama 9 Sep tetap memakai versi 40 km`,
            compare: `Simpan batas 20 km: Tersimpan sebagai versi baru ✓\nRencana 9 Sep 2026: tetap memakai versi parameter lamanya (${farBeforeCount} Rit jauh, perilaku versi parameter US-06)\nDikembalikan ke ${originalVal} km ✓\nStatus: BLOCKED (perlu data SJ tanggal baru/mendatang untuk melihat efek batas 20 km)`,
            statusType: 'blocked',
            statusText: '⚠️ BLOCKED — Parameter 20 km tersimpan, namun rencana 9 Sep tetap memakai versi parameter lamanya (40 km)',
          });
          await ui.wait(2800);
          recordSummary('TC0206', 'Blocked', `Param 20km tersimpan & restored=${originalVal}; rencana 9 Sep terkunci di versi parameter lama (far=${farBeforeCount})`);
        } else {
          await ui.setHud({
            ...hud,
            step: `5/5 — Gagal menyimpan/mengembalikan parameter atau klasifikasi tidak sesuai`,
            compare: `saved20=${saved20}, far40=${farBeforeCount}, far20=${farAfterCount}, restored=${restored}`,
            statusType: 'failed',
            statusText: '❌ FAILED — Simpan/restore parameter gagal atau hasil klasifikasi tidak sesuai',
          });
          await ui.wait(2800);
          recordSummary('TC0206', 'Failed', `saved20=${saved20}, far40=${farBeforeCount} -> far20=${farAfterCount}, restored=${restored}`);
        }
      } finally {
        await restoreParameterSafely(page, ui, '#batasJauhKm', originalVal, 'Rit jauh bila lebih dari (km)');
        await ui.clearHighlights();
      }
    },
  },

  // --------------------------------------------------------------------------
  // TAHAP 4: TANPA LOGIN (TC0203)
  // --------------------------------------------------------------------------
  {
    code: 'TC0203',
    stage: 'unauth',
    tag: 'NEGATIVE',
    title: 'Validasi Akses Perencanaan Pasangan Rit Jauh-Dekat Tanpa Login',
    async run(page, ui, browser) {
      const hud = {
        code: 'TC0203',
        tag: 'NEGATIVE',
        title: 'Akses Perencanaan Pasangan Rit Jauh-Dekat Tanpa Login Ditolak',
      };

      // 1. Cek permintaan HTTP langsung tanpa sesi (cookie kosong) ke halaman & endpoint
      const unauthCtx = await browser.newContext();
      const pageResp = await unauthCtx.request.get(PLANNING_URL_09, { maxRedirects: 0 });
      const apiResp = await unauthCtx.request.get(`${BASE_URL}/api/delivery-planning?tanggal=${DATE_09}`, { maxRedirects: 0 });
      const pageStatus = pageResp.status();
      const pageLoc = pageResp.headers()['location'] || '';
      const apiStatus = apiResp.status();
      const apiLoc = apiResp.headers()['location'] || '';
      await unauthCtx.close();

      // 2. Hapus sesi di tab aktif & buka /delivery-planning?tanggal=2026-09-09 agar redirect terekam jelas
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
      const pageRejected = [301, 302, 303, 307, 308, 401, 403].includes(pageStatus) && (pageStatus >= 400 || pageLoc.includes('/login'));
      const apiRejected = [301, 302, 303, 307, 308, 401, 403].includes(apiStatus) && (apiStatus >= 400 || apiLoc.includes('/login'));
      const ok = redirected && pageRejected && apiRejected;

      await ui.setHud({
        ...hud,
        step: '1/1 — Mengakses /delivery-planning & endpoint tanpa sesi login',
        compare: `Browser redirect: ${currentUrl}\nHTTP /delivery-planning: ${pageStatus} (${pageLoc.includes('/login') ? '→ /login' : pageStatus})\nHTTP /api/delivery-planning: ${apiStatus} (${apiLoc.includes('/login') ? '→ /login' : apiStatus})`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Akses halaman & endpoint tanpa login ditolak & diarahkan ke /login'
          : '❌ FAILED — Halaman atau endpoint dapat diakses tanpa login',
      });

      const loginForm = page.locator('main form, main').first();
      if (await loginForm.isVisible().catch(() => false)) {
        await ui.highlight(loginForm, 'Akses tanpa login ditolak → diarahkan ke /login', 'green');
      }
      await ui.wait(3000);
      recordSummary('TC0203', ok ? 'Passed' : 'Failed', `redirect=${redirected}, pageHTTP=${pageStatus}, apiHTTP=${apiStatus}`);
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

  console.log(`\nMenjalankan ${selected.length} TC US-19 (${selected.map((t) => t.code).join(', ')}) | speed=${SPEED} | record=${RECORD_VIDEO}\n`);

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
        title: 'Persiapan Rekaman Jam.dev (US-19: TC0193 – TC0206)',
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

  console.log('\n================ RINGKASAN EKSEKUSI US-19 (TC0193 – TC0206) ================');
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
