/* ==========================================================================
   Ocson Store Inc — Synchronisation engine
   Strategy:
   • Every local change is stored first and queued in pending_sync.
   • Queue entries are only removed after the backend acknowledges them.
   • Idempotency keys + backend LockService prevent duplicates.
   • Stock conflicts are flagged for manual reconciliation, never silent.
   • Incremental pulls use a server-provided watermark, not device clocks.
   ========================================================================== */
(function () {
  'use strict';

  const BATCH_SIZE = 10;
  const MAX_BATCH_CHARS = 5200;
  const MAX_RETRY_DELAY_MIN = 30;
  const SYNCABLE_TABLES = ['products', 'categories', 'customers', 'suppliers', 'sales', 'sale_items',
    'stock_movements', 'orders', 'order_items', 'purchases', 'purchase_items', 'expenses', 'payments',
    'returns', 'users', 'settings', 'audit_logs'];

  let state = {
    running: false,
    online: navigator.onLine !== false,
    // lastSyncAt is a display timestamp. syncCursor is the server sequence
    // watermark used for incremental pulls; keeping them separate prevents a
    // numeric cursor from being rendered as a date.
    lastSyncAt: null,
    syncCursor: null,
    lastResult: null,
    lastError: null,
    timer: null
  };

  function emit() {
    document.dispatchEvent(new CustomEvent('ocson:sync', { detail: getState() }));
  }

  async function queueStats() {
    const db = DB.db;
    const [pending, failed, conflicts, total] = await Promise.all([
      db.pending_sync.where('status').equals('pending').count(),
      db.pending_sync.where('status').equals('failed').count(),
      db.pending_sync.where('status').equals('conflict').count(),
      db.pending_sync.count()
    ]);
    return { pending, failed, conflicts, total };
  }

  function getState() {
    return Object.assign({}, state, {
      configured: API.isConfigured(),
      authenticated: Auth.isAuthenticated(),
      deviceId: DB.deviceId
    });
  }

  async function init() {
    const meta = await DB.getDeviceMeta();
    state.lastSyncAt = meta.lastSyncAt || null;
    // Older installs only had a timestamp. The first pull uses it so an
    // upgrade does not trigger a full re-download; afterwards the backend
    // returns a sequence cursor.
    state.syncCursor = meta.syncCursor || meta.lastSyncAt || null;
    const settings = await DB.getSettings();
    const interval = Math.max(20, Number(settings.syncIntervalSeconds) || 60) * 1000;

    updateConnection();
    window.addEventListener('online', () => {
      state.online = true;
      updateConnection();
      Utils.toast('success', 'Back online', 'Synchronising queued transactions…');
      setTimeout(() => autoSync('reconnect'), 800);
    });
    window.addEventListener('offline', () => {
      state.online = false;
      updateConnection();
      Utils.toast('warn', 'You are offline', 'Transactions will be saved on this device.');
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.online) autoSync('focus');
    });

    startTimer(interval);
    emit();
    if (Auth.isAuthenticated() && API.isConfigured()) {
      setTimeout(() => autoSync('startup'), 2500);
    }
  }

  function startTimer(intervalMs) {
    if (state.timer) clearInterval(state.timer);
    state.timer = setInterval(() => {
      if (document.visibilityState === 'visible') autoSync('timer');
    }, intervalMs);
  }

  function isOnline() {
    return navigator.onLine !== false;
  }

  function updateConnection() {
    state.online = isOnline();
    const dot = document.getElementById('topbar-conn-dot');
    const text = document.getElementById('topbar-conn-text');
    const sDot = document.getElementById('sidebar-conn-dot');
    const sText = document.getElementById('sidebar-conn-text');
    const loginDot = document.getElementById('login-connection');
    const loginText = document.getElementById('login-connection-text');
    const banner = document.getElementById('offline-banner');
    const label = state.online
      ? (API.isConfigured() ? 'Online' : 'Local mode')
      : 'Offline';
    if (dot) dot.className = 'dot ' + (state.online ? 'online' : 'offline');
    if (text) text.textContent = label;
    if (sDot) sDot.className = 'dot ' + (state.online ? 'online' : 'offline');
    if (sText) sText.textContent = label;
    if (loginDot) loginDot.className = 'dot ' + (state.online ? 'online' : 'offline');
    if (loginText) loginText.textContent = API.isConfigured()
      ? (state.online ? 'Cloud backend configured' : 'Offline — local database active')
      : 'Local mode — connect Google Sheets in Settings';
    if (banner) banner.classList.toggle('hidden', state.online);
  }

  function hasCloudSession() {
    const session = window.Auth && typeof Auth.current === 'function' ? Auth.current() : null;
    return !!(session && session.backend && session.token);
  }

  function cloudSignInHint() {
    const last = window.Auth && typeof Auth.lastCloudAuthError === 'function' ? Auth.lastCloudAuthError() : null;
    if (!last) return '';
    const code = last.code || 'api_error';
    if (code === 'invalid_credentials') {
      return ' The cloud backend rejected the last password. Use the password stored in the Google Sheet, or reset the cloud administrator verifier.';
    }
    if (code === 'invalid_challenge') {
      return ' The cloud sign-in challenge expired or was rejected. Try signing in again.';
    }
    if (code === 'account_disabled' || code === 'account_locked') {
      return ' The cloud account is not available: ' + last.message;
    }
    if (code === 'offline' || code === 'timeout' || code === 'empty' || code === 'api_error') {
      return ' The Apps Script Web App could not be reached (' + code + '). Check the URL and set web-app access to Anyone.';
    }
    if (code === 'challenge_failed') {
      return ' The backend could not create a sign-in challenge. Redeploy the Apps Script project.';
    }
    return ' Last cloud sign-in error (' + code + '): ' + last.message;
  }

  function requireCloudSession() {
    if (!API.isConfigured()) return false;
    if (hasCloudSession()) return true;
    throw new Error('Cloud sign-in required. Sign out and sign in again so this device can create a secure Google Sheets session.' + cloudSignInHint());
  }

  async function autoSync(reason) {
    if (state.running) return;
    if (!isOnline()) return;
    if (!API.isConfigured()) return;
    if (!Auth.isAuthenticated()) return;
    // A local-only session cannot authenticate against Apps Script. Skip the
    // background attempt; manual sync explains what to do.
    if (!hasCloudSession()) return;
    await runSync({ silent: true, reason: reason || 'auto' });
  }

  async function manualSync(options) {
    if (!API.isConfigured()) {
      Utils.toast('info', 'Local mode', 'Add your Google Apps Script Web App URL in Settings → Cloud to enable multi-device sync.');
      return { skipped: true };
    }
    if (!isOnline()) {
      Utils.toast('warn', 'Offline', 'Connect to the internet to synchronise. Your queued transactions are safe on this device.');
      return { offline: true };
    }
    return runSync({ silent: false, reason: 'manual', ...(options || {}) });
  }

  /* ------------------------------------------------------------- Push side */
  function retryDelay(attempts) {
    const minutes = Math.min(MAX_RETRY_DELAY_MIN, Math.pow(2, Math.max(0, attempts - 1)));
    return new Date(Date.now() + minutes * 60000).toISOString();
  }

  async function pushQueue() {
    const stats = { pushed: 0, duplicates: 0, conflicts: 0, errors: 0, batches: 0 };
    if (!Auth.isAuthenticated() || !API.isConfigured()) return stats;

    const now = Date.now();
    const queue = await DB.db.pending_sync
      .filter(q => (q.status === 'pending' || q.status === 'failed') &&
        (!q.nextAttemptAt || new Date(q.nextAttemptAt).getTime() <= now))
      .sortBy('queueId');

    if (!queue.length) return stats;

    let cursor = 0;
    while (cursor < queue.length) {
      if (!isOnline()) break;
      const batch = [];
      const operations = [];
      let batchChars = 0;
      while (cursor < queue.length && batch.length < BATCH_SIZE) {
        const q = queue[cursor];
        const operation = {
          idempotencyKey: q.idempotencyKey,
          entity: q.entity,
          entityId: q.entityId,
          op: q.op,
          payload: q.payload,
          deviceId: q.deviceId || DB.deviceId,
          queuedAt: q.createdAt
        };
        // Apps Script web apps are reached through JSONP (a GET request), so
        // keep each batch inside a conservative URL budget. Large sales are
        // split across several requests instead of risking a 414 response.
        const encodedSize = encodeURIComponent(JSON.stringify(operation)).length + 160;
        if (batch.length && batchChars + encodedSize > MAX_BATCH_CHARS) break;
        batch.push(q);
        operations.push(operation);
        batchChars += encodedSize;
        cursor++;
      }
      if (!batch.length) break;

      let response;
      try {
        response = await API.push(operations);
      } catch (err) {
        // Fatal transport failure: apply backoff to the whole batch, keep records.
        for (const q of batch) {
          const attempts = (q.attempts || 0) + 1;
          await DB.db.pending_sync.update(q.queueId, {
            status: 'failed', attempts, lastError: err.message || String(err),
            nextAttemptAt: retryDelay(attempts), lastAttemptAt: Utils.nowISO()
          });
        }
        stats.errors += batch.length;
        if (!(err instanceof API.NetworkError)) throw err;
        break;
      }

      const results = (response && response.results) || [];
      const byKey = new Map(results.map(r => [r.idempotencyKey, r]));

      for (const q of batch) {
        const result = byKey.get(q.idempotencyKey) || { status: 'error', message: 'No acknowledgement received.' };
        if (result.status === 'applied' || result.status === 'duplicate') {
          // Backend acknowledgement received — safe to remove the queue entry.
          if (result.status === 'duplicate') stats.duplicates++;
          else stats.pushed++;
          await markEntitySynced(q.entity, q.entityId, result);
          await DB.db.pending_sync.delete(q.queueId);
        } else if (result.status === 'conflict') {
          stats.conflicts++;
          await DB.db.pending_sync.update(q.queueId, {
            status: 'conflict',
            lastError: result.message || 'Server-side stock conflict',
            serverState: result.serverState || null,
            lastAttemptAt: Utils.nowISO(),
            attempts: (q.attempts || 0) + 1
          });
          await markEntitySynced(q.entity, q.entityId, { conflict: true });
          await DB.notify({
            type: 'sync_conflict',
            title: 'Stock conflict needs reconciliation',
            message: (result.message || 'An offline transaction could not be accepted by the server.') +
              ' Open Database → Conflicts to resolve it.',
            severity: 'danger',
            entity: q.entity,
            entityId: q.entityId
          });
        } else {
          stats.errors++;
          const attempts = (q.attempts || 0) + 1;
          await DB.db.pending_sync.update(q.queueId, {
            status: 'failed', attempts, lastError: result.message || 'Backend rejected the operation.',
            nextAttemptAt: retryDelay(attempts), lastAttemptAt: Utils.nowISO()
          });
        }
      }
      stats.batches++;
    }
    return stats;
  }

  async function markEntitySynced(entity, entityId, result) {
    const table = DB.db[entity];
    if (!table) return;
    try {
      const row = await table.get(entityId);
      if (!row) return;
      if (result && result.conflict) {
        await table.update(entityId, { synced: 2, syncNote: result.message || 'Conflict flagged' });
      } else {
        const updates = { synced: 1, lastSyncedAt: Utils.nowISO() };
        if (result && result.version) updates.serverVersion = result.version;
        if (result && result.record && typeof result.record === 'object') {
          updates.serverUpdatedAt = result.record.updatedAt || null;
        }
        await table.update(entityId, updates);
      }
    } catch (err) { console.warn('Could not mark entity synced', entity, entityId, err); }
  }

  /* ------------------------------------------------------------- Pull side */
  async function pullChanges(since) {
    let watermark = since || state.syncCursor || null;
    let serverTime = null;
    let pulled = 0;
    let pages = 0;
    let hasMore = true;
    const conflicts = [];

    while (hasMore && pages < 25) {
      const response = await API.pull(watermark, null);
      pages++;
      const changes = response && response.changes ? response.changes : {};
      for (const [tableName, rows] of Object.entries(changes)) {
        if (!Array.isArray(rows) || !DB.db[tableName]) continue;
        for (const row of rows) {
          const applied = await mergeServerRecord(tableName, row);
          if (applied === 'conflict') conflicts.push({ table: tableName, id: row.id });
          else if (applied) pulled++;
        }
      }
      // nextSince is a numeric server sequence; serverTime stays a timestamp
      // for the "last synced" display only.
      watermark = response.nextSince !== undefined && response.nextSince !== null
        ? response.nextSince
        : (response.serverTime || watermark);
      serverTime = response.serverTime || serverTime;
      hasMore = !!response.hasMore;
    }
    return { pulled, watermark, serverTime, pages, conflicts };
  }

  async function mergeServerRecord(tableName, row) {
    if (!row || !row.id && tableName !== 'settings') return false;
    const table = DB.db[tableName];
    // Do not overwrite local records that still have unsynchronised changes.
    const queued = await DB.db.pending_sync
      .filter(q => q.entity === tableName && q.entityId === row.id && ['pending', 'failed', 'conflict'].includes(q.status))
      .first();
    if (queued) return 'conflict';

    const local = await table.get(row.id);
    const serverVersion = Number(row.version) || 0;
    const localVersion = local ? (Number(local.version) || 0) : -1;
    if (local && serverVersion && serverVersion < localVersion) return false;

    const clean = Object.assign({}, row, { synced: row.deleted ? 1 : 1 });
    if (local && local.deleted && !row.deleted) clean.deleted = 0;
    await table.put(clean);
    return true;
  }

  /* -------------------------------------------------------------- Combined */
  async function runSync(options) {
    if (state.running) return { busy: true };
    state.running = true;
    state.lastError = null;
    updateSyncIndicators(true);
    const started = Date.now();
    const summary = { pushed: 0, duplicates: 0, conflicts: 0, errors: 0, pulled: 0, startedAt: new Date(started).toISOString() };

    try {
      requireCloudSession();
      const pushStats = await pushQueue();
      Object.assign(summary, {
        pushed: pushStats.pushed, duplicates: pushStats.duplicates,
        conflicts: pushStats.conflicts, errors: pushStats.errors
      });

      const pullResult = await pullChanges(state.syncCursor);
      summary.pulled = pullResult.pulled;
      summary.conflicts += pullResult.conflicts.length;
      if (pullResult.watermark !== null && pullResult.watermark !== undefined) {
        state.syncCursor = pullResult.watermark;
        await DB.setDeviceMeta('syncCursor', state.syncCursor);
      }
      state.lastSyncAt = pullResult.serverTime || new Date().toISOString();
      await DB.setDeviceMeta('lastSyncAt', state.lastSyncAt);

      const status = (summary.errors || summary.conflicts) ? 'partial' : 'success';
      await DB.db.sync_history.add({
        startedAt: summary.startedAt,
        endedAt: Utils.nowISO(),
        status,
        type: options.reason || 'auto',
        pushed: summary.pushed,
        pulled: summary.pulled,
        duplicates: summary.duplicates,
        conflicts: summary.conflicts,
        errors: summary.errors,
        message: `Pushed ${summary.pushed}, pulled ${summary.pulled}${summary.conflicts ? ', ' + summary.conflicts + ' conflict(s)' : ''}`,
        durationMs: Date.now() - started,
        deviceId: DB.deviceId
      });
      // Keep local sync history bounded.
      const historyCount = await DB.db.sync_history.count();
      if (historyCount > 400) {
        const old = await DB.db.sync_history.orderBy('id').limit(historyCount - 400).toArray();
        await DB.db.sync_history.bulkDelete(old.map(r => r.id));
      }

      state.lastResult = Object.assign({ status }, summary);
      if (!options.silent) {
        if (status === 'success') {
          Utils.toast('success', 'Synchronisation complete',
            `${summary.pushed} uploaded, ${summary.pulled} downloaded.`);
        } else {
          Utils.toast('warn', 'Synchronisation finished with issues',
            `${summary.conflicts} conflict(s), ${summary.errors} error(s). See Database → Sync history.`);
        }
      }
      document.dispatchEvent(new CustomEvent('ocson:data-changed', { detail: { source: 'sync' } }));
      return summary;
    } catch (err) {
      state.lastError = err.message || String(err);
      await DB.db.sync_history.add({
        startedAt: summary.startedAt,
        endedAt: Utils.nowISO(),
        status: 'failed',
        type: options.reason || 'auto',
        pushed: summary.pushed,
        pulled: summary.pulled,
        conflicts: summary.conflicts,
        errors: summary.errors + 1,
        message: state.lastError,
        durationMs: Date.now() - started,
        deviceId: DB.deviceId
      });
      if (!options.silent) Utils.toast('error', 'Synchronisation failed', state.lastError);
      return { error: state.lastError };
    } finally {
      state.running = false;
      updateSyncIndicators(false);
      emit();
      if (window.App) App.refreshSyncBadges();
    }
  }

  function updateSyncIndicators(running) {
    const dot = document.getElementById('sidebar-conn-dot');
    const text = document.getElementById('sidebar-conn-text');
    const last = document.getElementById('sidebar-last-sync');
    if (dot) {
      dot.className = 'dot ' + (running ? 'syncing' : (state.online ? 'online' : 'offline'));
    }
    if (text) text.textContent = running ? 'Synchronising…' : (state.online ? (API.isConfigured() ? 'Online' : 'Local mode') : 'Offline');
    if (last) {
      last.textContent = state.lastSyncAt ? 'Synced ' + Utils.relativeTime(state.lastSyncAt) : 'Never synchronised';
    }
  }

  async function retryFailed() {
    const failed = await DB.db.pending_sync.where('status').equals('failed').toArray();
    if (!failed.length) {
      Utils.toast('info', 'Nothing to retry', 'There are no failed operations in the queue.');
      return 0;
    }
    await DB.db.pending_sync.bulkPut(failed.map(q => Object.assign({}, q, {
      status: 'pending', attempts: 0, nextAttemptAt: null, lastError: ''
    })));
    await manualSync();
    return failed.length;
  }

  async function resolveConflict(queueId, action, note) {
    const queueRow = await DB.db.pending_sync.get(queueId);
    if (!queueRow) throw new Error('Queue entry not found.');
    if (action === 'retry') {
      await DB.db.pending_sync.update(queueId, {
        status: 'pending', attempts: 0, nextAttemptAt: null, lastError: '', resolution: 'retry'
      });
      return { retried: true };
    }
    if (action === 'void') {
      // Reverse the rejected local transaction so local stock matches the server.
      const payload = queueRow.payload || {};
      if (queueRow.entity === 'sales' && payload.sale) {
        const sale = payload.sale;
        await DB.db.transaction('rw', [DB.db.sales, DB.db.sale_items, DB.db.products, DB.db.inventory,
          DB.db.stock_movements, DB.db.pending_sync, DB.db.customers], async () => {
          const items = payload.items || await DB.db.sale_items.where('saleId').equals(sale.id).toArray();
          for (const item of items) {
            const product = await DB.db.products.get(item.productId);
            if (!product) continue;
            const newStock = Utils.round2((Number(product.stock) || 0) + Number(item.quantity));
            await DB.db.products.update(product.id, {
              stock: newStock, synced: 1, updatedAt: Utils.nowISO()
            });
            const inv = await DB.db.inventory.where('productId').equals(product.id).first();
            if (inv) await DB.db.inventory.update(inv.id, { quantity: newStock, updatedAt: Utils.nowISO() });
            await DB.db.stock_movements.add({
              id: Utils.uid('mov'), productId: product.id, productName: product.name,
              sku: product.sku || '', type: 'reconciliation', quantityAdded: Number(item.quantity),
              quantityRemoved: 0, previousStock: product.stock, newStock,
              reference: sale.receiptNo, reason: 'Local sale voided after server stock conflict',
              date: Utils.nowISO(), userId: Auth.user()?.id || 'system',
              userName: Auth.user()?.name || 'System', deviceId: DB.deviceId,
              synced: 0, createdAt: Utils.nowISO(), updatedAt: Utils.nowISO(), version: 1
            });
          }
          await DB.db.sales.update(sale.id, {
            status: 'voided', syncNote: note || 'Voided after server stock conflict',
            synced: 1, updatedAt: Utils.nowISO()
          });
          if (sale.customerId) {
            const customer = await DB.db.customers.get(sale.customerId);
            if (customer) {
              await DB.db.customers.update(customer.id, {
                totalPurchases: Math.max(0, (Number(customer.totalPurchases) || 0) - Number(sale.total)),
                outstandingBalance: Math.max(0, (Number(customer.outstandingBalance) || 0) - Number(sale.outstandingBalance)),
                updatedAt: Utils.nowISO()
              });
            }
          }
        });
      }
      await DB.db.pending_sync.delete(queueId);
      await DB.notify({
        type: 'sync_conflict', title: 'Conflict resolved (local transaction voided)',
        message: note || 'The rejected offline transaction was voided and stock was restored.',
        severity: 'warn', entity: queueRow.entity, entityId: queueRow.entityId
      });
      await DB.logAudit('conflict', queueRow.entity, queueRow.entityId, note || 'Voided local transaction after sync conflict');
      return { voided: true };
    }
    throw new Error('Unknown conflict resolution action.');
  }

  async function downloadLatest() {
    if (!API.isConfigured()) throw new Error('Cloud backend is not configured.');
    if (!isOnline()) throw new Error('You are offline.');
    requireCloudSession();
    let imported = 0;
    let watermark = null;
    let serverTime = null;
    let hasMore = true;
    let pages = 0;
    // A full download is paged by the server; keep asking until it reports the
    // end so a large sheet does not silently stop after the first page.
    while (hasMore && pages < 100) {
      const response = await API.pull(watermark, SYNCABLE_TABLES);
      pages++;
      for (const [tableName, rows] of Object.entries(response.changes || {})) {
        if (!DB.db[tableName] || !Array.isArray(rows)) continue;
        for (const row of rows) {
          if (await mergeServerRecord(tableName, row) === true) imported++;
        }
      }
      watermark = response.nextSince !== undefined && response.nextSince !== null
        ? response.nextSince
        : (response.serverTime || watermark);
      serverTime = response.serverTime || serverTime;
      hasMore = !!response.hasMore;
    }
    if (watermark !== null) {
      state.syncCursor = watermark;
      await DB.setDeviceMeta('syncCursor', state.syncCursor);
    }
    state.lastSyncAt = serverTime || new Date().toISOString();
    await DB.setDeviceMeta('lastSyncAt', state.lastSyncAt);
    document.dispatchEvent(new CustomEvent('ocson:data-changed', { detail: { source: 'download' } }));
    return imported;
  }

  window.Sync = {
    init, manualSync, autoSync, getState, queueStats, retryFailed, resolveConflict,
    downloadLatest, pushQueue, pullChanges, isOnline, updateConnection, startTimer
  };
})();
