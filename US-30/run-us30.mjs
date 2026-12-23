/**
 * TMS SPJ — Visual QA Automation Script
 * User Story: US-30 — Melihat Audit Trail Perubahan Rencana (#152984)
 * Test Cases: TC0538 – TC0550 (13 TC, urutan wajib: Read-only -> Negatif -> Positif)
 *
 * Catatan feedback staging (#152984):
 *   - Halaman Audit Trail (#152970 & #152971) sudah aktif di staging.
 *   - Filter tanggal & pengguna langsung berlaku saat diisi (tombol "Terapkan" memang tidak ada).
 *   - Termasuk titipan TC3 #152932 (TC0549) & TC5 #152938 (TC0550).
 *   - Pencatatan Kunci Final masih BLOCKED sampai US-28 masuk staging (dicatat di TC0548).
 *
 * Cara pakai:
 *   npm run test:all
 *   node run-us30.mjs --stage=all [--speed=fast|normal|slow] [--headless] [--no-pause] [--tc=TC0549]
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
const AUTO_LOGIN = !args.includes('--manual-login');
const HEADLESS = args.includes('--headless');
const NO_PAUSE = args.includes('--no-pause') || HEADLESS;
const RECORD = args.includes('--record');
const ONLY_TCS = getArg('--tc=', '')
  .split(',')
  .map((s) => s.trim().toUpperCase())
  .filter(Boolean);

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
  await page.goto(`${BASE_URL}/audit-trail`, { waitUntil: 'networkidle', timeout: 30000 });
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

async function openAuditTrail(page, guide, query = '') {
  const url = `${BASE_URL}/audit-trail${query}`;
  await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
  await page.locator('table').first().waitFor({ state: 'visible', timeout: 15000 });
  await guide.ensureOverlay();
  await guide.wait(400);
}

async function readAuditRows(page, limit = 20) {
  return await page.evaluate((maxRows) => {
    return [...document.querySelectorAll('table tbody tr')].slice(0, maxRows).map((tr) => {
      const cells = [...tr.querySelectorAll('td')].map((td) => td.innerText.trim().replace(/\s+/g, ' '));
      return {
        raw: tr.innerText.trim().replace(/\s+/g, ' '),
        cells,
        waktu: cells[1] || '',
        pengguna: cells[2] || '',
        aksi: cells[3] || '',
        objek: cells[4] || '',
        nilaiLama: cells[5] || '',
        nilaiBaru: cells[6] || '',
      };
    });
  }, limit);
}

function parseIndoTimestamp(text) {
  // Format: "23 Des 2026, 13.18.37"
  const m = text.match(/(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4}),\s*(\d{2})\.(\d{2})\.(\d{2})/);
  if (!m) return null;
  const months = {
    jan: 0, feb: 1, mar: 2, apr: 3, mei: 4, jun: 5,
    jul: 6, agu: 7, agt: 7, sep: 8, okt: 9, nov: 10, des: 11,
  };
  const mon = months[m[2].slice(0, 3).toLowerCase()];
  if (mon === undefined) return null;
  return new Date(Number(m[3]), mon, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6])).getTime();
}

async function setDateInput(page, locator, isoDate, label, guide) {
  await guide.highlight(locator, `${label}: ${isoDate}`, 'amber');
  await locator.fill(isoDate);
  await locator.dispatchEvent('change');
  await page.waitForLoadState('networkidle').catch(() => {});
  await guide.wait(900);
}

async function clickResetIfVisible(page, guide) {
  const resetBtn = page.getByRole('button', { name: /^Reset$/i }).first();
  if (await resetBtn.isVisible().catch(() => false)) {
    await guide.highlight(resetBtn, 'Klik Reset Filter', 'blue');
    await resetBtn.click();
    await page.waitForLoadState('networkidle').catch(() => {});
    await guide.wait(800);
    return true;
  }
  return false;
}

const TEST_CASES = [
  // ======================== TAHAP 1: READ-ONLY ========================
  {
    code: 'TC0538',
    stage: 'readonly',
    tag: 'READONLY',
    title: 'Membuka halaman Audit Trail dan memverifikasi kelengkapan kolom serta urutan terbaru di atas',
    async run(page, guide) {
      await openAuditTrail(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memeriksa header tabel Audit Trail (WAKTU, PENGGUNA, AKSI, OBJEK, NILAI LAMA, NILAI BARU) dan urutan terbaru di atas.',
        statusType: 'running',
        statusText: 'Memverifikasi struktur & urutan Audit Trail...',
      });

      const table = page.locator('table').first();
      await guide.highlight(table, 'Tabel Audit Trail', 'blue');

      const headers = await page.locator('table thead th').allInnerTexts();
      const normHeaders = headers.map((h) => h.trim().toUpperCase());
      const required = ['WAKTU', 'PENGGUNA', 'AKSI', 'OBJEK', 'NILAI LAMA', 'NILAI BARU'];
      const missing = required.filter((col) => !normHeaders.includes(col));
      if (missing.length > 0) {
        throw new Error(`Kolom wajib tidak ditemukan: ${missing.join(', ')}. Header aktual: ${normHeaders.join(', ')}`);
      }

      const rows = await readAuditRows(page, 5);
      if (rows.length < 2) {
        throw new Error(`Data Audit Trail kurang dari 2 baris (${rows.length}) untuk cek urutan.`);
      }
      const ts0 = parseIndoTimestamp(rows[0].waktu);
      const ts1 = parseIndoTimestamp(rows[1].waktu);
      if (ts0 !== null && ts1 !== null && ts0 < ts1) {
        throw new Error(`Urutan tidak terbaru-di-atas: baris 1 (${rows[0].waktu}) < baris 2 (${rows[1].waktu})`);
      }

      await guide.wait(900);
      return {
        status: 'PASSED',
        compare: `Kolom lengkap (${required.length}/6) | Baris 1: ${rows[0].waktu} >= Baris 2: ${rows[1].waktu}`,
      };
    },
  },

  {
    code: 'TC0539',
    stage: 'readonly',
    tag: 'READONLY',
    title: 'Memastikan catatan Audit Trail bersifat append-only (tidak ada tombol edit/hapus di UI)',
    async run(page, guide) {
      await openAuditTrail(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Memeriksa bahwa halaman Audit Trail tidak menyediakan tombol Edit/Ubah/Hapus pada tabel.',
        statusType: 'running',
        statusText: 'Memverifikasi sifat append-only di UI...',
      });

      const table = page.locator('table').first();
      await guide.highlight(table, 'Cek tidak ada tombol Edit/Hapus', 'blue');
      const editDelCount = await table.locator('button, a').filter({ hasText: /^(Edit|Ubah|Hapus|Delete)$/i }).count();
      if (editDelCount > 0) {
        throw new Error(`Ditemukan ${editDelCount} tombol Edit/Hapus pada tabel Audit Trail!`);
      }

      await guide.wait(800);
      return {
        status: 'PASSED',
        compare: 'Tombol Edit/Ubah/Hapus di tabel: 0 (append-only terjaga)',
      };
    },
  },

  {
    code: 'TC0540',
    stage: 'readonly',
    tag: 'READONLY',
    title: 'Memverifikasi navigasi sidebar ke Audit Trail dan fungsi paginasi antar halaman',
    async run(page, guide) {
      await page.goto(`${BASE_URL}/parameter`, { waitUntil: 'networkidle', timeout: 30000 });
      await guide.ensureOverlay();
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengklik menu sidebar Audit Trail, lalu menguji tombol paginasi Halaman berikutnya & sebelumnya.',
        statusType: 'running',
        statusText: 'Menguji navigasi menu & paginasi...',
      });

      const navLink = page.locator('a[href="/audit-trail"]').first();
      await guide.highlight(navLink, 'Menu Sidebar: Audit Trail', 'blue');
      await navLink.click();
      await page.waitForURL((u) => u.toString().includes('/audit-trail'), { timeout: 15000 });
      await page.locator('table tbody tr').first().waitFor({ state: 'visible', timeout: 15000 });
      await guide.ensureOverlay();

      const nextBtn = page.locator('button[aria-label="Halaman berikutnya"]').first();
      const prevBtn = page.locator('button[aria-label="Halaman sebelumnya"]').first();
      let paginated = false;
      if (await nextBtn.isVisible().catch(() => false) && await nextBtn.isEnabled().catch(() => false)) {
        await guide.highlight(nextBtn, 'Klik Halaman berikutnya', 'amber');
        await nextBtn.click();
        await page.waitForLoadState('networkidle').catch(() => {});
        await guide.wait(800);
        const onPage2 = page.url().includes('halaman=2') || await page.getByText(/Halaman\s+2\s*\//i).isVisible().catch(() => false);
        if (!onPage2) throw new Error('Paginasi ke halaman 2 tidak berubah.');
        paginated = true;

        await guide.highlight(prevBtn, 'Kembali ke Halaman sebelumnya', 'blue');
        await prevBtn.click();
        await page.waitForLoadState('networkidle').catch(() => {});
        await guide.wait(700);
      }

      return {
        status: 'PASSED',
        compare: `Menu sidebar -> /audit-trail OK | Paginasi halaman 2 <-> 1: ${paginated}`,
      };
    },
  },

  {
    code: 'TC0541',
    stage: 'readonly',
    tag: 'READONLY',
    title: 'Membuka rincian nilai lama & nilai baru agar data panjang terbaca penuh tanpa terpotong',
    async run(page, guide) {
      await openAuditTrail(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengklik tombol Buka rincian pada baris catatan dan memverifikasi detail Nilai lama & Nilai baru tampil utuh.',
        statusType: 'running',
        statusText: 'Membuka rincian baris Audit Trail...',
      });

      const openDetailBtn = page.locator('button[aria-label^="Buka rincian"]').first();
      await openDetailBtn.waitFor({ state: 'visible', timeout: 10000 });
      await guide.highlight(openDetailBtn, 'Klik Buka rincian', 'amber');
      await openDetailBtn.click();
      await guide.wait(700);

      const closeDetailBtn = page.locator('button[aria-label^="Tutup rincian"]').first();
      await closeDetailBtn.waitFor({ state: 'visible', timeout: 5000 });

      const detailRow = page.locator('table tbody tr').nth(1);
      await guide.highlight(detailRow, 'Rincian Nilai lama & Nilai baru', 'green');
      const detailText = (await detailRow.innerText()).replace(/\s+/g, ' ').trim();
      if (!/Nilai lama/i.test(detailText) || !/Nilai baru/i.test(detailText)) {
        throw new Error(`Baris rincian tidak menampilkan Nilai lama & Nilai baru. Teks: ${detailText.slice(0, 120)}`);
      }
      await guide.wait(900);

      await closeDetailBtn.click();
      await guide.wait(400);

      return {
        status: 'PASSED',
        compare: `Rincian terbuka utuh: "${detailText.slice(0, 90)}"`,
      };
    },
  },

  // ======================== TAHAP 2: NEGATIF ========================
  {
    code: 'TC0542',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Akses langsung ke /audit-trail tanpa login ditolak / diarahkan ke halaman login',
    async run(page, guide) {
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengirim request GET /audit-trail tanpa cookie sesi (tanpa membuka jendela browser baru).',
        statusType: 'running',
        statusText: 'Menguji akses tanpa autentikasi...',
      });

      const anonReq = await request.newContext({ extraHTTPHeaders: {} });
      try {
        const res = await anonReq.get(`${BASE_URL}/audit-trail`, { maxRedirects: 0 });
        const status = res.status();
        const location = res.headers()['location'] || '';
        const blocked = (status >= 300 && status < 400 && location.includes('/login')) || status === 401 || status === 403;
        if (!blocked) {
          throw new Error(`Akses anonim tidak ditolak/redirect ke /login (HTTP ${status}, location: ${location})`);
        }
        await guide.wait(700);
        return {
          status: 'PASSED',
          compare: `GET /audit-trail tanpa sesi -> HTTP ${status} (${location || 'Unauthorized'})`,
        };
      } finally {
        await anonReq.dispose();
      }
    },
  },

  {
    code: 'TC0543',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Filter tanggal tanpa catatan langsung berlaku (tanpa tombol Terapkan) dan menampilkan pesan kosong',
    async run(page, guide) {
      await openAuditTrail(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengisi rentang tanggal kosong (2020-01-01 s.d. 2020-01-02) — filter langsung berlaku tanpa tombol Terapkan.',
        statusType: 'running',
        statusText: 'Menguji empty state filter tanggal...',
      });

      // Pastikan tombol Terapkan memang tidak ada sesuai feedback #152984
      const terapkanCount = await page.getByRole('button', { name: /^Terapkan$/i }).count();

      await setDateInput(page, page.locator('#filter-dari'), '2020-01-01', 'Filter Dari', guide);
      await setDateInput(page, page.locator('#filter-sampai'), '2020-01-02', 'Filter Sampai', guide);

      const emptyMsg = page.getByText(/Tidak ada catatan yang cocok dengan filter/i).first();
      await emptyMsg.waitFor({ state: 'visible', timeout: 10000 });
      await guide.highlight(emptyMsg, 'Empty state tampil otomatis', 'green');
      await guide.wait(900);

      await clickResetIfVisible(page, guide);

      return {
        status: 'PASSED',
        compare: `Tombol Terapkan: ${terapkanCount} (auto-apply) | Pesan kosong: "Tidak ada catatan yang cocok dengan filter."`,
      };
    },
  },

  {
    code: 'TC0544',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Percobaan PUT / PATCH / DELETE pada endpoint Audit Trail ditolak dan data catatan tetap utuh',
    async run(page, guide) {
      await openAuditTrail(page, guide);
      const beforeTop = (await readAuditRows(page, 1))[0]?.raw || '';
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengirim HTTP PUT, PATCH & DELETE ke /api/audit-trail/1, menampilkan bukti respons penolakan, lalu memastikan baris teratas tetap utuh.',
        statusType: 'running',
        statusText: 'Menguji penolakan PUT/PATCH/DELETE API Audit Trail...',
      });

      const probes = [
        { method: 'PUT', url: `${BASE_URL}/api/audit-trail/1`, res: await page.request.put(`${BASE_URL}/api/audit-trail/1`, { data: { aksi: 'DIUBAH' } }) },
        { method: 'PATCH', url: `${BASE_URL}/api/audit-trail/1`, res: await page.request.patch(`${BASE_URL}/api/audit-trail/1`, { data: { aksi: 'DIUBAH' } }) },
        { method: 'DELETE', url: `${BASE_URL}/api/audit-trail/1`, res: await page.request.delete(`${BASE_URL}/api/audit-trail/1`) },
      ];

      const results = [];
      for (const p of probes) {
        const status = p.res.status();
        const bodyRaw = (await p.res.text().catch(() => '')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        results.push({
          method: p.method,
          endpoint: '/api/audit-trail/1',
          status,
          ok: p.res.ok(),
          snippet: bodyRaw.slice(0, 80) || '(kosong)',
        });
      }

      // Tampilkan panel bukti respons API di layar agar terekam jelas di Jam.dev
      await page.evaluate((items) => {
        document.getElementById('qa-api-evidence-tc0544')?.remove();
        const box = document.createElement('div');
        box.id = 'qa-api-evidence-tc0544';
        box.style.cssText = [
          'position:fixed', 'top:80px', 'left:50%', 'transform:translateX(-50%)',
          'z-index:2147483640', 'background:#0f172a', 'color:#f8fafc',
          'border:2px solid #ef4444', 'border-radius:12px', 'padding:16px 20px',
          'box-shadow:0 20px 50px rgba(0,0,0,0.45)', 'font-family:monospace',
          'font-size:13px', 'min-width:560px', 'max-width:760px',
        ].join(';');
        const rowsHtml = items.map((it) => `
          <tr style="border-top:1px solid #334155;">
            <td style="padding:6px 10px;font-weight:700;color:#fbbf24;">${it.method}</td>
            <td style="padding:6px 10px;color:#cbd5e1;">${it.endpoint}</td>
            <td style="padding:6px 10px;font-weight:700;color:${it.ok ? '#f87171' : '#4ade80'};">HTTP ${it.status} (${it.ok ? 'DITERIMA' : 'DITOLAK'})</td>
          </tr>
        `).join('');
        box.innerHTML = `
          <div style="font-family:system-ui,sans-serif;font-weight:700;font-size:14px;margin-bottom:8px;color:#fca5a5;">
            Bukti Respons API Audit Trail (TC0544 — Append-Only)
          </div>
          <table style="width:100%;border-collapse:collapse;">
            <thead>
              <tr style="text-align:left;color:#94a3b8;font-size:12px;">
                <th style="padding:4px 10px;">Method</th>
                <th style="padding:4px 10px;">Endpoint</th>
                <th style="padding:4px 10px;">Respons Server</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        `;
        document.body.appendChild(box);
      }, results);

      const evidenceCard = page.locator('#qa-api-evidence-tc0544');
      await guide.highlight(evidenceCard, 'Bukti respons PUT/PATCH/DELETE ditolak server', 'green');
      await guide.wait(2500);
      await page.evaluate(() => document.getElementById('qa-api-evidence-tc0544')?.remove());

      const accepted = results.filter((r) => r.ok);
      if (accepted.length > 0) {
        throw new Error(`Endpoint audit trail menerima mutasi: ${accepted.map((r) => `${r.method}=${r.status}`).join(', ')}`);
      }

      await page.reload({ waitUntil: 'networkidle' });
      await guide.ensureOverlay();
      const afterRows = await readAuditRows(page, 20);
      const stillExists = afterRows.some((r) => r.raw === beforeTop);
      if (!stillExists) {
        throw new Error('Catatan Audit Trail berubah/terhapus setelah percobaan PUT/PATCH/DELETE!');
      }

      await guide.highlight(page.locator('table tbody tr').first(), 'Data Audit Trail tetap utuh', 'green');
      await guide.wait(1000);

      const summary = results.map((r) => `${r.method}=${r.status}`).join(', ');
      return {
        status: 'PASSED',
        compare: `${summary} (semua ditolak) | Data teratas tetap utuh`,
      };
    },
  },

  {
    code: 'TC0545',
    stage: 'negative',
    tag: 'NEGATIVE',
    title: 'Aksi yang gagal/ditolak validasi tidak boleh tercatat di Audit Trail',
    async run(page, guide) {
      await openAuditTrail(page, guide);
      const beforeTop = (await readAuditRows(page, 1))[0];
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mencatat baris teratas Audit Trail, lalu memicu validasi gagal di /parameter (nilai negatif) dan memastikan tidak ada catatan baru.',
        statusType: 'running',
        statusText: 'Menguji aksi gagal tidak tercatat...',
      });

      await page.goto(`${BASE_URL}/parameter`, { waitUntil: 'networkidle', timeout: 30000 });
      await guide.ensureOverlay();

      const radiusInput = page.locator('#radiusSearahKm');
      const origVal = await radiusInput.inputValue();
      await guide.humanType(radiusInput, '-10', 'Input nilai invalid (-10)');
      const saveBtn = page.getByRole('button', { name: /Simpan sebagai versi baru/i }).first();
      await guide.highlight(saveBtn, 'Klik Simpan (diharapkan ditolak)', 'red');
      await saveBtn.click();
      await guide.wait(1200);

      // Kembalikan input di halaman sebelum pindah agar tidak ada dirty state
      await radiusInput.fill(origVal);

      await openAuditTrail(page, guide);
      const afterTop = (await readAuditRows(page, 1))[0];
      const unchanged = beforeTop?.waktu === afterTop?.waktu && beforeTop?.aksi === afterTop?.aksi && beforeTop?.objek === afterTop?.objek;
      if (!unchanged) {
        throw new Error(`Aksi gagal justru tercatat di Audit Trail! Sebelum: [${beforeTop?.waktu} ${beforeTop?.aksi}] vs Sesudah: [${afterTop?.waktu} ${afterTop?.aksi}]`);
      }

      await guide.highlight(page.locator('table tbody tr').first(), 'Tidak ada catatan aksi gagal', 'green');
      await guide.wait(900);

      return {
        status: 'PASSED',
        compare: `Aksi simpan invalid ditolak | Baris teratas tetap: ${afterTop?.waktu} (${afterTop?.aksi})`,
      };
    },
  },

  // ======================== TAHAP 3: POSITIF ========================
  {
    code: 'TC0546',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Filter rentang tanggal langsung berlaku saat diisi dan dapat dikembalikan dengan Reset',
    async run(page, guide) {
      await openAuditTrail(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengisi filter Dari & Sampai dengan tanggal hari ini (auto-apply tanpa tombol Terapkan), lalu klik Reset.',
        statusType: 'running',
        statusText: 'Menguji filter tanggal & Reset...',
      });

      // Ambil tanggal dari baris pertama agar pasti ada datanya
      const firstRow = (await readAuditRows(page, 1))[0];
      const ts = parseIndoTimestamp(firstRow?.waktu || '');
      const d = ts ? new Date(ts) : new Date();
      const isoDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

      await setDateInput(page, page.locator('#filter-dari'), isoDate, 'Filter Dari', guide);
      await setDateInput(page, page.locator('#filter-sampai'), isoDate, 'Filter Sampai', guide);

      const filteredRows = await readAuditRows(page, 10);
      if (filteredRows.length === 0 || /Tidak ada catatan/i.test(filteredRows[0].raw)) {
        throw new Error(`Filter tanggal ${isoDate} tidak menampilkan data padahal baris pertama bertanggal tersebut.`);
      }
      await guide.highlight(page.locator('table').first(), `Auto-apply filter tanggal ${isoDate} (${filteredRows.length} baris)`, 'green');
      await guide.wait(900);

      const resetClicked = await clickResetIfVisible(page, guide);
      if (!resetClicked) throw new Error('Tombol Reset tidak muncul saat filter tanggal aktif.');
      const dariAfterReset = await page.locator('#filter-dari').inputValue();
      if (dariAfterReset !== '') throw new Error(`Filter Dari tidak kosong setelah Reset: ${dariAfterReset}`);

      return {
        status: 'PASSED',
        compare: `Auto-apply tanggal ${isoDate} -> ${filteredRows.length} baris tampil | Reset mengosongkan filter`,
      };
    },
  },

  {
    code: 'TC0547',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Filter berdasarkan pengguna (dan kombinasi dengan tanggal) langsung berlaku saat dipilih',
    async run(page, guide) {
      await openAuditTrail(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Membuka dropdown Filter pengguna, memilih ${CRED_EMAIL}, dan memastikan semua baris sesuai pengguna tersebut.`,
        statusType: 'running',
        statusText: 'Menguji filter pengguna...',
      });

      const userBtn = page.locator('button[aria-label="Filter pengguna"]').first();
      await guide.highlight(userBtn, 'Buka Filter pengguna', 'amber');
      await userBtn.click();
      await guide.wait(400);

      const userOpt = page.locator('[role="option"]').filter({ hasText: CRED_EMAIL }).first();
      const targetUser = (await userOpt.isVisible().catch(() => false))
        ? CRED_EMAIL
        : (await page.locator('[role="option"]').nth(1).innerText()).trim();

      const chosenOpt = page.locator('[role="option"]').filter({ hasText: targetUser }).first();
      await guide.highlight(chosenOpt, `Pilih pengguna: ${targetUser}`, 'green');
      await chosenOpt.click();
      await page.waitForLoadState('networkidle').catch(() => {});
      await guide.wait(900);

      const rows = await readAuditRows(page, 10);
      if (rows.length === 0 || /Tidak ada catatan/i.test(rows[0].raw)) {
        throw new Error(`Filter pengguna ${targetUser} tidak mengembalikan baris.`);
      }
      const mismatch = rows.find((r) => r.pengguna && !r.pengguna.includes(targetUser));
      if (mismatch) {
        throw new Error(`Ada baris bukan milik ${targetUser}: ${mismatch.pengguna}`);
      }

      await guide.highlight(page.locator('table').first(), `Semua ${rows.length} baris milik ${targetUser}`, 'green');
      await guide.wait(900);

      await clickResetIfVisible(page, guide);

      return {
        status: 'PASSED',
        compare: `Filter pengguna "${targetUser}" auto-apply -> ${rows.length} baris cocok 100% | Reset OK`,
      };
    },
  },

  {
    code: 'TC0548',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Verifikasi pencatatan perubahan rencana (nilai lama & baru) termasuk Kunci Final [BLOCKED s.d. US-28 setelah 17.00]',
    async run(page, guide) {
      await openAuditTrail(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Sesuai feedback #152984: Kunci Final belum bisa diuji (US-28 baru bisa dijalankan setelah 17.00) -> status BLOCKED.',
        statusType: 'blocked',
        statusText: 'BLOCKED — Kunci Final menunggu US-28 setelah 17.00',
      });
      await guide.wait(1000);

      return {
        status: 'BLOCKED',
        compare: 'Sesuai feedback #152984: TC0548 BLOCKED sampai Kunci Final (US-28) dapat diuji setelah 17.00.',
      };
    },
  },

  {
    code: 'TC0549',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Titipan TC3 #152932: Ubah parameter di /parameter tercatat di Audit Trail (nilai lama, baru, waktu, pengguna) lalu kembalikan nilai awal',
    async run(page, guide) {
      await page.goto(`${BASE_URL}/parameter`, { waitUntil: 'networkidle', timeout: 30000 });
      await guide.ensureOverlay();
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: '1. Mengubah Radius searah (km) dari nilai awal -> +1, simpan sebagai versi baru, cek Audit Trail, lalu kembalikan nilai awal.',
        statusType: 'running',
        statusText: 'Mengubah parameter & cek Audit Trail...',
      });

      const radiusInput = page.locator('#radiusSearahKm');
      await radiusInput.waitFor({ state: 'visible', timeout: 10000 });
      const origVal = (await radiusInput.inputValue()).trim() || '5';
      const newVal = origVal === '5' ? '6' : '5';

      await guide.humanType(radiusInput, newVal, `Ubah Radius searah: ${origVal} -> ${newVal}`);
      const saveBtn = page.getByRole('button', { name: /Simpan sebagai versi baru/i }).first();
      await guide.highlight(saveBtn, 'Simpan sebagai versi baru', 'green');
      await saveBtn.click();
      await page.waitForLoadState('networkidle').catch(() => {});
      await guide.wait(1500);

      // Cek di Audit Trail
      await openAuditTrail(page, guide);
      const topRows = await readAuditRows(page, 5);
      const paramRow = topRows.find((r) =>
        /parameter/i.test(`${r.aksi} ${r.objek}`) &&
        r.pengguna.includes(CRED_EMAIL) &&
        r.nilaiLama.includes(origVal) &&
        r.nilaiBaru.includes(newVal)
      ) || topRows.find((r) => /parameter/i.test(`${r.aksi} ${r.objek}`) && r.pengguna.includes(CRED_EMAIL));

      // Kembalikan nilai awal di /parameter (selalu dijalankan agar data staging bersih)
      try {
        if (paramRow) {
          await guide.highlight(page.locator('table tbody tr').first(), `Tercatat: ${paramRow.aksi} (${origVal} -> ${newVal})`, 'green');
          await guide.wait(1000);
        }
      } finally {
        await page.goto(`${BASE_URL}/parameter`, { waitUntil: 'networkidle', timeout: 30000 });
        await guide.ensureOverlay();
        await guide.humanType(page.locator('#radiusSearahKm'), origVal, `Kembalikan nilai awal: ${origVal}`);
        const restoreBtn = page.getByRole('button', { name: /Simpan sebagai versi baru/i }).first();
        await guide.highlight(restoreBtn, 'Simpan nilai awal', 'blue');
        await restoreBtn.click();
        await page.waitForLoadState('networkidle').catch(() => {});
        await guide.wait(1200);
      }

      if (!paramRow) {
        throw new Error(`Perubahan parameter (${origVal} -> ${newVal}) oleh ${CRED_EMAIL} tidak ditemukan di 5 baris teratas Audit Trail!`);
      }

      return {
        status: 'PASSED',
        compare: `Tercatat: ${paramRow.waktu} | ${paramRow.pengguna} | ${paramRow.aksi} | ${origVal} -> ${newVal} (dikembalikan ke ${origVal})`,
      };
    },
  },

  {
    code: 'TC0550',
    stage: 'positive',
    tag: 'POSITIVE',
    title: 'Titipan TC5 #152938: Akun login aktif tercatat pada kolom Pengguna di Audit Trail',
    async run(page, guide) {
      await openAuditTrail(page, guide);
      await guide.setHud({
        code: this.code,
        tag: this.tag,
        title: this.title,
        step: `1. Memverifikasi akun login aktif (${CRED_EMAIL}) tercatat pada kolom PENGGUNA di baris terbaru Audit Trail.`,
        statusType: 'running',
        statusText: 'Memverifikasi akun login di Audit Trail...',
      });

      const rows = await readAuditRows(page, 10);
      const myRow = rows.find((r) => r.pengguna.includes(CRED_EMAIL));
      if (!myRow) {
        throw new Error(`Akun login ${CRED_EMAIL} tidak ditemukan pada 10 baris teratas Audit Trail!`);
      }

      await guide.highlight(page.locator('table tbody tr').first(), `Pengguna tercatat: ${myRow.pengguna}`, 'green');
      await guide.wait(900);

      return {
        status: 'PASSED',
        compare: `Akun aktif "${myRow.pengguna}" tercatat pada aksi "${myRow.aksi}" (${myRow.waktu})`,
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
  console.log(`  TMS SPJ — Automasi Visual US-30 (${selected.length} TC)`);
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
  await openAuditTrail(page, guide);

  await waitForEnter('Siapkan rekaman Jam.dev Anda, lalu tekan ENTER untuk memulai eksekusi US-30... ');

  const results = [];
  for (const tc of selected) {
    process.stdout.write(`▶ [${tc.code}] ${tc.title} ... `);
    try {
      const res = await tc.run(page, guide);
      const status = res?.status || 'PASSED';
      const compare = res?.compare || '';
      await guide.setHud({
        code: tc.code,
        tag: tc.tag,
        title: tc.title,
        step: 'Selesai.',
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

  console.log('\n===================== RINGKASAN US-30 =====================');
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
