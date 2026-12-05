/* ==========================================================================
   Ocson Store Inc — Settings
   Business profile, receipts, tax, inventory rules, notifications, cloud sync,
   device preferences and security. Settings are stored locally first and
   queued for the cloud backend so every device stays consistent.
   ========================================================================== */
(function () {
  'use strict';

  const SECTIONS = [
    { key: 'business', label: 'Business', icon: 'store' },
    { key: 'receipts', label: 'Receipts & tax', icon: 'receipt' },
    { key: 'inventory', label: 'Inventory rules', icon: 'boxes' },
    { key: 'notifications', label: 'Notifications', icon: 'bell' },
    { key: 'cloud', label: 'Cloud & sync', icon: 'cloud' },
    { key: 'device', label: 'Device & app', icon: 'monitor-smartphone' },
    { key: 'security', label: 'Security', icon: 'shield-check' }
  ];

  let state = { section: 'business', logo: '' };

  function canManage() { return Auth.can('settings.view'); }

  function sessionIsCloud() {
    const session = window.Auth && typeof Auth.current === 'function' ? Auth.current() : null;
    return !!(session && session.backend && session.token);
  }

  async function render(view) {
    if (!canManage()) {
      view.innerHTML = UI.emptyPanel('lock', 'Access denied', 'Your role does not permit access to settings.');
      return;
    }
    const settings = await DB.getSettings();
    const device = await DB.getDeviceMeta();
    const stats = await DB.stats();
    const storage = await Offline.storageInfo();
    const theme = localStorage.getItem('ocson_theme') || settings.theme || 'light';
    state.logo = settings.logo || '';

    const apiUrl = API.getUrl() || settings.apiUrl || '';
    const apiMode = API.getMode();
    const showCloudLoginNote = API.isConfigured() && !sessionIsCloud();
    const lastCloudError = window.Auth && typeof Auth.lastCloudAuthError === 'function' ? Auth.lastCloudAuthError() : null;
    const cloudErrorDetail = lastCloudError
      ? `<br><strong>Last cloud sign-in error:</strong> <span class="mono">${Utils.escapeHTML(lastCloudError.code || 'api_error')}</span> — ${Utils.escapeHTML(lastCloudError.message)}${lastCloudError.at ? ' <span class="muted">(' + Utils.escapeHTML(Utils.relativeTime(lastCloudError.at)) + ')</span>' : ''}`
      : '';

    view.innerHTML = `
      <div class="page-intro">
        <div class="section-head">
          <div><h2>Settings</h2><p>Configure your store identity, operating rules, cloud connection and device preferences.</p></div>
          <div class="page-actions">
            <button class="btn btn-outline" type="button" id="settings-refresh"><i data-lucide="refresh-cw"></i> Reload</button>
            <button class="btn btn-primary" type="submit" form="settings-form" id="settings-save"><i data-lucide="save"></i> Save changes</button>
          </div>
        </div>
      </div>
      <div class="settings-layout">
        <nav class="settings-nav" id="settings-nav" aria-label="Settings sections">
          ${SECTIONS.map(s => `<button type="button" data-section="${s.key}" class="${state.section === s.key ? 'active' : ''}"><i data-lucide="${s.icon}"></i> ${s.label}</button>`).join('')}
        </nav>
        <form id="settings-form" novalidate>
          <section class="settings-section ${state.section === 'business' ? 'active' : ''}" data-panel="business">
            ${panel('Business profile', 'These details appear on receipts, reports and exported documents.',
              UI.formHTML([
                { name: 'businessName', label: 'Business name', required: true, placeholder: 'Ocson Store Inc' },
                { name: 'legalName', label: 'Registered legal name', placeholder: 'Ocson Inc.' },
                { name: 'phone', label: 'Telephone', type: 'tel', placeholder: '+256 …' },
                { name: 'email', label: 'Business email', type: 'email', placeholder: 'sales@example.com' },
                { name: 'taxNumber', label: 'TIN / tax number', placeholder: 'Tax identification number' },
                { name: 'dateFormat', label: 'Date format', type: 'select', options: ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'] },
                { name: 'address', label: 'Business address', type: 'textarea', rows: 2, span: 2, placeholder: 'Street, city, country' },
                { name: 'currency', label: 'Currency', type: 'select', options: ['UGX'], hint: 'Ocson Store is configured for Ugandan Shillings.' },
                { name: 'timezone', label: 'Timezone', type: 'select', options: ['Africa/Kampala'], hint: 'All reports use Africa/Kampala business time.' }
              ], settings) +
              logoEditor(settings)
            )}
          </section>

          <section class="settings-section ${state.section === 'receipts' ? 'active' : ''}" data-panel="receipts">
            ${panel('Receipts & tax', 'Controls receipt numbering, document footers and tax treatment at checkout.',
              UI.formHTML([
                { name: 'receiptPrefix', label: 'Receipt prefix', placeholder: 'OCS', hint: 'Used in receipt numbers, e.g. OCS-260101-0001.' },
                { name: 'defaultPaymentMethod', label: 'Default payment method', type: 'select', options: ['Cash', 'Mobile Money', 'Bank Transfer', 'Card', 'Credit'] },
                { name: 'receiptFooter', label: 'Receipt footer message', type: 'textarea', rows: 3, span: 2 },
                { name: 'taxEnabled', label: 'Apply tax on sales', type: 'checkbox', hint: 'Tax is calculated on the discounted subtotal.' },
                { name: 'taxInclusive', label: 'Prices include tax', type: 'checkbox', hint: 'Leave on when shelf prices already include VAT.' },
                { name: 'taxRate', label: 'Tax rate (%)', type: 'number', min: 0, max: 100, step: '0.01', hint: 'Uganda standard VAT is 18%.' },
                { name: 'allowPartialPayment', label: 'Allow partial payments', type: 'checkbox', hint: 'Record a balance against the customer or sale.' },
                { name: 'discountPermission', label: 'Who may give discounts', type: 'select', options: [
                  { value: 'admin', label: 'Administrators only' }, { value: 'manager', label: 'Managers and administrators' },
                  { value: 'sales', label: 'Any sales attendant' }
                ] }
              ], settings)
            )}
          </section>

          <section class="settings-section ${state.section === 'inventory' ? 'active' : ''}" data-panel="inventory">
            ${panel('Inventory rules', 'Default replenishment thresholds and safeguards for stock accuracy.',
              UI.formHTML([
                { name: 'defaultMinStock', label: 'Default minimum stock', type: 'number', min: 0, step: '1', hint: 'Used when creating a new product.' },
                { name: 'defaultMaxStock', label: 'Default maximum stock', type: 'number', min: 0, step: '1', hint: 'Used for the stock health bar.' },
                { name: 'allowNegativeStock', label: 'Allow negative stock', type: 'checkbox', hint: 'Dangerous: only enable if you deliberately sell before receiving stock.' },
                { name: 'lowStockAlerts', label: 'Low stock alerts', type: 'checkbox', hint: 'Create notifications when stock reaches the minimum level.' },
                { name: 'adjustmentPermission', label: 'Who may adjust stock', type: 'select', options: [
                  { value: 'admin', label: 'Administrators only' }, { value: 'manager', label: 'Managers and administrators' },
                  { value: 'storekeeper', label: 'Storekeepers, managers and administrators' }
                ] }
              ], settings) +
              `<div class="callout info mt-12"><i data-lucide="info"></i><span>Stock changes always create an auditable stock movement. Purchases add stock once; receiving the same purchase twice is blocked.</span></div>`
            )}
          </section>

          <section class="settings-section ${state.section === 'notifications' ? 'active' : ''}" data-panel="notifications">
            ${panel('Notifications', 'Choose which operational alerts appear in the app and whether browser notifications are requested.',
              UI.formHTML([
                { name: 'notifyLowStock', label: 'Low and out-of-stock alerts', type: 'checkbox' },
                { name: 'notifyNewOrders', label: 'New order alerts', type: 'checkbox' },
                { name: 'notifySyncFailures', label: 'Synchronisation failure alerts', type: 'checkbox' },
                { name: 'requireDeviceApproval', label: 'Require device approval', type: 'checkbox', hint: 'Administrators must approve new devices before they sync.' }
              ], settings) +
              `<div class="callout info mt-12"><i data-lucide="bell"></i><span>Notifications are stored locally and displayed in the Notifications module. Browser pop-ups require permission from this device.</span></div>
              <div class="flex gap-8 mt-12" style="flex-wrap:wrap">
                <button class="btn btn-outline" type="button" id="enable-browser-notifications"><i data-lucide="bell-ring"></i> Allow browser notifications</button>
                <button class="btn btn-outline" type="button" id="test-notification"><i data-lucide="send"></i> Send test notification</button>
              </div>`
            )}
          </section>

          <section class="settings-section ${state.section === 'cloud' ? 'active' : ''}" data-panel="cloud">
            ${panel('Cloud backend & synchronisation', 'Connect the Google Apps Script Web App that writes to your central Google Sheet.',
              `<div class="callout warn mb-16"><i data-lucide="shield"></i><span>Deploy the Apps Script as a Web App with access for anyone, then paste the Web App URL below. The backend enforces user permissions on every request.</span></div>
              ${UI.formHTML([
                { name: 'apiUrl', label: 'Apps Script Web App URL', span: 2, placeholder: 'https://script.google.com/macros/s/…/exec' },
                { name: 'apiMode', label: 'Transport mode', type: 'select', options: [
                  { value: 'jsonp', label: 'JSONP (recommended for Google Apps Script)' },
                  { value: 'cors', label: 'CORS fetch (only if enabled)' }
                ] },
                { name: 'syncIntervalSeconds', label: 'Automatic sync interval (seconds)', type: 'number', min: 20, step: '1', hint: 'Minimum 20 seconds.' },
                { name: 'autoSync', label: 'Synchronise automatically', type: 'checkbox', hint: 'Push and pull changes in the background.' }
              ], Object.assign({}, settings, { apiUrl: apiUrl, apiMode: apiMode }))}
              ${showCloudLoginNote ? `<div class="callout warn mb-16"><i data-lucide="user-round-check"></i><span>This device is signed in locally. Sign out and sign in again before synchronising so Apps Script can authenticate the session.${cloudErrorDetail}</span></div>` : ''}
              <div class="sync-big mt-16">
                <div class="sync-ring"><i data-lucide="cloud"></i></div>
                <div class="sb-text">
                  <h3 id="cloud-status-title">${API.isConfigured() ? 'Cloud backend configured' : 'Local-only mode'}</h3>
                  <p id="cloud-status-text">${API.isConfigured() ? Utils.escapeHTML(apiUrl) : 'Sales and stock are saved on this device. Add a Web App URL to enable multi-device sync.'}</p>
                </div>
                <div class="db-actions">
                  <button class="btn btn-outline" type="button" id="test-connection"><i data-lucide="plug-zap"></i> Test connection</button>
                  <button class="btn btn-outline" type="button" id="cloud-download"><i data-lucide="cloud-download"></i> Pull latest</button>
                </div>
              </div>
              <div class="mini-stats mt-16">
                <div class="mini-stat"><div class="label">Last sync</div><div class="value">${device.lastSyncAt ? Utils.relativeTime(device.lastSyncAt) : 'Never'}</div></div>
                <div class="mini-stat"><div class="label">Pending operations</div><div class="value">${Utils.num(stats.pending)}</div></div>
                <div class="mini-stat"><div class="label">Conflicts</div><div class="value">${Utils.num(stats.conflicts)}</div></div>
              </div>`
            )}
          </section>

          <section class="settings-section ${state.section === 'device' ? 'active' : ''}" data-panel="device">
            ${panel('Device & appearance', 'Install the app, choose your theme and review local storage.',
              `<div class="device-cards">
                <div class="device-card"><div class="dc-top"><span class="dc-label">Device</span><span class="dc-icon"><i data-lucide="laptop"></i></span></div><div class="dc-value" style="font-size:.86rem">${Utils.escapeHTML(device.deviceName || 'This device')}</div><div class="dc-label mono tiny mt-8">${Utils.escapeHTML(DB.deviceId)}</div></div>
                <div class="device-card"><div class="dc-top"><span class="dc-label">App version</span><span class="dc-icon"><i data-lucide="app-window"></i></span></div><div class="dc-value">v${Utils.escapeHTML(DB.APP_VERSION)}</div><div class="dc-label">${Offline.isStandalone() ? 'Installed application' : 'Running in browser'}</div></div>
                <div class="device-card"><div class="dc-top"><span class="dc-label">Local storage</span><span class="dc-icon"><i data-lucide="hard-drive"></i></span></div><div class="dc-value">${Utils.formatBytes(storage.usage)}</div><div class="dc-label">of ${Utils.formatBytes(storage.quota)} available</div></div>
              </div>
              ${UI.formHTML([
                { name: 'theme', label: 'Theme', type: 'select', options: [{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }] },
                { name: 'defaultDashboardRange', label: 'Default dashboard period', type: 'select', options: [
                  { value: 'today', label: 'Today' }, { value: '7d', label: 'Last 7 days' }, { value: '30d', label: 'Last 30 days' },
                  { value: 'thisMonth', label: 'This month' }, { value: 'thisYear', label: 'This year' }
                ] }
              ], Object.assign({}, settings, { theme: theme }))}
              <div class="flex gap-8 mt-8" style="flex-wrap:wrap">
                <button class="btn btn-primary" type="button" data-install-app id="install-app"><i data-lucide="download"></i> Install app</button>
                <button class="btn btn-outline" type="button" id="device-storage-refresh"><i data-lucide="refresh-cw"></i> Refresh storage</button>
              </div>
              <p class="hint mt-12" style="display:block">Installing on Windows or Android makes Ocson Store available offline from the Start menu or home screen. Installation requires HTTPS (GitHub Pages provides this).</p>`
            )}
          </section>

          <section class="settings-section ${state.section === 'security' ? 'active' : ''}" data-panel="security">
            ${panel('Security & session', 'Protect your account, lock the screen and review account information.',
              `<div class="setting-row">
                <div class="sr-text"><strong>Signed-in account</strong><small>${Utils.escapeHTML((Auth.user()?.name || '') + ' · ' + (Auth.ROLE_LABELS[Auth.user()?.role] || ''))}</small></div>
                <span class="badge green">Active session</span>
              </div>
              <div class="setting-row">
                <div class="sr-text"><strong>Session expiry</strong><small>Sessions expire automatically after 12 hours of inactivity.</small></div>
                <span class="badge grey">${Utils.formatDateTime(Auth.current()?.expiresAt)}</span>
              </div>
              <div class="setting-row">
                <div class="sr-text"><strong>Password</strong><small>Passwords are stored as salted PBKDF2 hashes, never in plain text.</small></div>
                <button class="btn btn-outline" type="button" id="security-password"><i data-lucide="key-round"></i> Change password</button>
              </div>
              <div class="setting-row">
                <div class="sr-text"><strong>Lock screen</strong><small>Keep the app open but require your password to continue.</small></div>
                <button class="btn btn-outline" type="button" id="security-lock"><i data-lucide="lock"></i> Lock now</button>
              </div>
              <div class="setting-row">
                <div class="sr-text"><strong>Sign out</strong><small>Your local data stays on this device; queued work remains safe.</small></div>
                <button class="btn btn-danger-outline" type="button" id="security-signout"><i data-lucide="log-out"></i> Sign out</button>
              </div>
              <div class="callout info mt-16"><i data-lucide="database"></i><span>Need to back up, restore or clear local data? Use the <a href="#/database">Database module</a>.</span></div>`
            )}
          </section>

          <div class="flex gap-8 mt-16" style="justify-content:flex-end;flex-wrap:wrap">
            <button class="btn btn-ghost" type="button" id="settings-reset">Discard changes</button>
            <button class="btn btn-primary" type="submit" id="settings-save-bottom"><i data-lucide="save"></i> Save all settings</button>
          </div>
        </form>
      </div>`;

    Utils.icons(view);
    bind(view, settings);
  }

  function panel(title, subtitle, body) {
    return `<div class="settings-panel">
      <div class="settings-panel-head"><h3>${Utils.escapeHTML(title)}</h3><p>${Utils.escapeHTML(subtitle)}</p></div>
      <div class="settings-panel-body">${body}</div>
    </div>`;
  }

  function logoEditor(settings) {
    return `<div class="form-section"><h4>Business logo</h4>
      <div class="image-drop">
        <div class="img-preview" id="settings-logo-preview">${state.logo ? `<img src="${Utils.escapeHTML(state.logo)}" alt="Business logo" />` : '<i data-lucide="image"></i>'}</div>
        <div style="flex:1;min-width:0">
          <strong class="small">Logo used on receipts and exports</strong>
          <p class="hint" style="margin:2px 0 8px">PNG or JPG. Images are compressed for offline storage.</p>
          <div class="flex gap-8" style="flex-wrap:wrap">
            <button class="btn btn-outline btn-sm" type="button" id="settings-logo-upload"><i data-lucide="upload"></i> Upload logo</button>
            <button class="btn btn-ghost btn-sm" type="button" id="settings-logo-remove"><i data-lucide="trash-2"></i> Remove</button>
          </div>
        </div>
      </div>
      <input type="file" id="settings-logo-file" accept="image/*" hidden />
      <p class="hint mt-8">Current: ${settings.logo ? 'custom logo uploaded' : 'no logo uploaded'}.</p>
    </div>`;
  }

  function bind(view, settings) {
    document.querySelectorAll('#settings-nav button').forEach(btn => {
      btn.addEventListener('click', () => {
        state.section = btn.dataset.section;
        document.querySelectorAll('#settings-nav button').forEach(b => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.settings-section').forEach(panelEl => {
          panelEl.classList.toggle('active', panelEl.dataset.panel === state.section);
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    document.getElementById('settings-refresh')?.addEventListener('click', () => App.router());
    document.getElementById('settings-reset')?.addEventListener('click', () => {
      Utils.confirmAction({
        title: 'Discard unsaved changes?',
        message: 'The form will reload with the settings currently saved on this device.',
        confirmText: 'Discard changes',
        danger: true
      }).then(ok => { if (ok) App.router(); });
    });

    document.getElementById('settings-form')?.addEventListener('submit', async e => {
      e.preventDefault();
      await saveSettings(e.target);
    });

    bindLogoEditor();

    document.getElementById('test-connection')?.addEventListener('click', e => testConnection(e.currentTarget));
    document.getElementById('cloud-download')?.addEventListener('click', pullLatest);

    document.getElementById('enable-browser-notifications')?.addEventListener('click', requestBrowserNotifications);
    document.getElementById('test-notification')?.addEventListener('click', sendTestNotification);

    document.getElementById('install-app')?.addEventListener('click', () => Offline.promptInstall());
    document.getElementById('device-storage-refresh')?.addEventListener('click', () => {
      Offline.storageInfo().then(info => {
        Utils.toast('info', 'Storage refreshed', `${Utils.formatBytes(info.usage)} used of ${Utils.formatBytes(info.quota)}.`);
      });
    });

    document.getElementById('security-password')?.addEventListener('click', () => App.promptPasswordChange());
    document.getElementById('security-lock')?.addEventListener('click', () => {
      Auth.lock();
      location.hash = '#/dashboard';
      App.router();
    });
    document.getElementById('security-signout')?.addEventListener('click', () => App.logout());
  }

  function bindLogoEditor() {
    const fileInput = document.getElementById('settings-logo-file');
    document.getElementById('settings-logo-upload')?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        Utils.toast('warn', 'Invalid file', 'Choose a PNG or JPG image.');
        return;
      }
      try {
        state.logo = await Utils.compressImage(file, 320, 0.85);
        const preview = document.getElementById('settings-logo-preview');
        if (preview) {
          preview.innerHTML = `<img src="${Utils.escapeHTML(state.logo)}" alt="Business logo" />`;
          Utils.icons(preview);
        }
        Utils.toast('success', 'Logo ready', 'Save settings to apply the logo on receipts and exports.');
      } catch (err) {
        Utils.toast('error', 'Could not read image', err.message || String(err));
      } finally {
        fileInput.value = '';
      }
    });
    document.getElementById('settings-logo-remove')?.addEventListener('click', () => {
      state.logo = '';
      const preview = document.getElementById('settings-logo-preview');
      if (preview) preview.innerHTML = '<i data-lucide="image"></i>';
      Utils.icons(preview);
      Utils.toast('info', 'Logo removed', 'Save settings to persist this change.');
    });
  }

  async function saveSettings(form) {
    const data = Utils.formToObject(form);
    const btn = document.getElementById('settings-save-bottom');
    if (btn) UI.setButtonLoading(btn, true, 'Saving…');
    try {
      const businessName = String(data.businessName || '').trim();
      if (!businessName) throw new Error('Business name is required.');
      if (data.email && !Utils.isEmail(data.email)) throw new Error('Enter a valid business email address.');
      const apiUrl = String(data.apiUrl || '').trim();
      if (apiUrl && !/^https?:\/\//i.test(apiUrl)) throw new Error('The Apps Script URL must start with https://');

      const values = {
        businessName,
        legalName: String(data.legalName || '').trim(),
        phone: String(data.phone || '').trim(),
        email: String(data.email || '').trim(),
        address: String(data.address || '').trim(),
        taxNumber: String(data.taxNumber || '').trim(),
        dateFormat: data.dateFormat || 'DD/MM/YYYY',
        currency: data.currency || 'UGX',
        timezone: data.timezone || 'Africa/Kampala',
        logo: state.logo || '',
        receiptPrefix: String(data.receiptPrefix || 'OCS').trim().toUpperCase().slice(0, 8) || 'OCS',
        receiptFooter: String(data.receiptFooter || '').trim(),
        defaultPaymentMethod: data.defaultPaymentMethod || 'Cash',
        taxEnabled: !!data.taxEnabled,
        taxInclusive: !!data.taxInclusive,
        taxRate: Math.max(0, Math.min(100, Number(data.taxRate) || 0)),
        allowPartialPayment: !!data.allowPartialPayment,
        discountPermission: data.discountPermission || 'manager',
        defaultMinStock: Math.max(0, Number(data.defaultMinStock) || 0),
        defaultMaxStock: Math.max(0, Number(data.defaultMaxStock) || 0),
        allowNegativeStock: !!data.allowNegativeStock,
        lowStockAlerts: !!data.lowStockAlerts,
        adjustmentPermission: data.adjustmentPermission || 'manager',
        notifyLowStock: !!data.notifyLowStock,
        notifyNewOrders: !!data.notifyNewOrders,
        notifySyncFailures: !!data.notifySyncFailures,
        requireDeviceApproval: !!data.requireDeviceApproval,
        apiUrl,
        syncIntervalSeconds: Math.max(20, Number(data.syncIntervalSeconds) || 60),
        autoSync: !!data.autoSync,
        theme: data.theme === 'dark' ? 'dark' : 'light',
        defaultDashboardRange: data.defaultDashboardRange || '30d'
      };

      await DB.setSettingsObject(values);
      API.setUrl(apiUrl);
      API.setMode(data.apiMode || 'jsonp');
      await App.refreshSettings();
      App.applyTheme(values.theme, true);
      Sync.updateConnection();
      Sync.startTimer(values.syncIntervalSeconds * 1000);
      App.refreshSyncBadges();

      Utils.toast('success', 'Settings saved', `${businessName} settings are active on this device and queued for cloud sync.`);
      if (apiUrl && !sessionIsCloud()) {
        Utils.toast('warn', 'Sign in again for cloud sync',
          'The cloud URL is saved, but this device still has a local session. Sign out and sign in again to create a secure Google Sheets session before synchronising.');
      }
      document.title = businessName + ' · Ocson Store Inc';
      App.router();
    } catch (err) {
      Utils.toast('error', 'Could not save settings', err.message || String(err));
    } finally {
      if (btn) UI.setButtonLoading(btn, false);
    }
  }

  async function testConnection(btn) {
    const urlInput = document.querySelector('#settings-form [name="apiUrl"]');
    const modeInput = document.querySelector('#settings-form [name="apiMode"]');
    const url = String(urlInput?.value || '').trim();
    if (!url) {
      Utils.toast('warn', 'No URL', 'Paste your Google Apps Script Web App URL first.');
      return;
    }
    UI.setButtonLoading(btn, true, 'Testing…');
    API.setUrl(url);
    API.setMode(modeInput?.value || 'jsonp');
    try {
      const ping = await API.ping();
      let health = null;
      try { health = await API.health(); } catch (_) { /* optional */ }
      const title = document.getElementById('cloud-status-title');
      const text = document.getElementById('cloud-status-text');
      if (title) title.textContent = 'Backend connected';
      if (text) {
        text.textContent = health && health.records
          ? `Cloud database reachable — ${Utils.num(health.records)} record(s) reported by the server.`
          : `Web App responded${ping && ping.version ? ' (version ' + ping.version + ')' : ''}.`;
      }
      Utils.toast('success', 'Connection successful', health && health.records ? `${Utils.num(health.records)} backend records available.` : 'The Apps Script backend responded.');
      if (!sessionIsCloud()) {
        const last = window.Auth && typeof Auth.lastCloudAuthError === 'function' ? Auth.lastCloudAuthError() : null;
        Utils.toast('warn', 'Backend reachable — sign in again',
          'The Web App responded, but this device has a local session. Sign out and sign in again before synchronising.' +
          (last ? ' Last sign-in error: ' + last.message : ''));
      }
      Sync.updateConnection();
    } catch (err) {
      const title = document.getElementById('cloud-status-title');
      const text = document.getElementById('cloud-status-text');
      if (title) title.textContent = 'Connection failed';
      if (text) text.textContent = err.message || String(err);
      Utils.toast('error', 'Connection failed', (err.message || String(err)) + ' Check the deployment URL and that access is set to “Anyone”.');
    } finally {
      UI.setButtonLoading(btn, false);
    }
  }

  async function pullLatest() {
    if (!API.isConfigured()) {
      Utils.toast('info', 'Local mode', 'Add a cloud backend URL before pulling remote changes.');
      return;
    }
    const ok = await Utils.confirmAction({
      title: 'Pull latest cloud data?',
      message: 'Remote records will be merged into this device. Local unsynced changes are never overwritten; conflicting records are flagged.',
      confirmText: 'Pull latest', icon: 'cloud-download'
    });
    if (!ok) return;
    try {
      const imported = await Sync.downloadLatest();
      Utils.toast('success', 'Cloud data pulled', `${Utils.num(imported)} record(s) imported.`);
      App.router();
    } catch (err) {
      Utils.toast('error', 'Pull failed', err.message || String(err));
    }
  }

  async function requestBrowserNotifications() {
    if (!('Notification' in window)) {
      Utils.toast('warn', 'Not supported', 'This browser does not support desktop notifications.');
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
      Utils.toast('success', 'Notifications enabled', 'Browser alerts are now allowed on this device.');
    } else {
      Utils.toast('warn', 'Permission not granted', 'You can enable notifications from your browser site settings.');
    }
  }

  async function sendTestNotification() {
    await DB.notify({
      type: 'test', title: 'Test notification', severity: 'info',
      message: 'Notifications are working. Operational alerts will appear here and in the notification centre.'
    });
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification('Ocson Store Inc', { body: 'Test notification — your store alerts are working.', tag: 'ocson-test' });
      } catch (_) { /* mobile browsers may block constructor */ }
    }
    App.refreshSyncBadges();
    Utils.toast('success', 'Test notification created', 'Open Notifications to view it.');
  }

  window.Modules.settings = {
    title: 'Settings',
    subtitle: 'Business profile, operations, cloud sync and security',
    render
  };
})();
