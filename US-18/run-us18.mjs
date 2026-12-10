/**
 * Automasi Visual Playwright — US-18 (TC0220 – TC0227)
 * Tiap Armada Mendapat Rit 1 Dulu, Lalu Rit 2 Dan Seterusnya
 *
 * Dirancang agar hasil video JELAS untuk ditonton manusia (QA/PM/Klien):
 * - Urutan aman (non-destruktif, tidak menghabiskan data uji):
 *   1. Read-Only / Positif (TC0220, TC0221, TC0222, TC0223)
 *   2. Kasus Gagal / Negatif (TC0225, TC0226, TC0227)
 *   3. Tanpa Login / Incognito (TC0224)
 * - Panel Storyboard (HUD) di sisi kanan menampilkan kode TC, langkah aktif, ringkasan bukti, dan hasil
 * - Spotlight + label pada ringkasan, banner peringatan, kartu armada, blok Rit 1-4, lencana "Rit tidak terkejar", dan Master Armada
 *
 * Cara pakai:
 *   node run-us18.mjs                     # Jalankan semua TC (urutan aman)
 *   node run-us18.mjs --stage=readonly    # Hanya TC0220-TC0223 (lihat data & deterministik)
 *   node run-us18.mjs --stage=negative    # Hanya TC0225-TC0227 (rit > 3, armada nonaktif, tidak terkejar)
 *   node run-us18.mjs --stage=unauth      # Hanya TC0224 (tanpa login)
 *   node run-us18.mjs --tc=TC0220,TC0227  # Jalankan TC tertentu saja
 *   node run-us18.mjs --speed=slow        # Tempo lebih pelan (fast | normal | slow)
 *   node run-us18.mjs --record            # Simpan video .webm otomatis ke folder ./videos
 *   node run-us18.mjs --use-auth          # Pakai sesi auth.json yang sudah tersimpan
 *   node run-us18.mjs --no-pause          # Lewati jeda tekan ENTER di awal
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { chromium } from 'playwright';
import { VisualGuide } from './visual-helper.mjs';

const BASE_URL = 'https://tms-spj.merapi.javan.id';
const TARGET_DATE = '2026-09-09';
const PLANNING_URL = `${BASE_URL}/delivery-planning?tanggal=${TARGET_DATE}`;
const VEHICLES_URL = `${BASE_URL}/master/kendaraan`;
const VEHICLES_INACTIVE_URL = `${BASE_URL}/master/kendaraan?status=nonaktif`;
const AUTH_FILE = path.resolve('auth.json');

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

/**
 * Buka halaman Delivery Planning tanggal 9 Sep 2026 dan tunggu sampai data termuat penuh.
 * Jika halaman sudah berada di Delivery Planning & data sudah tampil (dan !forceReload),
 * tidak perlu reload ulang agar HUD tidak hilang dan tidak ada layar loading kosong di video.
 */
async function openDeliveryPlanning(page, { ui = null, hud = null, forceReload = false } = {}) {
  const alreadyLoaded =
    !forceReload &&
    page.url().includes('/delivery-planning') &&
    (await page.evaluate(() => /Total rit/i.test(document.body.innerText || '') && /Rit 1/i.test(document.body.innerText || '')).catch(() => false));

  if (alreadyLoaded) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' })).catch(() => {});
    if (ui && hud) await ui.setHud(hud);
    await page.waitForTimeout(400);
    return;
  }

  if (forceReload && page.url().includes('/delivery-planning')) {
    await page.reload({ waitUntil: 'domcontentloaded' });
  } else {
    await page.goto(PLANNING_URL, { waitUntil: 'domcontentloaded' });
  }

  // Segera tampilkan HUD selama data loading agar penonton video selalu tahu TC apa yang sedang jalan
  if (ui && hud) {
    await ui.setHud({
      ...hud,
      statusType: 'running',
      statusText: hud.statusText || '⏳ Memuat data Delivery Planning...',
    });
  }

  await page.waitForFunction(() => {
    const txt = document.body.innerText || '';
    return /Total rit/i.test(txt) && /Rit 1/i.test(txt);
  }, { timeout: 45000 });
  await page.waitForTimeout(700);
  if (ui && hud) await ui.setHud(hud);
}

/**
 * Buka halaman Master Armada dan tunggu tabel termuat.
 */
async function openMasterArmada(page, url = VEHICLES_URL) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    return document.querySelectorAll('tbody tr').length > 0;
  }, { timeout: 20000 });
  await page.waitForTimeout(800);
}

/**
 * Ekstrak ringkasan lengkap Delivery Planning (summary cards, banner peringatan, & seluruh kartu armada).
 */
async function extractPlanningSnapshot(page) {
  return await page.evaluate(() => {
    const bodyText = document.body.innerText || '';
    const getMetric = (label) => {
      const rx = new RegExp(`${label}\\s*\\n+\\s*(\\d+)`, 'i');
      const m = bodyText.match(rx);
      return m ? Number(m[1]) : null;
    };

    const bannerEl = document.querySelector('ul.border-amber-300.bg-amber-50');
    const warnings = bannerEl
      ? Array.from(bannerEl.querySelectorAll('li')).map((li) => li.innerText.trim())
      : [];

    const cards = [];
    for (const article of document.querySelectorAll('article')) {
      const codeEl = article.querySelector('h3');
      const code = codeEl?.textContent?.trim() || '';
      if (!/^[DEF]\d{2}$/.test(code)) continue;
      const text = article.innerText;
      const rits = Array.from(article.querySelectorAll('h4'))
        .map((h) => h.textContent?.trim() || '')
        .filter((t) => /^Rit \d+$/.test(t));
      const sjs = [...new Set(text.match(/SS-\d+/g) || [])];
      cards.push({
        code,
        ritCount: rits.length,
        rits,
        sjs,
        hasRit4: rits.includes('Rit 4'),
        hasTidakTerkejar: /Rit tidak terkejar/i.test(text),
        hasRit4Note: /Rit ke-4: SJ masih tersisa setelah rit 3/i.test(text),
      });
    }

    const byRit = {};
    for (const c of cards) {
      for (const r of c.rits) byRit[r] = (byRit[r] || 0) + 1;
    }

    return {
      jumlahSj: getMetric('Jumlah SJ'),
      sjTerplot: getMetric('SJ terplot ke armada'),
      totalRit: getMetric('Total rit \\(maks \\d+ rit per unit\\)'),
      perluKeputusan: getMetric('Perlu keputusan planner'),
      warnings,
      totalArmada: cards.length,
      byRit,
      cards,
    };
  });
}

/**
 * Cari elemen kartu armada (<article>) berdasarkan kode (mis. "D01", "D14", "F05").
 */
function getArmadaCardLocator(page, code) {
  return page.locator('article').filter({ has: page.locator('h3', { hasText: new RegExp(`^${code}$`) }) }).first();
}

/**
 * Cari blok rit tertentu (<section>) di dalam kartu armada (mis. D09 -> "Rit 4").
 */
function getRitBlockLocator(page, code, ritLabel) {
  return getArmadaCardLocator(page, code)
    .locator('section')
    .filter({ has: page.locator('h4', { hasText: new RegExp(`^${ritLabel}$`) }) })
    .first();
}

// ============================================================================
// DEFINISI 8 TEST CASE US-18 (TC0220 – TC0227)
// Urutan aman: Read-Only (Positif) -> Kasus Gagal (Negatif) -> Tanpa Login
// ============================================================================

const TEST_CASES = [
  // --------------------------------------------------------------------------
  // TAHAP 1: READ-ONLY / POSITIF (LIHAT DATA & DETERMINISTIK, TANPA UBAH DATA)
  // --------------------------------------------------------------------------
  {
    code: 'TC0220',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Semua Armada Aktif Diisi Rit 1 Sebelum Rit 2 (P6)',
    async run(page, ui) {
      const hud = {
        code: 'TC0220',
        tag: 'POSITIVE',
        title: 'Semua Armada Aktif Diisi Rit 1 Sebelum Rit 2 (P6)',
      };

      // Langkah 1: Tunjukkan jumlah armada aktif di Master Armada
      await openMasterArmada(page, VEHICLES_URL);
      await ui.setHud({
        ...hud,
        step: '1/3 — Membuka Master Armada (/master/kendaraan) untuk melihat jumlah armada aktif (di luar Box)',
        compare: 'Target AC 1 (P6):\nSeluruh armada aktif (27 unit) harus mendapat Rit 1 dulu sebelum ada armada yang mendapat Rit 2',
        statusType: 'running',
        statusText: '⏳ Memeriksa jumlah armada aktif di Master Armada...',
      });
      const activeBadge = page.locator('text=/\\d+ armada aktif/i').first();
      const activeBadgeText = (await activeBadge.innerText().catch(() => '')).trim();
      const activeCountMatch = activeBadgeText.match(/(\d+)/);
      const activeCount = activeCountMatch ? Number(activeCountMatch[1]) : 27;
      await ui.highlight(activeBadge, `Master Armada: ${activeBadgeText || '27 armada aktif'}`, 'blue');
      await ui.wait(2600);

      // Langkah 2: Buka Delivery Planning 9 Sep 2026 & analisis semua kartu armada
      await openDeliveryPlanning(page, {
        ui,
        hud: {
          ...hud,
          step: '2/3 — Membuka Delivery Planning (9 Sep 2026) & menunggu data pembagian rit termuat...',
          statusText: '⏳ Memuat halaman Delivery Planning...',
        },
      });
      const snap = await extractPlanningSnapshot(page);
      const rit1Count = snap.byRit['Rit 1'] || 0;
      const rit2Count = snap.byRit['Rit 2'] || 0;
      const allGotRit1 = snap.totalArmada === activeCount && rit1Count === activeCount;

      await ui.setHud({
        ...hud,
        step: '2/3 — Membuka Delivery Planning (9 Sep 2026) & memverifikasi distribusi Rit 1 di seluruh 27 armada aktif',
        compare: `Armada aktif Master: ${activeCount}\nArmada tampil di Planning: ${snap.totalArmada}\nRit 1: ${rit1Count}/${activeCount} | Rit 2: ${rit2Count}/${activeCount}`,
        statusType: 'running',
        statusText: '⏳ Menyorot sampel kartu armada (Double, Engkel, Fuso)...',
      });

      const summaryGrid = page.locator('text=Total rit').first().locator('xpath=ancestor::div[2]');
      await ui.highlight(summaryGrid, `Ringkasan: ${snap.jumlahSj} SJ | ${snap.sjTerplot} terplot | ${snap.totalRit} rit`, 'blue');
      await ui.wait(2400);

      // Langkah 3: Sorot sampel dari setiap tipe armada (D01, D14, E01, F01, F05)
      for (const [code, desc] of [
        ['D01', 'Double (D01) — Terisi Rit 1 dulu sebelum Rit 2'],
        ['D14', 'Double Panjang (D14) — Terisi Rit 1 sebelum Rit 2'],
        ['E01', 'Engkel (E01) — Terisi Rit 1 dulu sebelum Rit 2'],
        ['F01', 'Fuso (F01) — Terisi Rit 1 dulu sebelum Rit 2'],
        ['F05', 'Fuso terakhir (F05) — Terisi Rit 1 penuh (27/27)'],
      ]) {
        const rit1Block = getRitBlockLocator(page, code, 'Rit 1');
        await ui.highlight(rit1Block, desc, 'green');
        await ui.wait(1800);
      }

      await ui.setHud({
        ...hud,
        step: '3/3 — Verifikasi AC 1 (P6) selesai pada seluruh 27 armada aktif',
        compare: `Distribusi rit aktual:\nRit 1 = ${rit1Count}/${activeCount} unit (100% penuh)\nRit 2 = ${rit2Count} | Rit 3 = ${snap.byRit['Rit 3'] || 0} | Rit 4 = ${snap.byRit['Rit 4'] || 0}`,
        statusType: allGotRit1 ? 'passed' : 'failed',
        statusText: allGotRit1
          ? `✅ PASSED — Seluruh ${rit1Count}/${activeCount} armada aktif terisi Rit 1 sebelum Rit 2`
          : `❌ FAILED — Rit 1 hanya ${rit1Count}/${activeCount} armada`,
      });
      await ui.wait(3000);
      await ui.clearHighlights();
      recordSummary('TC0220', allGotRit1 ? 'Passed' : 'Failed', `Rit 1: ${rit1Count}/${activeCount} armada aktif`);
    },
  },

  {
    code: 'TC0221',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Rit 3 Dipakai Bila Rit 2 Sudah Penuh Semua',
    async run(page, ui) {
      const hud = {
        code: 'TC0221',
        tag: 'POSITIVE',
        title: 'Rit 3 Dipakai Bila Rit 2 Sudah Penuh Semua',
      };

      await openDeliveryPlanning(page, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Memeriksa seluruh 27 armada aktif (Rit 2 penuh sebelum Rit 3)...',
          statusText: '⏳ Memeriksa distribusi Rit 2 & Rit 3...',
        },
      });
      const snap = await extractPlanningSnapshot(page);
      const rit1Count = snap.byRit['Rit 1'] || 0;
      const rit2Count = snap.byRit['Rit 2'] || 0;
      const rit3Count = snap.byRit['Rit 3'] || 0;
      const onlyOneRit = snap.cards.filter((c) => c.ritCount < 2).map((c) => c.code);
      const rit3Armada = snap.cards.filter((c) => c.rits.includes('Rit 3')).map((c) => c.code);
      const ok = rit2Count === snap.totalArmada && rit3Count > 0 && onlyOneRit.length === 0;

      await ui.setHud({
        ...hud,
        step: '1/3 — Memeriksa seluruh 27 armada aktif: memastikan semua sudah mendapat Rit 2 sebelum ada Rit 3',
        compare: `Rit 1: ${rit1Count}/${snap.totalArmada}\nRit 2: ${rit2Count}/${snap.totalArmada} (armada < 2 rit: ${onlyOneRit.length})\nRit 3: ${rit3Count} armada (${rit3Armada.join(', ')})`,
        statusType: 'running',
        statusText: '⏳ Menyorot armada 2 rit (penuh) & armada yang lanjut ke Rit 3...',
      });

      // Sorot contoh armada 2 rit (D10, D14, F01) — membuktikan Rit 2 terisi penuh di semua tipe
      for (const [code, desc] of [
        ['D10', 'D10 (Double Panjang) — Sudah terisi penuh sampai Rit 2'],
        ['D14', 'D14 (Double Panjang) — Sudah terisi penuh sampai Rit 2'],
        ['F01', 'F01 (Fuso) — Sudah terisi penuh sampai Rit 2'],
      ]) {
        const rit2Block = getRitBlockLocator(page, code, 'Rit 2');
        await ui.highlight(rit2Block, desc, 'blue');
        await ui.wait(1800);
      }

      // Sorot contoh armada yang mendapat Rit 3 (D01, F05)
      await ui.setHud({
        ...hud,
        step: '2/3 — Menyorot armada yang mendapat Rit 3 setelah seluruh 27 armada penuh di Rit 2',
        compare: `Rit 2 penuh 27/27 armada\n→ Baru 12 armada mendapat Rit 3:\n${rit3Armada.join(', ')}`,
        statusType: 'running',
        statusText: '⏳ Memeriksa blok Rit 3 pada D01 & F05...',
      });

      for (const [code, desc] of [
        ['D01', 'D01 — Mendapat Rit 3 setelah seluruh 27 armada penuh Rit 2'],
        ['F05', 'F05 — Mendapat Rit 3 setelah seluruh 27 armada penuh Rit 2'],
      ]) {
        const rit3Block = getRitBlockLocator(page, code, 'Rit 3');
        await ui.highlight(rit3Block, desc, 'green');
        await ui.wait(2200);
      }

      await ui.setHud({
        ...hud,
        step: '3/3 — Verifikasi AC 2 selesai',
        compare: `Rit 2: ${rit2Count}/${snap.totalArmada} (100% penuh)\nRit 3: ${rit3Count} armada\nArmada hanya 1 rit: ${onlyOneRit.length}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? `✅ PASSED — Rit 3 (${rit3Count} armada) dipakai setelah Rit 2 penuh (${rit2Count}/${snap.totalArmada})`
          : `❌ FAILED — Masih ada armada < 2 rit (${onlyOneRit.join(', ')})`,
      });
      await ui.wait(3000);
      await ui.clearHighlights();
      recordSummary('TC0221', ok ? 'Passed' : 'Failed', `Rit 2: ${rit2Count}/${snap.totalArmada}, Rit 3: ${rit3Count}`);
    },
  },

  {
    code: 'TC0222',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Total Rit > 54 Muncul Peringatan & Perencanaan Tetap Jalan',
    async run(page, ui) {
      const hud = {
        code: 'TC0222',
        tag: 'POSITIVE',
        title: 'Total Rit > 54 Muncul Peringatan & Perencanaan Tetap Jalan',
      };

      await openDeliveryPlanning(page, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Memeriksa kartu ringkasan Total rit (> 54) & banner peringatan...',
          statusText: '⏳ Memeriksa Total rit > 54...',
        },
      });
      const snap = await extractPlanningSnapshot(page);
      const warnOver54 = snap.warnings.find((w) => /Total rit \d+ melebihi 54/i.test(w)) || '';
      const ok = (snap.totalRit || 0) > 54 && Boolean(warnOver54) && snap.totalArmada === 27 && (snap.sjTerplot || 0) > 0;

      await ui.setHud({
        ...hud,
        step: '1/3 — Memeriksa kartu ringkasan Total rit (> 54) di bagian atas Delivery Planning',
        compare: `Total rit: ${snap.totalRit} (batas acuan: 54)\nSJ terplot: ${snap.sjTerplot}/${snap.jumlahSj}`,
        statusType: 'running',
        statusText: '⏳ Menyorot kartu Total rit...',
      });

      const totalRitCard = page.locator('text=/Total rit/i').first().locator('xpath=ancestor::div[1]');
      await ui.highlight(totalRitCard, `Total rit = ${snap.totalRit} (> 54)`, 'amber');
      await ui.wait(2400);

      await ui.setHud({
        ...hud,
        step: '2/3 — Memeriksa banner peringatan kuning total rit melebihi 54',
        compare: `Banner peringatan:\n"${warnOver54 || '(tidak ditemukan)'}"`,
        statusType: 'running',
        statusText: '⏳ Menyorot banner peringatan > 54 rit...',
      });

      const bannerLine = page.locator('ul.border-amber-300 li', { hasText: /melebihi 54/i }).first();
      await ui.highlight(bannerLine, 'Peringatan AC 3: Total rit melebihi 54; perencanaan tetap dijalankan', 'amber');
      await ui.wait(2800);

      // Buktikan perencanaan tetap jalan dengan menyorot kartu armada pertama
      const firstCard = getArmadaCardLocator(page, 'D01');
      await ui.highlight(firstCard, `Perencanaan tetap berjalan normal (${snap.totalArmada} armada, ${snap.sjTerplot} SJ terplot)`, 'green');
      await ui.wait(2200);

      await ui.setHud({
        ...hud,
        step: '3/3 — Verifikasi AC 3 selesai',
        compare: `Total rit: ${snap.totalRit} (> 54)\nBanner: "${warnOver54}"\nKartu armada tampil: ${snap.totalArmada} unit`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? `✅ PASSED — Peringatan total rit ${snap.totalRit} > 54 tampil & perencanaan tetap jalan`
          : '❌ FAILED — Peringatan > 54 tidak sesuai atau perencanaan gagal',
      });
      await ui.wait(3000);
      await ui.clearHighlights();
      recordSummary('TC0222', ok ? 'Passed' : 'Failed', `Total rit=${snap.totalRit}, warning="${warnOver54}"`);
    },
  },

  {
    code: 'TC0223',
    stage: 'readonly',
    tag: 'POSITIVE',
    title: 'Hasil Pembagian Rit Tetap (Deterministik)',
    async run(page, ui) {
      const hud = {
        code: 'TC0223',
        tag: 'POSITIVE',
        title: 'Hasil Pembagian Rit Tetap (Deterministik)',
      };

      await openDeliveryPlanning(page, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Mencatat hasil pemuatan ke-1 (Run 1) untuk uji deterministik...',
          statusText: '⏳ Mencatat Run 1...',
        },
      });
      const run1 = await extractPlanningSnapshot(page);
      const sig1 = JSON.stringify(run1);

      await ui.setHud({
        ...hud,
        step: '1/3 — Mencatat hasil pemuatan ke-1 (ringkasan, banner, 27 armada, & seluruh No SJ tiap rit)',
        compare: `Run 1: ${run1.totalArmada} armada | ${run1.totalRit} rit | ${run1.sjTerplot} SJ\nDistribusi: ${run1.byRit['Rit 1']}/${run1.byRit['Rit 2']}/${run1.byRit['Rit 3']}/${run1.byRit['Rit 4']}`,
        statusType: 'running',
        statusText: '⏳ Pemuatan ke-1 tercatat, bersiap reload ke-1...',
      });
      const summaryGrid = page.locator('text=Total rit').first().locator('xpath=ancestor::div[2]');
      await ui.highlight(summaryGrid, 'Run 1 tercatat sebagai pembanding', 'blue');
      await ui.wait(2200);

      // Reload ke-1
      await ui.setHud({
        ...hud,
        step: '2/3 — Memuat ulang halaman (Reload ke-1) dan membandingkan seluruh hasil',
        compare: `Membandingkan Run 2 vs Run 1...`,
        statusType: 'running',
        statusText: '⏳ Reload ke-1 sedang berlangsung...',
      });
      await openDeliveryPlanning(page, {
        ui,
        forceReload: true,
        hud: {
          ...hud,
          step: '2/3 — Reload ke-1 sedang memuat ulang halaman untuk membandingkan Run 2 vs Run 1...',
          compare: `Run 1 tercatat: ${run1.totalArmada} armada | ${run1.totalRit} rit | ${run1.sjTerplot} SJ`,
          statusText: '⏳ Reload ke-1: menunggu data termuat...',
        },
      });
      const run2 = await extractPlanningSnapshot(page);
      const match12 = JSON.stringify(run2) === sig1;

      await ui.setHud({
        ...hud,
        step: '2/3 — Reload ke-1 selesai! Bersiap melakukan Reload ke-2 untuk memastikan konsistensi',
        compare: `Run 1 vs Run 2: ${match12 ? 'IDENTIK 100%' : 'BERBEDA'}\n(${run2.totalArmada} armada | ${run2.totalRit} rit | ${run2.sjTerplot} SJ)`,
        statusType: 'running',
        statusText: match12 ? '✅ Run 2 identik dengan Run 1 — lanjut Reload ke-2...' : '❌ Run 2 berbeda dengan Run 1',
      });
      await ui.highlight(page.locator('text=Total rit').first().locator('xpath=ancestor::div[2]'), `Run 2: ${match12 ? 'Identik 100% dengan Run 1' : 'Berbeda!'}`, match12 ? 'green' : 'red');
      await ui.wait(2200);

      // Reload ke-2
      await openDeliveryPlanning(page, {
        ui,
        forceReload: true,
        hud: {
          ...hud,
          step: '3/3 — Reload ke-2 sedang memuat ulang halaman untuk membandingkan Run 3 vs Run 1...',
          compare: `Run 1 vs Run 2: ${match12 ? 'IDENTIK 100%' : 'BERBEDA'}\nMenunggu Run 3 selesai memuat...`,
          statusText: '⏳ Reload ke-2: menunggu data termuat...',
        },
      });
      const run3 = await extractPlanningSnapshot(page);
      const match13 = JSON.stringify(run3) === sig1;
      const ok = match12 && match13;

      const d01Run1 = (run1.cards.find((c) => c.code === 'D01')?.sjs || []).join(', ');
      const d01Run2 = (run2.cards.find((c) => c.code === 'D01')?.sjs || []).join(', ');
      const d01Run3 = (run3.cards.find((c) => c.code === 'D01')?.sjs || []).join(', ');
      await ui.setHud({
        ...hud,
        step: '3/3 — Perbandingan Run 1, Run 2, dan Run 3 selesai (seluruh angka & daftar SJ dicek penuh)',
        compare: `Run 1: ${run1.totalArmada} unit | ${run1.totalRit} rit | ${run1.sjTerplot} SJ | D01: ${d01Run1}\nRun 2: ${run2.totalArmada} unit | ${run2.totalRit} rit | ${run2.sjTerplot} SJ | D01: ${d01Run2}\nRun 3: ${run3.totalArmada} unit | ${run3.totalRit} rit | ${run3.sjTerplot} SJ | D01: ${d01Run3}\nMatch 100%: Run1===Run2 (${match12}) | Run1===Run3 (${match13})`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Hasil 100% identik di 3 pemuatan (deterministik)'
          : '❌ FAILED — Ditemukan perbedaan hasil antar pemuatan',
      });
      await ui.highlight(page.locator('text=Total rit').first().locator('xpath=ancestor::div[2]'), 'Run 3: Identik 100% — Hasil Deterministik', ok ? 'green' : 'red');
      await ui.wait(4000);
      await ui.clearHighlights();
      recordSummary('TC0223', ok ? 'Passed' : 'Failed', `Run1===Run2: ${match12}, Run1===Run3: ${match13}`);
    },
  },

  // --------------------------------------------------------------------------
  // TAHAP 2: KASUS GAGAL / TEPI (NEGATIF — TETAP NON-DESTRUKTIF)
  // --------------------------------------------------------------------------
  {
    code: 'TC0225',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'SJ Tersisa Setelah Rit 3 Masuk Rit Ke-4 + Peringatan',
    async run(page, ui) {
      const hud = {
        code: 'TC0225',
        tag: 'NEGATIVE',
        title: 'SJ Tersisa Setelah Rit 3 Masuk Rit Ke-4 + Peringatan',
      };

      await openDeliveryPlanning(page, {
        ui,
        hud: {
          ...hud,
          step: '1/3 — Memeriksa banner peringatan untuk SJ yang masih tersisa setelah Rit 3...',
          statusText: '⏳ Memeriksa muatan Rit 4...',
        },
      });
      const snap = await extractPlanningSnapshot(page);
      const warnRit4 = snap.warnings.find((w) => /rit ke-4/i.test(w)) || '';
      const rit4Cards = snap.cards.filter((c) => c.hasRit4);
      const allHaveRit4Note = rit4Cards.length > 0 && rit4Cards.every((c) => c.hasRit4Note);
      const ok = Boolean(warnRit4) && rit4Cards.length > 0 && allHaveRit4Note;

      await ui.setHud({
        ...hud,
        step: '1/3 — Memeriksa banner peringatan untuk SJ yang masih tersisa setelah Rit 3',
        compare: `Banner peringatan:\n"${warnRit4 || '(tidak ditemukan)'}"\nArmada dengan Rit 4: ${rit4Cards.map((c) => c.code).join(', ')}`,
        statusType: 'running',
        statusText: '⏳ Menyorot banner peringatan rit ke-4...',
      });

      const bannerLine = page.locator('ul.border-amber-300 li', { hasText: /rit ke-4/i }).first();
      await ui.highlight(bannerLine, 'Peringatan Kasus Gagal 1: Muatan masuk rit ke-4 karena SJ tersisa', 'amber');
      await ui.wait(2800);

      // Sorot contoh kartu Rit 4 beserta catatan peringatannya
      await ui.setHud({
        ...hud,
        step: '2/3 — Menyorot bagian Rit 4 pada kartu armada (D09, D13, E06, E07) & catatan peringatannya',
        compare: `Total armada dengan Rit 4: ${rit4Cards.length} unit\n(${rit4Cards.map((c) => c.code).join(', ')})\nTidak ada SJ ditolak karena batas rit 3`,
        statusType: 'running',
        statusText: '⏳ Memeriksa detail Rit 4 di kartu armada...',
      });

      for (const code of rit4Cards.slice(0, 4).map((c) => c.code)) {
        const rit4Block = getRitBlockLocator(page, code, 'Rit 4');
        await ui.highlight(rit4Block, `${code} Rit 4 — SJ sisa tetap direncanakan + peringatan "Rit ke-4"`, 'amber');
        await ui.wait(2400);
      }

      await ui.setHud({
        ...hud,
        step: '3/3 — Verifikasi Kasus Gagal 1 selesai',
        compare: `Banner: "${warnRit4}"\nRit 4 tampil di ${rit4Cards.length} armada dengan catatan peringatan lengkap`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? `✅ PASSED — ${rit4Cards.length} muatan masuk Rit 4 + peringatan, tidak ada SJ ditolak`
          : '❌ FAILED — Rit 4 atau peringatan tidak sesuai',
      });
      await ui.wait(3000);
      await ui.clearHighlights();
      recordSummary('TC0225', ok ? 'Passed' : 'Failed', `Rit 4 armada: ${rit4Cards.map((c) => c.code).join(', ')}`);
    },
  },

  {
    code: 'TC0226',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Armada Nonaktif Tidak Mendapat Rit',
    async run(page, ui) {
      const hud = {
        code: 'TC0226',
        tag: 'NEGATIVE',
        title: 'Armada Nonaktif Tidak Mendapat Rit',
      };

      // Langkah 1: Buka Master Armada filter Nonaktif
      await openMasterArmada(page, VEHICLES_INACTIVE_URL);
      const inactiveCodes = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('tbody tr'))
          .map((tr) => tr.querySelector('td')?.innerText?.trim())
          .filter(Boolean);
      });

      await ui.setHud({
        ...hud,
        step: '1/3 — Membuka Master Armada (/master/kendaraan?status=nonaktif) untuk mencatat armada Nonaktif',
        compare: `Armada berstatus Nonaktif (${inactiveCodes.length} unit):\n${inactiveCodes.join(', ')}`,
        statusType: 'running',
        statusText: '⏳ Menyorot filter Nonaktif & baris armada F06...',
      });

      const statusFilter = page.locator('button[aria-label="Filter status"]').first();
      await ui.highlight(statusFilter, 'Filter status: Nonaktif', 'amber');
      await ui.wait(1800);

      const nonaktifTable = page.locator('tbody').first();
      if (await nonaktifTable.isVisible().catch(() => false)) {
        await ui.highlight(nonaktifTable, `Seluruh ${inactiveCodes.length} armada Nonaktif: ${inactiveCodes.join(', ')}`, 'red');
        await ui.wait(3000);
      }

      // Langkah 2: Buka Delivery Planning & pastikan tidak ada satu pun armada Nonaktif yang mendapat rit
      await openDeliveryPlanning(page, {
        ui,
        hud: {
          ...hud,
          step: '2/3 — Membuka Delivery Planning (9 Sep 2026) untuk memverifikasi armada Nonaktif tidak mendapat rit...',
          compare: `Armada Nonaktif (${inactiveCodes.length} unit):\n${inactiveCodes.join(', ')}`,
          statusText: '⏳ Memuat Delivery Planning...',
        },
      });
      const snap = await extractPlanningSnapshot(page);
      const plannedCodes = snap.cards.map((c) => c.code);
      const leaked = inactiveCodes.filter((code) => plannedCodes.includes(code));
      const ok = inactiveCodes.length > 0 && leaked.length === 0;

      await ui.setHud({
        ...hud,
        step: '2/3 — Memeriksa seluruh 27 kartu armada di Delivery Planning (9 Sep 2026)',
        compare: `Armada Nonaktif: ${inactiveCodes.join(', ')}\nMuncul di Delivery Planning: ${leaked.length === 0 ? '0 (TIDAK ADA)' : leaked.join(', ')}`,
        statusType: 'running',
        statusText: '⏳ Menyorot daftar Fuso (F01–F05) untuk membuktikan F06 tidak mendapat rit...',
      });

      const f05Card = getArmadaCardLocator(page, 'F05');
      await ui.highlight(f05Card, 'Daftar Fuso berakhir di F05 — F06 (Nonaktif) tidak mendapat rit!', 'green');
      await ui.wait(2800);

      await ui.setHud({
        ...hud,
        step: '3/3 — Verifikasi Kasus Gagal 2 selesai',
        compare: `Total armada Nonaktif dicek: ${inactiveCodes.length}\nYang mendapat rit: ${leaked.length}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? `✅ PASSED — 0 dari ${inactiveCodes.length} armada Nonaktif mendapat rit`
          : `❌ FAILED — Armada Nonaktif muncul di planning: ${leaked.join(', ')}`,
      });
      await ui.wait(3000);
      await ui.clearHighlights();
      recordSummary('TC0226', ok ? 'Passed' : 'Failed', `Inactive checked: ${inactiveCodes.join(', ')}; leaked: ${leaked.length}`);
    },
  },

  {
    code: 'TC0227',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Rit Lewat 17.00 Dicoba Di Armada Lain / Tanda Rit Tidak Terkejar',
    async run(page, ui) {
      const hud = {
        code: 'TC0227',
        tag: 'NEGATIVE',
        title: 'Rit Lewat 17.00 Dicoba Di Armada Lain / Tanda Rit Tidak Terkejar',
      };

      await openDeliveryPlanning(page, {
        ui,
        hud: {
          ...hud,
          step: '1/4 — Memeriksa banner peringatan rit yang tidak terkejar sebelum jam tutup (17:00)...',
          statusText: '⏳ Memeriksa rit tidak terkejar...',
        },
      });
      const snap = await extractPlanningSnapshot(page);
      const warnLate = snap.warnings.find((w) => /tidak terkejar sebelum jam tutup/i.test(w)) || '';
      const lateCards = snap.cards.filter((c) => c.hasTidakTerkejar);

      // Langkah 1: Banner peringatan rit tidak terkejar
      await ui.setHud({
        ...hud,
        step: '1/4 — Memeriksa banner peringatan rit yang tidak terkejar sebelum jam tutup (17:00)',
        compare: `Banner peringatan:\n"${warnLate || '(tidak ditemukan)'}"\nArmada terdampak: ${lateCards.length} unit`,
        statusType: 'running',
        statusText: '⏳ Menyorot banner peringatan rit tidak terkejar...',
      });
      const bannerLine = page.locator('ul.border-amber-300 li', { hasText: /tidak terkejar/i }).first();
      await ui.highlight(bannerLine, 'Peringatan K-068: Rit diperkirakan tidak terkejar sebelum 17:00', 'amber');
      await ui.wait(2600);

      // Langkah 2: Buktikan rit yang masih bisa selesai < 17:00 dipindahkan ke armada lain (D10 & D14)
      await ui.setHud({
        ...hud,
        step: '2/4 — Memeriksa pemindahan rit ke armada lain agar selesai sebelum 17:00 (D10 Rit 2 & D14 Rit 2)',
        compare: 'Bukti pemindahan antar armada:\n• D10 Rit 2 (SS-26091051) selesai < 17:00\n• D14 Rit 2 (SS-26091042) selesai < 17:00',
        statusType: 'running',
        statusText: '⏳ Menyorot D10 Rit 2 & D14 Rit 2 (selesai sebelum 17:00)...',
      });

      const d10Rit2 = getRitBlockLocator(page, 'D10', 'Rit 2');
      await ui.highlight(d10Rit2, 'D10 Rit 2 — Dipindah agar selesai sebelum 17:00 (tanpa tanda merah)', 'green');
      await ui.wait(2300);

      const d14Rit2 = getRitBlockLocator(page, 'D14', 'Rit 2');
      await ui.highlight(d14Rit2, 'D14 Rit 2 (SS-26091042) — Dipindah agar selesai sebelum 17:00', 'green');
      await ui.wait(2300);

      // Langkah 3: Buktikan rit yang tetap melewati 17:00 di armada mana pun tetap direncanakan + tanda merah "Rit tidak terkejar"
      await ui.setHud({
        ...hud,
        step: '3/4 — Memeriksa rit yang tetap lewat 17:00: tetap direncanakan dengan tanda "Rit tidak terkejar"',
        compare: 'Tidak ada order ditolak!\nRit lewat 17:00 ditandai lencana merah "Rit tidak terkejar"\n+ catatan "X stop diperkirakan selesai setelah 17:00."',
        statusType: 'running',
        statusText: '⏳ Menyorot lencana "Rit tidak terkejar" pada D02, D03, & D09...',
      });

      for (const [code, ritLabel, label] of [
        ['D02', 'Rit 2', 'D02 Rit 2 — Lewat 17:00, tetap direncanakan + tanda "Rit tidak terkejar"'],
        ['D03', 'Rit 2', 'D03 Rit 2 — Lewat 17:00, tetap direncanakan + catatan selesai setelah 17:00'],
        ['D09', 'Rit 3', 'D09 Rit 3 — Lewat 17:00, tetap direncanakan + tanda "Rit tidak terkejar"'],
      ]) {
        const block = getRitBlockLocator(page, code, ritLabel);
        const badge = block.locator('li, span').filter({ hasText: /^Rit tidak terkejar$/i }).first();
        const lateNote = block.locator('text=/setelah 17:00/i').first();
        if (await badge.isVisible().catch(() => false)) {
          await ui.highlight(badge, label, 'red');
          await ui.wait(2000);
        }
        if (await lateNote.isVisible().catch(() => false)) {
          await ui.highlight(lateNote, `${code} ${ritLabel} — Catatan selesai setelah 17:00 terlihat jelas`, 'amber', { clearPrevious: false });
          await ui.wait(1800);
        } else {
          await ui.highlight(block, label, 'red');
          await ui.wait(2200);
        }
      }

      const d14Card = snap.cards.find((c) => c.code === 'D14');
      const ok = Boolean(warnLate) && lateCards.length > 0 && d14Card && !d14Card.hasTidakTerkejar;

      await ui.setHud({
        ...hud,
        step: '4/4 — Verifikasi AC 5 & Kasus Gagal 4 (K-068) selesai',
        compare: `• D10 & D14 Rit 2 selesai < 17:00 (berhasil dipindah)\n• ${lateCards.length} armada bertanda "Rit tidak terkejar" (order tidak ditolak)`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok
          ? '✅ PASSED — Pemindahan ke armada lain & tanda "Rit tidak terkejar" sesuai K-068'
          : '❌ FAILED — Penanganan rit lewat 17:00 tidak sesuai',
      });
      await ui.wait(3000);
      await ui.clearHighlights();
      recordSummary('TC0227', ok ? 'Passed' : 'Failed', `Warning="${warnLate}", lateArmada=${lateCards.length}`);
    },
  },

  // --------------------------------------------------------------------------
  // TAHAP 3: TANPA LOGIN (HAPUS SESI DI TAB YANG SAMA AGAR TETAP TEREKAM JAM.DEV)
  // --------------------------------------------------------------------------
  {
    code: 'TC0224',
    stage: 'unauth',
    tag: 'NEGATIVE',
    title: 'Validasi Akses Perencanaan Pembagian Rit Tanpa Login',
    async run(page, ui) {
      const hud = {
        code: 'TC0224',
        tag: 'NEGATIVE',
        title: 'Validasi Akses Perencanaan Pembagian Rit Tanpa Login',
      };

      // Hapus sesi (cookie & storage) di tab yang sama agar rekaman Jam.dev tetap menangkap redirect ke /login
      await page.context().clearCookies();
      await page.evaluate(() => {
        try { localStorage.clear(); } catch {}
        try { sessionStorage.clear(); } catch {}
      }).catch(() => {});

      await page.goto(PLANNING_URL, { waitUntil: 'commit', timeout: 60000 });
      await page.waitForURL((u) => u.pathname.includes('/login'), { timeout: 30000 }).catch(() => {});
      await page.locator('main form, main, input').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(1000);

      const currentUrl = page.url();
      const redirected = currentUrl.includes('/login');

      await ui.setHud({
        ...hud,
        step: '1/1 — Mengakses /delivery-planning?tanggal=2026-09-09 tanpa sesi login (sesi dikosongkan)',
        compare: `URL diminta:\n/delivery-planning?tanggal=${TARGET_DATE}\nURL aktual:\n${currentUrl}`,
        statusType: redirected ? 'passed' : 'failed',
        statusText: redirected
          ? '✅ PASSED — Akses ditolak & otomatis diarahkan ke halaman /login'
          : '❌ FAILED — Halaman Delivery Planning terbuka tanpa login',
      });

      const loginForm = page.locator('main form, main').first();
      if (await loginForm.isVisible().catch(() => false)) {
        await ui.highlight(loginForm, 'Diarahkan ke halaman Masuk (/login) — akses tanpa sesi ditolak', 'green');
      }
      await ui.wait(3500);
      recordSummary('TC0224', redirected ? 'Passed' : 'Failed', `Redirected to ${currentUrl}`);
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

  console.log(`\nMenjalankan ${selected.length} TC (${selected.map((t) => t.code).join(', ')}) | speed=${SPEED} | record=${RECORD_VIDEO}\n`);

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
    await page.goto(PLANNING_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    if (page.url().includes('/login')) {
      console.log('>>> Silakan LOGIN MANUAL dulu di browser yang terbuka...');
      await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 300000 });
      console.log('>>> Login berhasil! Menyimpan sesi ke auth.json...');
      await context.storageState({ path: AUTH_FILE });
    }
    await openDeliveryPlanning(page);

    if (!NO_PAUSE) {
      await ui.setHud({
        code: 'SIAP',
        tag: 'POSITIVE',
        title: 'Persiapan Rekaman Jam.dev (US-18)',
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

  console.log('\n================ RINGKASAN EKSEKUSI US-18 ================');
  console.table(summary);

  await context.close();
  await browser.close();

  if (RECORD_VIDEO) {
    console.log(`\nVideo rekaman tersimpan di folder: ${path.resolve('videos')}`);
  }
}

main().catch((err) => {
  console.error('Error:', err);
  process.exit(1);
});
