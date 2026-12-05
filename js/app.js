/* ==========================================================================
   Ocson Store Inc — Application shell, router and global behaviour
   ========================================================================== */
(function () {
  'use strict';

  window.Modules = window.Modules || {};

  const ROUTE_PERMISSIONS = {
    dashboard: 'dashboard.view',
    products: 'products.view',
    inventory: 'inventory.view',
    sales: 'sales.view',
    orders: 'orders.view',
    purchases: 'purchases.view',
    customers: 'customers.view',
    suppliers: 'suppliers.view',
    expenses: 'expenses.view',
    reports: 'reports.view',
    users: 'users.manage',
    notifications: 'notifications.view',
    database: 'database.view',
    settings: 'settings.view'
  };

  const App = {
    settings: {},
    charts: [],
    currentRoute: null,
    lastRoute: 'dashboard',
    initialized: false,
    booted: false
  };

  /* ------------------------------------------------------------- Utilities */
  function byId(id) { return document.getElementById(id); }

  function routeInfo() {
    const raw = location.hash.replace(/^#\/?/, '') || 'dashboard';
    const [name, queryString] = raw.split('?');
    const params = {};
    new URLSearchParams(queryString || '').forEach((v, k) => { params[k] = v; });
    return { name: name || 'dashboard', params };
  }

  function applyTheme(theme, persist) {
    const value = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', value);
    const icon = byId('theme-toggle')?.querySelector('svg, i');
    if (icon) {
      icon.setAttribute('data-lucide', value === 'dark' ? 'sun' : 'moon');
      Utils.icons();
    }
    if (persist) {
      localStorage.setItem('ocson_theme', value);
      if (App.settings) App.settings.theme = value;
      if (window.DB && Auth.isAuthenticated()) DB.setSetting('theme', value, { sync: false }).catch(() => {});
    }
  }

  function initialTheme() {
    return localStorage.getItem('ocson_theme') ||
      (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  }

  function setPageHeading(title, subtitle) {
    const h = byId('page-title');
    const p = byId('page-subtitle');
    if (h) h.textContent = title;
    if (p) p.textContent = subtitle || '';
    document.title = title + ' · Ocson Store Inc';
  }

  function showLogin() {
    byId('app-shell').classList.add('hidden');
    byId('login-screen').classList.remove('hidden');
    byId('boot-loader').classList.add('done');
    updateLoginConnection();
    const identifier = localStorage.getItem('ocson_last_identifier') || 'admin@ocson.local';
    const input = byId('login-identifier');
    if (input && !input.value) input.value = identifier;
    setTimeout(() => byId('login-password')?.focus(), 100);
  }

  function updateLoginConnection() {
    const dot = byId('login-connection');
    const text = byId('login-connection-text');
    if (!dot) return;
    const online = navigator.onLine !== false;
    dot.className = 'dot ' + (online ? 'online' : 'offline');
    text.textContent = API.isConfigured()
      ? (online ? 'Cloud backend configured — online' : 'Offline — local database active')
      : 'Local mode — connect Google Sheets in Settings';
  }

  function showShell() {
    byId('login-screen').classList.add('hidden');
    byId('app-shell').classList.remove('hidden');
    byId('boot-loader').classList.add('done');
  }

  function updateUserChrome() {
    const u = Auth.user();
    if (!u) return;
    byId('user-name').textContent = u.name || 'User';
    byId('user-role').textContent = Auth.ROLE_LABELS[u.role] || u.role;
    byId('user-email').textContent = u.email || '';
    byId('user-avatar').textContent = Utils.initials(u.name);
    DB.getDeviceMeta().then(meta => {
      byId('device-label').textContent = meta.deviceName || DeviceFrame();
    }).catch(() => {});
  }

  function DeviceFrame() { return 'This device'; }

  function filterNavigation() {
    document.querySelectorAll('.nav-item[data-route]').forEach(link => {
      const route = link.dataset.route;
      const permission = ROUTE_PERMISSIONS[route];
      const allowed = !permission || Auth.can(permission);
      link.classList.toggle('hidden', !allowed);
    });
    document.querySelectorAll('.nav-group').forEach(group => {
      const visible = group.querySelectorAll('.nav-item:not(.hidden)').length;
      group.classList.toggle('hidden', visible === 0);
    });
  }

  async function refreshSyncBadges() {
    try {
      const stats = await Sync.queueStats();
      const setBadge = (key, value, hideZero) => {
        document.querySelectorAll(`[data-badge="${key}"]`).forEach(el => {
          if (!value) { el.textContent = ''; return; }
          el.textContent = value;
          el.classList.toggle('hidden', !!(hideZero && !value));
        });
      };
      setBadge('sync', (stats.pending + stats.failed + stats.conflicts) || '');
      const low = await DB.db.products.filter(p => !p.deleted && Number(p.stock) <= Number(p.minStock || 0)).count();
      setBadge('lowstock', low || '');
      const orders = await DB.db.orders.filter(o => ['pending', 'confirmed', 'processing', 'ready_for_collection'].includes(o.status)).count();
      setBadge('orders', orders || '');
      const unread = await DB.db.notifications.filter(n => !n.read).count();
      setBadge('notifications', unread || '');
      const indicator = byId('notif-indicator');
      if (indicator) indicator.classList.toggle('hidden', !unread);
      const last = byId('sidebar-last-sync');
      if (last) {
        const meta = await DB.getDeviceMeta();
        last.textContent = meta.lastSyncAt ? 'Synced ' + Utils.relativeTime(meta.lastSyncAt) : 'Never synchronised';
      }
    } catch (err) { console.warn('Badge refresh failed', err); }
  }

  function destroyCharts() {
    (App.charts || []).forEach(chart => {
      try { chart.destroy(); } catch (_) { /* noop */ }
    });
    App.charts = [];
    if (window.Chart) {
      try { Chart.helpers && Chart.helpers.each && Chart.helpers.each(Chart.instances, c => c.destroy()); } catch (_) { /* noop */ }
    }
  }

  function registerChart(chart) {
    if (chart) App.charts.push(chart);
    return chart;
  }

  /* ---------------------------------------------------------------- Router */
  async function router() {
    if (!App.booted) return;
    const { name, params } = routeInfo();
    const route = name || 'dashboard';

    if (route === 'login') {
      if (Auth.isAuthenticated()) { location.hash = '#/dashboard'; return; }
      showLogin();
      return;
    }

    if (!Auth.isAuthenticated()) {
      showLogin();
      return;
    }

    if (Auth.isLocked()) {
      showLockScreen();
      return;
    }

    const session = Auth.restoreSession();
    if (!session) { showLogin(); return; }

    if (!App.settings.businessName) await refreshSettings();

    const permission = ROUTE_PERMISSIONS[route];
    if (permission && !Auth.can(permission)) {
      Utils.toast('error', 'Access denied', 'You do not have permission to open that module.');
      location.hash = '#/dashboard';
      return;
    }

    const module = Modules[route];
    if (!module) {
      location.hash = '#/dashboard';
      return;
    }

    showShell();
    filterNavigation();
    updateUserChrome();
    setActiveNav(route);
    App.lastRoute = route;
    App.currentRoute = route;

    document.querySelectorAll('.dropdown').forEach(d => d.classList.add('hidden'));
    byId('user-menu-btn')?.setAttribute('aria-expanded', 'false');

    // Clear previous view and charts
    destroyCharts();
    const view = byId('view');
    view.innerHTML = `<div class="page-loading"><span class="spinner lg"></span> Loading ${Utils.escapeHTML(module.title || route)}…</div>`;
    setPageHeading(module.title || 'Dashboard', module.subtitle || '');

    try {
      await module.render(view, params);
      Utils.icons(view);
    } catch (err) {
      console.error('Module render failed:', route, err);
      view.innerHTML = `<div class="panel panel-pad">
        <div class="empty-state">
          <div class="empty-icon"><i data-lucide="alert-triangle"></i></div>
          <h3>Could not load this module</h3>
          <p>${Utils.escapeHTML(err.message || String(err))}</p>
          <button class="btn btn-primary" onclick="location.reload()"><i data-lucide="refresh-cw"></i> Reload application</button>
        </div>
      </div>`;
      Utils.icons(view);
    }
    refreshSyncBadges();
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  }

  function setActiveNav(route) {
    document.querySelectorAll('.nav-item').forEach(link => {
      link.classList.toggle('active', link.dataset.route === route);
    });
    document.body.classList.remove('sidebar-open');
  }

  /* ------------------------------------------------------------ Lock screen */
  function showLockScreen() {
    showShell();
    const view = byId('view');
    setPageHeading('Screen locked', 'Enter your password to continue');
    view.innerHTML = `
      <div class="panel" style="max-width:430px;margin:8vh auto 0">
        <div class="panel-body text-center">
          <div class="avatar" style="width:58px;height:58px;border-radius:16px;font-size:1.3rem;margin:6px auto 12px">${Utils.escapeHTML(Utils.initials(Auth.user()?.name))}</div>
          <h2 style="font-size:1.1rem">Welcome back, ${Utils.escapeHTML((Auth.user()?.name || '').split(' ')[0])}</h2>
          <p class="muted small">This session was locked to protect business data.</p>
          <form id="unlock-form" style="margin-top:16px;text-align:left">
            <label class="field"><span>Password</span><input type="password" name="password" autocomplete="current-password" required /></label>
            <button class="btn btn-primary btn-block" type="submit"><i data-lucide="unlock"></i> Unlock</button>
            <button class="btn btn-ghost btn-block mt-8" type="button" id="lock-signout">Sign out instead</button>
          </form>
        </div>
      </div>`;
    Utils.icons(view);
    byId('unlock-form').addEventListener('submit', async e => {
      e.preventDefault();
      const password = e.target.password.value;
      const valid = await Auth.verifyCurrentPassword(password);
      if (!valid) { Utils.toast('error', 'Incorrect password', 'Please try again.'); return; }
      Auth.unlock();
      location.hash = '#/' + (App.lastRoute || 'dashboard');
    });
    byId('lock-signout').addEventListener('click', () => App.logout());
    setTimeout(() => view.querySelector('input[name="password"]')?.focus(), 80);
  }

  /* ------------------------------------------------------------- After login */
  async function afterLogin(result) {
    await refreshSettings();
    showShell();
    updateUserChrome();
    filterNavigation();
    Sync.init();
    Sync.updateConnection();
    if (result && result.backendError) {
      const detail = result.backendError.message || 'The cloud backend could not be reached.';
      Utils.toast('warn', 'Local sign-in only',
        detail + ' You are working from this device; sign out and sign in again after fixing the cloud connection to enable sync.');
    }
    const target = App.lastRoute && Modules[App.lastRoute] ? App.lastRoute : 'dashboard';
    if (!location.hash || location.hash === '#/login') location.hash = '#/' + target;
    else router();
    if (result && result.user && result.user.mustChangePassword) {
      setTimeout(() => promptPasswordChange(), 900);
    }
    setTimeout(() => Sync.autoSync('login'), 1200);
  }

  async function refreshSettings() {
    App.settings = await DB.getSettings();
    App.currency = App.settings.currency || 'UGX';
    applyTheme(localStorage.getItem('ocson_theme') || App.settings.theme || 'light');
    const brandText = App.settings.businessName || 'Ocson Store Inc';
    const meta = document.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute('content', brandText + ' — retail management system');
    return App.settings;
  }

  function promptPasswordChange() {
    Utils.modal({
      title: 'Update your password',
      subtitle: 'Protect your store with a password only you know.',
      body: `
        <div class="callout info mb-16"><i data-lucide="shield-check"></i><span>You are using a default or temporary password. Changing it now is strongly recommended.</span></div>
        <form id="password-form">
          <label class="field"><span>Current password</span><input type="password" name="current" autocomplete="current-password" required /></label>
          <label class="field"><span>New password</span><input type="password" name="next" autocomplete="new-password" minlength="8" required /><span class="hint">At least 8 characters. Use a mix of letters, numbers and symbols.</span></label>
          <label class="field"><span>Confirm new password</span><input type="password" name="confirm" autocomplete="new-password" minlength="8" required /></label>
          <p class="error-text hidden" id="password-error"></p>
        </form>`,
      footer: `<button class="btn btn-ghost" data-modal-close>Remind me later</button><button class="btn btn-primary" id="save-password"><i data-lucide="key-round"></i> Update password</button>`,
      closeOnBackdrop: false,
      onMount(el, close) {
        el.querySelector('#save-password').addEventListener('click', async () => {
          const form = el.querySelector('#password-form');
          const errEl = el.querySelector('#password-error');
          errEl.classList.add('hidden');
          const data = Utils.formToObject(form);
          if (!data.current || !data.next) { errEl.textContent = 'All fields are required.'; errEl.classList.remove('hidden'); return; }
          if (data.next !== data.confirm) { errEl.textContent = 'New passwords do not match.'; errEl.classList.remove('hidden'); return; }
          if (data.next.length < 8) { errEl.textContent = 'New password must be at least 8 characters.'; errEl.classList.remove('hidden'); return; }
          const btn = el.querySelector('#save-password');
          btn.disabled = true;
          try {
            await Auth.changePassword(data.current, data.next);
            Utils.toast('success', 'Password updated', 'Your new password is active on this device.');
            close();
          } catch (err) {
            errEl.textContent = err.message;
            errEl.classList.remove('hidden');
          } finally { btn.disabled = false; }
        });
      }
    });
  }

  /* ---------------------------------------------------------- Global search */
  async function globalSearch(term) {
    const resultsEl = byId('global-search-results');
    if (!resultsEl) return;
    const q = term.trim();
    if (q.length < 2) { resultsEl.classList.add('hidden'); resultsEl.innerHTML = ''; return; }
    const lower = q.toLowerCase();
    const [products, customers, sales, suppliers, orders] = await Promise.all([
      DB.db.products.filter(p => !p.deleted && (String(p.name).toLowerCase().includes(lower) || String(p.sku || '').toLowerCase().includes(lower) || String(p.barcode || '').includes(q))).limit(5).toArray(),
      DB.db.customers.filter(c => !c.deleted && (String(c.name).toLowerCase().includes(lower) || String(c.phone || '').includes(q))).limit(3).toArray(),
      DB.db.sales.filter(s => String(s.receiptNo || '').toLowerCase().includes(lower)).reverse().limit(3).toArray(),
      DB.db.suppliers.filter(s => !s.deleted && String(s.name).toLowerCase().includes(lower)).limit(2).toArray(),
      DB.db.orders.filter(o => String(o.orderNo || '').toLowerCase().includes(lower)).reverse().limit(2).toArray()
    ]);
    const groups = [
      { label: 'Products', route: 'products', icon: 'package', items: products.map(p => ({ id: p.id, title: p.name, sub: `${p.sku || 'No SKU'} · Stock ${p.stock}`, query: p.name })) },
      { label: 'Customers', route: 'customers', icon: 'user', items: customers.map(c => ({ id: c.id, title: c.name, sub: c.phone || 'No phone', query: c.name })) },
      { label: 'Sales', route: 'sales', icon: 'receipt', items: sales.map(s => ({ id: s.id, title: s.receiptNo, sub: `${s.customerName} · ${Utils.money(s.total)}`, query: s.receiptNo })) },
      { label: 'Orders', route: 'orders', icon: 'clipboard-list', items: orders.map(o => ({ id: o.id, title: o.orderNo, sub: `${o.customerName} · ${o.status}`, query: o.orderNo })) },
      { label: 'Suppliers', route: 'suppliers', icon: 'truck', items: suppliers.map(s => ({ id: s.id, title: s.name, sub: s.phone || '', query: s.name })) }
    ].filter(group => group.items.length);

    if (!groups.length) {
      resultsEl.innerHTML = `<div class="search-empty">No matches for “${Utils.escapeHTML(q)}”. Try a product name, SKU, receipt or customer.</div>`;
      resultsEl.classList.remove('hidden');
      return;
    }
    resultsEl.innerHTML = groups.map(group => `
      <div class="search-group-label">${group.label}</div>
      ${group.items.map(item => `
        <button class="search-result" data-route="${group.route}" data-query="${Utils.escapeHTML(item.query)}">
          <span class="sr-icon"><i data-lucide="${group.icon}"></i></span>
          <span class="sr-text"><strong>${Utils.escapeHTML(item.title)}</strong><small>${Utils.escapeHTML(item.sub)}</small></span>
        </button>`).join('')}
    `).join('');
    resultsEl.classList.remove('hidden');
    Utils.icons(resultsEl);
    resultsEl.querySelectorAll('.search-result').forEach(btn => {
      btn.addEventListener('click', () => {
        const route = btn.dataset.route;
        const query = btn.dataset.query;
        resultsEl.classList.add('hidden');
        byId('global-search').value = '';
        location.hash = `#/${route}?q=${encodeURIComponent(query)}`;
      });
    });
  }

  /* --------------------------------------------------------------- Bindings */
  function bindShell() {
    byId('theme-toggle')?.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      applyTheme(current === 'dark' ? 'light' : 'dark', true);
    });

    byId('sidebar-collapse')?.addEventListener('click', () => {
      document.body.classList.toggle('sidebar-collapsed');
      localStorage.setItem('ocson_sidebar_collapsed', document.body.classList.contains('sidebar-collapsed') ? '1' : '0');
      setTimeout(() => window.dispatchEvent(new Event('resize')), 220);
    });

    byId('mobile-menu-btn')?.addEventListener('click', () => document.body.classList.add('sidebar-open'));
    byId('sidebar-scrim')?.addEventListener('click', () => document.body.classList.remove('sidebar-open'));

    document.querySelectorAll('.nav-item').forEach(link => {
      link.addEventListener('click', () => document.body.classList.remove('sidebar-open'));
    });

    byId('user-menu-btn')?.addEventListener('click', e => {
      e.stopPropagation();
      const menu = byId('user-dropdown');
      const open = menu.classList.contains('hidden');
      menu.classList.toggle('hidden', !open);
      byId('user-menu-btn').setAttribute('aria-expanded', String(open));
    });

    document.addEventListener('click', e => {
      if (!e.target.closest('.user-menu')) {
        byId('user-dropdown')?.classList.add('hidden');
        byId('user-menu-btn')?.setAttribute('aria-expanded', 'false');
      }
      if (!e.target.closest('#global-search-wrap')) byId('global-search-results')?.classList.add('hidden');
    });

    byId('user-dropdown')?.addEventListener('click', async e => {
      const btn = e.target.closest('[data-menu]');
      if (!btn) return;
      const action = btn.dataset.menu;
      byId('user-dropdown').classList.add('hidden');
      if (action === 'logout') return App.logout();
      if (action === 'lock') { Auth.lock(); location.hash = '#/locked'; return; }
      if (action === 'settings') { location.hash = '#/settings'; return; }
      if (action === 'profile') showProfile();
    });

    byId('notif-btn')?.addEventListener('click', () => { location.hash = '#/notifications'; });

    byId('sidebar-sync-btn')?.addEventListener('click', () => Sync.manualSync());

    const search = byId('global-search');
    const debounced = Utils.debounce(e => globalSearch(e.target.value), 240);
    search?.addEventListener('input', debounced);
    search?.addEventListener('focus', () => { if (search.value.length >= 2) globalSearch(search.value); });
    search?.addEventListener('keydown', e => {
      if (e.key === 'Escape') { search.blur(); byId('global-search-results').classList.add('hidden'); }
    });

    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const input = byId('global-search');
        if (input && input.offsetParent !== null) { input.focus(); input.select(); }
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        Sync.manualSync();
      }
      if (e.key === 'Escape') {
        document.body.classList.remove('sidebar-open');
        byId('global-search-results')?.classList.add('hidden');
      }
    });

    byId('offline-banner-close')?.addEventListener('click', () => byId('offline-banner').classList.add('hidden'));

    document.addEventListener('ocson:sync', () => refreshSyncBadges());
    document.addEventListener('ocson:data-changed', Utils.debounce(() => refreshSyncBadges(), 500));

    window.addEventListener('resize', () => {
      if (window.innerWidth > 1024) document.body.classList.remove('sidebar-open');
    });
  }

  function bindLogin() {
    const form = byId('login-form');
    byId('login-year').textContent = new Date().getFullYear();
    byId('toggle-password')?.addEventListener('click', () => {
      const input = byId('login-password');
      input.type = input.type === 'password' ? 'text' : 'password';
    });
    byId('forgot-password')?.addEventListener('click', () => {
      Utils.modal({
        title: 'Password assistance',
        body: `<p>Password resets are performed by an administrator on this device or through the cloud backend.</p>
               <div class="callout info"><i data-lucide="info"></i><span>If this is the default administrator account and you are locked out, an administrator can reset it from Google Sheets → Users (set <span class="mono">reset_requested = TRUE</span>) or restore a verified local backup.</span></div>
               <p class="mt-12 muted small">For security, passwords are never emailed or displayed.</p>`,
        footer: `<button class="btn btn-primary" data-modal-close>Understood</button>`
      });
    });

    form?.addEventListener('submit', async e => {
      e.preventDefault();
      const btn = byId('login-submit');
      const errEl = byId('login-error');
      const identifier = byId('login-identifier').value.trim();
      const password = byId('login-password').value;
      errEl.classList.add('hidden');
      if (!identifier || !password) {
        errEl.textContent = 'Enter your email/username and password.';
        errEl.classList.remove('hidden');
        return;
      }
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> Signing in…';
      try {
        const result = await Auth.login(identifier, password);
        byId('login-password').value = '';
        await afterLogin(result);
      } catch (err) {
        errEl.textContent = err.message || 'Sign-in failed.';
        errEl.classList.remove('hidden');
      } finally {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="log-in"></i> Sign in';
        Utils.icons(btn);
      }
    });

    window.addEventListener('online', updateLoginConnection);
    window.addEventListener('offline', updateLoginConnection);
  }

  function showProfile() {
    const u = Auth.user();
    if (!u) return;
    Utils.modal({
      title: 'My profile',
      subtitle: 'Account details for this device session.',
      body: `
        <div class="profile-head">
          <div class="avatar-lg">${Utils.escapeHTML(Utils.initials(u.name))}</div>
          <div><h3>${Utils.escapeHTML(u.name)}</h3><p>${Utils.escapeHTML(Auth.ROLE_LABELS[u.role] || u.role)}</p></div>
        </div>
        <dl class="detail-grid">
          <div class="detail-item"><div class="dt">Username</div><div class="dd">${Utils.escapeHTML(u.username || '—')}</div></div>
          <div class="detail-item"><div class="dt">Email</div><div class="dd">${Utils.escapeHTML(u.email || '—')}</div></div>
          <div class="detail-item"><div class="dt">Phone</div><div class="dd">${Utils.escapeHTML(u.phone || '—')}</div></div>
          <div class="detail-item"><div class="dt">Last sign-in</div><div class="dd">${Utils.formatDateTime(u.lastLoginAt)}</div></div>
          <div class="detail-item"><div class="dt">Session expires</div><div class="dd">${Utils.formatDateTime(Auth.current()?.expiresAt)}</div></div>
          <div class="detail-item"><div class="dt">Device ID</div><div class="dd mono tiny">${Utils.escapeHTML(DB.deviceId)}</div></div>
        </dl>`,
      footer: `<button class="btn btn-outline" data-modal-close>Close</button><button class="btn btn-primary" id="profile-password"><i data-lucide="key-round"></i> Change password</button>`,
      onMount(el, close) {
        el.querySelector('#profile-password').addEventListener('click', () => { close(); promptPasswordChange(); });
      }
    });
  }

  App.logout = async function () {
    const ok = await Utils.confirmAction({
      title: 'Sign out of Ocson Store?',
      message: 'Your local database remains on this device. Any pending transactions stay queued for synchronisation.',
      confirmText: 'Sign out',
      danger: true,
      icon: 'log-out'
    });
    if (!ok) return;
    await Auth.logout({ redirect: false });
    App.currentRoute = null;
    showLogin();
    byId('login-password').value = '';
  };

  /* ---------------------------------------------------------------- Startup */
  async function start() {
    applyTheme(initialTheme());
    bindLogin();
    bindShell();

    if (localStorage.getItem('ocson_sidebar_collapsed') === '1' && window.innerWidth > 1024) {
      document.body.classList.add('sidebar-collapsed');
    }

    try {
      await DB.ready;
      await Auth.ensureDefaultAdmin();
      Auth.restoreSession();
      App.settings = await DB.getSettings();
      App.currency = App.settings.currency || 'UGX';
      applyTheme(localStorage.getItem('ocson_theme') || App.settings.theme || 'light');

      Offline.init();
      App.booted = true;
      byId('boot-loader').classList.add('done');

      if (Auth.isAuthenticated() && !Auth.isLocked()) {
        showShell();
        updateUserChrome();
        filterNavigation();
        await Sync.init();
        router();
      } else if (Auth.isAuthenticated() && Auth.isLocked()) {
        showShell();
        showLockScreen();
        await Sync.init();
      } else {
        showLogin();
      }
      App.initialized = true;
      console.info(`Ocson Store Inc v${DB.APP_VERSION} ready · device ${DB.deviceId}`);
    } catch (err) {
      console.error('Application startup failed', err);
      byId('boot-loader').innerHTML = `<div class="boot-mark" style="background:#dc2626">!</div>
        <div class="boot-name">Could not start Ocson Store</div>
        <p style="max-width:480px;text-align:center;color:rgba(255,255,255,.7);font-size:.85rem">${Utils.escapeHTML(err.message || String(err))}</p>
        <button class="btn btn-primary" onclick="location.reload()">Retry</button>`;
    }
  }

  App.router = router;
  App.afterLogin = afterLogin;
  App.refreshSettings = refreshSettings;
  App.refreshSyncBadges = refreshSyncBadges;
  App.registerChart = registerChart;
  App.applyTheme = applyTheme;
  App.showLogin = showLogin;
  App.showProfile = showProfile;
  App.promptPasswordChange = promptPasswordChange;

  window.App = App;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
  window.addEventListener('hashchange', router);
})();
