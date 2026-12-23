/**
 * Visual Helper untuk rekaman QA yang jelas, rapi, dan sinkron.
 *
 * Fitur:
 * - Zoom otomatis 90% (default) sesuai standar QA Visual Automation.
 * - Panel Storyboard (HUD) rapi & dapat diseret (draggable), di-resize, & di-minimize.
 * - Spotlight / Highlight box berwarna yang menunggu elemen visible & stabil
 *   sebelum muncul, serta presisi terhadap skala zoom 90%.
 * - Ketikan bertahap (pressSequentially) agar proses pengisian terlihat jelas.
 */

export const SPEED_MULTIPLIER = {
  fast: 0.6,
  normal: 1.0,
  slow: 1.5,
};

export class VisualGuide {
  constructor(page, speed = 'normal', zoom = 0.9) {
    this.page = page;
    this.mult = SPEED_MULTIPLIER[speed] ?? 1.0;
    this.zoom = zoom;
    this._zoomInitAttached = false;
  }

  async wait(ms) {
    await this.page.waitForTimeout(Math.round(ms * this.mult));
  }

  async initZoom() {
    if (!this._zoomInitAttached) {
      this._zoomInitAttached = true;
      await this.page.addInitScript((z) => {
        const apply = () => {
          if (document.documentElement) {
            document.documentElement.style.zoom = String(z);
          }
        };
        apply();
        document.addEventListener('DOMContentLoaded', apply);
      }, this.zoom);
    }
    await this.page.evaluate((z) => {
      if (document.documentElement) {
        document.documentElement.style.zoom = String(z);
      }
    }, this.zoom).catch(() => {});
  }

  async ensureOverlay() {
    await this.page.evaluate((z) => {
      if (document.documentElement && document.documentElement.style.zoom !== String(z)) {
        document.documentElement.style.zoom = String(z);
      }
      if (document.getElementById('qa-hud-style')) return;

      const style = document.createElement('style');
      style.id = 'qa-hud-style';
      style.textContent = `
        #qa-hud-panel {
          position: fixed;
          bottom: 18px;
          right: 18px;
          width: 420px;
          height: fit-content;
          min-width: 280px;
          max-width: 620px;
          background: rgba(15, 23, 42, 0.94);
          backdrop-filter: blur(8px);
          color: #f8fafc;
          border-radius: 14px;
          padding: 12px 14px;
          box-shadow: 0 12px 32px rgba(15, 23, 42, 0.38);
          border: 1px solid rgba(148, 163, 184, 0.34);
          font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
          z-index: 2147483640;
          pointer-events: auto;
          resize: both;
          overflow: auto;
          user-select: none;
        }
        #qa-hud-panel.minimized {
          width: auto !important;
          height: auto !important;
          min-width: 0;
          resize: none;
          padding: 7px 12px;
        }
        #qa-hud-panel.minimized #qa-hud-body {
          display: none;
        }
        #qa-hud-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          cursor: move;
          margin-bottom: 7px;
        }
        #qa-hud-panel.minimized #qa-hud-header {
          margin-bottom: 0;
        }
        #qa-hud-header-left {
          display: flex;
          align-items: center;
          gap: 7px;
        }
        #qa-hud-code {
          font-size: 13px;
          font-weight: 700;
          letter-spacing: 0.3px;
          padding: 3px 9px;
          border-radius: 999px;
          background: #2563eb;
          color: #ffffff;
        }
        #qa-hud-tag {
          font-size: 11px;
          font-weight: 700;
          padding: 3px 8px;
          border-radius: 999px;
          text-transform: uppercase;
          background: #334155;
          color: #f1f5f9;
        }
        #qa-hud-tag.POSITIVE { background: #059669; color: #ecfdf5; }
        #qa-hud-tag.NEGATIVE { background: #dc2626; color: #fef2f2; }
        #qa-hud-tag.READONLY { background: #0284c7; color: #e0f2fe; }
        #qa-hud-toggle {
          background: rgba(255, 255, 255, 0.14);
          color: #f8fafc;
          border: none;
          border-radius: 6px;
          width: 24px;
          height: 24px;
          font-size: 16px;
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
          font-size: 14px;
          font-weight: 700;
          line-height: 1.35;
          color: #ffffff;
          margin-bottom: 7px;
        }
        #qa-hud-step {
          font-size: 13px;
          line-height: 1.45;
          color: #e2e8f0;
          background: rgba(255, 255, 255, 0.08);
          border-left: 3px solid #38bdf8;
          padding: 7px 10px;
          border-radius: 6px;
          margin-bottom: 7px;
        }
        #qa-hud-compare {
          font-size: 12.5px;
          line-height: 1.45;
          color: #fde68a;
          background: rgba(245, 158, 11, 0.14);
          border: 1px solid rgba(245, 158, 11, 0.35);
          padding: 7px 10px;
          border-radius: 6px;
          margin-bottom: 7px;
          display: none;
          white-space: pre-wrap;
          word-break: break-word;
          max-height: 45vh;
          overflow-y: auto;
        }
        #qa-hud-status {
          font-size: 13px;
          font-weight: 600;
          padding: 6px 10px;
          border-radius: 7px;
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
          box-sizing: border-box;
        }
        .qa-spotlight-label {
          position: absolute;
          top: -32px;
          left: 0;
          font-family: 'Segoe UI', system-ui, sans-serif;
          font-size: 13px;
          font-weight: 700;
          padding: 4px 10px;
          border-radius: 7px;
          white-space: nowrap;
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.28);
        }
      `;
      document.head.appendChild(style);

      const panel = document.createElement('div');
      panel.id = 'qa-hud-panel';
      panel.innerHTML = `
        <div id="qa-hud-header" title="Seret untuk memindahkan panel">
          <div id="qa-hud-header-left">
            <span id="qa-hud-code">QA</span>
            <span id="qa-hud-tag" class="POSITIVE">READY</span>
          </div>
          <button id="qa-hud-toggle" type="button" title="Kecilkan / perbesar panel">−</button>
        </div>
        <div id="qa-hud-body">
          <div id="qa-hud-title">Memulai Pengujian</div>
          <div id="qa-hud-step">Menyiapkan halaman...</div>
          <div id="qa-hud-compare"></div>
          <div id="qa-hud-status" class="running"></div>
        </div>
      `;
      document.body.appendChild(panel);

      const KEY = 'qa_hud_state_v3';
      const saveState = () => {
        try {
          sessionStorage.setItem(KEY, JSON.stringify({
            left: panel.style.left || '',
            top: panel.style.top || '',
            width: panel.style.width || '',
            height: panel.style.height || '',
            minimized: panel.classList.contains('minimized'),
          }));
        } catch {}
      };
      try {
        const saved = JSON.parse(sessionStorage.getItem(KEY) || 'null');
        if (saved) {
          if (saved.left && saved.top) {
            panel.style.left = saved.left;
            panel.style.top = saved.top;
            panel.style.right = 'auto';
            panel.style.bottom = 'auto';
          }
          if (saved.width) panel.style.width = saved.width;
          if (saved.height) panel.style.height = saved.height;
          if (saved.minimized) {
            panel.classList.add('minimized');
            document.getElementById('qa-hud-toggle').textContent = '+';
          }
        }
      } catch {}

      const toggleBtn = document.getElementById('qa-hud-toggle');
      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isMin = panel.classList.toggle('minimized');
        toggleBtn.textContent = isMin ? '+' : '−';
        saveState();
      });

      const header = document.getElementById('qa-hud-header');
      let dragging = false;
      let offsetX = 0;
      let offsetY = 0;
      const getZoom = () => parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
      header.addEventListener('mousedown', (e) => {
        if (e.target === toggleBtn) return;
        dragging = true;
        const curZ = getZoom();
        const rect = panel.getBoundingClientRect();
        offsetX = (e.clientX - rect.left) / curZ;
        offsetY = (e.clientY - rect.top) / curZ;
        panel.style.left = `${rect.left / curZ}px`;
        panel.style.top = `${rect.top / curZ}px`;
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
      });
      window.addEventListener('mousemove', (e) => {
        if (!dragging) return;
        const curZ = getZoom();
        const maxX = window.innerWidth / curZ - 90;
        const maxY = window.innerHeight / curZ - 48;
        const x = Math.max(6, Math.min(maxX, e.clientX / curZ - offsetX));
        const y = Math.max(6, Math.min(maxY, e.clientY / curZ - offsetY));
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
    }, this.zoom);
  }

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

  async clearHighlights() {
    await this.page.evaluate(() => {
      document.querySelectorAll('.qa-spotlight-box').forEach((el) => el.remove());
    }).catch(() => {});
  }

  async highlight(locator, label, color = 'blue', { clearPrevious = true, scroll = true, timeout = 15000 } = {}) {
    await this.ensureOverlay();
    if (clearPrevious) await this.clearHighlights();

    const target = locator.first();
    const isVisible = await target
      .waitFor({ state: 'visible', timeout })
      .then(() => true)
      .catch(() => false);
    if (!isVisible) return false;

    const handle = await target.elementHandle({ timeout: 5000 }).catch(() => null);
    if (!handle) return false;

    if (scroll) {
      await handle.evaluate((el) => {
        el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
      }).catch(() => {});
    }

    await handle.evaluate(
      (el, { labelText, colorKey }) =>
        new Promise((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              const palette = {
                blue:  { border: '#2563eb', bg: 'rgba(37, 99, 235, 0.10)',  badgeBg: '#2563eb', badgeFg: '#ffffff' },
                amber: { border: '#d97706', bg: 'rgba(245, 158, 11, 0.14)', badgeBg: '#d97706', badgeFg: '#ffffff' },
                red:   { border: '#dc2626', bg: 'rgba(220, 38, 38, 0.12)',  badgeBg: '#dc2626', badgeFg: '#ffffff' },
                green: { border: '#059669', bg: 'rgba(16, 185, 129, 0.12)', badgeBg: '#059669', badgeFg: '#ffffff' },
              };
              const c = palette[colorKey] || palette.blue;
              const z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
              const rect = el.getBoundingClientRect();
              if (rect.width === 0 && rect.height === 0) {
                resolve(false);
                return;
              }

              const vw = window.innerWidth / z;
              const vh = window.innerHeight / z;
              const pad = 6;
              const top = Math.max(6, rect.top / z - pad);
              const left = Math.max(6, rect.left / z - pad);
              const width = Math.min(rect.width / z + pad * 2, vw - left - 6);
              const height = Math.min(rect.height / z + pad * 2, vh - top - 6);

              const box = document.createElement('div');
              box.className = 'qa-spotlight-box';
              box.style.top = `${top}px`;
              box.style.left = `${left}px`;
              box.style.width = `${Math.max(20, width)}px`;
              box.style.height = `${Math.max(20, height)}px`;
              box.style.border = `3px solid ${c.border}`;
              box.style.background = c.bg;
              box.style.boxShadow = `0 0 0 4px ${c.bg}`;

              if (labelText) {
                const tag = document.createElement('div');
                tag.className = 'qa-spotlight-label';
                tag.textContent = labelText;
                tag.style.background = c.badgeBg;
                tag.style.color = c.badgeFg;
                if (top < 42) {
                  tag.style.top = '6px';
                  tag.style.left = '6px';
                }
                box.appendChild(tag);
              }

              document.body.appendChild(box);
              const tagEl = box.querySelector('.qa-spotlight-label');
              if (tagEl) {
                const tr = tagEl.getBoundingClientRect();
                if (tr.right / z > vw - 8) {
                  tagEl.style.left = 'auto';
                  tagEl.style.right = '0';
                }
              }
              resolve(true);
            });
          });
        }),
      { labelText: label, colorKey: color },
    );

    return true;
  }

  async humanType(locator, newValue, label) {
    const target = locator.first();
    await this.highlight(target, label || `Input: ${newValue === '' ? '(kosong)' : newValue}`, 'amber');
    await target.click();
    await this.page.keyboard.press('Control+a');
    await this.wait(200);
    await this.page.keyboard.press('Backspace');
    await this.wait(200);
    if (String(newValue).length > 0) {
      await target.pressSequentially(String(newValue), { delay: Math.round(65 * this.mult) });
    }
    await this.wait(400);
  }
}
