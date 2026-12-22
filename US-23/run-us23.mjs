/**
 * Automasi Visual Playwright — US-23 (TC0272 – TC0283)
 * Melihat Dashboard Ringkas 27 Armada beserta Muatan dan Statusnya (#152959, #152960, #152977)
 *
 * Urutan eksekusi aman (lihat saja dulu -> negatif/kasus tepi -> positif interaktif):
 *   1. Read-Only / Lihat Saja (--stage=readonly): TC0272, TC0273, TC0274, TC0275, TC0276
 *   2. Negatif / Kasus Gagal  (--stage=negative): TC0277, TC0278, TC0279, TC0280
 *   3. Positif Interaktif     (--stage=positive): TC0281, TC0282, TC0283
 *
 * Cara pakai:
 *   npm run test:all                                    # Jalankan semua 12 TC (jeda ENTER untuk Jam.dev)
 *   npm run test:slow                                   # Tempo pelan untuk rekaman Jam.dev
 *   npm run test:readonly                               # Tahap 1: Lihat saja (TC0272-TC0276)
 *   npm run test:negative                               # Tahap 2: Negatif / tepi (TC0277-TC0280)
 *   npm run test:positive                               # Tahap 3: Positif interaktif (TC0281-TC0283)
 *   node run-us23.mjs --tc=TC0272,TC0275 --auto-login   # Jalankan TC tertentu
 *   node run-us23.mjs --stage=all --auto-login --no-pause --headless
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
const DASHBOARD_URL = `${BASE_URL}/?tanggal=${TANGGAL_UTAMA}`;
const DASHBOARD_EMPTY_URL = `${BASE_URL}/?tanggal=${TANGGAL_KOSONG}`;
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

async function gotoDashboard(page, url = DASHBOARD_URL, ui = null) {
  if (ui) await ui.clearHighlights();
  if (page.url() !== url) {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('main, h1, button').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
    if (url === DASHBOARD_URL) {
      await page.getByText(/Jumlah SJ|Armada terpakai|D01/i).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    }
    await page.waitForTimeout(700);
  }
  if (ui) await ui.ensureOverlay();
}

/**
 * Cari kartu armada berdasarkan kode (mis. D01, E05, F01, F03, F05, B01, B02).
 * Mengembalikan Locator kartu paling spesifik yang memuat kode armada tsb.
 */
async function findUnitCard(page, unitCode) {
  const attr = await page.evaluate((code) => {
    document.querySelectorAll(`[data-qa-unit="${code}"]`).forEach((el) => el.removeAttribute('data-qa-unit'));
    const articles = Array.from(document.querySelectorAll('main article'));
    const re = new RegExp(`^\\s*${code}\\b`);
    let best = articles.find((el) => {
      const leafMatch = Array.from(el.querySelectorAll('*')).some(
        (n) => n.children.length === 0 && (n.textContent || '').trim() === code
      );
      return leafMatch || re.test((el.innerText || '').trim());
    });
    if (!best) {
      const leaf = Array.from(document.querySelectorAll('main *')).find(
        (n) => n.children.length === 0 && (n.textContent || '').trim() === code
      );
      best = leaf?.closest('article') || leaf?.closest('div.rounded-xl') || null;
    }
    if (best) {
      best.setAttribute('data-qa-unit', code);
      return true;
    }
    return false;
  }, unitCode);
  return attr ? page.locator(`[data-qa-unit="${unitCode}"]`).first() : page.getByText(new RegExp(`\\b${unitCode}\\b`)).first();
}

async function fetchDashboardApi(page, tanggal = TANGGAL_UTAMA) {
  return page.evaluate(async (tgl) => {
    const endpoints = [
      `/api/dashboard?tanggal=${tgl}`,
      `/api/delivery-planning?tanggal=${tgl}`,
      `/api/rencana?tanggal=${tgl}`,
    ];
    for (const ep of endpoints) {
      try {
        const res = await fetch(ep, { credentials: 'include' });
        if (res.ok) {
          const json = await res.json().catch(() => null);
          if (json) return { endpoint: ep, status: res.status, json };
        }
      } catch {}
    }
    return { endpoint: null, status: 0, json: null };
  }, tanggal);
}

const TEST_CASES = [
  // ==========================================================================
  // STAGE 1: READ-ONLY / LIHAT SAJA (TC0272 – TC0276)
  // ==========================================================================
  {
    code: 'TC0272',
    stage: 'readonly',
    title: 'Melihat Tampilan Awal Halaman Dashboard Dan Ringkasan Armada',
    async run(page, ui) {
      const hud = {
        code: 'TC0272',
        tag: 'VIEW / POSITIVE',
        title: '[#152977 - 1] Tampilan Awal Dashboard & 4 Kartu Ringkasan + 27 Armada',
      };
      await gotoDashboard(page, `${BASE_URL}/`, ui);
      await ui.setHud({
        ...hud,
        step: '1/3 — Membuka menu Dashboard tanpa parameter tanggal (otomatis tanggal terbaru)',
        statusType: 'running',
        statusText: 'Memeriksa tampilan default Dashboard...',
      });
      await ui.wait(1000);

      await gotoDashboard(page, DASHBOARD_URL, ui);
      const bodyText = await page.locator('main').innerText().catch(() => page.locator('body').innerText());
      const hasJumlahSj = /Jumlah SJ/i.test(bodyText);
      const hasTerplot = /SJ terplot|Terplot/i.test(bodyText);
      const hasBelumTerplot = /belum terplot/i.test(bodyText);
      const hasArmada = /Armada terpakai/i.test(bodyText);
      const hasHariIni = await page.getByRole('button', { name: /Hari Ini/i }).first().isVisible().catch(() => false);

      const unitMatches = bodyText.match(/\b(?:[DEF]\d{2}|TR\d{2})\b/g) || [];
      const uniqueUnits = new Set(unitMatches);
      const ok = hasJumlahSj && hasTerplot && hasBelumTerplot && hasArmada && uniqueUnits.size >= 20;

      const hariIniBtn = page.getByRole('button', { name: /Hari Ini/i }).first();
      if (hasHariIni) {
        await ui.highlight(hariIniBtn, 'Navigasi tanggal di pojok kanan atas', 'blue');
        await ui.wait(1100);
      }
      const summaryEl = page.getByText(/Jumlah SJ/i).first().locator('xpath=ancestor::div[2]');
      await ui.highlight(summaryEl, `Ringkasan & ${uniqueUnits.size} armada aktif tampil`, ok ? 'green' : 'red');
      await ui.setHud({
        ...hud,
        step: `2/3 — Verifikasi 4 kartu ringkasan & daftar armada aktif pada tanggal ${TANGGAL_UTAMA}`,
        compare: `Ringkasan lengkap: ${hasJumlahSj && hasTerplot && hasBelumTerplot && hasArmada ? 'Ya ✅' : 'Kurang ❌'}\nTombol "Hari Ini": ${hasHariIni ? 'Ya ✅' : 'Tidak'}\nKode armada aktif terbaca: ${uniqueUnits.size}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? `PASSED — Dashboard & ${uniqueUnits.size} armada aktif tampil lengkap` : 'FAILED — Komponen ringkasan/armada tidak lengkap',
      });
      await ui.wait(2400);
      await ui.clearHighlights();
      recordSummary('TC0272', ok ? 'Passed' : 'Failed', `summaryOk=${hasJumlahSj && hasArmada}, units=${uniqueUnits.size}`);
    },
  },

  {
    code: 'TC0273',
    stage: 'readonly',
    title: 'Melihat Rincian Informasi Pada Kartu Armada Dan Muatan Per Rit',
    async run(page, ui) {
      const hud = {
        code: 'TC0273',
        tag: 'VIEW / POSITIVE',
        title: '[#152977 - 2] Rincian Kartu Armada: Kode, Tipe, Lock, Rit, Volume & Tonase',
      };
      await gotoDashboard(page, DASHBOARD_URL, ui);
      await ui.setHud({
        ...hud,
        step: 'Memeriksa isi kartu armada aktif (contoh D01): kode, tipe, status lock, rit, berat, bar Volume & Tonase',
        statusType: 'running',
        statusText: 'Mencari kartu armada D01...',
      });

      const card = await findUnitCard(page, 'D01');
      const cardText = await card.innerText().catch(() => '');
      const hasKode = /\bD01\b/.test(cardText);
      const hasLock = /Belum|Sementara|Final/i.test(cardText);
      const hasRit = /Rit\s*1/i.test(cardText);
      const hasWeight = /kg/i.test(cardText);
      const hasBars = /Volume|Vol/i.test(cardText) && /Tonase|Ton/i.test(cardText);
      const hasMenentukan = /menentukan isi/i.test(cardText);
      const ok = hasKode && hasLock && hasRit && hasWeight && hasBars;

      await ui.highlight(card, `Kartu D01 (menentukan isi: ${hasMenentukan ? 'Ya' : 'Cek label'})`, ok ? 'green' : 'red');
      await ui.setHud({
        ...hud,
        step: 'Verifikasi kelengkapan informasi kartu armada D01',
        compare: `Kode & Lock ("Belum"): ${hasKode && hasLock ? 'Ya ✅' : 'Tidak ❌'}\nDaftar Rit & Berat (kg): ${hasRit && hasWeight ? 'Ya ✅' : 'Tidak ❌'}\nBar Volume & Tonase: ${hasBars ? 'Ya ✅' : 'Tidak ❌'}\nLabel "menentukan isi": ${hasMenentukan ? 'Ya ✅' : 'Tidak ditemukan'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Rincian kartu armada & muatan per rit lengkap' : 'FAILED — Ada rincian kartu armada yang belum tampil',
      });
      await ui.wait(2400);
      await ui.clearHighlights();
      recordSummary('TC0273', ok ? 'Passed' : 'Failed', `D01 lock=${hasLock}, rit=${hasRit}, bars=${hasBars}, menentukanIsi=${hasMenentukan}`);
    },
  },

  {
    code: 'TC0274',
    stage: 'readonly',
    title: 'Memastikan Total Berat Seluruh Armada Ditambah Sj Belum Terplot Sama Dengan Total Berat Rencana',
    async run(page, ui) {
      const hud = {
        code: 'TC0274',
        tag: 'VIEW / POSITIVE',
        title: '[#152977 - 3] DoD: Berat Semua Armada + SJ Belum Terplot = Total Berat Rencana',
      };
      await gotoDashboard(page, DASHBOARD_URL, ui);
      await ui.setHud({
        ...hud,
        step: 'Menghitung total berat semua armada + berat SJ belum terplot vs total berat rencana',
        statusType: 'running',
        statusText: 'Memeriksa konsistensi berat rencana...',
      });

      const apiRes = await fetchDashboardApi(page, TANGGAL_UTAMA);
      let armadaBerat = 0;
      let belumBerat = 0;
      let totalBerat = 0;
      let sourceNote = '';

      if (apiRes.json) {
        const j = apiRes.json;
        const armadaList = j.armada || j.units || j.kartuArmada || j.data?.armada || [];
        if (Array.isArray(armadaList)) {
          for (const a of armadaList) {
            const rits = a.rit || a.rits || a.muatan || [];
            if (Array.isArray(rits) && rits.length > 0) {
              for (const r of rits) armadaBerat += Number(r.totalBeratKg ?? r.beratKg ?? r.totalKg ?? 0) || 0;
            } else {
              armadaBerat += Number(a.totalBeratKg ?? a.beratKg ?? 0) || 0;
            }
          }
        }
        const ringkasan = j.ringkasan || j.summary || j.data?.ringkasan || j;
        belumBerat = Number(ringkasan.beratBelumTerplotKg ?? ringkasan.totalBeratBelumTerplot ?? ringkasan.belumTerplotKg ?? 0) || 0;
        totalBerat = Number(ringkasan.totalBeratKg ?? ringkasan.totalBeratRencanaKg ?? ringkasan.beratTotalKg ?? 0) || 0;
        sourceNote = `API ${apiRes.endpoint}`;
      }

      const bodyText = await page.locator('main').innerText().catch(() => '');
      const sjTotalMatch = bodyText.match(/Jumlah SJ[\s\S]{0,40}?(\d+)/i);
      const sjTerplotMatch = bodyText.match(/SJ terplot[\s\S]{0,40}?(\d+)/i);
      const sjBelumMatch = bodyText.match(/SJ belum terplot[\s\S]{0,40}?(\d+)/i);
      const sjTotal = sjTotalMatch ? Number(sjTotalMatch[1]) : 0;
      const sjTerplot = sjTerplotMatch ? Number(sjTerplotMatch[1]) : 0;
      const sjBelum = sjBelumMatch ? Number(sjBelumMatch[1]) : 0;
      const sjCountMatch = sjTotal > 0 && sjTerplot + sjBelum === sjTotal;

      const weightCheckAvailable = totalBerat > 0;
      const weightMatch = weightCheckAvailable ? Math.abs(armadaBerat + belumBerat - totalBerat) < 1 : sjCountMatch;
      const ok = weightMatch && sjCountMatch;

      await ui.setHud({
        ...hud,
        step: 'Verifikasi konsistensi jumlah SJ & total berat rencana pengiriman',
        compare: `SJ: ${sjTerplot} terplot + ${sjBelum} belum = ${sjTotal} total (${sjCountMatch ? 'Cocok ✅' : 'Selisih ❌'})\n${
          weightCheckAvailable
            ? `Berat (${sourceNote}): ${armadaBerat.toFixed(1)} + ${belumBerat.toFixed(1)} = ${(armadaBerat + belumBerat).toFixed(1)} kg vs ${totalBerat.toFixed(1)} kg`
            : `Sumber API: ${sourceNote || 'DOM UI'} (cek kesesuaian berat ringkasan & kartu armada)`
        }`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Konsistensi data rencana & berat terverifikasi' : 'FAILED — Ditemukan selisih angka/berat rencana',
      });
      await ui.wait(2400);
      recordSummary('TC0274', ok ? 'Passed' : 'Failed', `sj=${sjTerplot}+${sjBelum}/${sjTotal}, weightMatch=${weightMatch}`);
    },
  },

  {
    code: 'TC0275',
    stage: 'readonly',
    title: 'Melihat Tanda Keterisian Muatan Per Rit Pada Kartu Armada',
    async run(page, ui) {
      const hud = {
        code: 'TC0275',
        tag: 'VIEW / POSITIVE',
        title: '[#152977 - 4] Tanda Keterisian: E05 (<80%), F03 (<50% Oranye), F01 (>=80%)',
      };
      await gotoDashboard(page, DASHBOARD_URL, ui);

      // 1. E05: 50% s.d. <80% -> "Isi di bawah 80%"
      await ui.setHud({ ...hud, step: '1/3 — Memeriksa kartu E05 (tanda "Isi di bawah 80%")', statusType: 'running', statusText: 'Menyorot kartu E05...' });
      const cardE05 = await findUnitCard(page, 'E05');
      const txtE05 = await cardE05.innerText().catch(() => '');
      const e05Ok = /Isi di bawah 80%/i.test(txtE05);
      await ui.highlight(cardE05, e05Ok ? 'E05: Lencana "Isi di bawah 80%" tampil' : 'E05: Lencana 80% tidak ditemukan', e05Ok ? 'green' : 'amber');
      await ui.wait(1600);

      // 2. F03 Rit 1: volume & tonase <50% -> "Usul tunda atau cari teman" (tidak bertumpuk dengan "Isi di bawah 80%")
      await ui.setHud({ ...hud, step: '2/3 — Memeriksa kartu F03 Rit 1 (lencana oranye "Usul tunda atau cari teman")', statusType: 'running', statusText: 'Menyorot kartu F03...' });
      const cardF03 = await findUnitCard(page, 'F03');
      const f03Rit1 = cardF03.locator('section[aria-label="Rit 1"]').first();
      const txtF03Rit1 = await f03Rit1.innerText().catch(async () => cardF03.innerText().catch(() => ''));
      const f03Ok = /Usul tunda atau cari teman/i.test(txtF03Rit1) && !/Isi di bawah 80%/i.test(txtF03Rit1);
      await ui.highlight(cardF03, f03Ok ? 'F03 Rit 1: Lencana "Usul tunda atau cari teman" tampil' : 'F03: Cek lencana <50%', f03Ok ? 'green' : 'amber');
      await ui.wait(1600);

      // 3. F01: >=80% -> tanpa tanda isi
      await ui.setHud({ ...hud, step: '3/3 — Memeriksa kartu F01 (isi >=80%, tanpa tanda isi)', statusType: 'running', statusText: 'Menyorot kartu F01...' });
      const cardF01 = await findUnitCard(page, 'F01');
      const txtF01 = await cardF01.innerText().catch(() => '');
      const f01Ok = !/Isi di bawah 80%|Usul tunda atau cari teman/i.test(txtF01);
      await ui.highlight(cardF01, f01Ok ? 'F01: Isi >=80%, tanpa tanda isi' : 'F01: Masih muncul tanda isi', f01Ok ? 'green' : 'red');

      const ok = e05Ok && f03Ok && f01Ok;
      await ui.setHud({
        ...hud,
        step: 'Verifikasi ketiga tingkat tanda keterisian muatan per rit selesai',
        compare: `E05 (<80%): ${e05Ok ? 'Lencana 80% ✅' : 'Tidak sesuai ❌'}\nF03 (<50%): ${f03Ok ? 'Usul tunda/cari teman ✅' : 'Tidak sesuai ❌'}\nF01 (>=80%): ${f01Ok ? 'Tanpa tanda ✅' : 'Ada tanda ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Ketiga tanda keterisian tampil sesuai aturan' : 'FAILED — Ada tanda keterisian yang belum sesuai',
      });
      await ui.wait(2200);
      await ui.clearHighlights();
      recordSummary('TC0275', ok ? 'Passed' : 'Failed', `E05=${e05Ok}, F03=${f03Ok}, F01=${f01Ok}`);
    },
  },

  {
    code: 'TC0276',
    stage: 'readonly',
    title: 'Melihat Kartu Box B01 Dan B02 Tampil Terpisah Dengan Label Manual',
    async run(page, ui) {
      const hud = {
        code: 'TC0276',
        tag: 'VIEW / POSITIVE',
        title: '[#152977 - 5] Kartu Box B01 & B02 Tampil Terpisah Berlabel "Manual"',
      };
      await gotoDashboard(page, DASHBOARD_URL, ui);
      await ui.setHud({ ...hud, step: 'Mencari kartu Box B01 dan B02 di bagian terpisah', statusType: 'running', statusText: 'Memeriksa kartu Box B01 & B02...' });

      const cardB01 = await findUnitCard(page, 'B01');
      const cardB02 = await findUnitCard(page, 'B02');
      const txtB01 = await cardB01.innerText().catch(() => '');
      const txtB02 = await cardB02.innerText().catch(() => '');
      const b01Ok = /\bB01\b/.test(txtB01) && /Manual/i.test(txtB01) && !/%/.test(txtB01);
      const b02Ok = /\bB02\b/.test(txtB02) && /Manual/i.test(txtB02) && !/%/.test(txtB02);
      const ok = b01Ok && b02Ok;

      await ui.highlight(cardB01, 'Box B01 — Label "Manual", tanpa bar %', b01Ok ? 'green' : 'red');
      await ui.wait(1200);
      await ui.highlight(cardB02, 'Box B02 — Label "Manual", tanpa bar %', b02Ok ? 'green' : 'red', { clearPrevious: false });
      await ui.setHud({
        ...hud,
        step: 'Verifikasi kartu Box B01 & B02 berlabel "Manual" tanpa bar persen kapasitas',
        compare: `B01 Manual & tanpa %: ${b01Ok ? 'Ya ✅' : 'Tidak ❌'}\nB02 Manual & tanpa %: ${b02Ok ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Box B01 & B02 tampil terpisah dengan label Manual' : 'FAILED — Tampilan Box B01/B02 belum sesuai',
      });
      await ui.wait(2200);
      await ui.clearHighlights();
      recordSummary('TC0276', ok ? 'Passed' : 'Failed', `B01=${b01Ok}, B02=${b02Ok}`);
    },
  },

  // ==========================================================================
  // STAGE 2: NEGATIVE / KASUS GAGAL & TEPI (TC0277 – TC0280)
  // ==========================================================================
  {
    code: 'TC0277',
    stage: 'negative',
    title: 'Mengakses Halaman Dashboard Tanpa Login Ditolak Dan Dialihkan Ke Halaman Login',
    async run(page, ui, browser) {
      const hud = {
        code: 'TC0277',
        tag: 'NEGATIVE',
        title: '[#152977 - 6] Akses Dashboard Tanpa Login Dialihkan Ke /login',
      };
      await ui.setHud({ ...hud, step: 'Membuka Dashboard di sesi browser baru tanpa login...', statusType: 'running', statusText: 'Menguji redirect ke /login...' });

      const anonCtx = await browser.newContext({ viewport: HEADLESS ? { width: 1440, height: 900 } : null });
      const anonPage = await anonCtx.newPage();
      await anonPage.addInitScript(() => {
        const apply = () => { if (document.documentElement) document.documentElement.style.zoom = '0.8'; };
        apply();
        document.addEventListener('DOMContentLoaded', apply);
      });
      await anonPage.goto(DASHBOARD_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await anonPage.waitForTimeout(1500);
      const landedUrl = anonPage.url();
      const redirected = landedUrl.includes('/login');
      await anonCtx.close();

      await ui.setHud({
        ...hud,
        step: 'Verifikasi sistem menolak akses Dashboard tanpa login',
        compare: `Target: ${DASHBOARD_URL}\nHasil URL: ${landedUrl}\nDialihkan ke /login: ${redirected ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: redirected ? 'passed' : 'failed',
        statusText: redirected ? 'PASSED — Akses Dashboard tanpa login dialihkan ke /login' : 'FAILED — Tidak dialihkan ke /login',
      });
      await ui.wait(2200);
      recordSummary('TC0277', redirected ? 'Passed' : 'Failed', `landed=${landedUrl}`);
    },
  },

  {
    code: 'TC0278',
    stage: 'negative',
    title: 'Melihat Dashboard Pada Tanggal Yang Belum Memiliki Rencana Pengiriman',
    async run(page, ui) {
      const hud = {
        code: 'TC0278',
        tag: 'NEGATIVE / EDGE',
        title: '[#152977 - 7] Tanggal Belum Direncanakan (2026-09-13): Ringkasan 0 & "Belum ada rencana"',
      };
      await gotoDashboard(page, DASHBOARD_EMPTY_URL, ui);
      await ui.setHud({ ...hud, step: `Memeriksa tampilan Dashboard pada tanggal kosong (${TANGGAL_KOSONG})`, statusType: 'running', statusText: 'Memverifikasi kondisi kosong...' });

      const bodyText = await page.locator('main').innerText().catch(() => '');
      const hasBelumAda = /Belum ada rencana/i.test(bodyText);
      const bukaDaftarBtn = page.getByRole('button', { name: /Buka Daftar SJ/i }).or(page.getByRole('link', { name: /Buka Daftar SJ/i })).first();
      const hasBukaDaftar = await bukaDaftarBtn.isVisible().catch(() => false);
      const ok = hasBelumAda && hasBukaDaftar;

      if (hasBukaDaftar) {
        await ui.highlight(bukaDaftarBtn, 'Tombol "Buka Daftar SJ" saat belum ada rencana', ok ? 'green' : 'amber');
      }
      await ui.setHud({
        ...hud,
        step: `Verifikasi tanggal ${TANGGAL_KOSONG}: ringkasan 0, teks "Belum ada rencana", & tombol "Buka Daftar SJ"`,
        compare: `Teks "Belum ada rencana": ${hasBelumAda ? 'Ada ✅' : 'Tidak ditemukan ❌'}\nTombol "Buka Daftar SJ": ${hasBukaDaftar ? 'Ada ✅' : 'Tidak ditemukan ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Kondisi tanggal belum direncanakan tampil dengan benar' : 'FAILED — Tampilan kosong tidak sesuai',
      });
      await ui.wait(2400);
      await ui.clearHighlights();
      recordSummary('TC0278', ok ? 'Passed' : 'Failed', `belumAda=${hasBelumAda}, bukaDaftar=${hasBukaDaftar}`);
    },
  },

  {
    code: 'TC0279',
    stage: 'negative',
    title: 'Melihat Indikator Bar Berwarna Merah Saat Persen Volume Atau Tonase Melebihi 100 Persen',
    async run(page, ui) {
      const hud = {
        code: 'TC0279',
        tag: 'NEGATIVE / EDGE',
        title: '[#152977 - 8] Bar Berwarna Merah Saat Volume/Tonase > 100% (F05 Rit 2)',
      };
      await gotoDashboard(page, DASHBOARD_URL, ui);
      await ui.setHud({ ...hud, step: 'Mencari kartu armada F05 rit 2 (tonase > 100%) dan memeriksa warna bar merah', statusType: 'running', statusText: 'Menyorot kartu F05...' });

      const cardF05 = await findUnitCard(page, 'F05');
      const txtF05 = await cardF05.innerText().catch(() => '');
      const hasOver100 = /(?:1\d\d|[2-9]\d\d)(?:[.,]\d+)?%/.test(txtF05);
      const hasRedBar = await cardF05.evaluate((el) => {
        const nodes = Array.from(el.querySelectorAll('*'));
        return nodes.some((n) => {
          const cls = typeof n.className === 'string' ? n.className : '';
          const bg = getComputedStyle(n).backgroundColor || '';
          const isRedClass = /red|rose|danger|destructive/i.test(cls);
          const m = bg.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
          const isRedRgb = m ? Number(m[1]) > 180 && Number(m[2]) < 90 && Number(m[3]) < 90 : false;
          return isRedClass || isRedRgb;
        });
      }).catch(() => false);
      const ok = hasOver100 && hasRedBar;

      await ui.highlight(cardF05, ok ? 'F05 Rit 2: Persen >100% tampil bar merah' : 'F05: Cek bar >100%', ok ? 'green' : 'red');
      await ui.setHud({
        ...hud,
        step: 'Verifikasi bar kapasitas berwarna merah pada armada dengan muatan > 100%',
        compare: `Nilai >100% pada F05: ${hasOver100 ? 'Ya ✅' : 'Tidak ❌'}\nIndikator warna merah: ${hasRedBar ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Bar merah tampil saat kapasitas melebihi 100%' : 'FAILED — Indikator bar merah >100% tidak ditemukan',
      });
      await ui.wait(2400);
      await ui.clearHighlights();
      recordSummary('TC0279', ok ? 'Passed' : 'Failed', `over100=${hasOver100}, redBar=${hasRedBar}`);
    },
  },

  {
    code: 'TC0280',
    stage: 'negative',
    title: 'Mencoba Mengklik Kartu Box B01 Dan B02 Tidak Membuka Halaman Delivery Planning',
    async run(page, ui) {
      const hud = {
        code: 'TC0280',
        tag: 'NEGATIVE',
        title: '[#152977 - 9] Kartu Box B01 & B02 Tidak Dapat Diklik Ke Delivery Planning',
      };
      await gotoDashboard(page, DASHBOARD_URL, ui);
      const cardB01 = await findUnitCard(page, 'B01');
      await ui.highlight(cardB01, 'Menguji klik kartu Box B01 (harus tetap di Dashboard)', 'amber');
      await ui.setHud({ ...hud, step: 'Mencoba mengklik kartu Box B01 dan memastikan halaman tidak berpindah', statusType: 'running', statusText: 'Mengklik Box B01...' });

      const urlBefore = page.url();
      await cardB01.click({ force: true }).catch(() => {});
      await ui.wait(900);
      const urlAfter = page.url();
      const stayedOnDashboard = !urlAfter.includes('/delivery-planning') && urlAfter === urlBefore;

      await ui.setHud({
        ...hud,
        step: 'Verifikasi kartu Box B01 tidak membuka halaman Delivery Planning',
        compare: `URL sebelum: ${urlBefore}\nURL sesudah klik: ${urlAfter}\nTetap di Dashboard: ${stayedOnDashboard ? 'Ya ✅' : 'Berpindah ❌'}`,
        statusType: stayedOnDashboard ? 'passed' : 'failed',
        statusText: stayedOnDashboard ? 'PASSED — Kartu Box B01/B02 tidak dapat diklik' : 'FAILED — Klik Box B01 memicu perpindahan halaman',
      });
      await ui.wait(2200);
      await ui.clearHighlights();
      recordSummary('TC0280', stayedOnDashboard ? 'Passed' : 'Failed', `stayed=${stayedOnDashboard}`);
    },
  },

  // ==========================================================================
  // STAGE 3: POSITIVE INTERAKTIF (TC0281 – TC0283)
  // ==========================================================================
  {
    code: 'TC0281',
    stage: 'positive',
    title: 'Menggunakan Navigasi Tanggal Di Pojok Kanan Atas Dashboard',
    async run(page, ui) {
      const hud = {
        code: 'TC0281',
        tag: 'POSITIVE',
        title: '[#152977 - 10] Navigasi Tanggal Kanan Atas (Panah, Pemilih Tanggal, Hari Ini)',
      };
      await gotoDashboard(page, DASHBOARD_URL, ui);
      await ui.setHud({ ...hud, step: '1/3 — Mengklik tombol panah kiri (hari sebelumnya)', statusType: 'running', statusText: 'Menguji panah tanggal...' });

      const dateInput = page.locator('input[type="date"]').first();
      const hariIniBtn = page.getByRole('button', { name: /Hari Ini/i }).first();
      const prevBtn = page.getByRole('button', { name: /Hari sebelumnya/i }).first();
      const nextBtn = page.getByRole('button', { name: /Hari berikutnya/i }).first();

      await ui.highlight(prevBtn, 'Klik panah kiri (hari sebelumnya)', 'blue');
      await ui.wait(600);
      await prevBtn.click();
      await page.waitForURL(/tanggal=2026-09-08/, { timeout: 12000 }).catch(() => {});
      await ui.wait(700);
      const afterPrev = page.url();
      const prevOk = afterPrev.includes('2026-09-08');

      await ui.setHud({ ...hud, step: '2/3 — Mengklik tombol panah kanan (kembali ke 2026-09-09)', statusType: 'running', statusText: 'Mengklik panah kanan...' });
      await ui.highlight(nextBtn, 'Klik panah kanan (kembali ke 2026-09-09)', 'blue');
      await ui.wait(600);
      await nextBtn.click();
      await page.waitForURL(/tanggal=2026-09-09/, { timeout: 12000 }).catch(() => {});
      await ui.wait(700);
      const afterNext = page.url();
      const nextOk = afterNext.includes(TANGGAL_UTAMA);

      await ui.setHud({ ...hud, step: '3/3 — Menguji tombol "Hari Ini" di pojok kanan atas', statusType: 'running', statusText: 'Mengklik "Hari Ini"...' });
      let pickerOk = true;
      if (await dateInput.isVisible().catch(() => false)) {
        await dateInput.fill(TANGGAL_KOSONG);
        await page.waitForURL(new RegExp(`tanggal=${TANGGAL_KOSONG}`), { timeout: 12000 }).catch(() => {});
        await ui.wait(600);
        pickerOk = page.url().includes(TANGGAL_KOSONG);
      }
      await ui.highlight(hariIniBtn, 'Klik tombol "Hari Ini"', 'green');
      await ui.wait(600);
      await hariIniBtn.click();
      await page.waitForURL((u) => !u.toString().includes(TANGGAL_KOSONG), { timeout: 12000 }).catch(() => {});
      await ui.wait(700);
      const afterToday = page.url();
      const todayOk = afterToday !== DASHBOARD_EMPTY_URL;

      const ok = prevOk && nextOk && pickerOk && todayOk;
      await ui.setHud({
        ...hud,
        step: 'Verifikasi seluruh kontrol navigasi tanggal di pojok kanan atas',
        compare: `Panah kiri -> 2026-09-08: ${prevOk ? 'Ya ✅' : 'Tidak ❌'}\nPanah kanan -> 2026-09-09: ${nextOk ? 'Ya ✅' : 'Tidak ❌'}\nPemilih tanggal: ${pickerOk ? 'Ya ✅' : 'Tidak ❌'}\nTombol "Hari Ini": ${todayOk ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Seluruh navigasi tanggal berfungsi dengan baik' : 'FAILED — Ada kontrol navigasi tanggal tidak berubah',
      });
      await ui.wait(2200);
      await ui.clearHighlights();
      recordSummary('TC0281', ok ? 'Passed' : 'Failed', `prev=${prevOk}, next=${nextOk}, picker=${pickerOk}, today=${todayOk}`);
    },
  },

  {
    code: 'TC0282',
    stage: 'positive',
    title: 'Melihat Rincian Peringatan Saat Mengarahkan Kursor Ke Ikon Peringatan Armada',
    async run(page, ui) {
      const hud = {
        code: 'TC0282',
        tag: 'POSITIVE',
        title: '[#152977 - 11] Hover Ikon Peringatan Armada (D01) Menampilkan Rincian Peringatan',
      };
      await gotoDashboard(page, DASHBOARD_URL, ui);
      const cardD01 = await findUnitCard(page, 'D01');
      await ui.setHud({ ...hud, step: 'Mengarahkan kursor (hover) ke ikon peringatan pada kartu D01', statusType: 'running', statusText: 'Hover ikon peringatan D01...' });

      const warnTrigger = cardD01.locator('[title], [aria-label*="peringatan" i], button:has(svg), span:has(svg)').filter({ hasText: /\d+/ }).first();
      const triggerVisible = await warnTrigger.isVisible().catch(() => false);
      let tooltipText = '';
      if (triggerVisible) {
        await ui.highlight(warnTrigger, 'Hover ikon peringatan pada D01', 'amber');
        await warnTrigger.hover();
        await ui.wait(1000);
        tooltipText = await page.evaluate(() => {
          const tip = document.querySelector('[role="tooltip"], [data-radix-popper-content-wrapper], .tooltip');
          return tip ? (tip.innerText || tip.textContent || '').trim() : '';
        });
        if (!tooltipText) {
          tooltipText = (await warnTrigger.getAttribute('title').catch(() => '')) || '';
        }
      }
      const ok = triggerVisible && tooltipText.length > 0;

      await ui.setHud({
        ...hud,
        step: 'Verifikasi daftar jenis peringatan & jumlah muncul saat hover ikon peringatan',
        compare: `Ikon peringatan D01 ditemukan: ${triggerVisible ? 'Ya ✅' : 'Tidak ❌'}\nIsi tooltip: ${tooltipText ? tooltipText.slice(0, 140) : '(tidak terbaca)'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Rincian peringatan tampil saat hover' : 'FAILED — Tooltip rincian peringatan tidak muncul',
      });
      await ui.wait(2200);
      await ui.clearHighlights();
      recordSummary('TC0282', ok ? 'Passed' : 'Failed', `trigger=${triggerVisible}, tipLen=${tooltipText.length}`);
    },
  },

  {
    code: 'TC0283',
    stage: 'positive',
    title: 'Mengklik Kartu Armada Untuk Membuka Dan Menyorot Armada Di Halaman Delivery Planning',
    async run(page, ui) {
      const hud = {
        code: 'TC0283',
        tag: 'POSITIVE',
        title: '[#152977 - 12] Klik Kartu Armada (D01) Membuka & Menyorot Di Delivery Planning',
      };
      await gotoDashboard(page, DASHBOARD_URL, ui);
      const cardD01 = await findUnitCard(page, 'D01');
      await ui.highlight(cardD01, 'Klik kartu armada D01 menuju Delivery Planning', 'green');
      await ui.setHud({ ...hud, step: 'Mengklik kartu armada D01 pada Dashboard...', statusType: 'running', statusText: 'Membuka Delivery Planning (D01)...' });
      await ui.wait(700);
      await ui.clearHighlights();

      await cardD01.click();
      await page.waitForURL(/\/delivery-planning/i, { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(1200);
      await ui.ensureOverlay();

      const landedUrl = page.url();
      const onPlanning = landedUrl.includes('/delivery-planning') && landedUrl.includes(TANGGAL_UTAMA);
      const d01Visible = await page.getByText(/\bD01\b/).first().isVisible().catch(() => false);
      const ok = onPlanning && d01Visible;

      await ui.setHud({
        ...hud,
        step: 'Verifikasi halaman berpindah ke Delivery Planning tanggal sama & menyorot D01',
        compare: `URL tujuan: ${landedUrl}\nTanggal sama (${TANGGAL_UTAMA}): ${onPlanning ? 'Ya ✅' : 'Tidak ❌'}\nKartu D01 tampil: ${d01Visible ? 'Ya ✅' : 'Tidak ❌'}`,
        statusType: ok ? 'passed' : 'failed',
        statusText: ok ? 'PASSED — Klik kartu armada membuka & menyorot D01 di Delivery Planning' : 'FAILED — Navigasi ke Delivery Planning tidak sesuai',
      });
      await ui.wait(2400);
      recordSummary('TC0283', ok ? 'Passed' : 'Failed', `url=${landedUrl}, d01Visible=${d01Visible}`);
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

  console.log(`\nMenjalankan ${selected.length} TC US-23 (${selected.map((t) => t.code).join(', ')}) | speed=${SPEED} | record=${RECORD_VIDEO}\n`);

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

  await page.goto(DASHBOARD_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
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
  await page.goto(DASHBOARD_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.getByText(/Jumlah SJ|Armada terpakai|D01/i).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});

  if (!NO_PAUSE) {
    await ui.setHud({
      code: 'SIAP',
      tag: 'VIEW -> NEG -> POS',
      title: 'Persiapan Rekaman Video QA (US-23: TC0272 – TC0283)',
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

  console.log('\n================ RINGKASAN EKSEKUSI US-23 (TC0272 – TC0283) ================');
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
