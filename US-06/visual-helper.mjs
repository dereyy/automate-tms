/**
 * Visual Helper untuk rekaman QA yang jelas dan mudah dipahami manusia.
 *
 * Fitur:
 * - Panel Storyboard (HUD) di sisi kanan atas (area kosong layout PlanoRoute, tidak menutupi form).
 * - Spotlight / Highlight box + label panah pada elemen yang sedang dilihat, diubah, atau diverifikasi.
 * - Smooth scroll otomatis ke tengah layar agar elemen selalu terlihat utuh.
 * - Pengetikan bertahap (human typing) & jeda nyaman agar perbandingan sebelum-sesudah terbaca jelas.
 */

export const SPEED_MULTIPLIER = {
  fast: 0.6,
  normal: 1.0,
  slow: 1.5,
};

export class VisualGuide {
  constructor(page, speed = 'normal') {
    this.page = page;
    this.mult = SPEED_MULTIPLIER[speed] ?? 1.0;
  }

  async wait(ms) {
    await this.page.waitForTimeout(Math.round(ms * this.mult));
  }

  /**
   * Inject CSS & container HUD sekali per halaman (aman dipanggil ulang setelah navigasi/reload).
   */
  async ensureOverlay() {
    await this.page.evaluate(() => {
      if (document.getElementById('qa-hud-style')) return;

      const style = document.createElement('style');
      style.id = 'qa-hud-style';
      style.textContent = `
        #qa-hud-panel {
          position: fixed;
          top: 64px;
          right: 16px;
          width: 280px;
          min-width: 210px;
          max-width: 460px;
          background: rgba(15, 23, 42, 0.92);
          color: #f8fafc;
          border-radius: 12px;
          padding: 10px 12px;
          box-shadow: 0 10px 28px rgba(15, 23, 42, 0.30);
          border: 1px solid rgba(148, 163, 184, 0.28);
          font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
          z-index: 2147483640;
          pointer-events: auto;
          resize: horizontal;
          overflow: hidden;
          user-select: none;
        }
        #qa-hud-panel.minimized {
          width: auto !important;
          min-width: 0;
          resize: none;
          padding: 6px 10px;
        }
        #qa-hud-panel.minimized #qa-hud-body {
          display: none;
        }
        #qa-hud-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 6px;
          cursor: move;
          margin-bottom: 6px;
        }
        #qa-hud-panel.minimized #qa-hud-header {
          margin-bottom: 0;
        }
        #qa-hud-header-left {
          display: flex;
          align-items: center;
          gap: 6px;
        }
        #qa-hud-code {
          font-size: 11.5px;
          font-weight: 700;
          letter-spacing: 0.3px;
          padding: 2px 8px;
          border-radius: 999px;
          background: #2563eb;
          color: #ffffff;
        }
        #qa-hud-tag {
          font-size: 10px;
          font-weight: 700;
          padding: 2px 7px;
          border-radius: 999px;
          text-transform: uppercase;
        }
        #qa-hud-tag.POSITIVE { background: #059669; color: #ecfdf5; }
        #qa-hud-tag.NEGATIVE { background: #dc2626; color: #fef2f2; }
        #qa-hud-toggle {
          background: rgba(255, 255, 255, 0.14);
          color: #f8fafc;
          border: none;
          border-radius: 6px;
          width: 22px;
          height: 22px;
          font-size: 14px;
          line-height: 1;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        #qa-hud-toggle:hover {
          background: rgba(255, 255, 255, 0.25);
        }
        #qa-hud-title {
          font-size: 12.5px;
          font-weight: 700;
          line-height: 1.3;
          color: #ffffff;
          margin-bottom: 6px;
        }
        #qa-hud-step {
          font-size: 11.5px;
          line-height: 1.4;
          color: #e2e8f0;
          background: rgba(255, 255, 255, 0.08);
          border-left: 3px solid #38bdf8;
          padding: 6px 8px;
          border-radius: 5px;
          margin-bottom: 6px;
        }
        #qa-hud-compare {
          font-size: 11px;
          line-height: 1.4;
          color: #fde68a;
          background: rgba(245, 158, 11, 0.14);
          border: 1px solid rgba(245, 158, 11, 0.35);
          padding: 5px 8px;
          border-radius: 5px;
          margin-bottom: 6px;
          display: none;
          white-space: pre-line;
        }
        #qa-hud-status {
          font-size: 11.5px;
          font-weight: 600;
          padding: 5px 8px;
          border-radius: 6px;
          line-height: 1.35;
          display: none;
        }
        #qa-hud-status.running { display: block; background: rgba(56, 189, 248, 0.16); color: #bae6fd; }
        #qa-hud-status.passed  { display: block; background: rgba(16, 185, 129, 0.22); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.5); }
        #qa-hud-status.blocked { display: block; background: rgba(245, 158, 11, 0.22); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.5); }
        #qa-hud-status.failed  { display: block; background: rgba(239, 68, 68, 0.24); color: #fca5a5; border: 1px solid rgba(239, 68, 68, 0.55); }

        .qa-spotlight-box {
          position: fixed;
          border-radius: 10px;
          pointer-events: none;
          z-index: 2147483635;
          transition: all 0.2s ease;
          box-sizing: border-box;
        }
        .qa-spotlight-label {
          position: absolute;
          top: -28px;
          left: 0;
          font-family: 'Segoe UI', system-ui, sans-serif;
          font-size: 11.5px;
          font-weight: 700;
          padding: 3px 9px;
          border-radius: 6px;
          white-space: nowrap;
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
        }
      `;
      document.head.appendChild(style);

      const panel = document.createElement('div');
      panel.id = 'qa-hud-panel';
      panel.innerHTML = `
        <div id="qa-hud-header" title="Seret untuk memindahkan panel">
          <div id="qa-hud-header-left">
            <span id="qa-hud-code">US-06</span>
            <span id="qa-hud-tag" class="POSITIVE">READY</span>
          </div>
          <button id="qa-hud-toggle" type="button" title="Kecilkan / perbesar panel">−</button>
        </div>
        <div id="qa-hud-body">
          <div id="qa-hud-title">Memulai Pengujian US-06</div>
          <div id="qa-hud-step">Menyiapkan halaman...</div>
          <div id="qa-hud-compare"></div>
          <div id="qa-hud-status" class="running"></div>
        </div>
      `;
      document.body.appendChild(panel);

      // Pulihkan posisi, lebar, & status minimize dari localStorage
      const KEY = 'qa_hud_state_v1';
      const saveState = () => {
        try {
          localStorage.setItem(KEY, JSON.stringify({
            left: panel.style.left || '',
            top: panel.style.top || '',
            width: panel.style.width || '',
            minimized: panel.classList.contains('minimized'),
          }));
        } catch {}
      };
      try {
        const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
        if (saved) {
          if (saved.left && saved.top) {
            panel.style.left = saved.left;
            panel.style.top = saved.top;
            panel.style.right = 'auto';
          }
          if (saved.width) panel.style.width = saved.width;
          if (saved.minimized) {
            panel.classList.add('minimized');
            document.getElementById('qa-hud-toggle').textContent = '+';
          }
        }
      } catch {}

      // Tombol minimize / expand
      const toggleBtn = document.getElementById('qa-hud-toggle');
      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isMin = panel.classList.toggle('minimized');
        toggleBtn.textContent = isMin ? '+' : '−';
        saveState();
      });

      // Drag & drop dari header
      const header = document.getElementById('qa-hud-header');
      let dragging = false;
      let offsetX = 0;
      let offsetY = 0;
      header.addEventListener('mousedown', (e) => {
        if (e.target === toggleBtn) return;
        dragging = true;
        const rect = panel.getBoundingClientRect();
        offsetX = e.clientX - rect.left;
        offsetY = e.clientY - rect.top;
        panel.style.left = `${rect.left}px`;
        panel.style.top = `${rect.top}px`;
        panel.style.right = 'auto';
      });
      window.addEventListener('mousemove', (e) => {
        if (!dragging) return;
        const x = Math.max(4, Math.min(window.innerWidth - 80, e.clientX - offsetX));
        const y = Math.max(4, Math.min(window.innerHeight - 40, e.clientY - offsetY));
        panel.style.left = `${x}px`;
        panel.style.top = `${y}px`;
      });
      window.addEventListener('mouseup', () => {
        if (dragging) {
          dragging = false;
          saveState();
        }
      });
      panel.addEventListener('mouseup', () => saveState());
    });
  }

  /**
   * Perbarui isi Panel Storyboard (HUD).
   */
  async setHud({ code, tag, title, step, compare = '', statusType = 'running', statusText = '' }) {
    await this.ensureOverlay();
    await this.page.evaluate((data) => {
      const setText = (id, val) => {
        const el = document.getElementById(id);
        if (el && val !== undefined) el.textContent = val;
      };
      setText('qa-hud-code', data.code);
      const tagEl = document.getElementById('qa-hud-tag');
      if (tagEl && data.tag) {
        tagEl.textContent = data.tag;
        tagEl.className = data.tag;
      }
      setText('qa-hud-title', data.title);
      setText('qa-hud-step', data.step);

      const cmpEl = document.getElementById('qa-hud-compare');
      if (cmpEl) {
        if (data.compare) {
          cmpEl.style.display = 'block';
          cmpEl.textContent = data.compare;
        } else {
          cmpEl.style.display = 'none';
          cmpEl.textContent = '';
        }
      }

      const stEl = document.getElementById('qa-hud-status');
      if (stEl) {
        if (data.statusText) {
          stEl.className = data.statusType || 'running';
          stEl.textContent = data.statusText;
        } else {
          stEl.className = '';
          stEl.style.display = 'none';
        }
      }
    }, { code, tag, title, step, compare, statusType, statusText });
  }

  /**
   * Hapus semua kotak spotlight/highlight yang sedang tampil.
   */
  async clearHighlights() {
    await this.page.evaluate(() => {
      document.querySelectorAll('.qa-spotlight-box').forEach((el) => el.remove());
    });
  }

  /**
   * Scroll halus ke elemen (diposisikan di tengah layar) lalu beri kotak highlight + label teks.
   * color: 'blue' (info/lihat), 'amber' (ubah/input), 'red' (error/validasi), 'green' (berhasil/verified)
   */
  async highlight(locator, label, color = 'blue', { clearPrevious = true, scroll = true } = {}) {
    await this.ensureOverlay();
    if (clearPrevious) await this.clearHighlights();

    const handle = await locator.first().elementHandle({ timeout: 10000 }).catch(() => null);
    if (!handle) return false;

    if (scroll) {
      await handle.evaluate((el) => {
        el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      });
      await this.wait(550);
    }

    await handle.evaluate((el, { labelText, colorKey }) => {
      const palette = {
        blue:  { border: '#2563eb', bg: 'rgba(37, 99, 235, 0.10)',  badgeBg: '#2563eb', badgeFg: '#ffffff' },
        amber: { border: '#d97706', bg: 'rgba(245, 158, 11, 0.14)', badgeBg: '#d97706', badgeFg: '#ffffff' },
        red:   { border: '#dc2626', bg: 'rgba(220, 38, 38, 0.12)',  badgeBg: '#dc2626', badgeFg: '#ffffff' },
        green: { border: '#059669', bg: 'rgba(16, 185, 129, 0.12)', badgeBg: '#059669', badgeFg: '#ffffff' },
      };
      const c = palette[colorKey] || palette.blue;
      const rect = el.getBoundingClientRect();
      const pad = 6;

      const box = document.createElement('div');
      box.className = 'qa-spotlight-box';
      box.style.top = `${Math.max(4, rect.top - pad)}px`;
      box.style.left = `${Math.max(4, rect.left - pad)}px`;
      box.style.width = `${rect.width + pad * 2}px`;
      box.style.height = `${rect.height + pad * 2}px`;
      box.style.border = `3px solid ${c.border}`;
      box.style.background = c.bg;
      box.style.boxShadow = `0 0 0 4px ${c.bg}`;

      if (labelText) {
        const tag = document.createElement('div');
        tag.className = 'qa-spotlight-label';
        tag.textContent = labelText;
        tag.style.background = c.badgeBg;
        tag.style.color = c.badgeFg;
        // Jika terlalu dekat atas layar, taruh label di bawah kotak
        if (rect.top < 42) {
          tag.style.top = `${rect.height + pad * 2 + 4}px`;
        }
        box.appendChild(tag);
      }

      document.body.appendChild(box);
    }, { labelText: label, colorKey: color });

    return true;
  }

  /**
   * Ketik nilai secara bertahap agar mata manusia jelas melihat angka berubah.
   */
  async humanType(locator, newValue, label) {
    const target = locator.first();
    await this.highlight(target, label || `Input: ${newValue === '' ? '(kosong)' : newValue}`, 'amber');
    await target.click();
    await this.page.keyboard.press('Control+a');
    await this.wait(250);
    await this.page.keyboard.press('Backspace');
    await this.wait(250);
    if (String(newValue).length > 0) {
      await target.pressSequentially(String(newValue), { delay: Math.round(130 * this.mult) });
    }
    await this.wait(500);
  }
}
