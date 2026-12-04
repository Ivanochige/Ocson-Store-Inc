/* ==========================================================================
   Ocson Store Inc — Order management
   Orders are commitments, not revenue. Confirmed orders validate stock
   allocation; conversion to a sale is the only point where stock is deducted
   and revenue recognised. Duplicate conversions are blocked.
   ========================================================================== */
(function () {
  'use strict';

  const STATUSES = ['pending', 'confirmed', 'processing', 'ready_for_collection', 'dispatched', 'delivered', 'cancelled'];
  const NEXT_STATUSES = {
    pending: ['confirmed', 'cancelled'],
    confirmed: ['processing', 'ready_for_collection', 'cancelled'],
    processing: ['ready_for_collection', 'dispatched', 'cancelled'],
    ready_for_collection: ['dispatched', 'delivered', 'cancelled'],
    dispatched: ['delivered', 'cancelled'],
    delivered: [],
    cancelled: []
  };

  const state = { search: '', status: '', channel: '', from: '', to: '', page: 1, perPage: 12 };

  function canManage() { return Auth.can('orders.manage'); }

  async function render(view, params) {
    state.search = params.q || '';
    const [orders, items, customers] = await Promise.all([
      DB.db.orders.toArray(), DB.db.order_items.toArray(), DB.db.customers.toArray()
    ]);
    const itemMap = Utils.groupBy(items, 'orderId');
    const customerMap = Object.fromEntries(customers.map(c => [c.id, c]));
    const rows = orders.map(o => Object.assign({}, o, {
      items: itemMap[o.id] || [],
      customerPhone: o.customerPhone || customerMap[o.customerId]?.phone || ''
    }));
    window.__orderCache = { rows, customers };

    view.innerHTML = `
      <div class="page-intro">
        <div class="section-head">
          <div><h2>Order management</h2><p>Track physical and online orders from pending to delivery. Stock is only deducted when an order becomes a sale.</p></div>
          <div class="page-actions">
            <button class="btn btn-outline" id="order-export"><i data-lucide="file-down"></i> Export</button>
            ${canManage() ? `<button class="btn btn-primary" id="new-order"><i data-lucide="plus"></i> New order</button>` : ''}
          </div>
        </div>
      </div>
      <div class="kpi-grid" id="order-kpis"></div>
      ${UI.searchToolbar({
        placeholder: 'Search order number, customer, phone…',
        filters: [
          { id: 'order-status', label: 'Status', placeholder: 'All statuses', options: STATUSES.map(s => ({ value: s, label: s.replace(/_/g, ' ') })) },
          { id: 'order-channel', label: 'Channel', placeholder: 'All channels', options: [
            { value: 'in_store', label: 'In store' }, { value: 'phone', label: 'Phone' }, { value: 'online', label: 'Online' }, { value: 'whatsapp', label: 'WhatsApp' }
          ] }
        ]
      })}
      <div class="panel"><div id="order-table"></div><div id="order-pager"></div></div>`;

    document.getElementById('search-input').value = state.search;
    Utils.icons(view);
    document.getElementById('new-order')?.addEventListener('click', openOrderForm);
    document.getElementById('order-export')?.addEventListener('click', exportOrders);
    UI.searchBind(document.getElementById('search-input'), v => { state.search = v; state.page = 1; refresh(); });
    document.getElementById('order-status')?.addEventListener('change', e => { state.status = e.target.value; state.page = 1; refresh(); });
    document.getElementById('order-channel')?.addEventListener('change', e => { state.channel = e.target.value; state.page = 1; refresh(); });
    refresh();
  }

  function filtered() {
    const all = (window.__orderCache?.rows || []);
    const q = state.search.trim().toLowerCase();
    return all.filter(o => {
      if (state.status && o.status !== state.status) return false;
      if (state.channel && o.channel !== state.channel) return false;
      if (q && ![o.orderNo, o.customerName, o.customerPhone, o.assignedUserName].join(' ').toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function refresh() {
    const all = window.__orderCache?.rows || [];
    const active = all.filter(o => !['cancelled'].includes(o.status));
    const pending = all.filter(o => o.status === 'pending').length;
    const inProgress = all.filter(o => ['confirmed', 'processing', 'ready_for_collection', 'dispatched'].includes(o.status)).length;
    const value = active.reduce((s, o) => s + (Number(o.total) || 0), 0);
    const kpiEl = document.getElementById('order-kpis');
    if (kpiEl) {
      kpiEl.innerHTML = [
        UI.kpi({ label: 'Pending orders', value: Utils.num(pending), icon: 'clock', tone: 'amber', meta: 'Awaiting confirmation' }),
        UI.kpi({ label: 'In progress', value: Utils.num(inProgress), icon: 'loader', tone: 'navy', meta: 'Confirmed to dispatched' }),
        UI.kpi({ label: 'Order value', value: Utils.money(value, null, { compact: true }), icon: 'clipboard-list', meta: 'Excluding cancelled' }),
        UI.kpi({ label: 'Delivered', value: Utils.num(all.filter(o => o.status === 'delivered').length), icon: 'package-check', tone: 'cyan', meta: 'Completed orders' })
      ].join('');
      Utils.icons(kpiEl);
    }

    const rows = Utils.sortBy(filtered(), 'date', 'desc');
    const page = Utils.paginate(rows, state.page, state.perPage);
    state.page = page.page;
    const tableEl = document.getElementById('order-table');
    tableEl.innerHTML = UI.table({
      columns: [
        { key: 'orderNo', label: 'Order', render: o => `<strong class="mono">${Utils.escapeHTML(o.orderNo)}</strong><div class="tiny muted">${Utils.formatDate(o.date)} · ${Utils.escapeHTML(String(o.channel || '').replace(/_/g, ' '))}</div>` },
        { key: 'customerName', label: 'Customer', render: o => `${Utils.escapeHTML(o.customerName || '—')}<div class="tiny muted">${Utils.escapeHTML(o.customerPhone || '')}</div>` },
        { key: 'items', label: 'Items', align: 'right', render: o => Utils.num((o.items || []).reduce((s, i) => s + i.quantity, 0)) },
        { key: 'total', label: 'Total', align: 'right', render: o => `<strong>${Utils.money(o.total)}</strong>` },
        { key: 'paymentStatus', label: 'Payment', render: o => Utils.statusBadge(o.paymentStatus) },
        { key: 'status', label: 'Order status', render: o => Utils.statusBadge(o.status) },
        { key: 'deliveryDate', label: 'Delivery', render: o => o.deliveryDate ? Utils.formatDate(o.deliveryDate) : '—' },
        { key: 'stockAllocated', label: 'Allocation', render: o => o.stockAllocated ? '<span class="badge green">Stock checked</span>' : '<span class="badge grey">Not allocated</span>' },
        {
          key: 'actions', label: '', align: 'right', render: o => `<div class="row-actions">
            <button class="icon-btn sm" data-view="${o.id}" title="View order"><i data-lucide="eye"></i></button>
            ${canManage() && o.status !== 'cancelled' && o.status !== 'delivered' ? `<button class="icon-btn sm" data-convert="${o.id}" title="Convert to sale"><i data-lucide="badge-check"></i></button>` : ''}
          </div>`
        }
      ],
      rows: page.items,
      emptyIcon: 'clipboard-list', emptyTitle: 'No orders found', emptyMessage: 'Create an order or adjust your filters.'
    });
    document.getElementById('order-pager').innerHTML = UI.pagination(page.total, page.page, state.perPage);
    Utils.icons(tableEl);
    Utils.icons(document.getElementById('order-pager'));
    tableEl.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => showOrder(b.dataset.view)));
    tableEl.querySelectorAll('[data-convert]').forEach(b => b.addEventListener('click', () => convertToSale(b.dataset.convert)));
    UI.bindPagination(document.getElementById('order-pager'), p => { state.page = p; refresh(); });
  }

  async function openOrderForm() {
    if (!Auth.require('orders.manage')) return;
    const products = await DB.db.products.filter(p => !p.deleted && p.status === 'active').toArray();
    products.sort((a, b) => a.name.localeCompare(b.name));
    const customers = window.__orderCache?.customers || [];
    if (!products.length) { Utils.toast('warn', 'No products', 'Add products before creating orders.'); return; }
    const draft = { items: [] };

    UI.openForm({
      title: 'Create order',
      subtitle: 'Orders reserve intent, not revenue. Convert a confirmed order to a sale when fulfilled.',
      size: 'wide',
      fields: [
        { type: 'section', label: 'Customer' },
        { name: 'customerId', label: 'Existing customer', type: 'select', options: customers.filter(c => !c.deleted).map(c => ({ value: c.id, label: c.name })), placeholder: 'Walk-in / new customer' },
        { name: 'customerName', label: 'Customer name', placeholder: 'Walk-in Customer' },
        { name: 'customerPhone', label: 'Telephone', type: 'tel' },
        { name: 'channel', label: 'Order channel', type: 'select', options: [
          { value: 'in_store', label: 'In store' }, { value: 'phone', label: 'Phone' }, { value: 'online', label: 'Online' }, { value: 'whatsapp', label: 'WhatsApp' }
        ] },
        { name: 'paymentMethod', label: 'Expected payment', type: 'select', options: ['Cash', 'Mobile Money', 'Bank Transfer'] },
        { type: 'section', label: 'Order items' },
        { name: 'items', type: 'custom', span: 2, html: `
          <span class="field-label">Products</span>
          <div class="flex gap-6 mb-8" style="align-items:flex-end;flex-wrap:wrap">
            <label class="field" style="flex:1 1 240px;margin-bottom:0"><span>Product</span><select id="order-product">${products.map(p => `<option value="${p.id}">${Utils.escapeHTML(p.name)} — ${Utils.money(p.sellingPrice)} (${p.stock} in stock)</option>`).join('')}</select></label>
            <label class="field" style="width:100px;margin-bottom:0"><span>Qty</span><input type="number" id="order-qty" min="1" step="1" value="1" /></label>
            <button type="button" class="btn btn-outline" id="order-add-item"><i data-lucide="plus"></i> Add</button>
          </div>
          <div class="table-wrap"><table class="data-table" style="min-width:420px"><thead><tr><th>Product</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Total</th><th></th></tr></thead><tbody id="order-items"></tbody></table></div>
          <div class="flex justify-between mt-8"><span class="muted small">Order total</span><strong id="order-draft-total">${Utils.money(0)}</strong></div>` },
        { type: 'section', label: 'Fulfilment' },
        { name: 'deliveryDate', label: 'Expected delivery', type: 'date' },
        { name: 'deliveryAddress', label: 'Delivery address', placeholder: 'Shop pickup if empty' },
        { name: 'deliveryNotes', label: 'Delivery notes', type: 'textarea', span: 2, rows: 2 },
        { name: 'discount', label: 'Order discount (UGX)', type: 'number', min: 0, value: 0 },
        { name: 'notes', label: 'Internal notes', type: 'textarea', placeholder: 'Order instructions' }
      ],
      values: { channel: 'in_store', paymentMethod: 'Cash', discount: 0 },
      submitText: 'Create order',
      onMount(el) {
        const productSel = el.querySelector('#order-product');
        const qtyInput = el.querySelector('#order-qty');
        const tbody = el.querySelector('#order-items');
        const totalEl = el.querySelector('#order-draft-total');
        const customerSel = el.querySelector('[name="customerId"]');
        const nameInput = el.querySelector('[name="customerName"]');
        const phoneInput = el.querySelector('[name="customerPhone"]');
        const discountInput = el.querySelector('[name="discount"]');

        customerSel.addEventListener('change', () => {
          const c = customers.find(x => x.id === customerSel.value);
          if (c) { nameInput.value = c.name; phoneInput.value = c.phone || ''; }
        });

        function renderDraft() {
          tbody.innerHTML = draft.items.length ? draft.items.map((i, idx) => `<tr>
            <td>${Utils.escapeHTML(i.productName)}</td><td class="num">${i.quantity}</td>
            <td class="num">${Utils.money(i.unitPrice)}</td><td class="num">${Utils.money(i.quantity * i.unitPrice)}</td>
            <td class="num"><button type="button" class="icon-btn sm danger" data-remove-item="${idx}"><i data-lucide="x"></i></button></td>
          </tr>`).join('') : '<tr><td colspan="5" class="text-center muted" style="padding:18px">No items added</td></tr>';
          const subtotal = draft.items.reduce((s, i) => s + i.quantity * i.unitPrice, 0);
          const discount = Math.min(subtotal, Number(discountInput.value) || 0);
          totalEl.textContent = Utils.money(subtotal - discount);
          Utils.icons(tbody);
          tbody.querySelectorAll('[data-remove-item]').forEach(b => b.addEventListener('click', () => {
            draft.items.splice(Number(b.dataset.removeItem), 1); renderDraft();
          }));
        }
        el.querySelector('#order-add-item').addEventListener('click', () => {
          const product = products.find(p => p.id === productSel.value);
          const qty = Math.max(1, Number(qtyInput.value) || 1);
          if (!product) return;
          const existing = draft.items.find(i => i.productId === product.id);
          if (existing) existing.quantity += qty;
          else draft.items.push({ productId: product.id, productName: product.name, sku: product.sku, quantity: qty, unitPrice: Number(product.sellingPrice), discount: 0 });
          qtyInput.value = 1;
          renderDraft();
        });
        discountInput.addEventListener('input', renderDraft);
        renderDraft();
      },
      async onSubmit(data) {
        if (!draft.items.length) throw new Error('Add at least one product to the order.');
        const customer = customers.find(c => c.id === data.customerId);
        const order = await DB.createOrder({
          customerId: data.customerId || null,
          customerName: customer ? customer.name : (data.customerName || 'Walk-in Customer'),
          customerPhone: customer ? customer.phone : data.customerPhone,
          items: draft.items,
          discount: Number(data.discount) || 0,
          paymentMethod: data.paymentMethod,
          channel: data.channel,
          deliveryDate: data.deliveryDate || null,
          deliveryAddress: data.deliveryAddress,
          deliveryNotes: data.deliveryNotes,
          notes: data.notes,
          status: 'pending'
        });
        Utils.toast('success', 'Order created', `${order.orderNo} · ${order.customerName}`);
        document.querySelector('.modal-backdrop')?.remove();
        document.body.style.overflow = '';
        App.router();
        App.refreshSyncBadges();
      }
    });
  }

  async function validateAllocation(orderId) {
    const items = await DB.db.order_items.where('orderId').equals(orderId).toArray();
    const products = await DB.db.products.toArray();
    const map = Object.fromEntries(products.map(p => [p.id, p]));
    const shortages = [];
    const required = {};
    items.forEach(i => { required[i.productId] = (required[i.productId] || 0) + i.quantity; });
    Object.entries(required).forEach(([productId, qty]) => {
      const p = map[productId];
      if (!p) shortages.push({ name: 'Deleted product', available: 0, required: qty });
      else if (Number(p.stock) < qty) shortages.push({ name: p.name, available: Number(p.stock) || 0, required: qty });
    });
    return shortages;
  }

  async function updateStatus(orderId, forcedStatus) {
    if (!Auth.require('orders.manage')) return;
    const order = await DB.db.orders.get(orderId);
    if (!order) return;
    const next = NEXT_STATUSES[order.status] || [];
    if (!next.length) { Utils.toast('info', 'No further statuses', 'This order is already final.'); return; }
    UI.openForm({
      title: 'Update order status',
      subtitle: `${order.orderNo} · currently ${order.status.replace(/_/g, ' ')}`,
      fields: [
        { name: 'status', label: 'New status', type: 'select', required: true, span: 2,
          options: next.map(s => ({ value: s, label: s.replace(/_/g, ' ') })), value: forcedStatus || next[0] },
        { name: 'note', label: 'Note', type: 'textarea', span: 2, rows: 2, placeholder: 'Optional note for the audit trail' }
      ],
      values: { status: forcedStatus || next[0] },
      submitText: 'Update status',
      async onSubmit(data) {
        if (['confirmed', 'processing', 'ready_for_collection'].includes(data.status)) {
          const shortages = await validateAllocation(orderId);
          if (shortages.length) {
            throw new Error('Cannot allocate stock: ' + shortages.map(s => `${s.name} (${s.available} available, ${s.required} needed)`).join(', '));
          }
        }
        await DB.updateOrderStatus(orderId, data.status);
        const updates = { stockAllocated: ['confirmed', 'processing', 'ready_for_collection', 'dispatched', 'delivered'].includes(data.status) ? 1 : 0 };
        if (data.status === 'cancelled') updates.stockAllocated = 0;
        await DB.db.orders.update(orderId, updates);
        await DB.logAudit('status', 'orders', orderId, `Order ${order.orderNo} moved to ${data.status}${data.note ? ' — ' + data.note : ''}`);
        Utils.toast('success', 'Order updated', `${order.orderNo} is now ${data.status.replace(/_/g, ' ')}.`);
        document.querySelector('.modal-backdrop')?.remove();
        document.body.style.overflow = '';
        App.router();
        App.refreshSyncBadges();
      }
    });
  }

  async function showOrder(orderId) {
    const cache = window.__orderCache;
    const order = (cache?.rows || []).find(o => o.id === orderId) || await DB.db.orders.get(orderId);
    if (!order) return;
    const items = cache?.rows.find(o => o.id === orderId)?.items || await DB.db.order_items.where('orderId').equals(orderId).toArray();
    const timeline = [
      { label: 'Order created', done: true, date: order.createdAt },
      { label: 'Confirmed', done: ['confirmed', 'processing', 'ready_for_collection', 'dispatched', 'delivered'].includes(order.status) },
      { label: 'Processing', done: ['processing', 'ready_for_collection', 'dispatched', 'delivered'].includes(order.status) },
      { label: 'Ready / dispatched', done: ['ready_for_collection', 'dispatched', 'delivered'].includes(order.status) },
      { label: 'Delivered / converted', done: order.status === 'delivered' || !!order.convertedSaleId }
    ];
    const actions = canManage() && !['cancelled', 'delivered'].includes(order.status)
      ? `<button class="btn btn-outline" id="order-change-status"><i data-lucide="arrow-right-circle"></i> Update status</button>
         <button class="btn btn-primary" id="order-convert"><i data-lucide="badge-check"></i> Convert to sale</button>`
      : '';
    UI.detailModal(order.orderNo, `${order.customerName} · ${Utils.formatDateTime(order.date)}`,
      `<div class="flex items-center gap-8 mb-16">${Utils.statusBadge(order.status)} ${Utils.statusBadge(order.paymentStatus)} ${order.stockAllocated ? '<span class="badge green">Stock checked</span>' : '<span class="badge grey">No allocation</span>'}</div>
      <div class="mini-stats mb-16">
        <div class="mini-stat"><div class="label">Order value</div><div class="value">${Utils.money(order.total)}</div></div>
        <div class="mini-stat"><div class="label">Items</div><div class="value">${items.reduce((s, i) => s + i.quantity, 0)}</div></div>
        <div class="mini-stat"><div class="label">Channel</div><div class="value" style="text-transform:capitalize">${Utils.escapeHTML(String(order.channel || '').replace(/_/g, ' '))}</div></div>
      </div>
      <dl class="detail-grid mb-16">
        <div class="detail-item"><div class="dt">Customer</div><div class="dd">${Utils.escapeHTML(order.customerName || '—')}</div></div>
        <div class="detail-item"><div class="dt">Telephone</div><div class="dd">${Utils.escapeHTML(order.customerPhone || '—')}</div></div>
        <div class="detail-item"><div class="dt">Payment method</div><div class="dd">${Utils.escapeHTML(order.paymentMethod || '—')}</div></div>
        <div class="detail-item"><div class="dt">Delivery date</div><div class="dd">${order.deliveryDate ? Utils.formatDate(order.deliveryDate) : '—'}</div></div>
        <div class="detail-item full"><div class="dt">Delivery address</div><div class="dd">${Utils.escapeHTML(order.deliveryAddress || 'Shop pickup')}</div></div>
        <div class="detail-item full"><div class="dt">Notes</div><div class="dd">${Utils.escapeHTML(order.deliveryNotes || order.notes || '—')}</div></div>
      </dl>
      <h4 class="mb-8">Ordered products</h4>
      <div class="table-wrap mb-16"><table class="data-table" style="min-width:0"><thead><tr><th>Product</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Total</th></tr></thead><tbody>
        ${items.map(i => `<tr><td>${Utils.escapeHTML(i.productName)}</td><td class="num">${i.quantity}</td><td class="num">${Utils.money(i.unitPrice)}</td><td class="num">${Utils.money(i.lineTotal)}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="summary-row"><span>Subtotal</span><span>${Utils.money(order.subtotal)}</span></div>
      <div class="summary-row"><span>Discount</span><span>− ${Utils.money(order.discount)}</span></div>
      <div class="summary-row total"><span>Order total</span><span>${Utils.money(order.total)}</span></div>
      <h4 class="mt-16 mb-8">Fulfilment timeline</h4>
      <div class="timeline">${timeline.map(t => `<div class="timeline-item ${t.done ? '' : 'warn'}"><div class="t-head"><strong>${t.label}</strong><span>${t.date ? Utils.formatDateTime(t.date) : (t.done ? 'Complete' : 'Pending')}</span></div></div>`).join('')}</div>
      ${order.convertedSaleId ? `<div class="callout success mt-12"><i data-lucide="badge-check"></i><span>Converted to a completed sale. Duplicate conversion is blocked.</span></div>` : ''}`,
      actions, 'wide');

    setTimeout(() => {
      document.getElementById('order-change-status')?.addEventListener('click', () => {
        document.querySelector('.modal-backdrop')?.remove(); updateStatus(orderId);
      });
      document.getElementById('order-convert')?.addEventListener('click', () => {
        document.querySelector('.modal-backdrop')?.remove(); convertToSale(orderId);
      });
    }, 0);
  }

  async function convertToSale(orderId) {
    if (!Auth.require('orders.manage') || !Auth.require('sales.create')) return;
    const order = await DB.db.orders.get(orderId);
    if (!order) return;
    if (order.convertedSaleId) { Utils.toast('warn', 'Already converted', 'This order already has a completed sale. Duplicate stock deduction blocked.'); return; }
    if (order.status === 'cancelled') { Utils.toast('warn', 'Order cancelled', 'Cancelled orders cannot be converted.'); return; }
    if (!['confirmed', 'processing', 'ready_for_collection', 'dispatched', 'delivered'].includes(order.status)) {
      Utils.toast('warn', 'Confirm the order first', 'Only confirmed or fulfilled orders can be converted to sales.');
      return;
    }
    const items = await DB.db.order_items.where('orderId').equals(orderId).toArray();
    const products = await DB.db.products.toArray();
    const map = Object.fromEntries(products.map(p => [p.id, p]));
    const shortages = (await validateAllocation(orderId));
    if (shortages.length) {
      Utils.toast('error', 'Not enough stock', shortages.map(s => `${s.name}: ${s.available} available, ${s.required} needed`).join('. '));
      return;
    }
    UI.openForm({
      title: 'Convert order to sale',
      subtitle: `${order.orderNo} · stock will be deducted now and revenue recognised once.`,
      size: 'wide',
      fields: [
        { name: 'paymentMethod', label: 'Payment method', type: 'select', required: true, options: ['Cash', 'Mobile Money', 'Bank Transfer'], value: order.paymentMethod || 'Cash' },
        { name: 'amountPaid', label: 'Amount paid (UGX)', type: 'number', min: 0, required: true, value: order.total },
        { name: 'paymentReference', label: 'Payment reference', placeholder: 'Optional transaction reference' },
        { name: 'notes', label: 'Sale note', type: 'textarea', span: 2, rows: 2 }
      ],
      values: { paymentMethod: order.paymentMethod || 'Cash', amountPaid: order.total },
      submitText: 'Complete sale',
      footerExtra: `<span class="muted small" style="margin-right:auto">Total ${Utils.money(order.total)}</span>`,
      async onSubmit(data) {
        if (Number(data.amountPaid) > Number(order.total) && !App.settings.allowPartialPayment) {
          // overpayment is allowed; change is calculated
        }
        const sale = await DB.createSale({
          items: items.map(i => {
            const product = map[i.productId];
            return {
              productId: i.productId, quantity: i.quantity,
              unitPrice: Number(i.unitPrice),
              unitCost: Number(product?.costPrice) || 0,
              discount: Number(i.discount) || 0
            };
          }),
          customerId: order.customerId,
          customerName: order.customerName,
          customerPhone: order.customerPhone,
          discount: Number(order.discount) || 0,
          amountPaid: Number(data.amountPaid) || 0,
          paymentMethod: data.paymentMethod,
          paymentReference: data.paymentReference,
          notes: data.notes,
          orderId
        });
        const updated = Object.assign({}, order, {
          status: 'delivered', paymentStatus: sale.outstandingBalance > 0 ? 'partial' : 'paid',
          convertedSaleId: sale.id, stockAllocated: 1,
          updatedAt: Utils.nowISO(), synced: 0, version: (Number(order.version) || 0) + 1
        });
        await DB.db.orders.put(updated);
        await DB.enqueue('orders', orderId, 'update', {
          order: updated, items: await DB.db.order_items.where('orderId').equals(orderId).toArray()
        });
        await DB.logAudit('convert', 'orders', orderId, `Order ${order.orderNo} converted to sale ${sale.receiptNo}`);
        Utils.toast('success', 'Order converted', `${order.orderNo} → ${sale.receiptNo}. Stock deducted once.`);
        document.querySelector('.modal-backdrop')?.remove();
        document.body.style.overflow = '';
        App.router();
        App.refreshSyncBadges();
      }
    });
  }

  async function exportOrders() {
    const rows = filtered();
    UI.exportRows('csv', {
      rows, filename: 'ocson-orders-' + Utils.todayISO(),
      columns: [
        { key: 'orderNo', label: 'Order Number' }, { key: 'date', label: 'Date', value: o => Utils.formatDateTime(o.date) },
        { key: 'customerName', label: 'Customer' }, { key: 'customerPhone', label: 'Phone' },
        { key: 'channel', label: 'Channel' }, { key: 'items', label: 'Items', value: o => (o.items || []).reduce((s, i) => s + i.quantity, 0) },
        { key: 'total', label: 'Total' }, { key: 'paymentStatus', label: 'Payment Status' },
        { key: 'status', label: 'Order Status' }, { key: 'deliveryDate', label: 'Delivery Date' },
        { key: 'stockAllocated', label: 'Stock Allocated', value: o => o.stockAllocated ? 'Yes' : 'No' }
      ]
    });
  }

  window.Modules.orders = {
    title: 'Orders',
    subtitle: 'Order fulfilment and conversion to sales',
    render
  };
})();
