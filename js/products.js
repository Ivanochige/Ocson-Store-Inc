/* ==========================================================================
   Ocson Store Inc — Products module
   ========================================================================== */
(function () {
  'use strict';

  const state = { search: '', category: '', brand: '', status: 'active', page: 1, perPage: 12, sortKey: 'updatedAt', sortDir: 'desc' };
  let categories = [];
  let suppliers = [];

  function canManage() { return Auth.can('products.manage'); }

  async function loadLookups() {
    categories = await DB.db.categories.filter(c => !c.deleted).toArray();
    categories.sort((a, b) => a.name.localeCompare(b.name));
    suppliers = await DB.db.suppliers.filter(s => !s.deleted && s.status === 'active').toArray();
    suppliers.sort((a, b) => a.name.localeCompare(b.name));
  }

  function filteredProducts(products) {
    const q = state.search.trim().toLowerCase();
    return products.filter(p => {
      if (!p.deleted && p.status !== 'archived' || state.status === 'all') {
        // keep all rows for explicit status filtering below
      }
      if (state.status === 'active' && (p.deleted || p.status !== 'active')) return false;
      if (state.status === 'inactive' && p.status !== 'inactive') return false;
      if (state.status === 'low' && !(Number(p.stock) > 0 && Number(p.stock) <= Number(p.minStock || 0))) return false;
      if (state.status === 'out' && Number(p.stock) > 0) return false;
      if (state.status === 'all' && p.deleted) return false;
      if (state.category && p.categoryId !== state.category) return false;
      if (state.brand && (p.brand || '') !== state.brand) return false;
      if (q) {
        const hay = [p.name, p.sku, p.barcode, p.brand, p.description, p.categoryName].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function render(view, params) {
    state.search = params.q || '';
    state.page = 1;

    if (!canManage() && !Auth.can('products.view')) {
      view.innerHTML = UI.emptyPanel('lock', 'Access denied', 'You do not have permission to view products.');
      return;
    }

    return loadLookups().then(async () => {
      const allProducts = await DB.db.products.toArray();
      view.innerHTML = `
        <div class="page-intro">
          <div class="section-head">
            <div><h2>Product catalogue</h2><p>Manage pricing, stock thresholds and product history. Stock changes are audited.</p></div>
            <div class="page-actions">
              <button class="btn btn-outline" id="manage-categories"><i data-lucide="tags"></i> Categories</button>
              ${canManage() ? `<button class="btn btn-outline" id="import-products"><i data-lucide="upload"></i> Import</button>
              <button class="btn btn-primary" id="add-product"><i data-lucide="plus"></i> Add product</button>` : ''}
            </div>
          </div>
        </div>
        <div class="kpi-grid" id="product-kpis"></div>
        ${UI.searchToolbar({
          placeholder: 'Search name, SKU, barcode, brand…',
          filters: [
            { id: 'filter-category', label: 'Category', placeholder: 'All categories' },
            { id: 'filter-brand', label: 'Brand', placeholder: 'All brands' },
            { id: 'filter-status', label: 'Availability', placeholder: 'Active products', options: [
              { value: 'active', label: 'Active only' }, { value: 'low', label: 'Low stock' },
              { value: 'out', label: 'Out of stock' }, { value: 'inactive', label: 'Inactive' }, { value: 'all', label: 'All products' }
            ] }
          ],
          right: UI.exportMenu()
        })}
        <div class="panel">
          <div id="product-table"></div>
          <div id="product-pager"></div>
        </div>
        <input type="file" id="import-file" accept=".csv,.xlsx,.xls" class="hidden" />`;

      document.getElementById('search-input').value = state.search;
      document.getElementById('filter-category').innerHTML = UI.selectOptions(categories.map(c => ({ value: c.id, label: c.name })), '', 'All categories');
      document.getElementById('filter-brand').innerHTML = UI.selectOptions(brandsOf(allProducts), '', 'All brands');
      document.getElementById('filter-status').value = state.status;
      Utils.icons(view);

      injectKpis();
      refresh();
      bind(view);
    });
  }

  function brandsOf(products) {
    return [...new Set(products.map(p => p.brand).filter(Boolean))].sort();
  }

  function injectKpis() {
    // KPI container is filled in refresh().
  }

  async function refresh() {
    const all = await DB.db.products.toArray();
    const active = all.filter(p => !p.deleted);
    const low = active.filter(p => Number(p.stock) > 0 && Number(p.stock) <= Number(p.minStock || 0)).length;
    const out = active.filter(p => Number(p.stock) <= 0).length;
    const stockValue = active.reduce((sum, p) => sum + (Number(p.stock) || 0) * (Number(p.costPrice) || 0), 0);
    const retailValue = active.reduce((sum, p) => sum + (Number(p.stock) || 0) * (Number(p.sellingPrice) || 0), 0);
    const kpiEl = document.getElementById('product-kpis');
    if (kpiEl) {
      kpiEl.innerHTML = [
        UI.kpi({ label: 'Active products', value: Utils.num(active.filter(p => p.status === 'active').length), icon: 'package', tone: '', meta: `${Utils.num(all.length)} total records` }),
        UI.kpi({ label: 'Stock at cost', value: Utils.money(stockValue, null, { compact: true }), icon: 'wallet', tone: 'navy', meta: `Retail ${Utils.money(retailValue, null, { compact: true })}` }),
        UI.kpi({ label: 'Low stock', value: Utils.num(low), icon: 'trending-down', tone: 'amber', meta: 'Reached minimum level', }),
        UI.kpi({ label: 'Out of stock', value: Utils.num(out), icon: 'package-x', tone: 'red', meta: 'Needs replenishment' })
      ].join('');
      Utils.icons(kpiEl);
    }

    const filtered = filteredProducts(all);
    const sorted = Utils.sortBy(filtered, state.sortKey, state.sortDir);
    const page = Utils.paginate(sorted, state.page, state.perPage);
    state.page = page.page;

    const tableEl = document.getElementById('product-table');
    const pagerEl = document.getElementById('product-pager');
    if (!tableEl) return;

    const rows = page.items.map(p => Object.assign({}, p, {
      categoryLabel: p.categoryName || (categories.find(c => c.id === p.categoryId) || {}).name || 'Uncategorised',
      statusLabel: p.status || 'active'
    }));

    tableEl.innerHTML = UI.table({
      columns: [
        {
          key: 'name', label: 'Product', sortable: true, render: p => `<div class="cell-main">${UI.productImg(p)}<div><strong>${Utils.escapeHTML(p.name)}</strong><small>${Utils.escapeHTML(p.sku || 'No SKU')} · ${Utils.escapeHTML(p.barcode || 'No barcode')}</small></div></div>`
        },
        { key: 'categoryLabel', label: 'Category', sortable: true, render: p => `<span class="tag">${Utils.escapeHTML(p.categoryLabel)}</span>` },
        { key: 'costPrice', label: 'Cost', align: 'right', sortable: true, render: p => Utils.money(p.costPrice) },
        { key: 'sellingPrice', label: 'Price', align: 'right', sortable: true, render: p => `<strong>${Utils.money(p.sellingPrice)}</strong>` },
        { key: 'stock', label: 'Stock', sortable: true, render: p => UI.stockBar(p) },
        { key: 'status', label: 'Status', sortable: true, render: p => Utils.statusBadge(p.status || 'active') },
        {
          key: 'actions', label: '', align: 'right', render: p => `<div class="row-actions">
            <button class="icon-btn sm" data-view="${Utils.escapeHTML(p.id)}" title="View product"><i data-lucide="eye"></i></button>
            ${canManage() ? `<button class="icon-btn sm" data-edit="${Utils.escapeHTML(p.id)}" title="Edit product"><i data-lucide="pencil"></i></button>
            <button class="icon-btn sm danger" data-deactivate="${Utils.escapeHTML(p.id)}" title="Deactivate"><i data-lucide="archive"></i></button>` : ''}
          </div>`
        }
      ],
      rows,
      sortKey: state.sortKey, sortDir: state.sortDir,
      emptyTitle: 'No products match your filters',
      emptyMessage: canManage() ? 'Add your first product or adjust the filters above.' : 'Adjust the filters above.',
      emptyIcon: 'package-search'
    });
    pagerEl.innerHTML = UI.pagination(page.total, page.page, state.perPage);
    Utils.icons(tableEl);
    Utils.icons(pagerEl);

    tableEl.querySelectorAll('[data-view]').forEach(btn => btn.addEventListener('click', () => showDetails(btn.dataset.view)));
    tableEl.querySelectorAll('[data-edit]').forEach(btn => btn.addEventListener('click', () => openProductForm(btn.dataset.edit)));
    tableEl.querySelectorAll('[data-deactivate]').forEach(btn => btn.addEventListener('click', () => deactivate(btn.dataset.deactivate)));

    UI.bindPagination(pagerEl, p => { state.page = p; refresh(); });
    UI.bindSort(tableEl, state, refresh);
  }

  function bind(view) {
    UI.searchBind(document.getElementById('search-input'), value => { state.search = value; state.page = 1; refresh(); });
    document.getElementById('filter-category')?.addEventListener('change', e => { state.category = e.target.value; state.page = 1; refresh(); });
    document.getElementById('filter-brand')?.addEventListener('change', e => { state.brand = e.target.value; state.page = 1; refresh(); });
    document.getElementById('filter-status')?.addEventListener('change', e => { state.status = e.target.value; state.page = 1; refresh(); });
    document.getElementById('add-product')?.addEventListener('click', () => openProductForm());
    document.getElementById('manage-categories')?.addEventListener('click', openCategories);
    document.getElementById('import-products')?.addEventListener('click', () => document.getElementById('import-file').click());
    document.getElementById('import-file')?.addEventListener('change', handleImport);
    UI.bindExport(document.getElementById('export-group'), exportHandlers());
  }

  function exportHandlers() {
    const handler = type => async () => {
      const all = await DB.db.products.toArray();
      const rows = filteredProducts(all);
      const columns = [
        { key: 'name', label: 'Product Name' }, { key: 'sku', label: 'SKU' }, { key: 'barcode', label: 'Barcode' },
        { key: 'categoryName', label: 'Category', value: p => p.categoryName || (categories.find(c => c.id === p.categoryId) || {}).name || '' },
        { key: 'brand', label: 'Brand' }, { key: 'costPrice', label: 'Cost Price' }, { key: 'sellingPrice', label: 'Selling Price' },
        { key: 'stock', label: 'Stock' }, { key: 'minStock', label: 'Min Stock' }, { key: 'maxStock', label: 'Max Stock' },
        { key: 'supplierName', label: 'Supplier' }, { key: 'status', label: 'Status' }
      ];
      UI.exportRows(type, {
        rows, columns, filename: 'ocson-products-' + Utils.todayISO(),
        title: 'Product Catalogue', subtitle: `${rows.length} products exported`,
        meta: [`Generated ${Utils.formatDateTime(new Date())}`, `Stock value at cost: ${Utils.money(rows.reduce((s, p) => s + p.stock * p.costPrice, 0))}`]
      });
    };
    return { csv: handler('csv'), excel: handler('excel'), pdf: handler('pdf'), print: handler('print') };
  }

  function productFields(values) {
    return [
      { type: 'section', label: 'Product information' },
      { name: 'name', label: 'Product name', required: true, span: 2, placeholder: 'e.g. Fresh Milk 1L' },
      { name: 'description', label: 'Description', type: 'textarea', span: 2, rows: 2 },
      { name: 'sku', label: 'SKU', required: true, placeholder: 'e.g. MILK-1L' },
      { name: 'barcode', label: 'Barcode', placeholder: 'Scan or type barcode' },
      { name: 'categoryId', label: 'Category', type: 'select', options: categories.map(c => ({ value: c.id, label: c.name })), required: true },
      { name: 'brand', label: 'Brand', placeholder: 'e.g. Fresh Dairy' },
      { name: 'supplierId', label: 'Supplier', type: 'select', options: suppliers.map(s => ({ value: s.id, label: s.name })), placeholder: 'No supplier' },
      { name: 'status', label: 'Status', type: 'select', options: [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }], value: 'active' },
      { type: 'section', label: 'Pricing' },
      { name: 'costPrice', label: 'Cost price (UGX)', type: 'number', min: 0, required: true, step: '0.01' },
      { name: 'sellingPrice', label: 'Selling price (UGX)', type: 'number', min: 0, required: true, step: '0.01' },
      { type: 'section', label: 'Stock control' },
      { name: 'stock', label: 'Opening stock', type: 'number', min: 0, value: 0, hint: values && values.id ? 'Stock is changed through Inventory to keep an audit trail.' : 'Creates an opening stock movement.', disabled: !!(values && values.id) },
      { name: 'minStock', label: 'Minimum stock level', type: 'number', min: 0, value: 5 },
      { name: 'maxStock', label: 'Maximum stock level', type: 'number', min: 0, value: 500 },
      { name: 'image', label: 'Product image', type: 'custom', span: 2, html: `
        <span class="field-label">Product image</span>
        <div class="image-drop">
          <div class="img-preview" id="image-preview">${values && values.image ? `<img src="${Utils.escapeHTML(values.image)}" alt="" />` : '<i data-lucide="image"></i>'}</div>
          <div style="flex:1"><input type="file" id="image-file" accept="image/*" /><span class="hint">JPG or PNG. Automatically resized for local storage.</span></div>
          <input type="hidden" name="image" id="image-data" value="${values && values.image ? Utils.escapeHTML(values.image) : ''}" />
          <button type="button" class="btn btn-sm btn-ghost" id="remove-image">Remove</button>
        </div>` }
    ];
  }

  async function openProductForm(productId) {
    if (!Auth.require('products.manage')) return;
    await loadLookups();
    const existing = productId ? await DB.db.products.get(productId) : null;
    const values = existing || { status: 'active', stock: 0, minStock: 5, maxStock: 500, costPrice: '', sellingPrice: '' };

    UI.openForm({
      title: existing ? 'Edit product' : 'Add product',
      subtitle: existing ? 'Update catalogue details. Use Inventory to change stock.' : 'Create a new catalogue item and opening stock.',
      size: 'wide',
      fields: productFields(values),
      values,
      submitText: existing ? 'Save changes' : 'Create product',
      onMount(el) {
        const file = el.querySelector('#image-file');
        const preview = el.querySelector('#image-preview');
        const hidden = el.querySelector('#image-data');
        file.addEventListener('change', async () => {
          const f = file.files[0];
          if (!f) return;
          if (!f.type.startsWith('image/')) { Utils.toast('error', 'Invalid file', 'Choose a JPG or PNG image.'); return; }
          try {
            const data = await Utils.compressImage(f, 480, 0.82);
            hidden.value = data;
            preview.innerHTML = `<img src="${data}" alt="" />`;
          } catch (err) { Utils.toast('error', 'Image failed', err.message); }
        });
        el.querySelector('#remove-image').addEventListener('click', () => {
          hidden.value = '';
          preview.innerHTML = '<i data-lucide="image"></i>';
          Utils.icons(preview);
        });
      },
      async onSubmit(data) {
        const name = data.name.trim();
        const sku = data.sku.trim();
        const barcode = (data.barcode || '').trim();
        if (!name || !sku) throw new Error('Product name and SKU are required.');
        if (Number(data.sellingPrice) < 0 || Number(data.costPrice) < 0) throw new Error('Prices cannot be negative.');
        const dupSku = await DB.db.products.filter(p => !p.deleted && p.id !== existing?.id && String(p.sku || '').toLowerCase() === sku.toLowerCase()).first();
        if (dupSku) throw new Error(`SKU “${sku}” already belongs to ${dupSku.name}.`);
        if (barcode) {
          const dupBarcode = await DB.db.products.filter(p => !p.deleted && p.id !== existing?.id && String(p.barcode || '') === barcode).first();
          if (dupBarcode) throw new Error(`Barcode “${barcode}” already belongs to ${dupBarcode.name}.`);
        }
        const category = categories.find(c => c.id === data.categoryId);
        const supplier = suppliers.find(s => s.id === data.supplierId);
        const record = {
          id: existing ? existing.id : Utils.uid('prd'),
          name, description: data.description || '', sku,
          barcode, categoryId: data.categoryId, categoryName: category ? category.name : '',
          brand: data.brand || '', supplierId: data.supplierId || null,
          supplierName: supplier ? supplier.name : (existing ? existing.supplierName : ''),
          image: data.image || '', costPrice: Number(data.costPrice) || 0,
          sellingPrice: Number(data.sellingPrice) || 0,
          // New products start at zero; opening stock is applied through adjustStock
          // below so a stock movement and sync-queue entry are always created.
          stock: Number(existing ? existing.stock : 0),
          minStock: Number(data.minStock) || 0, maxStock: Number(data.maxStock) || 0,
          status: data.status || 'active',
          dateAdded: existing ? existing.dateAdded : Utils.nowISO()
        };
        const saved = await DB.save('products', record, { op: existing ? 'update' : 'create' });
        if (!existing) {
          await DB.save('inventory', {
            id: Utils.uid('inv'), productId: saved.id, quantity: Number(data.stock) || 0,
            reserved: 0, binLocation: '', syncKey: saved.id
          }, { queue: false, audit: false });
          if (Number(data.stock) > 0) {
            await DB.adjustStock(saved.id, Number(data.stock), {
              type: 'opening', reason: 'Opening stock on product creation', reference: saved.sku
            });
          }
          Utils.toast('success', 'Product created', `${name} is now in your catalogue.`);
        } else {
          Utils.toast('success', 'Product updated', `${name} has been saved.`);
        }
        document.querySelector('.modal-backdrop')?.remove();
        document.body.style.overflow = '';
        await loadLookups();
        refresh();
        App.refreshSyncBadges();
      }
    });
  }

  async function deactivate(productId) {
    if (!Auth.require('products.manage')) return;
    const product = await DB.db.products.get(productId);
    if (!product) return;
    const ok = await Utils.confirmAction({
      title: 'Deactivate product?',
      message: `“${product.name}” will be hidden from the POS and active lists. Historical sales, stock movements and reports are preserved.`,
      confirmText: 'Deactivate', danger: true, icon: 'archive'
    });
    if (!ok) return;
    await DB.softDelete('products', productId, 'Product deactivated from catalogue');
    Utils.toast('success', 'Product deactivated', 'History has been preserved.');
    refresh();
  }

  async function showDetails(productId) {
    const product = await DB.db.products.get(productId);
    if (!product) { Utils.toast('error', 'Product not found'); return; }
    const movements = await DB.getStockHistory(productId, 8);
    const saleItems = await DB.db.sale_items.where('productId').equals(productId).toArray();
    const sales = [];
    for (const item of saleItems.slice(-30)) {
      const s = await DB.db.sales.get(item.saleId);
      if (s && s.status !== 'voided') sales.push({ ...item, sale: s });
    }
    sales.sort((a, b) => new Date(b.sale.date) - new Date(a.sale.date));
    const recent = sales.slice(0, 8);
    const totalSold = sales.reduce((s, i) => s + i.quantity, 0);
    const revenue = sales.reduce((s, i) => s + i.lineTotal, 0);
    const stateInfo = Utils.stockState(product);
    const margin = Number(product.sellingPrice) ? ((Number(product.sellingPrice) - Number(product.costPrice)) / Number(product.sellingPrice) * 100) : 0;

    UI.detailModal(
      product.name,
      `${product.sku || 'No SKU'} · ${product.categoryName || 'Uncategorised'}`,
      `<div class="product-summary mb-16">
        <div class="ps-img">${product.image ? `<img src="${Utils.escapeHTML(product.image)}" alt="" />` : '<i data-lucide="package" style="width:28px;height:28px"></i>'}</div>
        <div style="flex:1">
          <div class="flex items-center gap-8 mb-8">${Utils.statusBadge(product.status)} <span class="badge ${stateInfo.cls}">${stateInfo.label}</span></div>
          <p class="muted small mb-0">${Utils.escapeHTML(product.description || 'No description provided.')}</p>
        </div>
      </div>
      <div class="mini-stats mb-16">
        <div class="mini-stat"><div class="label">Selling price</div><div class="value">${Utils.money(product.sellingPrice)}</div></div>
        <div class="mini-stat"><div class="label">Stock on hand</div><div class="value">${Utils.num(product.stock)} units</div></div>
        <div class="mini-stat"><div class="label">Gross margin</div><div class="value">${Utils.pct(margin)}</div></div>
      </div>
      <dl class="detail-grid mb-16">
        <div class="detail-item"><div class="dt">Product ID</div><div class="dd mono tiny">${Utils.escapeHTML(product.id)}</div></div>
        <div class="detail-item"><div class="dt">Barcode</div><div class="dd">${Utils.escapeHTML(product.barcode || '—')}</div></div>
        <div class="detail-item"><div class="dt">Brand</div><div class="dd">${Utils.escapeHTML(product.brand || '—')}</div></div>
        <div class="detail-item"><div class="dt">Supplier</div><div class="dd">${Utils.escapeHTML(product.supplierName || '—')}</div></div>
        <div class="detail-item"><div class="dt">Cost price</div><div class="dd">${Utils.money(product.costPrice)}</div></div>
        <div class="detail-item"><div class="dt">Stock levels</div><div class="dd">Min ${Utils.num(product.minStock)} · Max ${Utils.num(product.maxStock)}</div></div>
        <div class="detail-item"><div class="dt">Units sold</div><div class="dd">${Utils.num(totalSold)}</div></div>
        <div class="detail-item"><div class="dt">Sales revenue</div><div class="dd">${Utils.money(revenue)}</div></div>
        <div class="detail-item"><div class="dt">Date added</div><div class="dd">${Utils.formatDate(product.dateAdded || product.createdAt)}</div></div>
        <div class="detail-item"><div class="dt">Last updated</div><div class="dd">${Utils.formatDateTime(product.updatedAt)}</div></div>
      </dl>
      <div class="section-head"><div><h3>Recent sales</h3><p>Latest transactions containing this product.</p></div></div>
      ${recent.length ? `<div class="table-wrap mb-16"><table class="data-table" style="min-width:0"><thead><tr><th>Receipt</th><th>Date</th><th class="num">Qty</th><th class="num">Amount</th></tr></thead><tbody>
        ${recent.map(i => `<tr><td class="mono tiny">${Utils.escapeHTML(i.sale.receiptNo)}</td><td>${Utils.formatDate(i.sale.date)}</td><td class="num">${i.quantity}</td><td class="num">${Utils.money(i.lineTotal)}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted small">No sales recorded for this product yet.</p>'}
      <div class="section-head"><div><h3>Stock movement history</h3><p>Every movement is traceable to a reference and user.</p></div></div>
      <div class="timeline">${movements.length ? movements.map(m => `<div class="timeline-item">
        <div class="t-head"><strong>${Utils.escapeHTML(m.type.replace(/_/g, ' '))}</strong><span>${Utils.formatDateTime(m.date)}</span></div>
        <p>${Utils.escapeHTML(m.reason || '')} · ${m.quantityAdded > 0 ? '+' + m.quantityAdded : '−' + m.quantityRemoved} units (${m.previousStock} → ${m.newStock})${m.reference ? ' · ' + Utils.escapeHTML(m.reference) : ''}</p>
      </div>`).join('') : '<p class="muted small">No stock movements yet.</p>'}</div>`,
      `${canManage() ? `<button class="btn btn-outline" id="detail-edit"><i data-lucide="pencil"></i> Edit</button>` : ''}
       <button class="btn btn-primary" id="detail-history"><i data-lucide="arrow-left-right"></i> Adjust stock</button>`,
      'wide'
    );

    setTimeout(() => {
      document.getElementById('detail-edit')?.addEventListener('click', () => { document.querySelector('.modal-backdrop')?.remove(); openProductForm(productId); });
      document.getElementById('detail-history')?.addEventListener('click', () => {
        document.querySelector('.modal-backdrop')?.remove();
        location.hash = '#/inventory?product=' + encodeURIComponent(productId);
      });
    }, 0);
  }

  async function openCategories() {
    const cats = await DB.db.categories.filter(c => !c.deleted).toArray();
    const counts = {};
    (await DB.db.products.toArray()).forEach(p => { if (!p.deleted) counts[p.categoryId] = (counts[p.categoryId] || 0) + 1; });
    Utils.modal({
      title: 'Product categories',
      subtitle: 'Categories organise products and power sales reports.',
      body: `<div id="category-list">${cats.map(c => `<div class="flex items-center justify-between" style="padding:8px 0;border-bottom:1px solid var(--border)">
          <div><strong class="small">${Utils.escapeHTML(c.name)}</strong><div class="tiny muted">${counts[c.id] || 0} product(s)</div></div>
          <div class="flex gap-4"><button class="icon-btn sm" data-rename-cat="${c.id}" title="Rename"><i data-lucide="pencil"></i></button>
          <button class="icon-btn sm danger" data-remove-cat="${c.id}" title="Remove"><i data-lucide="trash-2"></i></button></div>
        </div>`).join('')}</div>
        <form id="cat-form" class="mt-16"><label class="field"><span>New category</span><input name="name" placeholder="e.g. Frozen Foods" required /></label>
        <button class="btn btn-primary btn-sm" type="submit"><i data-lucide="plus"></i> Add category</button></form>`,
      footer: `<button class="btn btn-outline" data-modal-close>Done</button>`,
      onMount(el, close) {
        el.querySelector('#cat-form').addEventListener('submit', async e => {
          e.preventDefault();
          const name = e.target.name.value.trim();
          if (!name) return;
          const exists = await DB.db.categories.filter(c => !c.deleted && c.name.toLowerCase() === name.toLowerCase()).first();
          if (exists) { Utils.toast('warn', 'Category exists', 'Choose a different name.'); return; }
          await DB.save('categories', { id: Utils.uid('cat'), name, status: 'active' }, { op: 'create' });
          Utils.toast('success', 'Category added', name);
          close();
          await loadLookups();
          refresh();
        });
        el.querySelectorAll('[data-rename-cat]').forEach(btn => btn.addEventListener('click', async () => {
          const cat = await DB.db.categories.get(btn.dataset.renameCat);
          const name = prompt('New category name', cat.name);
          if (!name || name.trim() === cat.name) return;
          await DB.save('categories', Object.assign({}, cat, { name: name.trim() }), { op: 'update' });
          await DB.db.products.filter(p => p.categoryId === cat.id).modify({ categoryName: name.trim() });
          Utils.toast('success', 'Category renamed');
          close(); await loadLookups(); refresh();
        }));
        el.querySelectorAll('[data-remove-cat]').forEach(btn => btn.addEventListener('click', async () => {
          const cat = await DB.db.categories.get(btn.dataset.removeCat);
          const count = await DB.db.products.filter(p => !p.deleted && p.categoryId === cat.id).count();
          if (count) { Utils.toast('warn', 'Category in use', `${count} product(s) still use this category. Reassign them first.`); return; }
          const ok = await Utils.confirmAction({ title: 'Remove category?', message: `“${cat.name}” will be archived.`, danger: true, confirmText: 'Remove' });
          if (!ok) return;
          await DB.softDelete('categories', cat.id, 'Category archived');
          close(); await loadLookups(); refresh();
        }));
      }
    });
  }

  async function handleImport(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (!Auth.require('products.manage')) return;
    try {
      let rows = [];
      if (/\.(xlsx|xls)$/i.test(file.name)) {
        if (!window.XLSX) throw new Error('Spreadsheet library not loaded.');
        const buffer = await file.arrayBuffer();
        const wb = XLSX.read(buffer, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
      } else {
        rows = Utils.parseCSV(await Utils.readFile(file, 'text'));
      }
      if (!rows.length) throw new Error('The file contains no rows.');
      let created = 0, skipped = 0, stockAdded = 0;
      const errors = [];
      for (const raw of rows) {
        const norm = {};
        Object.entries(raw).forEach(([k, v]) => { norm[String(k).toLowerCase().replace(/[^a-z0-9]/g, '')] = v; });
        const name = String(norm.name || norm.productname || '').trim();
        const sku = String(norm.sku || norm.productsku || '').trim();
        if (!name || !sku) { skipped++; errors.push('Missing name/SKU in a row'); continue; }
        const existing = await DB.db.products.filter(p => String(p.sku || '').toLowerCase() === sku.toLowerCase()).first();
        if (existing) { skipped++; continue; }
        let categoryName = String(norm.category || 'General').trim() || 'General';
        let category = await DB.db.categories.filter(c => !c.deleted && c.name.toLowerCase() === categoryName.toLowerCase()).first();
        if (!category) {
          category = await DB.save('categories', { id: Utils.uid('cat'), name: categoryName, status: 'active' }, { op: 'create' });
          categories.push(category);
        }
        const initialStock = Math.max(0, Number(norm.stock || norm.quantity || 0) || 0);
        const product = await DB.save('products', {
          id: Utils.uid('prd'), name, sku,
          barcode: String(norm.barcode || '').trim(),
          description: String(norm.description || '').trim(),
          categoryId: category.id, categoryName,
          brand: String(norm.brand || '').trim(),
          costPrice: Number(norm.costprice || norm.cost || 0) || 0,
          sellingPrice: Number(norm.sellingprice || norm.price || 0) || 0,
          stock: 0,
          minStock: Number(norm.minstock || norm.minimumstock || 5) || 0,
          maxStock: Number(norm.maxstock || norm.maximumstock || 500) || 0,
          supplierName: String(norm.supplier || '').trim(),
          status: 'active', dateAdded: Utils.nowISO()
        }, { op: 'create', audit: false });
        await DB.save('inventory', { id: Utils.uid('inv'), productId: product.id, quantity: 0, reserved: 0 }, { queue: false, audit: false });
        if (initialStock > 0) {
          await DB.adjustStock(product.id, initialStock, { type: 'opening', reason: 'Imported opening stock', reference: file.name });
          stockAdded += initialStock;
        }
        created++;
      }
      await DB.logAudit('import', 'products', file.name, `Imported ${created} products (${skipped} skipped)`);
      Utils.toast(created ? 'success' : 'warn', 'Product import finished',
        `${created} created, ${skipped} skipped.${errors.length ? ' ' + errors[0] : ''}`);
      await loadLookups();
      refresh();
      App.refreshSyncBadges();
    } catch (err) {
      console.error(err);
      Utils.toast('error', 'Import failed', err.message || String(err));
    }
  }

  window.Modules.products = {
    title: 'Products',
    subtitle: 'Catalogue, pricing and product history',
    render
  };
})();
