/* ==========================================================================
   Ocson Store Inc — Inventory & stock management
   All stock changes flow through a recorded, auditable movement.
   ========================================================================== */
(function () {
  'use strict';

  const state = {
    tab: 'stock', search: '', category: '', stockFilter: '', page: 1, perPage: 15,
    moveSearch: '', moveType: '', moveFrom: '', moveTo: '', movePage: 1, movePerPage: 15
  };
  let categories = [];

  const POSITIVE_TYPES = ['addition', 'purchase', 'customer_return', 'opening'];
  const NEGATIVE_TYPES = ['deduction', 'damaged', 'expired', 'supplier_return', 'sale'];

  function canManage() { return Auth.can('inventory.manage'); }

  async function render(view, params) {
    categories = await DB.db.categories.filter(c => !c.deleted).toArray();
    state.tab = params.tab || 'stock';
    state.search = params.q || '';
    const focusProduct = params.product || '';

    view.innerHTML = `
      <div class="page-intro">
        <div class="section-head">
          <div><h2>Inventory control</h2><p>Real-time stock levels, valuation and full movement history. Negative stock is blocked for ordinary operations.</p></div>
          <div class="page-actions">
            <button class="btn btn-outline" id="reconcile-stock"><i data-lucide="scale"></i> Reconcile</button>
            ${canManage() ? `<button class="btn btn-primary" id="new-adjustment"><i data-lucide="sliders-horizontal"></i> Stock adjustment</button>` : ''}
          </div>
        </div>
      </div>
      <div class="kpi-grid" id="inv-kpis"></div>
      <div class="tabs" id="inv-tabs">
        <button data-tab="stock" class="${state.tab === 'stock' ? 'active' : ''}"><i data-lucide="boxes" style="width:14px;height:14px"></i> Stock levels</button>
        <button data-tab="movements" class="${state.tab === 'movements' ? 'active' : ''}"><i data-lucide="arrow-left-right" style="width:14px;height:14px"></i> Movement history</button>
        <button data-tab="alerts" class="${state.tab === 'alerts' ? 'active' : ''}"><i data-lucide="alert-triangle" style="width:14px;height:14px"></i> Replenishment alerts</button>
      </div>
      <section id="tab-stock" class="${state.tab === 'stock' ? '' : 'hidden'}">
        ${UI.searchToolbar({
          placeholder: 'Search product, SKU, barcode…',
          filters: [
            { id: 'inv-category', label: 'Category', placeholder: 'All categories' },
            { id: 'inv-stock', label: 'Stock status', placeholder: 'All stock levels', options: [
              { value: 'low', label: 'Low stock' }, { value: 'out', label: 'Out of stock' }, { value: 'ok', label: 'Healthy stock' }
            ] }
          ],
          right: UI.exportMenu()
        })}
        <div class="panel"><div id="inv-table"></div><div id="inv-pager"></div></div>
      </section>
      <section id="tab-movements" class="${state.tab === 'movements' ? '' : 'hidden'}">
        ${UI.searchToolbar({
          placeholder: 'Search product, reference, user…',
          searchId: 'move-search',
          filters: [
            { id: 'move-type', label: 'Movement type', placeholder: 'All movement types',
              options: Object.entries(DB.MOVEMENT_LABELS).map(([value, label]) => ({ value, label })) }
          ],
          extra: `<input type="date" class="filter-date" id="move-from" aria-label="From" />
                  <span class="toolbar-label">to</span>
                  <input type="date" class="filter-date" id="move-to" aria-label="To" />`,
          right: `<button class="btn btn-outline btn-sm" id="move-export"><i data-lucide="file-down"></i> Export movements</button>`
        })}
        <div class="panel"><div id="move-table"></div><div id="move-pager"></div></div>
      </section>
      <section id="tab-alerts" class="${state.tab === 'alerts' ? '' : 'hidden'}">
        <div class="panel"><div id="alert-list"></div></div>
      </section>`;

    document.getElementById('inv-category').innerHTML = UI.selectOptions(categories.map(c => ({ value: c.id, label: c.name })), '', 'All categories');
    document.getElementById('move-from').value = state.moveFrom;
    document.getElementById('move-to').value = state.moveTo;
    document.getElementById('search-input').value = state.search;
    document.getElementById('move-search').value = state.moveSearch;
    Utils.icons(view);

    bind(view);
    await refreshAll();
    if (focusProduct) {
      if (canManage()) setTimeout(() => openAdjustment(focusProduct), 250);
      else setTimeout(() => showMovementsFor(focusProduct), 250);
    }
  }

  async function refreshAll() {
    await Promise.all([refreshStock(), refreshMovements(), refreshAlerts()]);
  }

  async function computeKpis() {
    const products = await DB.db.products.filter(p => !p.deleted).toArray();
    const qty = products.reduce((s, p) => s + (Number(p.stock) || 0), 0);
    const cost = products.reduce((s, p) => s + (Number(p.stock) || 0) * (Number(p.costPrice) || 0), 0);
    const retail = products.reduce((s, p) => s + (Number(p.stock) || 0) * (Number(p.sellingPrice) || 0), 0);
    const low = products.filter(p => Number(p.stock) > 0 && Number(p.stock) <= Number(p.minStock || 0)).length;
    const out = products.filter(p => Number(p.stock) <= 0).length;
    return { products, qty, cost, retail, low, out };
  }

  async function refreshStock() {
    const k = await computeKpis();
    const kpiEl = document.getElementById('inv-kpis');
    if (kpiEl) {
      kpiEl.innerHTML = [
        UI.kpi({ label: 'Units in stock', value: Utils.num(k.qty), icon: 'boxes', meta: `${k.products.length} active products` }),
        UI.kpi({ label: 'Stock value (cost)', value: Utils.money(k.cost, null, { compact: true }), icon: 'wallet', tone: 'navy', meta: `Retail value ${Utils.money(k.retail, null, { compact: true })}` }),
        UI.kpi({ label: 'Low stock', value: Utils.num(k.low), icon: 'trending-down', tone: 'amber', meta: 'At or below minimum' }),
        UI.kpi({ label: 'Out of stock', value: Utils.num(k.out), icon: 'package-x', tone: 'red', meta: 'Unavailable for sale' })
      ].join('');
      Utils.icons(kpiEl);
    }

    const q = state.search.trim().toLowerCase();
    let rows = k.products.filter(p => {
      if (state.category && p.categoryId !== state.category) return false;
      if (state.stockFilter === 'low' && !(Number(p.stock) > 0 && Number(p.stock) <= Number(p.minStock || 0))) return false;
      if (state.stockFilter === 'out' && Number(p.stock) > 0) return false;
      if (state.stockFilter === 'ok' && Number(p.stock) <= Number(p.minStock || 0)) return false;
      if (q && ![p.name, p.sku, p.barcode, p.categoryName].join(' ').toLowerCase().includes(q)) return false;
      return true;
    });
    rows = Utils.sortBy(rows, p => Number(p.stock), 'asc');
    const page = Utils.paginate(rows, state.page, state.perPage);
    state.page = page.page;

    const tableEl = document.getElementById('inv-table');
    if (!tableEl) return;
    tableEl.innerHTML = UI.table({
      columns: [
        { key: 'name', label: 'Product', render: p => `<div class="cell-main">${UI.productImg(p)}<div><strong>${Utils.escapeHTML(p.name)}</strong><small>${Utils.escapeHTML(p.sku || 'No SKU')} · ${Utils.escapeHTML(p.categoryName || 'Uncategorised')}</small></div></div>` },
        { key: 'stock', label: 'On hand', align: 'right', render: p => `<strong>${Utils.num(p.stock)}</strong>` },
        { key: 'minStock', label: 'Min / max', align: 'right', render: p => `${Utils.num(p.minStock)} / ${Utils.num(p.maxStock)}` },
        { key: 'value', label: 'Stock value', align: 'right', render: p => Utils.money((Number(p.stock) || 0) * (Number(p.costPrice) || 0)) },
        { key: 'status', label: 'Status', render: p => { const s = Utils.stockState(p); return `<span class="badge ${s.cls}">${s.label}</span>`; } },
        {
          key: 'actions', label: '', align: 'right', render: p => `<div class="row-actions">
            <button class="icon-btn sm" data-history="${p.id}" title="Movement history"><i data-lucide="history"></i></button>
            ${canManage() ? `<button class="icon-btn sm" data-adjust="${p.id}" title="Adjust stock"><i data-lucide="sliders-horizontal"></i></button>` : ''}
          </div>`
        }
      ],
      rows: page.items,
      emptyIcon: 'boxes', emptyTitle: 'No stock records found', emptyMessage: 'Adjust filters or add products first.'
    });
    document.getElementById('inv-pager').innerHTML = UI.pagination(page.total, page.page, state.perPage);
    Utils.icons(tableEl);
    Utils.icons(document.getElementById('inv-pager'));
    tableEl.querySelectorAll('[data-adjust]').forEach(b => b.addEventListener('click', () => openAdjustment(b.dataset.adjust)));
    tableEl.querySelectorAll('[data-history]').forEach(b => b.addEventListener('click', () => { state.tab = 'movements'; state.moveSearch = ''; showMovementsFor(b.dataset.history); }));
    UI.bindPagination(document.getElementById('inv-pager'), p => { state.page = p; refreshStock(); });
  }

  async function refreshMovements() {
    const all = await DB.db.stock_movements.toArray();
    const q = state.moveSearch.trim().toLowerCase();
    let rows = all.filter(m => {
      if (state.moveType && m.type !== state.moveType) return false;
      if (state.moveFrom && new Date(m.date) < new Date(state.moveFrom + 'T00:00:00')) return false;
      if (state.moveTo && new Date(m.date) > new Date(state.moveTo + 'T23:59:59')) return false;
      if (q && ![m.productName, m.reference, m.reason, m.userName, m.type].join(' ').toLowerCase().includes(q)) return false;
      return true;
    });
    rows = Utils.sortBy(rows, 'date', 'desc');
    const page = Utils.paginate(rows, state.movePage, state.movePerPage);
    state.movePage = page.page;
    const tableEl = document.getElementById('move-table');
    if (!tableEl) return;
    tableEl.innerHTML = UI.table({
      columns: [
        { key: 'date', label: 'Date', render: m => `<span class="nowrap">${Utils.formatDateTime(m.date)}</span>` },
        { key: 'productName', label: 'Product', render: m => `<strong>${Utils.escapeHTML(m.productName)}</strong><div class="tiny muted">${Utils.escapeHTML(m.sku || '')}</div>` },
        { key: 'type', label: 'Type', render: m => `<span class="badge ${POSITIVE_TYPES.includes(m.type) ? 'green' : m.type === 'sale' ? 'blue' : 'amber'}">${Utils.escapeHTML(String(m.type).replace(/_/g, ' '))}</span>` },
        { key: 'change', label: 'Change', align: 'right', render: m => m.quantityAdded > 0 ? `<span class="text-green">+${Utils.num(m.quantityAdded)}</span>` : `<span class="text-red">−${Utils.num(m.quantityRemoved)}</span>` },
        { key: 'stock', label: 'Stock', align: 'right', render: m => `${Utils.num(m.previousStock)} → <strong>${Utils.num(m.newStock)}</strong>` },
        { key: 'reference', label: 'Reference', render: m => `<span class="mono tiny">${Utils.escapeHTML(m.reference || '—')}</span>` },
        { key: 'userName', label: 'User', render: m => Utils.escapeHTML(m.userName || '—') }
      ],
      rows: page.items,
      emptyIcon: 'history', emptyTitle: 'No stock movements', emptyMessage: 'Stock movements appear here as products are sold, received or adjusted.'
    });
    document.getElementById('move-pager').innerHTML = UI.pagination(page.total, page.page, state.movePerPage);
    Utils.icons(tableEl);
    Utils.icons(document.getElementById('move-pager'));
    UI.bindPagination(document.getElementById('move-pager'), p => { state.movePage = p; refreshMovements(); });
  }

  async function refreshAlerts() {
    const products = await DB.db.products.filter(p => !p.deleted && Number(p.stock) <= Number(p.minStock || 0)).toArray();
    products.sort((a, b) => Number(a.stock) - Number(b.stock));
    const el = document.getElementById('alert-list');
    if (!el) return;
    if (!products.length) {
      el.innerHTML = Utils.emptyState('check-circle-2', 'All stock levels are healthy', 'No products are at or below their minimum stock level.');
    } else {
      el.innerHTML = UI.table({
        columns: [
          { key: 'name', label: 'Product', render: p => `<strong>${Utils.escapeHTML(p.name)}</strong><div class="tiny muted">${Utils.escapeHTML(p.sku || '')}</div>` },
          { key: 'stock', label: 'On hand', align: 'right', render: p => `<strong class="${Number(p.stock) <= 0 ? 'text-red' : 'text-amber'}">${Utils.num(p.stock)}</strong>` },
          { key: 'minStock', label: 'Minimum', align: 'right', render: p => Utils.num(p.minStock) },
          { key: 'suggested', label: 'Suggested order', align: 'right', render: p => `<span class="badge blue">${Utils.num(Math.max(0, (Number(p.maxStock) || Number(p.minStock) * 3) - Number(p.stock)))} units</span>` },
          { key: 'supplierName', label: 'Supplier', render: p => Utils.escapeHTML(p.supplierName || '—') },
          { key: 'actions', label: '', align: 'right', render: p => canManage() ? `<button class="btn btn-sm btn-outline" data-restock="${p.id}"><i data-lucide="plus"></i> Add stock</button>` : '' }
        ],
        rows: products
      });
      el.querySelectorAll('[data-restock]').forEach(b => b.addEventListener('click', () => openAdjustment(b.dataset.restock, 'addition')));
    }
    Utils.icons(el);

    const tabBadge = document.querySelector('[data-tab="alerts"]');
    if (tabBadge) tabBadge.innerHTML = `<i data-lucide="alert-triangle" style="width:14px;height:14px"></i> Replenishment alerts <span class="badge ${products.length ? 'amber' : 'green'}" style="margin-left:4px">${products.length}</span>`;
    Utils.icons(tabBadge);
  }

  function showMovementsFor(productId) {
    state.tab = 'movements';
    document.querySelectorAll('#inv-tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === 'movements'));
    document.getElementById('tab-stock').classList.add('hidden');
    document.getElementById('tab-movements').classList.remove('hidden');
    document.getElementById('tab-alerts').classList.add('hidden');
    DB.db.products.get(productId).then(p => {
      state.moveSearch = p ? p.name : '';
      const input = document.getElementById('move-search');
      if (input) input.value = state.moveSearch;
      refreshMovements();
    });
  }

  function bind(view) {
    document.querySelectorAll('#inv-tabs button').forEach(btn => {
      btn.addEventListener('click', () => {
        state.tab = btn.dataset.tab;
        document.querySelectorAll('#inv-tabs button').forEach(b => b.classList.toggle('active', b === btn));
        ['stock', 'movements', 'alerts'].forEach(t => document.getElementById('tab-' + t).classList.toggle('hidden', t !== state.tab));
      });
    });
    UI.searchBind(document.getElementById('search-input'), v => { state.search = v; state.page = 1; refreshStock(); });
    document.getElementById('inv-category')?.addEventListener('change', e => { state.category = e.target.value; state.page = 1; refreshStock(); });
    document.getElementById('inv-stock')?.addEventListener('change', e => { state.stockFilter = e.target.value; state.page = 1; refreshStock(); });
    UI.searchBind(document.getElementById('move-search'), v => { state.moveSearch = v; state.movePage = 1; refreshMovements(); });
    document.getElementById('move-type')?.addEventListener('change', e => { state.moveType = e.target.value; state.movePage = 1; refreshMovements(); });
    document.getElementById('move-from')?.addEventListener('change', e => { state.moveFrom = e.target.value; state.movePage = 1; refreshMovements(); });
    document.getElementById('move-to')?.addEventListener('change', e => { state.moveTo = e.target.value; state.movePage = 1; refreshMovements(); });
    document.getElementById('new-adjustment')?.addEventListener('click', () => openAdjustment());
    document.getElementById('reconcile-stock')?.addEventListener('click', openReconciliation);
    UI.bindExport(document.getElementById('export-group'), {
      csv: () => exportStock('csv'), excel: () => exportStock('excel'), pdf: () => exportStock('pdf'), print: () => exportStock('print')
    });
    document.getElementById('move-export')?.addEventListener('click', exportMovements);
  }

  async function exportStock(type) {
    const products = await DB.db.products.filter(p => !p.deleted).toArray();
    const rows = products.map(p => ({
      name: p.name, sku: p.sku, category: p.categoryName, stock: p.stock,
      minStock: p.minStock, maxStock: p.maxStock, costPrice: p.costPrice,
      stockValue: (Number(p.stock) || 0) * (Number(p.costPrice) || 0),
      retailValue: (Number(p.stock) || 0) * (Number(p.sellingPrice) || 0),
      status: Utils.stockState(p).label, supplier: p.supplierName
    }));
    UI.exportRows(type, {
      rows, filename: 'ocson-inventory-' + Utils.todayISO(), title: 'Inventory Valuation',
      subtitle: `${rows.length} products`,
      meta: [`Total stock value: ${Utils.money(rows.reduce((s, r) => s + r.stockValue, 0))}`, `Generated ${Utils.formatDateTime(new Date())}`],
      columns: [
        { key: 'name', label: 'Product' }, { key: 'sku', label: 'SKU' }, { key: 'category', label: 'Category' },
        { key: 'stock', label: 'Stock', align: 'right' }, { key: 'minStock', label: 'Min', align: 'right' },
        { key: 'costPrice', label: 'Cost', align: 'right' }, { key: 'stockValue', label: 'Value', align: 'right' },
        { key: 'status', label: 'Status' }, { key: 'supplier', label: 'Supplier' }
      ]
    });
  }

  async function exportMovements() {
    const rows = Utils.sortBy(await DB.db.stock_movements.toArray(), 'date', 'desc');
    UI.exportRows('csv', {
      rows, filename: 'ocson-stock-movements-' + Utils.todayISO(),
      columns: [
        { key: 'date', label: 'Date', value: m => Utils.formatDateTime(m.date) },
        { key: 'productName', label: 'Product' }, { key: 'sku', label: 'SKU' }, { key: 'type', label: 'Type' },
        { key: 'quantityAdded', label: 'Added' }, { key: 'quantityRemoved', label: 'Removed' },
        { key: 'previousStock', label: 'Previous' }, { key: 'newStock', label: 'New' },
        { key: 'reference', label: 'Reference' }, { key: 'reason', label: 'Reason' }, { key: 'userName', label: 'User' }
      ]
    });
  }

  async function openAdjustment(productId, presetType) {
    if (!Auth.require('inventory.manage')) return;
    const products = await DB.db.products.filter(p => !p.deleted && p.status === 'active').toArray();
    products.sort((a, b) => a.name.localeCompare(b.name));
    if (!products.length) { Utils.toast('warn', 'No products', 'Add products before adjusting stock.'); return; }
    const selected = productId ? await DB.db.products.get(productId) : products[0];
    const fields = [
      { name: 'productId', label: 'Product', type: 'select', required: true, span: 2,
        options: products.map(p => ({ value: p.id, label: `${p.name} — ${p.stock} in stock` })) },
      { name: 'type', label: 'Movement type', type: 'select', required: true,
        options: [
          { value: 'addition', label: 'Stock addition' }, { value: 'deduction', label: 'Stock deduction' },
          { value: 'adjustment', label: 'Adjustment (+/−)' }, { value: 'damaged', label: 'Damaged stock' },
          { value: 'expired', label: 'Expired stock' }, { value: 'customer_return', label: 'Customer return' },
          { value: 'supplier_return', label: 'Supplier return' }
        ] },
      { name: 'direction', label: 'Direction', type: 'select', options: [{ value: 'add', label: 'Add stock' }, { value: 'remove', label: 'Remove stock' }] },
      { name: 'quantity', label: 'Quantity', type: 'number', min: 1, required: true, step: '1' },
      { name: 'reference', label: 'Reference', placeholder: 'Invoice, GRN, return note…' },
      { name: 'reason', label: 'Reason / note', type: 'textarea', required: true, span: 2, placeholder: 'Explain why this stock is changing.' }
    ];
    const values = {
      productId: selected.id,
      type: presetType || 'addition',
      direction: presetType && NEGATIVE_TYPES.includes(presetType) ? 'remove' : 'add',
      quantity: 1
    };

    UI.openForm({
      title: 'Record stock adjustment',
      subtitle: 'Every movement is timestamped and attributed to your user account.',
      size: 'wide',
      fields, values,
      submitText: 'Post adjustment',
      onMount(el) {
        const typeSel = el.querySelector('[name="type"]');
        const dirSel = el.querySelector('[name="direction"]');
        const qty = el.querySelector('[name="quantity"]');
        const productSel = el.querySelector('[name="productId"]');
        const preview = document.createElement('div');
        preview.className = 'callout info span-2';
        preview.style.margin = '4px 0 12px';
        el.querySelector('form').insertBefore(preview, el.querySelector('.form-grid'));

        function updatePreview() {
          const product = products.find(p => p.id === productSel.value) || selected;
          const quantity = Number(qty.value) || 0;
          const negative = NEGATIVE_TYPES.includes(typeSel.value) || (typeSel.value === 'adjustment' && dirSel.value === 'remove');
          const delta = negative ? -quantity : quantity;
          const next = (Number(product.stock) || 0) + delta;
          preview.innerHTML = `<i data-lucide="calculator"></i><span>Current stock <strong>${Utils.num(product.stock)}</strong> → new stock <strong class="${next < 0 ? 'text-red' : 'text-green'}">${Utils.num(next)}</strong>${next < 0 ? ' · This would create negative stock and will be blocked.' : ''}</span>`;
          Utils.icons(preview);
        }
        typeSel.addEventListener('change', () => {
          if (POSITIVE_TYPES.includes(typeSel.value)) dirSel.value = 'add';
          if (NEGATIVE_TYPES.includes(typeSel.value)) dirSel.value = 'remove';
          updatePreview();
        });
        dirSel.addEventListener('change', updatePreview);
        qty.addEventListener('input', updatePreview);
        productSel.addEventListener('change', updatePreview);
        updatePreview();
      },
      async onSubmit(data) {
        const quantity = Number(data.quantity);
        if (!quantity || quantity <= 0) throw new Error('Quantity must be greater than zero.');
        const negative = NEGATIVE_TYPES.includes(data.type) || (data.type === 'adjustment' && data.direction === 'remove');
        const delta = negative ? -quantity : quantity;
        const product = await DB.db.products.get(data.productId);
        if (!product) throw new Error('Product not found.');
        if (!data.reason || !data.reason.trim()) throw new Error('A reason is required for every stock adjustment.');
        await DB.adjustStock(data.productId, delta, {
          type: data.type, reference: data.reference || 'Manual adjustment',
          reason: data.reason.trim()
        });
        Utils.toast('success', 'Stock updated', `${product.name}: ${delta > 0 ? '+' : ''}${delta} units. Movement recorded.`);
        document.querySelector('.modal-backdrop')?.remove();
        document.body.style.overflow = '';
        await refreshAll();
        App.refreshSyncBadges();
      }
    });
  }

  async function openReconciliation() {
    if (!Auth.require('inventory.manage')) return;
    const products = await DB.db.products.filter(p => !p.deleted && p.status === 'active').toArray();
    products.sort((a, b) => a.name.localeCompare(b.name));
    if (!products.length) { Utils.toast('warn', 'No products'); return; }
    UI.openForm({
      title: 'Stock reconciliation',
      subtitle: 'Compare physical stock against the system and record the variance.',
      size: 'wide',
      values: { productId: products[0].id, counted: products[0].stock },
      fields: [
        { name: 'productId', label: 'Product', type: 'select', required: true, span: 2, options: products.map(p => ({ value: p.id, label: `${p.name} — system stock ${p.stock}` })) },
        { name: 'counted', label: 'Physical count', type: 'number', min: 0, required: true, step: '1' },
        { name: 'variancePreview', label: 'Variance', type: 'custom', html: '<span class="field-label">Variance</span><div class="mini-stat"><div class="value" id="variance-value">0</div><div class="label">counted − system</div></div>' },
        { name: 'reason', label: 'Reconciliation note', type: 'textarea', required: true, span: 2, placeholder: 'e.g. Monthly stock count — miscount corrected' }
      ],
      submitText: 'Reconcile stock',
      onMount(el) {
        const pSel = el.querySelector('[name="productId"]');
        const counted = el.querySelector('[name="counted"]');
        const variance = el.querySelector('#variance-value');
        function update() {
          const p = products.find(x => x.id === pSel.value);
          const diff = (Number(counted.value) || 0) - (Number(p?.stock) || 0);
          variance.textContent = (diff > 0 ? '+' : '') + Utils.num(diff);
          variance.className = 'value ' + (diff === 0 ? '' : diff > 0 ? 'text-green' : 'text-red');
        }
        pSel.addEventListener('change', () => {
          const p = products.find(x => x.id === pSel.value);
          counted.value = p ? p.stock : 0;
          update();
        });
        counted.addEventListener('input', update);
        update();
      },
      async onSubmit(data) {
        const product = await DB.db.products.get(data.productId);
        const variance = Number(data.counted) - Number(product.stock);
        if (variance === 0) throw new Error('Counted stock matches the system. No reconciliation needed.');
        await DB.setOpeningStock(data.productId, Number(data.counted), data.reason || 'Stock reconciliation');
        await DB.logAudit('reconcile', 'products', data.productId,
          `Reconciled ${product.name}: system ${product.stock}, counted ${data.counted}, variance ${variance}`);
        Utils.toast('success', 'Stock reconciled', `${product.name} variance of ${variance > 0 ? '+' : ''}${variance} recorded.`);
        document.querySelector('.modal-backdrop')?.remove();
        document.body.style.overflow = '';
        await refreshAll();
        App.refreshSyncBadges();
      }
    });
  }

  window.Modules.inventory = {
    title: 'Inventory',
    subtitle: 'Stock levels, movements and reconciliation',
    render
  };
})();
