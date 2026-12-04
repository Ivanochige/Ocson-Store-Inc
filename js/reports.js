/* ==========================================================================
   Ocson Store Inc — Reports module
   Business reporting derived entirely from local transactions. No hardcoded
   statistics: every figure is computed from sales, items, stock, expenses,
   payments, purchases and customer balances.
   ========================================================================== */
(function () {
  'use strict';

  const REPORTS = {
    sales: { label: 'Sales summary', icon: 'shopping-cart', desc: 'Revenue, discounts, refunds, cost of goods and gross profit.' },
    products: { label: 'Product performance', icon: 'package-search', desc: 'Best sellers by quantity, revenue, cost and profit.' },
    inventory: { label: 'Inventory valuation', icon: 'boxes', desc: 'Current stock at cost and retail value with low-stock flags.' },
    financial: { label: 'Profit & loss', icon: 'landmark', desc: 'Net revenue, cost of goods, operating expenses and net profit.' },
    expenses: { label: 'Expense breakdown', icon: 'receipt-text', desc: 'Operating expenses grouped by category and payment method.' },
    customers: { label: 'Customer balances', icon: 'users', desc: 'Lifetime purchases and outstanding receivables.' },
    suppliers: { label: 'Supplier balances', icon: 'truck', desc: 'Lifetime purchases and outstanding payables.' },
    payments: { label: 'Payments', icon: 'banknote', desc: 'Money collected and paid out by method and reference.' },
    movements: { label: 'Stock movements', icon: 'arrow-left-right', desc: 'Stock added and removed, by reason and product.' },
    returns: { label: 'Returns & refunds', icon: 'undo-2', desc: 'Customer returns, refund value and restocked items.' }
  };

  const PRESETS = [
    { key: 'today', label: 'Today' }, { key: '7d', label: '7 days' }, { key: '30d', label: '30 days' },
    { key: 'thisMonth', label: 'This month' }, { key: 'lastMonth', label: 'Last month' },
    { key: 'thisYear', label: 'This year' }, { key: 'all', label: 'All time' }
  ];

  const state = { type: 'sales', preset: '30d', from: '', to: '', chart: null, report: null };
  let data = null;

  function badgeTone(n) { return n > 0 ? 'green' : 'grey'; }

  function inRange(value, from, to) {
    const t = new Date(value).getTime();
    if (from !== null && t < from) return false;
    if (to !== null && t > to) return false;
    return true;
  }

  function currentRange() {
    if (state.preset === 'custom') {
      return {
        from: state.from ? Utils.startOfDay(state.from) : null,
        to: state.to ? Utils.endOfDay(state.to) : null,
        label: `${state.from ? Utils.formatDate(state.from) : 'Start'} – ${state.to ? Utils.formatDate(state.to) : 'Today'}`
      };
    }
    if (state.preset === 'all') return { from: null, to: null, label: 'All time' };
    const range = Utils.rangePreset(state.preset);
    const label = (PRESETS.find(p => p.key === state.preset) || {}).label || 'Selected period';
    return { from: range.from, to: range.to, label: label + ' · ' + Utils.formatDate(range.from) + ' – ' + Utils.formatDate(range.to) };
  }

  async function loadData() {
    const [sales, items, products, expenses, customers, suppliers, payments, returns, movements, purchases, purchaseItems] = await Promise.all([
      DB.db.sales.toArray(), DB.db.sale_items.toArray(), DB.db.products.toArray(),
      DB.db.expenses.toArray(), DB.db.customers.toArray(), DB.db.suppliers.toArray(),
      DB.db.payments.toArray(), DB.db.returns.toArray(), DB.db.stock_movements.toArray(),
      DB.db.purchases.toArray(), DB.db.purchase_items.toArray()
    ]);
    return {
      sales: sales.filter(s => s.status !== 'voided'),
      items, products: products.filter(p => !p.deleted),
      expenses: expenses.filter(e => !e.deleted),
      customers: customers.filter(c => !c.deleted),
      suppliers: suppliers.filter(s => !s.deleted),
      payments, returns, movements,
      purchases: purchases.filter(p => p.status !== 'cancelled'), purchaseItems
    };
  }

  async function render(view, params) {
    data = await loadData();

    view.innerHTML = `
      <div class="page-intro">
        <div class="section-head">
          <div><h2>Business reports</h2><p>Analyse sales, stock, profit and balances. Every number is derived from your local transactions.</p></div>
        </div>
      </div>
      <div class="report-cards" id="report-cards">
        ${Object.entries(REPORTS).map(([key, r]) => `<button class="report-card" data-report="${key}">
          <div class="rc-icon"><i data-lucide="${r.icon}"></i></div>
          <h4>${Utils.escapeHTML(r.label)}</h4><p>${Utils.escapeHTML(r.desc)}</p>
        </button>`).join('')}
      </div>
      <div class="panel">
        <div class="report-toolbar" style="padding:14px 16px;border-bottom:1px solid var(--border);margin-bottom:0">
          <div class="segmented" id="report-presets">
            ${PRESETS.map(p => `<button data-preset="${p.key}" class="${state.preset === p.key ? 'active' : ''}">${p.label}</button>`).join('')}
          </div>
          <input type="date" class="filter-date" id="report-from" value="${state.from}" aria-label="From date" />
          <span class="toolbar-label">to</span>
          <input type="date" class="filter-date" id="report-to" value="${state.to}" aria-label="To date" />
          <div class="spacer"></div>
          <div class="btn-group" id="report-export">
            <button class="btn" data-export="csv"><i data-lucide="file-down"></i> CSV</button>
            <button class="btn" data-export="excel"><i data-lucide="file-spreadsheet"></i> Excel</button>
            <button class="btn" data-export="pdf"><i data-lucide="file-text"></i> PDF</button>
            <button class="btn" data-export="print"><i data-lucide="printer"></i> Print</button>
          </div>
        </div>
        <div id="report-content"></div>
      </div>`;

    Utils.icons(view);
    document.querySelectorAll('[data-report]').forEach(btn => btn.addEventListener('click', () => {
      state.type = btn.dataset.report;
      document.querySelectorAll('[data-report]').forEach(b => b.classList.toggle('active', b.dataset.report === state.type));
      build();
    }));
    document.querySelectorAll('#report-presets button').forEach(btn => btn.addEventListener('click', () => {
      state.preset = btn.dataset.preset;
      state.from = ''; state.to = '';
      document.getElementById('report-from').value = '';
      document.getElementById('report-to').value = '';
      document.querySelectorAll('#report-presets button').forEach(b => b.classList.toggle('active', b === btn));
      build();
    }));
    document.getElementById('report-from').addEventListener('change', e => {
      state.from = e.target.value; state.preset = 'custom';
      document.querySelectorAll('#report-presets button').forEach(b => b.classList.remove('active'));
      build();
    });
    document.getElementById('report-to').addEventListener('change', e => {
      state.to = e.target.value; state.preset = 'custom';
      document.querySelectorAll('#report-presets button').forEach(b => b.classList.remove('active'));
      build();
    });
    UI.bindExport(document.getElementById('report-export'), {
      csv: () => exportReport('csv'), excel: () => exportReport('excel'),
      pdf: () => exportReport('pdf'), print: () => exportReport('print')
    });

    build();
  }

  function refreshDataIfNeeded() {
    return loadData().then(fresh => { data = fresh; });
  }

  async function build() {
    await refreshDataIfNeeded();
    document.querySelectorAll('[data-report]').forEach(b => b.classList.toggle('active', b.dataset.report === state.type));
    if (state.chart) { try { state.chart.destroy(); } catch (_) {} state.chart = null; }
    const range = currentRange();
    const builders = {
      sales: buildSales, products: buildProducts, inventory: buildInventory, financial: buildFinancial,
      expenses: buildExpenses, customers: buildCustomers, suppliers: buildSuppliers,
      payments: buildPayments, movements: buildMovements, returns: buildReturns
    };
    state.report = await (builders[state.type] || buildSales)(range);
    const content = document.getElementById('report-content');
    content.innerHTML = state.report.html;
    Utils.icons(content);
    if (state.report.chart) state.chart = UI.chart('report-chart', state.report.chart);
  }

  function summaryHtml(items) {
    return `<div class="report-summary">${items.map(i => `<div class="rs-item"><div class="label">${Utils.escapeHTML(i.label)}</div><div class="value">${Utils.escapeHTML(i.value)}${i.sub ? `<div class="tiny muted" style="font-weight:500">${Utils.escapeHTML(i.sub)}</div>` : ''}</div></div>`).join('')}</div>`;
  }

  function chartCard(title, subtitle) {
    return UI.chartCard({ id: 'report-chart', title, subtitle, span: 3 });
  }

  function tableHtml(columns, rows, emptyTitle, emptyMessage) {
    return UI.table({ columns, rows, emptyIcon: 'file-search', emptyTitle: emptyTitle || 'No records in this period', emptyMessage: emptyMessage || 'Adjust the date range or record transactions.' });
  }

  function baseExcelColumns(columns) {
    return columns.map(c => ({ key: c.key, label: c.label, value: c.value, align: c.align }));
  }

  /* ---------------------------------------------------------------- Sales */
  function buildSales(range) {
    const from = range.from ? range.from.getTime() : null;
    const to = range.to ? range.to.getTime() : null;
    const sales = data.sales.filter(s => inRange(s.date, from, to));
    const saleIds = new Set(sales.map(s => s.id));
    const items = data.items.filter(i => saleIds.has(i.saleId));
    const returns = data.returns.filter(r => inRange(r.date, from, to));
    const refunds = Utils.sumBy(returns, 'refundAmount');
    const gross = Utils.sumBy(sales, 'subtotal');
    const discounts = Utils.sumBy(sales, 'discount');
    const netSales = Utils.sumBy(sales, 'total');
    const netRevenue = Utils.round2(netSales - refunds);
    const cogs = Utils.sumBy(items, i => (Number(i.quantity) - (Number(i.returnedQty) || 0)) * (Number(i.unitCost) || 0));
    const grossProfit = Utils.round2(netRevenue - cogs);
    const margin = netRevenue ? (grossProfit / netRevenue) * 100 : 0;
    const expenses = data.expenses.filter(e => inRange(e.date, from, to));
    const expenseTotal = Utils.sumBy(expenses, 'amount');
    const collected = data.payments.filter(p => p.direction === 'in' && ['sale', 'customer'].includes(p.entityType) && inRange(p.date, from, to));
    const cashCollected = Utils.sumBy(collected, 'amount');
    const receivables = Utils.sumBy(data.customers, 'outstandingBalance');

    const byDay = {};
    sales.forEach(s => {
      const key = Utils.dateKey(s.date);
      byDay[key] = byDay[key] || { revenue: 0, profit: 0, count: 0 };
      byDay[key].revenue += Number(s.total) || 0;
      byDay[key].profit += Number(s.profit) || 0;
      byDay[key].count++;
    });
    const days = Object.keys(byDay).sort();
    const rows = sales.sort((a, b) => new Date(b.date) - new Date(a.date)).map(s => Object.assign({}, s, { itemUnits: items.filter(i => i.saleId === s.id).reduce((n, i) => n + i.quantity, 0) }));

    return {
      title: 'Sales summary',
      subtitle: range.label,
      summary: [
        { label: 'Net revenue', value: Utils.money(netRevenue), sub: `${sales.length} sale(s)` },
        { label: 'Gross profit', value: Utils.money(grossProfit), sub: Utils.pct(margin) + ' margin' },
        { label: 'Cash collected', value: Utils.money(cashCollected), sub: 'Payments received' },
        { label: 'Receivables', value: Utils.money(receivables), sub: 'Current customer balances' }
      ],
      columns: [
        { key: 'receiptNo', label: 'Receipt' }, { key: 'date', label: 'Date', value: s => Utils.formatDateTime(s.date) },
        { key: 'customerName', label: 'Customer' }, { key: 'itemUnits', label: 'Units', align: 'right' },
        { key: 'subtotal', label: 'Gross', align: 'right' }, { key: 'discount', label: 'Discount', align: 'right' },
        { key: 'total', label: 'Net sale', align: 'right' }, { key: 'cogs', label: 'Cost', align: 'right' },
        { key: 'profit', label: 'Gross profit', align: 'right' },
        { key: 'paymentStatus', label: 'Payment' }, { key: 'status', label: 'Status' }
      ],
      rows,
      chart: {
        type: 'bar',
        data: {
          labels: days.map(d => Utils.formatDate(d, { day: '2-digit', month: 'short' })),
          datasets: [
            { label: 'Revenue', data: days.map(d => Utils.round2(byDay[d].revenue)), backgroundColor: 'rgba(22,163,74,.75)', borderRadius: 4 },
            { label: 'Gross profit', data: days.map(d => Utils.round2(byDay[d].profit)), backgroundColor: 'rgba(30,72,119,.65)', borderRadius: 4 }
          ]
        },
        options: { plugins: { legend: { display: true, position: 'top', labels: { color: '#64748b', boxWidth: 10, font: { size: 10 } } } }, scales: { x: { stacked: false }, y: { stacked: false } } }
      },
      html: summaryHtml([
        { label: 'Gross sales', value: Utils.money(gross), sub: `Discounts ${Utils.money(discounts)}` },
        { label: 'Refunds', value: Utils.money(refunds), sub: `${returns.length} return line(s)` },
        { label: 'Cost of goods', value: Utils.money(cogs), sub: 'From item cost prices' },
        { label: 'Operating expenses', value: Utils.money(expenseTotal), sub: 'Within selected period' }
      ]) +
        `<div class="panel-body" style="padding-bottom:0">${chartCard('Daily revenue and gross profit', range.label)}</div>
        <div class="panel-body" style="padding-top:0">${tableHtml([
          { key: 'receiptNo', label: 'Receipt', render: s => `<strong class="mono">${Utils.escapeHTML(s.receiptNo)}</strong><div class="tiny muted">${Utils.formatDate(s.date)}</div>` },
          { key: 'customerName', label: 'Customer', render: s => Utils.escapeHTML(s.customerName || 'Walk-in') },
          { key: 'itemUnits', label: 'Units', align: 'right' },
          { key: 'total', label: 'Net sale', align: 'right', render: s => Utils.money(s.total) },
          { key: 'cogs', label: 'Cost', align: 'right', render: s => Utils.money(s.cogs) },
          { key: 'profit', label: 'Profit', align: 'right', render: s => `<strong class="${Number(s.profit) >= 0 ? 'text-green' : 'text-danger'}">${Utils.money(s.profit)}</strong>` },
          { key: 'paymentStatus', label: 'Payment', render: s => Utils.statusBadge(s.paymentStatus) },
          { key: 'status', label: 'Status', render: s => Utils.statusBadge(s.status) }
        ], rows, 'No sales in this period')}</div>`,
      filename: 'ocson-sales-report-' + Utils.todayISO()
    };
  }

  /* ------------------------------------------------------------- Products */
  function buildProducts(range) {
    const from = range.from ? range.from.getTime() : null;
    const to = range.to ? range.to.getTime() : null;
    const sales = data.sales.filter(s => inRange(s.date, from, to));
    const saleIds = new Set(sales.map(s => s.id));
    const items = data.items.filter(i => saleIds.has(i.saleId));
    const map = {};
    items.forEach(i => {
      const key = i.productId;
      map[key] = map[key] || { productId: key, name: i.productName, sku: i.sku || '', quantity: 0, revenue: 0, cost: 0 };
      const qty = (Number(i.quantity) || 0) - (Number(i.returnedQty) || 0);
      map[key].quantity += qty;
      map[key].revenue += qty * (Number(i.unitPrice) || 0) - (Number(i.discount) || 0);
      map[key].cost += qty * (Number(i.unitCost) || 0);
    });
    const rows = Object.values(map).map(r => {
      const product = data.products.find(p => p.id === r.productId);
      return Object.assign(r, {
        revenue: Utils.round2(r.revenue), cost: Utils.round2(r.cost),
        profit: Utils.round2(r.revenue - r.cost), stock: product ? product.stock : 0,
        margin: r.revenue ? Utils.round2(((r.revenue - r.cost) / r.revenue) * 100) : 0
      });
    }).sort((a, b) => b.revenue - a.revenue);
    const totalRevenue = Utils.sumBy(rows, 'revenue');
    const totalProfit = Utils.sumBy(rows, 'profit');
    const units = Utils.sumBy(rows, 'quantity');
    const top = rows.slice(0, 8);

    return {
      title: 'Product performance',
      subtitle: range.label,
      summary: [
        { label: 'Units sold', value: Utils.num(units), sub: `${rows.length} product(s)` },
        { label: 'Product revenue', value: Utils.money(totalRevenue) },
        { label: 'Product profit', value: Utils.money(totalProfit), sub: totalRevenue ? Utils.pct((totalProfit / totalRevenue) * 100) + ' margin' : '' },
        { label: 'Top seller', value: rows[0] ? rows[0].name : '—', sub: rows[0] ? `${rows[0].quantity} units` : '' }
      ],
      columns: [
        { key: 'name', label: 'Product' }, { key: 'sku', label: 'SKU' },
        { key: 'quantity', label: 'Units', align: 'right' }, { key: 'revenue', label: 'Revenue', align: 'right' },
        { key: 'cost', label: 'Cost', align: 'right' }, { key: 'profit', label: 'Profit', align: 'right' },
        { key: 'margin', label: 'Margin %', align: 'right' }, { key: 'stock', label: 'Stock left', align: 'right' }
      ],
      rows,
      chart: {
        type: 'bar',
        data: {
          labels: top.map(r => r.name.length > 22 ? r.name.slice(0, 22) + '…' : r.name),
          datasets: [{ label: 'Revenue', data: top.map(r => r.revenue), backgroundColor: 'rgba(30,72,119,.75)', borderRadius: 4 }]
        },
        options: { indexAxis: 'y', plugins: { legend: { display: false } } }
      },
      html: summaryHtml([
        { label: 'Units sold', value: Utils.num(units) },
        { label: 'Revenue', value: Utils.money(totalRevenue) },
        { label: 'Gross profit', value: Utils.money(totalProfit) },
        { label: 'Products sold', value: Utils.num(rows.length) }
      ]) +
        `<div class="panel-body" style="padding-bottom:0">${chartCard('Top products by revenue', range.label)}</div>
        <div class="panel-body" style="padding-top:0">${tableHtml([
          { key: 'name', label: 'Product', render: r => `<strong>${Utils.escapeHTML(r.name)}</strong><div class="tiny muted">${Utils.escapeHTML(r.sku || 'No SKU')}</div>` },
          { key: 'quantity', label: 'Units', align: 'right', render: r => Utils.num(r.quantity) },
          { key: 'revenue', label: 'Revenue', align: 'right', render: r => Utils.money(r.revenue) },
          { key: 'cost', label: 'Cost', align: 'right', render: r => Utils.money(r.cost) },
          { key: 'profit', label: 'Profit', align: 'right', render: r => Utils.money(r.profit) },
          { key: 'margin', label: 'Margin', align: 'right', render: r => Utils.pct(r.margin) },
          { key: 'stock', label: 'Stock left', align: 'right', render: r => Utils.num(r.stock) }
        ], rows, 'No product sales in this period')}</div>`,
      filename: 'ocson-product-performance-' + Utils.todayISO()
    };
  }

  /* ------------------------------------------------------------ Inventory */
  function buildInventory(range) {
    const products = data.products.slice().sort((a, b) => a.name.localeCompare(b.name));
    const rows = products.map(p => {
      const qty = Number(p.stock) || 0;
      const state = Utils.stockState(p);
      return Object.assign({}, p, {
        qty, stateLabel: state.label,
        costValue: Utils.round2(qty * (Number(p.costPrice) || 0)),
        retailValue: Utils.round2(qty * (Number(p.sellingPrice) || 0))
      });
    });
    const costValue = Utils.sumBy(rows, 'costValue');
    const retailValue = Utils.sumBy(rows, 'retailValue');
    const low = rows.filter(r => r.stateLabel === 'Low stock').length;
    const out = rows.filter(r => r.stateLabel === 'Out of stock').length;
    const units = Utils.sumBy(rows, 'qty');

    return {
      title: 'Inventory valuation',
      subtitle: 'Current stock snapshot · ' + Utils.formatDateTime(new Date()),
      summary: [
        { label: 'Stock at cost', value: Utils.money(costValue), sub: `${Utils.num(units)} units` },
        { label: 'Stock at retail', value: Utils.money(retailValue), sub: `Potential margin ${Utils.money(retailValue - costValue)}` },
        { label: 'Low stock', value: Utils.num(low), sub: 'At or below minimum' },
        { label: 'Out of stock', value: Utils.num(out), sub: 'Need replenishment' }
      ],
      columns: [
        { key: 'name', label: 'Product' }, { key: 'sku', label: 'SKU' },
        { key: 'qty', label: 'Stock', align: 'right' }, { key: 'costPrice', label: 'Unit cost', align: 'right' },
        { key: 'sellingPrice', label: 'Selling price', align: 'right' },
        { key: 'costValue', label: 'Cost value', align: 'right' }, { key: 'retailValue', label: 'Retail value', align: 'right' },
        { key: 'stateLabel', label: 'Status' }
      ],
      rows,
      chart: {
        type: 'doughnut',
        data: {
          labels: ['Healthy stock', 'Low stock', 'Out of stock'],
          datasets: [{ data: [rows.length - low - out, low, out], backgroundColor: ['#16a34a', '#d97706', '#dc2626'], borderWidth: 0 }]
        },
        options: { cutout: '62%', plugins: { legend: { display: true, position: 'bottom', labels: { color: '#64748b', boxWidth: 10, font: { size: 10 } } } } }
      },
      html: summaryHtml([
        { label: 'Stock at cost', value: Utils.money(costValue) },
        { label: 'Stock at retail', value: Utils.money(retailValue) },
        { label: 'Low stock', value: Utils.num(low) },
        { label: 'Out of stock', value: Utils.num(out) }
      ]) +
        `<div class="panel-body" style="padding-bottom:0">${chartCard('Stock health', `${rows.length} active products`)}</div>
        <div class="panel-body" style="padding-top:0">${tableHtml([
          { key: 'name', label: 'Product', render: p => `<strong>${Utils.escapeHTML(p.name)}</strong><div class="tiny muted">${Utils.escapeHTML(p.sku || 'No SKU')} · min ${p.minStock || 0}</div>` },
          { key: 'qty', label: 'Stock', align: 'right', render: p => Utils.num(p.qty) },
          { key: 'costPrice', label: 'Unit cost', align: 'right', render: p => Utils.money(p.costPrice) },
          { key: 'sellingPrice', label: 'Selling price', align: 'right', render: p => Utils.money(p.sellingPrice) },
          { key: 'costValue', label: 'Cost value', align: 'right', render: p => Utils.money(p.costValue) },
          { key: 'retailValue', label: 'Retail value', align: 'right', render: p => Utils.money(p.retailValue) },
          { key: 'stateLabel', label: 'Status', render: p => Utils.statusBadge(p.stateLabel === 'In stock' ? 'in_stock' : p.stateLabel === 'Low stock' ? 'low_stock' : 'out_of_stock') }
        ], rows, 'No products yet', 'Add products to see inventory valuation.')}</div>`,
      filename: 'ocson-inventory-valuation-' + Utils.todayISO()
    };
  }

  /* ------------------------------------------------------------ Financial */
  function buildFinancial(range) {
    const from = range.from ? range.from.getTime() : null;
    const to = range.to ? range.to.getTime() : null;
    const sales = data.sales.filter(s => inRange(s.date, from, to));
    const saleIds = new Set(sales.map(s => s.id));
    const items = data.items.filter(i => saleIds.has(i.saleId));
    const returns = data.returns.filter(r => inRange(r.date, from, to));
    const expenses = data.expenses.filter(e => inRange(e.date, from, to));
    const refunds = Utils.sumBy(returns, 'refundAmount');
    const gross = Utils.sumBy(sales, 'subtotal');
    const discounts = Utils.sumBy(sales, 'discount');
    const netRevenue = Utils.round2(Utils.sumBy(sales, 'total') - refunds);
    const cogs = Utils.round2(Utils.sumBy(items, i => (Number(i.quantity) - (Number(i.returnedQty) || 0)) * (Number(i.unitCost) || 0)));
    const grossProfit = Utils.round2(netRevenue - cogs);
    const expenseTotal = Utils.round2(Utils.sumBy(expenses, 'amount'));
    const netProfit = Utils.round2(grossProfit - expenseTotal);
    const margin = netRevenue ? Utils.round2((grossProfit / netRevenue) * 100) : 0;
    const netMargin = netRevenue ? Utils.round2((netProfit / netRevenue) * 100) : 0;
    const byCategory = Utils.groupBy(expenses, 'category');
    const expenseRows = Object.entries(byCategory).map(([category, list]) => ({
      category, count: list.length, amount: Utils.round2(Utils.sumBy(list, 'amount'))
    })).sort((a, b) => b.amount - a.amount);

    const rows = [
      { line: 'Gross sales', amount: gross, note: 'Before discounts and refunds' },
      { line: 'Less discounts', amount: -discounts, note: 'Point-of-sale and order discounts' },
      { line: 'Less refunds', amount: -refunds, note: `${returns.length} return line(s)` },
      { line: 'Net revenue', amount: netRevenue, note: 'Recognised revenue', total: true },
      { line: 'Cost of goods sold', amount: -cogs, note: 'Cost price of items sold, net of returns' },
      { line: 'Gross profit', amount: grossProfit, note: `${Utils.pct(margin)} gross margin`, total: true },
      { line: 'Operating expenses', amount: -expenseTotal, note: `${expenses.length} expense record(s)` },
      { line: 'Net operating profit', amount: netProfit, note: `${Utils.pct(netMargin)} net margin`, total: true }
    ];

    return {
      title: 'Profit & loss',
      subtitle: range.label,
      summary: [
        { label: 'Net revenue', value: Utils.money(netRevenue) },
        { label: 'Gross profit', value: Utils.money(grossProfit), sub: Utils.pct(margin) + ' margin' },
        { label: 'Operating expenses', value: Utils.money(expenseTotal) },
        { label: 'Net profit', value: Utils.money(netProfit), sub: Utils.pct(netMargin) + ' net margin' }
      ],
      columns: [
        { key: 'line', label: 'Line item' }, { key: 'amount', label: 'Amount (UGX)', align: 'right' },
        { key: 'note', label: 'Basis' }
      ],
      rows: rows.map(r => Object.assign({}, r, { amountLabel: Utils.money(r.amount) })),
      chart: {
        type: 'bar',
        data: {
          labels: ['Revenue', 'COGS', 'Gross profit', 'Expenses', 'Net profit'],
          datasets: [{
            label: 'UGX', data: [netRevenue, cogs, grossProfit, expenseTotal, netProfit],
            backgroundColor: ['#16a34a', '#dc2626', '#1e4877', '#d97706', '#0891b2'], borderRadius: 5
          }]
        },
        options: { plugins: { legend: { display: false } } }
      },
      html: summaryHtml([
        { label: 'Revenue', value: Utils.money(netRevenue) },
        { label: 'Gross profit', value: Utils.money(grossProfit) },
        { label: 'Expenses', value: Utils.money(expenseTotal) },
        { label: 'Net profit', value: Utils.money(netProfit) }
      ]) +
        `<div class="panel-body" style="padding-bottom:0">${chartCard('Financial overview', range.label)}</div>
        <div class="dash-columns panel-body" style="padding-top:0">
          <div class="panel"><div class="panel-head"><h3>Profit &amp; loss statement</h3></div><div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>Line</th><th class="num">Amount</th><th>Basis</th></tr></thead><tbody>
            ${rows.map(r => `<tr style="${r.total ? 'font-weight:700;background:var(--surface-2)' : ''}"><td>${Utils.escapeHTML(r.line)}</td><td class="num">${Utils.money(r.amount)}</td><td class="muted small">${Utils.escapeHTML(r.note)}</td></tr>`).join('')}
          </tbody></table></div></div>
          <div class="panel"><div class="panel-head"><h3>Expenses by category</h3></div><div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>Category</th><th class="num">Count</th><th class="num">Amount</th></tr></thead><tbody>
            ${expenseRows.length ? expenseRows.map(e => `<tr><td>${Utils.escapeHTML(e.category)}</td><td class="num">${e.count}</td><td class="num">${Utils.money(e.amount)}</td></tr>`).join('') : '<tr><td colspan="3" class="text-center muted" style="padding:16px">No expenses recorded</td></tr>'}
          </tbody></table></div></div>
        </div>`,
      filename: 'ocson-profit-loss-' + Utils.todayISO()
    };
  }

  /* ------------------------------------------------------------- Expenses */
  function buildExpenses(range) {
    const from = range.from ? range.from.getTime() : null;
    const to = range.to ? range.to.getTime() : null;
    const expenses = data.expenses.filter(e => inRange(e.date, from, to));
    const byCategory = Utils.groupBy(expenses, 'category');
    const rows = Object.entries(byCategory).map(([category, list]) => ({
      category, count: list.length, amount: Utils.round2(Utils.sumBy(list, 'amount'))
    })).sort((a, b) => b.amount - a.amount);
    const total = Utils.sumBy(rows, 'amount');
    const largest = rows[0];
    const byMethod = Utils.groupBy(expenses, 'paymentMethod');
    const methodRows = Object.entries(byMethod).map(([method, list]) => ({ method: method || 'Unspecified', amount: Utils.sumBy(list, 'amount') }));

    return {
      title: 'Expense breakdown',
      subtitle: range.label,
      summary: [
        { label: 'Total expenses', value: Utils.money(total), sub: `${expenses.length} record(s)` },
        { label: 'Categories', value: Utils.num(rows.length) },
        { label: 'Largest category', value: largest ? largest.category : '—', sub: largest ? Utils.money(largest.amount) : '' },
        { label: 'Average expense', value: Utils.money(expenses.length ? total / expenses.length : 0) }
      ],
      columns: [
        { key: 'category', label: 'Category' }, { key: 'count', label: 'Records', align: 'right' },
        { key: 'amount', label: 'Amount', align: 'right' }, { key: 'share', label: 'Share', align: 'right' }
      ],
      rows: rows.map(r => Object.assign({}, r, { share: total ? Utils.pct((r.amount / total) * 100) : '0%' })),
      chart: {
        type: 'doughnut',
        data: {
          labels: rows.map(r => r.category),
          datasets: [{ data: rows.map(r => r.amount), backgroundColor: ['#16a34a', '#1e4877', '#d97706', '#0891b2', '#7c3aed', '#dc2626', '#64748b', '#0d9488', '#9333ea', '#475569'], borderWidth: 0 }]
        },
        options: { cutout: '60%', plugins: { legend: { display: true, position: 'right', labels: { color: '#64748b', boxWidth: 10, font: { size: 10 } } } } }
      },
      html: summaryHtml([
        { label: 'Total expenses', value: Utils.money(total) },
        { label: 'Records', value: Utils.num(expenses.length) },
        { label: 'Categories', value: Utils.num(rows.length) },
        { label: 'Average', value: Utils.money(expenses.length ? total / expenses.length : 0) }
      ]) +
        `<div class="panel-body" style="padding-bottom:0">${chartCard('Expenses by category', range.label)}</div>
        <div class="dash-columns panel-body" style="padding-top:0">
          <div class="panel"><div class="panel-head"><h3>Category breakdown</h3></div>${tableHtml([
            { key: 'category', label: 'Category' }, { key: 'count', label: 'Records', align: 'right' },
            { key: 'amount', label: 'Amount', align: 'right', render: r => Utils.money(r.amount) },
            { key: 'share', label: 'Share', align: 'right' }
          ], rows.map(r => Object.assign({}, r, { share: total ? Utils.pct((r.amount / total) * 100) : '0%' })))}</div>
          <div class="panel"><div class="panel-head"><h3>Payment methods</h3></div><div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>Method</th><th class="num">Amount</th></tr></thead><tbody>
            ${methodRows.length ? methodRows.map(m => `<tr><td>${Utils.escapeHTML(m.method)}</td><td class="num">${Utils.money(m.amount)}</td></tr>`).join('') : '<tr><td colspan="2" class="text-center muted" style="padding:16px">No expenses</td></tr>'}
          </tbody></table></div></div>
        </div>`,
      filename: 'ocson-expenses-report-' + Utils.todayISO()
    };
  }

  /* ------------------------------------------------------------ Customers */
  function buildCustomers() {
    const rows = data.customers.slice().sort((a, b) => (Number(b.outstandingBalance) || 0) - (Number(a.outstandingBalance) || 0) || a.name.localeCompare(b.name));
    const receivables = Utils.sumBy(rows, 'outstandingBalance');
    const owing = rows.filter(c => Number(c.outstandingBalance) > 0);
    const totalPurchases = Utils.sumBy(rows, 'totalPurchases');
    const top = rows.slice(0, 8);

    return {
      title: 'Customer balances',
      subtitle: 'Current snapshot · ' + Utils.formatDateTime(new Date()),
      summary: [
        { label: 'Customers', value: Utils.num(rows.filter(c => c.status === 'active').length) },
        { label: 'Receivables', value: Utils.money(receivables), sub: `${owing.length} customer(s) owing` },
        { label: 'Lifetime purchases', value: Utils.money(totalPurchases) },
        { label: 'Average purchase', value: Utils.money(rows.length ? totalPurchases / rows.length : 0) }
      ],
      columns: [
        { key: 'name', label: 'Customer' }, { key: 'phone', label: 'Phone' },
        { key: 'totalPurchases', label: 'Purchases', align: 'right' },
        { key: 'outstandingBalance', label: 'Balance', align: 'right' },
        { key: 'creditLimit', label: 'Credit limit', align: 'right' },
        { key: 'lastPurchaseAt', label: 'Last purchase', value: c => c.lastPurchaseAt ? Utils.formatDate(c.lastPurchaseAt) : '' },
        { key: 'status', label: 'Status' }
      ],
      rows,
      chart: {
        type: 'bar',
        data: {
          labels: top.map(c => c.name.length > 18 ? c.name.slice(0, 18) + '…' : c.name),
          datasets: [{ label: 'Outstanding balance', data: top.map(c => Number(c.outstandingBalance) || 0), backgroundColor: 'rgba(217,119,6,.8)', borderRadius: 4 }]
        },
        options: { indexAxis: 'y', plugins: { legend: { display: false } } }
      },
      html: summaryHtml([
        { label: 'Receivables', value: Utils.money(receivables) },
        { label: 'Customers owing', value: Utils.num(owing.length) },
        { label: 'Lifetime purchases', value: Utils.money(totalPurchases) },
        { label: 'Active customers', value: Utils.num(rows.filter(c => c.status === 'active').length) }
      ]) +
        `<div class="panel-body" style="padding-bottom:0">${chartCard('Largest customer balances', 'Current outstanding')}</div>
        <div class="panel-body" style="padding-top:0">${tableHtml([
          { key: 'name', label: 'Customer', render: c => `<strong>${Utils.escapeHTML(c.name)}</strong><div class="tiny muted">${Utils.escapeHTML(c.email || '')}</div>` },
          { key: 'phone', label: 'Phone', render: c => Utils.escapeHTML(c.phone || '—') },
          { key: 'totalPurchases', label: 'Purchases', align: 'right', render: c => Utils.money(c.totalPurchases) },
          { key: 'outstandingBalance', label: 'Balance', align: 'right', render: c => `<strong>${Utils.money(c.outstandingBalance)}</strong>` },
          { key: 'creditLimit', label: 'Credit limit', align: 'right', render: c => c.creditLimit ? Utils.money(c.creditLimit) : '—' },
          { key: 'lastPurchaseAt', label: 'Last purchase', render: c => c.lastPurchaseAt ? Utils.formatDate(c.lastPurchaseAt) : '—' },
          { key: 'status', label: 'Status', render: c => Utils.statusBadge(c.status || 'active') }
        ], rows, 'No customers yet')}</div>`,
      filename: 'ocson-customer-balances-' + Utils.todayISO()
    };
  }

  /* ------------------------------------------------------------ Suppliers */
  function buildSuppliers() {
    const rows = data.suppliers.slice().sort((a, b) => (Number(b.outstandingBalance) || 0) - (Number(a.outstandingBalance) || 0) || a.name.localeCompare(b.name));
    const payables = Utils.sumBy(rows, 'outstandingBalance');
    const owing = rows.filter(s => Number(s.outstandingBalance) > 0);
    const totalPurchases = Utils.sumBy(rows, 'totalPurchases');
    const top = rows.slice(0, 8);

    return {
      title: 'Supplier balances',
      subtitle: 'Current snapshot · ' + Utils.formatDateTime(new Date()),
      summary: [
        { label: 'Suppliers', value: Utils.num(rows.filter(s => s.status === 'active').length) },
        { label: 'Payables', value: Utils.money(payables), sub: `${owing.length} supplier(s)` },
        { label: 'Lifetime purchases', value: Utils.money(totalPurchases) },
        { label: 'Average purchase', value: Utils.money(rows.length ? totalPurchases / rows.length : 0) }
      ],
      columns: [
        { key: 'name', label: 'Supplier' }, { key: 'phone', label: 'Phone' },
        { key: 'totalPurchases', label: 'Purchases', align: 'right' },
        { key: 'outstandingBalance', label: 'Payable', align: 'right' },
        { key: 'paymentTerms', label: 'Terms' }, { key: 'status', label: 'Status' }
      ],
      rows,
      chart: {
        type: 'bar',
        data: {
          labels: top.map(s => s.name.length > 18 ? s.name.slice(0, 18) + '…' : s.name),
          datasets: [{ label: 'Outstanding payable', data: top.map(s => Number(s.outstandingBalance) || 0), backgroundColor: 'rgba(220,38,38,.75)', borderRadius: 4 }]
        },
        options: { indexAxis: 'y', plugins: { legend: { display: false } } }
      },
      html: summaryHtml([
        { label: 'Payables', value: Utils.money(payables) },
        { label: 'Suppliers owed', value: Utils.num(owing.length) },
        { label: 'Lifetime purchases', value: Utils.money(totalPurchases) },
        { label: 'Active suppliers', value: Utils.num(rows.filter(s => s.status === 'active').length) }
      ]) +
        `<div class="panel-body" style="padding-bottom:0">${chartCard('Largest supplier payables', 'Current outstanding')}</div>
        <div class="panel-body" style="padding-top:0">${tableHtml([
          { key: 'name', label: 'Supplier', render: s => `<strong>${Utils.escapeHTML(s.name)}</strong><div class="tiny muted">${Utils.escapeHTML(s.contactPerson || '')}</div>` },
          { key: 'phone', label: 'Phone', render: s => Utils.escapeHTML(s.phone || '—') },
          { key: 'totalPurchases', label: 'Purchases', align: 'right', render: s => Utils.money(s.totalPurchases) },
          { key: 'outstandingBalance', label: 'Payable', align: 'right', render: s => `<strong>${Utils.money(s.outstandingBalance)}</strong>` },
          { key: 'paymentTerms', label: 'Terms', render: s => Utils.escapeHTML(s.paymentTerms || '—') },
          { key: 'status', label: 'Status', render: s => Utils.statusBadge(s.status || 'active') }
        ], rows, 'No suppliers yet')}</div>`,
      filename: 'ocson-supplier-balances-' + Utils.todayISO()
    };
  }

  /* ------------------------------------------------------------- Payments */
  function buildPayments(range) {
    const from = range.from ? range.from.getTime() : null;
    const to = range.to ? range.to.getTime() : null;
    const payments = data.payments.filter(p => inRange(p.date, from, to));
    const incoming = payments.filter(p => p.direction === 'in');
    const outgoing = payments.filter(p => p.direction === 'out');
    const byMethod = {};
    payments.forEach(p => {
      const m = p.method || 'Unspecified';
      byMethod[m] = byMethod[m] || { method: m, in: 0, out: 0, count: 0 };
      byMethod[m][p.direction] = (byMethod[m][p.direction] || 0) + (Number(p.amount) || 0);
      byMethod[m].count++;
    });
    const rows = Object.values(byMethod).sort((a, b) => (b.in + b.out) - (a.in + a.out));
    const txRows = payments.sort((a, b) => new Date(b.date) - new Date(a.date)).map(p => Object.assign({}, p, {
      signed: (p.direction === 'in' ? 1 : -1) * (Number(p.amount) || 0)
    }));

    return {
      title: 'Payments',
      subtitle: range.label,
      summary: [
        { label: 'Money in', value: Utils.money(Utils.sumBy(incoming, 'amount')), sub: `${incoming.length} payment(s)` },
        { label: 'Money out', value: Utils.money(Utils.sumBy(outgoing, 'amount')), sub: `${outgoing.length} payment(s)` },
        { label: 'Net cash flow', value: Utils.money(Utils.sumBy(incoming, 'amount') - Utils.sumBy(outgoing, 'amount')) },
        { label: 'Transactions', value: Utils.num(payments.length) }
      ],
      columns: [
        { key: 'date', label: 'Date', value: p => Utils.formatDateTime(p.date) },
        { key: 'direction', label: 'Direction' }, { key: 'entityType', label: 'Type' },
        { key: 'reference', label: 'Reference' }, { key: 'method', label: 'Method' },
        { key: 'amount', label: 'Amount', align: 'right' }, { key: 'userName', label: 'Recorded by' }
      ],
      rows: txRows,
      chart: {
        type: 'doughnut',
        data: {
          labels: rows.map(r => r.method),
          datasets: [{ data: rows.map(r => r.in + r.out), backgroundColor: ['#16a34a', '#1e4877', '#d97706', '#0891b2', '#7c3aed', '#dc2626'], borderWidth: 0 }]
        },
        options: { cutout: '60%', plugins: { legend: { display: true, position: 'right', labels: { color: '#64748b', boxWidth: 10, font: { size: 10 } } } } }
      },
      html: summaryHtml([
        { label: 'Money in', value: Utils.money(Utils.sumBy(incoming, 'amount')) },
        { label: 'Money out', value: Utils.money(Utils.sumBy(outgoing, 'amount')) },
        { label: 'Net flow', value: Utils.money(Utils.sumBy(incoming, 'amount') - Utils.sumBy(outgoing, 'amount')) },
        { label: 'Transactions', value: Utils.num(payments.length) }
      ]) +
        `<div class="panel-body" style="padding-bottom:0">${chartCard('Payments by method', range.label)}</div>
        <div class="dash-columns panel-body" style="padding-top:0">
          <div class="panel"><div class="panel-head"><h3>By method</h3></div><div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>Method</th><th class="num">In</th><th class="num">Out</th><th class="num">Count</th></tr></thead><tbody>
            ${rows.length ? rows.map(r => `<tr><td>${Utils.escapeHTML(r.method)}</td><td class="num">${Utils.money(r.in)}</td><td class="num">${Utils.money(r.out)}</td><td class="num">${r.count}</td></tr>`).join('') : '<tr><td colspan="4" class="text-center muted" style="padding:16px">No payments</td></tr>'}
          </tbody></table></div></div>
          <div class="panel"><div class="panel-head"><h3>Recent transactions</h3></div><div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>Date</th><th>Reference</th><th class="num">Amount</th><th>Direction</th></tr></thead><tbody>
            ${txRows.length ? txRows.slice(0, 15).map(p => `<tr><td>${Utils.formatDate(p.date)}</td><td>${Utils.escapeHTML(p.reference || p.entityType)}</td><td class="num">${Utils.money(p.amount)}</td><td>${Utils.statusBadge(p.direction === 'in' ? 'paid' : 'pending')}</td></tr>`).join('') : '<tr><td colspan="4" class="text-center muted" style="padding:16px">No payments</td></tr>'}
          </tbody></table></div></div>
        </div>`,
      filename: 'ocson-payments-report-' + Utils.todayISO()
    };
  }

  /* ------------------------------------------------------------ Movements */
  function buildMovements(range) {
    const from = range.from ? range.from.getTime() : null;
    const to = range.to ? range.to.getTime() : null;
    const movements = data.movements.filter(m => inRange(m.date, from, to)).sort((a, b) => new Date(b.date) - new Date(a.date));
    const added = Utils.sumBy(movements, 'quantityAdded');
    const removed = Utils.sumBy(movements, 'quantityRemoved');
    const types = Utils.groupBy(movements, 'type');
    const typeRows = Object.entries(types).map(([type, list]) => ({
      type, count: list.length, added: Utils.sumBy(list, 'quantityAdded'), removed: Utils.sumBy(list, 'quantityRemoved')
    })).sort((a, b) => (b.added + b.removed) - (a.added + a.removed));

    return {
      title: 'Stock movements',
      subtitle: range.label,
      summary: [
        { label: 'Movements', value: Utils.num(movements.length) },
        { label: 'Units added', value: Utils.num(added) },
        { label: 'Units removed', value: Utils.num(removed) },
        { label: 'Net movement', value: Utils.num(added - removed) }
      ],
      columns: [
        { key: 'date', label: 'Date', value: m => Utils.formatDateTime(m.date) },
        { key: 'productName', label: 'Product' }, { key: 'type', label: 'Type' },
        { key: 'quantityAdded', label: 'Added', align: 'right' }, { key: 'quantityRemoved', label: 'Removed', align: 'right' },
        { key: 'newStock', label: 'Stock after', align: 'right' },
        { key: 'reference', label: 'Reference' }, { key: 'userName', label: 'By' }
      ],
      rows: movements,
      chart: {
        type: 'bar',
        data: {
          labels: typeRows.map(t => String(t.type).replace(/_/g, ' ')),
          datasets: [
            { label: 'Added', data: typeRows.map(t => t.added), backgroundColor: 'rgba(22,163,74,.75)', borderRadius: 4 },
            { label: 'Removed', data: typeRows.map(t => t.removed), backgroundColor: 'rgba(220,38,38,.7)', borderRadius: 4 }
          ]
        },
        options: { plugins: { legend: { display: true, position: 'top', labels: { color: '#64748b', boxWidth: 10, font: { size: 10 } } } } }
      },
      html: summaryHtml([
        { label: 'Movements', value: Utils.num(movements.length) },
        { label: 'Units added', value: Utils.num(added) },
        { label: 'Units removed', value: Utils.num(removed) },
        { label: 'Net', value: Utils.num(added - removed) }
      ]) +
        `<div class="panel-body" style="padding-bottom:0">${chartCard('Movement by type', range.label)}</div>
        <div class="dash-columns panel-body" style="padding-top:0">
          <div class="panel"><div class="panel-head"><h3>Movement summary</h3></div>${tableHtml([
            { key: 'type', label: 'Type', render: t => Utils.statusBadge(t.type) },
            { key: 'count', label: 'Records', align: 'right' },
            { key: 'added', label: 'Added', align: 'right' },
            { key: 'removed', label: 'Removed', align: 'right' }
          ], typeRows)}</div>
          <div class="panel"><div class="panel-head"><h3>Recent movement lines</h3></div><div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>Date</th><th>Product</th><th class="num">Change</th><th>Type</th></tr></thead><tbody>
            ${movements.length ? movements.slice(0, 15).map(m => `<tr><td>${Utils.formatDate(m.date)}</td><td>${Utils.escapeHTML(m.productName)}</td><td class="num">${m.quantityAdded ? '+' + m.quantityAdded : '−' + m.quantityRemoved}</td><td>${Utils.escapeHTML(String(m.type).replace(/_/g, ' '))}</td></tr>`).join('') : '<tr><td colspan="4" class="text-center muted" style="padding:16px">No movements</td></tr>'}
          </tbody></table></div></div>
        </div>`,
      filename: 'ocson-stock-movements-' + Utils.todayISO()
    };
  }

  /* -------------------------------------------------------------- Returns */
  function buildReturns(range) {
    const from = range.from ? range.from.getTime() : null;
    const to = range.to ? range.to.getTime() : null;
    const returns = data.returns.filter(r => inRange(r.date, from, to)).sort((a, b) => new Date(b.date) - new Date(a.date));
    const total = Utils.sumBy(returns, 'refundAmount');
    const units = Utils.sumBy(returns, 'quantity');
    const restocked = returns.filter(r => r.restock).length;
    const byProduct = Utils.groupBy(returns, 'productName');
    const productRows = Object.entries(byProduct).map(([name, list]) => ({ name, quantity: Utils.sumBy(list, 'quantity'), amount: Utils.sumBy(list, 'refundAmount') })).sort((a, b) => b.amount - a.amount);

    return {
      title: 'Returns & refunds',
      subtitle: range.label,
      summary: [
        { label: 'Refund value', value: Utils.money(total) },
        { label: 'Units returned', value: Utils.num(units) },
        { label: 'Return lines', value: Utils.num(returns.length) },
        { label: 'Restocked', value: Utils.num(restocked), sub: 'Items returned to stock' }
      ],
      columns: [
        { key: 'date', label: 'Date', value: r => Utils.formatDateTime(r.date) },
        { key: 'productName', label: 'Product' }, { key: 'quantity', label: 'Qty', align: 'right' },
        { key: 'refundAmount', label: 'Refund', align: 'right' },
        { key: 'reason', label: 'Reason' }, { key: 'restock', label: 'Restocked', value: r => r.restock ? 'Yes' : 'No' },
        { key: 'userName', label: 'Processed by' }
      ],
      rows: returns,
      chart: {
        type: 'bar',
        data: {
          labels: productRows.slice(0, 8).map(p => p.name.length > 18 ? p.name.slice(0, 18) + '…' : p.name),
          datasets: [{ label: 'Refund value', data: productRows.slice(0, 8).map(p => p.amount), backgroundColor: 'rgba(124,58,237,.75)', borderRadius: 4 }]
        },
        options: { indexAxis: 'y', plugins: { legend: { display: false } } }
      },
      html: summaryHtml([
        { label: 'Refund value', value: Utils.money(total) },
        { label: 'Units returned', value: Utils.num(units) },
        { label: 'Return lines', value: Utils.num(returns.length) },
        { label: 'Restocked lines', value: Utils.num(restocked) }
      ]) +
        `<div class="panel-body" style="padding-bottom:0">${chartCard('Refunds by product', range.label)}</div>
        <div class="panel-body" style="padding-top:0">${tableHtml([
          { key: 'date', label: 'Date', render: r => Utils.formatDateTime(r.date) },
          { key: 'productName', label: 'Product' },
          { key: 'quantity', label: 'Qty', align: 'right' },
          { key: 'refundAmount', label: 'Refund', align: 'right', render: r => Utils.money(r.refundAmount) },
          { key: 'reason', label: 'Reason' },
          { key: 'restock', label: 'Restocked', render: r => r.restock ? '<span class="badge green">Yes</span>' : '<span class="badge grey">No</span>' },
          { key: 'userName', label: 'By' }
        ], returns, 'No returns in this period')}</div>`,
      filename: 'ocson-returns-report-' + Utils.todayISO()
    };
  }

  /* --------------------------------------------------------------- Export */
  function exportReport(type) {
    const report = state.report;
    if (!report) return;
    const rows = report.rows || [];
    if (!rows.length) { Utils.toast('warn', 'Nothing to export', 'There are no records in the selected period.'); return; }
    const range = currentRange();
    UI.exportRows(type, {
      rows, columns: report.columns, filename: report.filename,
      title: report.title, subtitle: report.subtitle,
      meta: [`Period: ${range.label}`, 'Generated: ' + Utils.formatDateTime(new Date()), 'Currency: UGX'],
      summary: type === 'pdf' ? (report.summary || []).slice(0, 4).map(s => ({ label: s.label, value: s.value })) : null
    });
    Utils.toast('success', 'Report exported', `${report.title} · ${rows.length} row(s).`);
  }

  window.Modules.reports = {
    title: 'Reports',
    subtitle: 'Sales, inventory, financial and customer insights',
    render
  };
})();
