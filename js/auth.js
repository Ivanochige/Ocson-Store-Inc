/* ==========================================================================
   Ocson Store Inc — Authentication, roles and sessions
   Passwords are never stored in plaintext. Local credentials use PBKDF2-
   SHA256 with a unique salt per user. Sessions live in sessionStorage and
   expire automatically. Backend permissions are validated independently.
   ========================================================================== */
(function () {
  'use strict';

  const SESSION_KEY = 'ocson_session';
  const LOCK_KEY = 'ocson_locked';
  const CLOUD_ERROR_KEY = 'ocson_last_cloud_auth_error';
  const SESSION_HOURS = 12;
  const ITERATIONS = 120000;
  const DEFAULT_PASSWORD = 'Ocson@2026';

  const ROLE_PERMISSIONS = {
    admin: ['*'],
    manager: [
      'dashboard.view', 'products.view', 'products.manage', 'inventory.view', 'inventory.manage',
      'sales.view', 'sales.create', 'sales.refund', 'orders.view', 'orders.manage',
      'purchases.view', 'purchases.manage', 'customers.view', 'customers.manage',
      'suppliers.view', 'suppliers.manage', 'expenses.view', 'expenses.manage',
      'reports.view', 'notifications.view', 'database.view', 'settings.view'
    ],
    sales: [
      'dashboard.view', 'products.view', 'inventory.view', 'sales.view', 'sales.create',
      'orders.view', 'orders.manage', 'customers.view', 'customers.manage', 'notifications.view'
    ],
    storekeeper: [
      'dashboard.view', 'products.view', 'inventory.view', 'inventory.manage',
      'purchases.view', 'purchases.manage', 'suppliers.view', 'orders.view',
      'notifications.view'
    ]
  };

  const ROLE_LABELS = {
    admin: 'Administrator',
    manager: 'Manager',
    sales: 'Sales Attendant',
    storekeeper: 'Storekeeper'
  };

  let session = null;

  /* ------------------------------------------------------------- Crypto */
  function toHex(buffer) {
    return Array.from(new Uint8Array(buffer)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  function randomSalt() {
    if (window.crypto && crypto.getRandomValues) {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
    }
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  async function derive(password, salt, iterations) {
    const enc = new TextEncoder();
    if (window.crypto && crypto.subtle) {
      const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits({
        name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: iterations || ITERATIONS
      }, key, 256);
      return toHex(bits);
    }
    // Fallback for exotic non-secure contexts. Not used on HTTPS deployments.
    let hash = 5381;
    const input = salt + password + salt;
    for (let i = 0; i < input.length; i++) hash = ((hash << 5) + hash) ^ input.charCodeAt(i);
    return 'fallback-' + (hash >>> 0).toString(16).padStart(8, '0') + '-' + input.length;
  }

  async function hashPassword(password, salt, iterations) {
    const s = salt || randomSalt();
    const it = iterations || ITERATIONS;
    return { salt: s, passwordHash: await derive(password, s, it), iterations: it };
  }

  async function hmacHex(message, keyText) {
    if (!(window.crypto && crypto.subtle)) return '';
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw', enc.encode(String(keyText)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
    );
    const signature = await crypto.subtle.sign('HMAC', key, enc.encode(String(message)));
    return toHex(signature);
  }

  async function verifyPassword(password, user) {
    if (!user || !user.passwordHash || !user.salt) return false;
    const candidate = await derive(password, user.salt, user.iterations || ITERATIONS);
    return candidate === user.passwordHash;
  }

  /* ------------------------------------------------------------ Sessions */
  function readSession() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.user || !parsed.expiresAt) return null;
      if (new Date(parsed.expiresAt).getTime() <= Date.now()) {
        sessionStorage.removeItem(SESSION_KEY);
        return null;
      }
      return parsed;
    } catch (_) { return null; }
  }

  /* -------------------------------------------------- Cloud auth diagnostics */
  function rememberCloudError(err) {
    try {
      localStorage.setItem(CLOUD_ERROR_KEY, JSON.stringify({
        at: new Date().toISOString(),
        code: (err && err.code) || 'api_error',
        message: (err && err.message) || String(err || 'Unknown cloud sign-in error')
      }));
    } catch (_) { /* storage may be unavailable; diagnostics are best effort */ }
  }

  function clearCloudError() {
    try { localStorage.removeItem(CLOUD_ERROR_KEY); } catch (_) {}
  }

  function lastCloudAuthError() {
    try {
      const raw = localStorage.getItem(CLOUD_ERROR_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.message ? parsed : null;
    } catch (_) { return null; }
  }

  function writeSession(user, token, backend) {
    const now = new Date();
    const expires = new Date(now.getTime() + SESSION_HOURS * 3600000);
    session = {
      user: sanitize(user),
      token: token || ('local-' + Utils.uid()),
      backend: !!backend,
      issuedAt: now.toISOString(),
      expiresAt: expires.toISOString()
    };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    return session;
  }

  function sanitize(user) {
    if (!user) return null;
    const copy = Object.assign({}, user);
    delete copy.passwordHash;
    delete copy.salt;
    delete copy.iterations;
    return copy;
  }

  function current() { return session; }
  function token() { return session ? session.token : ''; }
  function user() { return session ? session.user : null; }
  function isAuthenticated() {
    if (!session) session = readSession();
    return !!session;
  }
  function isLocked() { return sessionStorage.getItem(LOCK_KEY) === '1'; }
  function lock() { sessionStorage.setItem(LOCK_KEY, '1'); }
  function unlock() { sessionStorage.removeItem(LOCK_KEY); }

  function permissionsFor(role) {
    return ROLE_PERMISSIONS[role] || [];
  }

  function can(permission) {
    const u = user();
    if (!u) return false;
    if (u.role === 'admin') return true;
    const perms = permissionsFor(u.role);
    if (perms.includes('*') || perms.includes(permission)) return true;
    // Allow view when manage is granted.
    if (permission.endsWith('.view')) {
      return perms.includes(permission.replace('.view', '.manage'));
    }
    return false;
  }

  function require(permission, options) {
    if (can(permission)) return true;
    const opts = options || {};
    Utils.toast('error', 'Access denied', opts.message || 'Your role does not permit this action.');
    if (opts.redirect !== false) {
      location.hash = '#/dashboard';
    }
    return false;
  }

  /* --------------------------------------------------------- Provisioning */
  async function ensureDefaultAdmin() {
    const count = await DB.db.users.count();
    if (count > 0) return null;
    const credentials = await hashPassword(DEFAULT_PASSWORD, randomSalt(), ITERATIONS);
    const admin = {
      id: 'usr-cloud-admin',
      name: 'Administrator',
      username: 'admin',
      email: 'admin@ocson.local',
      phone: '',
      role: 'admin',
      status: 'active',
      salt: credentials.salt,
      passwordHash: credentials.passwordHash,
      iterations: credentials.iterations,
      mustChangePassword: 1,
      failedAttempts: 0,
      lockUntil: null,
      lastLoginAt: null,
      createdAt: Utils.nowISO(),
      updatedAt: Utils.nowISO(),
      version: 1,
      deviceId: DB.deviceId,
      synced: 0,
      deleted: 0
    };
    await DB.db.users.add(admin);
    await DB.logAudit('provision', 'users', admin.id, 'Default administrator account provisioned');
    return admin;
  }

  /* ---------------------------------------------------------------- Login */
  async function findUser(identifier) {
    const value = String(identifier || '').trim().toLowerCase();
    if (!value) return null;
    return DB.db.users.filter(u =>
      (u.email || '').toLowerCase() === value || (u.username || '').toLowerCase() === value
    ).first();
  }

  async function login(identifier, password, options) {
    const opts = Object.assign({ remember: false }, options || {});
    const userRow = await findUser(identifier);
    if (!userRow) {
      await DB.logAudit('login_failed', 'users', identifier, 'Unknown account attempted to sign in');
      throw new Error('Incorrect email/username or password.');
    }
    if (userRow.status !== 'active' || userRow.deleted) {
      throw new Error('This account has been deactivated. Contact an administrator.');
    }
    if (userRow.lockUntil && new Date(userRow.lockUntil).getTime() > Date.now()) {
      const mins = Math.ceil((new Date(userRow.lockUntil).getTime() - Date.now()) / 60000);
      throw new Error(`Too many failed attempts. Try again in ${mins} minute(s).`);
    }

    let backendToken = null;
    let backendUser = null;
    let backendError = null;

    if (API.isConfigured() && navigator.onLine) {
      try {
        // Challenge-response sign-in: the password never leaves the device.
        // The backend returns the user's salt + iteration count, the browser
        // derives the stored PBKDF2 verifier, then proves possession by
        // HMAC-signing the one-time nonce with that verifier.
        const challenge = await API.challenge(identifier);
        const verifier = await derive(password, challenge.salt, challenge.iterations);
        const proof = await hmacHex(challenge.nonce, verifier);
        if (!proof) throw new API.ApiError('This browser cannot create a secure sign-in proof.', 'crypto_unavailable');
        const result = await API.login({
          identifier,
          nonce: challenge.nonce,
          proof,
          deviceId: DB.deviceId,
          userAgent: navigator.userAgent
        });
        backendToken = result.token;
        backendUser = result.user;
        clearCloudError();
      } catch (err) {
        backendError = err;
        // Keep the reason so Settings and sync can explain why the device is
        // still on a local-only session, not just say "sign in again".
        rememberCloudError(err);
        if (err && (err.code === 'account_disabled' || err.code === 'account_locked')) {
          await registerFailure(userRow);
          throw new Error(err.code === 'account_locked'
            ? err.message
            : 'This account has been deactivated. Contact an administrator.');
        }
        // invalid_credentials / invalid_challenge or a transport failure:
        // fall through to the local verifier so offline-created accounts and
        // offline sign-in still work. If the local password is also wrong the
        // normal invalid-credentials error is shown below.
        console.warn('Cloud sign-in not completed; verifying local credentials:', err && err.message);
      }
    }

    const validLocal = await verifyPassword(password, userRow);
    if (!validLocal && !backendUser) {
      await registerFailure(userRow);
      throw new Error('Incorrect email/username or password.');
    }

    let effectiveUser = userRow;
    if (backendUser) {
      // Backend is authoritative for profile fields and role.
      const updates = {
        name: backendUser.name || userRow.name,
        email: backendUser.email || userRow.email,
        role: backendUser.role || userRow.role,
        status: backendUser.status || 'active',
        updatedAt: Utils.nowISO()
      };
      if (!validLocal) {
        const credentials = await hashPassword(password, randomSalt(), ITERATIONS);
        updates.salt = credentials.salt;
        updates.passwordHash = credentials.passwordHash;
        updates.iterations = credentials.iterations;
      }
      await DB.db.users.update(userRow.id, updates);
      effectiveUser = await DB.db.users.get(userRow.id);
    } else if (!validLocal) {
      throw new Error('Incorrect email/username or password.');
    }

    await DB.db.users.update(userRow.id, {
      failedAttempts: 0, lockUntil: null, lastLoginAt: Utils.nowISO()
    });
    session = writeSession(effectiveUser, backendToken, !!backendToken);
    unlock();

    localStorage.setItem('ocson_last_identifier', identifier);
    if (opts.remember) await DB.setDeviceMeta('trusted', true);

    await DB.logAudit('login', 'users', userRow.id, `${effectiveUser.name} signed in${backendToken ? ' (cloud session)' : ' (local session)'}`);
    if (backendToken) {
      try {
        await API.registerDevice({
          name: DB.deviceName(),
          platform: navigator.platform || '',
          userAgent: navigator.userAgent,
          installed: window.matchMedia('(display-mode: standalone)').matches
        });
        await DB.setDeviceMeta('lastRegisteredAt', Utils.nowISO());
      } catch (err) {
        console.warn('Device registration deferred:', err);
      }
    }
    return { user: sanitize(effectiveUser), backend: !!backendToken, backendError };
  }

  async function registerFailure(userRow) {
    const attempts = (Number(userRow.failedAttempts) || 0) + 1;
    const updates = { failedAttempts: attempts, updatedAt: Utils.nowISO() };
    if (attempts >= 5) {
      updates.lockUntil = new Date(Date.now() + 5 * 60000).toISOString();
      updates.failedAttempts = 0;
    }
    await DB.db.users.update(userRow.id, updates);
    await DB.logAudit('login_failed', 'users', userRow.id, `Failed sign-in attempt ${attempts}`, { severity: 'warn' });
  }

  function restoreSession() {
    session = readSession();
    return session;
  }

  async function logout(options) {
    const u = user();
    if (u) await DB.logAudit('logout', 'users', u.id, `${u.name} signed out`);
    try {
      if (API.isConfigured() && session && session.backend && navigator.onLine) await API.logout();
    } catch (_) { /* offline logout still succeeds */ }
    session = null;
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(LOCK_KEY);
    if (options && options.redirect !== false) location.hash = '#/login';
  }

  /* --------------------------------------------------------- Registration */
  async function createUser(input) {
    if (!can('users.manage')) throw new Error('Only administrators can create users.');
    const identifierTaken = await DB.db.users.filter(u =>
      (u.email || '').toLowerCase() === String(input.email || '').toLowerCase() ||
      (u.username || '').toLowerCase() === String(input.username || '').toLowerCase()
    ).first();
    if (identifierTaken) throw new Error('A user with that email or username already exists.');
    const password = input.password || DEFAULT_PASSWORD;
    if (password.length < 8) throw new Error('Password must be at least 8 characters.');
    const credentials = await hashPassword(password, randomSalt(), ITERATIONS);
    const row = {
      id: Utils.uid('usr'),
      name: String(input.name || '').trim(),
      username: String(input.username || input.email.split('@')[0]).trim().toLowerCase(),
      email: String(input.email || '').trim().toLowerCase(),
      phone: input.phone || '',
      role: input.role || 'sales',
      status: 'active',
      salt: credentials.salt,
      passwordHash: credentials.passwordHash,
      iterations: credentials.iterations,
      mustChangePassword: 1,
      failedAttempts: 0,
      lockUntil: null,
      lastLoginAt: null,
      createdAt: Utils.nowISO(),
      updatedAt: Utils.nowISO(),
      version: 1,
      deviceId: DB.deviceId,
      synced: 0,
      deleted: 0
    };
    if (!row.name || !row.email) throw new Error('Name and email are required.');
    await DB.db.users.add(row);
    await DB.enqueue('users', row.id, 'create', row);
    await DB.logAudit('create', 'users', row.id, `Created ${row.role} account for ${row.name}`);
    return sanitize(row);
  }

  async function updateUser(userId, updates) {
    if (!can('users.manage')) throw new Error('Only administrators can update users.');
    const existing = await DB.db.users.get(userId);
    if (!existing) throw new Error('User not found');
    const payload = {
      name: updates.name !== undefined ? updates.name : existing.name,
      username: updates.username !== undefined ? String(updates.username).toLowerCase() : existing.username,
      email: updates.email !== undefined ? String(updates.email).toLowerCase() : existing.email,
      phone: updates.phone !== undefined ? updates.phone : existing.phone,
      role: updates.role !== undefined ? updates.role : existing.role,
      status: updates.status !== undefined ? updates.status : existing.status,
      updatedAt: Utils.nowISO(),
      synced: 0,
      version: (Number(existing.version) || 0) + 1
    };
    if (updates.password) {
      if (updates.password.length < 8) throw new Error('Password must be at least 8 characters.');
      const credentials = await hashPassword(updates.password, randomSalt(), ITERATIONS);
      Object.assign(payload, credentials, { mustChangePassword: 1 });
    }
    await DB.db.users.update(userId, payload);
    const updated = await DB.db.users.get(userId);
    await DB.enqueue('users', userId, 'update', updated);
    await DB.logAudit('update', 'users', userId, `Updated account details for ${updated.name}`);
    return sanitize(updated);
  }

  async function changePassword(currentPassword, newPassword) {
    const u = user();
    if (!u) throw new Error('Not signed in');
    const row = await DB.db.users.get(u.id);
    const valid = await verifyPassword(currentPassword, row);
    if (!valid) throw new Error('Current password is incorrect.');
    if (!newPassword || newPassword.length < 8) throw new Error('New password must be at least 8 characters.');
    const credentials = await hashPassword(newPassword, randomSalt(), ITERATIONS);
    await DB.db.users.update(row.id, Object.assign({}, credentials, {
      mustChangePassword: 0, updatedAt: Utils.nowISO(), synced: 0,
      version: (Number(row.version) || 0) + 1
    }));
    const updated = await DB.db.users.get(row.id);
    await DB.enqueue('users', row.id, 'update', updated);
    session.user.mustChangePassword = 0;
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    try {
      if (API.isConfigured() && navigator.onLine) {
        await API.updateUser({
          id: row.id,
          salt: credentials.salt,
          passwordHash: credentials.passwordHash,
          iterations: credentials.iterations,
          mustChangePassword: 0
        });
      }
    } catch (err) { console.warn('Backend password update deferred', err); }
    await DB.logAudit('password', 'users', row.id, 'Password changed');
    return true;
  }

  async function verifyCurrentPassword(password) {
    const u = user();
    if (!u) return false;
    const row = await DB.db.users.get(u.id);
    return verifyPassword(password, row);
  }

  function touch() {
    if (!session) return;
    session.expiresAt = new Date(Date.now() + SESSION_HOURS * 3600000).toISOString();
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }

  function requireSession() {
    if (!isAuthenticated()) {
      location.hash = '#/login';
      return false;
    }
    if (isLocked()) {
      location.hash = '#/locked';
      return false;
    }
    return true;
  }

  window.Auth = {
    ROLE_PERMISSIONS, ROLE_LABELS, DEFAULT_PASSWORD,
    hashPassword, verifyPassword,
    login, logout, restoreSession, isAuthenticated, current, token, user,    can, require, permissionsFor, requireSession,
    lastCloudAuthError,
    ensureDefaultAdmin, createUser, updateUser, changePassword, verifyCurrentPassword,
    lock, unlock, isLocked, touch,
    sanitize
  };
})();
