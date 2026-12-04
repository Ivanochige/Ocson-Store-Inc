/* ==========================================================================
   Ocson Store Inc — Expenses module
   Operating expense capture, categorisation and reporting inputs.
   ========================================================================== */
(function () {
  'use strict';

  const CATEGORIES = ['Rent', 'Utilities', 'Salaries & Wages', 'Transport', 'Supplies', 'Marketing',
    'Repairs & Maintenance', 'Licences & Taxes', 'Bank Charges', 'Internet & Airtime', 'Other'];

  const state = { search: '', category: '', method: '', from: '', to: '', page: 1, perPage: 12 };
  let rows = [];

  function canManage() { return Auth.can('expenses.manage'); }

  async function render(view, params) {
    state.search = params.q || '';
    state.page = 1;
    rows = await DB.db.expenses.filter(e => !e.deleted).toArray();

    view.innerHTML = `
      <div class="page-intro">
        <div class="section-head">
          <div><h2>Expenses</h2><p>Capture rent, utilities, wages and other operating costs feeding the profit reports.</p></div>
          <div class="page-actions">
            <button class="btn btn-outline" id="expense-export"><i data-lucide="file-down"></i> Export</button>
            ${canManage() ? `<button class="btn btn-primary" id="new-expense"><i data-lucide="plus"></i> Add expense</button>` : ''}
          </div>
        </div>
      </div>
      <div class="kpi-grid" id="expense-kpis"></div>
      ${UI.searchToolbar({
        placeholder: 'Search description, vendor, reference…',
        filters: [
          { id: 'expense-category', label: 'Category', placeholder: 'All categories', options: CATEGORIES.map(c => ({ value: c, label: c })) },
          { id: 'expense-method', label: 'Method', placeholder: 'All methods', options: ['Cash', 'Mobile Money', 'Bank Transfer', 'Cheque', 'Card'].map(m => ({ value: m, label: m })) }
        ],
        extra: UI.dateRangeInputs('expense', '', '')
      })}
      <div class="panel"><div id="expense-table"></div><div id="expense-pager"></div></div>`;

    document.getElementById('search-input').value = state.search;
    Utils.icons(view);
    document.getElementById('new-expense')?.addEventListener('click', () => openExpenseForm());
    document.getElementById('expense-export')?.addEventListener('click', exportExpenses);
    document.getElementById('expense-category').addEventListener('change', e => { state.category = e.target.value; state.page = 1; refresh(); });
    document.getElementById('expense-method').addEventListener('change', e => { state.method = e.target.value; state.page = 1; refresh(); });
    document.getElementById('expense-from').addEventListener('change', e => { state.from = e.target.value; state.page = 1; refresh(); });
    document.getElementById('expense-to').addEventListener('change', e => { state.to = e.target.value; state.page = 1; refresh(); });
    UI.searchBind(document.getElementById('search-input'), v => { state.search = v; state.page = 1; refresh(); });
    refresh();
  }

  function filtered() {
    const q = state.search.trim().toLowerCase();
    const from = state.from ? Utils.startOfDay(state.from).getTime() : null;
    const to = state.to ? Utils.endOfDay(state.to).getTime() : null;
    return rows.filter(e => {
      if (state.category && e.category !== state.category) return false;
      if (state.method && e.paymentMethod !== state.method) return false;
      const time = new Date(e.date).getTime();
      if (from && time < from) return false;
      if (to && time > to) return false;
      if (q && ![e.description, e.category, e.vendor, e.reference, e.notes, e.userName].join(' ').toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function refresh() {
    const all = rows;
    const now = new Date();
    const monthStart = Utils.startOfMonth(now).getTime();
    const todayStart = Utils.startOfDay(now).getTime();
    const monthTotal = all.filter(e => new Date(e.date).getTime() >= monthStart).reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const todayTotal = all.filter(e => new Date(e.date).getTime() >= todayStart).reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const byCat = Utils.groupBy(all, 'category');
    const top = Object.entries(byCat).sort((a, b) => Utils.sumBy(b[1], 'amount') - Utils.sumBy(a[1], 'amount'))[0];
    const kpiEl = document.getElementById('expense-kpis');
    if (kpiEl) {
      kpiEl.innerHTML = [
        UI.kpi({ label: 'This month', value: Utils.money(monthTotal, null, { compact: true }), icon: 'receipt-text', meta: Utils.formatDate(monthStart, { month: 'long', year: 'numeric' }) }),
        UI.kpi({ label: 'Today', value: Utils.money(todayTotal, null, { compact: true }), icon: 'calendar', tone: 'navy', meta: 'Expenses captured today' }),
        UI.kpi({ label: 'Top category', value: top ? Utils.escapeHTML(top[0]) : '—', icon: 'chart-pie', tone: 'purple', meta: top ? Utils.money(Utils.sumBy(top[1], 'amount'), null, { compact: true }) : 'No expenses' }),
        UI.kpi({ label: 'Records', value: Utils.num(all.length), icon: 'database', tone: 'cyan', meta: 'All operating expenses' })
      ].join('');
      Utils.icons(kpiEl);
    }

    const list = Utils.sortBy(filtered(), 'date', 'desc');
    const page = Utils.paginate(list, state.page, state.perPage);
    state.page = page.page;
    const tableEl = document.getElementById('expense-table');
    tableEl.innerHTML = UI.table({
      columns: [
        { key: 'date', label: 'Date', render: e => `<strong>${Utils.formatDate(e.date)}</strong><div class="tiny muted">${Utils.escapeHTML(e.reference || '')}</div>` },
        { key: 'description', label: 'Description', render: e => `${Utils.escapeHTML(e.description || '—')}<div class="tiny muted">${Utils.escapeHTML(e.vendor || '')}</div>` },
        { key: 'category', label: 'Category', render: e => `<span class="tag">${Utils.escapeHTML(e.category || 'Other')}</span>` },
        { key: 'paymentMethod', label: 'Method', render: e => Utils.escapeHTML(e.paymentMethod || 'Cash') },
        { key: 'amount', label: 'Amount', align: 'right', render: e => `<strong>${Utils.money(e.amount)}</strong>` },
        { key: 'userName', label: 'Recorded by', render: e => `<span class="muted small">${Utils.escapeHTML(e.userName || '—')}</span>` },
        {
          key: 'actions', label: '', align: 'right', render: e => `<div class="row-actions">
            ${canManage() ? `<button class="icon-btn sm" data-edit="${e.id}" title="Edit"><i data-lucide="pencil"></i></button>
            <button class="icon-btn sm danger" data-delete="${e.id}" title="Delete"><i data-lucide="trash-2"></i></button>` : '<span class="muted small">—</span>'}
          </div>`
        }
      ],
      rows: page.items,
      emptyIcon: 'receipt-text', emptyTitle: 'No expenses found', emptyMessage: 'Record an expense or adjust your filters.'
    });
    document.getElementById('expense-pager').innerHTML = UI.pagination(page.total, page.page, state.perPage);
    Utils.icons(tableEl);
    Utils.icons(document.getElementById('expense-pager'));
    tableEl.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openExpenseForm(rows.find(e => e.id === b.dataset.edit))));
    tableEl.querySelectorAll('[data-delete]').forEach(b => b.addEventListener('click', () => removeExpense(b.dataset.delete)));
    UI.bindPagination(document.getElementById('expense-pager'), p => { state.page = p; refresh(); });
  }

  function categoryOptions() {
    const saved = [...new Set(rows.map(e => e.category).filter(Boolean))];
    return [...new Set([...CATEGORIES, ...saved])].sort();
  }

  function openExpenseForm(expense) {
    if (!Auth.require('expenses.manage')) return;
    const editing = !!expense;
    UI.openForm({
      title: editing ? 'Edit expense' : 'Add expense',
      subtitle: editing ? expense.description : 'Every expense feeds the profitability reports.',
      fields: [
        { name: 'date', label: 'Expense date', type: 'date', required: true, value: expense?.date ? Utils.dateKey(expense.date) : Utils.todayISO() },
        { name: 'category', label: 'Category', type: 'select', required: true, options: categoryOptions().map(c => ({ value: c, label: c })), value: expense?.category || 'Other' },
        { name: 'description', label: 'Description', required: true, value: expense?.description || '', placeholder: 'What was the expense for?' },
        { name: 'amount', label: 'Amount (UGX)', type: 'number', min: 0.01, required: true, value: expense?.amount ?? '' },
        { name: 'paymentMethod', label: 'Payment method', type: 'select', options: ['Cash', 'Mobile Money', 'Bank Transfer', 'Cheque', 'Card'], value: expense?.paymentMethod || 'Cash' },
        { name: 'vendor', label: 'Paid to / vendor', value: expense?.vendor || '' },
        { name: 'reference', label: 'Reference', value: expense?.reference || '', placeholder: 'Receipt or voucher number' },
        { name: 'notes', label: 'Notes', type: 'textarea', span: 2, rows: 2, value: expense?.notes || '' }
      ],
      submitText: editing ? 'Save changes' : 'Add expense',
      async onSubmit(data) {
        const amount = Number(data.amount);
        if (!amount || amount <= 0) throw new Error('Enter an expense amount greater than zero.');
        await DB.save('expenses', {
          id: expense?.id,
          date: Utils.startOfDay(data.date).toISOString(),
          category: data.category,
          description: data.description.trim(),
          amount: Utils.round2(amount),
          paymentMethod: data.paymentMethod,
          vendor: data.vendor,
          reference: data.reference,
          notes: data.notes,
          userId: expense?.userId || (Auth.user()?.id || 'system'),
          userName: expense?.userName || (Auth.user()?.name || 'System')
        });
        Utils.toast('success', editing ? 'Expense updated' : 'Expense recorded', `${data.description} · ${Utils.money(amount)}`);
        document.querySelector('.modal-backdrop')?.remove();
        document.body.style.overflow = '';
        App.router();
      }
    });
  }

  async function removeExpense(expenseId) {
    if (!Auth.require('expenses.manage')) return;
    const expense = rows.find(e => e.id === expenseId);
    if (!expense) return;
    const done = await Utils.confirmAction({
      title: 'Delete this expense?',
      message: `${expense.description} · ${Utils.money(expense.amount)}. The record will be hidden from reports but kept in the audit trail.`,
      confirmText: 'Delete expense', danger: true
    });
    if (!done) return;
    await DB.softDelete('expenses', expenseId, 'Expense deleted');
    Utils.toast('success', 'Expense deleted', expense.description);
    App.router();
  }

  function exportExpenses() {
    const list = filtered();
    const columns = [
      { key: 'date', label: 'Date', value: e => Utils.formatDate(e.date) },
      { key: 'category', label: 'Category' }, { key: 'description', label: 'Description' },
      { key: 'vendor', label: 'Vendor' }, { key: 'amount', label: 'Amount' },
      { key: 'paymentMethod', label: 'Payment Method' }, { key: 'reference', label: 'Reference' },
      { key: 'notes', label: 'Notes' }, { key: 'userName', label: 'Recorded By' }
    ];
    const total = list.reduce((s, e) => s + (Number(e.amount) || 0), 0);
    UI.exportRows('csv', { rows: list, filename: 'ocson-expenses-' + Utils.todayISO(), columns });
    Utils.toast('info', 'Expense export ready', `${list.length} expense(s) · ${Utils.money(total)} total.`);
  }

  window.Modules.expenses = {
    title: 'Expenses',
    subtitle: 'Operating costs and expense tracking',
    render
  };
})();
