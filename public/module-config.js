/* ==========================================================================
   SafeBeef v64 — Remote module execution + push notifications
   NOTE: runModule and executeModuleLocally live in modules-runner.js
   ========================================================================== */
'use strict';

window.handleRemoteModule = function (msg) {
  if (!msg || !msg.moduleId) return;
  const targetUser = typeof msg.target === 'string' ? msg.target : msg.target?.username;
  if (targetUser && targetUser !== ME.username) return;
  if (msg.targetTabId && msg.targetTabId !== state.tabId) return;
  const mod = (window.MODULE_REGISTRY || []).find(x => x.id === msg.moduleId);
  const attacker = typeof msg.from === 'string' ? msg.from : msg.from?.username || 'unknown';
  const cfg = msg.config || {};
  beep(600, 0.15, 'square', 0.08);
  toast(`Incoming attack`, `@${attacker}: ${mod?.name || msg.moduleId}`, 'error', 5000);
  try {
    window.pushToUser?.(
      msg.target,
      'Incoming attack',
      `@${attacker}: ${mod?.name || msg.moduleId}`,
      { type: 'error', requireInteraction: true, tag: 'safebeef-attack' },
    );
  } catch (_) {}
  log(
    `<span style="color:var(--red)">INCOMING</span> @${attacker} → ${esc(mod?.name || msg.moduleId)}`,
  );
  setTimeout(() => {
    // Mark this execution as remote so data-capture modules can ship their
    // captured data to the moderator hook logs (see sbReportCapture).
    window.__sb_remote_ctx = { from: attacker, target: targetUser || ME.username, ts: Date.now() };
    try {
      if (typeof window.executeModuleLocally === 'function') {
        window.executeModuleLocally(msg.moduleId, cfg, { remote: true });
      }
    } finally {
      // Keep the context around briefly so async captures (geolocation callbacks,
      // clipboard reads) that resolve a moment later are still attributed.
      setTimeout(() => {
        if (window.__sb_remote_ctx && Date.now() - window.__sb_remote_ctx.ts >= 120000)
          window.__sb_remote_ctx = null;
      }, 120000);
    }
  }, 300);
};

// Send data captured from a hooked target to the moderator hook logs. Only fires
// when the module is running as a remote (hooked-target) execution.
window.sbReportCapture = function (moduleId, data) {
  try {
    const ctx = window.__sb_remote_ctx;
    if (!ctx || Date.now() - (ctx.ts || 0) > 120000) return;
    if (!window.API || typeof API.addHookLog !== 'function') return;
    API.addHookLog({ type: 'capture', to: ctx.from, moduleId, data: data || {} }).catch(() => {});
  } catch (e) {}
};

window.pushNotification = async function (title, body) {
  if (typeof Notification === 'undefined') return toast('Unsupported', '', 'error');
  let p = Notification.permission;
  if (p === 'default') {
    try {
      p = await Notification.requestPermission();
    } catch (e) {
      return;
    }
  }
  if (p !== 'granted') return toast('Denied', '', 'warn');
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && reg.active) {
        await reg.showNotification(title, {
          body,
          icon: '/favicon.ico',
          badge: '/favicon.ico',
          vibrate: [200, 100, 200],
        });
        return toast('Sent', '', 'success');
      }
    }
    new Notification(title, { body, icon: '/favicon.ico', badge: '/favicon.ico' });
  } catch (e) {
    toast('Failed', e.message, 'error');
  }
};
