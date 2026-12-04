/* ==========================================================================
   Ocson Store Inc — PWA installation and offline lifecycle
   ========================================================================== */
(function () {
  'use strict';

  let installPrompt = null;
  let registration = null;

  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true ||
      document.referrer.startsWith('android-app://');
  }

  function canInstall() { return !!installPrompt && !isStandalone(); }

  async function promptInstall() {
    if (isStandalone()) {
      Utils.toast('info', 'Already installed', 'Ocson Store Inc is running as an installed app on this device.');
      return 'installed';
    }
    if (!installPrompt) {
      Utils.toast('info', 'Installation not available yet',
        'Use your browser menu → “Install app” or “Add to Home screen”. Installation becomes available after the app is served over HTTPS and the service worker is active.');
      return 'unavailable';
    }
    installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    installPrompt = null;
    if (choice.outcome === 'accepted') {
      Utils.toast('success', 'Installing Ocson Store', 'The app will open in its own window.');
      return 'accepted';
    }
    Utils.toast('info', 'Installation dismissed', 'You can install any time from Settings → Device.');
    return 'dismissed';
  }

  function isLocalDevelopment() {
    return ['localhost', '127.0.0.1', '::1'].includes(location.hostname);
  }

  async function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) {
      console.warn('Service workers are not supported in this browser.');
      return null;
    }
    if (location.protocol === 'file:') {
      console.info('Service worker skipped on file:// — use a local web server for PWA testing.');
      return null;
    }
    if (isLocalDevelopment()) {
      // Avoid stale caches while developing. Production (HTTPS) uses the SW.
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(r => r.unregister()));
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      } catch (_) { /* noop */ }
      console.info('Service worker disabled on localhost development.');
      return null;
    }
    try {
      registration = await navigator.serviceWorker.register('./service-worker.js', { scope: './' });
      console.info('Service worker registered', registration.scope);

      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            document.getElementById('update-toast')?.classList.remove('hidden');
          }
        });
      });
      return registration;
    } catch (err) {
      console.warn('Service worker registration failed', err);
      return null;
    }
  }

  function applyUpdate() {
    if (registration && registration.waiting) {
      registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    navigator.serviceWorker?.addEventListener('controllerchange', () => location.reload(), { once: true });
    setTimeout(() => location.reload(), 800);
  }

  async function storageInfo() {
    try {
      if (navigator.storage && navigator.storage.estimate) {
        const estimate = await navigator.storage.estimate();
        return {
          usage: estimate.usage || 0,
          quota: estimate.quota || 0,
          persisted: navigator.storage.persisted ? await navigator.storage.persisted() : false
        };
      }
    } catch (_) { /* noop */ }
    return { usage: 0, quota: 0, persisted: false };
  }

  function init() {
    window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      installPrompt = event;
      document.querySelectorAll('[data-install-app]').forEach(btn => { btn.disabled = false; });
    });

    window.addEventListener('appinstalled', () => {
      installPrompt = null;
      Utils.toast('success', 'App installed', 'Ocson Store Inc is now available on your device.');
      if (window.DB) DB.setDeviceMeta('installed', true);
    });

    document.getElementById('reload-app')?.addEventListener('click', applyUpdate);

    registerServiceWorker();

    // Reload once when a new service worker takes control.
    if ('serviceWorker' in navigator) {
      let refreshed = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (refreshed) return;
        refreshed = true;
      });
    }

    // Connectivity badge bootstrap (sync.js keeps it updated afterwards).
    const dot = document.getElementById('sidebar-conn-dot');
    if (dot) dot.className = 'dot ' + (navigator.onLine ? 'online' : 'offline');
  }

  window.Offline = { init, promptInstall, canInstall, isStandalone, storageInfo, applyUpdate };
})();
