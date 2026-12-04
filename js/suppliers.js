/* ==========================================================================
   Ocson Store Inc — Suppliers module
   Supplier directory, purchase history, payables and supplier payments.
   ========================================================================== */
(function () {
  'use strict';

  const state = { search: '', status: 'active', balance: '', page: 1, perPage: 12 };
  let cache = { suppliers: [], purchases: [], payments: [] };

  function canManage() { return Auth.can('suppliers.manage'); }

  async function render(view, params) {
    state.search = params.q || '';
    state.page = 1;
    const [suppliers, purchases, payments] = await Promise.all([
      DB.db.suppliers.toArray(), DB.db.purchases.toArray(), DB.db.payments.toArray()
    ]);
    cache.suppliers = suppliers.filter(s => !s.deleted);
    cache.purchases = purchases.filter(p => p.status !== 'cancelled');
    cache.payments = payments.filter(p => p.entityType === 'supplier');

    view.innerHTML = `
      <div class="page-intro">
        <div class="section-head">
          <div><h2>Suppliers</h2><p>Manage vendor contacts, purchase history and money owed to suppliers.</p></div>
          <div class="page-actions">
            <button class="btn btn-outline" id="supplier-export"><i data-lucide="file-down"></i> Export</button>
            ${canManage() ? `<button class="btn btn-primary" id="new-supplier"><i data-lucide="truck"></i> New supplier</button>` : ''}
          </div>
        </div>
      </div>
      <div class="kpi-grid" id="supplier-kpis"></div>
      ${UI.searchToolbar({
        placeholder: 'Search supplier, contact, phone…',
        filters: [
          { id: 'supplier-status', label: 'Status', placeholder: 'Active suppliers', options: [
            { value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'all', label: 'All suppliers' }
          ] },
          { id: 'supplier-balance', label: 'Payables', placeholder: 'All balances', options: [
            { value: 'owing', label: 'We owe money' }, { value: 'clear', label: 'Settled' }
          ] }
        ],
        right: `<button class="btn btn-outline" id="supplier-payment"><i data-lucide="banknote"></i> Pay supplier</button>`
      })}
      <div class="panel"><div id="supplier-table"></div><div id="supplier-pager"></div></div>`;

    document.getElementById('search-input').value = state.search;
    Utils.icons(view);
    document.getElementById('new-supplier')?.addEventListener('click', () => openSupplierForm());
    document.getElementById('supplier-export')?.addEventListener('click', exportSuppliers);
    document.getElementById('supplier-payment')?.addEventListener('click', () => chooseSupplierPayment());
    document.getElementById('supplier-status').addEventListener('change', e => { state.status = e.target.value; state.page = 1; refresh(); });
    document.getElementById('supplier-balance').addEventListener('change', e => { state.balance = e.target.value; state.page = 1; refresh(); });
    UI.searchBind(document.getElementById('search-input'), v => { state.search = v; state.page = 1; refresh(); });
    refresh();
  }

  function lastPurchaseFor(supplierId) {
    const list = cache.purchases.filter(p => p.supplierId === supplierId).sort((a, b) => new Date(b.date) - new Date(a.date));
    return list.length ? list[0].date : null;
  }

  function filtered() {
    const q = state.search.trim().toLowerCase();
    return cache.suppliers.filter(s => {
      if (state.status === 'active' && s.status !== 'active') return false;
      if (state.status === 'inactive' && s.status !== 'inactive') return false;
      if (state.status !== 'all' && s.deleted) return false;
      if (state.balance === 'owing' && !(Number(s.outstandingBalance) > 0)) return false;
      if (state.balance === 'clear' && Number(s.outstandingBalance) > 0) return false;
      if (q && ![s.name, s.contactPerson, s.phone, s.email, s.address, s.notes].join(' ').toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function refresh() {
    const all = cache.suppliers;
    const payables = all.reduce((s, v) => s + (Number(v.outstandingBalance) || 0), 0);
    const owing = all.filter(s => Number(s.outstandingBalance) > 0).length;
    const totalPurchases = all.reduce((s, v) => s + (Number(v.totalPurchases) || 0), 0);
    const kpiEl = document.getElementById('supplier-kpis');
    if (kpiEl) {
      kpiEl.innerHTML = [
        UI.kpi({ label: 'Active suppliers', value: Utils.num(all.filter(s => s.status === 'active').length), icon: 'truck', meta: `${all.length} total records` }),
        UI.kpi({ label: 'Payables', value: Utils.money(payables, null, { compact: true }), icon: 'wallet', tone: 'red', meta: 'Money we owe suppliers' }),
        UI.kpi({ label: 'Suppliers to pay', value: Utils.num(owing), icon: 'receipt-text', tone: 'amber', meta: 'With outstanding balances' }),
        UI.kpi({ label: 'Purchase value', value: Utils.money(totalPurchases, null, { compact: true }), icon: 'package-plus', tone: 'navy', meta: 'Lifetime supplier purchases' })
      ].join('');
      Utils.icons(kpiEl);
    }

    const rows = Utils.sortBy(filtered(), s => [Number(s.outstandingBalance) > 0 ? 1 : 0, s.name], 'desc');
    const page = Utils.paginate(rows, state.page, state.perPage);
    state.page = page.page;
    const tableEl = document.getElementById('supplier-table');
    tableEl.innerHTML = UI.table({
      columns: [
        { key: 'name', label: 'Supplier', render: s => `<div class="cell-main">${UI.avatar(s.name)}<div><strong>${Utils.escapeHTML(s.name)}</strong><small>${Utils.escapeHTML(s.contactPerson || s.phone || 'No contact')}</small></div></div>` },
        { key: 'phone', label: 'Phone', render: s => `<span class="muted small">${Utils.escapeHTML(s.phone || '—')}</span>` },
        { key: 'totalPurchases', label: 'Purchases', align: 'right', render: s => Utils.money(s.totalPurchases) },
        { key: 'outstandingBalance', label: 'Balance owed', align: 'right', render: s => Number(s.outstandingBalance) > 0 ? `<strong class="text-danger">${Utils.money(s.outstandingBalance)}</strong>` : `<span class="muted">${Utils.money(0)}</span>` },
        { key: 'paymentTerms', label: 'Terms', render: s => Utils.escapeHTML(s.paymentTerms || '—') },
        { key: 'last', label: 'Last purchase', render: s => { const d = lastPurchaseFor(s.id); return d ? Utils.formatDate(d) : '—'; } },
        { key: 'status', label: 'Status', render: s => Utils.statusBadge(s.status || 'active') },
        {
          key: 'actions', label: '', align: 'right', render: s => `<div class="row-actions">
            <button class="icon-btn sm" data-view="${s.id}" title="View supplier"><i data-lucide="eye"></i></button>
            ${canManage() ? `<button class="icon-btn sm" data-edit="${s.id}" title="Edit"><i data-lucide="pencil"></i></button>
            ${Number(s.outstandingBalance) > 0 ? `<button class="icon-btn sm" data-pay="${s.id}" title="Pay supplier"><i data-lucide="banknote"></i></button>` : ''}
            <button class="icon-btn sm danger" data-deactivate="${s.id}" title="Deactivate"><i data-lucide="archive"></i></button>` : ''}
          </div>`
        }
      ],
      rows: page.items,
      emptyIcon: 'truck', emptyTitle: 'No suppliers found', emptyMessage: 'Add a supplier or adjust your filters.'
    });
    document.getElementById('supplier-pager').innerHTML = UI.pagination(page.total, page.page, state.perPage);
    Utils.icons(tableEl);
    Utils.icons(document.getElementById('supplier-pager'));
    tableEl.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => showSupplier(b.dataset.view)));
    tableEl.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openSupplierForm(cache.suppliers.find(s => s.id === b.dataset.edit))));
    tableEl.querySelectorAll('[data-pay]').forEach(b => b.addEventListener('click', () => payFlow(b.dataset.pay)));
    tableEl.querySelectorAll('[data-deactivate]').forEach(b => b.addEventListener('click', () => deactivate(b.dataset.deactivate)));
    UI.bindPagination(document.getElementById('supplier-pager'), p => { state.page = p; refresh(); });
  }

  function openSupplierForm(supplier) {
    if (!Auth.require('suppliers.manage')) return;
    const editing = !!supplier;
    UI.openForm({
      title: editing ? 'Edit supplier' : 'New supplier',
      subtitle: editing ? supplier.name : 'Capture vendor contact and payment terms.',
      fields: [
        { name: 'name', label: 'Supplier / business name', required: true, value: supplier?.name || '' },
        { name: 'contactPerson', label: 'Contact person', value: supplier?.contactPerson || '' },
        { name: 'phone', label: 'Telephone', type: 'tel', value: supplier?.phone || '' },
        { name: 'email', label: 'Email', type: 'email', value: supplier?.email || '' },
        { name: 'paymentTerms', label: 'Payment terms', placeholder: 'e.g. Cash on delivery, Net 30', value: supplier?.paymentTerms || '' },
        { name: 'taxNumber', label: 'TIN / tax number', value: supplier?.taxNumber || '' },
        { name: 'category', label: 'Main category supplied', value: supplier?.category || '' },
        { name: 'status', label: 'Status', type: 'select', options: [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }], value: supplier?.status || 'active' },
        { name: 'address', label: 'Address', value: supplier?.address || '', span: 2 },
        { name: 'notes', label: 'Notes', type: 'textarea', span: 2, rows: 2, value: supplier?.notes || '' }
      ],
      submitText: editing ? 'Save changes' : 'Add supplier',
      onSubmit: async data => {
        if (!data.name.trim()) throw new Error('Supplier name is required.');
        if (data.email && !Utils.isEmail(data.email)) throw new Error('Enter a valid email address.');
        await DB.save('suppliers', {
          id: supplier?.id, name: data.name.trim(), contactPerson: data.contactPerson,
          phone: data.phone, email: data.email, paymentTerms: data.paymentTerms,
          taxNumber: data.taxNumber, category: data.category, status: data.status,
          address: data.address, notes: data.notes,
          totalPurchases: supplier?.totalPurchases || 0,
          outstandingBalance: supplier?.outstandingBalance || 0
        });
        Utils.toast('success', editing ? 'Supplier updated' : 'Supplier added', data.name);
        document.querySelector('.modal-backdrop')?.remove();
        document.body.style.overflow = '';
        App.router();
      }
    });
  }

  async function showSupplier(supplierId) {
    const supplier = cache.suppliers.find(s => s.id === supplierId) || await DB.db.suppliers.get(supplierId);
    if (!supplier) return;
    const purchases = cache.purchases.filter(p => p.supplierId === supplierId).sort((a, b) => new Date(b.date) - new Date(a.date));
    const payments = cache.payments.filter(p => p.entityId === supplierId).sort((a, b) => new Date(b.date) - new Date(a.date));
    const owed = Number(supplier.outstandingBalance) || 0;
    const actions = canManage() ? `
      ${owed > 0 ? `<button class="btn btn-primary" id="supplier-pay"><i data-lucide="banknote"></i> Pay supplier</button>` : ''}
      <button class="btn btn-outline" id="supplier-edit"><i data-lucide="pencil"></i> Edit supplier</button>` : '';

    UI.detailModal(supplier.name, `${supplier.contactPerson || 'Vendor'} · ${supplier.phone || 'No phone'}`,
      `<div class="flex items-center gap-8 mb-16">${Utils.statusBadge(supplier.status || 'active')} ${owed > 0 ? `<span class="badge red">Payable ${Utils.money(owed)}</span>` : '<span class="badge green">Settled</span>'}</div>
      <div class="mini-stats mb-16">
        <div class="mini-stat"><div class="label">Lifetime purchases</div><div class="value">${Utils.money(supplier.totalPurchases)}</div></div>
        <div class="mini-stat"><div class="label">Outstanding</div><div class="value">${Utils.money(owed)}</div></div>
        <div class="mini-stat"><div class="label">Purchases</div><div class="value">${purchases.length}</div></div>
      </div>
      <dl class="detail-grid mb-16">
        <div class="detail-item"><div class="dt">Email</div><div class="dd">${Utils.escapeHTML(supplier.email || '—')}</div></div>
        <div class="detail-item"><div class="dt">Payment terms</div><div class="dd">${Utils.escapeHTML(supplier.paymentTerms || '—')}</div></div>
        <div class="detail-item"><div class="dt">TIN / tax number</div><div class="dd">${Utils.escapeHTML(supplier.taxNumber || '—')}</div></div>
        <div class="detail-item"><div class="dt">Category</div><div class="dd">${Utils.escapeHTML(supplier.category || '—')}</div></div>
        <div class="detail-item full"><div class="dt">Address</div><div class="dd">${Utils.escapeHTML(supplier.address || '—')}</div></div>
        <div class="detail-item full"><div class="dt">Notes</div><div class="dd">${Utils.escapeHTML(supplier.notes || '—')}</div></div>
      </dl>
      <h4 class="mb-8">Purchase history (${purchases.length})</h4>
      <div class="table-wrap mb-16"><table class="data-table" style="min-width:0"><thead><tr><th>Purchase</th><th>Date</th><th class="num">Total</th><th class="num">Paid</th><th class="num">Balance</th><th>Status</th></tr></thead><tbody>
        ${purchases.length ? purchases.slice(0, 20).map(p => `<tr><td class="mono">${Utils.escapeHTML(p.purchaseNo)}</td><td>${Utils.formatDate(p.date)}</td><td class="num">${Utils.money(p.total)}</td><td class="num">${Utils.money(p.amountPaid)}</td><td class="num">${Utils.money(p.outstandingBalance)}</td><td>${Utils.statusBadge(p.status)}</td></tr>`).join('') : '<tr><td colspan="6" class="text-center muted" style="padding:16px">No purchases yet</td></tr>'}
      </tbody></table></div>
      <h4 class="mb-8">Payments made (${payments.length})</h4>
      <div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>Date</th><th>Method</th><th>Reference</th><th class="num">Amount</th></tr></thead><tbody>
        ${payments.length ? payments.slice(0, 20).map(p => `<tr><td>${Utils.formatDate(p.date)}</td><td>${Utils.escapeHTML(p.method || '—')}</td><td>${Utils.escapeHTML(p.reference || '—')}</td><td class="num">${Utils.money(p.amount)}</td></tr>`).join('') : '<tr><td colspan="4" class="text-center muted" style="padding:16px">No payments recorded</td></tr>'}
      </tbody></table></div>`,
      actions, 'wide');

    setTimeout(() => {
      document.getElementById('supplier-pay')?.addEventListener('click', () => {
        document.querySelector('.modal-backdrop')?.remove(); payFlow(supplierId);
      });
      document.getElementById('supplier-edit')?.addEventListener('click', () => {
        document.querySelector('.modal-backdrop')?.remove(); openSupplierForm(supplier);
      });
    }, 0);
  }

  function chooseSupplierPayment() {
    if (!Auth.require('suppliers.manage')) return;
    const owing = cache.suppliers.filter(s => Number(s.outstandingBalance) > 0);
    if (!owing.length) { Utils.toast('info', 'No payables', 'No supplier currently has an outstanding balance.'); return; }
    UI.openForm({
      title: 'Pay supplier',
      subtitle: 'Choose the supplier and enter the amount paid.',
      fields: [
        { name: 'supplierId', label: 'Supplier', type: 'select', required: true, options: owing.map(s => ({ value: s.id, label: `${s.name} — owed ${Utils.money(s.outstandingBalance)}` })) },
        { name: 'amount', label: 'Amount paid (UGX)', type: 'number', min: 0.01, required: true },
        { name: 'method', label: 'Payment method', type: 'select', options: ['Cash', 'Mobile Money', 'Bank Transfer', 'Cheque'], value: 'Cash' },
        { name: 'reference', label: 'Reference', placeholder: 'Transaction or cheque number' },
        { name: 'date', label: 'Payment date', type: 'date', value: Utils.todayISO() },
        { name: 'notes', label: 'Note', type: 'textarea', span: 2, rows: 2 }
      ],
      values: { method: 'Cash', date: Utils.todayISO() },
      submitText: 'Record payment',
      async onSubmit(data) { await recordPayment(data.supplierId, data); }
    });
  }

  async function payFlow(supplierId) {
    if (!Auth.require('suppliers.manage')) return;
    const supplier = cache.suppliers.find(s => s.id === supplierId) || await DB.db.suppliers.get(supplierId);
    const remaining = Math.max(0, Number(supplier.outstandingBalance) || 0);
    if (!remaining) { Utils.toast('info', 'Nothing owing', 'This supplier has no outstanding balance.'); return; }
    UI.openForm({
      title: 'Pay supplier',
      subtitle: `${supplier.name} is owed ${Utils.money(remaining)}`,
      fields: [
        { name: 'amount', label: 'Amount paid (UGX)', type: 'number', min: 0.01, required: true, value: remaining },
        { name: 'method', label: 'Payment method', type: 'select', options: ['Cash', 'Mobile Money', 'Bank Transfer', 'Cheque'], value: 'Cash' },
        { name: 'reference', label: 'Reference', placeholder: 'Transaction or cheque number' },
        { name: 'date', label: 'Payment date', type: 'date', value: Utils.todayISO() },
        { name: 'notes', label: 'Note', type: 'textarea', span: 2, rows: 2 }
      ],
      values: { amount: remaining, method: 'Cash', date: Utils.todayISO() },
      submitText: 'Record payment',
      async onSubmit(data) { await recordPayment(supplierId, data); }
    });
  }

  async function recordPayment(supplierId, data) {
    const supplier = await DB.db.suppliers.get(supplierId);
    if (!supplier) throw new Error('Supplier not found.');
    const value = Math.min(Number(supplier.outstandingBalance) || 0, Math.max(0, Number(data.amount) || 0));
    if (!value) throw new Error('Enter a payment amount greater than zero.');
    await DB.recordSupplierPayment(supplierId, value, {
      method: data.method,
      reference: data.reference,
      date: data.date ? Utils.startOfDay(data.date).toISOString() : Utils.nowISO(),
      notes: data.notes
    });
    Utils.toast('success', 'Payment recorded', `${Utils.money(value)} paid to ${supplier.name}.`);
    document.querySelector('.modal-backdrop')?.remove();
    document.body.style.overflow = '';
    App.router();
    App.refreshSyncBadges();
  }

  async function deactivate(supplierId) {
    if (!Auth.require('suppliers.manage')) return;
    const supplier = cache.suppliers.find(s => s.id === supplierId);
    if (!supplier) return;
    if (Number(supplier.outstandingBalance) > 0) {
      Utils.toast('warn', 'Outstanding payable', 'Settle the supplier balance before deactivating.');
      return;
    }
    const done = await UI.confirmDelete({
      title: `Deactivate ${supplier.name}?`,
      message: 'The supplier will be hidden from new purchases. Historical purchase documents are preserved.',
      onConfirm: () => DB.softDelete('suppliers', supplierId, 'Supplier deactivated')
    });
    if (done) App.router();
  }

  function exportSuppliers() {
    UI.exportRows('csv', {
      rows: filtered(), filename: 'ocson-suppliers-' + Utils.todayISO(),
      columns: [
        { key: 'name', label: 'Supplier' }, { key: 'contactPerson', label: 'Contact Person' },
        { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }, { key: 'address', label: 'Address' },
        { key: 'paymentTerms', label: 'Payment Terms' }, { key: 'taxNumber', label: 'TIN' },
        { key: 'totalPurchases', label: 'Total Purchases' }, { key: 'outstandingBalance', label: 'Outstanding Balance' },
        { key: 'status', label: 'Status' }
      ]
    });
  }

  window.Modules.suppliers = {
    title: 'Suppliers',
    subtitle: 'Vendor directory, payables and purchase history',
    render
  };
})();
