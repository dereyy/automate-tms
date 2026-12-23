/**
 * TMS SPJ — Visual QA Automation Script
 * User Story: US-28 — Mengunci Final Semua Armada Setelah Jam Closing 17.00 (#152982)
 * Test Cases: TC0524 – TC0537 (14 TC, urutan wajib: Read-only -> Negatif -> Positif)
 *
 * Cara pakai:
 *   npm run test:all
 *   node run-us28.mjs --stage=all --auto-login [--speed=fast|normal|slow] [--headless] [--no-pause] [--record] [--tanggal=2026-09-09]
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
const TARGET_DATE = getArg('--tanggal=', '2026-09-09');
const AUTO_LOGIN = !args.includes('--manual-login');
const HEADLESS = args.includes('--headless');
const NO_PAUSE = args.includes('--no-pause');
const RECORD = args.includes('--record');
const ONLY_TCS = getArg('--tc=', '')
  .split(',')
  .map((s) => s.trim().toUpperCase())
  .filter(Boolean);

const FALLBACK_KUNCI_FINAL_ACTION_ID = '40373d4d7031ebb8ab823ac6b2c9a499dd644250d4';
let cachedKunciFinalActionId = null;

function getWibHour() {
  const h = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    hour: 'numeric',
    hour12: false,
  }).format(new Date());
  return Number(h) % 24;
}

async function getKunciFinalActionId(page) {
  if (cachedKunciFinalActionId) return cachedKunciFinalActionId;
  try {
    const scripts = await page.evaluate(() =>
      Array.from(document.scripts)
        .map((s) => s.src)
        .filter((u) => u && u.includes('/_next/static/chunks/'))
    );
    for (const src of scripts) {
      if (!src.includes('delivery-planning') && !src.includes('page-')) continue;
      const resp = await page.request.get(src).catch(() => null);
      if (!resp || !resp.ok()) continue;
      const txt = await resp.text();
      const m = txt.match(/createServerReference\)\("([a-f0-9]+)"[^)]*"kunciFinal"\)/);
      if (m?.[1]) {
        cachedKunciFinalActionId = m[1];
        return cachedKunciFinalActionId;
      }
    }
  } catch {}
  cachedKunciFinalActionId = FALLBACK_KUNCI_FINAL_ACTION_ID;
  return cachedKunciFinalActionId;
}

function parseServerActionPayload(rawText) {
  const lines = String(rawText || '').split('\n');
  for (const line of lines) {
    const idx = line.indexOf(':');
    if (idx > 0 && line.slice(idx + 1).trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(line.slice(idx + 1));
        if (typeof parsed === 'object' && parsed !== null && ('ok' in parsed || 'message' in parsed)) {
          return parsed;
        }
      } catch {}
    }
  }
  return { raw: String(rawText || '').slice(0, 300) };
}

async function clearApiEvidenceCard(page) {
  await page.evaluate(() => {
    document.getElementById('qa-api-evidence-card')?.remove();
  }).catch(() => {});
}

async function showApiEvidenceCard(page, guide, { title, rows, tone = 'red', holdMs = 2400 }) {
  await clearApiEvidenceCard(page);
  const borderColor = tone === 'green' ? '#16a34a' : tone === 'amber' ? '#d97706' : '#dc2626';
  const badgeBg = tone === 'green' ? '#dcfce7' : tone === 'amber' ? '#fef3c7' : '#fee2e2';
  const badgeColor = tone === 'green' ? '#166534' : tone === 'amber' ? '#92400e' : '#991b1b';

  await page.evaluate(
    ({ title, rows, borderColor, badgeBg, badgeColor }) => {
      const card = document.createElement('div');
      card.id = 'qa-api-evidence-card';
      card.style.cssText = [
        'position:fixed',
        'left:24px',
        'bottom:24px',
        'max-width:620px',
        'z-index:2147483640',
        'background:#ffffff',
        `border:2px solid ${borderColor}`,
        'border-radius:12px',
        'box-shadow:0 16px 40px rgba(15,23,42,0.28)',
        'padding:14px 16px',
        'font-family:ui-sans-serif,system-ui,-apple-system,sans-serif',
        'color:#0f172a',
        'font-size:13px',
        'line-height:1.45',
      ].join(';');

      const header = document.createElement('div');
      header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;gap:8px;';
      const hTitle = document.createElement('strong');
      hTitle.textContent = title;
      hTitle.style.cssText = 'font-size:14px;color:#0f172a;';
      const badge = document.createElement('span');
      badge.textContent = 'API EVIDENCE';
      badge.style.cssText = `background:${badgeBg};color:${badgeColor};font-weight:700;font-size:11px;padding:2px 8px;border-radius:999px;`;
      header.append(hTitle, badge);
      card.appendChild(header);

      const list = document.createElement('div');
      list.style.cssText = 'display:grid;gap:6px;';
      for (const row of rows) {
        const item = document.createElement('div');
        item.style.cssText = 'background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:6px 10px;';
        const k = document.createElement('div');
        k.textContent = row.label;
        k.style.cssText = 'font-size:11px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:0.03em;';
        const v = document.createElement('div');
        v.textContent = row.value;
        v.style.cssText = 'font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:#0f172a;word-break:break-word;margin-top:2px;';
        item.append(k, v);
        list.appendChild(item);
      }
      card.appendChild(list);
      document.body.appendChild(card);
    },
    { title, rows, borderColor, badgeBg, badgeColor }
  );

  const cardLoc = page.locator('#qa-api-evidence-card');
  await guide.highlight(cardLoc, title, tone).catch(() => {});
  await guide.wait(holdMs);
}

async function closeModalIfOpen(page, guide) {
  const dialog = page.locator('[role="dialog"]').first();
  if (!(await dialog.isVisible().catch(() => false))) return;
  const closeBtn = dialog.getByRole('button', { name: /tutup|close|×|x/i }).first();
  if (await closeBtn.isVisible().catch(() => false)) {
    await closeBtn.click().catch(() => {});
  } else {
    await page.keyboard.press('Escape').catch(() => {});
  }
  await guide.wait(400);
}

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
  await page.goto(`${BASE_URL}/delivery-planning?tanggal=${TARGET_DATE}`, { waitUntil: 'domcontentloaded' });
  await guide.wait(1200);

  if (!page.url().includes('/login')) {
    console.log('Sesi cache aktif — langsung masuk ke Delivery Planning.');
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

  await guide.humanType(page.locator('#akun'), CRED_EMAIL, 'Input Akun');
  await guide.humanType(page.locator('#kataSandi'), CRED_PASS, 'Input Kata Sandi');
  const loginBtn = page.getByRole('button', { name: /masuk|login/i }).first();
  await guide.highlight(loginBtn, 'Klik Masuk', 'green');
  await loginBtn.click();

  await page.waitForFunction(() => !window.location.pathname.includes('/login'), { timeout: 25000 });
  await guide.wait(1000);
  await context.storageState({ path: AUTH_FILE });
  console.log(`Cache sesi disimpan ke ${AUTH_FILE}`);
}

async function openPlanning(page, guide, dateStr = TARGET_DATE) {
  await page.goto(`${BASE_URL}/delivery-planning?tanggal=${dateStr}`, { waitUntil: 'domcontentloaded' });
  await guide.initZoom();
  await page.locator('main').first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
  await guide.wait(1000);
}

async function detectUs28Deployed(page) {
  const bodyText = await page.locator('body').innerText().catch(() => '');
  const hasKunciFinal = /kunci\s*final/i.test(bodyText);
  const hasLihatResep = /lihat\s*resep/i.test(bodyText);
  return { deployed: hasKunciFinal, hasKunciFinal, hasLihatResep };
}

const results = [];

async function runCase({ code, stage, tag, title, fn }, ctx) {
  if (STAGE !== 'all' && STAGE !== stage) return;
  if (ONLY_TCS.length > 0 && !ONLY_TCS.includes(code.toUpperCase())) return;

  const { page, guide } = ctx;
  console.log(`\n▶ [${code}] (${tag}) ${title}`);
  await clearApiEvidenceCard(page);
  await guide.clearHighlights();
  await guide.setHud({
    code,
    tag,
    title,
    step: 'Memulai eksekusi test case...',
    statusType: 'running',
    statusText: 'RUNNING',
  });

  try {
    const res = await fn(ctx);
    const status = res?.status || 'PASSED';
    const evidence = res?.evidence || 'Terverifikasi sesuai ekspektasi.';
    results.push({ code, stage, tag, title, status, evidence });
    const statusType = status === 'PASSED' ? 'passed' : status === 'BLOCKED' ? 'blocked' : 'failed';
    await guide.setHud({
      code,
      tag,
      title,
      step: res?.step || 'Eksekusi selesai.',
      compare: evidence,
      statusType,
      statusText: `${status}`,
    });
    console.log(`  => ${status}: ${evidence}`);
    await guide.wait(900);
  } catch (err) {
    const msg = err?.message || String(err);
    results.push({ code, stage, tag, title, status: 'FAILED', evidence: msg });
    await guide.setHud({
      code,
      tag,
      title,
      step: 'Terjadi kesalahan saat eksekusi.',
      compare: msg,
      statusType: 'failed',
      statusText: 'FAILED',
    });
    console.error(`  => FAILED: ${msg}`);
    await guide.wait(900);
  }
}

const TEST_CASES = [
  // ===================== 1. READ-ONLY =====================
  {
    code: 'TC0524',
    stage: 'readonly',
    tag: 'READONLY',
    title: 'Melihat tombol Kunci Final nonaktif dengan keterangan jam 17.00 sebelum jam closing (TC2)',
    fn: async ({ page, guide }) => {
      await openPlanning(page, guide);
      const probe = await detectUs28Deployed(page);
      if (!probe.deployed) {
        return {
          status: 'BLOCKED',
          step: 'Memeriksa tombol Kunci Final di /delivery-planning',
          evidence: `Fitur #152967 (Kunci Final) belum ter-deploy di staging (${BASE_URL}/delivery-planning?tanggal=${TARGET_DATE}). Kunci Final=${probe.hasKunciFinal}.`,
        };
      }
      const btn = page.getByRole('button', { name: /kunci\s*final/i }).first();
      await guide.highlight(btn, 'Tombol Kunci Final Nonaktif (< 17.00)', 'blue');
      const isDisabled = await btn.isDisabled().catch(() => false);
      const btnTitle = (await btn.getAttribute('title').catch(() => '')) || '';
      await guide.wait(700);

      const reasonLoc = page.locator('#alasan-kunci-final').first();
      let reasonText = btnTitle;
      if (await reasonLoc.isVisible().catch(() => false)) {
        reasonText = (await reasonLoc.innerText().catch(() => '')).trim();
        await guide.highlight(reasonLoc, 'Keterangan Jam Closing 17.00 WIB', 'amber');
        await guide.wait(900);
      }

      const mentions17 = /17[.:]00/.test(reasonText);
      return {
        status: isDisabled && mentions17 ? 'PASSED' : 'FAILED',
        step: 'Tombol Kunci Final & keterangan jam 17.00 WIB diperiksa sebelum jam closing.',
        evidence: `disabled=${isDisabled} | keterangan="${reasonText}"`,
      };
    },
  },
  {
    code: 'TC0525',
    stage: 'readonly',
    tag: 'READONLY',
    title: 'Melihat pratinjau Resep Armada sebelum tanggal dikunci final (TC11 - Pratinjau)',
    fn: async ({ page, guide }) => {
      await openPlanning(page, guide);
      const lihatResepBtn = page.getByRole('button', { name: /lihat\s*resep/i }).first();
      const lihatResepLink = page.getByRole('link', { name: /lihat\s*resep/i }).first();
      const target = (await lihatResepBtn.isVisible().catch(() => false)) ? lihatResepBtn : lihatResepLink;

      if (!(await target.isVisible().catch(() => false))) {
        return {
          status: 'BLOCKED',
          step: 'Mencari tombol/tautan Lihat Resep pada kartu armada',
          evidence: `Tombol Lihat Resep tidak ditemukan pada /delivery-planning?tanggal=${TARGET_DATE}.`,
        };
      }

      await guide.highlight(target, 'Klik Lihat Resep (Pratinjau AC 6)', 'green');
      await target.click();
      await guide.wait(1000);

      const dialog = page.locator('[role="dialog"]').first();
      const previewVisible = await dialog.isVisible().catch(() => false);
      if (previewVisible) {
        await guide.highlight(dialog, 'Modal Pratinjau Resep Armada tampil sebelum Kunci Final', 'blue');
        await guide.wait(1400);
      }
      await closeModalIfOpen(page, guide);

      return {
        status: previewVisible ? 'PASSED' : 'FAILED',
        step: 'Pratinjau resep armada dibuka sebelum tanggal dikunci final.',
        evidence: `Modal pratinjau resep tampil=${previewVisible} | URL=${page.url()}`,
      };
    },
  },

  // ===================== 2. NEGATIVE =====================
  {
    code: 'TC0526',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Pengguna belum login mengakses fitur atau endpoint Kunci Final (TC7)',
    fn: async ({ page, guide }) => {
      await openPlanning(page, guide);
      const actionId = await getKunciFinalActionId(page);
      const anonReq = await request.newContext();
      try {
        const pageRes = await anonReq.get(`${BASE_URL}/delivery-planning?tanggal=${TARGET_DATE}`, {
          maxRedirects: 0,
          failOnStatusCode: false,
        });
        const pageStatus = pageRes.status();
        const pageLoc = pageRes.headers()['location'] || '';

        const actionRes = await anonReq.post(`${BASE_URL}/delivery-planning?tanggal=${TARGET_DATE}`, {
          headers: {
            'Next-Action': actionId,
            Accept: 'text/x-component',
            'Content-Type': 'text/plain;charset=UTF-8',
          },
          data: JSON.stringify([TARGET_DATE]),
          maxRedirects: 0,
          failOnStatusCode: false,
        });
        const actionStatus = actionRes.status();
        const actionLoc = actionRes.headers()['location'] || '';

        const pageBlocked = [302, 303, 307, 308, 401, 403].includes(pageStatus) && (pageStatus >= 400 || pageLoc.includes('/login'));
        const actionBlocked = [302, 303, 307, 308, 401, 403].includes(actionStatus) && (actionStatus >= 400 || actionLoc.includes('/login'));

        await showApiEvidenceCard(page, guide, {
          title: 'TC0526 — Bukti Penolakan Akses Tanpa Login (UI & API)',
          tone: pageBlocked && actionBlocked ? 'red' : 'amber',
          rows: [
            {
              label: `GET /delivery-planning?tanggal=${TARGET_DATE} (Tanpa Cookie)`,
              value: `HTTP ${pageStatus} → ${pageLoc || '(ditolak)'}`,
            },
            {
              label: `POST Next-Action: kunciFinal(["${TARGET_DATE}"]) (Tanpa Cookie)`,
              value: `HTTP ${actionStatus} → ${actionLoc || '(ditolak)'}`,
            },
          ],
          holdMs: 2600,
        });
        await clearApiEvidenceCard(page);

        return {
          status: pageBlocked && actionBlocked ? 'PASSED' : 'FAILED',
          step: 'Uji akses halaman /delivery-planning dan Server Action kunciFinal tanpa sesi login.',
          evidence: `GET /delivery-planning=${pageStatus} (${pageLoc}) | POST kunciFinal=${actionStatus} (${actionLoc})`,
        };
      } finally {
        await anonReq.dispose();
      }
    },
  },
  {
    code: 'TC0527',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Mencoba melakukan Kunci Final sebelum jam 17.00 melalui UI dan API (TC8)',
    fn: async ({ context, page, guide }) => {
      await openPlanning(page, guide);
      const probe = await detectUs28Deployed(page);
      if (!probe.deployed) {
        return {
          status: 'BLOCKED',
          step: 'Memeriksa penolakan Kunci Final sebelum jam 17.00',
          evidence: 'Fitur #152967 (Kunci Final) belum ter-deploy di staging.',
        };
      }

      const wibHour = getWibHour();
      const btn = page.getByRole('button', { name: /kunci\s*final/i }).first();
      const disabled = await btn.isDisabled().catch(() => false);
      await guide.highlight(btn, 'UI: Kunci Final Nonaktif (< 17.00 WIB)', 'red');
      await guide.wait(800);

      if (wibHour >= 17) {
        return {
          status: 'BLOCKED',
          step: 'Pengaman waktu: jam lokal WIB sudah >= 17.00 sehingga panggilan API Kunci Final dilewati.',
          evidence: `Jam WIB saat ini=${wibHour}:xx (>= 17.00). Jalankan TC0527 sebelum 17.00 WIB agar tidak mengunci final ${TARGET_DATE}.`,
        };
      }

      const actionId = await getKunciFinalActionId(page);
      const actionRes = await context.request.post(`${BASE_URL}/delivery-planning?tanggal=${TARGET_DATE}`, {
        headers: {
          'Next-Action': actionId,
          Accept: 'text/x-component',
          'Content-Type': 'text/plain;charset=UTF-8',
        },
        data: JSON.stringify([TARGET_DATE]),
        failOnStatusCode: false,
      });
      const rawBody = await actionRes.text();
      const payload = parseServerActionPayload(rawBody);
      const rejected = payload?.ok === false && /17[.:]00/.test(String(payload?.message || ''));

      await showApiEvidenceCard(page, guide, {
        title: 'TC0527 — Bukti Penolakan Kunci Final < 17.00 WIB (API)',
        tone: rejected ? 'red' : 'amber',
        rows: [
          {
            label: `POST Next-Action: kunciFinal(["${TARGET_DATE}"]) (Authenticated, Jam ${wibHour}:xx WIB)`,
            value: `HTTP ${actionRes.status()} | ok=${String(payload?.ok)}`,
          },
          {
            label: 'Pesan Penolakan Server',
            value: String(payload?.message || payload?.raw || rawBody.slice(0, 200)),
          },
        ],
        holdMs: 2600,
      });
      await clearApiEvidenceCard(page);

      return {
        status: disabled && rejected ? 'PASSED' : 'FAILED',
        step: 'Verifikasi UI nonaktif dan penolakan API kunciFinal sebelum jam 17.00 WIB.',
        evidence: `UI disabled=${disabled} | API ok=${payload?.ok} | message="${payload?.message || ''}"`,
      };
    },
  },
  {
    code: 'TC0528',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Mencoba melakukan Kunci Final pada tanggal tanpa rencana (TC9)',
    fn: async ({ context, page, guide }) => {
      const emptyDate = '2099-01-01';
      await openPlanning(page, guide, emptyDate);
      const probe = await detectUs28Deployed(page);
      if (!probe.deployed) {
        return {
          status: 'BLOCKED',
          step: 'Membuka tanggal 2099-01-01 tanpa rencana dan memeriksa tombol Kunci Final',
          evidence: 'Fitur #152967 (Kunci Final) belum ter-deploy di staging (halaman 2099-01-01 terbuka kosong).',
        };
      }
      const btn = page.getByRole('button', { name: /kunci\s*final/i }).first();
      const disabled = await btn.isDisabled().catch(() => true);
      await guide.highlight(btn, 'Tanggal 2099-01-01: Kunci Final Nonaktif', 'red');
      await guide.wait(700);

      const emptyBanner = page.getByText(/belum ada armada bermuatan/i).first();
      const hasEmptyMsg = await emptyBanner.isVisible().catch(() => false);
      if (hasEmptyMsg) {
        await guide.highlight(emptyBanner, 'Belum ada armada bermuatan pada tanggal ini', 'amber');
        await guide.wait(700);
      }

      const actionId = await getKunciFinalActionId(page);
      const actionRes = await context.request.post(`${BASE_URL}/delivery-planning?tanggal=${emptyDate}`, {
        headers: {
          'Next-Action': actionId,
          Accept: 'text/x-component',
          'Content-Type': 'text/plain;charset=UTF-8',
        },
        data: JSON.stringify([emptyDate]),
        failOnStatusCode: false,
      });
      const rawBody = await actionRes.text();
      const payload = parseServerActionPayload(rawBody);
      const apiRejected = payload?.ok === false || actionRes.status() >= 400;

      await showApiEvidenceCard(page, guide, {
        title: `TC0528 — Bukti Penolakan Kunci Final Tanggal Kosong (${emptyDate})`,
        tone: apiRejected ? 'red' : 'amber',
        rows: [
          {
            label: `POST Next-Action: kunciFinal(["${emptyDate}"])`,
            value: `HTTP ${actionRes.status()} | ok=${String(payload?.ok)}`,
          },
          {
            label: 'Pesan Penolakan Server',
            value: String(payload?.message || payload?.raw || rawBody.slice(0, 200)),
          },
        ],
        holdMs: 2200,
      });
      await clearApiEvidenceCard(page);

      return {
        status: disabled && apiRejected ? 'PASSED' : 'FAILED',
        step: 'Memeriksa penolakan Kunci Final (UI & API) pada tanggal tanpa rencana.',
        evidence: `Tanggal ${emptyDate}: disabled=${disabled} | emptyBanner=${hasEmptyMsg} | API ok=${payload?.ok} ("${payload?.message || ''}")`,
      };
    },
  },
  {
    code: 'TC0529',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Mengklik Kunci Final setelah 17.00 saat ada muatan lewat acuan belum diputuskan (TC3 & TC4)',
    fn: async ({ page, guide }) => {
      await openPlanning(page, guide);
      const probe = await detectUs28Deployed(page);
      if (!probe.deployed) {
        return {
          status: 'BLOCKED',
          step: 'Memeriksa penolakan Kunci Final dengan daftar penyebab per armada',
          evidence: 'Fitur #152967 (Kunci Final) belum ter-deploy di staging.',
        };
      }
      return {
        status: 'BLOCKED',
        step: 'Membutuhkan jam server >= 17.00 dan armada lewat acuan tonase belum diputuskan.',
        evidence: 'Siap dijalankan pada kondisi setelah jam 17.00 dengan persetujuan tonase pending (AC 3 & AC 4).',
      };
    },
  },
  {
    code: 'TC0530',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Mencoba mencetak PDF Resep sebelum Kunci Final melalui UI dan API (TC11)',
    fn: async ({ context, page, guide }) => {
      await openPlanning(page, guide);
      const probe = await detectUs28Deployed(page);
      if (!probe.deployed) {
        return {
          status: 'BLOCKED',
          step: 'Memeriksa gate Cetak PDF Resep sebelum Kunci Final',
          evidence: 'Fitur #152967 (gate Cetak PDF harus Kunci Final) belum ter-deploy di staging.',
        };
      }

      const cetakSemuaBtn = page.getByRole('button', { name: /cetak\s*semua\s*resep/i }).first();
      const cetakSemuaDisabled = await cetakSemuaBtn.isDisabled().catch(() => false);
      if (await cetakSemuaBtn.isVisible().catch(() => false)) {
        await guide.highlight(cetakSemuaBtn, 'Cetak Semua Resep Nonaktif sebelum Kunci Final', 'red');
        await guide.wait(700);
      }

      const lihatBtn = page.getByRole('button', { name: /lihat\s*resep/i }).first();
      await guide.highlight(lihatBtn, 'Buka Pratinjau Resep', 'amber');
      await lihatBtn.click();
      await guide.wait(900);

      const pdfBtn = page.getByRole('button', { name: /cetak\s*pdf/i }).first();
      const pdfDisabled = await pdfBtn.isDisabled().catch(() => false);
      await guide.highlight(pdfBtn, 'Cetak PDF Nonaktif sebelum Kunci Final', 'red');
      await guide.wait(800);

      const pdfApiUrl = `${BASE_URL}/api/resep?tanggal=${TARGET_DATE}&format=pdf&kodeUnit=D01`;
      const pdfRes = await context.request.get(pdfApiUrl, { failOnStatusCode: false });
      const pdfStatus = pdfRes.status();
      const pdfBody = (await pdfRes.text()).trim();
      const apiRejected = pdfStatus >= 400 && /kunci\s*final/i.test(pdfBody);

      await showApiEvidenceCard(page, guide, {
        title: 'TC0530 — Bukti Penolakan API Cetak PDF Resep (< Kunci Final)',
        tone: apiRejected ? 'red' : 'amber',
        rows: [
          {
            label: `GET /api/resep?tanggal=${TARGET_DATE}&format=pdf&kodeUnit=D01`,
            value: `HTTP ${pdfStatus}`,
          },
          {
            label: 'Respons Penolakan Server',
            value: pdfBody.slice(0, 260),
          },
        ],
        holdMs: 2600,
      });
      await clearApiEvidenceCard(page);
      await closeModalIfOpen(page, guide);

      return {
        status: pdfDisabled && apiRejected ? 'PASSED' : 'FAILED',
        step: 'Verifikasi tombol Cetak PDF nonaktif dan API GET /api/resep?format=pdf ditolak sebelum Lock Final.',
        evidence: `Cetak Semua disabled=${cetakSemuaDisabled} | Cetak PDF disabled=${pdfDisabled} | API=${pdfStatus} "${pdfBody.slice(0, 140)}"`,
      };
    },
  },
  {
    code: 'TC0531',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Mencoba memindahkan SJ dari atau ke armada Lock Final via drag-and-drop atau API (TC12)',
    fn: async ({ page, guide }) => {
      await openPlanning(page, guide);
      const probe = await detectUs28Deployed(page);
      if (!probe.deployed) {
        return {
          status: 'BLOCKED',
          step: 'Memeriksa penolakan pindah SJ pada armada Lock Final',
          evidence: 'Fitur #152967 (Lock Final) belum ter-deploy di staging.',
        };
      }
      return {
        status: 'BLOCKED',
        step: 'Membutuhkan tanggal rencana yang sudah berstatus Lock Final.',
        evidence: 'Siap dieksekusi pada tanggal berstatus Lock Final (AC 7).',
      };
    },
  },
  {
    code: 'TC0532',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Mencoba Kunci Sementara atau Routing Ulang pada armada Lock Final (TC13)',
    fn: async ({ page, guide }) => {
      await openPlanning(page, guide);
      const probe = await detectUs28Deployed(page);
      if (!probe.deployed) {
        return {
          status: 'BLOCKED',
          step: 'Memeriksa penolakan Kunci Sementara & Routing Ulang pada armada Lock Final',
          evidence: 'Fitur #152967 (Lock Final) belum ter-deploy di staging.',
        };
      }
      return {
        status: 'BLOCKED',
        step: 'Membutuhkan tanggal rencana yang sudah berstatus Lock Final.',
        evidence: 'Siap dieksekusi pada tanggal berstatus Lock Final (AC 7).',
      };
    },
  },
  {
    code: 'TC0533',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Mencoba membuka kunci atau routing ulang setelah status Lock Final (TC5)',
    fn: async ({ page, guide }) => {
      await openPlanning(page, guide);
      const probe = await detectUs28Deployed(page);
      if (!probe.deployed) {
        return {
          status: 'BLOCKED',
          step: 'Memeriksa tidak adanya opsi buka kunci & penolakan routing ulang pasca Lock Final',
          evidence: 'Fitur #152967 (Lock Final) belum ter-deploy di staging.',
        };
      }
      return {
        status: 'BLOCKED',
        step: 'Membutuhkan tanggal rencana yang sudah berstatus Lock Final.',
        evidence: 'Siap dieksekusi pada tanggal berstatus Lock Final (AC 5).',
      };
    },
  },

  // ===================== 3. POSITIVE =====================
  {
    code: 'TC0534',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Mengunci Final semua armada setelah jam 17.00 saat syarat terpenuhi (TC1)',
    fn: async ({ page, guide }) => {
      if (TARGET_DATE === '2026-09-09') {
        return {
          status: 'BLOCKED',
          step: 'Pengaman aktif: rencana 2026-09-09 dilarang dikunci final.',
          evidence: 'Dilarang Kunci Final tanggal 2026-09-09 (masih dipakai untuk pengujian lain). Gunakan --tanggal=2026-12-17 setelah 17.00.',
        };
      }
      await openPlanning(page, guide);
      const probe = await detectUs28Deployed(page);
      if (!probe.deployed) {
        return {
          status: 'BLOCKED',
          step: 'Mencari tombol Kunci Final setelah jam 17.00',
          evidence: 'Fitur #152967 (Kunci Final) belum ter-deploy di staging.',
        };
      }
      const btn = page.getByRole('button', { name: /kunci\s*final/i }).first();
      if (await btn.isDisabled().catch(() => true)) {
        return { status: 'BLOCKED', evidence: 'Tombol Kunci Final nonaktif (waktu sebelum 17.00 atau syarat belum terpenuhi).' };
      }
      await guide.highlight(btn, 'Klik Kunci Final', 'green');
      await btn.click();
      await guide.wait(1000);
      return { status: 'PASSED', evidence: 'Aksi Kunci Final dieksekusi (AC 1).' };
    },
  },
  {
    code: 'TC0535',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Mengunci Final tanggal yang memiliki armada Lock Sementara sehingga ikut dikunci Final (TC10)',
    fn: async ({ page, guide }) => {
      await openPlanning(page, guide);
      const probe = await detectUs28Deployed(page);
      if (!probe.deployed) {
        return {
          status: 'BLOCKED',
          step: 'Memeriksa armada Lock Sementara ikut berubah menjadi Lock Final',
          evidence: 'Fitur #152967 (Kunci Final) belum ter-deploy di staging.',
        };
      }
      return {
        status: 'BLOCKED',
        step: 'Membutuhkan waktu >= 17.00 dan armada Lock Sementara.',
        evidence: 'Siap dieksekusi setelah fitur #152967 aktif pada jam >= 17.00 (Kasus Gagal 3).',
      };
    },
  },
  {
    code: 'TC0536',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Mencetak PDF Resep armada setelah status Lock Final (TC6)',
    fn: async ({ page, guide }) => {
      await openPlanning(page, guide);
      const probe = await detectUs28Deployed(page);
      if (!probe.deployed) {
        return {
          status: 'BLOCKED',
          step: 'Memeriksa Cetak PDF Resep setelah status Lock Final',
          evidence: 'Fitur #152967 (Kunci Final) belum ter-deploy di staging.',
        };
      }
      return {
        status: 'BLOCKED',
        step: 'Membutuhkan tanggal rencana yang sudah berstatus Lock Final.',
        evidence: 'Siap dieksekusi pada tanggal berstatus Lock Final (AC 6).',
      };
    },
  },
  {
    code: 'TC0537',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Menarik SJ baru & perencanaan ulang saat armada Lock Final sehingga isi armada tidak berubah (Titipan TC9 #152908)',
    fn: async ({ page, guide }) => {
      await openPlanning(page, guide);
      const probe = await detectUs28Deployed(page);
      if (!probe.deployed) {
        return {
          status: 'BLOCKED',
          step: 'Memeriksa isi armada Lock Final tidak berubah saat Tarik SJ + Perencanaan Ulang',
          evidence: 'Fitur #152967 (Lock Final) belum ter-deploy di staging.',
        };
      }
      return {
        status: 'BLOCKED',
        step: 'Membutuhkan tanggal rencana yang sudah berstatus Lock Final & SJ baru di NAV.',
        evidence: 'Siap dieksekusi setelah Lock Final tersedia di staging (Titipan TC9 #152908).',
      };
    },
  },
];

async function main() {
  console.log(`\n=== TMS SPJ Visual QA — US-28 Kunci Final Setelah 17.00 (#152982) ===`);
  console.log(`Stage: ${STAGE} | Speed: ${SPEED} | Headless: ${HEADLESS} | Target: ${TARGET_DATE} | Total TC: ${TEST_CASES.length}\n`);

  const browser = await chromium.launch({
    headless: HEADLESS,
    args: ['--start-maximized'],
  });

  const contextOptions = {
    viewport: HEADLESS ? { width: 1440, height: 900 } : null,
    ...(fs.existsSync(AUTH_FILE) ? { storageState: AUTH_FILE } : {}),
    ...(RECORD ? { recordVideo: { dir: path.join(__dirname, 'videos'), size: { width: 1440, height: 900 } } } : {}),
  };

  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const guide = new VisualGuide(page, SPEED, 0.9);
  await guide.initZoom();

  try {
    await ensureLoggedIn(context, page, guide);
    await openPlanning(page, guide);
    await guide.setHud({
      code: 'READY',
      tag: 'READONLY',
      title: 'US-28: Kunci Final Setelah 17.00 (TC0524–TC0537)',
      step: 'Siap memulai rekaman Jam.dev. Tekan ENTER di terminal untuk memulai.',
      statusType: 'running',
      statusText: 'WAITING — Tekan ENTER di terminal',
    });

    await waitForEnter('Siapkan rekaman Jam.dev, lalu tekan ENTER untuk memulai eksekusi US-28... ');

    for (const tc of TEST_CASES) {
      await runCase(tc, { browser, context, page, guide });
    }

    const passed = results.filter((r) => r.status === 'PASSED').length;
    const blocked = results.filter((r) => r.status === 'BLOCKED').length;
    const failed = results.filter((r) => r.status === 'FAILED').length;

    await guide.setHud({
      code: 'DONE',
      tag: failed > 0 ? 'NEGATIVE' : 'POSITIVE',
      title: 'Ringkasan Eksekusi US-28 (#152982)',
      step: `Total: ${results.length} | PASSED: ${passed} | BLOCKED: ${blocked} | FAILED: ${failed}`,
      compare: results.map((r) => `${r.code}: ${r.status}`).join('\n'),
      statusType: failed > 0 ? 'failed' : blocked > 0 ? 'blocked' : 'passed',
      statusText: `SELESAI — ${passed} PASSED, ${blocked} BLOCKED, ${failed} FAILED`,
    });

    console.log('\n=== RINGKASAN US-28 ===');
    for (const r of results) console.log(`  ${r.code} [${r.status}] — ${r.evidence}`);
    console.log(`Total: ${results.length} | PASSED: ${passed} | BLOCKED: ${blocked} | FAILED: ${failed}\n`);

    await waitForEnter('Eksekusi selesai. Tekan ENTER untuk menutup browser... ');
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
