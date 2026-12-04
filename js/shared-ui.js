/* ==========================================================================
   Ocson Store Inc — Shared module UI helpers
   ========================================================================== */
(function () {
  'use strict';

  const UI = {};

  UI.header = function (title, subtitle, actionsHtml) {
    return `<div class="section-head">
      <div><h3>${Utils.escapeHTML(title)}</h3>${subtitle ? `<p>${Utils.escapeHTML(subtitle)}</p>` : ''}</div>
      ${actionsHtml ? `<div class="page-actions">${actionsHtml}</div>` : ''}
    </div>`;
  };

  UI.searchToolbar = function (options) {
    const opts = Object.assign({ search: true, placeholder: 'Search…', searchId: 'search-input', filters: [], extra: '', right: '' }, options || {});
    return `<div class="toolbar">
      ${opts.search ? `<div class="search-box"><i data-lucide="search"></i><input type="search" id="${opts.searchId}" placeholder="${Utils.escapeHTML(opts.placeholder)}" autocomplete="off" /></div>` : ''}
      ${(opts.filters || []).map(f => `
        <select class="filter-select" id="${f.id}" aria-label="${Utils.escapeHTML(f.label || f.id)}">
          <option value="">${Utils.escapeHTML(f.placeholder || f.label || 'All')}</option>
          ${(f.options || []).map(o => `<option value="${Utils.escapeHTML(o.value)}">${Utils.escapeHTML(o.label)}</option>`).join('')}
        </select>`).join('')}
      ${opts.extra || ''}
      <div class="spacer"></div>
      ${opts.right || ''}
    </div>`;
  };

  UI.selectOptions = function (values, selected, placeholder) {
    const list = (values || []).map(v => typeof v === 'string' ? { value: v, label: v } : v);
    return `${placeholder !== undefined ? `<option value="">${Utils.escapeHTML(placeholder)}</option>` : ''}
      ${list.map(v => `<option value="${Utils.escapeHTML(v.value)}" ${String(v.value) === String(selected) ? 'selected' : ''}>${Utils.escapeHTML(v.label)}</option>`).join('')}`;
  };

  UI.badge = function (text, color) {
    return `<span class="badge ${color || ''}">${Utils.escapeHTML(text)}</span>`;
  };

  UI.avatar = function (name, cls) {
    return `<span class="${cls || 'thumb-fallback'}" style="font-weight:700;color:#fff;background:linear-gradient(150deg,#1e4877,#0b1f3a)">${Utils.escapeHTML(Utils.initials(name))}</span>`;
  };

  UI.productImg = function (product) {
    if (product && product.image) return `<img class="thumb" src="${Utils.escapeHTML(product.image)}" alt="" />`;
    return `<span class="thumb-fallback"><i data-lucide="package"></i></span>`;
  };

  UI.table = function (options) {
    const cols = options.columns || [];
    const rows = options.rows || [];
    if (!rows.length) {
      return `<div class="table-empty">${Utils.emptyState(options.emptyIcon || 'inbox', options.emptyTitle || 'No records found',
        options.emptyMessage || 'Try adjusting your search or add a new record.',
        options.emptyAction || '')}</div>`;
    }
    return `<div class="table-wrap">
      <table class="data-table">
        <thead><tr>
          ${options.selectable ? '<th class="check-col"><input type="checkbox" id="select-all-rows" /></th>' : ''}
          ${cols.map(c => `<th class="${c.align === 'right' ? 'num' : ''} ${c.sortable ? 'sortable' : ''}" ${c.sortable ? `data-sort="${c.key}"` : ''} ${c.width ? `style="width:${c.width}"` : ''}>${Utils.escapeHTML(c.label)}${c.sortable && options.sortKey === c.key ? `<span class="sort-mark">${options.sortDir === 'asc' ? '▲' : '▼'}</span>` : ''}</th>`).join('')}
        </tr></thead>
        <tbody>
          ${rows.map(row => `<tr data-id="${Utils.escapeHTML(row.id || '')}" ${options.rowClass ? `class="${options.rowClass(row)}"` : ''}>
            ${options.selectable ? `<td class="check-col"><input type="checkbox" class="row-check" value="${Utils.escapeHTML(row.id || '')}" /></td>` : ''}
            ${cols.map(c => `<td class="${c.align === 'right' ? 'num' : ''} ${c.className || ''}">${c.render ? c.render(row) : Utils.escapeHTML(Utils.getPath(row, c.key))}</td>`).join('')}
          </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
  };

  UI.pagination = function (total, page, perPage) {
    const size = Math.max(1, Number(perPage) || 10);
    const pages = Math.max(1, Math.ceil(total / size));
    const current = Math.min(Math.max(1, Number(page) || 1), pages);
    const start = (current - 1) * size;
    const meta = { total, pages, page: current, perPage: size, start };
    return `<div class="table-foot">
      <span class="count">Showing ${total ? (start + 1) : 0}–${Math.min(start + size, total)} of ${total}</span>
      ${Utils.pager(meta)}
    </div>`;
  };

  UI.bindPagination = function (container, handler) {
    container.querySelectorAll('.pagination button[data-page]').forEach(btn => {
      btn.addEventListener('click', () => handler(Number(btn.dataset.page)));
    });
  };

  UI.bindSort = function (container, state, rerender) {
    container.querySelectorAll('th.sortable').forEach(th => {
      th.addEventListener('click', () => {
        const key = th.dataset.sort;
        if (state.sortKey === key) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        else { state.sortKey = key; state.sortDir = 'asc'; }
        rerender();
      });
    });
  };

  UI.field = function (field, value) {
    const f = Object.assign({ type: 'text' }, field || {});
    const id = 'f-' + f.name;
    const val = value !== undefined && value !== null ? value : (f.value !== undefined ? f.value : '');
    const spanClass = f.span === 2 ? 'span-2' : f.span === 3 ? 'span-3' : '';
    if (f.type === 'hidden') return `<input type="hidden" name="${f.name}" id="${id}" value="${Utils.escapeHTML(val)}" />`;
    if (f.type === 'custom') return `<div class="field ${spanClass}">${f.html || ''}</div>`;
    if (f.type === 'checkbox') {
      return `<div class="field ${spanClass}">
        <label class="switch">
          <input type="checkbox" name="${f.name}" id="${id}" ${val ? 'checked' : ''} ${f.disabled ? 'disabled' : ''} />
          <span class="track"></span><span class="switch-text">${Utils.escapeHTML(f.label)}</span>
        </label>
        ${f.hint ? `<span class="hint">${Utils.escapeHTML(f.hint)}</span>` : ''}
      </div>`;
    }
    let input = '';
    if (f.type === 'select') {
      const options = typeof f.options === 'function' ? f.options() : f.options;
      input = `<select name="${f.name}" id="${id}" ${f.required ? 'required' : ''} ${f.disabled ? 'disabled' : ''}>${UI.selectOptions(options || [], val, f.placeholder || (f.required ? 'Select…' : '—'))}</select>`;
    } else if (f.type === 'textarea') {
      input = `<textarea name="${f.name}" id="${id}" rows="${f.rows || 3}" placeholder="${Utils.escapeHTML(f.placeholder || '')}" ${f.required ? 'required' : ''} ${f.disabled ? 'disabled' : ''}>${Utils.escapeHTML(val)}</textarea>`;
    } else {
      const type = f.type;
      const step = f.step ? `step="${f.step}"` : (type === 'number' ? 'step="any"' : '');
      input = `<input type="${type}" name="${f.name}" id="${id}" value="${Utils.escapeHTML(val)}"
        ${f.required ? 'required' : ''} ${f.readonly ? 'readonly' : ''} ${f.disabled ? 'disabled' : ''}
        ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''}
        ${f.placeholder ? `placeholder="${Utils.escapeHTML(f.placeholder)}"` : ''} ${step}
        ${f.autocomplete ? `autocomplete="${f.autocomplete}"` : 'autocomplete="off"'} />`;
    }
    return `<label class="field ${spanClass}">
      <span>${Utils.escapeHTML(f.label || f.name)}${f.required ? ' <em style="color:var(--red-600);font-style:normal">*</em>' : ''}</span>
      ${input}
      ${f.hint ? `<span class="hint">${f.hint}</span>` : ''}
    </label>`;
  };

  UI.formHTML = function (fields, values) {
    const vals = values || {};
    let html = '';
    let grid = [];
    fields.forEach(field => {
      if (field.type === 'section') {
        if (grid.length) { html += `<div class="form-grid">${grid.join('')}</div>`; grid = []; }
        html += `<div class="form-section"><h4>${Utils.escapeHTML(field.label)}</h4></div>`;
        return;
      }
      const rendered = UI.field(field, vals[field.name]);
      if (field.span === 2 && grid.length) { html += `<div class="form-grid">${grid.join('')}</div>`; grid = []; }
      grid.push(rendered);
      if (field.span === 2) { html += `<div class="form-grid">${grid.join('')}</div>`; grid = []; }
    });
    if (grid.length) html += `<div class="form-grid">${grid.join('')}</div>`;
    return html;
  };

  UI.openForm = function (options) {
    const opts = Object.assign({
      title: 'New record', subtitle: '', fields: [], values: {}, size: '',
      submitText: 'Save', cancelText: 'Cancel', onSubmit: null, footerExtra: ''
    }, options || {});
    const formId = 'form-' + Utils.uid();
    const body = `<form id="${formId}" novalidate>${opts.footerExtra ? '' : ''}${UI.formHTML(opts.fields, opts.values)}<p class="error-text hidden" data-form-error></p></form>`;
    const footer = `<button class="btn btn-ghost" data-modal-close>${Utils.escapeHTML(opts.cancelText)}</button>
      ${opts.footerExtra}
      <button class="btn btn-primary" type="submit" form="${formId}" id="submit-btn"><i data-lucide="check"></i> ${Utils.escapeHTML(opts.submitText)}</button>`;

    const instance = Utils.modal({
      title: opts.title, subtitle: opts.subtitle, body, footer, size: opts.size, closeOnBackdrop: false,
      onMount(el, close) {
        const form = el.querySelector('#' + formId);
        const errEl = el.querySelector('[data-form-error]');
        const submit = el.querySelector('#submit-btn');
        const focusable = form.querySelector('input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])');
        if (focusable) setTimeout(() => focusable.focus(), 60);
        form.addEventListener('submit', async e => {
          e.preventDefault();
          errEl.classList.add('hidden');
          const data = Utils.formToObject(form);
          const missing = opts.fields.filter(f => f.required && f.type !== 'section' && f.type !== 'custom' &&
            (data[f.name] === undefined || String(data[f.name]).trim() === ''));
          if (missing.length) {
            Utils.showFieldErrors(form, Object.fromEntries(missing.map(f => [f.name, 'This field is required.'])));
            errEl.textContent = 'Please complete the required fields.';
            errEl.classList.remove('hidden');
            return;
          }
          submit.disabled = true;
          const old = submit.innerHTML;
          submit.innerHTML = '<span class="spinner"></span> Saving…';
          try {
            await opts.onSubmit(data, { close, form, el });
          } catch (err) {
            console.error(err);
            errEl.textContent = err.message || 'Could not save this record.';
            errEl.classList.remove('hidden');
            Utils.toast('error', 'Save failed', err.message || String(err));
          } finally {
            submit.disabled = false;
            submit.innerHTML = old;
            Utils.icons(submit);
          }
        });
        if (typeof opts.onMount === 'function') opts.onMount(el, close, form);
      }
    });
    return instance;
  };

  UI.detailModal = function (title, subtitle, bodyHTML, actionsHtml, size) {
    return Utils.modal({
      title, subtitle, body: bodyHTML, size: size || '',
      footer: `<button class="btn btn-outline" data-modal-close>Close</button>${actionsHtml || ''}`
    });
  };

  UI.confirmDelete = function (options) {
    const opts = Object.assign({
      title: 'Deactivate this record?', message: 'Historical transactions will be preserved.',
      confirmText: 'Deactivate', danger: true, onConfirm: null
    }, options || {});
    return Utils.confirmAction(opts).then(async ok => {
      if (!ok) return false;
      try {
        await opts.onConfirm();
        Utils.toast('success', opts.successTitle || 'Record updated', opts.successMessage || 'The record has been deactivated safely.');
        return true;
      } catch (err) {
        Utils.toast('error', 'Action failed', err.message || String(err));
        return false;
      }
    });
  };

  UI.emptyPanel = function (icon, title, message, action) {
    return `<div class="panel">${Utils.emptyState(icon, title, message, action)}</div>`;
  };

  UI.dateRangeInputs = function (prefix, from, to) {
    return `<input type="date" class="filter-date" id="${prefix}-from" value="${from ? Utils.dateKey(from) : ''}" aria-label="From date" />
      <span class="toolbar-label">to</span>
      <input type="date" class="filter-date" id="${prefix}-to" value="${to ? Utils.dateKey(to) : ''}" aria-label="To date" />`;
  };

  UI.exportMenu = function () {
    return `<div class="btn-group" id="export-group">
      <button class="btn" data-export="csv"><i data-lucide="file-down"></i> CSV</button>
      <button class="btn" data-export="excel"><i data-lucide="file-spreadsheet"></i> Excel</button>
      <button class="btn" data-export="pdf"><i data-lucide="file-text"></i> PDF</button>
      <button class="btn" data-export="print"><i data-lucide="printer"></i> Print</button>
    </div>`;
  };

  UI.bindExport = function (container, handlers) {
    container.querySelectorAll('[data-export]').forEach(btn => {
      btn.addEventListener('click', () => {
        const type = btn.dataset.export;
        const fn = handlers[type];
        if (fn) fn();
      });
    });
  };

  UI.exportRows = function (type, options) {
    const opts = Object.assign({ rows: [], columns: [], filename: 'ocson-export', title: 'Ocson Store Report', subtitle: '', meta: [] }, options || {});
    if (type === 'csv') return Utils.exportCSV(opts.rows, opts.filename + '.csv', opts.columns);
    if (type === 'excel') return Utils.exportExcel(opts.rows, opts.filename + '.xlsx', opts.columns, opts.sheetName || opts.title);
    if (type === 'pdf') {
      return Utils.exportPDF({
        title: opts.title, subtitle: opts.subtitle, meta: opts.meta, filename: opts.filename + '.pdf',
        columns: opts.columns.map(c => ({ key: c.key, label: c.label, weight: c.weight || (c.align === 'right' ? .8 : 1.4), align: c.align, value: c.value })),
        rows: opts.rows
      });
    }
    if (type === 'print') {
      const head = opts.columns.map(c => `<th class="${c.align === 'right' ? 'num' : ''}">${Utils.escapeHTML(c.label)}</th>`).join('');
      const rows = opts.rows.map(row => `<tr>${opts.columns.map(c => `<td class="${c.align === 'right' ? 'num' : ''}">${Utils.escapeHTML(typeof c.value === 'function' ? c.value(row) : Utils.getPath(row, c.key))}</td>`).join('')}</tr>`).join('');
      Utils.printHTML(`<h1>${Utils.escapeHTML(opts.title)}</h1><p class="muted">${Utils.escapeHTML(opts.subtitle || '')}</p><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`, opts.title);
    }
  };

  UI.kpi = function (options) {
    const o = Object.assign({ label: '', value: '', icon: 'activity', tone: '', meta: '', spark: '' }, options || {});
    return `<div class="kpi-card">
      <div class="kpi-top"><span class="kpi-label">${Utils.escapeHTML(o.label)}</span><span class="kpi-icon ${o.tone}"><i data-lucide="${o.icon}"></i></span></div>
      <div class="kpi-value">${o.value}</div>
      ${o.meta ? `<div class="kpi-meta">${o.meta}</div>` : ''}
    </div>`;
  };

  UI.chartCard = function (options) {
    const o = Object.assign({ id: '', title: '', subtitle: '', span: 1, tall: false, actions: '', legend: '' }, options || {});
    return `<div class="chart-card ${o.span === 2 ? 'span-2' : o.span === 3 ? 'span-3' : ''}">
      <div class="chart-head">
        <div><h3>${Utils.escapeHTML(o.title)}</h3>${o.subtitle ? `<p>${Utils.escapeHTML(o.subtitle)}</p>` : ''}</div>
        ${o.actions || o.legend ? `<div class="chart-legend">${o.actions || o.legend}</div>` : ''}
      </div>
      <div class="chart-body ${o.tall ? 'tall' : ''}"><canvas id="${o.id}"></canvas></div>
    </div>`;
  };

  UI.chart = function (id, config) {
    const canvas = document.getElementById(id);
    if (!canvas || !window.Chart) return null;
    const theme = document.documentElement.getAttribute('data-theme');
    const grid = theme === 'dark' ? '#1a2b42' : '#edf1f6';
    const text = theme === 'dark' ? '#93a7bf' : '#64748b';
    const defaults = {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false, labels: { color: text, boxWidth: 10, font: { size: 10 } } },
        tooltip: {
          backgroundColor: theme === 'dark' ? '#0b1f3a' : '#0b1f3a',
          titleFont: { size: 11 }, bodyFont: { size: 11 }, padding: 9, cornerRadius: 7
        }
      },
      scales: config.type === 'doughnut' || config.type === 'pie' ? undefined : {
        x: { grid: { display: false }, ticks: { color: text, font: { size: 9 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 8 } },
        y: { beginAtZero: true, grid: { color: grid }, border: { display: false }, ticks: { color: text, font: { size: 9 }, maxTicksLimit: 6 } }
      }
    };
    const chart = new Chart(canvas, {
      type: config.type || 'line',
      data: config.data,
      options: Object.assign(defaults, config.options || {})
    });
    if (window.App && App.registerChart) App.registerChart(chart);
    return chart;
  };

  UI.setButtonLoading = function (button, loading, label) {
    if (!button) return;
    if (loading) {
      button.dataset.original = button.innerHTML;
      button.disabled = true;
      button.innerHTML = `<span class="spinner"></span> ${Utils.escapeHTML(label || 'Working…')}`;
    } else {
      button.disabled = false;
      if (button.dataset.original) button.innerHTML = button.dataset.original;
    }
  };

  UI.money = function (value) { return Utils.money(value); };

  UI.stockBar = function (product) {
    const qty = Number(product.stock) || 0;
    const max = Math.max(Number(product.maxStock) || 0, Number(product.minStock) || 0, qty, 1);
    const percent = Math.min(100, Math.round((qty / max) * 100));
    const state = Utils.stockState(product);
    return `<div style="min-width:90px">
      <div class="stock-pill"><span class="dot ${state.cls === 'green' ? 'online' : state.cls === 'amber' ? 'syncing' : 'offline'}"></span>${qty} units</div>
      <div class="progress ${state.cls === 'amber' ? 'warn' : state.cls === 'red' ? 'danger' : ''}" style="margin-top:4px"><span style="width:${percent}%"></span></div>
    </div>`;
  };

  UI.searchBind = function (input, callback) {
    if (!input) return;
    input.addEventListener('input', Utils.debounce(() => callback(input.value), 220));
  };

  window.UI = UI;
})();
