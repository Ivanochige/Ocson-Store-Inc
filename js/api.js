/* ==========================================================================
   Ocson Store Inc — Google Apps Script API client
   Uses JSONP transport because Apps Script web apps do not expose CORS
   headers on doPost redirects. Every request carries the session token and
   device id; the backend re-validates permissions server-side.
   ========================================================================== */
(function () {
  'use strict';

  const STORAGE_KEY = 'ocson_api_url';
  const MODE_KEY = 'ocson_api_mode';
  const DEFAULT_TIMEOUT = 45000;

  class ApiError extends Error {
    constructor(message, code, details) {
      super(message);
      this.name = 'ApiError';
      this.code = code || 'api_error';
      this.details = details || null;
    }
  }

  class NetworkError extends ApiError {
    constructor(message) {
      super(message || 'Network unavailable. The operation was saved locally.', 'offline');
      this.name = 'NetworkError';
    }
  }

  let callbackCounter = 0;

  function getUrl() { return (localStorage.getItem(STORAGE_KEY) || '').trim(); }
  function setUrl(url) {
    const value = String(url || '').trim();
    if (value) localStorage.setItem(STORAGE_KEY, value);
    else localStorage.removeItem(STORAGE_KEY);
    return value;
  }
  function getMode() { return localStorage.getItem(MODE_KEY) || 'jsonp'; }
  function setMode(mode) { localStorage.setItem(MODE_KEY, mode === 'cors' ? 'cors' : 'jsonp'); }
  function isConfigured() { return !!getUrl(); }
  function isOnline() { return navigator.onLine !== false; }

  function buildUrl(url, action, payload) {
    const sep = url.includes('?') ? '&' : '?';
    const encoded = encodeURIComponent(JSON.stringify(payload || {}));
    return `${url}${sep}action=${encodeURIComponent(action)}&payload=${encoded}`;
  }

  function jsonp(url, timeout) {
    return new Promise((resolve, reject) => {
      if (!isOnline()) { reject(new NetworkError()); return; }
      const cbName = '__ocson_cb_' + Date.now() + '_' + (++callbackCounter);
      const script = document.createElement('script');
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new ApiError('The server took too long to respond.', 'timeout'));
      }, timeout || DEFAULT_TIMEOUT);

      function cleanup() {
        clearTimeout(timer);
        try { delete window[cbName]; } catch (_) { window[cbName] = undefined; }
        script.remove();
      }

      window[cbName] = function (response) {
        if (settled) return;
        settled = true;
        cleanup();
        if (!response) { reject(new ApiError('Empty response from server.', 'empty')); return; }
        if (response.ok === false) {
          reject(new ApiError(response.error || 'Request failed', response.code || 'backend_error', response.details));
          return;
        }
        resolve(response.data !== undefined ? response.data : response);
      };

      script.onerror = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new NetworkError('Could not reach the cloud backend. Data remains safe on this device.'));
      };

      const fullUrl = url + (url.includes('?') ? '&' : '?') + 'callback=' + cbName;
      script.src = fullUrl;
      script.async = true;
      document.head.appendChild(script);
    });
  }

  async function corsRequest(url, timeout) {
    if (!isOnline()) throw new NetworkError();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout || DEFAULT_TIMEOUT);
    try {
      const response = await fetch(url, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        signal: controller.signal
      });
      if (!response.ok) throw new ApiError('Server responded with ' + response.status, 'http_' + response.status);
      const json = await response.json();
      if (json.ok === false) throw new ApiError(json.error || 'Request failed', json.code, json.details);
      return json.data !== undefined ? json.data : json;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Send an action to the backend.
   * @param {string} action e.g. "auth.login", "sync.push"
   * @param {object} payload
   * @param {object} options { timeout, auth: false }
   */
  async function request(action, payload, options) {
    if (!isConfigured()) throw new ApiError('Cloud backend is not configured. Add your Apps Script Web App URL in Settings → Cloud.', 'not_configured');
    const opts = Object.assign({ timeout: DEFAULT_TIMEOUT, auth: true }, options || {});
    // Auth.token is a function. Referencing it without calling it sends the
    // function object, which JSON.stringify drops, so no token reaches Apps
    // Script and every protected action fails with "Authentication required".
    const token = opts.auth && window.Auth && typeof Auth.token === 'function' ? Auth.token() : '';
    const body = Object.assign({}, payload || {}, {
      action,
      token,
      deviceId: window.DB ? DB.deviceId : null,
      appVersion: window.DB ? DB.APP_VERSION : '1.0.0',
      clientTime: new Date().toISOString(),
      timezone: (window.App && App.settings && App.settings.timezone) || 'Africa/Kampala'
    });
    const url = buildUrl(getUrl(), action, body);
    try {
      const data = getMode() === 'cors' ? await corsRequest(url, opts.timeout) : await jsonp(url, opts.timeout);
      return data;
    } catch (err) {
      if (err instanceof ApiError) {
        // Give the user a recovery action instead of repeating the backend's
        // terse "Authentication required" string.
        if (err.code === 'unauthorized' || err.code === 'session_expired' || err.code === 'invalid_token') {
          throw new ApiError(
            'Your cloud session is missing or has expired. Sign out and sign in again to reconnect to Google Sheets.',
            err.code, err.details
          );
        }
        throw err;
      }
      throw new ApiError(err && err.message ? err.message : 'Unknown API error', 'api_error');
    }
  }

  function ping() {
    return request('system.ping', {}, { auth: false, timeout: 12000 });
  }

  function challenge(identifier) {
    return request('auth.challenge', { identifier }, { auth: false, timeout: 20000 });
  }

  function login(credentials) {
    return request('auth.login', credentials, { auth: false });
  }

  function logout() {
    return request('auth.logout', {}, { auth: true });
  }

  function registerDevice(device) {
    return request('devices.register', device);
  }

  function pull(since, entities) {
    return request('sync.pull', { since: since || null, entities: entities || null });
  }

  function push(operations) {
    return request('sync.push', { operations });
  }

  function syncHistory(limit) {
    return request('sync.history', { limit: limit || 50 });
  }

  function health() {
    return request('system.health', {}, { auth: false, timeout: 15000 });
  }

  function backupNow() {
    return request('backups.create', {});
  }

  function listBackups() {
    return request('backups.list', {});
  }

  function backendReport(type, filters) {
    return request('reports.run', { type, filters: filters || {} });
  }

  function getSetting(key) {
    return request('settings.get', { key });
  }

  function saveSetting(key, value) {
    return request('settings.save', { key, value });
  }

  function listUsers() {
    return request('users.list', {});
  }

  function createUser(user) {
    return request('users.create', { user });
  }

  function updateUser(user) {
    return request('users.update', { user });
  }

  window.API = {
    ApiError, NetworkError,
    getUrl, setUrl, getMode, setMode, isConfigured, isOnline,
    request, ping, challenge, login, logout, registerDevice, pull, push, syncHistory,
    health, backupNow, listBackups, backendReport, getSetting, saveSetting,
    listUsers, createUser, updateUser
  };
})();
