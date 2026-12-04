/* ==========================================================================
   Ocson Store Inc — Sales and Point of Sale
   Sales are saved locally (sale + items + stock movements + payment) before
   any cloud sync begins. Duplicate submissions and negative stock are blocked.
   ========================================================================== */
(function () {
  'use strict';

  const CART_KEY = 'ocson_pos_cart';
  const state = {
    tab: 'pos',
    products: [], categories: [], customers: [],
    search: '', category: '',
    cart: [], customerId: '', discount: 0, amountPaid: '', paymentMethod: 'Cash',
    notes: '', amountEdited: false, processing: false, cartKey: null,
    historySearch: '', historyMethod: '', historyFrom: '', historyTo: '', historyPage: 1, historyPerPage: 12,
    returnsPage: 1
  };

  /* ------------------------------------------------------------- Helpers */
  function canSell() { return Auth.can('sales.create'); }
  function canDiscount() {
    if (Auth.can('sales.refund')) return true;
    const setting = App.settings.discountPermission || 'manager';
    return setting === 'all';
  }

  function cartTotals() {
    const subtotal = state.cart.reduce((s, i) => s + i.qty * i.unitPrice, 0);
    const discount = Math.min(Number(state.discount) || 0, subtotal);
    const taxable = Math.max(0, subtotal - discount);
    const settings = App.settings || {};
    let tax = 0;
    if (settings.taxEnabled) {
      const rate = Number(settings.taxRate) || 0;
      tax = settings.taxInclusive ? taxable - taxable / (1 + rate / 100) : taxable * rate / 100;
    }
    const total = Utils.round2(settings.taxEnabled && !settings.taxInclusive ? taxable + tax : taxable);
    return { subtotal: Utils.round2(subtotal), discount: Utils.round2(discount), tax: Utils.round2(tax), total };
  }

  function cartCount() { return state.cart.reduce((s, i) => s + i.qty, 0); }

  function saveCart() {
    try {
      sessionStorage.setItem(CART_KEY, JSON.stringify({
        cart: state.cart, customerId: state.customerId, discount: state.discount,
        paymentMethod: state.paymentMethod, notes: state.notes, cartKey: state.cartKey
      }));
    } catch (_) { /* storage full */ }
  }

  function restoreCart() {
    try {
      const raw = sessionStorage.getItem(CART_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (Array.isArray(data.cart)) state.cart = data.cart;
      state.customerId = data.customerId || '';
      state.discount = data.discount || 0;
      state.paymentMethod = data.paymentMethod || 'Cash';
      state.notes = data.notes || '';
      state.cartKey = data.cartKey || null;
    } catch (_) { /* ignore */ }
  }

  /* --------------------------------------------------------------- Render */
  async function render(view, params) {
    if (params.q) { state.historySearch = params.q; }
    state.tab = params.tab || 'pos';
    await loadData();
    if (!state.cartKey) state.cartKey = Utils.idempotencyKey();
    if (state.tab === 'pos') restoreCart();
    if (state.cart.length) {
      // Drop cart lines whose product disappeared and refresh prices from the catalogue.
      state.cart = state.cart.map(line => {
        const product = state.products.find(p => p.id === line.productId);
        if (!product) return null;
        return Object.assign({}, line, {
          name: product.name, sku: product.sku, unitPrice: Number(product.sellingPrice) || line.unitPrice,
          unitCost: Number(product.costPrice) || line.unitCost, image: product.image || '',
          stock: Number(product.stock) || 0
        });
      }).filter(Boolean);
    }

    view.innerHTML = `
      <div class="page-intro">
        <div class="section-head">
          <div><h2>Sales & Point of Sale</h2><p>Record a sale offline or online. Stock, profit and receipts update immediately.</p></div>
          <div class="page-actions">
            ${canSell() ? `<button class="btn btn-primary" id="go-pos"><i data-lucide="shopping-cart"></i> New sale</button>` : ''}
            <button class="btn btn-outline" id="sales-export"><i data-lucide="file-down"></i> Export sales</button>
          </div>
        </div>
      </div>
      <div class="tabs" id="sales-tabs">
        <button data-tab="pos" class="${state.tab === 'pos' ? 'active' : ''}"><i data-lucide="scan-line" style="width:14px;height:14px"></i> Point of Sale</button>
        <button data-tab="history" class="${state.tab === 'history' ? 'active' : ''}"><i data-lucide="receipt-text" style="width:14px;height:14px"></i> Sales history</button>
        <button data-tab="returns" class="${state.tab === 'returns' ? 'active' : ''}"><i data-lucide="undo-2" style="width:14px;height:14px"></i> Returns & refunds</button>
      </div>
      <section id="tab-pos" class="${state.tab === 'pos' ? '' : 'hidden'}">${posHTML()}</section>
      <section id="tab-history" class="${state.tab === 'history' ? '' : 'hidden'}">
        <div id="history-kpis" class="kpi-grid"></div>
        <div class="toolbar">
          <div class="search-box"><i data-lucide="search"></i><input type="search" id="hist-search" placeholder="Search receipt, customer…" value="${Utils.escapeHTML(state.historySearch)}" /></div>
          <input type="date" class="filter-date" id="hist-from" value="${state.historyFrom}" aria-label="From date" />
          <span class="toolbar-label">to</span>
          <input type="date" class="filter-date" id="hist-to" value="${state.historyTo}" aria-label="To date" />
          <select class="filter-select" id="hist-method">
            <option value="">All payment methods</option>
            <option>Cash</option><option>Mobile Money</option><option>Bank Transfer</option>
          </select>
          <div class="spacer"></div>
          <button class="btn btn-sm btn-ghost" id="hist-today">Today</button>
          <button class="btn btn-sm btn-ghost" id="hist-7">7 days</button>
          <button class="btn btn-sm btn-ghost" id="hist-30">30 days</button>
          <button class="btn btn-sm btn-ghost" id="hist-all">All</button>
        </div>
        <div class="panel"><div id="history-table"></div><div id="history-pager"></div></div>
      </section>
      <section id="tab-returns" class="${state.tab === 'returns' ? '' : 'hidden'}">
        <div class="section-head">
          <div><h3>Returns and refunds</h3><p>Returns never delete the original sale. Stock is restored when selected.</p></div>
          <div class="page-actions"><button class="btn btn-primary" id="new-return"><i data-lucide="undo-2"></i> Process return</button></div>
        </div>
        <div class="panel"><div id="returns-table"></div><div id="returns-pager"></div></div>
      </section>`;

    Utils.icons(view);
    bind(view);
    refreshPOS();
    refreshHistory();
    refreshReturns();
  }

  async function loadData() {
    const [products, categories, customers] = await Promise.all([
      DB.db.products.filter(p => !p.deleted && p.status === 'active').toArray(),
      DB.db.categories.filter(c => !c.deleted).toArray(),
      DB.db.customers.filter(c => !c.deleted && c.status === 'active').toArray()
    ]);
    state.products = products.sort((a, b) => a.name.localeCompare(b.name));
    state.categories = categories.sort((a, b) => a.name.localeCompare(b.name));
    state.customers = customers.sort((a, b) => a.name.localeCompare(b.name));
  }

  /* ------------------------------------------------------------------ POS */
  function posHTML() {
    return `<div class="pos-layout">
      <div class="pos-catalogue">
        <div class="pos-top">
          <div class="search-box"><i data-lucide="search"></i><input type="search" id="pos-search" placeholder="Search product name or SKU…" autocomplete="off" /></div>
          <div class="search-box" style="flex:0 0 240px">
            <i data-lucide="scan-barcode"></i>
            <input type="text" id="pos-barcode" placeholder="Scan barcode & press Enter" autocomplete="off" />
          </div>
        </div>
        <div class="pos-filter-row" id="pos-categories">
          <button class="active" data-cat="">All products</button>
          ${state.categories.map(c => `<button data-cat="${Utils.escapeHTML(c.id)}">${Utils.escapeHTML(c.name)}</button>`).join('')}
        </div>
        <div class="pos-product-grid" id="pos-grid"></div>
      </div>
      <aside class="pos-cart" aria-label="Shopping cart">
        <div class="cart-head">
          <h3><i data-lucide="shopping-bag" style="width:17px;height:17px"></i> Current sale <span class="cart-count" id="cart-count">0</span></h3>
          <button class="link-btn" id="cart-clear" style="font-size:.7rem;color:var(--muted)">Clear</button>
        </div>
        <div class="cart-customer">
          <div class="customer-line">
            <select id="cart-customer" aria-label="Customer">
              <option value="">Walk-in customer</option>
              ${state.customers.map(c => `<option value="${Utils.escapeHTML(c.id)}" ${state.customerId === c.id ? 'selected' : ''}>${Utils.escapeHTML(c.name)}${c.outstandingBalance ? ' — owes ' + Utils.money(c.outstandingBalance) : ''}</option>`).join('')}
            </select>
            <button class="icon-btn" id="quick-customer" title="Register customer"><i data-lucide="user-plus"></i></button>
          </div>
        </div>
        <div class="cart-items" id="cart-items"></div>
        <div class="cart-summary" id="cart-summary"></div>
        <div class="cart-checkout">
          <div class="pay-methods" id="pay-methods">
            ${[['Cash', 'banknote'], ['Mobile Money', 'smartphone'], ['Bank Transfer', 'landmark']].map(([m, icon]) =>
              `<button class="pay-method ${state.paymentMethod === m ? 'active' : ''}" data-method="${m}"><i data-lucide="${icon}"></i>${m}</button>`).join('')}
          </div>
          <label class="field" style="margin-bottom:2px">
            <span>Amount paid</span>
            <input type="number" id="amount-paid" min="0" step="100" placeholder="0" value="${state.amountPaid}" />
          </label>
          <div id="change-line" class="summary-row" style="min-height:20px"></div>
          <label class="field" style="margin-bottom:2px">
            <span>Discount (UGX) ${canDiscount() ? '' : '· restricted'}</span>
            <input type="number" id="cart-discount" min="0" step="100" value="${state.discount || ''}" placeholder="0" ${canDiscount() ? '' : 'disabled title="Discount permission required"'} />
          </label>
          <button class="btn btn-primary btn-lg" id="complete-sale"><i data-lucide="check-circle-2"></i> Complete sale</button>
          <div class="cart-clear"><button type="button" class="link-btn" id="cart-hold-note">Cart saved automatically on this device</button></div>
        </div>
      </aside>
    </div>`;
  }

  function refreshPOS() {
    const q = state.search.trim().toLowerCase();
    const list = state.products.filter(p => {
      if (state.category && p.categoryId !== state.category) return false;
      if (q && ![p.name, p.sku, p.barcode, p.brand].join(' ').toLowerCase().includes(q)) return false;
      return true;
    });
    const grid = document.getElementById('pos-grid');
    if (!grid) return;
    if (!list.length) {
      grid.innerHTML = Utils.emptyState('package-search', 'No products found',
        state.products.length ? 'Try a different search or category.' : 'Add products in the Products module to start selling.');
      Utils.icons(grid);
      return;
    }
    grid.innerHTML = list.map(p => {
      const stock = Number(p.stock) || 0;
      const inCart = state.cart.find(i => i.productId === p.id);
      const available = stock - (inCart ? inCart.qty : 0);
      const stockClass = stock <= 0 ? 'none' : stock <= Number(p.minStock || 0) ? 'low' : '';
      return `<button class="pos-product ${stock <= 0 ? 'out' : ''}" data-product="${Utils.escapeHTML(p.id)}" ${stock <= 0 ? 'disabled' : ''}>
        <div class="p-img">${p.image ? `<img src="${Utils.escapeHTML(p.image)}" alt="" />` : '<i data-lucide="package"></i>'}</div>
        <div class="p-name">${Utils.escapeHTML(p.name)}</div>
        <div class="p-meta"><span class="p-price">${Utils.money(p.sellingPrice)}</span><span class="p-stock ${stockClass}">${stock <= 0 ? 'Out' : available + ' left'}</span></div>
        ${stock > 0 ? '<span class="p-add"><i data-lucide="plus"></i></span>' : ''}
      </button>`;
    }).join('');
    Utils.icons(grid);
    grid.querySelectorAll('[data-product]').forEach(btn => btn.addEventListener('click', () => addToCart(btn.dataset.product)));
    document.getElementById('pos-categories')?.querySelectorAll('button').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.cat === state.category);
    });
  }

  function addToCart(productId, quantity) {
    const product = state.products.find(p => p.id === productId);
    if (!product) return;
    const stock = Number(product.stock) || 0;
    if (stock <= 0) { Utils.toast('warn', 'Out of stock', `${product.name} cannot be sold.`); return; }
    const existing = state.cart.find(i => i.productId === productId);
    const addQty = Number(quantity) || 1;
    const currentQty = existing ? existing.qty : 0;
    if (currentQty + addQty > stock) {
      Utils.toast('warn', 'Not enough stock', `${product.name} has only ${stock} unit(s) available.`);
      return;
    }
    if (existing) existing.qty += addQty;
    else state.cart.push({
      productId: product.id, name: product.name, sku: product.sku || '',
      qty: addQty, unitPrice: Number(product.sellingPrice) || 0,
      unitCost: Number(product.costPrice) || 0, image: product.image || '', stock
    });
    state.amountEdited = false;
    saveCart();
    renderCart();
    refreshPOS();
  }

  function setQty(productId, qty) {
    const line = state.cart.find(i => i.productId === productId);
    if (!line) return;
    const product = state.products.find(p => p.id === productId);
    const stock = Number(product?.stock) || 0;
    const value = Math.max(0, Math.round(qty));
    if (value > stock) { Utils.toast('warn', 'Not enough stock', `Only ${stock} unit(s) available.`); return; }
    if (value === 0) state.cart = state.cart.filter(i => i.productId !== productId);
    else line.qty = value;
    state.amountEdited = false;
    saveCart();
    renderCart();
    refreshPOS();
  }

  function renderCart() {
    const itemsEl = document.getElementById('cart-items');
    if (!itemsEl) return;
    const totals = cartTotals();
    if (!state.cart.length) {
      itemsEl.innerHTML = `<div class="cart-empty"><i data-lucide="shopping-cart"></i><div class="small">Cart is empty</div><div class="tiny">Tap a product to add it</div></div>`;
    } else {
      itemsEl.innerHTML = state.cart.map(line => `
        <div class="cart-item" data-line="${Utils.escapeHTML(line.productId)}">
          <div class="ci-text"><strong>${Utils.escapeHTML(line.name)}</strong><small>${Utils.money(line.unitPrice)} each</small></div>
          <div class="qty-control">
            <button data-dec="${Utils.escapeHTML(line.productId)}" aria-label="Decrease"><i data-lucide="minus"></i></button>
            <span>${line.qty}</span>
            <button data-inc="${Utils.escapeHTML(line.productId)}" aria-label="Increase"><i data-lucide="plus"></i></button>
          </div>
          <div class="ci-total">${Utils.money(line.qty * line.unitPrice)}</div>
          <button class="ci-remove" data-remove="${Utils.escapeHTML(line.productId)}" aria-label="Remove"><i data-lucide="x"></i></button>
        </div>`).join('');
      Utils.icons(itemsEl);
    }
    const countEl = document.getElementById('cart-count');
    if (countEl) countEl.textContent = cartCount();
    const summary = document.getElementById('cart-summary');
    if (summary) {
      summary.innerHTML = `
        <div class="summary-row"><span>Subtotal (${cartCount()} items)</span><span>${Utils.money(totals.subtotal)}</span></div>
        ${totals.discount ? `<div class="summary-row"><span>Discount</span><span class="discount">− ${Utils.money(totals.discount)}</span></div>` : ''}
        ${totals.tax ? `<div class="summary-row"><span>Tax included (${App.settings.taxRate || 0}%)</span><span>${Utils.money(totals.tax)}</span></div>` : ''}
        <div class="summary-row total"><span>Total payable</span><span>${Utils.money(totals.total)}</span></div>`;
    }
    const amountInput = document.getElementById('amount-paid');
    if (amountInput) {
      if (!state.amountEdited) {
        state.amountPaid = totals.total ? String(totals.total) : '';
        amountInput.value = state.amountPaid;
      }
    }
    const changeLine = document.getElementById('change-line');
    if (changeLine) {
      const paid = Number(state.amountPaid) || 0;
      const balance = totals.total - paid;
      changeLine.innerHTML = balance > 0
        ? `<span class="text-amber">Outstanding</span><span class="text-amber">${Utils.money(balance)}</span>`
        : (paid > 0 ? `<span class="text-green">Change due</span><span class="text-green">${Utils.money(paid - totals.total)}</span>` : '<span class="muted">Enter amount received</span><span></span>');
    }
    document.querySelectorAll('[data-dec]').forEach(b => b.addEventListener('click', () => setQty(b.dataset.dec, (state.cart.find(i => i.productId === b.dataset.dec)?.qty || 1) - 1)));
    document.querySelectorAll('[data-inc]').forEach(b => b.addEventListener('click', () => setQty(b.dataset.inc, (state.cart.find(i => i.productId === b.dataset.inc)?.qty || 0) + 1)));
    document.querySelectorAll('[data-remove]').forEach(b => b.addEventListener('click', () => setQty(b.dataset.remove, 0)));
  }

  /* ------------------------------------------------------------ Complete */
  async function completeSale() {
    if (state.processing) return;
    if (!Auth.require('sales.create')) return;
    if (!state.cart.length) { Utils.toast('warn', 'Cart is empty', 'Add at least one product.'); return; }
    const totals = cartTotals();
    const amountPaid = state.amountPaid === '' ? totals.total : Number(state.amountPaid);
    if (!App.settings.allowPartialPayment && amountPaid < totals.total) {
      Utils.toast('warn', 'Full payment required', 'Partial payments are disabled in Settings.');
      return;
    }
    if (amountPaid <= 0 && totals.total > 0) {
      Utils.toast('warn', 'No payment recorded', 'Enter the amount received, or enable partial payments with a zero amount for a credit sale.');
    }
    const btn = document.getElementById('complete-sale');
    state.processing = true;
    UI.setButtonLoading(btn, true, 'Saving locally…');
    try {
      const sale = await DB.createSale({
        id: Utils.uid('sale'),
        items: state.cart.map(i => ({
          productId: i.productId, quantity: i.qty, unitPrice: i.unitPrice,
          unitCost: i.unitCost, discount: 0
        })),
        customerId: state.customerId || null,
        customerName: state.customers.find(c => c.id === state.customerId)?.name || 'Walk-in Customer',
        discount: Number(state.discount) || 0,
        amountPaid,
        paymentMethod: state.paymentMethod,
        notes: state.notes,
        idempotencyKey: state.cartKey
      });
      state.cart = [];
      state.discount = 0;
      state.amountPaid = '';
      state.amountEdited = false;
      state.cartKey = Utils.idempotencyKey();
      sessionStorage.removeItem(CART_KEY);
      await loadData();
      renderCart();
      refreshPOS();
      refreshHistory();
      Utils.toast('success', 'Sale completed', `${sale.receiptNo} saved locally.${sale.outstandingBalance ? ' Balance ' + Utils.money(sale.outstandingBalance) : ''}`);
      showReceipt(sale.id, true);
      App.refreshSyncBadges();
      if (navigator.onLine && API.isConfigured()) setTimeout(() => Sync.autoSync('sale'), 500);
    } catch (err) {
      console.error(err);
      if (err && err.name === 'StockError') {
        Utils.toast('error', 'Stock changed — sale not saved', err.message);
        await loadData();
        refreshPOS();
      } else {
        Utils.toast('error', 'Sale failed', err.message || String(err));
      }
    } finally {
      state.processing = false;
      UI.setButtonLoading(btn, false);
    }
  }

  /* --------------------------------------------------------------- Receipt */
  function receiptHTML(sale, items) {
    const s = App.settings || {};
    return `<div class="receipt" id="receipt-print">
      <h2>${Utils.escapeHTML(s.businessName || 'Ocson Store Inc')}</h2>
      <div class="r-muted">${Utils.escapeHTML(s.address || '')}<br>${Utils.escapeHTML(s.phone || '')}${s.email ? ' · ' + Utils.escapeHTML(s.email) : ''}</div>
      <hr>
      <table class="r-lines">
        <tr><td>Receipt</td><td class="r-right"><strong>${Utils.escapeHTML(sale.receiptNo)}</strong></td></tr>
        <tr><td>Date</td><td class="r-right">${Utils.formatDateTime(sale.date)}</td></tr>
        <tr><td>Cashier</td><td class="r-right">${Utils.escapeHTML(sale.salesperson || '—')}</td></tr>
        <tr><td>Customer</td><td class="r-right">${Utils.escapeHTML(sale.customerName || 'Walk-in Customer')}</td></tr>
      </table>
      <hr>
      <table>
        <thead><tr><td><strong>Item</strong></td><td class="r-right"><strong>Qty</strong></td><td class="r-right"><strong>Amount</strong></td></tr></thead>
        <tbody>
          ${items.map(i => `<tr><td>${Utils.escapeHTML(i.productName)}<br><span class="tiny">${Utils.money(i.unitPrice)} × ${i.quantity}</span></td><td class="r-right">${i.quantity}</td><td class="r-right">${Utils.money(i.lineTotal)}</td></tr>`).join('')}
        </tbody>
      </table>
      <hr>
      <table class="r-lines">
        <tr><td>Subtotal</td><td class="r-right">${Utils.money(sale.subtotal)}</td></tr>
        ${sale.discount ? `<tr><td>Discount</td><td class="r-right">− ${Utils.money(sale.discount)}</td></tr>` : ''}
        ${sale.tax ? `<tr><td>Tax</td><td class="r-right">${Utils.money(sale.tax)}</td></tr>` : ''}
        <tr class="r-total"><td>Total</td><td class="r-right">${Utils.money(sale.total)}</td></tr>
        <tr><td>Paid (${Utils.escapeHTML(sale.paymentMethod)})</td><td class="r-right">${Utils.money(sale.amountPaid)}</td></tr>
        ${sale.changeDue ? `<tr><td>Change</td><td class="r-right">${Utils.money(sale.changeDue)}</td></tr>` : ''}
        ${sale.outstandingBalance ? `<tr><td>Balance due</td><td class="r-right"><strong>${Utils.money(sale.outstandingBalance)}</strong></td></tr>` : ''}
      </table>
      <hr>
      <div class="rfoot">${Utils.escapeHTML(s.receiptFooter || 'Thank you for shopping with us.')}<br>${Utils.escapeHTML(sale.status === 'completed' ? 'Sale completed' : sale.status)} · ${Utils.escapeHTML(sale.id.slice(-8).toUpperCase())}<br>Powered by Ocson Store Inc</div>
    </div>`;
  }

  async function showReceipt(saleId, afterSale) {
    const data = await DB.getSale(saleId);
    if (!data) { Utils.toast('error', 'Receipt not found'); return; }
    const { sale, items } = data;
    Utils.modal({
      title: 'Receipt',
      subtitle: sale.receiptNo,
      size: 'narrow',
      body: `<div class="receipt-shell">${receiptHTML(sale, items)}</div>
        <div class="receipt-actions">
          <button class="btn btn-outline btn-sm" id="receipt-print-btn"><i data-lucide="printer"></i> Print</button>
          <button class="btn btn-outline btn-sm" id="receipt-pdf-btn"><i data-lucide="file-text"></i> PDF</button>
          <button class="btn btn-outline btn-sm" id="receipt-share-btn"><i data-lucide="copy"></i> Copy text</button>
        </div>
        ${afterSale ? '<div class="callout success mt-16"><i data-lucide="cloud-off"></i><span>Saved on this device. It will synchronise automatically when online — no internet is required to complete a sale.</span></div>' : ''}`,
      footer: `<button class="btn btn-outline" data-modal-close>Close</button>${Auth.can('sales.refund') ? `<button class="btn btn-navy" id="receipt-return"><i data-lucide="undo-2"></i> Process return</button>` : ''}`,
      onMount(el, close) {
        el.querySelector('#receipt-print-btn').addEventListener('click', () => Utils.printHTML(receiptHTML(sale, items), 'Receipt ' + sale.receiptNo));
        el.querySelector('#receipt-pdf-btn').addEventListener('click', () => downloadReceiptPDF(sale, items));
        el.querySelector('#receipt-share-btn').addEventListener('click', async () => {
          const text = `Ocson Store Inc\nReceipt ${sale.receiptNo}\n${Utils.formatDateTime(sale.date)}\nCustomer: ${sale.customerName}\n${items.map(i => `${i.productName} × ${i.quantity} = ${Utils.money(i.lineTotal)}`).join('\n')}\nTotal: ${Utils.money(sale.total)}\nPaid: ${Utils.money(sale.amountPaid)}\nBalance: ${Utils.money(sale.outstandingBalance)}`;
          const ok = await Utils.copyText(text);
          Utils.toast(ok ? 'success' : 'error', ok ? 'Receipt copied' : 'Copy failed', ok ? 'Paste it into a message or document.' : 'Your browser blocked clipboard access.');
        });
        el.querySelector('#receipt-return')?.addEventListener('click', () => { close(); openReturn(sale.id); });
      }
    });
  }

  function downloadReceiptPDF(sale, items) {
    Utils.exportPDF({
      title: 'Sales Receipt',
      subtitle: sale.receiptNo,
      filename: `${sale.receiptNo}.pdf`,
      meta: [
        `Date: ${Utils.formatDateTime(sale.date)}`,
        `Customer: ${sale.customerName || 'Walk-in Customer'}`,
        `Salesperson: ${sale.salesperson || '—'}`,
        `Payment: ${sale.paymentMethod}`
      ],
      columns: [
        { key: 'productName', label: 'Item', weight: 2.2 },
        { key: 'quantity', label: 'Qty', align: 'right', weight: .6 },
        { key: 'unitPrice', label: 'Unit price', align: 'right', weight: 1, value: i => Utils.money(i.unitPrice) },
        { key: 'lineTotal', label: 'Amount', align: 'right', weight: 1, value: i => Utils.money(i.lineTotal) }
      ],
      rows: items,
      summary: [
        { label: 'Total', value: Utils.money(sale.total) },
        { label: 'Paid', value: Utils.money(sale.amountPaid) },
        { label: 'Balance', value: Utils.money(sale.outstandingBalance) }
      ],
      footer: App.settings.receiptFooter || 'Thank you for shopping with Ocson Store Inc.'
    });
  }

  /* --------------------------------------------------------------- History */
  async function refreshHistory() {
    let sales = await DB.db.sales.toArray();
    const q = state.historySearch.trim().toLowerCase();
    sales = sales.filter(s => {
      if (s.status === 'voided') return false;
      if (state.historyMethod && s.paymentMethod !== state.historyMethod) return false;
      if (state.historyFrom && new Date(s.date) < new Date(state.historyFrom + 'T00:00:00')) return false;
      if (state.historyTo && new Date(s.date) > new Date(state.historyTo + 'T23:59:59')) return false;
      if (q && ![s.receiptNo, s.customerName, s.customerPhone, s.salesperson].join(' ').toLowerCase().includes(q)) return false;
      return true;
    });
    sales = Utils.sortBy(sales, 'date', 'desc');

    const revenue = sales.filter(s => s.status !== 'refunded').reduce((sum, s) => sum + (Number(s.total) || 0), 0);
    const outstanding = sales.reduce((sum, s) => sum + (Number(s.outstandingBalance) || 0), 0);
    const kpiEl = document.getElementById('history-kpis');
    if (kpiEl) {
      kpiEl.innerHTML = [
        UI.kpi({ label: 'Sales in view', value: Utils.money(revenue, null, { compact: true }), icon: 'banknote', meta: `${sales.length} transaction(s)` }),
        UI.kpi({ label: 'Average sale', value: Utils.money(sales.length ? revenue / sales.length : 0), icon: 'trending-up', tone: 'navy', meta: 'Per completed sale' }),
        UI.kpi({ label: 'Cash collected', value: Utils.money(sales.reduce((s, x) => s + (Number(x.amountPaid) || 0), 0), null, { compact: true }), icon: 'wallet', tone: 'cyan', meta: 'Amount received' }),
        UI.kpi({ label: 'Outstanding', value: Utils.money(outstanding), icon: 'clock', tone: 'amber', meta: 'Customer balances' })
      ].join('');
      Utils.icons(kpiEl);
    }

    const page = Utils.paginate(sales, state.historyPage, state.historyPerPage);
    state.historyPage = page.page;
    const tableEl = document.getElementById('history-table');
    if (!tableEl) return;
    tableEl.innerHTML = UI.table({
      columns: [
        { key: 'receiptNo', label: 'Receipt', render: s => `<strong class="mono">${Utils.escapeHTML(s.receiptNo)}</strong><div class="tiny muted">${Utils.formatDateTime(s.date)}</div>` },
        { key: 'customerName', label: 'Customer', render: s => `${Utils.escapeHTML(s.customerName || 'Walk-in')}<div class="tiny muted">${Utils.escapeHTML(s.customerPhone || '')}</div>` },
        { key: 'itemCount', label: 'Items', align: 'right', render: s => Utils.num(s.itemCount || 0) },
        { key: 'total', label: 'Total', align: 'right', render: s => `<strong>${Utils.money(s.total)}</strong>` },
        { key: 'amountPaid', label: 'Paid', align: 'right', render: s => Utils.money(s.amountPaid) },
        { key: 'outstandingBalance', label: 'Balance', align: 'right', render: s => s.outstandingBalance ? `<span class="text-amber">${Utils.money(s.outstandingBalance)}</span>` : '—' },
        { key: 'paymentMethod', label: 'Payment', render: s => `<span class="badge grey">${Utils.escapeHTML(s.paymentMethod)}</span>` },
        { key: 'paymentStatus', label: 'Status', render: s => Utils.statusBadge(s.status === 'voided' ? 'cancelled' : s.paymentStatus) },
        { key: 'synced', label: 'Sync', render: s => s.synced === 1 ? '<span class="badge green">Synced</span>' : s.synced === 2 ? '<span class="badge red">Conflict</span>' : '<span class="badge amber">Local</span>' },
        {
          key: 'actions', label: '', align: 'right', render: s => `<div class="row-actions">
            <button class="icon-btn sm" data-receipt="${s.id}" title="View receipt"><i data-lucide="receipt"></i></button>
            ${Auth.can('sales.refund') ? `<button class="icon-btn sm" data-return="${s.id}" title="Return items"><i data-lucide="undo-2"></i></button>` : ''}
          </div>`
        }
      ],
      rows: page.items,
      emptyIcon: 'receipt', emptyTitle: 'No sales found', emptyMessage: 'Complete a sale in the POS or adjust your filters.'
    });
    document.getElementById('history-pager').innerHTML = UI.pagination(page.total, page.page, state.historyPerPage);
    Utils.icons(tableEl);
    Utils.icons(document.getElementById('history-pager'));
    tableEl.querySelectorAll('[data-receipt]').forEach(b => b.addEventListener('click', () => showReceipt(b.dataset.receipt)));
    tableEl.querySelectorAll('[data-return]').forEach(b => b.addEventListener('click', () => openReturn(b.dataset.return)));
    UI.bindPagination(document.getElementById('history-pager'), p => { state.historyPage = p; refreshHistory(); });
  }

  async function refreshReturns() {
    const returns = Utils.sortBy(await DB.db.returns.toArray(), 'date', 'desc');
    const page = Utils.paginate(returns, state.returnsPage, 12);
    state.returnsPage = page.page;
    const tableEl = document.getElementById('returns-table');
    if (!tableEl) return;
    const sales = await DB.db.sales.toArray();
    const saleMap = Object.fromEntries(sales.map(s => [s.id, s]));
    tableEl.innerHTML = UI.table({
      columns: [
        { key: 'date', label: 'Date', render: r => Utils.formatDateTime(r.date) },
        { key: 'saleId', label: 'Original sale', render: r => `<span class="mono">${Utils.escapeHTML(saleMap[r.saleId]?.receiptNo || '—')}</span>` },
        { key: 'productName', label: 'Product' },
        { key: 'quantity', label: 'Qty', align: 'right' },
        { key: 'refundAmount', label: 'Refund', align: 'right', render: r => Utils.money(r.refundAmount) },
        { key: 'reason', label: 'Reason', render: r => Utils.escapeHTML(r.reason || '—') },
        { key: 'userName', label: 'Recorded by' },
        { key: 'restock', label: 'Restocked', render: r => r.restock ? '<span class="badge green">Yes</span>' : '<span class="badge grey">No</span>' }
      ],
      rows: page.items,
      emptyIcon: 'undo-2', emptyTitle: 'No returns recorded', emptyMessage: 'Returns are recorded against the original sale and never delete history.'
    });
    document.getElementById('returns-pager').innerHTML = UI.pagination(page.total, page.page, 12);
    Utils.icons(tableEl);
    Utils.icons(document.getElementById('returns-pager'));
    UI.bindPagination(document.getElementById('returns-pager'), p => { state.returnsPage = p; refreshReturns(); });
  }

  async function openReturn(saleId) {
    if (!Auth.require('sales.refund')) return;
    let saleRow = saleId ? await DB.db.sales.get(saleId) : null;
    const recent = Utils.sortBy(await DB.db.sales.toArray(), 'date', 'desc').filter(s => s.status !== 'voided').slice(0, 100);
    if (!recent.length) { Utils.toast('warn', 'No sales', 'There are no sales available to return.'); return; }
    if (!saleRow) saleRow = recent[0];
    const saleData = await DB.getSale(saleRow.id);
    const items = saleData.items;
    const rowsHtml = items.map(item => {
      const remaining = item.quantity - (item.returnedQty || 0);
      return `<tr data-return-line="${item.id}">
        <td>${Utils.escapeHTML(item.productName)}<div class="tiny muted">${Utils.money(item.unitPrice)} · ${remaining} returnable</div></td>
        <td class="num"><input type="number" class="filter-date return-qty" min="0" max="${remaining}" value="0" step="1" ${remaining <= 0 ? 'disabled' : ''} style="width:80px" /></td>
        <td class="num">${Utils.money(item.lineTotal)}</td>
      </tr>`;
    }).join('');

    const fields = [
      { name: 'saleId', label: 'Original sale', type: 'select', required: true, span: 2,
        options: recent.map(s => ({ value: s.id, label: `${s.receiptNo} — ${s.customerName} — ${Utils.money(s.total)}` })) },
      { name: 'items', label: 'Return items', type: 'custom', span: 2, html: `<span class="field-label">Items to return</span>
        <div class="table-wrap"><table class="data-table" style="min-width:420px"><thead><tr><th>Item</th><th class="num">Return qty</th><th class="num">Line total</th></tr></thead><tbody id="return-rows">${rowsHtml}</tbody></table></div>` },
      { name: 'reason', label: 'Return reason', type: 'textarea', required: true, span: 2, placeholder: 'Why is the customer returning these items?' },
      { name: 'restock', label: 'Return stock to inventory', type: 'checkbox', value: true, hint: 'Uncheck for damaged goods that must not be resold.' }
    ];

    UI.openForm({
      title: 'Process customer return',
      subtitle: 'The original sale remains intact. A separate return record and stock movement will be created.',
      size: 'wide',
      fields,
      values: { saleId: saleRow.id, restock: true },
      submitText: 'Record return',
      onMount(el) {
        el.querySelector('[name="saleId"]').addEventListener('change', async e => {
          const d = await DB.getSale(e.target.value);
          if (!d) return;
          el.querySelector('#return-rows').innerHTML = d.items.map(item => {
            const remaining = item.quantity - (item.returnedQty || 0);
            return `<tr data-return-line="${item.id}">
              <td>${Utils.escapeHTML(item.productName)}<div class="tiny muted">${Utils.money(item.unitPrice)} · ${remaining} returnable</div></td>
              <td class="num"><input type="number" class="filter-date return-qty" min="0" max="${remaining}" value="0" step="1" ${remaining <= 0 ? 'disabled' : ''} style="width:80px" /></td>
              <td class="num">${Utils.money(item.lineTotal)}</td>
            </tr>`;
          }).join('');
        });
      },
      async onSubmit(data) {
        const selected = [];
        document.querySelectorAll('#return-rows [data-return-line]').forEach(tr => {
          const qty = Number(tr.querySelector('.return-qty')?.value) || 0;
          if (qty > 0) selected.push({ saleItemId: tr.dataset.returnLine, quantity: qty });
        });
        if (!selected.length) throw new Error('Enter a return quantity for at least one item.');
        const result = await DB.createReturn({
          saleId: data.saleId, items: selected, reason: data.reason,
          restock: !!data.restock
        });
        Utils.toast('success', 'Return recorded', `Refund value ${Utils.money(result.totalRefund)}. Original sale preserved.`);
        document.querySelector('.modal-backdrop')?.remove();
        document.body.style.overflow = '';
        await loadData();
        refreshPOS();
        refreshHistory();
        refreshReturns();
        App.refreshSyncBadges();
      }
    });
  }

  /* --------------------------------------------------------------- Binding */
  function bind(view) {
    document.querySelectorAll('#sales-tabs button').forEach(btn => {
      btn.addEventListener('click', () => {
        state.tab = btn.dataset.tab;
        document.querySelectorAll('#sales-tabs button').forEach(b => b.classList.toggle('active', b === btn));
        ['pos', 'history', 'returns'].forEach(t => document.getElementById('tab-' + t).classList.toggle('hidden', t !== state.tab));
        if (state.tab === 'history') refreshHistory();
        if (state.tab === 'returns') refreshReturns();
      });
    });
    document.getElementById('go-pos')?.addEventListener('click', () => {
      state.tab = 'pos';
      document.querySelectorAll('#sales-tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === 'pos'));
      ['pos', 'history', 'returns'].forEach(t => document.getElementById('tab-' + t).classList.toggle('hidden', t !== 'pos'));
    });
    document.getElementById('new-return')?.addEventListener('click', () => openReturn());
    document.getElementById('sales-export')?.addEventListener('click', exportSales);

    // POS
    UI.searchBind(document.getElementById('pos-search'), v => { state.search = v; refreshPOS(); });
    document.getElementById('pos-categories')?.querySelectorAll('button').forEach(btn => btn.addEventListener('click', () => {
      state.category = btn.dataset.cat;
      refreshPOS();
      document.querySelectorAll('#pos-categories button').forEach(b => b.classList.toggle('active', b === btn));
    }));
    const barcode = document.getElementById('pos-barcode');
    barcode?.addEventListener('keydown', async e => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const value = barcode.value.trim();
      if (!value) return;
      const product = state.products.find(p => String(p.barcode || '') === value) ||
        state.products.find(p => String(p.sku || '').toLowerCase() === value.toLowerCase());
      if (product) { addToCart(product.id); barcode.value = ''; }
      else Utils.toast('warn', 'Product not found', `No product matches barcode “${value}”.`);
    });
    barcode?.addEventListener('focus', () => { state.search = ''; const s = document.getElementById('pos-search'); if (s) s.value = ''; refreshPOS(); });

    document.getElementById('cart-customer')?.addEventListener('change', e => { state.customerId = e.target.value; saveCart(); });
    document.getElementById('quick-customer')?.addEventListener('click', quickAddCustomer);
    document.getElementById('cart-clear')?.addEventListener('click', async () => {
      if (!state.cart.length) return;
      const ok = await Utils.confirmAction({ title: 'Clear this sale?', message: 'All items will be removed from the cart.', confirmText: 'Clear cart', danger: true });
      if (!ok) return;
      state.cart = []; state.discount = 0; state.amountPaid = '';
      sessionStorage.removeItem(CART_KEY);
      renderCart(); refreshPOS();
    });
    document.getElementById('amount-paid')?.addEventListener('input', e => { state.amountEdited = true; state.amountPaid = e.target.value; renderCart(); });
    document.getElementById('cart-discount')?.addEventListener('input', e => {
      state.discount = Math.max(0, Number(e.target.value) || 0);
      state.amountEdited = false;
      renderCart();
    });
    document.querySelectorAll('#pay-methods [data-method]').forEach(btn => btn.addEventListener('click', () => {
      state.paymentMethod = btn.dataset.method;
      document.querySelectorAll('#pay-methods [data-method]').forEach(b => b.classList.toggle('active', b === btn));
      saveCart();
    }));
    document.getElementById('complete-sale')?.addEventListener('click', completeSale);

    // History
    UI.searchBind(document.getElementById('hist-search'), v => { state.historySearch = v; state.historyPage = 1; refreshHistory(); });
    document.getElementById('hist-from')?.addEventListener('change', e => { state.historyFrom = e.target.value; state.historyPage = 1; refreshHistory(); });
    document.getElementById('hist-to')?.addEventListener('change', e => { state.historyTo = e.target.value; state.historyPage = 1; refreshHistory(); });
    document.getElementById('hist-method')?.addEventListener('change', e => { state.historyMethod = e.target.value; state.historyPage = 1; refreshHistory(); });
    const setPreset = days => {
      const to = new Date(); const from = new Date();
      if (days) from.setDate(from.getDate() - (days - 1));
      state.historyFrom = days ? Utils.dateKey(from) : '';
      state.historyTo = days ? Utils.dateKey(to) : '';
      document.getElementById('hist-from').value = state.historyFrom;
      document.getElementById('hist-to').value = state.historyTo;
      state.historyPage = 1; refreshHistory();
    };
    document.getElementById('hist-today')?.addEventListener('click', () => setPreset(1));
    document.getElementById('hist-7')?.addEventListener('click', () => setPreset(7));
    document.getElementById('hist-30')?.addEventListener('click', () => setPreset(30));
    document.getElementById('hist-all')?.addEventListener('click', () => setPreset(0));
  }

  async function quickAddCustomer() {
    if (!Auth.require('customers.manage')) return;
    UI.openForm({
      title: 'Register customer',
      fields: [
        { name: 'name', label: 'Full name', required: true, span: 2 },
        { name: 'phone', label: 'Telephone', type: 'tel', required: true },
        { name: 'email', label: 'Email', type: 'email' },
        { name: 'address', label: 'Physical address', type: 'textarea', span: 2, rows: 2 }
      ],
      submitText: 'Save customer',
      async onSubmit(data) {
        const customer = await DB.save('customers', {
          id: Utils.uid('cus'), name: data.name.trim(), phone: data.phone.trim(),
          email: data.email || '', address: data.address || '',
          totalPurchases: 0, outstandingBalance: 0, status: 'active',
          registeredAt: Utils.nowISO()
        }, { op: 'create' });
        document.querySelector('.modal-backdrop')?.remove();
        document.body.style.overflow = '';
        await loadData();
        state.customerId = customer.id;
        const select = document.getElementById('cart-customer');
        if (select) {
          const option = document.createElement('option');
          option.value = customer.id; option.textContent = customer.name; option.selected = true;
          select.appendChild(option);
        }
        saveCart();
        Utils.toast('success', 'Customer registered', customer.name);
      }
    });
  }

  async function exportSales() {
    let sales = await DB.db.sales.toArray();
    const q = state.historySearch.trim().toLowerCase();
    sales = sales.filter(s => {
      if (state.historyFrom && new Date(s.date) < new Date(state.historyFrom + 'T00:00:00')) return false;
      if (state.historyTo && new Date(s.date) > new Date(state.historyTo + 'T23:59:59')) return false;
      if (state.historyMethod && s.paymentMethod !== state.historyMethod) return false;
      if (q && ![s.receiptNo, s.customerName].join(' ').toLowerCase().includes(q)) return false;
      return true;
    });
    UI.exportRows('csv', {
      rows: Utils.sortBy(sales, 'date', 'desc'), filename: 'ocson-sales-' + Utils.todayISO(),
      columns: [
        { key: 'receiptNo', label: 'Receipt' }, { key: 'date', label: 'Date', value: s => Utils.formatDateTime(s.date) },
        { key: 'customerName', label: 'Customer' }, { key: 'customerPhone', label: 'Phone' },
        { key: 'itemCount', label: 'Items' }, { key: 'subtotal', label: 'Subtotal' },
        { key: 'discount', label: 'Discount' }, { key: 'total', label: 'Total' },
        { key: 'amountPaid', label: 'Paid' }, { key: 'outstandingBalance', label: 'Balance' },
        { key: 'paymentMethod', label: 'Payment Method' }, { key: 'paymentStatus', label: 'Payment Status' },
        { key: 'salesperson', label: 'Salesperson' }, { key: 'status', label: 'Status' },
        { key: 'synced', label: 'Sync Status', value: s => s.synced === 1 ? 'Synced' : s.synced === 2 ? 'Conflict' : 'Pending' }
      ]
    });
  }

  window.Modules.sales = {
    title: 'Sales & POS',
    subtitle: 'Point of sale, receipts and transaction history',
    render
  };
})();
