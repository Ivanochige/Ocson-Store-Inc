/* ==========================================================================
   Ocson Store Inc — Dashboard
   Every figure on this page is computed from real local transactions.
   Nothing is hard-coded: sales, returns, expenses, payments, stock and
   receivables all flow from IndexedDB, so the dashboard is accurate offline.
   ========================================================================== */
(function () {
  'use strict';

  const DAY = 86400000;

  const state = {
    range: null,
    from: null,
    to: null
  };

  const RANGE_OPTIONS = [
    ['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', '7 days'],
    ['30d', '30 days'], ['thisMonth', 'This month'], ['lastMonth', 'Last month'],
    ['thisYear', 'This year']
  ];

  const PAY_COLORS = ['#16a34a', '#0b1f3a', '#f59e0b', '#3b82f6', '#7c3aed', '#0891b2', '#64748b'];
  const EXP_COLORS = ['#0b1f3a', '#16a34a', '#f59e0b', '#3b82f6', '#7c3aed', '#ef4444', '#0891b2', '#64748b'];

  function can(permission) { return Auth.can(permission); }

  async function render(view) {
    const settings = await DB.getSettings();
    if (!state.range) state.range = settings.defaultDashboardRange || '30d';
    const range = resolveRange();

    const [salesAll, itemsAll, returnsAll, expensesAll, paymentsAll, productsAll, customersAll, ordersAll, notices] = await Promise.all([
      DB.db.sales.toArray(),
      DB.db.sale_items.toArray(),
      DB.db.returns.toArray(),
      DB.db.expenses.toArray(),
      DB.db.payments.toArray(),
      DB.db.products.toArray(),
      DB.db.customers.toArray(),
      DB.db.orders.toArray(),
      DB.db.notifications.orderBy('createdAt').reverse().limit(6).toArray()
    ]);

    const data = {
      sales: salesAll.filter(s => !s.deleted && s.status !== 'voided' && s.status !== 'cancelled'),
      salesAll: salesAll.filter(s => !s.deleted),
      items: itemsAll,
      returns: returnsAll.filter(r => !r.deleted && r.status !== 'voided'),
      expenses: expensesAll.filter(e => !e.deleted),
      payments: paymentsAll.filter(p => !p.deleted),
      products: productsAll.filter(p => !p.deleted),
      customers: customersAll.filter(c => !c.deleted),
      orders: ordersAll.filter(o => !o.deleted),
      notices,
      settings
    };

    const current = computeMetrics(range, data);
    const previous = computeMetrics(previousRange(range), data);
    const productMap = new Map(data.products.map(p => [p.id, p]));
    const lowStock = data.products
      .filter(p => Number(p.stock) <= Number(p.minStock || 0))
      .sort((a, b) => (Number(a.stock) || 0) - (Number(b.stock) || 0));
    const outOfStock = lowStock.filter(p => Number(p.stock) <= 0);
    const pendingOrders = data.orders.filter(o => ['pending', 'confirmed', 'processing', 'ready_for_collection'].includes(o.status));
    const receivables = data.customers.reduce((sum, c) => sum + (Number(c.outstandingBalance) || 0), 0);
    const stockValue = data.products.reduce((sum, p) => sum + (Number(p.stock) || 0) * (Number(p.costPrice) || 0), 0);
    const recentSales = data.salesAll
      .slice()
      .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))
      .slice(0, 7);

    const user = Auth.user() || {};
    const hour = new Date().getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

    view.innerHTML = `
      <div class="welcome-banner">
        <div>
          <h2>${greeting}, ${Utils.escapeHTML((user.name || 'there').split(' ')[0])} 👋</h2>
          <p>${Utils.escapeHTML(settings.businessName || 'Ocson Store Inc')} · ${Utils.formatDate(new Date(), { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })} · All figures update from this device in real time.</p>
        </div>
        <div class="welcome-actions">
          ${can('sales.create') ? `<a class="btn btn-primary" href="#/sales"><i data-lucide="shopping-cart"></i> New sale</a>` : ''}
          ${can('products.manage') ? `<a class="btn btn-outline" href="#/products"><i data-lucide="package-plus"></i> Add product</a>` : ''}
          ${can('reports.view') ? `<a class="btn btn-outline" href="#/reports"><i data-lucide="bar-chart-3"></i> Reports</a>` : ''}
        </div>
      </div>

      <div class="toolbar" style="justify-content:space-between">
        <div class="segmented" id="dash-range">
          ${RANGE_OPTIONS.map(([key, label]) => `<button type="button" data-range="${key}" class="${state.range === key ? 'active' : ''}">${label}</button>`).join('')}
        </div>
        <div class="flex gap-8" style="flex-wrap:wrap;align-items:center">
          ${UI.dateRangeInputs('dash', range.from, range.to)}
          <button class="btn btn-outline btn-sm" type="button" id="dash-apply-range"><i data-lucide="filter"></i> Apply</button>
          <button class="btn btn-ghost btn-sm" type="button" id="dash-refresh" title="Refresh dashboard"><i data-lucide="refresh-cw"></i></button>
        </div>
      </div>
      <p class="small muted mb-16" style="margin-top:-4px">Showing <strong>${Utils.escapeHTML(range.label)}</strong> · ${Utils.escapeHTML(Utils.formatDate(range.from))} to ${Utils.escapeHTML(Utils.formatDate(range.to))}</p>

      <div class="kpi-grid">
        ${UI.kpi({
          label: 'Net revenue', tone: '', icon: 'trending-up',
          value: Utils.money(current.revenue),
          meta: `${trend(current.revenue, previous.revenue)}<span>·</span>${Utils.num(current.salesCount)} sale${current.salesCount === 1 ? '' : 's'}`
        })}
        ${UI.kpi({
          label: 'Gross profit', tone: 'navy', icon: 'badge-percent',
          value: Utils.money(current.grossProfit),
          meta: `${current.revenue ? Utils.pct(current.grossProfit / current.revenue * 100) : '0.0%'} margin · ${trend(current.grossProfit, previous.grossProfit)}`
        })}
        ${UI.kpi({
          label: 'Net profit', tone: current.netProfit >= 0 ? '' : 'red', icon: 'wallet',
          value: Utils.money(current.netProfit),
          meta: `${trend(current.netProfit, previous.netProfit)}<span>·</span>after ${Utils.money(current.expenses)} expenses`
        })}
        ${UI.kpi({
          label: 'Cash collected', tone: 'purple', icon: 'banknote',
          value: Utils.money(current.cashCollected),
          meta: `${trend(current.cashCollected, previous.cashCollected)}<span>·</span>payments received`
        })}
        ${UI.kpi({
          label: 'Average sale', tone: 'cyan', icon: 'receipt',
          value: Utils.money(current.averageSale),
          meta: `${Utils.num(current.itemsSold)} item${current.itemsSold === 1 ? '' : 's'} sold`
        })}
        ${UI.kpi({
          label: 'Receivables', tone: receivables ? 'amber' : '', icon: 'hand-coins',
          value: Utils.money(receivables),
          meta: `${Utils.num(data.customers.filter(c => Number(c.outstandingBalance) > 0).length)} customer${data.customers.filter(c => Number(c.outstandingBalance) > 0).length === 1 ? '' : 's'} owing`
        })}
        ${UI.kpi({
          label: 'Stock value', tone: 'navy', icon: 'boxes',
          value: Utils.money(stockValue, null, { compact: true }),
          meta: `${Utils.num(data.products.length)} products · ${Utils.num(current.itemsSold)} sold this period`
        })}
        ${UI.kpi({
          label: 'Low stock', tone: lowStock.length ? 'red' : '', icon: 'triangle-alert',
          value: Utils.num(lowStock.length),
          meta: `${Utils.num(outOfStock.length)} out of stock · ${Utils.num(pendingOrders.length)} open order${pendingOrders.length === 1 ? '' : 's'}`
        })}
      </div>

      <div class="alert-strip">
        <a class="alert-card ${lowStock.length ? 'warn' : 'info'}" href="#/inventory">
          <div class="a-icon"><i data-lucide="package-search"></i></div>
          <div><strong>${lowStock.length ? 'Stock needs attention' : 'Stock levels healthy'}</strong><small>${lowStock.length ? `${lowStock.length} product${lowStock.length === 1 ? '' : 's'} at or below minimum` : 'No product is below its minimum level'}</small></div>
          <span class="a-count">${Utils.num(lowStock.length)}</span>
        </a>
        <a class="alert-card ${pendingOrders.length ? 'info' : 'warn'}" href="#/orders">
          <div class="a-icon"><i data-lucide="clipboard-list"></i></div>
          <div><strong>${pendingOrders.length ? 'Orders in progress' : 'No open orders'}</strong><small>${pendingOrders.length ? 'Pending, confirmed, processing or ready for collection' : 'All orders have been delivered or cancelled'}</small></div>
          <span class="a-count">${Utils.num(pendingOrders.length)}</span>
        </a>
        <a class="alert-card ${receivables ? 'danger' : 'info'}" href="#/customers">
          <div class="a-icon"><i data-lucide="hand-coins"></i></div>
          <div><strong>${receivables ? 'Outstanding customer balances' : 'No customer balances'}</strong><small>${receivables ? 'Money owed to the business by customers' : 'Every customer account is settled'}</small></div>
          <span class="a-count">${Utils.money(receivables, null, { compact: true })}</span>
        </a>
      </div>

      <div class="charts-grid">
        ${UI.chartCard({
          id: 'dash-trend', title: 'Revenue & gross profit', span: 2,
          subtitle: current.series.mode === 'day' ? 'Daily performance for the selected period' : current.series.mode === 'week' ? 'Weekly performance for the selected period' : 'Monthly performance for the selected period',
          legend: `<span><i style="background:#16a34a"></i> Revenue</span><span><i style="background:#0b1f3a"></i> Gross profit</span>`
        })}
        ${UI.chartCard({ id: 'dash-payments', title: 'Payment mix', subtitle: 'Share of sale value by payment method' })}
        ${UI.chartCard({ id: 'dash-products', title: 'Top products', span: 2, subtitle: 'Best sellers by revenue in the selected period' })}
        ${UI.chartCard({ id: 'dash-expenses', title: 'Expenses by category', subtitle: 'Operating costs recorded in the period' })}
      </div>

      <div class="dash-columns">
        <div class="widget">
          <div class="widget-head">
            <h3>Recent sales</h3>
            <a class="link-btn small" href="#/sales">View all</a>
          </div>
          <div class="widget-body">
            ${recentSales.length ? `<div class="widget-list">
              ${recentSales.map(s => `<a class="wl-item" href="#/sales?receipt=${encodeURIComponent(s.receiptNo || '')}">
                <div class="w-icon"><i data-lucide="${s.status === 'refunded' ? 'undo-2' : 'shopping-cart'}"></i></div>
                <div class="w-text"><strong>${Utils.escapeHTML(s.customerName || 'Walk-in Customer')}</strong><small>${Utils.escapeHTML(s.receiptNo || '')} · ${Utils.escapeHTML(Utils.formatDateTime(s.date))}</small></div>
                <div class="w-value">${Utils.money(s.total)}<br><small class="muted">${Utils.statusBadge(s.paymentStatus || 'paid')}</small></div>
              </a>`).join('')}
            </div>` : Utils.emptyState('receipt', 'No sales yet', 'Complete your first sale in the POS to see it here.', can('sales.create') ? '<a class="btn btn-primary btn-sm mt-12" href="#/sales"><i data-lucide="shopping-cart"></i> Open POS</a>' : '')}
          </div>
        </div>
        <div class="flex flex-col gap-16" style="min-width:0">
          <div class="widget">
            <div class="widget-head"><h3>Low stock alerts</h3><a class="link-btn small" href="#/inventory">Inventory</a></div>
            <div class="widget-body">
              ${lowStock.length ? `<div class="widget-list">
                ${lowStock.slice(0, 6).map(p => `<a class="wl-item" href="#/products?product=${encodeURIComponent(p.id)}">
                  <div class="w-icon"><i data-lucide="${Number(p.stock) <= 0 ? 'package-x' : 'package-search'}"></i></div>
                  <div class="w-text"><strong>${Utils.escapeHTML(p.name)}</strong><small>${Utils.escapeHTML(p.sku || '')} · min ${Utils.num(p.minStock || 0)}</small></div>
                  <div class="w-value ${Number(p.stock) <= 0 ? 'text-danger' : ''}">${Utils.num(p.stock || 0)}<br><small class="muted">units</small></div>
                </a>`).join('')}
              </div>` : `<div class="empty-state" style="padding:24px 12px"><div class="empty-icon"><i data-lucide="check-check"></i></div><h3 style="font-size:.86rem">Stock looks healthy</h3><p class="small">No product is at or below its minimum level.</p></div>`}
            </div>
          </div>
          <div class="widget">
            <div class="widget-head"><h3>Quick actions</h3></div>
            <div class="quick-actions">
              ${quickActions().map(a => `<a class="quick-action" href="${a.href}"><i data-lucide="${a.icon}"></i> ${a.label}</a>`).join('')}
            </div>
          </div>
        </div>
      </div>

      ${notices.length ? `<div class="widget mt-16">
        <div class="widget-head"><h3>Latest alerts</h3><a class="link-btn small" href="#/notifications">Notification centre</a></div>
        <div class="widget-body"><div class="widget-list">
          ${notices.slice(0, 4).map(n => `<a class="wl-item" href="#/notifications">
            <div class="w-icon"><i data-lucide="${n.severity === 'danger' ? 'triangle-alert' : n.severity === 'warn' ? 'circle-alert' : 'bell'}"></i></div>
            <div class="w-text"><strong>${Utils.escapeHTML(n.title || 'Notification')}</strong><small>${Utils.escapeHTML(n.message || '')}</small></div>
            <div class="w-value small muted">${Utils.relativeTime(n.createdAt)}</div>
          </a>`).join('')}
        </div></div>
      </div>` : ''}`;

    Utils.icons(view);
    bind(view, range);

    drawCharts(current, productMap);
  }

  function resolveRange() {
    if (state.range === 'custom') {
      const from = state.from ? Utils.startOfDay(state.from) : Utils.startOfMonth(new Date());
      const to = state.to ? Utils.endOfDay(state.to) : Utils.endOfDay(new Date());
      return { from, to, label: 'Custom period', key: 'custom' };
    }
    const preset = Utils.rangePreset(state.range || '30d');
    return { from: preset.from, to: preset.to, label: rangeLabel(state.range), key: state.range || '30d' };
  }

  function rangeLabel(key) {
    const found = RANGE_OPTIONS.find(([k]) => k === key);
    if (found) return found[1];
    if (key === 'all') return 'All time';
    return 'Selected period';
  }

  function previousRange(range) {
    const span = Math.max(DAY, range.to.getTime() - range.from.getTime());
    const prevTo = new Date(range.from.getTime() - 1);
    const prevFrom = new Date(prevTo.getTime() - span);
    return { from: prevFrom, to: prevTo, label: 'Previous period', key: 'previous' };
  }

  function within(value, range) {
    const d = Utils.toDate(value);
    if (!d) return false;
    const t = d.getTime();
    return t >= range.from.getTime() && t <= range.to.getTime();
  }

  function computeMetrics(range, data) {
    const inRangeSales = data.sales.filter(s => within(s.date, range));
    const saleIds = new Set(inRangeSales.map(s => s.id));
    const items = data.items.filter(i => saleIds.has(i.saleId));
    const returns = data.returns.filter(r => within(r.date, range));
    const expenses = data.expenses.filter(e => within(e.date, range));
    const payments = data.payments.filter(p => within(p.date, range) && p.direction === 'in');
    const itemById = new Map(data.items.map(i => [i.id, i]));

    const grossSales = Utils.round2(inRangeSales.reduce((s, x) => s + (Number(x.total) || 0), 0));
    const returnsRefund = Utils.round2(returns.reduce((s, x) => s + (Number(x.refundAmount) || 0), 0));
    const revenue = Utils.round2(grossSales - returnsRefund);

    const salesProfit = Utils.round2(inRangeSales.reduce((s, x) => s + (Number(x.profit) || 0), 0));
    let returnsProfitReversal = 0;
    returns.forEach(r => {
      const item = itemById.get(r.saleItemId);
      const cost = item ? (Number(item.unitCost) || 0) * (Number(r.quantity) || 0) : 0;
      returnsProfitReversal += (Number(r.refundAmount) || 0) - cost;
    });
    const grossProfit = Utils.round2(salesProfit - returnsProfitReversal);
    const expensesTotal = Utils.round2(expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0));
    const netProfit = Utils.round2(grossProfit - expensesTotal);
    const cashCollected = Utils.round2(payments.reduce((s, p) => s + (Number(p.amount) || 0), 0));
    const itemsSold = items.reduce((s, i) => s + Math.max(0, (Number(i.quantity) || 0) - (Number(i.returnedQty) || 0)), 0);
    const averageSale = inRangeSales.length ? Utils.round2(grossSales / inRangeSales.length) : 0;

    const paymentTotals = {};
    inRangeSales.forEach(s => {
      const method = s.paymentMethod || 'Cash';
      paymentTotals[method] = (paymentTotals[method] || 0) + (Number(s.total) || 0);
    });

    const expenseTotals = {};
    expenses.forEach(e => {
      const category = e.category || 'Other';
      expenseTotals[category] = (expenseTotals[category] || 0) + (Number(e.amount) || 0);
    });

    const productTotals = {};
    items.forEach(i => {
      const key = i.productId || i.productName || 'unknown';
      if (!productTotals[key]) productTotals[key] = { name: i.productName || 'Unknown product', revenue: 0, qty: 0 };
      productTotals[key].revenue += Number(i.lineTotal) || 0;
      productTotals[key].qty += Math.max(0, (Number(i.quantity) || 0) - (Number(i.returnedQty) || 0));
    });
    const topProducts = Object.values(productTotals)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 7);

    return {
      range, revenue, grossSales, returnsRefund, salesProfit, grossProfit, expenses: expensesTotal,
      netProfit, cashCollected, itemsSold, averageSale, salesCount: inRangeSales.length,
      paymentTotals, expenseTotals, topProducts,
      series: buildSeries(range, inRangeSales, returns, returnsProfitReversal)
    };
  }

  function buildSeries(range, sales, returns, returnsProfitReversal) {
    const spanDays = Math.ceil((range.to.getTime() - range.from.getTime()) / DAY) + 1;
    const mode = spanDays <= 31 ? 'day' : spanDays <= 180 ? 'week' : 'month';
    const buckets = [];
    const index = new Map();

    let cursor = mode === 'day' ? Utils.startOfDay(range.from)
      : mode === 'week' ? Utils.startOfWeek(range.from)
      : Utils.startOfMonth(range.from);

    let guard = 0;
    while (cursor.getTime() <= range.to.getTime() && guard < 500) {
      const key = bucketKey(cursor, mode);
      index.set(key, buckets.length);
      buckets.push({ key, label: bucketLabel(cursor, mode), revenue: 0, profit: 0 });
      cursor = mode === 'day' ? Utils.addDays(cursor, 1)
        : mode === 'week' ? Utils.addDays(cursor, 7)
        : new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
      guard++;
    }

    sales.forEach(s => {
      const idx = index.get(bucketKey(Utils.toDate(s.date) || new Date(), mode));
      if (idx === undefined) return;
      buckets[idx].revenue += Number(s.total) || 0;
      buckets[idx].profit += Number(s.profit) || 0;
    });

    if (returns.length) {
      const reversal = returnsProfitReversal;
      const totalRefund = returns.reduce((sum, r) => sum + (Number(r.refundAmount) || 0), 0) || 1;
      returns.forEach(r => {
        const idx = index.get(bucketKey(Utils.toDate(r.date) || new Date(), mode));
        if (idx === undefined) return;
        const refund = Number(r.refundAmount) || 0;
        buckets[idx].revenue -= refund;
        buckets[idx].profit -= refund - (reversal * (refund / totalRefund));
      });
    }

    return {
      mode,
      labels: buckets.map(b => b.label),
      revenue: buckets.map(b => Utils.round2(b.revenue)),
      profit: buckets.map(b => Utils.round2(b.profit))
    };
  }

  function bucketKey(date, mode) {
    if (mode === 'day') return Utils.dateKey(date);
    if (mode === 'week') return Utils.dateKey(Utils.startOfWeek(date));
    return `${date.getFullYear()}-${Utils.pad(date.getMonth() + 1)}`;
  }

  function bucketLabel(date, mode) {
    if (mode === 'month') return date.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });
    return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  }

  function trend(current, previous) {
    const value = Number(current) || 0;
    const prior = Number(previous) || 0;
    if (!prior) return value > 0 ? '<span class="up">New activity</span>' : '<span class="muted">No change</span>';
    const change = ((value - prior) / Math.abs(prior)) * 100;
    const cls = change >= 0 ? 'up' : 'down';
    return `<span class="${cls}">${change >= 0 ? '▲' : '▼'} ${Math.abs(change).toFixed(1)}%</span><span>vs previous</span>`;
  }

  function quickActions() {
    const actions = [];
    if (can('sales.create')) actions.push({ href: '#/sales', icon: 'shopping-cart', label: 'New sale' });
    if (can('orders.manage')) actions.push({ href: '#/orders', icon: 'clipboard-plus', label: 'New order' });
    if (can('products.manage')) actions.push({ href: '#/products', icon: 'package-plus', label: 'Add product' });
    if (can('inventory.manage')) actions.push({ href: '#/inventory', icon: 'boxes', label: 'Adjust stock' });
    if (can('purchases.manage')) actions.push({ href: '#/purchases', icon: 'truck', label: 'New purchase' });
    if (can('expenses.manage')) actions.push({ href: '#/expenses', icon: 'receipt-text', label: 'Record expense' });
    if (can('customers.manage')) actions.push({ href: '#/customers', icon: 'user-plus', label: 'Add customer' });
    if (can('reports.view')) actions.push({ href: '#/reports', icon: 'bar-chart-3', label: 'View reports' });
    return actions.slice(0, 6);
  }

  function bind(view, range) {
    document.querySelectorAll('#dash-range [data-range]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.range = btn.dataset.range;
        state.from = null;
        state.to = null;
        App.router();
      });
    });

    const apply = () => {
      const from = document.getElementById('dash-from')?.value;
      const to = document.getElementById('dash-to')?.value;
      if (from && to && Utils.toDate(from) > Utils.toDate(to)) {
        Utils.toast('warn', 'Check the dates', 'The start date must be before the end date.');
        return;
      }
      state.range = 'custom';
      state.from = from ? Utils.toDate(from) : null;
      state.to = to ? Utils.toDate(to) : null;
      App.router();
    };
    document.getElementById('dash-apply-range')?.addEventListener('click', apply);
    ['dash-from', 'dash-to'].forEach(id => document.getElementById(id)?.addEventListener('change', apply));
    document.getElementById('dash-refresh')?.addEventListener('click', () => App.router());
  }

  function drawCharts(metrics, productMap) {
    const series = metrics.series;
    UI.chart('dash-trend', {
      type: 'bar',
      data: {
        labels: series.labels,
        datasets: [
          {
            label: 'Revenue', data: series.revenue, backgroundColor: 'rgba(22,163,74,.78)',
            hoverBackgroundColor: '#16a34a', borderRadius: 5, maxBarThickness: 28
          },
          {
            type: 'line', label: 'Gross profit', data: series.profit,
            borderColor: '#0b1f3a', backgroundColor: 'rgba(11,31,58,.08)',
            borderWidth: 2, tension: .35, fill: true, pointRadius: 0, pointHoverRadius: 4
          }
        ]
      },
      options: {
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: ctx => `${ctx.dataset.label}: ${Utils.money(ctx.parsed.y)}`
            }
          }
        },
        scales: {
          x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 9, font: { size: 9 } } },
          y: {
            beginAtZero: true,
            grid: { color: 'rgba(148,163,184,.18)' },
            border: { display: false },
            ticks: { font: { size: 9 }, callback: value => Utils.money(value, null, { compact: true }).replace('UGX ', '') }
          }
        }
      }
    });

    const payEntries = Object.entries(metrics.paymentTotals).sort((a, b) => b[1] - a[1]);
    const payLabels = payEntries.length ? payEntries.map(([k]) => k) : ['No sales'];
    const payValues = payEntries.length ? payEntries.map(([, v]) => Utils.round2(v)) : [1];
    UI.chart('dash-payments', {
      type: 'doughnut',
      data: {
        labels: payLabels,
        datasets: [{
          data: payValues,
          backgroundColor: payEntries.length ? payEntries.map((_, i) => PAY_COLORS[i % PAY_COLORS.length]) : ['#dbe3ec'],
          borderWidth: 2,
          borderColor: 'transparent',
          hoverOffset: 4
        }]
      },
      options: {
        cutout: '62%',
        plugins: { legend: { display: true, position: 'bottom', labels: { boxWidth: 9, font: { size: 9 }, padding: 10 } } }
      }
    });

    const top = metrics.topProducts;
    UI.chart('dash-products', {
      type: 'bar',
      data: {
        labels: top.length ? top.map(p => p.name.length > 26 ? p.name.slice(0, 24) + '…' : p.name) : ['No product sales'],
        datasets: [{
          label: 'Revenue', data: top.length ? top.map(p => Utils.round2(p.revenue)) : [0],
          backgroundColor: top.length ? top.map((_, i) => i === 0 ? '#16a34a' : 'rgba(11,31,58,.72)') : ['#dbe3ec'],
          borderRadius: 5, maxBarThickness: 18
        }]
      },
      options: {
        indexAxis: 'y',
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => `${Utils.money(ctx.parsed.x)} · ${Utils.num(top[ctx.dataIndex]?.qty || 0)} units` } } },
        scales: {
          x: {
            beginAtZero: true, grid: { color: 'rgba(148,163,184,.18)' },
            ticks: { font: { size: 9 }, callback: value => Utils.money(value, null, { compact: true }).replace('UGX ', '') }
          },
          y: { grid: { display: false }, ticks: { font: { size: 9 } } }
        }
      }
    });

    const expEntries = Object.entries(metrics.expenseTotals).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const expLabels = expEntries.length ? expEntries.map(([k]) => k) : ['No expenses'];
    const expValues = expEntries.length ? expEntries.map(([, v]) => Utils.round2(v)) : [1];
    UI.chart('dash-expenses', {
      type: 'doughnut',
      data: {
        labels: expLabels,
        datasets: [{
          data: expValues,
          backgroundColor: expEntries.length ? expEntries.map((_, i) => EXP_COLORS[i % EXP_COLORS.length]) : ['#dbe3ec'],
          borderWidth: 2,
          borderColor: 'transparent',
          hoverOffset: 4
        }]
      },
      options: {
        cutout: '62%',
        plugins: { legend: { display: true, position: 'bottom', labels: { boxWidth: 9, font: { size: 9 }, padding: 10 } } }
      }
    });
  }

  window.Modules.dashboard = {
    title: 'Dashboard',
    subtitle: 'Live business performance from this device',
    render
  };
})();
