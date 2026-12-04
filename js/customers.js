/* ==========================================================================
   Ocson Store Inc — Customers module
   Customer directory, purchase history, receivables and balance payments.
   ========================================================================== */
(function () {
  'use strict';

  const state = { search: '', status: 'active', balance: '', page: 1, perPage: 12 };
  let cache = { customers: [], sales: [], payments: [] };

  function canManage() { return Auth.can('customers.manage'); }

  async function render(view, params) {
    state.search = params.q || '';
    state.page = 1;
    const [customers, sales, payments] = await Promise.all([
      DB.db.customers.toArray(), DB.db.sales.toArray(), DB.db.payments.toArray()
    ]);
    cache.customers = customers.filter(c => !c.deleted);
    cache.sales = sales.filter(s => s.status !== 'voided');
    cache.payments = payments.filter(p => p.entityType === 'customer');

    view.innerHTML = `
      <div class="page-intro">
        <div class="section-head">
          <div><h2>Customers</h2><p>Know every buyer, their purchase history and what they still owe the store.</p></div>
          <div class="page-actions">
            <button class="btn btn-outline" id="customer-export"><i data-lucide="file-down"></i> Export</button>
            ${canManage() ? `<button class="btn btn-primary" id="new-customer"><i data-lucide="user-plus"></i> New customer</button>` : ''}
          </div>
        </div>
      </div>
      <div class="kpi-grid" id="customer-kpis"></div>
      ${UI.searchToolbar({
        placeholder: 'Search name, phone, email…',
        filters: [
          { id: 'customer-status', label: 'Status', placeholder: 'Active customers', options: [
            { value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'all', label: 'All customers' }
          ] },
          { id: 'customer-balance', label: 'Balance', placeholder: 'All balances', options: [
            { value: 'owing', label: 'Owing money' }, { value: 'clear', label: 'Settled' }
          ] }
        ],
        right: `<button class="btn btn-outline" id="customer-payment"><i data-lucide="banknote"></i> Record payment</button>`
      })}
      <div class="panel"><div id="customer-table"></div><div id="customer-pager"></div></div>`;

    document.getElementById('search-input').value = state.search;
    Utils.icons(view);
    document.getElementById('new-customer')?.addEventListener('click', openCustomerForm);
    document.getElementById('customer-export')?.addEventListener('click', exportCustomers);
    document.getElementById('customer-payment')?.addEventListener('click', () => chooseCustomerPayment());
    document.getElementById('customer-status').addEventListener('change', e => { state.status = e.target.value; state.page = 1; refresh(); });
    document.getElementById('customer-balance').addEventListener('change', e => { state.balance = e.target.value; state.page = 1; refresh(); });
    UI.searchBind(document.getElementById('search-input'), v => { state.search = v; state.page = 1; refresh(); });
    refresh();
  }

  function filtered() {
    const q = state.search.trim().toLowerCase();
    return cache.customers.filter(c => {
      if (state.status === 'active' && c.status !== 'active') return false;
      if (state.status === 'inactive' && c.status !== 'inactive') return false;
      if (state.status !== 'all' && c.deleted) return false;
      if (state.balance === 'owing' && !(Number(c.outstandingBalance) > 0)) return false;
      if (state.balance === 'clear' && Number(c.outstandingBalance) > 0) return false;
      if (q && ![c.name, c.phone, c.email, c.address, c.notes].join(' ').toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function refresh() {
    const all = cache.customers;
    const receivables = all.reduce((s, c) => s + (Number(c.outstandingBalance) || 0), 0);
    const owing = all.filter(c => Number(c.outstandingBalance) > 0).length;
    const totalPurchases = all.reduce((s, c) => s + (Number(c.totalPurchases) || 0), 0);
    const kpiEl = document.getElementById('customer-kpis');
    if (kpiEl) {
      kpiEl.innerHTML = [
        UI.kpi({ label: 'Customers', value: Utils.num(all.filter(c => c.status === 'active').length), icon: 'users', meta: `${all.length} total records` }),
        UI.kpi({ label: 'Receivables', value: Utils.money(receivables, null, { compact: true }), icon: 'hand-coins', tone: 'amber', meta: 'Outstanding customer balances' }),
        UI.kpi({ label: 'Customers owing', value: Utils.num(owing), icon: 'receipt', tone: 'red', meta: 'Need follow-up' }),
        UI.kpi({ label: 'Lifetime purchases', value: Utils.money(totalPurchases, null, { compact: true }), icon: 'trending-up', tone: 'navy', meta: 'All recorded customer sales' })
      ].join('');
      Utils.icons(kpiEl);
    }

    const rows = Utils.sortBy(filtered(), c => [Number(c.outstandingBalance) > 0 ? 1 : 0, c.name], 'desc');
    const page = Utils.paginate(rows, state.page, state.perPage);
    state.page = page.page;
    const tableEl = document.getElementById('customer-table');
    tableEl.innerHTML = UI.table({
      columns: [
        { key: 'name', label: 'Customer', render: c => `<div class="cell-main">${UI.avatar(c.name)}<div><strong>${Utils.escapeHTML(c.name)}</strong><small>${Utils.escapeHTML(c.phone || 'No phone')} · ${Utils.escapeHTML(c.customerType || 'retail')}</small></div></div>` },
        { key: 'email', label: 'Email', render: c => `<span class="muted small">${Utils.escapeHTML(c.email || '—')}</span>` },
        { key: 'totalPurchases', label: 'Purchases', align: 'right', render: c => Utils.money(c.totalPurchases) },
        { key: 'outstandingBalance', label: 'Balance', align: 'right', render: c => Number(c.outstandingBalance) > 0 ? `<strong class="text-danger">${Utils.money(c.outstandingBalance)}</strong>` : `<span class="muted">${Utils.money(0)}</span>` },
        { key: 'creditLimit', label: 'Credit limit', align: 'right', render: c => c.creditLimit ? Utils.money(c.creditLimit) : '—' },
        { key: 'lastPurchaseAt', label: 'Last purchase', render: c => c.lastPurchaseAt ? Utils.formatDate(c.lastPurchaseAt) : '—' },
        { key: 'status', label: 'Status', render: c => Utils.statusBadge(c.status || 'active') },
        {
          key: 'actions', label: '', align: 'right', render: c => `<div class="row-actions">
            <button class="icon-btn sm" data-view="${c.id}" title="View customer"><i data-lucide="eye"></i></button>
            ${canManage() ? `<button class="icon-btn sm" data-edit="${c.id}" title="Edit"><i data-lucide="pencil"></i></button>
            ${Number(c.outstandingBalance) > 0 ? `<button class="icon-btn sm" data-pay="${c.id}" title="Record payment"><i data-lucide="banknote"></i></button>` : ''}
            <button class="icon-btn sm danger" data-deactivate="${c.id}" title="Deactivate"><i data-lucide="user-x"></i></button>` : ''}
          </div>`
        }
      ],
      rows: page.items,
      emptyIcon: 'users', emptyTitle: 'No customers found', emptyMessage: 'Add a customer or adjust your filters.'
    });
    document.getElementById('customer-pager').innerHTML = UI.pagination(page.total, page.page, state.perPage);
    Utils.icons(tableEl);
    Utils.icons(document.getElementById('customer-pager'));
    tableEl.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => showCustomer(b.dataset.view)));
    tableEl.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openCustomerForm(cache.customers.find(c => c.id === b.dataset.edit))));
    tableEl.querySelectorAll('[data-pay]').forEach(b => b.addEventListener('click', () => payFlow(b.dataset.pay)));
    tableEl.querySelectorAll('[data-deactivate]').forEach(b => b.addEventListener('click', () => deactivate(b.dataset.deactivate)));
    UI.bindPagination(document.getElementById('customer-pager'), p => { state.page = p; refresh(); });
  }

  function openCustomerForm(customer) {
    if (!Auth.require('customers.manage')) return;
    const editing = !!customer;
    UI.openForm({
      title: editing ? 'Edit customer' : 'New customer',
      subtitle: editing ? customer.name : 'Capture contact details and credit terms.',
      fields: [
        { name: 'name', label: 'Full name', required: true, value: customer?.name || '' },
        { name: 'phone', label: 'Telephone', type: 'tel', value: customer?.phone || '' },
        { name: 'email', label: 'Email', type: 'email', value: customer?.email || '' },
        { name: 'customerType', label: 'Customer type', type: 'select', options: [
          { value: 'retail', label: 'Retail' }, { value: 'wholesale', label: 'Wholesale' }, { value: 'corporate', label: 'Corporate' }, { value: 'walk_in', label: 'Walk-in' }
        ], value: customer?.customerType || 'retail' },
        { name: 'creditLimit', label: 'Credit limit (UGX)', type: 'number', min: 0, value: customer?.creditLimit ?? 0 },
        { name: 'status', label: 'Status', type: 'select', options: [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }], value: customer?.status || 'active' },
        { name: 'address', label: 'Address', value: customer?.address || '', span: 2 },
        { name: 'notes', label: 'Notes', type: 'textarea', span: 2, rows: 2, value: customer?.notes || '' }
      ],
      submitText: editing ? 'Save changes' : 'Add customer',
      onSubmit: async data => {
        if (!data.name.trim()) throw new Error('Customer name is required.');
        if (data.email && !Utils.isEmail(data.email)) throw new Error('Enter a valid email address.');
        await DB.save('customers', {
          id: customer?.id, name: data.name.trim(), phone: data.phone, email: data.email,
          customerType: data.customerType, creditLimit: Number(data.creditLimit) || 0,
          status: data.status, address: data.address, notes: data.notes,
          totalPurchases: customer?.totalPurchases || 0,
          outstandingBalance: customer?.outstandingBalance || 0,
          lastPurchaseAt: customer?.lastPurchaseAt || null
        });
        Utils.toast('success', editing ? 'Customer updated' : 'Customer added', data.name);
        document.querySelector('.modal-backdrop')?.remove();
        document.body.style.overflow = '';
        App.router();
      }
    });
  }

  async function showCustomer(customerId) {
    const customer = cache.customers.find(c => c.id === customerId) || await DB.db.customers.get(customerId);
    if (!customer) return;
    const sales = cache.sales.filter(s => s.customerId === customerId).sort((a, b) => new Date(b.date) - new Date(a.date));
    const payments = cache.payments.filter(p => p.entityId === customerId).sort((a, b) => new Date(b.date) - new Date(a.date));
    const owed = Number(customer.outstandingBalance) || 0;
    const actions = canManage() ? `
      ${owed > 0 ? `<button class="btn btn-primary" id="customer-pay"><i data-lucide="banknote"></i> Record payment</button>` : ''}
      <button class="btn btn-outline" id="customer-edit"><i data-lucide="pencil"></i> Edit customer</button>` : '';

    UI.detailModal(customer.name, `${customer.phone || 'No phone'} · ${Utils.escapeHTML(customer.customerType || 'retail')}`,
      `<div class="flex items-center gap-8 mb-16">${Utils.statusBadge(customer.status || 'active')} ${owed > 0 ? `<span class="badge red">Owes ${Utils.money(owed)}</span>` : '<span class="badge green">Settled</span>'}</div>
      <div class="mini-stats mb-16">
        <div class="mini-stat"><div class="label">Lifetime purchases</div><div class="value">${Utils.money(customer.totalPurchases)}</div></div>
        <div class="mini-stat"><div class="label">Outstanding</div><div class="value">${Utils.money(owed)}</div></div>
        <div class="mini-stat"><div class="label">Last purchase</div><div class="value">${customer.lastPurchaseAt ? Utils.formatDate(customer.lastPurchaseAt) : '—'}</div></div>
      </div>
      <dl class="detail-grid mb-16">
        <div class="detail-item"><div class="dt">Email</div><div class="dd">${Utils.escapeHTML(customer.email || '—')}</div></div>
        <div class="detail-item"><div class="dt">Credit limit</div><div class="dd">${customer.creditLimit ? Utils.money(customer.creditLimit) : '—'}</div></div>
        <div class="detail-item full"><div class="dt">Address</div><div class="dd">${Utils.escapeHTML(customer.address || '—')}</div></div>
        <div class="detail-item full"><div class="dt">Notes</div><div class="dd">${Utils.escapeHTML(customer.notes || '—')}</div></div>
      </dl>
      <h4 class="mb-8">Purchase history (${sales.length})</h4>
      <div class="table-wrap mb-16"><table class="data-table" style="min-width:0"><thead><tr><th>Receipt</th><th>Date</th><th class="num">Total</th><th class="num">Paid</th><th class="num">Balance</th><th>Status</th></tr></thead><tbody>
        ${sales.length ? sales.slice(0, 20).map(s => `<tr><td class="mono">${Utils.escapeHTML(s.receiptNo)}</td><td>${Utils.formatDate(s.date)}</td><td class="num">${Utils.money(s.total)}</td><td class="num">${Utils.money(s.amountPaid)}</td><td class="num">${Utils.money(s.outstandingBalance)}</td><td>${Utils.statusBadge(s.status)}</td></tr>`).join('') : '<tr><td colspan="6" class="text-center muted" style="padding:16px">No purchases yet</td></tr>'}
      </tbody></table></div>
      <h4 class="mb-8">Balance payments (${payments.length})</h4>
      <div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>Date</th><th>Method</th><th>Reference</th><th class="num">Amount</th></tr></thead><tbody>
        ${payments.length ? payments.slice(0, 20).map(p => `<tr><td>${Utils.formatDate(p.date)}</td><td>${Utils.escapeHTML(p.method || '—')}</td><td>${Utils.escapeHTML(p.reference || '—')}</td><td class="num">${Utils.money(p.amount)}</td></tr>`).join('') : '<tr><td colspan="4" class="text-center muted" style="padding:16px">No balance payments recorded</td></tr>'}
      </tbody></table></div>`,
      actions, 'wide');

    setTimeout(() => {
      document.getElementById('customer-pay')?.addEventListener('click', () => {
        document.querySelector('.modal-backdrop')?.remove(); payFlow(customerId);
      });
      document.getElementById('customer-edit')?.addEventListener('click', () => {
        document.querySelector('.modal-backdrop')?.remove(); openCustomerForm(customer);
      });
    }, 0);
  }

  function chooseCustomerPayment() {
    if (!Auth.require('customers.manage')) return;
    const owing = cache.customers.filter(c => Number(c.outstandingBalance) > 0);
    if (!owing.length) { Utils.toast('info', 'No balances', 'No customer currently owes money.'); return; }
    UI.openForm({
      title: 'Record customer payment',
      subtitle: 'Choose the customer and enter the amount received.',
      fields: [
        { name: 'customerId', label: 'Customer', type: 'select', required: true, options: owing.map(c => ({ value: c.id, label: `${c.name} — owes ${Utils.money(c.outstandingBalance)}` })) },
        { name: 'amount', label: 'Amount received (UGX)', type: 'number', min: 0.01, required: true },
        { name: 'method', label: 'Payment method', type: 'select', options: ['Cash', 'Mobile Money', 'Bank Transfer', 'Cheque'], value: 'Cash' },
        { name: 'reference', label: 'Reference', placeholder: 'Receipt or transaction reference' },
        { name: 'date', label: 'Payment date', type: 'date', value: Utils.todayISO() },
        { name: 'notes', label: 'Note', type: 'textarea', span: 2, rows: 2 }
      ],
      values: { method: 'Cash', date: Utils.todayISO() },
      submitText: 'Record payment',
      async onSubmit(data) { await recordPayment(data.customerId, data); }
    });
  }

  async function payFlow(customerId) {
    if (!Auth.require('customers.manage')) return;
    const customer = cache.customers.find(c => c.id === customerId) || await DB.db.customers.get(customerId);
    const remaining = Math.max(0, Number(customer.outstandingBalance) || 0);
    if (!remaining) { Utils.toast('info', 'Nothing owing', 'This customer has no outstanding balance.'); return; }
    UI.openForm({
      title: 'Record customer payment',
      subtitle: `${customer.name} owes ${Utils.money(remaining)}`,
      fields: [
        { name: 'amount', label: 'Amount received (UGX)', type: 'number', min: 0.01, required: true, value: remaining },
        { name: 'method', label: 'Payment method', type: 'select', options: ['Cash', 'Mobile Money', 'Bank Transfer', 'Cheque'], value: 'Cash' },
        { name: 'reference', label: 'Reference', placeholder: 'Receipt or transaction reference' },
        { name: 'date', label: 'Payment date', type: 'date', value: Utils.todayISO() },
        { name: 'notes', label: 'Note', type: 'textarea', span: 2, rows: 2 }
      ],
      values: { amount: remaining, method: 'Cash', date: Utils.todayISO() },
      submitText: 'Record payment',
      async onSubmit(data) { await recordPayment(customerId, data); }
    });
  }

  async function recordPayment(customerId, data) {
    const customer = await DB.db.customers.get(customerId);
    if (!customer) throw new Error('Customer not found.');
    const value = Math.min(Number(customer.outstandingBalance) || 0, Math.max(0, Number(data.amount) || 0));
    if (!value) throw new Error('Enter a payment amount greater than zero.');
    await DB.recordCustomerPayment(customerId, value, {
      method: data.method,
      reference: data.reference,
      date: data.date ? Utils.startOfDay(data.date).toISOString() : Utils.nowISO(),
      notes: data.notes
    });
    Utils.toast('success', 'Payment recorded', `${Utils.money(value)} received from ${customer.name}.`);
    document.querySelector('.modal-backdrop')?.remove();
    document.body.style.overflow = '';
    App.router();
    App.refreshSyncBadges();
  }

  async function deactivate(customerId) {
    if (!Auth.require('customers.manage')) return;
    const customer = cache.customers.find(c => c.id === customerId);
    if (!customer) return;
    if (Number(customer.outstandingBalance) > 0) {
      Utils.toast('warn', 'Outstanding balance', 'Settle or write off the customer balance before deactivating.');
      return;
    }
    const done = await UI.confirmDelete({
      title: `Deactivate ${customer.name}?`,
      message: 'The customer will be hidden from new sales. Historical sales and receipts are preserved.',
      onConfirm: () => DB.softDelete('customers', customerId, 'Customer deactivated')
    });
    if (done) App.router();
  }

  function exportCustomers() {
    UI.exportRows('csv', {
      rows: filtered(), filename: 'ocson-customers-' + Utils.todayISO(),
      columns: [
        { key: 'name', label: 'Customer' }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' },
        { key: 'customerType', label: 'Type' }, { key: 'address', label: 'Address' },
        { key: 'totalPurchases', label: 'Total Purchases' }, { key: 'outstandingBalance', label: 'Outstanding Balance' },
        { key: 'creditLimit', label: 'Credit Limit' },
        { key: 'lastPurchaseAt', label: 'Last Purchase', value: c => c.lastPurchaseAt ? Utils.formatDate(c.lastPurchaseAt) : '' },
        { key: 'status', label: 'Status' }
      ]
    });
  }

  window.Modules.customers = {
    title: 'Customers',
    subtitle: 'Customer directory, balances and purchase history',
    render
  };
})();
