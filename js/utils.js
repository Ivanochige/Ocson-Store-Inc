/* ==========================================================================
   Ocson Store Inc — Shared utilities
   Exposes window.Utils (formatting, dates, modals, toasts, exports, tables)
   ========================================================================== */
(function () {
  'use strict';

  // Module files load before app.js and register themselves here.
  window.Modules = window.Modules || {};

  const DEFAULT_CURRENCY = 'UGX';

  /* ------------------------------------------------------------------ IDs */
  function uid(prefix) {
    const raw = (window.crypto && crypto.randomUUID)
      ? crypto.randomUUID().replace(/-/g, '')
      : Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    return (prefix ? prefix + '-' : '') + raw;
  }

  function idempotencyKey() {
    return uid('idem');
  }

  /* ---------------------------------------------------------------- Dates */
  const DAY = 86400000;

  function toDate(value) {
    if (!value) return null;
    if (value instanceof Date) return isNaN(value) ? null : value;
    if (typeof value === 'number') return new Date(value);
    // Treat plain dates as local midnight to avoid timezone surprises.
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const [y, m, d] = value.split('-').map(Number);
      return new Date(y, m - 1, d);
    }
    const parsed = new Date(value);
    return isNaN(parsed) ? null : parsed;
  }

  function nowISO() { return new Date().toISOString(); }

  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  function dateKey(value) {
    const d = toDate(value) || new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function startOfDay(value) {
    const d = toDate(value) || new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
  }

  function endOfDay(value) {
    const d = toDate(value) || new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
  }

  // Week starts Monday (common in Uganda business reporting).
  function startOfWeek(value) {
    const d = startOfDay(value);
    const day = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - day);
    return d;
  }

  function startOfMonth(value) {
    const d = toDate(value) || new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0);
  }

  function startOfYear(value) {
    const d = toDate(value) || new Date();
    return new Date(d.getFullYear(), 0, 1, 0, 0, 0, 0);
  }

  function addDays(value, days) {
    const d = toDate(value) || new Date();
    return new Date(d.getTime() + days * DAY);
  }

  function formatDate(value, opts) {
    const d = toDate(value);
    if (!d) return '—';
    return d.toLocaleDateString('en-GB', opts || { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function formatDateTime(value) {
    const d = toDate(value);
    if (!d) return '—';
    return d.toLocaleString('en-GB', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
  }

  function formatTime(value) {
    const d = toDate(value);
    if (!d) return '—';
    return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }

  function relativeTime(value) {
    const d = toDate(value);
    if (!d) return '—';
    const diff = Date.now() - d.getTime();
    const abs = Math.abs(diff);
    const future = diff < 0;
    const units = [
      ['year', 31536000000], ['month', 2592000000], ['week', 604800000], ['day', 86400000],
      ['hour', 3600000], ['minute', 60000], ['second', 1000]
    ];
    for (const [name, ms] of units) {
      if (abs >= ms || name === 'second') {
        const n = Math.round(abs / ms);
        const label = n === 1 ? name : name + 's';
        return future ? `in ${n} ${label}` : `${n} ${label} ago`;
      }
    }
    return 'just now';
  }

  function isToday(value) {
    const d = toDate(value);
    if (!d) return false;
    const n = new Date();
    return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  }

  function rangePreset(key) {
    const now = new Date();
    switch (key) {
      case 'today': return { from: startOfDay(now), to: endOfDay(now) };
      case 'yesterday': {
        const y = addDays(now, -1);
        return { from: startOfDay(y), to: endOfDay(y) };
      }
      case '7d': return { from: startOfDay(addDays(now, -6)), to: endOfDay(now) };
      case '30d': return { from: startOfDay(addDays(now, -29)), to: endOfDay(now) };
      case 'thisMonth': return { from: startOfMonth(now), to: endOfDay(now) };
      case 'lastMonth': {
        const first = startOfMonth(now);
        const lastEnd = new Date(first.getTime() - 1);
        return { from: startOfMonth(lastEnd), to: endOfDay(lastEnd) };
      }
      case 'thisYear': return { from: startOfYear(now), to: endOfDay(now) };
      case 'all': return { from: null, to: null };
      default: return { from: startOfDay(now), to: endOfDay(now) };
    }
  }

  /* ------------------------------------------------------------- Currency */
  function num(value, decimals) {
    const n = Number(value) || 0;
    return n.toLocaleString('en-GB', {
      minimumFractionDigits: decimals || 0,
      maximumFractionDigits: decimals === undefined ? 0 : decimals
    });
  }

  function money(value, currency, opts) {
    const n = Number(value) || 0;
    const cur = currency || (window.App && App.settings && App.settings.currency) || DEFAULT_CURRENCY;
    if (opts && opts.compact && Math.abs(n) >= 1000000) {
      return cur + ' ' + (n / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
    }
    if (opts && opts.compact && Math.abs(n) >= 1000) {
      return cur + ' ' + (n / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
    }
    return cur + ' ' + n.toLocaleString('en-GB', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function pct(value, decimals) {
    const n = Number(value) || 0;
    return n.toFixed(decimals === undefined ? 1 : decimals) + '%';
  }

  function round2(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }

  /* ---------------------------------------------------------------- Misc */
  function escapeHTML(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function debounce(fn, wait) {
    let timer;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), wait || 250);
    };
  }

  function groupBy(list, keyFn) {
    return (list || []).reduce((acc, item) => {
      const key = typeof keyFn === 'function' ? keyFn(item) : item[keyFn];
      (acc[key] = acc[key] || []).push(item);
      return acc;
    }, {});
  }

  function sumBy(list, fn) {
    return (list || []).reduce((total, item) => total + (Number(typeof fn === 'function' ? fn(item) : item[fn]) || 0), 0);
  }

  function uniqueBy(list, fn) {
    const seen = new Set();
    return (list || []).filter(item => {
      const key = typeof fn === 'function' ? fn(item) : item[fn];
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function sortBy(list, fn, dir) {
    const factor = dir === 'desc' ? -1 : 1;
    return [...(list || [])].sort((a, b) => {
      const va = typeof fn === 'function' ? fn(a) : a[fn];
      const vb = typeof fn === 'function' ? fn(b) : b[fn];
      if (va === vb) return 0;
      if (va === null || va === undefined) return -1 * factor;
      if (vb === null || vb === undefined) return 1 * factor;
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * factor;
      return String(va).localeCompare(String(vb), 'en', { numeric: true }) * factor;
    });
  }

  function initials(name) {
    return String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?';
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }

  function safeJSON(value, fallback) {
    try { return JSON.parse(value); } catch (_) { return fallback; }
  }

  function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy'); ta.remove();
      return ok;
    }
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
  }

  function downloadText(text, filename, mime) {
    downloadBlob(new Blob([text], { type: mime || 'text/plain;charset=utf-8' }), filename);
  }

  /* ------------------------------------------------------------- Validation */
  function isEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim()); }
  function isPhone(value) { return /^[+0-9()\s-]{7,20}$/.test(String(value || '').trim()); }
  function isPositiveNumber(value) { return value !== '' && value !== null && !isNaN(Number(value)) && Number(value) >= 0; }

  function validate(rules) {
    const errors = {};
    Object.entries(rules || {}).forEach(([field, checks]) => {
      (checks || []).forEach(check => {
        if (errors[field]) return;
        const value = check.value;
        if (check.required && (value === undefined || value === null || String(value).trim() === '')) {
          errors[field] = check.message || 'This field is required.';
        } else if (check.email && value && !isEmail(value)) {
          errors[field] = check.message || 'Enter a valid email address.';
        } else if (check.number && value !== '' && value !== undefined && isNaN(Number(value))) {
          errors[field] = check.message || 'Enter a valid number.';
        } else if (check.min !== undefined && value !== '' && value !== undefined && Number(value) < check.min) {
          errors[field] = check.message || `Minimum value is ${check.min}.`;
        } else if (check.pattern && value && !check.pattern.test(value)) {
          errors[field] = check.message || 'Invalid format.';
        }
      });
    });
    return errors;
  }

  function showFieldErrors(form, errors) {
    if (!form) return;
    form.querySelectorAll('.invalid').forEach(el => el.classList.remove('invalid'));
    form.querySelectorAll('.error-text').forEach(el => el.remove());
    Object.entries(errors || {}).forEach(([name, message]) => {
      const input = form.querySelector(`[name="${name}"]`);
      if (!input) return;
      input.classList.add('invalid');
      const hint = document.createElement('span');
      hint.className = 'error-text';
      hint.textContent = message;
      input.closest('.field')?.appendChild(hint);
    });
    const first = form.querySelector('.invalid');
    if (first) first.focus();
  }

  function formToObject(form) {
    const data = {};
    if (!form) return data;
    new FormData(form).forEach((value, key) => {
      if (data[key] !== undefined) {
        if (!Array.isArray(data[key])) data[key] = [data[key]];
        data[key].push(value);
      } else {
        data[key] = value;
      }
    });
    form.querySelectorAll('input[type="checkbox"]').forEach(cb => { data[cb.name] = cb.checked; });
    return data;
  }

  /* ---------------------------------------------------------------- Icons */
  function icons(root) {
    try {
      if (window.lucide && lucide.createIcons) lucide.createIcons({ nameAttr: 'data-lucide', attrs: { 'stroke-width': 2 } });
    } catch (err) { console.warn('Lucide icons failed', err); }
    if (root) {
      try { window.lucide && lucide.createIcons({ root }); } catch (_) { /* noop */ }
    }
  }

  /* --------------------------------------------------------------- Toasts */
  function toast(type, title, message, duration) {
    const host = document.getElementById('toast-host');
    if (!host) { console[type === 'error' ? 'error' : 'log'](title, message || ''); return; }
    const el = document.createElement('div');
    const map = { success: 'check-circle-2', error: 'alert-circle', warn: 'alert-triangle', info: 'info' };
    el.className = 'toast ' + (type || 'success');
    el.innerHTML = `
      <i data-lucide="${map[type] || 'check-circle-2'}"></i>
      <div class="toast-body">
        <strong>${escapeHTML(title || 'Done')}</strong>
        ${message ? `<p>${escapeHTML(message)}</p>` : ''}
      </div>
      <button class="toast-close" aria-label="Dismiss"><i data-lucide="x"></i></button>`;
    host.appendChild(el);
    icons(el);
    const remove = () => {
      el.classList.add('leaving');
      setTimeout(() => el.remove(), 220);
    };
    el.querySelector('.toast-close').addEventListener('click', remove);
    setTimeout(remove, duration || (type === 'error' ? 6500 : 3800));
  }

  /* ---------------------------------------------------------------- Modal */
  function modal(options) {
    const opts = Object.assign({
      title: '', subtitle: '', body: '', footer: '', size: '',
      closeOnBackdrop: true, onMount: null, onClose: null
    }, options || {});

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal ${opts.size || ''}" role="dialog" aria-modal="true" aria-label="${escapeHTML(opts.title || 'Dialog')}">
        <div class="modal-head">
          <div>
            <h3>${escapeHTML(opts.title)}</h3>
            ${opts.subtitle ? `<p>${escapeHTML(opts.subtitle)}</p>` : ''}
          </div>
          <button class="icon-btn" data-close aria-label="Close"><i data-lucide="x"></i></button>
        </div>
        <div class="modal-body">${opts.body || ''}</div>
        ${opts.footer ? `<div class="modal-foot">${opts.footer}</div>` : ''}
      </div>`;
    document.getElementById('modal-host').appendChild(backdrop);
    document.body.style.overflow = 'hidden';
    icons(backdrop);

    let closed = false;
    function close() {
      if (closed) return;
      closed = true;
      backdrop.remove();
      document.body.style.overflow = '';
      document.removeEventListener('keydown', onKey);
      if (typeof opts.onClose === 'function') opts.onClose();
    }
    function onKey(e) {
      if (e.key === 'Escape') close();
    }
    document.addEventListener('keydown', onKey);
    backdrop.querySelector('[data-close]')?.addEventListener('click', close);
    if (opts.closeOnBackdrop) {
      backdrop.addEventListener('mousedown', e => { if (e.target === backdrop) close(); });
    }
    backdrop.querySelectorAll('[data-modal-close]').forEach(btn => btn.addEventListener('click', close));
    if (typeof opts.onMount === 'function') opts.onMount(backdrop, close);
    return { el: backdrop, close };
  }

  /* -------------------------------------------------------------- Confirm */
  function confirmAction(options) {
    const opts = Object.assign({
      title: 'Are you sure?', message: '', confirmText: 'Confirm', cancelText: 'Cancel',
      danger: false, icon: null, requireText: null
    }, options || {});
    return new Promise(resolve => {
      const host = document.getElementById('confirm-host');
      const wrap = document.createElement('div');
      wrap.className = 'confirm-backdrop';
      wrap.innerHTML = `
        <div class="confirm-box" role="alertdialog" aria-modal="true">
          <div class="confirm-icon ${opts.danger ? 'danger' : ''}"><i data-lucide="${opts.icon || (opts.danger ? 'alert-triangle' : 'help-circle')}"></i></div>
          <h3>${escapeHTML(opts.title)}</h3>
          <p>${escapeHTML(opts.message)}</p>
          ${opts.requireText ? `<div class="field" style="margin-top:12px"><span>Type <strong>${escapeHTML(opts.requireText)}</strong> to confirm</span><input type="text" id="confirm-require" autocomplete="off" /></div>` : ''}
          <div class="confirm-actions">
            <button class="btn btn-outline" data-cancel>${escapeHTML(opts.cancelText)}</button>
            <button class="btn ${opts.danger ? 'btn-danger' : 'btn-primary'}" data-confirm ${opts.requireText ? 'disabled' : ''}>${escapeHTML(opts.confirmText)}</button>
          </div>
        </div>`;
      host.appendChild(wrap);
      icons(wrap);

      const confirmBtn = wrap.querySelector('[data-confirm]');
      const requireInput = wrap.querySelector('#confirm-require');
      if (requireInput) {
        requireInput.addEventListener('input', () => {
          confirmBtn.disabled = requireInput.value.trim() !== opts.requireText;
        });
      }
      function finish(value) {
        document.removeEventListener('keydown', onKey);
        wrap.remove();
        resolve(value);
      }
      function onKey(e) { if (e.key === 'Escape') finish(false); }
      document.addEventListener('keydown', onKey);
      wrap.querySelector('[data-cancel]').addEventListener('click', () => finish(false));
      confirmBtn.addEventListener('click', () => finish(true));
      wrap.addEventListener('mousedown', e => { if (e.target === wrap) finish(false); });
      setTimeout(() => (requireInput || confirmBtn).focus(), 40);
    });
  }

  /* ------------------------------------------------------------ CSV / Excel */
  function toCSV(rows, columns) {
    const cols = columns || (rows[0] ? Object.keys(rows[0]).map(key => ({ key, label: key })) : []);
    const esc = value => {
      const s = value === null || value === undefined ? '' : String(value);
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [cols.map(c => esc(c.label || c.key)).join(',')];
    rows.forEach(row => lines.push(cols.map(c => esc(typeof c.value === 'function' ? c.value(row) : getPath(row, c.key))).join(',')));
    return '\ufeff' + lines.join('\r\n');
  }

  function getPath(obj, path) {
    if (!path) return '';
    return String(path).split('.').reduce((acc, key) => (acc === null || acc === undefined ? '' : acc[key]), obj);
  }

  function exportCSV(rows, filename, columns) {
    downloadText(toCSV(rows, columns), filename || 'export.csv', 'text/csv;charset=utf-8');
  }

  function exportExcel(rows, filename, columns, sheetName) {
    if (!window.XLSX) { exportCSV(rows, (filename || 'export').replace(/\.xlsx$/, '.csv'), columns); return; }
    const cols = columns || (rows[0] ? Object.keys(rows[0]).map(key => ({ key, label: key })) : []);
    const data = rows.map(row => {
      const obj = {};
      cols.forEach(c => { obj[c.label || c.key] = typeof c.value === 'function' ? c.value(row) : getPath(row, c.key); });
      return obj;
    });
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, (sheetName || 'Report').slice(0, 31));
    XLSX.writeFile(wb, filename || 'export.xlsx');
  }

  function parseCSV(text) {
    const rows = [];
    let row = [], field = '', inQuotes = false;
    const src = String(text || '').replace(/^\ufeff/, '');
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
        else if (ch === '"') inQuotes = false;
        else field += ch;
      } else if (ch === '"') inQuotes = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else if (ch !== '\r') field += ch;
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    if (!rows.length) return [];
    const headers = rows.shift().map(h => h.trim());
    return rows.filter(r => r.some(c => String(c).trim() !== '')).map(r => {
      const obj = {};
      headers.forEach((h, idx) => { obj[h] = (r[idx] || '').trim(); });
      return obj;
    });
  }

  /* ------------------------------------------------------------------ PDF */
  function exportPDF(options) {
    const opts = Object.assign({
      title: 'Report', subtitle: '', columns: [], rows: [], filename: 'report.pdf',
      meta: [], orientation: 'portrait', summary: null, footer: null
    }, options || {});
    if (!window.jspdf || !window.jspdf.jsPDF) {
      printHTML(`<h1>${escapeHTML(opts.title)}</h1>`, opts.title);
      return;
    }
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: opts.orientation, unit: 'mm', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const margin = 14;
    const contentW = pageW - margin * 2;
    const business = (window.App && App.settings) || {};
    let y = 0;

    const drawHeader = () => {
      doc.setFillColor(11, 31, 58);
      doc.rect(0, 0, pageW, 30, 'F');
      doc.setFillColor(22, 163, 74);
      doc.rect(0, 30, pageW, 1.6, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(15);
      doc.text('OCSON STORE INC', margin, 12);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(190, 205, 222);
      doc.text(business.businessName || 'Ocson Store Inc', margin, 18);
      doc.text(`${business.address || ''}`, margin, 22.5);
      const contact = [business.phone, business.email].filter(Boolean).join('  |  ');
      if (contact) doc.text(contact, margin, 26.5);
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(8);
      doc.text('Generated: ' + formatDateTime(new Date()), pageW - margin, 12, { align: 'right' });
      doc.text('Ocson Store Inc', pageW - margin, 18, { align: 'right' });
      doc.setTextColor(30, 41, 59);
      y = 40;
    };

    const drawFooter = () => {
      const page = doc.internal.getNumberOfPages();
      doc.setFontSize(7.5);
      doc.setTextColor(120, 135, 152);
      doc.text(opts.footer || 'Ocson Store Inc — confidential business report', margin, pageH - 8);
      doc.text(`Page ${page}`, pageW - margin, pageH - 8, { align: 'right' });
    };

    drawHeader();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(11, 31, 58);
    doc.text(opts.title, margin, y);
    y += 6;
    if (opts.subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(100, 116, 139);
      doc.text(opts.subtitle, margin, y);
      y += 5;
    }
    if (opts.meta && opts.meta.length) {
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      opts.meta.forEach(line => { doc.text(line, margin, y); y += 4.4; });
    }
    y += 3;

    if (opts.summary && opts.summary.length) {
      const boxW = contentW / opts.summary.length;
      opts.summary.forEach((item, idx) => {
        const x = margin + idx * boxW;
        doc.setFillColor(244, 247, 250);
        doc.roundedRect(x, y, boxW - 2, 15, 2, 2, 'F');
        doc.setFontSize(7);
        doc.setTextColor(100, 116, 139);
        doc.text(String(item.label).toUpperCase(), x + 3, y + 5);
        doc.setFontSize(10.5);
        doc.setTextColor(11, 31, 58);
        doc.setFont('helvetica', 'bold');
        doc.text(String(item.value), x + 3, y + 11.5);
        doc.setFont('helvetica', 'normal');
      });
      y += 21;
    }

    const cols = opts.columns || [];
    if (cols.length && opts.rows.length) {
      const totalWeight = cols.reduce((s, c) => s + (c.weight || 1), 0);
      const widths = cols.map(c => ((c.weight || 1) / totalWeight) * contentW);
      const rowH = 7;
      const drawTableHead = () => {
        doc.setFillColor(11, 31, 58);
        doc.rect(margin, y, contentW, rowH, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFontSize(7.5);
        doc.setFont('helvetica', 'bold');
        let x = margin;
        cols.forEach((c, idx) => {
          const align = c.align === 'right' ? 'right' : 'left';
          doc.text(String(c.label), align === 'right' ? x + widths[idx] - 2 : x + 2, y + 4.8, { align, maxWidth: widths[idx] - 4 });
          x += widths[idx];
        });
        y += rowH;
      };
      drawTableHead();
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.6);
      opts.rows.forEach((row, i) => {
        if (y + rowH > pageH - 16) {
          drawFooter();
          doc.addPage();
          drawHeader();
          drawTableHead();
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.6);
        }
        if (i % 2 === 1) { doc.setFillColor(248, 250, 252); doc.rect(margin, y, contentW, rowH, 'F'); }
        let x = margin;
        const align = c => (c.align === 'right' ? 'right' : 'left');
        cols.forEach((c, idx) => {
          const value = typeof c.value === 'function' ? c.value(row) : getPath(row, c.key);
          doc.setTextColor(40, 52, 68);
          const text = String(value === null || value === undefined ? '' : value);
          doc.text(text, align(c) === 'right' ? x + widths[idx] - 2 : x + 2, y + 4.8, { align: align(c), maxWidth: widths[idx] - 4 });
          x += widths[idx];
        });
        doc.setDrawColor(232, 238, 245);
        doc.line(margin, y + rowH, margin + contentW, y + rowH);
        y += rowH;
      });
    } else if (cols.length) {
      doc.setFontSize(9);
      doc.setTextColor(110, 125, 142);
      doc.text('No records found for the selected filters.', margin, y + 6);
    }

    drawFooter();
    doc.save(opts.filename || 'ocson-report.pdf');
  }

  /* ----------------------------------------------------------------- Print */
  function printHTML(html, title) {
    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow.document;
    doc.open();
    doc.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHTML(title || 'Print')}</title>
      <style>
        *{box-sizing:border-box}
        body{font-family:"Segoe UI",Arial,sans-serif;font-size:12px;color:#111;padding:20px;max-width:800px;margin:0 auto}
        h1{font-size:18px;margin:0 0 4px} h2{font-size:15px} h3{font-size:13px}
        table{width:100%;border-collapse:collapse;margin-top:10px}
        th,td{padding:5px 6px;border-bottom:1px solid #ddd;text-align:left;font-size:11px}
        th{background:#f2f5f8;font-size:10px;text-transform:uppercase;letter-spacing:.04em}
        .num{text-align:right} .muted{color:#666}
        .receipt{width:300px;margin:0 auto;font-family:Consolas,monospace;font-size:11px}
        .receipt h2{text-align:center} .receipt .r-muted{text-align:center;color:#555;font-size:9px}
        .receipt hr{border-top:1px dashed #999;border-bottom:0;margin:7px 0}
        .receipt .r-right{text-align:right} .receipt .r-total{font-weight:bold;font-size:13px}
        .receipt .r-lines td{border:0;padding:1px 0}
        .receipt .rfoot{text-align:center;color:#555;font-size:9px;margin-top:8px}
        @page{margin:14mm}
      </style></head><body>${html}</body></html>`);
    doc.close();
    const win = iframe.contentWindow;
    setTimeout(() => {
      win.focus();
      win.print();
      setTimeout(() => iframe.remove(), 1500);
    }, 250);
  }

  /* ----------------------------------------------------------------- Table */
  function statusBadge(status) {
    const map = {
      active: 'green', completed: 'green', paid: 'green', delivered: 'green', confirmed: 'green', received: 'green', success: 'green', synced: 'green', approved: 'green', present: 'green',
      pending: 'amber', processing: 'amber', partial: 'amber', draft: 'amber', ordered: 'amber', ready: 'blue', ready_for_collection: 'blue', dispatched: 'blue', reserved: 'blue', syncing: 'amber',
      cancelled: 'red', inactive: 'grey', failed: 'red', refunded: 'purple', returned: 'red', out_of_stock: 'red', conflict: 'red', overdue: 'red', rejected: 'red', damaged: 'red', expired: 'red',
      low_stock: 'amber', in_stock: 'green', unpaid: 'red', walk_in: 'grey', admin: 'purple', manager: 'blue', sales: 'green', storekeeper: 'cyan', online: 'green', offline: 'red'
    };
    const label = String(status || '—').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    return `<span class="badge ${map[status] || 'grey'}">${escapeHTML(label)}</span>`;
  }

  function stockState(product) {
    const qty = Number(product.stock || 0);
    const min = Number(product.minStock || 0);
    if (qty <= 0) return { key: 'out', label: 'Out of stock', cls: 'red' };
    if (qty <= min) return { key: 'low', label: 'Low stock', cls: 'amber' };
    return { key: 'ok', label: 'In stock', cls: 'green' };
  }

  function pager(meta) {
    if (!meta || meta.pages <= 1) return '';
    const buttons = [];
    const push = (p, label, disabled, active) => buttons.push(
      `<button data-page="${p}" ${disabled ? 'disabled' : ''} class="${active ? 'active' : ''}">${label}</button>`
    );
    push(meta.page - 1, '‹', meta.page <= 1, false);
    const start = Math.max(1, meta.page - 2);
    const end = Math.min(meta.pages, start + 4);
    if (start > 1) { push(1, '1', false, meta.page === 1); if (start > 2) buttons.push('<span class="muted" style="padding:0 3px">…</span>'); }
    for (let p = start; p <= end; p++) push(p, String(p), false, p === meta.page);
    if (end < meta.pages) { if (end < meta.pages - 1) buttons.push('<span class="muted" style="padding:0 3px">…</span>'); push(meta.pages, String(meta.pages), false, meta.page === meta.pages); }
    push(meta.page + 1, '›', meta.page >= meta.pages, false);
    return `<div class="pagination">${buttons.join('')}</div>`;
  }

  function paginate(list, page, perPage) {
    const total = list.length;
    const pages = Math.max(1, Math.ceil(total / perPage));
    const current = Math.min(Math.max(1, page || 1), pages);
    const start = (current - 1) * perPage;
    return { items: list.slice(start, start + perPage), total, pages, page: current, perPage, start };
  }

  function emptyState(icon, title, message, actionHtml) {
    return `<div class="empty-state">
      <div class="empty-icon"><i data-lucide="${icon || 'inbox'}"></i></div>
      <h3>${escapeHTML(title || 'Nothing here yet')}</h3>
      <p>${escapeHTML(message || '')}</p>
      ${actionHtml || ''}
    </div>`;
  }

  function readFile(file, as) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      if (as === 'dataURL') reader.readAsDataURL(file);
      else reader.readAsText(file);
    });
  }

  function compressImage(file, maxSize, quality) {
    return new Promise((resolve, reject) => {
      readFile(file, 'dataURL').then(dataUrl => {
        const img = new Image();
        img.onload = () => {
          const limit = maxSize || 420;
          let { width, height } = img;
          if (width > limit || height > limit) {
            const ratio = Math.min(limit / width, limit / height);
            width = Math.round(width * ratio); height = Math.round(height * ratio);
          }
          const canvas = document.createElement('canvas');
          canvas.width = width; canvas.height = height;
          canvas.getContext('2d').drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', quality || 0.82));
        };
        img.onerror = reject;
        img.src = dataUrl;
      }).catch(reject);
    });
  }

  /* Public API */
  window.Utils = {
    uid, idempotencyKey, toDate, nowISO, todayISO, dateKey, pad,
    startOfDay, endOfDay, startOfWeek, startOfMonth, startOfYear, addDays,
    formatDate, formatDateTime, formatTime, relativeTime, isToday, rangePreset,
    num, money, pct, round2, escapeHTML, debounce, groupBy, sumBy, uniqueBy, sortBy,
    initials, formatBytes, safeJSON, sleep, copyText, downloadBlob, downloadText,
    isEmail, isPhone, isPositiveNumber, validate, showFieldErrors, formToObject,
    icons, toast, modal, confirmAction,
    toCSV, exportCSV, exportExcel, parseCSV, exportPDF, printHTML, getPath,
    statusBadge, stockState, pager, paginate, emptyState, readFile, compressImage,
    DEFAULT_CURRENCY
  };
})();
