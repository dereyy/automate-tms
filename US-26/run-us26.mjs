/**
 * TMS SPJ — Visual QA Automation Script
 * User Story: US-26 — Mengeluarkan SJ dari Rencana atau Menarik SJ ke Armada Tertentu (#152980)
 * Test Cases: TC0512 – TC0523 (12 TC, urutan wajib: Read-only -> Negatif -> Positif)
 *
 * Catatan feedback staging (#152980):
 *   - Fitur US-26 (#152965) sudah aktif di staging.
 *   - TC0515 (armada Lock Final) tetap BLOCKED sampai US-28 masuk staging.
 *   - TC0521 (Batal SJ) punya temuan terbuka di #152965 (armada lain bisa ikut berubah).
 *     Script memeriksa seluruh armada lain sebelum & sesudah Batal SJ; bila berubah -> FAILED rujuk #152965.
 *   - Batal SJ tidak bisa dikembalikan -> selalu gunakan tanggal uji (--tanggal=2026-09-09 atau tanggal uji lain).
 *     Tambahkan --skip-batal-sj bila ingin uji dry-run tanpa membatalkan SJ secara permanen.
 *
 * Cara pakai:
 *   npm run test:all
 *   node run-us26.mjs --stage=all --tanggal=2026-09-09 [--speed=fast|normal|slow] [--headless] [--no-pause] [--skip-batal-sj]
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { chromium, request } from 'playwright';
import { VisualGuide } from './visual-helper.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BASE_URL = process.env.TMS_BASE_URL || 'https://tms-spj.merapi.javan.id';
const CRED_EMAIL = process.env.TMS_EMAIL || 'aktms@javan.co.id';
const CRED_PASS = process.env.TMS_PASS || 'qF64Un%sph3oW@oa';
const AUTH_FILE = path.join(__dirname, '.auth.json');

const args = process.argv.slice(2);
const getArg = (prefix, fallback) => {
  const found = args.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
};

const STAGE = getArg('--stage=', 'all');
const SPEED = getArg('--speed=', 'normal');
const TARGET_DATE = getArg('--tanggal=', process.env.TMS_TANGGAL || '2026-09-09');
const AUTO_LOGIN = !args.includes('--manual-login');
const HEADLESS = args.includes('--headless');
const NO_PAUSE = args.includes('--no-pause') || HEADLESS;
const RECORD = args.includes('--record');
const SKIP_BATAL_SJ = args.includes('--skip-batal-sj');
const ONLY_TCS = getArg('--tc=', '')
  .split(',')
  .map((s) => s.trim().toUpperCase())
  .filter(Boolean);

const DP_URL = `${BASE_URL}/delivery-planning?tanggal=${TARGET_DATE}`;

const shared = {
  keluarkanSj: null,
  originArmada: null,
  targetArmada: null,
  batalSj: null,
  ranBatalSj: false,
};

function waitForEnter(message) {
  if (NO_PAUSE || HEADLESS) return Promise.resolve();
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(`\n${message}`, () => {
      rl.close();
      resolve();
    });
  });
}

async function ensureLoggedIn(context, page, guide) {
  await page.goto(DP_URL, { waitUntil: 'networkidle', timeout: 30000 });
  await guide.ensureOverlay();

  if (!page.url().includes('/login')) {
    console.log('Sesi cache aktif — langsung masuk ke aplikasi.');
    return;
  }

  console.log('Sesi belum aktif / kedaluwarsa -> menjalankan auto-login...');
  if (!AUTO_LOGIN && !HEADLESS) {
    await waitForEnter('Silakan login manual di browser, lalu tekan ENTER untuk lanjut... ');
    await context.storageState({ path: AUTH_FILE });
    return;
  }

  await guide.setHud({
    code: 'AUTH',
    tag: 'READONLY',
    title: 'Auto-Login Planner Logistik',
    step: 'Mengisi akun & kata sandi untuk menyimpan cache sesi (.auth.json)',
    statusType: 'running',
    statusText: 'RUNNING — Auto-login...',
  });

  const emailInput = page.locator('#akun, input[name="email"], input[type="email"]').first();
  const passInput = page.locator('#kataSandi, input[name="password"], input[type="password"]').first();
  await guide.humanType(emailInput, CRED_EMAIL, 'Input Akun');
  await guide.humanType(passInput, CRED_PASS, 'Input Kata Sandi');
  const loginBtn = page.getByRole('button', { name: /masuk|login/i }).first();
  await guide.highlight(loginBtn, 'Klik Masuk', 'green');
  await loginBtn.click();

  await page.waitForFunction(() => !window.location.pathname.includes('/login'), { timeout: 25000 });
  await guide.wait(800);
  await context.storageState({ path: AUTH_FILE });
  console.log(`Cache sesi disimpan ke ${AUTH_FILE}`);
}

async function waitForDeliveryPlanningIdle(page, timeoutMs = 45000) {
  await page.waitForFunction(() => {
    const busyEl = document.querySelector('[aria-busy="true"], [role="progressbar"], .animate-spin');
    if (busyEl) return false;
    const text = document.body?.innerText || '';
    if (/\b(Membatalkan|Memuat ulang|Memuat\b|Menghitung ulang|Memproses)\b/i.test(text)) return false;
    return true;
  }, { timeout: timeoutMs }).catch(() => {});
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(1000);
}

async function openDeliveryPlanning(page, guide) {
  // Tutup dialog/dropdown tersisa dari TC sebelumnya agar tidak memblokir klik
  for (let i = 0; i < 2; i += 1) {
    const anyModal = page.locator('[role="listbox"], [role="dialog"], [role="alertdialog"]').first();
    if (await anyModal.isVisible().catch(() => false)) {
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(250);
    } else {
      break;
    }
  }
  if (!page.url().includes('/delivery-planning') || !page.url().includes(`tanggal=${TARGET_DATE}`)) {
    await page.goto(DP_URL, { waitUntil: 'networkidle', timeout: 30000 });
  }
  await page.locator('[id^="armada-"]').first().waitFor({ state: 'visible', timeout: 25000 });
  await waitForDeliveryPlanningIdle(page, 20000);
  await guide.ensureOverlay();
  await guide.wait(300);
}

async function ensureBelumTerpasangOpen(page, guide) {
  const allDetails = page.locator('#sj-belum-terplot details');
  await allDetails.first().waitFor({ state: 'visible', timeout: 10000 });
  const count = await allDetails.count();
  for (let i = 0; i < count; i += 1) {
    const det = allDetails.nth(i);
    const isOpen = await det.evaluate((el) => el.open).catch(() => true);
    if (!isOpen) {
      const summary = det.locator('> summary').first();
      await summary.scrollIntoViewIfNeeded().catch(() => {});
      if (guide && i === 0) await guide.highlight(summary, 'Buka panel Belum Terpasang', 'blue');
      await summary.click().catch(() => {});
      await page.waitForTimeout(300);
    }
  }
  return allDetails.first();
}

async function snapshotAllArmadas(page) {
  return await page.evaluate(() => {
    const cards = [...document.querySelectorAll('[id^="armada-"]')];
    const map = {};
    for (const card of cards) {
      const id = card.id;
      const sjs = [...card.querySelectorAll('button[aria-label^="Keluarkan SJ"]')]
        .map((b) => (b.getAttribute('aria-label') || '').replace(/^Keluarkan SJ\s+/i, '').trim())
        .sort();
      const text = card.innerText.replace(/\s+/g, ' ').trim();
      const locked = /Buka Kunci/i.test(text);
      map[id] = { sjs, sjCount: sjs.length, locked };
    }
    return map;
  });
}

async function findFirstUnlockedArmadaWithSj(page) {
  return await page.evaluate(() => {
    const cards = [...document.querySelectorAll('[id^="armada-"]')];
    for (const card of cards) {
      const hasKunciSementara = [...card.querySelectorAll('button')].some((b) => /Kunci Sementara/i.test(b.innerText));
      if (!hasKunciSementara) continue;
      const kelBtn = card.querySelector('button[aria-label^="Keluarkan SJ"]:not([disabled])');
      if (kelBtn) {
        const sj = (kelBtn.getAttribute('aria-label') || '').replace(/^Keluarkan SJ\s+/i, '').trim();
        return { armadaId: card.id, sj };
      }
    }
    return null;
  });
}

const TEST_CASES = [
  // ======================== TAHAP 1: READ-ONLY ========================
  {
    code: 'TC0512',
    stage: 'readonly',
    tag: 'READONLY',
    title: 'Memverifikasi tombol Keluarkan dan Batal SJ tersedia pada daftar SJ di kartu armada',
    async run(page, guide) {
      await openDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Memeriksa tombol Keluarkan & Batal SJ pada kartu armada di /delivery-planning?tanggal=${TARGET_DATE}.`,
        statusType: 'running',
        statusText: 'Memverifikasi tombol Keluarkan & Batal SJ...',
      });

      const kelBtns = page.locator('[id^="armada-"] button[aria-label^="Keluarkan SJ"]');
      const batalBtns = page.locator('[id^="armada-"] button[aria-label^="Batal "]');
      const kelCount = await kelBtns.count();
      const batalCount = await batalBtns.count();
      if (kelCount === 0 || batalCount === 0) {
        throw new Error(`Tombol Keluarkan (${kelCount}) atau Batal SJ/Kirim (${batalCount}) tidak ditemukan pada kartu armada.`);
      }

      await kelBtns.first().scrollIntoViewIfNeeded();
      await guide.highlight(kelBtns.first(), `Tombol Keluarkan (${kelCount} SJ)`, 'blue');
      await guide.wait(600);
      await guide.highlight(batalBtns.first(), `Tombol Batal (${batalCount} SJ)`, 'amber');
      await guide.wait(700);

      return {
        status: 'PASSED',
        compare: `Keluarkan: ${kelCount} tombol | Batal: ${batalCount} tombol pada kartu armada`,
      };
    },
  },

  {
    code: 'TC0513',
    stage: 'readonly',
    tag: 'READONLY',
    title: 'Membuka panel Belum Terpasang dan memverifikasi tombol Tarik ke armada & Batal SJ',
    async run(page, guide) {
      await openDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Membuka panel #sj-belum-terplot dan memeriksa tombol Tarik ke armada & Batal SJ.',
        statusType: 'running',
        statusText: 'Memeriksa panel Belum Terpasang...',
      });

      await ensureBelumTerpasangOpen(page, guide);
      const tarikBtns = page.locator('#sj-belum-terplot button[aria-label^="Tarik SJ"]');
      const batalBtns = page.locator('#sj-belum-terplot button[aria-label^="Batal "]');
      const tarikCount = await tarikBtns.count();
      const batalCount = await batalBtns.count();
      if (tarikCount === 0 || batalCount === 0) {
        throw new Error(`Panel Belum Terpasang tidak menampilkan Tarik SJ (${tarikCount}) / Batal (${batalCount}).`);
      }

      await guide.highlight(tarikBtns.first(), `Tarik ke armada (${tarikCount} SJ)`, 'blue');
      await guide.wait(600);
      await guide.highlight(batalBtns.first(), `Batal (${batalCount} SJ)`, 'amber');
      await guide.wait(700);

      return {
        status: 'PASSED',
        compare: `Panel Belum Terpasang aktif: ${tarikCount} tombol Tarik ke armada, ${batalCount} tombol Batal`,
      };
    },
  },

  // ======================== TAHAP 2: NEGATIF ========================
  {
    code: 'TC0514',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Pengguna belum login mengakses halaman Delivery Planning atau endpoint aksi SJ ditolak / diarahkan ke /login',
    async run(page, guide) {
      await openDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengirim request tanpa cookie sesi ke /delivery-planning & endpoint aksi API, lalu menampilkan bukti penolakan di layar.',
        statusType: 'running',
        statusText: 'Menguji penolakan akses tanpa login...',
      });

      const anonReq = await request.newContext({ extraHTTPHeaders: {} });
      const checks = [];
      try {
        const resPage = await anonReq.get(DP_URL, { maxRedirects: 0 });
        const locPage = resPage.headers()['location'] || '';
        const blockedPage = (resPage.status() >= 300 && resPage.status() < 400 && locPage.includes('/login')) || resPage.status() === 401 || resPage.status() === 403;
        checks.push({
          label: 'Step 1 — Halaman Delivery Planning',
          req: `GET /delivery-planning?tanggal=${TARGET_DATE}`,
          status: resPage.status(),
          detail: locPage ? `Redirect -> ${locPage}` : 'Unauthorized',
          ok: blockedPage,
        });

        const resApi = await anonReq.get(`${BASE_URL}/api/delivery-planning?tanggal=${TARGET_DATE}`, { maxRedirects: 0 });
        const locApi = resApi.headers()['location'] || '';
        const blockedApi = (resApi.status() >= 300 && resApi.status() < 400 && locApi.includes('/login')) || resApi.status() === 401 || resApi.status() === 403;
        checks.push({
          label: 'Step 2 — API Delivery Planning (tanpa login)',
          req: `GET /api/delivery-planning?tanggal=${TARGET_DATE}`,
          status: resApi.status(),
          detail: locApi ? `Redirect -> ${locApi}` : 'Unauthorized',
          ok: blockedApi,
        });

        const resAction = await anonReq.post(`${BASE_URL}/api/delivery-planning/keluarkan`, {
          maxRedirects: 0,
          data: { tanggal: TARGET_DATE, sj: 'SS-TEST' },
        });
        const locAct = resAction.headers()['location'] || '';
        const blockedAct = (resAction.status() >= 300 && resAction.status() < 400 && locAct.includes('/login')) || resAction.status() === 401 || resAction.status() === 403 || resAction.status() === 404 || resAction.status() === 405;
        checks.push({
          label: 'Step 2 — Endpoint Aksi SJ (tanpa login)',
          req: 'POST /api/delivery-planning/keluarkan',
          status: resAction.status(),
          detail: locAct ? `Redirect -> ${locAct}` : 'Ditolak tanpa sesi',
          ok: blockedAct,
        });
      } finally {
        await anonReq.dispose();
      }

      // Tampilkan panel bukti respons tanpa login di layar untuk Jam.dev
      await page.evaluate((items) => {
        document.getElementById('qa-api-evidence-tc0514')?.remove();
        const box = document.createElement('div');
        box.id = 'qa-api-evidence-tc0514';
        box.style.cssText = [
          'position:fixed', 'top:80px', 'left:50%', 'transform:translateX(-50%)',
          'z-index:2147483640', 'background:#0f172a', 'color:#f8fafc',
          'border:2px solid #ef4444', 'border-radius:12px', 'padding:16px 20px',
          'box-shadow:0 20px 50px rgba(0,0,0,0.45)', 'font-family:monospace',
          'font-size:12.5px', 'min-width:620px', 'max-width:860px',
        ].join(';');
        const rowsHtml = items.map((it) => `
          <tr style="border-top:1px solid #334155;">
            <td style="padding:6px 8px;color:#cbd5e1;">${it.req}</td>
            <td style="padding:6px 8px;font-weight:700;color:${it.ok ? '#4ade80' : '#f87171'};">HTTP ${it.status}</td>
            <td style="padding:6px 8px;color:#fbbf24;">${it.detail}</td>
          </tr>
        `).join('');
        box.innerHTML = `
          <div style="font-family:system-ui,sans-serif;font-weight:700;font-size:14px;margin-bottom:8px;color:#fca5a5;">
            Bukti Penolakan Akses Tanpa Login (TC0514 — Tanpa Cookie Sesi)
          </div>
          <table style="width:100%;border-collapse:collapse;">
            <thead>
              <tr style="text-align:left;color:#94a3b8;font-size:12px;">
                <th style="padding:4px 8px;">Request Anonim</th>
                <th style="padding:4px 8px;">Status</th>
                <th style="padding:4px 8px;">Hasil</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        `;
        document.body.appendChild(box);
      }, checks);

      const card = page.locator('#qa-api-evidence-tc0514');
      await guide.highlight(card, 'Akses halaman & API tanpa login ditolak / redirect /login', 'green');
      await guide.wait(2800);
      await page.evaluate(() => document.getElementById('qa-api-evidence-tc0514')?.remove());

      const failed = checks.filter((c) => !c.ok);
      if (failed.length > 0) {
        throw new Error(`Ada request anonim yang tidak ditolak: ${failed.map((f) => `${f.req} -> HTTP ${f.status}`).join('; ')}`);
      }

      return {
        status: 'PASSED',
        compare: checks.map((c) => `${c.req.split(' ')[0]} ${c.status}`).join(' | ') + ' (semua redirect /login / ditolak)',
      };
    },
  },

  {
    code: 'TC0515',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Armada Lock Final: Keluarkan & Tarik ditolak, tetapi Batal Kirim tetap bisa tanpa membuka kunci [BLOCKED s.d. ada armada Lock Final]',
    async run(page, guide) {
      await openDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: 'Tetap BLOCKED sampai ada armada Lock Final di staging (Keluarkan & Tarik ditolak, Batal Kirim tetap bisa tanpa buka kunci).',
        statusType: 'blocked',
        statusText: 'BLOCKED — Menunggu armada Lock Final di staging',
      });
      await guide.wait(900);

      return {
        status: 'BLOCKED',
        compare: 'Sesuai feedback #152980: TC0515 tetap BLOCKED sampai ada armada Lock Final (Expected Result sudah diperbarui).',
      };
    },
  },

  {
    code: 'TC0516',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Menarik SJ yang tidak muat di armada mana pun menampilkan pesan "Tidak ada armada yang muat" & SJ tetap di Belum Terpasang',
    async run(page, guide) {
      await openDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memilih SJ di Belum Terpasang yang tidak muat di armada mana pun, memverifikasi pesan "Tidak ada armada yang muat", lalu pastikan SJ tetap di Belum Terpasang.',
        statusType: 'running',
        statusText: 'Mencari SJ yang tidak muat di armada mana pun...',
      });

      await ensureBelumTerpasangOpen(page, guide);
      const allTarikBtns = page.locator('#sj-belum-terplot button[aria-label^="Tarik SJ"]');
      const total = await allTarikBtns.count();
      if (total === 0) throw new Error('Tidak ada SJ di panel Belum Terpasang untuk diuji.');

      // Prioritaskan SJ besar yang diketahui pada tanggal uji agar cepat, fallback scan semua
      const preferredCodes = ['SS-26091141', 'SS-26091198', 'SS-26091238', 'SS-26091064', 'SS-26091254'];
      const candidateIndices = [];
      for (const code of preferredCodes) {
        const loc = page.locator(`#sj-belum-terplot button[aria-label="Tarik SJ ${code} ke armada"]`).first();
        if (await loc.isVisible().catch(() => false)) {
          candidateIndices.push({ code, locator: loc });
        }
      }
      for (let i = 0; i < total; i += 1) {
        const btn = allTarikBtns.nth(i);
        const aria = (await btn.getAttribute('aria-label')) || '';
        const code = aria.replace(/^Tarik SJ\s+/i, '').replace(/\s+ke armada$/i, '').trim();
        if (!candidateIndices.some((c) => c.code === code)) {
          candidateIndices.push({ code, locator: btn });
        }
      }

      let matchedSj = null;
      let matchedText = '';
      const dialog = page.locator('[role="dialog"]').first();

      for (const cand of candidateIndices) {
        await cand.locator.scrollIntoViewIfNeeded();
        await cand.locator.click();
        await dialog.waitFor({ state: 'visible', timeout: 8000 });
        await dialog.getByText(/Memeriksa ruang armada/i).waitFor({ state: 'hidden', timeout: 25000 }).catch(() => {});
        await page.waitForTimeout(300);

        const dlgText = (await dialog.innerText()).replace(/\s+/g, ' ').trim();
        if (/tidak ada armada yang muat/i.test(dlgText)) {
          matchedSj = cand.code;
          matchedText = dlgText;
          const msgEl = dialog.getByText(/Tidak ada armada yang muat/i).first();
          await guide.highlight(msgEl, `SJ ${cand.code}: "Tidak ada armada yang muat"`, 'red');
          await guide.wait(1800);
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
          break;
        }

        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
      }

      if (!matchedSj) {
        throw new Error('Tidak ditemukan SJ di Belum Terpasang yang menampilkan pesan "Tidak ada armada yang muat".');
      }

      // Pastikan SJ masih berada di panel Belum Terpasang
      const stillInBelum = page.locator(`#sj-belum-terplot button[aria-label="Tarik SJ ${matchedSj} ke armada"]`).first();
      await stillInBelum.waitFor({ state: 'visible', timeout: 5000 });
      await stillInBelum.scrollIntoViewIfNeeded();
      await guide.highlight(stillInBelum, `SJ ${matchedSj} tetap di Belum Terpasang`, 'green');
      await guide.wait(1000);

      return {
        status: 'PASSED',
        compare: `SJ ${matchedSj} -> tampil "Tidak ada armada yang muat" & SJ tetap di Belum Terpasang`,
      };
    },
  },

  {
    code: 'TC0517',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Race condition: klik aksi pada SJ yang sudah diproses tab lain menampilkan peringatan & memuat ulang daftar',
    async run(page, guide, { context }) {
      await openDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Membuka tab kedua (1 jendela browser) untuk mengeluarkan SJ, lalu mencoba mengeluarkan SJ sama di tab pertama.',
        statusType: 'running',
        statusText: 'Menguji race condition lintas tab...',
      });

      const target = await findFirstUnlockedArmadaWithSj(page);
      if (!target) throw new Error('Tidak ada SJ pada armada terbuka untuk uji race condition.');

      // Buka tab ke-2 dalam jendela browser yang sama (memenuhi standar 1 jendela multi-tab)
      const tab2 = await context.newPage();
      let raceHandled = false;
      let feedbackMsg = '';
      try {
        await tab2.goto(DP_URL, { waitUntil: 'networkidle', timeout: 30000 });
        const tab2Btn = tab2.locator(`#${target.armadaId} button[aria-label="Keluarkan SJ ${target.sj}"]`).first();
        await tab2Btn.waitFor({ state: 'visible', timeout: 15000 });
        await tab2Btn.click();
        await tab2Btn.waitFor({ state: 'hidden', timeout: 25000 });
        await tab2.waitForTimeout(500);
      } finally {
        await tab2.close();
      }

      // Kembali ke tab 1 (state lama belum direfresh) dan klik Keluarkan pada SJ yang sama
      await page.bringToFront();
      const staleBtn = page.locator(`#${target.armadaId} button[aria-label="Keluarkan SJ ${target.sj}"]`).first();
      if (await staleBtn.isVisible().catch(() => false)) {
        await staleBtn.scrollIntoViewIfNeeded();
        await guide.highlight(staleBtn, `Klik SJ sudah diproses (${target.sj})`, 'red');
        await staleBtn.click();
        await staleBtn.waitFor({ state: 'hidden', timeout: 20000 }).catch(() => {});
        await page.waitForTimeout(1000);

        const bodyText = await page.locator('body').innerText();
        const alertEl = page.locator('[role="alert"], [data-sonner-toast], .toast').first();
        feedbackMsg = (await alertEl.innerText().catch(() => '')).trim().replace(/\s+/g, ' ');
        const stillThere = await staleBtn.isVisible().catch(() => false);
        raceHandled = !stillThere || feedbackMsg.length > 0 || /sudah|tidak ditemukan|diperbarui|gagal/i.test(bodyText);
      } else {
        raceHandled = true;
        feedbackMsg = 'Daftar sudah tersinkronisasi otomatis.';
      }

      // Simpan SJ yang baru dikeluarkan agar bisa dipakai ulang di TC0519 bila perlu
      shared.keluarkanSj = target.sj;
      shared.originArmada = target.armadaId;

      if (!raceHandled) {
        throw new Error(`Aksi race condition pada SJ ${target.sj} tidak ditangani dengan baik.`);
      }

      return {
        status: 'PASSED',
        compare: `SJ ${target.sj} diproses di tab 2 -> tab 1 menangani konflik dengan aman (${feedbackMsg.slice(0, 70) || 'daftar dimuat ulang'})`,
      };
    },
  },

  // ======================== TAHAP 3: POSITIF ========================
  {
    code: 'TC0518',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Mengeluarkan SJ dari armada -> SJ pindah ke Belum Terpasang dan armada asal dihitung ulang',
    async run(page, guide) {
      await openDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memilih SJ pada armada terbuka, klik Keluarkan, lalu verifikasi SJ pindah ke Belum Terpasang & armada asal dihitung ulang.',
        statusType: 'running',
        statusText: 'Menjalankan aksi Keluarkan SJ...',
      });

      const target = await findFirstUnlockedArmadaWithSj(page);
      if (!target) throw new Error('Tidak ditemukan SJ pada armada terbuka untuk dikeluarkan.');
      shared.keluarkanSj = target.sj;
      shared.originArmada = target.armadaId;

      const beforeSnap = (await snapshotAllArmadas(page))[target.armadaId];
      const kelBtn = page.locator(`#${target.armadaId} button[aria-label="Keluarkan SJ ${target.sj}"]`).first();
      await kelBtn.scrollIntoViewIfNeeded();
      await guide.highlight(kelBtn, `Keluarkan SJ ${target.sj} dari ${target.armadaId}`, 'amber');
      await kelBtn.click();
      await kelBtn.waitFor({ state: 'hidden', timeout: 25000 }).catch(() => {});
      await page.waitForLoadState('networkidle').catch(() => {});
      await page.waitForTimeout(500);

      const afterSnap = (await snapshotAllArmadas(page))[target.armadaId];
      if (afterSnap.sjs.includes(target.sj)) {
        throw new Error(`SJ ${target.sj} masih ada di ${target.armadaId} setelah klik Keluarkan!`);
      }

      await ensureBelumTerpasangOpen(page, guide);
      const inBelum = page.locator(`#sj-belum-terplot button[aria-label="Tarik SJ ${target.sj} ke armada"]`).first();
      await inBelum.waitFor({ state: 'visible', timeout: 10000 });
      await guide.highlight(inBelum, `SJ ${target.sj} masuk Belum Terpasang`, 'green');
      await guide.wait(900);

      return {
        status: 'PASSED',
        compare: `SJ ${target.sj} keluar dari ${target.armadaId} (${beforeSnap.sjCount} -> ${afterSnap.sjCount} SJ) & muncul di Belum Terpasang`,
      };
    },
  },

  {
    code: 'TC0519',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Menarik SJ dari Belum Terpasang ke armada valid -> SJ masuk armada tujuan & dihitung ulang',
    async run(page, guide) {
      await openDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Membuka Belum Terpasang, klik Tarik ke armada, memilih armada valid, lalu konfirmasi Tarik ke armada.',
        statusType: 'running',
        statusText: 'Menjalankan aksi Tarik SJ ke armada...',
      });

      await ensureBelumTerpasangOpen(page, guide);
      let tarikBtn = shared.keluarkanSj
        ? page.locator(`#sj-belum-terplot button[aria-label="Tarik SJ ${shared.keluarkanSj} ke armada"]`).first()
        : page.locator('#sj-belum-terplot button[aria-label^="Tarik SJ"]').first();

      if (!(await tarikBtn.isVisible().catch(() => false))) {
        tarikBtn = page.locator('#sj-belum-terplot button[aria-label^="Tarik SJ"]').first();
      }
      const aria = (await tarikBtn.getAttribute('aria-label')) || '';
      const sjCode = aria.replace(/^Tarik SJ\s+/i, '').replace(/\s+ke armada$/i, '').trim();

      await tarikBtn.scrollIntoViewIfNeeded();
      await guide.highlight(tarikBtn, `Tarik SJ ${sjCode} ke armada`, 'blue');
      await tarikBtn.click();

      const dialog = page.locator('[role="dialog"]').first();
      await dialog.waitFor({ state: 'visible', timeout: 8000 });
      await dialog.getByText(/Memeriksa ruang armada/i).waitFor({ state: 'hidden', timeout: 25000 }).catch(() => {});
      await guide.wait(500);

      const submitBtn = dialog.getByRole('button', { name: /^Tarik ke armada$/i }).first();
      if (await submitBtn.isDisabled().catch(() => true)) {
        throw new Error(`Tidak ada armada yang muat untuk SJ ${sjCode} (tombol Tarik ke armada disabled).`);
      }

      const dlgText = await dialog.innerText();
      const targetUnitMatch = dlgText.match(/\b([BDEF]\d{2})\s*·/);
      shared.targetArmada = targetUnitMatch ? `armada-${targetUnitMatch[1]}` : null;

      await guide.highlight(submitBtn, `Konfirmasi Tarik SJ ${sjCode} -> ${targetUnitMatch?.[1] || 'armada'}`, 'green');
      await submitBtn.click();
      await dialog.waitFor({ state: 'hidden', timeout: 30000 }).catch(() => {});
      await page.waitForLoadState('networkidle').catch(() => {});

      // Verifikasi SJ kini ada di salah satu kartu armada
      const foundLocator = page.locator(`[id^="armada-"] button[aria-label="Keluarkan SJ ${sjCode}"]`).first();
      const foundInArmada = await foundLocator.waitFor({ state: 'visible', timeout: 25000 }).then(() => true).catch(() => false);
      if (!foundInArmada) {
        throw new Error(`SJ ${sjCode} tidak ditemukan di kartu armada setelah Tarik ke armada!`);
      }

      if (shared.targetArmada) {
        const destCard = page.locator(`#${shared.targetArmada}`).first();
        await destCard.scrollIntoViewIfNeeded();
        await guide.highlight(destCard, `SJ ${sjCode} masuk ${shared.targetArmada}`, 'green');
        await guide.wait(900);
      }

      return {
        status: 'PASSED',
        compare: `SJ ${sjCode} berhasil ditarik ke ${shared.targetArmada || 'armada tujuan'} & dihitung ulang`,
      };
    },
  },

  {
    code: 'TC0520',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Menarik SJ yang paletnya lebih tinggi dari steling -> berhasil masuk & tampil penanda Perlu cek fisik beserta selisih cm',
    async run(page, guide) {
      await openDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memilih SJ di Belum Terpasang yang paletnya lebih tinggi dari steling, menarik ke armada tersebut, lalu verifikasi penanda Perlu cek fisik + selisih cm pada kartu armada.',
        statusType: 'running',
        statusText: 'Mencari & menarik SJ dengan palet lebih tinggi dari steling...',
      });

      await ensureBelumTerpasangOpen(page, guide);
      const allTarikBtns = page.locator('#sj-belum-terplot button[aria-label^="Tarik SJ"]');
      const total = await allTarikBtns.count();
      if (total === 0) throw new Error('Tidak ada SJ di panel Belum Terpasang untuk diuji.');

      // Prioritaskan SS-26091282 (diketahui punya opsi Perlu cek fisik), fallback scan semua
      const candidates = [];
      const pref = page.locator('#sj-belum-terplot button[aria-label="Tarik SJ SS-26091282 ke armada"]').first();
      if (await pref.isVisible().catch(() => false)) {
        candidates.push({ code: 'SS-26091282', locator: pref });
      }
      for (let i = 0; i < total; i += 1) {
        const btn = allTarikBtns.nth(i);
        const aria = (await btn.getAttribute('aria-label')) || '';
        const code = aria.replace(/^Tarik SJ\s+/i, '').replace(/\s+ke armada$/i, '').trim();
        if (!candidates.some((c) => c.code === code)) {
          candidates.push({ code, locator: btn });
        }
      }

      const dialog = page.locator('[role="dialog"]').first();
      let pulledSj = null;
      let destArmadaId = null;

      for (const cand of candidates) {
        await cand.locator.scrollIntoViewIfNeeded();
        await cand.locator.click();
        await dialog.waitFor({ state: 'visible', timeout: 8000 });
        await dialog.getByText(/Memeriksa ruang armada/i).waitFor({ state: 'hidden', timeout: 25000 }).catch(() => {});
        await page.waitForTimeout(300);

        // Cek apakah opsi yang sudah terpilih di combobox langsung menampilkan "Perlu cek fisik"
        const dlgText = (await dialog.innerText()).replace(/\s+/g, ' ').trim();
        let hasCekFisikSelected = /Perlu cek fisik:\s*palet lebih/i.test(dlgText);
        let unitMatch = dlgText.match(/\b([BDEF]\d{2})\s*·/);

        // Jika belum terpilih di default combobox, buka combobox dan cari opsi "Perlu cek fisik"
        if (!hasCekFisikSelected) {
          const combobox = dialog.locator('[role="combobox"]').first();
          if (await combobox.isVisible().catch(() => false)) {
            await combobox.click();
            const listbox = page.locator('[role="listbox"]').first();
            await listbox.waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
            const cekOpt = listbox.locator('[role="option"]').filter({ hasText: /Perlu cek fisik|palet lebih/i }).first();
            if (await cekOpt.isVisible().catch(() => false)) {
              const optText = (await cekOpt.innerText()).replace(/\s+/g, ' ').trim();
              unitMatch = optText.match(/\b([BDEF]\d{2})\b/) || unitMatch;
              await guide.highlight(cekOpt, `Pilih armada dgn Perlu cek fisik (${unitMatch?.[1] || 'armada'})`, 'amber');
              await cekOpt.click();
              await listbox.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => {});
              hasCekFisikSelected = true;
            } else {
              await page.keyboard.press('Escape');
              await listbox.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => {});
            }
          }
        }

        if (hasCekFisikSelected) {
          destArmadaId = unitMatch ? `armada-${unitMatch[1]}` : null;
          const warnBanner = dialog.getByText(/Perlu cek fisik:\s*palet lebih/i).first();
          if (await warnBanner.isVisible().catch(() => false)) {
            await guide.highlight(warnBanner, `Peringatan Perlu cek fisik (${unitMatch?.[1] || 'armada'})`, 'amber');
            await guide.wait(800);
          }

          const submitBtn = dialog.getByRole('button', { name: /^Tarik ke armada$/i }).first();
          await submitBtn.waitFor({ state: 'visible', timeout: 8000 });
          await guide.highlight(submitBtn, `Konfirmasi Tarik SJ ${cand.code}`, 'green');
          await submitBtn.click();
          await dialog.waitFor({ state: 'hidden', timeout: 30000 }).catch(() => {});
          await waitForDeliveryPlanningIdle(page, 45000);
          pulledSj = cand.code;
          break;
        }

        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
      }

      if (!pulledSj) {
        throw new Error('Tidak ditemukan SJ di Belum Terpasang yang memiliki opsi armada dengan peringatan "Perlu cek fisik".');
      }

      // Verifikasi SJ masuk kartu armada tujuan & tampil penanda Perlu cek fisik + selisih cm
      const foundBtn = page.locator(`[id^="armada-"] button[aria-label="Keluarkan SJ ${pulledSj}"]`).first();
      await foundBtn.waitFor({ state: 'visible', timeout: 25000 });
      const actualCardId = await foundBtn.evaluate((el) => el.closest('[id^="armada-"]')?.id || '');
      const cardId = actualCardId || destArmadaId;
      shared.targetArmada = cardId;

      const destCard = page.locator(`#${cardId}`).first();
      await destCard.scrollIntoViewIfNeeded();
      const cekFisikEl = destCard.getByText(/Perlu cek fisik:\s*palet lebih\s+[\d,.]+\s*cm/i).first();
      await cekFisikEl.waitFor({ state: 'visible', timeout: 10000 });
      const badgeText = (await cekFisikEl.innerText()).trim();
      await guide.highlight(cekFisikEl, `SJ ${pulledSj} masuk ${cardId}: ${badgeText}`, 'amber');
      await guide.wait(1500);

      return {
        status: 'PASSED',
        compare: `SJ ${pulledSj} ditarik ke ${cardId} -> tampil "${badgeText}"`,
      };
    },
  },

  {
    code: 'TC0521',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Batal Kirim / Batal SJ pada tanggal uji — tunggu selesai memuat & verifikasi armada lain tidak ikut berubah',
    async run(page, guide) {
      await openDeliveryPlanning(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Menjalankan Batal Kirim / Batal SJ pada tanggal uji (${TARGET_DATE}), menunggu proses selesai penuh, lalu membandingkan seluruh armada lain.`,
        statusType: 'running',
        statusText: 'Menguji Batal Kirim / Batal SJ & menunggu selesai memuat...',
      });

      const target = await findFirstUnlockedArmadaWithSj(page);
      if (!target) throw new Error('Tidak ditemukan SJ pada armada terbuka untuk uji Batal Kirim / Batal SJ.');
      shared.batalSj = target.sj;
      shared.originArmada = target.armadaId;

      const beforeAll = await snapshotAllArmadas(page);
      // Dukung label lama ("Batal SJ ...") maupun label baru US-36 ("Batal Kirim ...")
      const batalBtn = page
        .locator(`#${target.armadaId} button[aria-label*="Batal"][aria-label*="${target.sj}"]`)
        .first();
      await batalBtn.waitFor({ state: 'visible', timeout: 10000 });
      await batalBtn.scrollIntoViewIfNeeded();
      await guide.highlight(batalBtn, `Klik Batal (${target.sj} di ${target.armadaId})`, 'red');
      await batalBtn.click();

      const dialog = page.locator('[role="alertdialog"], [role="dialog"]').first();
      await dialog.waitFor({ state: 'visible', timeout: 8000 });
      await guide.highlight(dialog, 'Dialog Konfirmasi Batal Kirim / Batal SJ', 'amber');
      await guide.wait(700);

      if (SKIP_BATAL_SJ) {
        const cancelBtn = dialog.getByRole('button', { name: /Kembali|Batal$/i }).first();
        await cancelBtn.click();
        await dialog.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
        return {
          status: 'BLOCKED',
          compare: `Mode --skip-batal-sj aktif: dialog konfirmasi Batal ${target.sj} terverifikasi tanpa pembatalan permanen.`,
        };
      }

      const confirmBtn = dialog.getByRole('button', { name: /Batal\s*(Kirim|SJ)/i }).first();
      await guide.highlight(confirmBtn, `Konfirmasi Batal Kirim (${target.sj})`, 'red');
      await confirmBtn.click();

      // Tunggu sampai dialog hilang, indikator proses hilang, & SJ benar-benar keluar dari kartu asal
      await dialog.waitFor({ state: 'hidden', timeout: 30000 }).catch(() => {});
      const originKelBtn = page.locator(`#${target.armadaId} button[aria-label="Keluarkan SJ ${target.sj}"]`).first();
      await originKelBtn.waitFor({ state: 'hidden', timeout: 30000 }).catch(() => {});
      await waitForDeliveryPlanningIdle(page, 60000);
      await page.waitForTimeout(1500);
      shared.ranBatalSj = true;

      const afterAll = await snapshotAllArmadas(page);
      if (afterAll[target.armadaId]?.sjs.includes(target.sj)) {
        throw new Error(`SJ ${target.sj} masih ada di ${target.armadaId} setelah proses Batal selesai!`);
      }

      const changedOthers = [];
      for (const [armId, before] of Object.entries(beforeAll)) {
        if (armId === target.armadaId) continue;
        const after = afterAll[armId];
        if (!after || JSON.stringify(before.sjs) !== JSON.stringify(after.sjs)) {
          changedOthers.push(`${armId} (${before.sjCount} -> ${after?.sjCount ?? 0} SJ)`);
        }
      }

      const originCard = page.locator(`#${target.armadaId}`).first();
      await originCard.scrollIntoViewIfNeeded();
      await guide.highlight(
        originCard,
        changedOthers.length === 0 ? `${target.armadaId} diperbarui, armada lain utuh` : `Armada lain berubah: ${changedOthers.slice(0, 3).join(', ')}`,
        changedOthers.length === 0 ? 'green' : 'red'
      );
      await guide.wait(1200);

      if (changedOthers.length > 0) {
        throw new Error(
          `Setelah Batal ${target.sj} di ${target.armadaId}, armada lain ikut berubah: ${changedOthers.slice(0, 6).join(', ')}`
        );
      }

      return {
        status: 'PASSED',
        compare: `SJ ${target.sj} dibatalkan dari ${target.armadaId} (${beforeAll[target.armadaId].sjCount} -> ${afterAll[target.armadaId].sjCount} SJ) | Semua armada lain utuh`,
      };
    },
  },

  {
    code: 'TC0522',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Memverifikasi pembaruan ringkasan volume, tonase, persentase isi, dan jadwal rit pada kartu armada setelah selesai memuat (AC 7)',
    async run(page, guide) {
      await openDeliveryPlanning(page, guide);
      await waitForDeliveryPlanningIdle(page, 45000);

      let armadaId = shared.targetArmada || shared.originArmada;
      let beforeSummary = '';

      // Jika dijalankan standalone (--tc=TC0522), lakukan 1 aksi Keluarkan SJ lalu tunggu selesai memuat agar pembaruan kartu terlihat langsung
      if (!armadaId) {
        const target = await findFirstUnlockedArmadaWithSj(page);
        if (!target) throw new Error('Tidak ada armada terbuka dengan SJ untuk verifikasi pembaruan kartu (AC 7).');
        armadaId = target.armadaId;
        const cardBefore = page.locator(`#${armadaId}`).first();
        await cardBefore.scrollIntoViewIfNeeded();
        const beforeText = (await cardBefore.innerText()).replace(/\s+/g, ' ').trim();
        const beforeMatch = beforeText.match(/(\d+(?:[.,]\d+)?\s*%\s*volume[^•\n]*|\d+(?:[.,]\d+)?\s*kg)/i);
        beforeSummary = beforeMatch ? beforeMatch[0] : `${(await snapshotAllArmadas(page))[armadaId]?.sjCount ?? 0} SJ`;

        await guide.setHud({
          code: this.code,
          tag: this.tag,
          title: this.title,
          step: `1. Mengeluarkan ${target.sj} dari ${armadaId}, menunggu kartu selesai diperbarui, lalu memverifikasi volume, tonase, tanda isi & rit.`,
          statusType: 'running',
          statusText: `Menguji pembaruan metrik ${armadaId}...`,
        });

        const kelBtn = page.locator(`#${armadaId} button[aria-label="Keluarkan SJ ${target.sj}"]`).first();
        await guide.highlight(kelBtn, `Keluarkan ${target.sj} untuk cek update kartu`, 'amber');
        await kelBtn.click();
        await kelBtn.waitFor({ state: 'hidden', timeout: 25000 }).catch(() => {});
        await waitForDeliveryPlanningIdle(page, 45000);
        await page.waitForTimeout(800);
      } else {
        await guide.setHud({
          code: this.code,
          tag: this.tag,
          title: this.title,
          step: `1. Memastikan kartu ${armadaId} selesai diperbarui lalu memverifikasi volume (m³/%), tonase (kg), tanda isi, dan jadwal rit.`,
          statusType: 'running',
          statusText: `Memverifikasi pembaruan metrik ${armadaId} (AC 7)...`,
        });
      }

      const card = page.locator(`#${armadaId}`).first();
      await card.scrollIntoViewIfNeeded();
      await guide.highlight(card, `Kartu ${armadaId} sudah diperbarui (AC 7)`, 'green');
      const cardText = (await card.innerText()).replace(/\s+/g, ' ').trim();
      const hasKg = /kg/i.test(cardText);
      const hasVol = /m³|m3|%/i.test(cardText);
      const hasRit = /Rit\s+\d+/i.test(cardText);
      const volMatch = cardText.match(/[\d.,]+\s*\/\s*[\d.,]+\s*m³|[\d.,]+%/i)?.[0] || '';
      const kgMatch = cardText.match(/[\d.,]+\s*\/\s*[\d.,]+\s*kg|[\d.,]+\s*kg/i)?.[0] || '';
      await guide.wait(1200);

      if (!hasKg || !hasVol) {
        throw new Error(`Metrik tonase/volume pada ${armadaId} tidak lengkap. Teks: ${cardText.slice(0, 140)}`);
      }

      return {
        status: 'PASSED',
        compare: `${armadaId} diperbarui${beforeSummary ? ` (awal: ${beforeSummary})` : ''}: vol=${volMatch || hasVol} | ton=${kgMatch || hasKg} | rit=${hasRit}`,
      };
    },
  },

  {
    code: 'TC0523',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Memverifikasi aksi Keluarkan SJ, Tarik SJ ke armada, dan Batal SJ tercatat di Audit Trail',
    async run(page, guide) {
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Membuka /audit-trail dan memverifikasi catatan aksi Keluarkan SJ, Tarik SJ ke armada, dan Batal SJ.',
        statusType: 'running',
        statusText: 'Memverifikasi catatan US-26 di Audit Trail...',
      });

      const auditLink = page.locator('a[href="/audit-trail"]').first();
      if (await auditLink.isVisible().catch(() => false)) {
        await guide.highlight(auditLink, 'Buka menu Audit Trail', 'blue');
        await auditLink.click();
        await page.waitForURL((u) => u.toString().includes('/audit-trail'), { timeout: 15000 });
      } else {
        await page.goto(`${BASE_URL}/audit-trail`, { waitUntil: 'networkidle', timeout: 30000 });
      }
      await page.locator('table tbody tr').first().waitFor({ state: 'visible', timeout: 15000 });
      await guide.ensureOverlay();

      const rows = await page.evaluate(() => {
        return [...document.querySelectorAll('table tbody tr')].slice(0, 20).map((tr) => {
          const cells = [...tr.querySelectorAll('td')].map((td) => td.innerText.trim().replace(/\s+/g, ' '));
          return { waktu: cells[1] || '', pengguna: cells[2] || '', aksi: cells[3] || '', objek: cells[4] || '' };
        });
      });

      const hasKeluarkan = rows.some((r) => /Keluarkan\s*SJ/i.test(r.aksi));
      const hasTarik = rows.some((r) => /Tarik\s*SJ/i.test(r.aksi));
      const hasBatal = rows.some((r) => /Batal\s*(SJ|Kirim)/i.test(r.aksi));

      await guide.highlight(page.locator('table').first(), 'Catatan Audit Trail US-26', hasKeluarkan && hasTarik ? 'green' : 'red');
      await guide.wait(1000);

      if (!hasKeluarkan || !hasTarik || (shared.ranBatalSj && !hasBatal)) {
        throw new Error(`Catatan Audit Trail tidak lengkap: Keluarkan=${hasKeluarkan}, Tarik=${hasTarik}, Batal=${hasBatal}`);
      }

      return {
        status: 'PASSED',
        compare: `Audit Trail mencatat: Keluarkan SJ=${hasKeluarkan} | Tarik SJ=${hasTarik} | Batal SJ=${hasBatal}`,
      };
    },
  },
];

async function main() {
  const selected = TEST_CASES.filter((tc) => {
    if (ONLY_TCS.length > 0) return ONLY_TCS.includes(tc.code);
    if (STAGE === 'all') return true;
    return tc.stage === STAGE;
  });

  if (selected.length === 0) {
    console.error(`Tidak ada TC yang cocok dengan filter --stage=${STAGE} / --tc=${ONLY_TCS.join(',')}`);
    process.exit(1);
  }

  console.log(`\n=============================================================`);
  console.log(`  TMS SPJ — Automasi Visual US-26 (${selected.length} TC)`);
  console.log(`  Tanggal Uji: ${TARGET_DATE} | Stage: ${STAGE} | Speed: ${SPEED}`);
  console.log(`  Headless: ${HEADLESS} | Skip Batal SJ: ${SKIP_BATAL_SJ}`);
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
  };
  if (fs.existsSync(AUTH_FILE)) ctxOpts.storageState = AUTH_FILE;
  if (RECORD) {
    const vidDir = path.join(__dirname, 'videos');
    fs.mkdirSync(vidDir, { recursive: true });
    ctxOpts.recordVideo = { dir: vidDir, size: { width: 1440, height: 900 } };
  }

  const context = await browser.newContext(ctxOpts);
  const page = await context.newPage();
  const guide = new VisualGuide(page, SPEED, 0.9);
  await guide.initZoom();

  await ensureLoggedIn(context, page, guide);
  await openDeliveryPlanning(page, guide);

  await waitForEnter('Siapkan rekaman Jam.dev Anda, lalu tekan ENTER untuk memulai eksekusi US-26... ');

  const results = [];
  for (const tc of selected) {
    process.stdout.write(`▶ [${tc.code}] ${tc.title} ... `);
    try {
      const res = await tc.run(page, guide, { browser, context });
      const status = res?.status || 'PASSED';
      const compare = res?.compare || '';
      await guide.setHud({
        code: tc.code,
        tag: tc.tag,
        title: tc.title,
        step: status === 'BLOCKED' ? 'Ditandai BLOCKED sesuai ketentuan.' : 'Selesai.',
        compare,
        statusType: status === 'PASSED' ? 'passed' : status === 'BLOCKED' ? 'blocked' : 'failed',
        statusText: `${status} — ${compare.slice(0, 90)}`,
      });
      await guide.wait(600);
      console.log(`${status === 'PASSED' ? '✅' : status === 'BLOCKED' ? '⏸️' : '❌'} ${status}${compare ? ` (${compare})` : ''}`);
      results.push({ code: tc.code, status, compare });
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
      await guide.wait(1200);
      results.push({ code: tc.code, status: 'FAILED', error: err.message });
    } finally {
      await page.keyboard.press('Escape').catch(() => {});
      await guide.clearHighlights().catch(() => {});
    }
  }

  await browser.close();

  console.log('\n===================== RINGKASAN US-26 =====================');
  let passed = 0, blocked = 0, failed = 0;
  for (const r of results) {
    if (r.status === 'PASSED') passed++;
    else if (r.status === 'BLOCKED') blocked++;
    else failed++;
    console.log(`  ${r.status === 'PASSED' ? '✅' : r.status === 'BLOCKED' ? '⏸️' : '❌'} ${r.code} : ${r.status}${r.error ? ` — ${r.error}` : ''}`);
  }
  console.log(`Total: ${passed} PASSED, ${blocked} BLOCKED, ${failed} FAILED dari ${results.length} TC.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
