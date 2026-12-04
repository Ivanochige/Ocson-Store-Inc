/* ==========================================================================
   Ocson Store Inc — Users, roles and audit trail
   Administrators manage staff accounts, roles, status and password resets.
   Passwords are hashed with PBKDF2; audit entries are read from local logs.
   ========================================================================== */
(function () {
  'use strict';

  const state = {
    tab: 'users', search: '', role: '', status: 'active', page: 1, perPage: 12,
    auditSearch: '', auditAction: '', auditPage: 1
  };
  let users = [];
  let logs = [];

  function ROLE_LABELS() { return Auth.ROLE_LABELS; }

  async function render(view) {
    if (!Auth.can('users.manage')) {
      view.innerHTML = UI.emptyPanel('lock', 'Access denied', 'Only administrators can manage users and roles.');
      return;
    }
    [users, logs] = await Promise.all([DB.db.users.toArray(), DB.db.audit_logs.toArray()]);
    users = users.filter(u => !u.deleted);

    view.innerHTML = `
      <div class="page-intro">
        <div class="section-head">
          <div><h2>Users &amp; access control</h2><p>Manage staff accounts, roles, sessions and the audit trail. Passwords are stored only as PBKDF2 hashes.</p></div>
          <div class="page-actions">
            <button class="btn btn-primary" id="new-user"><i data-lucide="user-plus"></i> New user</button>
          </div>
        </div>
      </div>
      <div class="kpi-grid" id="user-kpis"></div>
      <div class="tabs" id="user-tabs">
        <button data-tab="users" class="${state.tab === 'users' ? 'active' : ''}">Staff accounts</button>
        <button data-tab="roles" class="${state.tab === 'roles' ? 'active' : ''}">Roles &amp; permissions</button>
        <button data-tab="audit" class="${state.tab === 'audit' ? 'active' : ''}">Audit log</button>
      </div>
      <div id="user-tab-content"></div>`;

    Utils.icons(view);
    injectKpis();
    document.getElementById('new-user').addEventListener('click', () => openUserForm());
    document.querySelectorAll('#user-tabs button').forEach(btn => btn.addEventListener('click', () => {
      state.tab = btn.dataset.tab;
      document.querySelectorAll('#user-tabs button').forEach(b => b.classList.toggle('active', b === btn));
      renderTab();
    }));
    renderTab();
  }

  function injectKpis() {
    const el = document.getElementById('user-kpis');
    if (!el) return;
    const active = users.filter(u => u.status === 'active');
    const admins = users.filter(u => u.role === 'admin').length;
    const recent = logs.filter(l => l.action === 'login' && new Date(l.date).getTime() > Date.now() - 7 * 86400000).length;
    const failed = logs.filter(l => l.action === 'login_failed' && new Date(l.date).getTime() > Date.now() - 7 * 86400000).length;
    el.innerHTML = [
      UI.kpi({ label: 'Staff accounts', value: Utils.num(users.length), icon: 'users', meta: `${active.length} active` }),
      UI.kpi({ label: 'Administrators', value: Utils.num(admins), icon: 'shield-check', tone: 'purple', meta: 'Full system access' }),
      UI.kpi({ label: 'Sign-ins (7 days)', value: Utils.num(recent), icon: 'log-in', tone: 'navy', meta: 'Successful sessions' }),
      UI.kpi({ label: 'Failed sign-ins', value: Utils.num(failed), icon: 'shield-alert', tone: 'red', meta: 'Last 7 days' })
    ].join('');
    Utils.icons(el);
  }

  function renderTab() {
    const el = document.getElementById('user-tab-content');
    if (!el) return;
    if (state.tab === 'users') renderUsers(el);
    else if (state.tab === 'roles') renderRoles(el);
    else renderAudit(el);
  }

  function roleBadge(role) {
    const tone = { admin: 'purple', manager: 'blue', sales: 'green', storekeeper: 'cyan' }[role] || 'grey';
    return `<span class="badge ${tone}">${Utils.escapeHTML(ROLE_LABELS()[role] || role || '—')}</span>`;
  }

  function filteredUsers() {
    const q = state.search.trim().toLowerCase();
    return users.filter(u => {
      if (state.status === 'active' && u.status !== 'active') return false;
      if (state.status === 'inactive' && u.status !== 'inactive') return false;
      if (state.role && u.role !== state.role) return false;
      if (q && ![u.name, u.email, u.username, u.phone].join(' ').toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function renderUsers(el) {
    el.innerHTML = `${UI.searchToolbar({
      placeholder: 'Search name, email, username…',
      filters: [
        { id: 'user-role', label: 'Role', placeholder: 'All roles', options: Object.entries(ROLE_LABELS()).map(([value, label]) => ({ value, label })) },
        { id: 'user-status', label: 'Status', placeholder: 'Active users', options: [
          { value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'all', label: 'All users' }
        ] }
      ],
      right: `<button class="btn btn-outline" id="user-export"><i data-lucide="file-down"></i> Export</button>`
    })}
    <div class="panel"><div id="user-table"></div><div id="user-pager"></div></div>`;

    document.getElementById('search-input').value = state.search;
    document.getElementById('user-status').value = state.status;
    document.getElementById('user-export').addEventListener('click', exportUsers);
    document.getElementById('user-role').addEventListener('change', e => { state.role = e.target.value; state.page = 1; refreshUsers(); });
    document.getElementById('user-status').addEventListener('change', e => { state.status = e.target.value; state.page = 1; refreshUsers(); });
    UI.searchBind(document.getElementById('search-input'), v => { state.search = v; state.page = 1; refreshUsers(); });
    refreshUsers();
  }

  function refreshUsers() {
    const rows = filteredUsers().sort((a, b) => {
      const rank = { admin: 0, manager: 1, sales: 2, storekeeper: 3 };
      return (rank[a.role] ?? 9) - (rank[b.role] ?? 9) || a.name.localeCompare(b.name);
    });
    const page = Utils.paginate(rows, state.page, state.perPage);
    state.page = page.page;
    const tableEl = document.getElementById('user-table');
    tableEl.innerHTML = UI.table({
      columns: [
        { key: 'name', label: 'Staff member', render: u => `<div class="cell-main">${UI.avatar(u.name)}<div><strong>${Utils.escapeHTML(u.name)}</strong><small>${Utils.escapeHTML(u.email || '')}</small></div></div>` },
        { key: 'username', label: 'Username', render: u => `<span class="mono small">${Utils.escapeHTML(u.username || '—')}</span>` },
        { key: 'role', label: 'Role', render: u => roleBadge(u.role) },
        { key: 'phone', label: 'Phone', render: u => Utils.escapeHTML(u.phone || '—') },
        { key: 'lastLoginAt', label: 'Last sign-in', render: u => u.lastLoginAt ? Utils.formatDateTime(u.lastLoginAt) : '<span class="muted">Never</span>' },
        { key: 'status', label: 'Status', render: u => Utils.statusBadge(u.status) },
        {
          key: 'actions', label: '', align: 'right', render: u => `<div class="row-actions">
            <button class="icon-btn sm" data-view="${u.id}" title="View account"><i data-lucide="eye"></i></button>
            <button class="icon-btn sm" data-edit="${u.id}" title="Edit account"><i data-lucide="pencil"></i></button>
            <button class="icon-btn sm" data-reset="${u.id}" title="Reset password"><i data-lucide="key-round"></i></button>
            ${u.id !== Auth.user()?.id ? `<button class="icon-btn sm ${u.status === 'active' ? 'danger' : ''}" data-toggle="${u.id}" title="${u.status === 'active' ? 'Deactivate' : 'Reactivate'}"><i data-lucide="${u.status === 'active' ? 'user-x' : 'user-check'}"></i></button>` : ''}
          </div>`
        }
      ],
      rows: page.items,
      emptyIcon: 'users', emptyTitle: 'No staff accounts found', emptyMessage: 'Add a staff account or adjust your filters.'
    });
    document.getElementById('user-pager').innerHTML = UI.pagination(page.total, page.page, state.perPage);
    Utils.icons(tableEl);
    Utils.icons(document.getElementById('user-pager'));
    tableEl.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => showUser(b.dataset.view)));
    tableEl.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openUserForm(users.find(u => u.id === b.dataset.edit))));
    tableEl.querySelectorAll('[data-reset]').forEach(b => b.addEventListener('click', () => resetPassword(b.dataset.reset)));
    tableEl.querySelectorAll('[data-toggle]').forEach(b => b.addEventListener('click', () => toggleUser(b.dataset.toggle)));
    UI.bindPagination(document.getElementById('user-pager'), p => { state.page = p; refreshUsers(); });
  }

  function openUserForm(user) {
    if (!Auth.require('users.manage')) return;
    const editing = !!user;
    UI.openForm({
      title: editing ? 'Edit staff account' : 'Create staff account',
      subtitle: editing ? `${user.name} · ${user.email}` : 'The user will be asked to change the temporary password after first sign-in.',
      fields: [
        { name: 'name', label: 'Full name', required: true, value: user?.name || '' },
        { name: 'email', label: 'Email', type: 'email', required: true, value: user?.email || '' },
        { name: 'username', label: 'Username', required: true, value: user?.username || '', hint: 'Used to sign in. Lowercase letters, numbers and dots.' },
        { name: 'phone', label: 'Telephone', type: 'tel', value: user?.phone || '' },
        { name: 'role', label: 'Role', type: 'select', required: true, options: Object.entries(ROLE_LABELS()).map(([value, label]) => ({ value, label })), value: user?.role || 'sales' },
        { name: 'status', label: 'Status', type: 'select', options: [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }], value: user?.status || 'active' },
        ...(!editing ? [
          { name: 'password', label: 'Temporary password', type: 'password', required: true, hint: 'At least 8 characters.' },
          { name: 'confirm', label: 'Confirm password', type: 'password', required: true }
        ] : [])
      ],
      submitText: editing ? 'Save changes' : 'Create account',
      async onSubmit(data) {
        if (!data.name.trim()) throw new Error('Name is required.');
        if (!Utils.isEmail(data.email)) throw new Error('Enter a valid email address.');
        if (!/^[a-z0-9._-]{3,}$/i.test(data.username)) throw new Error('Username must be at least 3 characters (letters, numbers, dot, dash or underscore).');
        if (!editing) {
          if (data.password !== data.confirm) throw new Error('Passwords do not match.');
          if (data.password.length < 8) throw new Error('Password must be at least 8 characters.');
          await Auth.createUser({
            name: data.name.trim(), email: data.email, username: data.username,
            phone: data.phone, role: data.role, password: data.password
          });
          Utils.toast('success', 'Account created', `${data.name} can now sign in.`);
        } else {
          if (user.id === Auth.user()?.id && data.role !== 'admin') {
            const admins = users.filter(u => u.role === 'admin' && u.status === 'active');
            if (admins.length <= 1) throw new Error('You are the only active administrator. Keep the admin role on this account.');
          }
          await Auth.updateUser(user.id, {
            name: data.name.trim(), email: data.email, username: data.username,
            phone: data.phone, role: data.role, status: data.status
          });
          Utils.toast('success', 'Account updated', data.name);
        }
        document.querySelector('.modal-backdrop')?.remove();
        document.body.style.overflow = '';
        App.router();
      }
    });
  }

  function showUser(userId) {
    const user = users.find(u => u.id === userId);
    if (!user) return;
    const activity = logs.filter(l => l.userId === userId).sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 15);
    UI.detailModal(user.name, `${ROLE_LABELS()[user.role] || user.role} · ${user.email}`,
      `<div class="profile-head">
        <div class="avatar-lg">${Utils.escapeHTML(Utils.initials(user.name))}</div>
        <div><h3>${Utils.escapeHTML(user.name)}</h3><p>@${Utils.escapeHTML(user.username || '')}</p></div>
        <div style="margin-left:auto">${roleBadge(user.role)} ${Utils.statusBadge(user.status)}</div>
      </div>
      <dl class="detail-grid mb-16">
        <div class="detail-item"><div class="dt">Email</div><div class="dd">${Utils.escapeHTML(user.email || '—')}</div></div>
        <div class="detail-item"><div class="dt">Phone</div><div class="dd">${Utils.escapeHTML(user.phone || '—')}</div></div>
        <div class="detail-item"><div class="dt">Account created</div><div class="dd">${Utils.formatDateTime(user.createdAt)}</div></div>
        <div class="detail-item"><div class="dt">Last sign-in</div><div class="dd">${user.lastLoginAt ? Utils.formatDateTime(user.lastLoginAt) : 'Never'}</div></div>
        <div class="detail-item"><div class="dt">Password change required</div><div class="dd">${user.mustChangePassword ? 'Yes' : 'No'}</div></div>
        <div class="detail-item"><div class="dt">Device</div><div class="dd mono tiny">${Utils.escapeHTML(user.deviceId || '—')}</div></div>
      </dl>
      <h4 class="mb-8">Recent activity</h4>
      <div class="timeline">
        ${activity.length ? activity.map(l => `<div class="timeline-item ${l.action === 'login_failed' ? 'warn' : ''}"><div class="t-head"><strong>${Utils.escapeHTML(String(l.action).replace(/_/g, ' '))}</strong><span>${Utils.formatDateTime(l.date)}</span></div><p>${Utils.escapeHTML(l.details || '')}</p></div>`).join('') : '<p class="muted small">No activity recorded for this user.</p>'}
      </div>`,
      `<button class="btn btn-outline" id="user-activity-export"><i data-lucide="file-down"></i> Export activity</button>
       <button class="btn btn-primary" id="user-detail-edit"><i data-lucide="pencil"></i> Edit account</button>`, 'wide');

    setTimeout(() => {
      document.getElementById('user-detail-edit')?.addEventListener('click', () => {
        document.querySelector('.modal-backdrop')?.remove(); openUserForm(user);
      });
      document.getElementById('user-activity-export')?.addEventListener('click', () => {
        UI.exportRows('csv', {
          rows: activity, filename: `ocson-user-activity-${user.username || user.id}.csv`,
          columns: [
            { key: 'date', label: 'Date', value: l => Utils.formatDateTime(l.date) },
            { key: 'action', label: 'Action' }, { key: 'entity', label: 'Entity' },
            { key: 'entityId', label: 'Record' }, { key: 'details', label: 'Details' }
          ]
        });
      });
    }, 0);
  }

  function resetPassword(userId) {
    if (!Auth.require('users.manage')) return;
    const user = users.find(u => u.id === userId);
    if (!user) return;
    UI.openForm({
      title: 'Reset password',
      subtitle: `${user.name} · the user must change this password after signing in.`,
      fields: [
        { name: 'password', label: 'New temporary password', type: 'password', required: true, hint: 'At least 8 characters.' },
        { name: 'confirm', label: 'Confirm password', type: 'password', required: true }
      ],
      submitText: 'Reset password',
      async onSubmit(data) {
        if (data.password !== data.confirm) throw new Error('Passwords do not match.');
        if (data.password.length < 8) throw new Error('Password must be at least 8 characters.');
        await Auth.updateUser(userId, { password: data.password });
        Utils.toast('success', 'Password reset', `A temporary password is active for ${user.name}.`);
        document.querySelector('.modal-backdrop')?.remove();
        document.body.style.overflow = '';
      }
    });
  }

  async function toggleUser(userId) {
    if (!Auth.require('users.manage')) return;
    const user = users.find(u => u.id === userId);
    if (!user) return;
    if (user.id === Auth.user()?.id) { Utils.toast('warn', 'Not allowed', 'You cannot deactivate your own account.'); return; }
    if (user.role === 'admin' && user.status === 'active') {
      const admins = users.filter(u => u.role === 'admin' && u.status === 'active');
      if (admins.length <= 1) { Utils.toast('warn', 'Last administrator', 'Keep at least one active administrator.'); return; }
    }
    const activating = user.status !== 'active';
    const ok = await Utils.confirmAction({
      title: activating ? `Reactivate ${user.name}?` : `Deactivate ${user.name}?`,
      message: activating ? 'The account will be able to sign in again.' : 'The account will be blocked from signing in. Historical audit records are preserved.',
      confirmText: activating ? 'Reactivate' : 'Deactivate', danger: !activating, icon: activating ? 'user-check' : 'user-x'
    });
    if (!ok) return;
    await Auth.updateUser(userId, { status: activating ? 'active' : 'inactive' });
    Utils.toast('success', activating ? 'Account reactivated' : 'Account deactivated', user.name);
    App.router();
  }

  function exportUsers() {
    UI.exportRows('csv', {
      rows: filteredUsers(), filename: 'ocson-users-' + Utils.todayISO(),
      columns: [
        { key: 'name', label: 'Name' }, { key: 'username', label: 'Username' }, { key: 'email', label: 'Email' },
        { key: 'phone', label: 'Phone' }, { key: 'role', label: 'Role' }, { key: 'status', label: 'Status' },
        { key: 'lastLoginAt', label: 'Last Sign-in', value: u => u.lastLoginAt ? Utils.formatDateTime(u.lastLoginAt) : '' },
        { key: 'createdAt', label: 'Created', value: u => Utils.formatDateTime(u.createdAt) }
      ]
    });
  }

  /* ---------------------------------------------------------------- Roles */
  function renderRoles(el) {
    const perms = [...new Set(Object.values(Auth.ROLE_PERMISSIONS).flat().filter(p => p !== '*'))].sort();
    el.innerHTML = `
      <div class="callout info mb-16"><i data-lucide="shield-check"></i><span>Roles are enforced locally and re-validated by the Google Apps Script backend. Administrators always have full access.</span></div>
      <div class="panel"><div class="panel-head"><h3>Permission matrix</h3><span class="badge grey">${perms.length} permissions</span></div>
        <div class="table-wrap"><table class="data-table" style="min-width:720px"><thead><tr><th>Permission</th>
          ${Object.keys(Auth.ROLE_PERMISSIONS).map(role => `<th class="text-center">${Utils.escapeHTML(ROLE_LABELS()[role] || role)}</th>`).join('')}
        </tr></thead><tbody>
          ${perms.map(p => `<tr><td class="mono tiny">${Utils.escapeHTML(p)}</td>
            ${Object.keys(Auth.ROLE_PERMISSIONS).map(role => {
              const allowed = role === 'admin' || Auth.ROLE_PERMISSIONS[role].includes(p) || (p.endsWith('.view') && Auth.ROLE_PERMISSIONS[role].includes(p.replace('.view', '.manage')));
              return `<td class="text-center">${allowed ? '<i data-lucide="check" style="color:var(--green-600);width:15px;height:15px"></i>' : '<span class="muted">—</span>'}</td>`;
            }).join('')}
          </tr>`).join('')}
        </tbody></table></div>
      </div>
      <div class="panel mt-16"><div class="panel-head"><h3>Role summary</h3></div><div class="panel-body">
        <div class="mini-stats" style="grid-template-columns:repeat(4,minmax(0,1fr))">
          ${Object.keys(Auth.ROLE_PERMISSIONS).map(role => `<div class="mini-stat"><div class="label">${Utils.escapeHTML(ROLE_LABELS()[role] || role)}</div><div class="value">${Utils.num(users.filter(u => u.role === role).length)} user(s)</div><div class="tiny muted">${Auth.ROLE_PERMISSIONS[role][0] === '*' ? 'Full access' : Auth.ROLE_PERMISSIONS[role].length + ' permissions'}</div></div>`).join('')}
        </div>
      </div></div>`;
    Utils.icons(el);
  }

  /* ---------------------------------------------------------------- Audit */
  function renderAudit(el) {
    el.innerHTML = `${UI.searchToolbar({
      placeholder: 'Search user, action, record, details…',
      filters: [
        { id: 'audit-action', label: 'Action', placeholder: 'All actions', options: [
          { value: 'login', label: 'Sign-ins' }, { value: 'login_failed', label: 'Failed sign-ins' },
          { value: 'logout', label: 'Sign-outs' }, { value: 'sale', label: 'Sales' }, { value: 'purchase', label: 'Purchases' },
          { value: 'payment', label: 'Payments' }, { value: 'create', label: 'Creates' }, { value: 'update', label: 'Updates' },
          { value: 'delete', label: 'Deletes' }, { value: 'restore', label: 'Restores' }, { value: 'conflict', label: 'Sync conflicts' }
        ] }
      ],
      right: `<button class="btn btn-outline" id="audit-export"><i data-lucide="file-down"></i> Export log</button>`
    })}
    <div class="panel"><div id="audit-table"></div><div id="audit-pager"></div></div>`;

    document.getElementById('search-input').value = state.auditSearch;
    document.getElementById('audit-export').addEventListener('click', exportAudit);
    document.getElementById('audit-action').addEventListener('change', e => { state.auditAction = e.target.value; state.auditPage = 1; refreshAudit(); });
    UI.searchBind(document.getElementById('search-input'), v => { state.auditSearch = v; state.auditPage = 1; refreshAudit(); });
    refreshAudit();
  }

  function filteredAudit() {
    const q = state.auditSearch.trim().toLowerCase();
    return logs.filter(l => {
      if (state.auditAction && l.action !== state.auditAction) return false;
      if (q && ![l.userName, l.action, l.entity, l.entityId, l.details].join(' ').toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, b) => new Date(b.date) - new Date(a.date));
  }

  function refreshAudit() {
    const rows = filteredAudit();
    const page = Utils.paginate(rows, state.auditPage, 18);
    state.auditPage = page.page;
    const tableEl = document.getElementById('audit-table');
    const tone = action => {
      if (String(action).includes('failed') || action === 'delete') return 'red';
      if (action === 'login' || action === 'sale') return 'green';
      if (action === 'payment') return 'blue';
      return 'grey';
    };
    tableEl.innerHTML = UI.table({
      columns: [
        { key: 'date', label: 'When', render: l => `<strong>${Utils.formatDateTime(l.date)}</strong><div class="tiny muted">${Utils.relativeTime(l.date)}</div>` },
        { key: 'userName', label: 'User', render: l => Utils.escapeHTML(l.userName || 'System') },
        { key: 'action', label: 'Action', render: l => `<span class="badge ${tone(l.action)}">${Utils.escapeHTML(String(l.action || '').replace(/_/g, ' '))}</span>` },
        { key: 'entity', label: 'Entity', render: l => `<span class="mono tiny">${Utils.escapeHTML(l.entity || '—')}</span>` },
        { key: 'details', label: 'Details', render: l => `<span class="small">${Utils.escapeHTML(l.details || '—')}</span>` }
      ],
      rows: page.items,
      emptyIcon: 'scroll-text', emptyTitle: 'No audit records', emptyMessage: 'Actions performed in the app will appear here.'
    });
    document.getElementById('audit-pager').innerHTML = UI.pagination(page.total, page.page, 18);
    Utils.icons(tableEl);
    Utils.icons(document.getElementById('audit-pager'));
    UI.bindPagination(document.getElementById('audit-pager'), p => { state.auditPage = p; refreshAudit(); });
  }

  function exportAudit() {
    UI.exportRows('csv', {
      rows: filteredAudit(), filename: 'ocson-audit-log-' + Utils.todayISO(),
      columns: [
        { key: 'date', label: 'Date', value: l => Utils.formatDateTime(l.date) },
        { key: 'userName', label: 'User' }, { key: 'action', label: 'Action' },
        { key: 'entity', label: 'Entity' }, { key: 'entityId', label: 'Record ID' },
        { key: 'details', label: 'Details' }, { key: 'deviceId', label: 'Device' }
      ]
    });
  }

  window.Modules.users = {
    title: 'Users',
    subtitle: 'Staff accounts, roles and audit trail',
    render
  };
})();
