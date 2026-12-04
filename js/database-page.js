/* ==========================================================================
   Ocson Store Inc — Database & synchronisation control centre
   Shows exactly what is stored on this device, what is waiting to sync,
   every conflict that needs a human decision, and safe backup/restore tools.
   ========================================================================== */
(function () {
  'use strict';

  const TABLE_LABELS = {
    users: 'Users', products: 'Products', categories: 'Categories', inventory: 'Inventory',
    sales: 'Sales', sale_items: 'Sale items', stock_movements: 'Stock movements', orders: 'Orders',
    order_items: 'Order items', customers: 'Customers', suppliers: 'Suppliers', purchases: 'Purchases',
    purchase_items: 'Purchase items', expenses: 'Expenses', payments: 'Payments', returns: 'Returns',
    pending_sync: 'Sync queue', sync_history: 'Sync history', device_settings: 'Device settings',
    audit_logs: 'Audit logs', notifications: 'Notifications', settings: 'Settings'
  };

  const state = { tab: 'overview', queueFilter: 'all', historyLimit: 40 };
  let restoreData = null;

  function canManage() { return Auth.can('database.view'); }

  async function render(view) {
    if (!canManage()) {
      view.innerHTML = UI.emptyPanel('lock', 'Access denied', 'Your role does not permit access to the database module.');
      return;
    }
    const [stats, meta, storage, queue, history] = await Promise.all([
      DB.stats(),
      DB.getDeviceMeta(),
      Offline.storageInfo(),
      DB.db.pending_sync.orderBy('queueId').reverse().toArray(),
      DB.db.sync_history.orderBy('id').reverse().limit(state.historyLimit).toArray()
    ]);
    const syncState = Sync.getState();
    draw(view, { stats, meta, storage, queue, history, syncState });
  }

  function draw(view, data) {
    const { stats, meta, storage, queue, history, syncState } = data;
    const pending = queue.filter(q => q.status === 'pending').length;
    const failed = queue.filter(q => q.status === 'failed').length;
    const conflicts = queue.filter(q => q.status === 'conflict').length;
    const unsyncedRecords = Object.entries(stats.counts || {})
      .filter(([name]) => !['pending_sync', 'sync_history', 'device_settings', 'settings'].includes(name))
      .reduce((sum, [, count]) => sum + count, 0);

    view.innerHTML = `
      <div class="page-intro">
        <div class="section-head">
          <div><h2>Database</h2><p>Local IndexedDB status, offline queue, conflict resolution, backups and cloud synchronisation.</p></div>
          <div class="page-actions">
            <button class="btn btn-outline" type="button" id="db-refresh"><i data-lucide="refresh-cw"></i> Refresh</button>
            <button class="btn btn-primary" type="button" id="db-sync-now" ${API.isConfigured() ? '' : 'disabled'}><i data-lucide="refresh-cw"></i> Sync now</button>
          </div>
        </div>
      </div>

      <div class="sync-big">
        <div class="sync-ring"><i data-lucide="${syncState.configured ? 'cloud' : 'hard-drive'}"></i></div>
        <div class="sb-text">
          <h3>${syncState.configured ? (syncState.online ? 'Cloud backend connected' : 'Offline — cloud configured') : 'Local-only mode'}</h3>
          <p>${syncState.configured
            ? (syncState.online ? 'Queued transactions are uploaded automatically and remote changes are pulled down.' : 'Business continues on this device. Queued work will upload when the connection returns.')
            : 'All data is stored in this browser. Connect a Google Apps Script Web App in Settings → Cloud to sync between devices.'}</p>
          <p class="mt-8"><span class="badge ${syncState.online ? 'green' : 'red'}">${syncState.online ? 'Online' : 'Offline'}</span>
            <span class="badge ${conflicts ? 'red' : failed ? 'amber' : 'green'}">${pending + failed + conflicts} queued operation${pending + failed + conflicts === 1 ? '' : 's'}</span>
            <span class="badge grey">Last sync: ${meta.lastSyncAt ? Utils.relativeTime(meta.lastSyncAt) : 'never'}</span></p>
        </div>
        <div class="db-actions">
          <button class="btn btn-outline" type="button" id="db-retry-failed" ${failed ? '' : 'disabled'}><i data-lucide="rotate-ccw"></i> Retry failed</button>
          <button class="btn btn-outline" type="button" id="db-pull" ${API.isConfigured() ? '' : 'disabled'}><i data-lucide="cloud-download"></i> Pull latest</button>
        </div>
      </div>

      <div class="kpi-grid">
        ${UI.kpi({ label: 'Local records', value: Utils.num(unsyncedRecords), icon: 'database', tone: 'navy', meta: `${DB.TABLES.length} tables on this device` })}
        ${UI.kpi({ label: 'Pending upload', value: Utils.num(pending), icon: 'upload-cloud', tone: pending ? 'amber' : '', meta: pending ? 'Waiting for the next sync' : 'Queue is clear' })}
        ${UI.kpi({ label: 'Conflicts', value: Utils.num(conflicts), icon: 'triangle-alert', tone: conflicts ? 'red' : '', meta: conflicts ? 'Manual resolution required' : 'No stock conflicts' })}
        ${UI.kpi({ label: 'Storage used', value: Utils.formatBytes(storage.usage), icon: 'hard-drive', tone: 'purple', meta: `${Utils.formatBytes(storage.quota)} available` })}
      </div>

      <div class="segmented mb-16" id="db-tabs" role="tablist">
        <button type="button" data-tab="overview" class="${state.tab === 'overview' ? 'active' : ''}" role="tab" aria-selected="${state.tab === 'overview'}"><i data-lucide="layout-grid"></i> Overview & backups</button>
        <button type="button" data-tab="queue" class="${state.tab === 'queue' ? 'active' : ''}" role="tab" aria-selected="${state.tab === 'queue'}"><i data-lucide="list-checks"></i> Sync queue ${queue.length ? `<span class="badge ${conflicts ? 'red' : failed ? 'amber' : 'blue'}">${queue.length}</span>` : ''}</button>
        <button type="button" data-tab="history" class="${state.tab === 'history' ? 'active' : ''}" role="tab" aria-selected="${state.tab === 'history'}"><i data-lucide="history"></i> Sync history</button>
      </div>

      <div id="db-panel">${panelFor(data)}</div>`;

    Utils.icons(view);
    bind(view, data);
  }

  function panelFor(data) {
    if (state.tab === 'queue') return queuePanel(data);
    if (state.tab === 'history') return historyPanel(data);
    return overviewPanel(data);
  }

  function overviewPanel(data) {
    const { stats, meta, storage } = data;
    const rows = Object.entries(stats.counts || {}).map(([name, count]) => ({ id: name, name, count }));
    return `
      <div class="dash-columns">
        <div class="widget">
          <div class="widget-head"><h3>Device & local database</h3><span class="badge ${storage.persisted ? 'green' : 'amber'}">${storage.persisted ? 'Persistent storage' : 'Best-effort storage'}</span></div>
          <div class="widget-body" style="padding:14px 16px">
            <div class="device-cards" style="grid-template-columns:repeat(2,minmax(0,1fr));margin-bottom:0">
              <div class="device-card">
                <div class="dc-top"><span class="dc-label">Device</span><span class="dc-icon"><i data-lucide="laptop"></i></span></div>
                <div class="dc-value" style="font-size:.9rem">${Utils.escapeHTML(meta.deviceName || 'This device')}</div>
                <div class="dc-label mono tiny mt-8">${Utils.escapeHTML(DB.deviceId)}</div>
              </div>
              <div class="device-card">
                <div class="dc-top"><span class="dc-label">Application</span><span class="dc-icon"><i data-lucide="app-window"></i></span></div>
                <div class="dc-value">v${Utils.escapeHTML(DB.APP_VERSION)}</div>
                <div class="dc-label">${Offline.isStandalone() ? 'Installed PWA' : 'Browser session'} · ${Utils.escapeHTML(meta.platform || '')}</div>
              </div>
              <div class="device-card">
                <div class="dc-top"><span class="dc-label">Storage used</span><span class="dc-icon"><i data-lucide="hard-drive"></i></span></div>
                <div class="dc-value">${Utils.formatBytes(storage.usage)}</div>
                <div class="dc-label">of ${Utils.formatBytes(storage.quota)} quota</div>
              </div>
              <div class="device-card">
                <div class="dc-top"><span class="dc-label">Last cloud sync</span><span class="dc-icon"><i data-lucide="cloud"></i></span></div>
                <div class="dc-value" style="font-size:.9rem">${meta.lastSyncAt ? Utils.relativeTime(meta.lastSyncAt) : 'Never'}</div>
                <div class="dc-label">${API.isConfigured() ? Utils.escapeHTML(API.getUrl()) : 'Cloud not configured'}</div>
              </div>
            </div>
            <div class="flex gap-8 mt-16" style="flex-wrap:wrap">
              <button class="btn btn-primary" type="button" id="db-backup"><i data-lucide="download"></i> Download backup</button>
              <button class="btn btn-outline" type="button" id="db-restore-btn"><i data-lucide="upload"></i> Restore backup</button>
              <button class="btn btn-outline" type="button" id="db-export-excel"><i data-lucide="file-spreadsheet"></i> Export all data</button>
              <button class="btn btn-outline" type="button" id="db-cloud-backup" ${API.isConfigured() ? '' : 'disabled'}><i data-lucide="cloud-upload"></i> Create cloud backup</button>
              <button class="btn btn-danger-outline" type="button" id="db-clear"><i data-lucide="trash-2"></i> Clear local data</button>
            </div>
            <input type="file" id="db-restore-file" accept="application/json,.json" hidden />
            <p class="hint mt-12" style="display:block">Backups contain every table on this device, including users and settings. Restoring a backup does not affect the cloud until data is synchronised.</p>
          </div>
        </div>
        <div class="widget">
          <div class="widget-head"><h3>Records by table</h3><span class="small muted">${DB.TABLES.length} tables</span></div>
          <div class="widget-body" style="max-height:410px;overflow:auto">
            <div class="widget-list">
              ${rows.map(r => `<li>
                <div class="w-icon"><i data-lucide="${tableIcon(r.name)}"></i></div>
                <div class="w-text"><strong>${Utils.escapeHTML(TABLE_LABELS[r.name] || r.name)}</strong><small class="mono">${Utils.escapeHTML(r.name)}</small></div>
                <div class="w-value">${Utils.num(r.count)}</div>
              </li>`).join('')}
            </div>
          </div>
        </div>
      </div>`;
  }

  function queuePanel(data) {
    const all = data.queue;
    const rows = all.filter(q => {
      if (state.queueFilter === 'all') return true;
      return q.status === state.queueFilter;
    });
    const counts = {
      all: all.length,
      pending: all.filter(q => q.status === 'pending').length,
      failed: all.filter(q => q.status === 'failed').length,
      conflict: all.filter(q => q.status === 'conflict').length
    };
    const table = UI.table({
      columns: [
        { key: 'entity', label: 'Entity', render: q => `<div class="cell-main"><div><strong>${Utils.escapeHTML(TABLE_LABELS[q.entity] || q.entity)}</strong><small class="mono">${Utils.escapeHTML(q.op || '')} · ${Utils.escapeHTML(String(q.entityId || '').slice(0, 22))}</small></div></div>` },
        { key: 'status', label: 'Status', render: q => Utils.statusBadge(q.status) },
        { key: 'attempts', label: 'Attempts', align: 'right', render: q => Utils.num(q.attempts || 0) },
        { key: 'createdAt', label: 'Queued', render: q => `<span title="${Utils.escapeHTML(Utils.formatDateTime(q.createdAt))}">${Utils.relativeTime(q.createdAt)}</span>` },
        { key: 'lastError', label: 'Last message', render: q => `<span class="small muted" style="display:block;max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${Utils.escapeHTML(q.lastError || '')}">${Utils.escapeHTML(q.lastError || '—')}</span>` },
        { key: 'actions', label: '', align: 'right', render: q => `<div class="row-actions">
          ${q.status === 'conflict' ? `<button class="btn btn-outline btn-sm" type="button" data-conflict="${q.queueId}"><i data-lucide="git-merge"></i> Resolve</button>` : ''}
          ${q.status === 'failed' ? `<button class="icon-btn sm" type="button" data-retry="${q.queueId}" title="Retry now"><i data-lucide="rotate-ccw"></i></button>` : ''}
          ${q.status === 'pending' ? `<button class="icon-btn sm" type="button" data-drop="${q.queueId}" title="Discard queued operation" aria-label="Discard queued operation"><i data-lucide="x"></i></button>` : ''}
        </div>` }
      ],
      rows,
      emptyIcon: 'list-checks',
      emptyTitle: 'Sync queue is clear',
      emptyMessage: state.queueFilter === 'all' ? 'Every local change has been acknowledged by the cloud backend.' : 'No operations match this filter.'
    });

    return `<div class="panel">
      <div class="panel-head">
        <div><h3>Offline operation queue</h3><p class="small muted" style="margin:2px 0 0">Queue entries are removed only after the backend acknowledges them. Failed operations retry with backoff.</p></div>
        <div class="flex gap-6" style="flex-wrap:wrap">
          <div class="segmented">
            ${[['all', 'All'], ['pending', 'Pending'], ['failed', 'Failed'], ['conflict', 'Conflicts']].map(([key, label]) => `
              <button type="button" data-queue-filter="${key}" class="${state.queueFilter === key ? 'active' : ''}">${label}${counts[key] ? ` (${counts[key]})` : ''}</button>`).join('')}
          </div>
          <button class="btn btn-outline btn-sm" type="button" id="db-queue-refresh"><i data-lucide="refresh-cw"></i> Refresh</button>
        </div>
      </div>
      ${table}
      <div class="panel-foot">
        <span class="small muted">${Utils.num(rows.length)} operation${rows.length === 1 ? '' : 's'} shown</span>
        <div class="flex gap-8">
          <button class="btn btn-outline btn-sm" type="button" id="db-retry-all" ${counts.failed ? '' : 'disabled'}><i data-lucide="rotate-ccw"></i> Retry all failed</button>
          <button class="btn btn-primary btn-sm" type="button" id="db-sync-queue" ${API.isConfigured() ? '' : 'disabled'}><i data-lucide="refresh-cw"></i> Sync now</button>
        </div>
      </div>
    </div>`;
  }

  function historyPanel(data) {
    const rows = data.history.slice().sort((a, b) => Number(b.id) - Number(a.id));
    const table = UI.table({
      columns: [
        { key: 'startedAt', label: 'Started', render: h => `<div class="cell-main"><div><strong>${Utils.escapeHTML(Utils.formatDateTime(h.startedAt))}</strong><small>${Utils.escapeHTML(h.type || 'auto')} · ${Utils.num(h.durationMs || 0)} ms</small></div></div>` },
        { key: 'status', label: 'Status', render: h => Utils.statusBadge(h.status) },
        { key: 'pushed', label: 'Pushed', align: 'right', render: h => Utils.num(h.pushed || 0) },
        { key: 'pulled', label: 'Pulled', align: 'right', render: h => Utils.num(h.pulled || 0) },
        { key: 'conflicts', label: 'Conflicts', align: 'right', render: h => h.conflicts ? `<span class="badge red">${Utils.num(h.conflicts)}</span>` : '0' },
        { key: 'errors', label: 'Errors', align: 'right', render: h => h.errors ? `<span class="badge amber">${Utils.num(h.errors)}</span>` : '0' },
        { key: 'message', label: 'Message', render: h => `<span class="small muted" style="display:block;max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${Utils.escapeHTML(h.message || '')}">${Utils.escapeHTML(h.message || '—')}</span>` }
      ],
      rows,
      emptyIcon: 'history',
      emptyTitle: 'No sync history yet',
      emptyMessage: 'Run a synchronisation to see upload and download results here.'
    });

    return `<div class="panel">
      <div class="panel-head">
        <div><h3>Synchronisation history</h3><p class="small muted" style="margin:2px 0 0">The last ${state.historyLimit} runs recorded on this device. History is capped automatically to keep storage small.</p></div>
        <div class="flex gap-6">
          <select class="filter-select" id="db-history-limit" aria-label="History rows">
            ${[20, 40, 80, 150].map(n => `<option value="${n}" ${state.historyLimit === n ? 'selected' : ''}>Last ${n}</option>`).join('')}
          </select>
          <button class="btn btn-outline btn-sm" type="button" id="db-history-refresh"><i data-lucide="refresh-cw"></i> Refresh</button>
        </div>
      </div>
      ${table}
      <div class="panel-foot">
        <span class="small muted">${Utils.num(rows.length)} run${rows.length === 1 ? '' : 's'} shown</span>
        <button class="btn btn-primary btn-sm" type="button" id="db-sync-history" ${API.isConfigured() ? '' : 'disabled'}><i data-lucide="refresh-cw"></i> Sync now</button>
      </div>
    </div>`;
  }

  function tableIcon(name) {
    const map = {
      users: 'user-cog', products: 'package', categories: 'tags', inventory: 'boxes',
      sales: 'shopping-cart', sale_items: 'list', stock_movements: 'arrow-left-right',
      orders: 'clipboard-list', order_items: 'list', customers: 'users', suppliers: 'truck',
      purchases: 'package-plus', purchase_items: 'list', expenses: 'receipt-text',
      payments: 'wallet', returns: 'undo-2', pending_sync: 'refresh-cw',
      sync_history: 'history', device_settings: 'monitor-smartphone', audit_logs: 'scroll-text',
      notifications: 'bell', settings: 'settings'
    };
    return map[name] || 'database';
  }

  function bind(view, data) {
    document.getElementById('db-refresh')?.addEventListener('click', () => App.router());
    document.querySelectorAll('#db-tabs [data-tab]').forEach(btn => {
      btn.addEventListener('click', () => { state.tab = btn.dataset.tab; App.router(); });
    });

    bindSyncButtons(view);
    if (state.tab === 'overview') bindOverview();
    if (state.tab === 'queue') bindQueue(view);
    if (state.tab === 'history') bindHistory();

    document.getElementById('db-history-limit')?.addEventListener('change', e => {
      state.historyLimit = Number(e.target.value) || 40;
      App.router();
    });

    view.querySelectorAll('[data-queue-filter]').forEach(btn => {
      btn.addEventListener('click', () => { state.queueFilter = btn.dataset.queueFilter; App.router(); });
    });
  }

  function bindSyncButtons(view) {
    const syncButtons = ['db-sync-now', 'db-sync-queue', 'db-sync-history'];
    syncButtons.forEach(id => document.getElementById(id)?.addEventListener('click', async e => {
      const btn = e.currentTarget;
      UI.setButtonLoading(btn, true, 'Syncing…');
      try {
        await Sync.manualSync();
      } finally {
        UI.setButtonLoading(btn, false);
        App.router();
      }
    }));

    document.getElementById('db-pull')?.addEventListener('click', async e => {
      const btn = e.currentTarget;
      if (!API.isConfigured()) return;
      UI.setButtonLoading(btn, true, 'Pulling…');
      try {
        const imported = await Sync.downloadLatest();
        Utils.toast('success', 'Cloud data pulled', `${Utils.num(imported)} record(s) imported from the backend.`);
        App.router();
      } catch (err) {
        Utils.toast('error', 'Pull failed', err.message || String(err));
      } finally {
        UI.setButtonLoading(btn, false);
      }
    });

    const retry = document.getElementById('db-retry-failed') || document.getElementById('db-retry-all');
    retry?.addEventListener('click', async e => {
      const btn = e.currentTarget;
      UI.setButtonLoading(btn, true, 'Retrying…');
      try { await Sync.retryFailed(); } finally { UI.setButtonLoading(btn, false); App.router(); }
    });
  }

  function bindOverview() {
    document.getElementById('db-backup')?.addEventListener('click', downloadBackup);
    document.getElementById('db-export-excel')?.addEventListener('click', exportAllData);
    document.getElementById('db-cloud-backup')?.addEventListener('click', createCloudBackup);
    document.getElementById('db-clear')?.addEventListener('click', clearLocal);

    const restoreBtn = document.getElementById('db-restore-btn');
    const fileInput = document.getElementById('db-restore-file');
    restoreBtn?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      try {
        restoreData = JSON.parse(await Utils.readFile(file));
        if (!restoreData || restoreData.format !== 'ocson-backup' || !restoreData.tables) {
          throw new Error('This is not a valid Ocson Store backup file.');
        }
        openRestoreDialog(file.name, restoreData);
      } catch (err) {
        restoreData = null;
        Utils.toast('error', 'Invalid backup', err.message || String(err));
      } finally {
        fileInput.value = '';
      }
    });
  }

  function bindQueue(view) {
    view.querySelectorAll('[data-retry]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const queueId = Number(btn.dataset.retry);
        await DB.db.pending_sync.update(queueId, { status: 'pending', attempts: 0, nextAttemptAt: null, lastError: '' });
        Utils.toast('info', 'Queued for retry', 'The operation will be uploaded on the next synchronisation.');
        App.router();
      });
    });
    view.querySelectorAll('[data-drop]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const queueId = Number(btn.dataset.drop);
        const ok = await Utils.confirmAction({
          title: 'Discard this queued operation?',
          message: 'The local record stays on this device, but the cloud will never receive this change. Only discard a duplicate or intentionally abandoned operation.',
          confirmText: 'Discard', danger: true, requireText: 'DISCARD'
        });
        if (!ok) return;
        await DB.db.pending_sync.delete(queueId);
        Utils.toast('warn', 'Operation discarded', 'The queue entry was removed from this device.');
        App.router();
      });
    });
    view.querySelectorAll('[data-conflict]').forEach(btn => {
      btn.addEventListener('click', () => openConflict(Number(btn.dataset.conflict)));
    });
    document.getElementById('db-queue-refresh')?.addEventListener('click', () => App.router());
  }

  function bindHistory() {
    document.getElementById('db-history-refresh')?.addEventListener('click', () => App.router());
  }

  async function downloadBackup() {
    try {
      const backup = await DB.backup();
      const name = `ocson-backup-${Utils.dateKey(new Date())}-${new Date().toTimeString().slice(0, 5).replace(':', '')}.json`;
      Utils.downloadText(JSON.stringify(backup, null, 2), name, 'application/json');
      await DB.logAudit('backup', 'database', 'local', `Downloaded local backup (${Object.values(backup.counts).reduce((a, b) => a + b, 0)} records)`);
      Utils.toast('success', 'Backup downloaded', `${Utils.num(Object.values(backup.counts).reduce((a, b) => a + b, 0))} records saved to ${name}.`);
    } catch (err) {
      Utils.toast('error', 'Backup failed', err.message || String(err));
    }
  }

  async function exportAllData() {
    if (!window.XLSX) {
      Utils.toast('warn', 'Spreadsheet library missing', 'Download a JSON backup instead, or reload the app.');
      return;
    }
    try {
      const wb = XLSX.utils.book_new();
      for (const name of DB.TABLES) {
        const rows = await DB.db[name].toArray();
        const sheetName = (TABLE_LABELS[name] || name).replace(/[\\/?*\[\]:]/g, '').slice(0, 31);
        const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ note: 'No records' }]);
        XLSX.utils.book_append_sheet(wb, ws, sheetName);
      }
      XLSX.writeFile(wb, `ocson-database-${Utils.dateKey(new Date())}.xlsx`);
      Utils.toast('success', 'Database exported', 'Every table was written to one Excel workbook.');
    } catch (err) {
      Utils.toast('error', 'Export failed', err.message || String(err));
    }
  }

  async function createCloudBackup() {
    if (!API.isConfigured()) return;
    try {
      const result = await API.backupNow();
      Utils.toast('success', 'Cloud backup created', result && result.fileName ? `Saved as ${result.fileName}.` : 'The backend created a backup of the central Google Sheet.');
      await DB.logAudit('backup', 'database', 'cloud', 'Requested cloud backup');
    } catch (err) {
      Utils.toast('error', 'Cloud backup failed', err.message || String(err));
    }
  }

  function openRestoreDialog(fileName, data) {
    const counts = Object.entries(data.counts || {}).filter(([, n]) => n > 0);
    const total = counts.reduce((sum, [, n]) => sum + n, 0);
    const instance = Utils.modal({
      title: 'Restore database backup',
      subtitle: fileName,
      size: 'wide',
      body: `
        <div class="callout info mb-16"><i data-lucide="shield-check"></i><span>Backup created ${Utils.escapeHTML(Utils.formatDateTime(data.createdAt))} by app version ${Utils.escapeHTML(data.appVersion || '—')} on device <span class="mono">${Utils.escapeHTML(data.deviceId || 'unknown')}</span>.</span></div>
        <div class="mini-stats">
          <div class="mini-stat"><div class="label">Records</div><div class="value">${Utils.num(total)}</div></div>
          <div class="mini-stat"><div class="label">Tables</div><div class="value">${Utils.num(counts.length)}</div></div>
          <div class="mini-stat"><div class="label">Backup date</div><div class="value" style="font-size:.85rem">${Utils.escapeHTML(Utils.formatDate(data.createdAt))}</div></div>
        </div>
        <div class="table-wrap mt-16" style="max-height:260px;overflow:auto">
          <table class="data-table"><thead><tr><th>Table</th><th class="num">Records</th></tr></thead>
          <tbody>${counts.map(([name, n]) => `<tr><td>${Utils.escapeHTML(TABLE_LABELS[name] || name)}</td><td class="num">${Utils.num(n)}</td></tr>`).join('')}</tbody></table>
        </div>
        <div class="callout warn mt-16"><i data-lucide="alert-triangle"></i><span><strong>Merge</strong> keeps records that are not in the backup. <strong>Replace</strong> clears business tables first — use it only on a new or recovered device.</span></div>`,
      footer: `<button class="btn btn-ghost" data-modal-close>Cancel</button>
        <button class="btn btn-outline" type="button" id="restore-merge"><i data-lucide="git-merge"></i> Merge backup</button>
        <button class="btn btn-danger" type="button" id="restore-replace"><i data-lucide="database-backup"></i> Replace all</button>`,
      onMount(el, close) {
        el.querySelector('#restore-merge')?.addEventListener('click', async () => {
          close();
          await performRestore(data, true);
        });
        el.querySelector('#restore-replace')?.addEventListener('click', async () => {
          const ok = await Utils.confirmAction({
            title: 'Replace all local business data?',
            message: 'Business tables on this device will be cleared and replaced with the backup. Users and settings not present in the backup may be affected. This cannot be undone without another backup.',
            confirmText: 'Replace everything', danger: true, requireText: 'REPLACE'
          });
          if (!ok) return;
          close();
          await performRestore(data, false);
        });
      }
    });
    Utils.icons(instance.el);
  }

  async function performRestore(data, merge) {
    try {
      const imported = await DB.restore(data, { merge });
      await App.refreshSettings();
      Utils.toast('success', 'Backup restored', `${Utils.num(imported)} records imported${merge ? ' and merged' : ' into a clean database'}.`);
      App.refreshSyncBadges();
      App.router();
    } catch (err) {
      Utils.toast('error', 'Restore failed', err.message || String(err));
    }
  }

  async function clearLocal() {
    const stats = await DB.stats();
    const pending = stats.pending + stats.failed + stats.conflicts;
    const ok = await Utils.confirmAction({
      title: 'Clear local database?',
      message: pending
        ? `There are ${pending} unsynchronised operation(s). Clearing now discards those changes permanently. Download a backup first if you may need this data.`
        : 'All business records will be removed from this device. Users, settings and device identity are kept. Download a backup first if you may need this data.',
      confirmText: 'Clear local data', danger: true,
      requireText: pending ? 'CLEAR' : null
    });
    if (!ok) return;
    try {
      await DB.clearLocal({ keepUsers: true, keepSettings: true, keepDevice: true, force: true });
      Utils.toast('success', 'Local database cleared', 'Business tables were emptied and default categories restored. Users and settings were kept.');
      App.refreshSyncBadges();
      App.router();
    } catch (err) {
      Utils.toast('error', 'Could not clear database', err.message || String(err));
    }
  }

  function openConflict(queueId) {
    const row = DB.db.pending_sync.get(queueId);
    row.then(q => {
      if (!q) { Utils.toast('error', 'Conflict not found', 'The queue entry no longer exists.'); return; }
      const payload = q.payload || {};
      const server = q.serverState || {};
      const instance = Utils.modal({
        title: 'Resolve stock conflict',
        subtitle: `${TABLE_LABELS[q.entity] || q.entity} · ${q.entityId}`,
        size: 'wide',
        body: `
          <div class="callout warn mb-16"><i data-lucide="triangle-alert"></i><span>The cloud backend rejected this offline operation. Resolve it manually so local stock matches the central Google Sheet.</span></div>
          <div class="detail-grid">
            <div class="detail-item"><span class="label">Entity</span><span class="value">${Utils.escapeHTML(TABLE_LABELS[q.entity] || q.entity)}</span></div>
            <div class="detail-item"><span class="label">Operation</span><span class="value">${Utils.escapeHTML(q.op || '')}</span></div>
            <div class="detail-item"><span class="label">Record</span><span class="value mono">${Utils.escapeHTML(String(q.entityId || ''))}</span></div>
            <div class="detail-item"><span class="label">Queued</span><span class="value">${Utils.escapeHTML(Utils.formatDateTime(q.createdAt))}</span></div>
            <div class="detail-item"><span class="label">Attempts</span><span class="value">${Utils.num(q.attempts || 0)}</span></div>
            <div class="detail-item"><span class="label">Status</span><span class="value">${Utils.statusBadge('conflict')}</span></div>
          </div>
          <div class="form-section"><h4>Server message</h4>
            <div class="callout danger"><i data-lucide="server-off"></i><span>${Utils.escapeHTML(q.lastError || 'No message was returned by the backend.')}</span></div>
            ${server && Object.keys(server).length ? `<pre class="mono small mt-12" style="white-space:pre-wrap;background:var(--surface-2);padding:10px;border-radius:8px;max-height:180px;overflow:auto">${Utils.escapeHTML(JSON.stringify(server, null, 2))}</pre>` : ''}
          </div>
          <div class="callout info mt-16"><i data-lucide="lightbulb"></i><span><strong>Retry</strong> sends the operation again (use after correcting the cloud record). <strong>Void</strong> reverses the local sale or adjustment, restores local stock and keeps the audit trail.</span></div>`,
        footer: `<button class="btn btn-ghost" data-modal-close>Cancel</button>
          <button class="btn btn-outline" type="button" id="conflict-void"><i data-lucide="undo-2"></i> Void local record</button>
          <button class="btn btn-primary" type="button" id="conflict-retry"><i data-lucide="rotate-ccw"></i> Retry upload</button>`,
        onMount(el, close) {
          el.querySelector('#conflict-retry')?.addEventListener('click', async () => {
            close();
            try {
              await Sync.resolveConflict(queueId, 'retry');
              Utils.toast('info', 'Conflict queued for retry', 'The operation will be uploaded on the next synchronisation.');
              App.router();
            } catch (err) { Utils.toast('error', 'Retry failed', err.message || String(err)); }
          });
          el.querySelector('#conflict-void')?.addEventListener('click', async () => {
            const ok = await Utils.confirmAction({
              title: 'Void the local transaction?',
              message: 'Local stock will be restored and the transaction will be marked voided. This cannot be undone automatically.',
              confirmText: 'Void transaction', danger: true, requireText: 'VOID'
            });
            if (!ok) return;
            close();
            try {
              await Sync.resolveConflict(queueId, 'void', 'Voided manually from Database → Conflicts');
              await DB.db.pending_sync.delete(queueId);
              Utils.toast('warn', 'Conflict voided', 'Local stock was restored to match the backend.');
              App.refreshSyncBadges();
              App.router();
            } catch (err) { Utils.toast('error', 'Could not void record', err.message || String(err)); }
          });
        }
      });
      Utils.icons(instance.el);
    });
  }

  window.Modules.database = {
    title: 'Database',
    subtitle: 'Local storage, sync queue, conflicts, backups and restore',
    render
  };
})();
