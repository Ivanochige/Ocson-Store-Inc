/* ==========================================================================
   Ocson Store Inc — Local database (IndexedDB via Dexie.js)
   The local database is the source of truth while a device is offline.
   Every business change is written here first, then queued for cloud sync.
   ========================================================================== */
(function () {
  'use strict';

  if (!window.Dexie) {
    document.body.innerHTML = '<div style="padding:40px;font-family:sans-serif"><h2>Database engine missing</h2><p>Dexie.js could not be loaded. Check js/vendor/dexie.min.js.</p></div>';
    throw new Error('Dexie.js is required');
  }

  const db = new Dexie('ocson_store_inc');

  // Schema: only indexed fields are listed. Underscore names mirror Sheets tabs.
  db.version(1).stores({
    users: '&id, username, email, role, status, updatedAt, synced',
    products: '&id, sku, barcode, categoryId, supplierId, brand, name, status, stock, updatedAt, synced, deleted',
    categories: '&id, name, updatedAt, synced',
    inventory: '&id, productId, updatedAt, synced',
    sales: '&id, receiptNo, customerId, date, status, paymentStatus, paymentMethod, userId, deviceId, synced, createdAt',
    sale_items: '&id, saleId, productId, productName, sku',
    stock_movements: '&id, productId, type, date, reference, userId, synced',
    orders: '&id, orderNo, customerId, status, paymentStatus, date, userId, synced',
    order_items: '&id, orderId, productId',
    customers: '&id, name, phone, email, status, updatedAt, synced, deleted',
    suppliers: '&id, name, phone, email, status, updatedAt, synced, deleted',
    purchases: '&id, purchaseNo, supplierId, date, status, paymentStatus, userId, synced',
    purchase_items: '&id, purchaseId, productId, received',
    expenses: '&id, category, date, userId, synced',
    payments: '&id, entityType, entityId, direction, method, date, userId, synced',
    returns: '&id, saleId, purchaseId, productId, type, date, userId, synced',
    pending_sync: '++queueId, &idempotencyKey, entity, entityId, status, createdAt, attempts, nextAttemptAt',
    sync_history: '++id, startedAt, status, type',
    device_settings: '&key',
    audit_logs: '&id, action, entity, entityId, userId, date, synced',
    notifications: '&id, type, read, severity, createdAt, entity, entityId',
    settings: '&key'
  });

  const APP_VERSION = '1.0.0';
  const TABLES = ['users', 'products', 'categories', 'inventory', 'sales', 'sale_items', 'stock_movements',
    'orders', 'order_items', 'customers', 'suppliers', 'purchases', 'purchase_items', 'expenses',
    'payments', 'returns', 'pending_sync', 'sync_history', 'device_settings', 'audit_logs', 'notifications', 'settings'];

  const DEFAULT_CATEGORIES = ['General', 'Beverages', 'Food & Groceries', 'Electronics', 'Fashion',
    'Household', 'Health & Beauty', 'Stationery', 'Building & Hardware'];

  const DEFAULT_SETTINGS = {
    businessName: 'Ocson Store Inc',
    legalName: 'Ocson Inc.',
    logo: '',
    address: 'Kampala, Uganda',
    phone: '+256 700 000 000',
    email: 'sales@ocson.local',
    taxNumber: '',
    currency: 'UGX',
    timezone: 'Africa/Kampala',
    dateFormat: 'DD/MM/YYYY',
    language: 'en',
    receiptFooter: 'Thank you for shopping with Ocson Store Inc. Goods sold are not returnable after 7 days.',
    receiptPrefix: 'OCS',
    taxEnabled: false,
    taxRate: 18,
    taxInclusive: true,
    defaultPaymentMethod: 'Cash',
    allowPartialPayment: true,
    allowNegativeStock: false,
    lowStockAlerts: true,
    defaultMinStock: 5,
    defaultMaxStock: 500,
    discountPermission: 'manager',
    adjustmentPermission: 'manager',
    syncIntervalSeconds: 60,
    autoSync: true,
    theme: 'light',
    defaultDashboardRange: '30d',
    notifyLowStock: true,
    notifyNewOrders: true,
    notifySyncFailures: true,
    requireDeviceApproval: false,
    apiUrl: ''
  };

  /* ------------------------------------------------------------------ Meta */
  const deviceId = (function () {
    let id = localStorage.getItem('ocson_device_id');
    if (!id) {
      id = Utils.uid('dev');
      localStorage.setItem('ocson_device_id', id);
    }
    return id;
  })();

  function deviceName() {
    const ua = navigator.userAgent;
    let platform = 'Device';
    if (/windows/i.test(ua)) platform = 'Windows';
    else if (/android/i.test(ua)) platform = 'Android';
    else if (/iphone|ipad/i.test(ua)) platform = 'iOS';
    else if (/mac/i.test(ua)) platform = 'Mac';
    else if (/linux/i.test(ua)) platform = 'Linux';
    return platform + ' — ' + (navigator.platform || 'Browser');
  }

  /* ---------------------------------------------------------------- Stamps */
  function stamp(record, isNew) {
    const now = Utils.nowISO();
    const copy = Object.assign({}, record);
    if (!copy.id) copy.id = Utils.uid();
    if (isNew || !copy.createdAt) copy.createdAt = now;
    copy.updatedAt = now;
    copy.version = (Number(copy.version) || 0) + 1;
    copy.deviceId = copy.deviceId || deviceId;
    copy.synced = 0;
    if (copy.deleted === undefined) copy.deleted = 0;
    return copy;
  }

  /* ----------------------------------------------------------------- Queue */
  async function enqueue(entity, entityId, op, payload, extra) {
    const entry = Object.assign({
      id: Utils.uid('sync'),
      idempotencyKey: Utils.uid('idem'),
      entity,
      entityId,
      op,
      payload: payload || null,
      status: 'pending',
      attempts: 0,
      lastError: '',
      deviceId,
      createdAt: Utils.nowISO(),
      nextAttemptAt: null
    }, extra || {});
    // Avoid stacking identical operations for the same entity while pending.
    if (op === 'update' || op === 'delete') {
      const existing = await db.pending_sync
        .where('entityId').equals(entityId)
        .filter(q => q.status === 'pending' && q.entity === entity && (q.op === 'update' || q.op === 'delete'))
        .first();
      if (existing) {
        existing.op = op;
        existing.payload = payload || existing.payload;
        existing.idempotencyKey = Utils.uid('idem');
        existing.updatedAt = Utils.nowISO();
        await db.pending_sync.update(existing.queueId, existing);
        return existing;
      }
    }
    await db.pending_sync.add(entry);
    return entry;
  }

  /* --------------------------------------------------------------- Settings */
  async function getSetting(key, fallback) {
    const row = await db.settings.get(key);
    if (!row) return fallback;
    return row.value;
  }

  async function setSetting(key, value, options) {
    const row = { key, value, updatedAt: Utils.nowISO(), deviceId };
    await db.settings.put(row);
    if (!options || options.sync !== false) {
      await enqueue('settings', key, 'update', { key, value });
    }
    return value;
  }

  async function getSettings() {
    const rows = await db.settings.toArray();
    const merged = Object.assign({}, DEFAULT_SETTINGS);
    rows.forEach(row => { merged[row.key] = row.value; });
    return merged;
  }

  async function setSettingsObject(obj) {
    const entries = Object.entries(obj || {});
    await db.transaction('rw', db.settings, db.pending_sync, async () => {
      for (const [key, value] of entries) {
        await db.settings.put({ key, value, updatedAt: Utils.nowISO(), deviceId });
      }
      if (entries.length) {
        await enqueue('settings', 'business', 'update', Object.fromEntries(entries));
      }
    });
    return getSettings();
  }

  /* ---------------------------------------------------------------- Devices */
  async function getDeviceMeta() {
    const rows = await db.device_settings.toArray();
    const map = {};
    rows.forEach(r => { map[r.key] = r.value; });
    return Object.assign({
      deviceId,
      deviceName: deviceName(),
      platform: navigator.platform || '',
      installed: window.matchMedia('(display-mode: standalone)').matches,
      lastSyncAt: null,
      syncCursor: null,
      frequencySeconds: 60
    }, map);
  }

  async function setDeviceMeta(key, value) {
    await db.device_settings.put({ key, value, updatedAt: Utils.nowISO() });
  }

  /* --------------------------------------------------------------- Seeding */
  async function seed() {
    const existingSettings = await db.settings.count();
    if (!existingSettings) {
      await db.settings.bulkPut(Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({ key, value, updatedAt: Utils.nowISO(), deviceId })));
    }
    const categoryCount = await db.categories.count();
    if (!categoryCount) {
      await db.categories.bulkPut(DEFAULT_CATEGORIES.map(name => stamp({
        id: Utils.uid('cat'), name, description: '', status: 'active'
      }, true)));
    }
    await setDeviceMeta('deviceName', deviceName());
    await setDeviceMeta('installedAt', Utils.nowISO());
  }

  /* ------------------------------------------------------------ CRUD helper */
  async function save(table, record, options) {
    const opts = Object.assign({ queue: true, op: null, audit: true }, options || {});
    const isNew = !record.id || !(await db[table].get(record.id));
    const row = stamp(record, isNew);
    await db[table].put(row);
    if (opts.queue) await enqueue(table, row.id, opts.op || (isNew ? 'create' : 'update'), row);
    if (opts.audit) await logAudit(isNew ? 'create' : 'update', table, row.id, `${isNew ? 'Created' : 'Updated'} ${table} record`, { name: row.name || row.businessName || row.receiptNo || row.id });
    return row;
  }

  async function softDelete(table, id, reason) {
    const row = await db[table].get(id);
    if (!row) throw new Error('Record not found');
    const updated = Object.assign({}, row, {
      deleted: 1, status: row.status === 'active' ? 'inactive' : row.status,
      updatedAt: Utils.nowISO(), updatedBy: window.Auth && typeof Auth.user === 'function' && Auth.user() ? Auth.user().id : null
    });
    await db[table].put(updated);
    await enqueue(table, id, 'delete', { id, deleted: 1, reason: reason || '' });
    await logAudit('delete', table, id, reason || 'Record deactivated (history preserved)');
    return updated;
  }

  /* -------------------------------------------------------------- Audit log */
  async function logAudit(action, entity, entityId, details, extra) {
    const entry = Object.assign({
      id: Utils.uid('log'),
      action, entity, entityId,
      details: details || '',
      userId: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.id) || 'system',
      userName: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.name) || 'System',
      date: Utils.nowISO(),
      deviceId,
      synced: 0
    }, extra || {});
    try {
      await db.audit_logs.add(entry);
      await enqueue('audit_logs', entry.id, 'create', entry, { silent: true });
    } catch (err) { console.warn('Audit log failed', err); }
    return entry;
  }

  /* ----------------------------------------------------------- Notifications */
  async function notify(notification) {
    const entry = Object.assign({
      id: Utils.uid('ntf'),
      type: 'system',
      title: 'Notification',
      message: '',
      severity: 'info', // info | success | warn | danger
      read: 0,
      createdAt: Utils.nowISO(),
      deviceId
    }, notification || {});
    await db.notifications.add(entry);
    return entry;
  }

  /* ---------------------------------------------------------------- Numbers */
  async function nextDocumentNumber(prefix, table, field) {
    const datePart = Utils.dateKey(new Date()).replace(/-/g, '').slice(2);
    const start = `${prefix}-${datePart}-`;
    const rows = await db[table].toArray();
    let max = 0;
    rows.forEach(row => {
      const value = String(row[field] || '');
      if (value.startsWith(start)) {
        const n = parseInt(value.slice(start.length), 10);
        if (!isNaN(n) && n > max) max = n;
      }
    });
    return start + String(max + 1).padStart(4, '0');
  }

  /* ------------------------------------------------------------------ Stock */
  const MOVEMENT_LABELS = {
    purchase: 'Stock received from purchase',
    sale: 'Stock sold',
    adjustment: 'Stock adjustment',
    addition: 'Stock addition',
    deduction: 'Stock deduction',
    damaged: 'Damaged stock',
    expired: 'Expired stock',
    customer_return: 'Customer return',
    supplier_return: 'Supplier return',
    reconciliation: 'Stock reconciliation',
    order_reservation: 'Reserved for order',
    order_release: 'Order reservation released',
    opening: 'Opening stock'
  };

  function StockError(message, details) {
    const err = new Error(message);
    err.name = 'StockError';
    err.details = details || [];
    return err;
  }

  // Core stock writer. MUST be called inside an open Dexie transaction.
  async function applyStockChange(product, delta, meta) {
    const before = Number(product.stock) || 0;
    const after = Utils.round2(before + Number(delta));
    if (after < 0 && !meta.allowNegative) {
      throw StockError(`Insufficient stock for ${product.name}. Available: ${before}, requested: ${Math.abs(delta)}.`, [{
        productId: product.id, name: product.name, available: before, requested: Math.abs(delta)
      }]);
    }
    const now = Utils.nowISO();
    const updatedProduct = Object.assign({}, product, {
      stock: after, updatedAt: now, synced: 0, version: (Number(product.version) || 0) + 1
    });
    await db.products.put(updatedProduct);

    const invRow = await db.inventory.where('productId').equals(product.id).first();
    const inventory = Object.assign({}, invRow || {
      id: Utils.uid('inv'), productId: product.id, reserved: 0, binLocation: ''
    }, { quantity: after, updatedAt: now, synced: 0 });
    await db.inventory.put(inventory);

    if (meta.record === false) return { product: updatedProduct, movement: null };

    const movement = {
      id: Utils.uid('mov'),
      productId: product.id,
      productName: product.name,
      sku: product.sku || '',
      type: meta.type || 'adjustment',
      quantityAdded: delta > 0 ? delta : 0,
      quantityRemoved: delta < 0 ? Math.abs(delta) : 0,
      previousStock: before,
      newStock: after,
      reference: meta.reference || '',
      reason: meta.reason || MOVEMENT_LABELS[meta.type] || '',
      date: meta.date || now,
      userId: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.id) || 'system',
      userName: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.name) || 'System',
      deviceId,
      synced: 0,
      createdAt: now,
      updatedAt: now,
      version: 1
    };
    await db.stock_movements.add(movement);
    await enqueue('stock_movements', movement.id, 'create', movement);
    await enqueue('products', product.id, 'update', updatedProduct);

    if (after <= Number(product.minStock || 0) && meta.type !== 'adjustment') {
      await notify({
        type: after <= 0 ? 'out_of_stock' : 'low_stock',
        title: after <= 0 ? 'Out of stock' : 'Low stock warning',
        message: `${product.name} has ${after} unit(s) remaining (minimum ${product.minStock || 0}).`,
        severity: after <= 0 ? 'danger' : 'warn',
        entity: 'products', entityId: product.id
      });
    }
    return { product: updatedProduct, movement };
  }

  async function adjustStock(productId, delta, meta) {
    let result;
    await db.transaction('rw', [db.products, db.inventory, db.stock_movements, db.pending_sync, db.notifications], async () => {
      const product = await db.products.get(productId);
      if (!product) throw new Error('Product not found');
      result = await applyStockChange(product, delta, Object.assign({ allowNegative: false }, meta || {}));
    });
    return result;
  }

  async function setOpeningStock(productId, qty, reason) {
    const product = await db.products.get(productId);
    if (!product) throw new Error('Product not found');
    const current = Number(product.stock) || 0;
    return adjustStock(productId, Number(qty) - current, {
      type: 'reconciliation', reason: reason || 'Stock reconciliation', reference: 'Reconciliation'
    });
  }

  async function getStockHistory(productId, limit) {
    const rows = await db.stock_movements.where('productId').equals(productId).reverse().sortBy('date');
    return limit ? rows.slice(0, limit) : rows;
  }

  /* ------------------------------------------------------------------ Sales */
  async function createSale(input) {
    const settings = await getSettings();
    const items = (input.items || []).map(item => {
      const quantity = Number(item.quantity);
      const unitPrice = Number(item.unitPrice);
      const unitCost = Number(item.unitCost);
      const discount = Number(item.discount) || 0;
      if (!item.productId) throw new Error('Every sale line needs a product.');
      if (!quantity || quantity <= 0) throw new Error('Sale quantities must be greater than zero.');
      if (quantity % 1 !== 0 && !item.allowDecimal) throw new Error('Sale quantities must be whole numbers.');
      return {
        id: item.id || Utils.uid('sitem'),
        productId: item.productId,
        productName: item.productName || '',
        sku: item.sku || '',
        quantity,
        unitPrice: Math.max(0, unitPrice),
        unitCost: Math.max(0, unitCost),
        discount: Math.max(0, discount),
        lineTotal: Utils.round2(quantity * unitPrice - discount)
      };
    });
    if (!items.length) throw new Error('Add at least one product to complete a sale.');

    const subtotal = Utils.round2(items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0));
    const lineDiscounts = Utils.round2(items.reduce((sum, i) => sum + i.discount, 0));
    const orderDiscount = Math.max(0, Number(input.discount) || 0);
    const discount = Utils.round2(Math.min(subtotal, lineDiscounts + orderDiscount));
    const taxable = Math.max(0, subtotal - discount);
    let tax = 0;
    if (settings.taxEnabled) {
      const rate = Number(settings.taxRate) || 0;
      tax = settings.taxInclusive
        ? Utils.round2(taxable - taxable / (1 + rate / 100))
        : Utils.round2(taxable * rate / 100);
    }
    const total = Utils.round2(settings.taxEnabled && !settings.taxInclusive ? taxable + tax : taxable);
    const amountPaid = Math.max(0, Number(input.amountPaid) || 0);
    const outstanding = Math.max(0, Utils.round2(total - amountPaid));
    const changeDue = Math.max(0, Utils.round2(amountPaid - total));
    const paymentStatus = outstanding <= 0 ? 'paid' : (amountPaid > 0 ? 'partial' : 'unpaid');
    const cogs = Utils.round2(items.reduce((sum, i) => sum + i.quantity * i.unitCost, 0));

    const saleId = input.id || Utils.uid('sale');
    const receiptNo = input.receiptNo || await nextDocumentNumber(settings.receiptPrefix || 'OCS', 'sales', 'receiptNo');
    const date = input.date || Utils.nowISO();

    let saved;
    await db.transaction('rw', [db.products, db.inventory, db.sales, db.sale_items, db.stock_movements,
      db.customers, db.payments, db.pending_sync, db.notifications, db.orders, db.settings], async () => {
      const duplicate = await db.sales.get(saleId);
      if (duplicate) throw new Error('This sale has already been recorded. Duplicate submission blocked.');

      // Validate stock for all lines before changing anything.
      const productRows = [];
      for (const item of items) {
        const product = await db.products.get(item.productId);
        if (!product || product.deleted) throw new Error(`Product not found: ${item.productName || item.productId}`);
        const existing = productRows.find(p => p.id === product.id);
        if (existing) existing.saleQty += item.quantity;
        else productRows.push({ ...product, saleQty: item.quantity });
        if (!item.productName) item.productName = product.name;
        if (!item.sku) item.sku = product.sku || '';
        if (!item.unitCost) item.unitCost = Number(product.costPrice) || 0;
      }
      if (!settings.allowNegativeStock) {
        const shortages = productRows.filter(p => p.stock < p.saleQty)
          .map(p => ({ productId: p.id, name: p.name, available: Number(p.stock) || 0, requested: p.saleQty }));
        if (shortages.length) {
          throw StockError('Some products do not have enough stock. ' +
            shortages.map(s => `${s.name} (${s.available} available)`).join(', '), shortages);
        }
      }

      const customer = input.customerId ? await db.customers.get(input.customerId) : null;

      saved = {
        id: saleId,
        receiptNo,
        customerId: input.customerId || null,
        customerName: customer ? customer.name : (input.customerName || 'Walk-in Customer'),
        customerPhone: customer ? (customer.phone || '') : (input.customerPhone || ''),
        subtotal,
        discount,
        tax,
        total,
        amountPaid,
        changeDue,
        outstandingBalance: outstanding,
        paymentStatus,
        paymentMethod: input.paymentMethod || settings.defaultPaymentMethod || 'Cash',
        paymentReference: input.paymentReference || '',
        salespersonId: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.id) || input.userId || 'system',
        salesperson: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.name) || input.salesperson || 'System',
        userId: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.id) || input.userId || 'system',
        date,
        status: 'completed',
        notes: input.notes || '',
        orderId: input.orderId || null,
        cogs,
        profit: Utils.round2(total - (settings.taxEnabled && !settings.taxInclusive ? tax : 0) - cogs),
        itemCount: items.reduce((s, i) => s + i.quantity, 0),
        deviceId,
        createdAt: Utils.nowISO(),
        updatedAt: Utils.nowISO(),
        version: 1,
        synced: 0,
        idempotencyKey: input.idempotencyKey || Utils.uid('idem'),
        deleted: 0
      };
      await db.sales.add(saved);

      for (const item of items) {
        const row = Object.assign({}, item, {
          saleId, date,
          profit: Utils.round2(item.lineTotal - item.quantity * item.unitCost),
          returnedQty: 0,
          deviceId
        });
        await db.sale_items.add(row);
      }

      // Deduct stock line by line (aggregate already validated above).
      for (const item of items) {
        const product = await db.products.get(item.productId);
        await applyStockChange(product, -item.quantity, {
          type: 'sale', reference: receiptNo, reason: 'Sale completed', date,
          allowNegative: !!settings.allowNegativeStock
        });
      }

      if (amountPaid > 0) {
        const payment = {
          id: Utils.uid('pay'), entityType: 'sale', entityId: saleId,
          direction: 'in', amount: amountPaid, method: saved.paymentMethod,
          reference: input.paymentReference || receiptNo, date, userId: saved.userId,
          userName: saved.salesperson, notes: 'Sale payment', deviceId,
          createdAt: Utils.nowISO(), updatedAt: Utils.nowISO(), version: 1, synced: 0, deleted: 0
        };
        await db.payments.add(payment);
        await enqueue('payments', payment.id, 'create', payment);
      }

      if (customer) {
        await db.customers.update(customer.id, {
          totalPurchases: Utils.round2((Number(customer.totalPurchases) || 0) + total),
          outstandingBalance: Utils.round2((Number(customer.outstandingBalance) || 0) + outstanding),
          lastPurchaseAt: date,
          updatedAt: Utils.nowISO(), synced: 0, version: (Number(customer.version) || 0) + 1
        });
        const updatedCustomer = await db.customers.get(customer.id);
        await enqueue('customers', customer.id, 'update', updatedCustomer);
      }

      await enqueue('sales', saleId, 'create', { sale: saved, items: items.map(i => ({ ...i, saleId, date })) });

      await notify({
        type: 'sale', title: 'Sale completed', severity: 'success',
        message: `${receiptNo} — ${Utils.money(total, settings.currency)} (${saved.customerName})`,
        entity: 'sales', entityId: saleId
      });

      if (outstanding > 0) {
        await notify({
          type: 'pending_payment', title: 'Outstanding balance recorded', severity: 'warn',
          message: `${saved.customerName} owes ${Utils.money(outstanding, settings.currency)} on ${receiptNo}.`,
          entity: 'sales', entityId: saleId
        });
      }
    });

    await logAudit('sale', 'sales', saved.id, `Completed sale ${saved.receiptNo} for ${Utils.money(saved.total, settings.currency)}`);
    return saved;
  }

  async function getSale(id) {
    const sale = await db.sales.get(id);
    if (!sale) return null;
    const items = await db.sale_items.where('saleId').equals(id).toArray();
    return { sale, items };
  }

  /* ---------------------------------------------------------------- Returns */
  async function createReturn(input) {
    const sale = await db.sales.get(input.saleId);
    if (!sale) throw new Error('Original sale not found. Returns must reference an existing sale.');
    const items = input.items || [];
    if (!items.length) throw new Error('Select at least one item to return.');
    let totalRefund = 0;
    await db.transaction('rw', [db.products, db.inventory, db.sales, db.sale_items, db.returns,
      db.stock_movements, db.pending_sync, db.payments, db.notifications, db.customers], async () => {
      for (const line of items) {
        const saleItem = await db.sale_items.get(line.saleItemId);
        if (!saleItem || saleItem.saleId !== sale.id) throw new Error('Invalid sale item.');
        const remaining = saleItem.quantity - (saleItem.returnedQty || 0);
        const qty = Number(line.quantity);
        if (!qty || qty <= 0 || qty > remaining) throw new Error(`Return quantity for ${saleItem.productName} must be between 1 and ${remaining}.`);
        const refund = Utils.round2((saleItem.lineTotal / saleItem.quantity) * qty);
        totalRefund += refund;
        const ret = {
          id: Utils.uid('ret'), saleId: sale.id, purchaseId: null, productId: saleItem.productId,
          productName: saleItem.productName, saleItemId: saleItem.id, quantity: qty,
          unitRefund: Utils.round2(saleItem.lineTotal / saleItem.quantity), refundAmount: refund,
          type: 'customer_return', reason: input.reason || 'Customer return',
          restock: input.restock !== false,
          date: input.date || Utils.nowISO(), userId: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.id) || 'system',
          userName: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.name) || 'System',
          status: 'completed', deviceId, createdAt: Utils.nowISO(), updatedAt: Utils.nowISO(),
          version: 1, synced: 0, deleted: 0
        };
        await db.returns.add(ret);
        await db.sale_items.update(saleItem.id, { returnedQty: (saleItem.returnedQty || 0) + qty });
        if (input.restock !== false) {
          const product = await db.products.get(saleItem.productId);
          if (product) {
            await applyStockChange(product, qty, {
              type: 'customer_return', reference: sale.receiptNo,
              reason: input.reason || 'Customer return', date: ret.date, allowNegative: true
            });
          }
        }
        await enqueue('returns', ret.id, 'create', ret);
        await notify({
          type: 'return', title: 'Customer return recorded', severity: 'warn',
          message: `${saleItem.productName} × ${qty} returned on ${sale.receiptNo}.`,
          entity: 'returns', entityId: ret.id
        });
      }
      const allItems = await db.sale_items.where('saleId').equals(sale.id).toArray();
      const fullyReturned = allItems.every(i => (i.returnedQty || 0) >= i.quantity);
      await db.sales.update(sale.id, {
        status: fullyReturned ? 'refunded' : 'partially_refunded',
        outstandingBalance: Math.max(0, Utils.round2((sale.outstandingBalance || 0) - totalRefund)),
        updatedAt: Utils.nowISO(), synced: 0, version: (Number(sale.version) || 0) + 1
      });
      const updatedSale = await db.sales.get(sale.id);
      await enqueue('sales', sale.id, 'update', { sale: updatedSale, items: allItems });
      if (sale.customerId) {
        const customer = await db.customers.get(sale.customerId);
        if (customer) {
          await db.customers.update(customer.id, {
            totalPurchases: Math.max(0, Utils.round2((Number(customer.totalPurchases) || 0) - totalRefund)),
            updatedAt: Utils.nowISO(), synced: 0, version: (Number(customer.version) || 0) + 1
          });
          // Keep the cloud copy of the customer balance in step with the return.
          await enqueue('customers', customer.id, 'update', await db.customers.get(customer.id));
        }
      }
    });
    await logAudit('return', 'returns', input.saleId, `Return processed on ${sale.receiptNo} for ${Utils.money(totalRefund)}`);
    return { totalRefund };
  }

  /* -------------------------------------------------------------- Purchases */
  async function createPurchase(input) {
    const items = (input.items || []).map(i => ({
      id: i.id || Utils.uid('pitem'),
      productId: i.productId,
      productName: i.productName || '',
      quantity: Math.max(1, Number(i.quantity) || 0),
      unitCost: Math.max(0, Number(i.unitCost) || 0),
      lineTotal: Utils.round2((Number(i.quantity) || 0) * (Number(i.unitCost) || 0))
    }));
    if (!items.length) throw new Error('Add at least one product to the purchase.');
    const subtotal = Utils.round2(items.reduce((s, i) => s + i.lineTotal, 0));
    const total = Utils.round2(subtotal - (Number(input.discount) || 0));
    const amountPaid = Math.max(0, Number(input.amountPaid) || 0);
    const outstanding = Math.max(0, Utils.round2(total - amountPaid));
    const purchaseId = input.id || Utils.uid('pur');
    const purchaseNo = input.purchaseNo || await nextDocumentNumber('PUR', 'purchases', 'purchaseNo');
    const date = input.date || Utils.nowISO();

    let saved;
    await db.transaction('rw', [db.purchases, db.purchase_items, db.suppliers, db.payments, db.pending_sync],
      async () => {
        saved = {
          id: purchaseId, purchaseNo, supplierId: input.supplierId || null,
          supplierName: input.supplierName || '',
          reference: input.reference || '',
          subtotal, discount: Number(input.discount) || 0, total, amountPaid, outstandingBalance: outstanding,
          paymentStatus: outstanding <= 0 ? 'paid' : (amountPaid > 0 ? 'partial' : 'unpaid'),
          paymentMethod: input.paymentMethod || 'Cash',
          date, expectedDate: input.expectedDate || null,
          status: input.status || 'ordered',
          receivedAt: null,
          notes: input.notes || '',
          userId: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.id) || 'system',
          userName: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.name) || 'System',
          deviceId, createdAt: Utils.nowISO(), updatedAt: Utils.nowISO(),
          version: 1, synced: 0, deleted: 0
        };
        await db.purchases.add(saved);
        for (const item of items) {
          await db.purchase_items.add(Object.assign({}, item, {
            purchaseId, received: 0, date, deviceId
          }));
        }
        if (amountPaid > 0) {
          const payment = {
            id: Utils.uid('pay'), entityType: 'purchase', entityId: purchaseId,
            direction: 'out', amount: amountPaid, method: saved.paymentMethod,
            reference: purchaseNo, date, userId: saved.userId, userName: saved.userName,
            notes: 'Purchase payment', deviceId, createdAt: Utils.nowISO(),
            updatedAt: Utils.nowISO(), version: 1, synced: 0, deleted: 0
          };
          await db.payments.add(payment);
          await enqueue('payments', payment.id, 'create', payment);
        }
        if (input.supplierId) {
          const supplier = await db.suppliers.get(input.supplierId);
          if (supplier) {
            await db.suppliers.update(supplier.id, {
              outstandingBalance: Utils.round2((Number(supplier.outstandingBalance) || 0) + outstanding),
              totalPurchases: Utils.round2((Number(supplier.totalPurchases) || 0) + total),
              updatedAt: Utils.nowISO(), synced: 0, version: (Number(supplier.version) || 0) + 1
            });
            // Balances must reach the cloud and the other devices.
            await enqueue('suppliers', supplier.id, 'update', await db.suppliers.get(supplier.id));
          }
        }
        await enqueue('purchases', purchaseId, 'create', {
          purchase: saved, items: items.map(i => ({ ...i, purchaseId }))
        });
      });
    await logAudit('purchase', 'purchases', purchaseId, `Created purchase ${purchaseNo} (${saved.status})`);
    return saved;
  }

  async function receivePurchase(purchaseId, options) {
    const purchase = await db.purchases.get(purchaseId);
    if (!purchase) throw new Error('Purchase not found.');
    if (purchase.status === 'received') throw new Error('This purchase has already been received. Duplicate receiving blocked.');
    if (purchase.status === 'cancelled') throw new Error('Cancelled purchases cannot be received.');
    const items = await db.purchase_items.where('purchaseId').equals(purchaseId).toArray();
    const receiveDate = (options && options.date) || Utils.nowISO();
    await db.transaction('rw', [db.products, db.inventory, db.purchases, db.purchase_items,
      db.stock_movements, db.pending_sync, db.notifications], async () => {
      for (const item of items) {
        if (item.received) continue;
        const product = await db.products.get(item.productId);
        if (!product) throw new Error(`Product ${item.productName} no longer exists.`);
        await applyStockChange(product, item.quantity, {
          type: 'purchase', reference: purchase.purchaseNo,
          reason: `Purchase received from ${purchase.supplierName || 'supplier'}`,
          date: receiveDate, allowNegative: true
        });
        const updatedCost = Number(item.unitCost) > 0 ? Number(item.unitCost) : product.costPrice;
        if (updatedCost && updatedCost !== product.costPrice) {
          await db.products.update(product.id, {
            costPrice: updatedCost, updatedAt: Utils.nowISO(), synced: 0,
            version: (Number(product.version) || 0) + 1
          });
          // Replace the stock-only product update queued by applyStockChange so
          // the cloud also receives the latest purchase cost.
          await enqueue('products', product.id, 'update', await db.products.get(product.id));
        }
        await db.purchase_items.update(item.id, { received: 1, receivedAt: receiveDate });
      }
      await db.purchases.update(purchaseId, {
        status: 'received', receivedAt: receiveDate, updatedAt: Utils.nowISO(),
        synced: 0, version: (Number(purchase.version) || 0) + 1
      });
      const updated = await db.purchases.get(purchaseId);
      await enqueue('purchases', purchaseId, 'update', {
        purchase: updated, items: await db.purchase_items.where('purchaseId').equals(purchaseId).toArray()
      });
      await notify({
        type: 'purchase', title: 'Purchase received', severity: 'success',
        message: `${purchase.purchaseNo} received — stock updated for ${items.length} product(s).`,
        entity: 'purchases', entityId: purchaseId
      });
    });
    await logAudit('receive', 'purchases', purchaseId, `Received purchase ${purchase.purchaseNo}`);
    return db.purchases.get(purchaseId);
  }

  /* ----------------------------------------------------------------- Orders */
  async function createOrder(input) {
    const items = (input.items || []).map(i => ({
      id: i.id || Utils.uid('oitem'), productId: i.productId,
      productName: i.productName || '', sku: i.sku || '',
      quantity: Math.max(1, Number(i.quantity) || 0),
      unitPrice: Math.max(0, Number(i.unitPrice) || 0),
      discount: Math.max(0, Number(i.discount) || 0),
      lineTotal: Utils.round2((Number(i.quantity) || 0) * (Number(i.unitPrice) || 0) - (Number(i.discount) || 0))
    }));
    if (!items.length) throw new Error('Add at least one product to the order.');
    const subtotal = Utils.round2(items.reduce((s, i) => s + i.quantity * i.unitPrice, 0));
    const discount = Utils.round2(Math.min(subtotal, Number(input.discount) || 0));
    const total = Utils.round2(subtotal - discount);
    const orderId = input.id || Utils.uid('ord');
    const orderNo = input.orderNo || await nextDocumentNumber('ORD', 'orders', 'orderNo');
    const date = input.date || Utils.nowISO();

    let saved;
    await db.transaction('rw', [db.orders, db.order_items, db.customers, db.pending_sync, db.notifications], async () => {
      saved = {
        id: orderId, orderNo, customerId: input.customerId || null,
        customerName: input.customerName || 'Walk-in Customer',
        customerPhone: input.customerPhone || '',
        subtotal, discount, total,
        paymentStatus: 'unpaid', paymentMethod: input.paymentMethod || 'Cash',
        status: input.status || 'pending',
        date, deliveryDate: input.deliveryDate || null,
        deliveryAddress: input.deliveryAddress || '',
        deliveryNotes: input.deliveryNotes || '',
        channel: input.channel || 'in_store',
        assignedUserId: input.assignedUserId || null,
        assignedUserName: input.assignedUserName || '',
        stockAllocated: 0,
        convertedSaleId: null,
        notes: input.notes || '',
        userId: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.id) || 'system',
        userName: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.name) || 'System',
        deviceId, createdAt: Utils.nowISO(), updatedAt: Utils.nowISO(),
        version: 1, synced: 0, deleted: 0
      };
      await db.orders.add(saved);
      for (const item of items) {
        await db.order_items.add(Object.assign({}, item, { orderId, date, deviceId }));
      }
      await enqueue('orders', orderId, 'create', {
        order: saved, items: items.map(i => ({ ...i, orderId }))
      });
      await notify({
        type: 'order', title: 'New order created', severity: 'info',
        message: `${orderNo} — ${saved.customerName} (${Utils.money(total)}).`,
        entity: 'orders', entityId: orderId
      });
    });
    await logAudit('order', 'orders', orderId, `Created order ${orderNo}`);
    return saved;
  }

  async function updateOrderStatus(orderId, status) {
    const order = await db.orders.get(orderId);
    if (!order) throw new Error('Order not found');
    const allowed = ['pending', 'confirmed', 'processing', 'ready_for_collection', 'dispatched', 'delivered', 'cancelled'];
    if (!allowed.includes(status)) throw new Error('Invalid order status');
    await db.transaction('rw', [db.orders, db.order_items, db.pending_sync], async () => {
      await db.orders.update(orderId, {
        status, updatedAt: Utils.nowISO(), synced: 0, version: (Number(order.version) || 0) + 1
      });
      const updated = await db.orders.get(orderId);
      await enqueue('orders', orderId, 'update', { order: updated, items: await db.order_items.where('orderId').equals(orderId).toArray() });
    });
    await logAudit('update', 'orders', orderId, `Order ${order.orderNo} moved to ${status}`);
    return db.orders.get(orderId);
  }

  /* -------------------------------------------------------------- Customers */
  async function recordCustomerPayment(customerId, amount, meta) {
    const customer = await db.customers.get(customerId);
    if (!customer) throw new Error('Customer not found');
    const value = Math.max(0, Number(amount) || 0);
    if (!value) throw new Error('Payment amount must be greater than zero.');
    const payment = {
      id: Utils.uid('pay'), entityType: 'customer', entityId: customerId,
      direction: 'in', amount: value, method: (meta && meta.method) || 'Cash',
      reference: (meta && meta.reference) || '', date: (meta && meta.date) || Utils.nowISO(),
      userId: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.id) || 'system',
      userName: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.name) || 'System',
      notes: (meta && meta.notes) || 'Customer balance payment',
      deviceId, createdAt: Utils.nowISO(), updatedAt: Utils.nowISO(), version: 1, synced: 0, deleted: 0
    };
    await db.transaction('rw', [db.customers, db.payments, db.pending_sync], async () => {
      await db.payments.add(payment);
      await db.customers.update(customerId, {
        outstandingBalance: Math.max(0, Utils.round2((Number(customer.outstandingBalance) || 0) - value)),
        updatedAt: Utils.nowISO(), synced: 0, version: (Number(customer.version) || 0) + 1
      });
      await enqueue('payments', payment.id, 'create', payment);
      await enqueue('customers', customerId, 'update', await db.customers.get(customerId));
    });
    await logAudit('payment', 'customers', customerId, `Recorded customer payment of ${Utils.money(value)}`);
    return payment;
  }

  async function recordSupplierPayment(supplierId, amount, meta) {
    const supplier = await db.suppliers.get(supplierId);
    if (!supplier) throw new Error('Supplier not found');
    const value = Math.max(0, Number(amount) || 0);
    if (!value) throw new Error('Payment amount must be greater than zero.');
    const payment = {
      id: Utils.uid('pay'), entityType: 'supplier', entityId: supplierId,
      direction: 'out', amount: value, method: (meta && meta.method) || 'Cash',
      reference: (meta && meta.reference) || '', date: (meta && meta.date) || Utils.nowISO(),
      userId: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.id) || 'system',
      userName: (window.Auth && typeof Auth.user === 'function' && Auth.user()?.name) || 'System',
      notes: (meta && meta.notes) || 'Supplier payment', deviceId,
      createdAt: Utils.nowISO(), updatedAt: Utils.nowISO(), version: 1, synced: 0, deleted: 0
    };
    await db.transaction('rw', [db.suppliers, db.payments, db.pending_sync], async () => {
      await db.payments.add(payment);
      await db.suppliers.update(supplierId, {
        outstandingBalance: Math.max(0, Utils.round2((Number(supplier.outstandingBalance) || 0) - value)),
        updatedAt: Utils.nowISO(), synced: 0, version: (Number(supplier.version) || 0) + 1
      });
      await enqueue('payments', payment.id, 'create', payment);
      await enqueue('suppliers', supplierId, 'update', await db.suppliers.get(supplierId));
    });
    await logAudit('payment', 'suppliers', supplierId, `Recorded supplier payment of ${Utils.money(value)}`);
    return payment;
  }

  /* ---------------------------------------------------------------- Backup */
  async function backup() {
    const tables = {};
    for (const name of TABLES) {
      tables[name] = await db[name].toArray();
    }
    return {
      app: 'Ocson Store Inc',
      format: 'ocson-backup',
      formatVersion: 1,
      appVersion: APP_VERSION,
      deviceId,
      createdAt: Utils.nowISO(),
      counts: Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length])),
      tables
    };
  }

  async function restore(payload, options) {
    if (!payload || payload.format !== 'ocson-backup' || !payload.tables) {
      throw new Error('Invalid backup file. Expected an Ocson Store backup (ocson-backup).');
    }
    const opts = Object.assign({ merge: false }, options || {});
    let imported = 0;
    await db.transaction('rw', TABLES.map(t => db[t]), async () => {
      if (!opts.merge) {
        for (const name of TABLES) {
          if (name === 'pending_sync' || name === 'sync_history' || name === 'device_settings') continue;
          await db[name].clear();
        }
      }
      for (const [name, rows] of Object.entries(payload.tables)) {
        if (!TABLES.includes(name) || !Array.isArray(rows)) continue;
        for (const row of rows) {
          if (!row || typeof row !== 'object' || !row.id && name !== 'settings' && name !== 'device_settings' && name !== 'sync_history') continue;
          await db[name].put(row);
          imported++;
        }
      }
    });
    await logAudit('restore', 'database', 'local', `Restored ${imported} records from backup dated ${payload.createdAt}`);
    return imported;
  }

  async function stats() {
    const counts = {};
    for (const name of TABLES) counts[name] = await db[name].count();
    let storage = null;
    try {
      storage = await navigator.storage.estimate();
    } catch (_) { /* not supported */ }
    const pending = await db.pending_sync.where('status').equals('pending').count();
    const failed = await db.pending_sync.where('status').equals('failed').count();
    const conflicts = await db.pending_sync.where('status').equals('conflict').count();
    return { counts, storage, pending, failed, conflicts, deviceId, appVersion: APP_VERSION };
  }

  async function clearLocal(options) {
    const opts = Object.assign({ keepUsers: true, keepSettings: true, keepDevice: true }, options || {});
    const pending = await db.pending_sync.where('status').anyOf('pending', 'failed', 'conflict').count();
    if (pending && !opts.force) throw new Error('There are unsynchronised records. Synchronise or back up before clearing local data.');
    await db.transaction('rw', TABLES.map(t => db[t]), async () => {
      for (const name of TABLES) {
        if (opts.keepUsers && name === 'users') continue;
        if (opts.keepSettings && name === 'settings') continue;
        if (opts.keepDevice && (name === 'device_settings' || name === 'sync_history')) continue;
        await db[name].clear();
      }
    });
    await seed();
    await logAudit('clear', 'database', 'local', 'Local database cleared by administrator');
  }

  /* ------------------------------------------------------------------ Ready */
  const ready = (async function () {
    await db.open();
    await seed();
    try {
      if (navigator.storage && navigator.storage.persist) {
        const persisted = await navigator.storage.persisted();
        if (!persisted) await navigator.storage.persist();
      }
    } catch (_) { /* optional */ }
    return db;
  })();

  window.DB = {
    db, ready, TABLES, APP_VERSION, DEFAULT_SETTINGS, MOVEMENT_LABELS,
    deviceId, deviceName, stamp, enqueue,
    getSetting, setSetting, getSettings, setSettingsObject,
    getDeviceMeta, setDeviceMeta,
    save, softDelete, logAudit, notify,
    nextDocumentNumber, applyStockChange, adjustStock, setOpeningStock, getStockHistory,
    createSale, getSale, createReturn, createPurchase, receivePurchase, createOrder, updateOrderStatus,
    recordCustomerPayment, recordSupplierPayment,
    backup, restore, stats, clearLocal,
    StockError
  };
})();
