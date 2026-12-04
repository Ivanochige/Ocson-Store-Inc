/* ==========================================================================
   Ocson Store Inc — Purchases module
   Supplier purchases: ordering, receiving stock, supplier payments and history.
   Stock is only added once, when a purchase is received (duplicate receipt is
   blocked by the local database layer).
   ========================================================================== */
(function () {
  'use strict';

  const STATUSES = ['ordered', 'received', 'cancelled'];
  const state = { search: '', status: '', payment: '', supplier: '', from: '', to: '', page: 1, perPage: 12 };
  let cache = { rows: [], suppliers: [], products: [] };

  function canManage() { return Auth.can('purchases.manage'); }

  async function render(view, params) {
    state.search = params.q || '';
    state.page = 1;
    const [purchases, items, suppliers, products] = await Promise.all([
      DB.db.purchases.toArray(),
      DB.db.purchase_items.toArray(),
      DB.db.suppliers.filter(s => !s.deleted).toArray(),
      DB.db.products.filter(p => !p.deleted).toArray()
    ]);
    const itemMap = Utils.groupBy(items, 'purchaseId');
    cache.rows = purchases.map(p => Object.assign({}, p, { items: itemMap[p.id] || [] }));
    cache.suppliers = suppliers.sort((a, b) => a.name.localeCompare(b.name));
    cache.products = products.sort((a, b) => a.name.localeCompare(b.name));

    view.innerHTML = `
      <div class="page-intro">
        <div class="section-head">
          <div><h2>Purchases &amp; supplier bills</h2><p>Record supplier purchases, receive stock exactly once and track what you still owe.</p></div>
          <div class="page-actions">
            <button class="btn btn-outline" id="purchase-export"><i data-lucide="file-down"></i> Export</button>
            ${canManage() ? `<button class="btn btn-primary" id="new-purchase"><i data-lucide="plus"></i> New purchase</button>` : ''}
          </div>
        </div>
      </div>
      <div class="kpi-grid" id="purchase-kpis"></div>
      ${UI.searchToolbar({
        placeholder: 'Search purchase number, supplier, reference…',
        filters: [
          { id: 'purchase-status', label: 'Status', placeholder: 'All statuses', options: STATUSES.map(s => ({ value: s, label: s })) },
          { id: 'purchase-payment', label: 'Payment', placeholder: 'All payments', options: [
            { value: 'paid', label: 'Paid' }, { value: 'partial', label: 'Part paid' }, { value: 'unpaid', label: 'Unpaid' }
          ] },
          { id: 'purchase-supplier', label: 'Supplier', placeholder: 'All suppliers' }
        ],
        extra: UI.dateRangeInputs('purchase', '', '')
      })}
      <div class="panel"><div id="purchase-table"></div><div id="purchase-pager"></div></div>`;

    document.getElementById('search-input').value = state.search;
    document.getElementById('purchase-supplier').innerHTML = UI.selectOptions(cache.suppliers.map(s => ({ value: s.id, label: s.name })), '', 'All suppliers');
    Utils.icons(view);

    document.getElementById('new-purchase')?.addEventListener('click', openPurchaseForm);
    document.getElementById('purchase-export')?.addEventListener('click', exportPurchases);
    UI.searchBind(document.getElementById('search-input'), v => { state.search = v; state.page = 1; refresh(); });
    document.getElementById('purchase-status').addEventListener('change', e => { state.status = e.target.value; state.page = 1; refresh(); });
    document.getElementById('purchase-payment').addEventListener('change', e => { state.payment = e.target.value; state.page = 1; refresh(); });
    document.getElementById('purchase-supplier').addEventListener('change', e => { state.supplier = e.target.value; state.page = 1; refresh(); });
    document.getElementById('purchase-from').addEventListener('change', e => { state.from = e.target.value; state.page = 1; refresh(); });
    document.getElementById('purchase-to').addEventListener('change', e => { state.to = e.target.value; state.page = 1; refresh(); });
    refresh();
  }

  function filtered() {
    const q = state.search.trim().toLowerCase();
    const from = state.from ? Utils.startOfDay(state.from).getTime() : null;
    const to = state.to ? Utils.endOfDay(state.to).getTime() : null;
    return cache.rows.filter(p => {
      if (state.status && p.status !== state.status) return false;
      if (state.payment && p.paymentStatus !== state.payment) return false;
      if (state.supplier && p.supplierId !== state.supplier) return false;
      const time = new Date(p.date).getTime();
      if (from && time < from) return false;
      if (to && time > to) return false;
      if (q && ![p.purchaseNo, p.supplierName, p.reference, p.notes].join(' ').toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function refresh() {
    const all = cache.rows;
    const active = all.filter(p => p.status !== 'cancelled');
    const outstanding = active.reduce((s, p) => s + (Number(p.outstandingBalance) || 0), 0);
    const ordered = all.filter(p => p.status === 'ordered').length;
    const receivedValue = all.filter(p => p.status === 'received').reduce((s, p) => s + (Number(p.total) || 0), 0);
    const kpiEl = document.getElementById('purchase-kpis');
    if (kpiEl) {
      kpiEl.innerHTML = [
        UI.kpi({ label: 'Purchase value', value: Utils.money(Utils.sumBy(active, 'total'), null, { compact: true }), icon: 'package-plus', tone: 'navy', meta: `${active.length} active purchase(s)` }),
        UI.kpi({ label: 'Awaiting delivery', value: Utils.num(ordered), icon: 'truck', tone: 'amber', meta: 'Ordered, not yet received' }),
        UI.kpi({ label: 'Owed to suppliers', value: Utils.money(outstanding, null, { compact: true }), icon: 'wallet', tone: 'red', meta: 'Outstanding purchase balances' }),
        UI.kpi({ label: 'Received value', value: Utils.money(receivedValue, null, { compact: true }), icon: 'package-check', tone: 'cyan', meta: 'Stock added to inventory' })
      ].join('');
      Utils.icons(kpiEl);
    }

    const rows = Utils.sortBy(filtered(), 'date', 'desc');
    const page = Utils.paginate(rows, state.page, state.perPage);
    state.page = page.page;
    const tableEl = document.getElementById('purchase-table');
    tableEl.innerHTML = UI.table({
      columns: [
        { key: 'purchaseNo', label: 'Purchase', render: p => `<strong class="mono">${Utils.escapeHTML(p.purchaseNo)}</strong><div class="tiny muted">${Utils.formatDate(p.date)}${p.reference ? ' · ' + Utils.escapeHTML(p.reference) : ''}</div>` },
        { key: 'supplierName', label: 'Supplier', render: p => `${Utils.escapeHTML(p.supplierName || '—')}<div class="tiny muted">${Utils.escapeHTML(p.paymentMethod || '')}</div>` },
        { key: 'items', label: 'Items', align: 'right', render: p => Utils.num((p.items || []).reduce((s, i) => s + (Number(i.quantity) || 0), 0)) },
        { key: 'total', label: 'Total', align: 'right', render: p => `<strong>${Utils.money(p.total)}</strong>` },
        { key: 'amountPaid', label: 'Paid', align: 'right', render: p => Utils.money(p.amountPaid) },
        { key: 'outstandingBalance', label: 'Balance', align: 'right', render: p => Number(p.outstandingBalance) > 0 ? `<span class="text-danger">${Utils.money(p.outstandingBalance)}</span>` : Utils.money(0) },
        { key: 'paymentStatus', label: 'Payment', render: p => Utils.statusBadge(p.paymentStatus) },
        { key: 'status', label: 'Status', render: p => Utils.statusBadge(p.status) },
        {
          key: 'actions', label: '', align: 'right', render: p => `<div class="row-actions">
            <button class="icon-btn sm" data-view="${p.id}" title="View purchase"><i data-lucide="eye"></i></button>
            ${canManage() && p.status === 'ordered' ? `<button class="icon-btn sm" data-receive="${p.id}" title="Receive stock"><i data-lucide="package-check"></i></button>` : ''}
            ${canManage() && Number(p.outstandingBalance) > 0 && p.status !== 'cancelled' ? `<button class="icon-btn sm" data-pay="${p.id}" title="Record payment"><i data-lucide="banknote"></i></button>` : ''}
          </div>`
        }
      ],
      rows: page.items,
      emptyIcon: 'package-plus', emptyTitle: 'No purchases found', emptyMessage: 'Create a purchase order or adjust your filters.'
    });
    document.getElementById('purchase-pager').innerHTML = UI.pagination(page.total, page.page, state.perPage);
    Utils.icons(tableEl);
    Utils.icons(document.getElementById('purchase-pager'));
    tableEl.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => showPurchase(b.dataset.view)));
    tableEl.querySelectorAll('[data-receive]').forEach(b => b.addEventListener('click', () => receiveFlow(b.dataset.receive)));
    tableEl.querySelectorAll('[data-pay]').forEach(b => b.addEventListener('click', () => payFlow(b.dataset.pay)));
    UI.bindPagination(document.getElementById('purchase-pager'), p => { state.page = p; refresh(); });
  }

  function openPurchaseForm() {
    if (!Auth.require('purchases.manage')) return;
    if (!cache.products.length) {
      Utils.toast('warn', 'No products', 'Add products before recording a purchase.');
      return;
    }
    const draft = { items: [] };
    const supplierOptions = cache.suppliers.map(s => ({ value: s.id, label: s.name }));
    const productOptions = cache.products.map(p => ({
      value: p.id, label: `${p.name} — cost ${Utils.money(p.costPrice)} (${p.stock} in stock)`
    }));

    UI.openForm({
      title: 'New purchase',
      subtitle: 'Record what you ordered from a supplier. Stock is added when you receive the purchase.',
      size: 'wide',
      fields: [
        { type: 'section', label: 'Supplier & document' },
        { name: 'supplierId', label: 'Supplier', type: 'select', options: supplierOptions, placeholder: 'Choose a supplier' },
        { name: 'supplierName', label: 'Supplier name (if not listed)', placeholder: 'Walk-in supplier' },
        { name: 'date', label: 'Purchase date', type: 'date', value: Utils.todayISO() },
        { name: 'expectedDate', label: 'Expected delivery', type: 'date' },
        { name: 'reference', label: 'Supplier invoice / reference', placeholder: 'Supplier document number' },
        { name: 'paymentMethod', label: 'Payment method', type: 'select', options: ['Cash', 'Mobile Money', 'Bank Transfer', 'Credit'] },
        { type: 'section', label: 'Items received or ordered' },
        { name: 'items', type: 'custom', span: 2, html: `
          <span class="field-label">Purchase lines</span>
          <div class="flex gap-6 mb-8" style="align-items:flex-end;flex-wrap:wrap">
            <label class="field" style="flex:1 1 260px;margin-bottom:0"><span>Product</span><select id="purchase-product">${productOptions.map(o => `<option value="${o.value}">${Utils.escapeHTML(o.label)}</option>`).join('')}</select></label>
            <label class="field" style="width:92px;margin-bottom:0"><span>Qty</span><input type="number" id="purchase-qty" min="1" step="1" value="1" /></label>
            <label class="field" style="width:120px;margin-bottom:0"><span>Unit cost</span><input type="number" id="purchase-cost" min="0" step="0.01" value="0" /></label>
            <button type="button" class="btn btn-outline" id="purchase-add-item"><i data-lucide="plus"></i> Add</button>
          </div>
          <div class="table-wrap"><table class="data-table" style="min-width:440px"><thead><tr><th>Product</th><th class="num">Qty</th><th class="num">Unit cost</th><th class="num">Total</th><th></th></tr></thead><tbody id="purchase-items"></tbody></table></div>
          <div class="flex justify-between mt-8"><span class="muted small">Purchase subtotal</span><strong id="purchase-draft-total">${Utils.money(0)}</strong></div>` },
        { type: 'section', label: 'Payment & receipt' },
        { name: 'amountPaid', label: 'Amount paid now (UGX)', type: 'number', min: 0, value: 0 },
        { name: 'discount', label: 'Purchase discount (UGX)', type: 'number', min: 0, value: 0 },
        { name: 'receiveNow', label: 'Receive stock immediately', type: 'checkbox', value: false, hint: 'Adds the stock to inventory now. Leave off if goods have not arrived.' },
        { name: 'notes', label: 'Notes', type: 'textarea', span: 2, rows: 2, placeholder: 'Delivery instructions, invoice details…' }
      ],
      values: { date: Utils.todayISO(), paymentMethod: 'Cash', amountPaid: 0, discount: 0 },
      submitText: 'Save purchase',
      onMount(el) {
        const productSel = el.querySelector('#purchase-product');
        const qtyInput = el.querySelector('#purchase-qty');
        const costInput = el.querySelector('#purchase-cost');
        const tbody = el.querySelector('#purchase-items');
        const totalEl = el.querySelector('#purchase-draft-total');
        const discountInput = el.querySelector('[name="discount"]');
        const supplierSel = el.querySelector('[name="supplierId"]');
        const supplierName = el.querySelector('[name="supplierName"]');

        function setCost() {
          const p = cache.products.find(x => x.id === productSel.value);
          costInput.value = p ? Number(p.costPrice) || 0 : 0;
        }
        productSel.addEventListener('change', setCost);
        setCost();

        supplierSel.addEventListener('change', () => {
          const s = cache.suppliers.find(x => x.id === supplierSel.value);
          if (s) supplierName.value = s.name;
        });

        function renderDraft() {
          tbody.innerHTML = draft.items.length ? draft.items.map((i, idx) => `<tr>
            <td>${Utils.escapeHTML(i.productName)}</td>
            <td class="num"><input type="number" min="1" step="1" value="${i.quantity}" data-qty="${idx}" style="width:70px;text-align:right" /></td>
            <td class="num"><input type="number" min="0" step="0.01" value="${i.unitCost}" data-cost="${idx}" style="width:96px;text-align:right" /></td>
            <td class="num">${Utils.money(i.quantity * i.unitCost)}</td>
            <td class="num"><button type="button" class="icon-btn sm danger" data-remove-item="${idx}"><i data-lucide="x"></i></button></td>
          </tr>`).join('') : '<tr><td colspan="5" class="text-center muted" style="padding:18px">No items added</td></tr>';
          const subtotal = draft.items.reduce((s, i) => s + i.quantity * i.unitCost, 0);
          const discount = Math.min(subtotal, Number(discountInput.value) || 0);
          totalEl.textContent = Utils.money(subtotal - discount);
          Utils.icons(tbody);
          tbody.querySelectorAll('[data-remove-item]').forEach(b => b.addEventListener('click', () => {
            draft.items.splice(Number(b.dataset.removeItem), 1); renderDraft();
          }));
          tbody.querySelectorAll('[data-qty]').forEach(input => input.addEventListener('change', () => {
            const item = draft.items[Number(input.dataset.qty)];
            if (item) { item.quantity = Math.max(1, Number(input.value) || 1); renderDraft(); }
          }));
          tbody.querySelectorAll('[data-cost]').forEach(input => input.addEventListener('change', () => {
            const item = draft.items[Number(input.dataset.cost)];
            if (item) { item.unitCost = Math.max(0, Number(input.value) || 0); renderDraft(); }
          }));
        }

        el.querySelector('#purchase-add-item').addEventListener('click', () => {
          const product = cache.products.find(p => p.id === productSel.value);
          if (!product) return;
          const qty = Math.max(1, Number(qtyInput.value) || 1);
          const cost = Math.max(0, Number(costInput.value) || 0);
          const existing = draft.items.find(i => i.productId === product.id);
          if (existing) { existing.quantity += qty; existing.unitCost = cost; }
          else draft.items.push({ productId: product.id, productName: product.name, sku: product.sku, quantity: qty, unitCost: cost });
          qtyInput.value = 1;
          renderDraft();
        });
        discountInput.addEventListener('input', renderDraft);
        renderDraft();
      },
      async onSubmit(data) {
        if (!draft.items.length) throw new Error('Add at least one product to the purchase.');
        const supplier = cache.suppliers.find(s => s.id === data.supplierId);
        const purchase = await DB.createPurchase({
          supplierId: data.supplierId || null,
          supplierName: supplier ? supplier.name : (data.supplierName || 'Walk-in supplier'),
          date: data.date || Utils.nowISO(),
          expectedDate: data.expectedDate || null,
          reference: data.reference,
          paymentMethod: data.paymentMethod,
          amountPaid: Number(data.amountPaid) || 0,
          discount: Number(data.discount) || 0,
          notes: data.notes,
          status: 'ordered',
          items: draft.items
        });
        if (data.receiveNow) {
          await DB.receivePurchase(purchase.id, { date: purchase.date });
        }
        Utils.toast('success', data.receiveNow ? 'Purchase received' : 'Purchase recorded',
          `${purchase.purchaseNo} · ${data.receiveNow ? 'stock added to inventory' : 'awaiting delivery'}`);
        document.querySelector('.modal-backdrop')?.remove();
        document.body.style.overflow = '';
        App.router();
        App.refreshSyncBadges();
      }
    });
  }

  async function receiveFlow(purchaseId) {
    if (!Auth.require('purchases.manage')) return;
    const purchase = cache.rows.find(p => p.id === purchaseId) || await DB.db.purchases.get(purchaseId);
    if (!purchase) return;
    if (purchase.status === 'received') { Utils.toast('warn', 'Already received', 'Duplicate receiving is blocked.'); return; }
    if (purchase.status === 'cancelled') { Utils.toast('warn', 'Purchase cancelled', 'Cancelled purchases cannot be received.'); return; }
    const items = purchase.items || await DB.db.purchase_items.where('purchaseId').equals(purchaseId).toArray();
    const ok = await Utils.confirmAction({
      title: 'Receive this purchase?',
      message: `${purchase.purchaseNo} · ${items.length} product line(s) will be added to stock. This can only happen once.`,
      confirmText: 'Receive stock',
      icon: 'package-check'
    });
    if (!ok) return;
    try {
      await DB.receivePurchase(purchaseId, { date: Utils.nowISO() });
      Utils.toast('success', 'Stock received', `${purchase.purchaseNo} added to inventory.`);
      App.router();
      App.refreshSyncBadges();
    } catch (err) {
      Utils.toast('error', 'Could not receive purchase', err.message || String(err));
    }
  }

  async function payFlow(purchaseId) {
    if (!Auth.require('purchases.manage')) return;
    const purchase = cache.rows.find(p => p.id === purchaseId) || await DB.db.purchases.get(purchaseId);
    if (!purchase) return;
    const remaining = Math.max(0, Number(purchase.outstandingBalance) || 0);
    if (!remaining) { Utils.toast('info', 'Already settled', 'This purchase has no outstanding balance.'); return; }
    UI.openForm({
      title: 'Record supplier payment',
      subtitle: `${purchase.purchaseNo} · outstanding ${Utils.money(remaining)}`,
      fields: [
        { name: 'amount', label: 'Amount paid (UGX)', type: 'number', min: 0.01, required: true, value: remaining },
        { name: 'method', label: 'Payment method', type: 'select', required: true, options: ['Cash', 'Mobile Money', 'Bank Transfer', 'Cheque'], value: purchase.paymentMethod || 'Cash' },
        { name: 'reference', label: 'Reference', placeholder: 'Transaction or cheque number' },
        { name: 'date', label: 'Payment date', type: 'date', value: Utils.todayISO() },
        { name: 'notes', label: 'Note', type: 'textarea', span: 2, rows: 2 }
      ],
      values: { amount: remaining, method: purchase.paymentMethod || 'Cash', date: Utils.todayISO() },
      submitText: 'Record payment',
      async onSubmit(data) {
        const value = Math.min(remaining, Math.max(0, Number(data.amount) || 0));
        if (!value) throw new Error('Enter a payment amount greater than zero.');
        await DB.db.transaction('rw', [DB.db.purchases, DB.db.purchase_items, DB.db.payments, DB.db.suppliers, DB.db.pending_sync], async () => {
          const current = await DB.db.purchases.get(purchaseId);
          const paid = Utils.round2((Number(current.amountPaid) || 0) + value);
          const outstanding = Math.max(0, Utils.round2((Number(current.total) || 0) - paid));
          const payment = {
            id: Utils.uid('pay'), entityType: 'purchase', entityId: purchaseId, direction: 'out',
            amount: value, method: data.method, reference: data.reference || purchase.purchaseNo,
            date: data.date ? Utils.startOfDay(data.date).toISOString() : Utils.nowISO(),
            userId: Auth.user()?.id || 'system', userName: Auth.user()?.name || 'System',
            notes: data.notes || 'Purchase payment', deviceId: DB.deviceId,
            createdAt: Utils.nowISO(), updatedAt: Utils.nowISO(), version: 1, synced: 0, deleted: 0
          };
          await DB.db.payments.add(payment);
          await DB.db.purchases.update(purchaseId, {
            amountPaid: paid, outstandingBalance: outstanding,
            paymentStatus: outstanding <= 0 ? 'paid' : (paid > 0 ? 'partial' : 'unpaid'),
            updatedAt: Utils.nowISO(), synced: 0, version: (Number(current.version) || 0) + 1
          });
          const updated = await DB.db.purchases.get(purchaseId);
          await DB.enqueue('payments', payment.id, 'create', payment);
          await DB.enqueue('purchases', purchaseId, 'update', {
            purchase: updated, items: await DB.db.purchase_items.where('purchaseId').equals(purchaseId).toArray()
          });
          if (current.supplierId) {
            const supplier = await DB.db.suppliers.get(current.supplierId);
            if (supplier) {
              await DB.db.suppliers.update(supplier.id, {
                outstandingBalance: Math.max(0, Utils.round2((Number(supplier.outstandingBalance) || 0) - value)),
                updatedAt: Utils.nowISO(), synced: 0, version: (Number(supplier.version) || 0) + 1
              });
              await DB.enqueue('suppliers', supplier.id, 'update', await DB.db.suppliers.get(supplier.id));
            }
          }
        });
        await DB.logAudit('payment', 'purchases', purchaseId, `Paid ${Utils.money(value)} on ${purchase.purchaseNo}`);
        Utils.toast('success', 'Payment recorded', `${Utils.money(value)} applied to ${purchase.purchaseNo}.`);
        document.querySelector('.modal-backdrop')?.remove();
        document.body.style.overflow = '';
        App.router();
        App.refreshSyncBadges();
      }
    });
  }

  async function showPurchase(purchaseId) {
    const purchase = cache.rows.find(p => p.id === purchaseId) || await DB.db.purchases.get(purchaseId);
    if (!purchase) return;
    const items = purchase.items || await DB.db.purchase_items.where('purchaseId').equals(purchaseId).toArray();
    const payments = await DB.db.payments.where('entityId').equals(purchaseId).toArray();
    const actions = canManage() ? `
      ${purchase.status === 'ordered' ? `<button class="btn btn-outline" id="purchase-receive"><i data-lucide="package-check"></i> Receive stock</button>` : ''}
      ${Number(purchase.outstandingBalance) > 0 && purchase.status !== 'cancelled' ? `<button class="btn btn-primary" id="purchase-pay"><i data-lucide="banknote"></i> Record payment</button>` : ''}
      ${purchase.status === 'ordered' ? `<button class="btn btn-danger-outline" id="purchase-cancel"><i data-lucide="x-circle"></i> Cancel</button>` : ''}` : '';

    UI.detailModal(purchase.purchaseNo, `${purchase.supplierName || 'Supplier'} · ${Utils.formatDateTime(purchase.date)}`,
      `<div class="flex items-center gap-8 mb-16">${Utils.statusBadge(purchase.status)} ${Utils.statusBadge(purchase.paymentStatus)}</div>
      <div class="mini-stats mb-16">
        <div class="mini-stat"><div class="label">Purchase total</div><div class="value">${Utils.money(purchase.total)}</div></div>
        <div class="mini-stat"><div class="label">Paid</div><div class="value">${Utils.money(purchase.amountPaid)}</div></div>
        <div class="mini-stat"><div class="label">Balance</div><div class="value">${Utils.money(purchase.outstandingBalance)}</div></div>
      </div>
      <dl class="detail-grid mb-16">
        <div class="detail-item"><div class="dt">Supplier</div><div class="dd">${Utils.escapeHTML(purchase.supplierName || '—')}</div></div>
        <div class="detail-item"><div class="dt">Reference</div><div class="dd">${Utils.escapeHTML(purchase.reference || '—')}</div></div>
        <div class="detail-item"><div class="dt">Payment method</div><div class="dd">${Utils.escapeHTML(purchase.paymentMethod || '—')}</div></div>
        <div class="detail-item"><div class="dt">Expected delivery</div><div class="dd">${purchase.expectedDate ? Utils.formatDate(purchase.expectedDate) : '—'}</div></div>
        <div class="detail-item"><div class="dt">Received</div><div class="dd">${purchase.receivedAt ? Utils.formatDateTime(purchase.receivedAt) : 'Not yet received'}</div></div>
        <div class="detail-item"><div class="dt">Recorded by</div><div class="dd">${Utils.escapeHTML(purchase.userName || '—')}</div></div>
        <div class="detail-item full"><div class="dt">Notes</div><div class="dd">${Utils.escapeHTML(purchase.notes || '—')}</div></div>
      </dl>
      <h4 class="mb-8">Purchase lines</h4>
      <div class="table-wrap mb-16"><table class="data-table" style="min-width:0"><thead><tr><th>Product</th><th class="num">Qty</th><th class="num">Unit cost</th><th class="num">Total</th><th>Received</th></tr></thead><tbody>
        ${items.map(i => `<tr><td>${Utils.escapeHTML(i.productName)}</td><td class="num">${i.quantity}</td><td class="num">${Utils.money(i.unitCost)}</td><td class="num">${Utils.money(i.lineTotal)}</td><td>${i.received ? '<span class="badge green">Yes</span>' : '<span class="badge grey">No</span>'}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="summary-row"><span>Subtotal</span><span>${Utils.money(purchase.subtotal)}</span></div>
      <div class="summary-row"><span>Discount</span><span>− ${Utils.money(purchase.discount)}</span></div>
      <div class="summary-row total"><span>Total</span><span>${Utils.money(purchase.total)}</span></div>
      ${payments.length ? `<h4 class="mt-16 mb-8">Payments</h4><div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>Date</th><th>Method</th><th>Reference</th><th class="num">Amount</th></tr></thead><tbody>
        ${payments.map(p => `<tr><td>${Utils.formatDate(p.date)}</td><td>${Utils.escapeHTML(p.method || '—')}</td><td>${Utils.escapeHTML(p.reference || '—')}</td><td class="num">${Utils.money(p.amount)}</td></tr>`).join('')}
      </tbody></table></div>` : ''}`,
      actions, 'wide');

    setTimeout(() => {
      document.getElementById('purchase-receive')?.addEventListener('click', () => {
        document.querySelector('.modal-backdrop')?.remove(); receiveFlow(purchaseId);
      });
      document.getElementById('purchase-pay')?.addEventListener('click', () => {
        document.querySelector('.modal-backdrop')?.remove(); payFlow(purchaseId);
      });
      document.getElementById('purchase-cancel')?.addEventListener('click', () => cancelPurchase(purchaseId));
    }, 0);
  }

  async function cancelPurchase(purchaseId) {
    if (!Auth.require('purchases.manage')) return;
    const purchase = await DB.db.purchases.get(purchaseId);
    if (!purchase) return;
    const ok = await Utils.confirmAction({
      title: 'Cancel this purchase?',
      message: `${purchase.purchaseNo} will be marked cancelled. No stock changes will be made.`,
      confirmText: 'Cancel purchase', danger: true
    });
    if (!ok) return;
    await DB.db.purchases.update(purchaseId, {
      status: 'cancelled', updatedAt: Utils.nowISO(), synced: 0,
      version: (Number(purchase.version) || 0) + 1
    });
    const updated = await DB.db.purchases.get(purchaseId);
    await DB.enqueue('purchases', purchaseId, 'update', {
      purchase: updated, items: await DB.db.purchase_items.where('purchaseId').equals(purchaseId).toArray()
    });
    await DB.logAudit('cancel', 'purchases', purchaseId, `Cancelled purchase ${purchase.purchaseNo}`);
    Utils.toast('success', 'Purchase cancelled', purchase.purchaseNo);
    document.querySelector('.modal-backdrop')?.remove();
    document.body.style.overflow = '';
    App.router();
  }

  function exportPurchases() {
    const rows = filtered();
    UI.exportRows('csv', {
      rows, filename: 'ocson-purchases-' + Utils.todayISO(),
      columns: [
        { key: 'purchaseNo', label: 'Purchase Number' },
        { key: 'date', label: 'Date', value: p => Utils.formatDate(p.date) },
        { key: 'supplierName', label: 'Supplier' },
        { key: 'reference', label: 'Reference' },
        { key: 'items', label: 'Units', value: p => (p.items || []).reduce((s, i) => s + (Number(i.quantity) || 0), 0) },
        { key: 'subtotal', label: 'Subtotal' }, { key: 'discount', label: 'Discount' },
        { key: 'total', label: 'Total' }, { key: 'amountPaid', label: 'Paid' },
        { key: 'outstandingBalance', label: 'Balance' },
        { key: 'paymentStatus', label: 'Payment Status' }, { key: 'status', label: 'Status' },
        { key: 'userName', label: 'Recorded By' }
      ]
    });
  }

  window.Modules.purchases = {
    title: 'Purchases',
    subtitle: 'Supplier purchases, stock receiving and payables',
    render
  };
})();
