/* SafeBeef v84 — Maintenance controller (server-backed) */
'use strict';
(function () {
  const CHANNEL = 'sb26_maintenance_sync';

  const AUTO_TRIGGERS = {
    errorThreshold: 10,
    errorWindowMs: 60000,
    dbFailureThreshold: 3,
    scheduledMaintenance: null,
  };

  let errorCount = 0;
  let errorWindowStart = Date.now();
  let dbFailureCount = 0;
  let dbFailureWindowStart = Date.now();

  async function read() {
    try {
      const res = await API.getMaintenanceState();
      const m = res.state || { enabled: false };
      if (m.enabled && m.until && m.until < Date.now()) {
        const cleared = { ...m, enabled: false };
        await API.setMaintenanceState(cleared);
        return cleared;
      }
      return m;
    } catch (e) { console.warn('[maintenance] read failed:', e); return { enabled: false }; }
  }

  function isEnabled() { return read().then(r => !!r.enabled); }

  async function write(m) {
    try { await API.setMaintenanceState(m); broadcast(m); } catch (e) { console.warn('[maintenance] write failed:', e); }
    return m;
  }

  function broadcast(m) {
    try { const bc = new BroadcastChannel(CHANNEL); bc.postMessage({ type: 'update', m }); bc.close(); } catch (e) {}
    try { window.dispatchEvent(new CustomEvent('sb-maintenance-changed', { detail: m })); } catch (e) {}
  }

  async function enable(opts) {
    opts = opts || {};
    return write({
      enabled: true,
      message: opts.message || "SafeBeef is under maintenance. We'll be back soon.",
      by: opts.by || (window.ME && ME.username) || 'system',
      startedAt: Date.now(),
      until: opts.until || null,
      autoTriggered: !!opts.autoTriggered,
      triggerReason: opts.triggerReason || null,
    });
  }

  async function disable() { return write({ enabled: false, endedAt: Date.now() }); }
  async function get() { return read(); }

  function recordError() {
    const now = Date.now();
    if (now - errorWindowStart > AUTO_TRIGGERS.errorWindowMs) {
      errorCount = 0;
      errorWindowStart = now;
    }
    errorCount++;
    checkAutoTrigger('error');
  }

  function recordDbFailure() {
    const now = Date.now();
    if (now - dbFailureWindowStart > AUTO_TRIGGERS.errorWindowMs) {
      dbFailureCount = 0;
      dbFailureWindowStart = now;
    }
    dbFailureCount++;
    checkAutoTrigger('dbFailure');
  }

  async function checkAutoTrigger(type) {
    if (await isEnabled()) return;
    if (type === 'error' && errorCount >= AUTO_TRIGGERS.errorThreshold) {
      await enable({
        message: `Auto-maintenance: High error rate detected (${errorCount} errors in 1 min). System stabilizing...`,
        by: 'auto-system',
        until: Date.now() + 5 * 60000,
        autoTriggered: true,
        triggerReason: `error_threshold_${errorCount}`,
      });
      errorCount = 0;
      try { window.toast?.({ title: 'Auto-maintenance enabled', msg: 'High error rate detected', type: 'warn', dur: 10000 }); } catch (e) {}
      try { console.warn('[maintenance] Auto-triggered: error threshold exceeded'); } catch (e) {}
    }
    if (type === 'dbFailure' && dbFailureCount >= AUTO_TRIGGERS.dbFailureThreshold) {
      await enable({
        message: `Auto-maintenance: Database connection issues detected. Attempting recovery...`,
        by: 'auto-system',
        until: Date.now() + 10 * 60000,
        autoTriggered: true,
        triggerReason: `db_failure_threshold_${dbFailureCount}`,
      });
      dbFailureCount = 0;
      try { window.toast?.({ title: 'Auto-maintenance enabled', msg: 'Database issues detected', type: 'error', dur: 10000 }); } catch (e) {}
      try { console.warn('[maintenance] Auto-triggered: db failure threshold exceeded'); } catch (e) {}
    }
  }

  async function checkScheduledMaintenance() {
    if (!AUTO_TRIGGERS.scheduledMaintenance) return;
    const sched = AUTO_TRIGGERS.scheduledMaintenance;
    const now = new Date();
    const targetDay = sched.dayOfWeek;
    const targetHour = sched.hour;
    const targetMinute = sched.minute;
    if (now.getDay() === targetDay && now.getHours() === targetHour && now.getMinutes() === targetMinute) {
      if (!(await isEnabled())) {
        await enable({
          message: sched.message || `Scheduled maintenance in progress. Expected back in ${Math.round(sched.durationMs / 60000)} minutes.`,
          by: 'auto-scheduler',
          until: Date.now() + sched.durationMs,
          autoTriggered: true,
          triggerReason: 'scheduled_maintenance',
        });
        try { window.toast?.({ title: 'Scheduled maintenance started', msg: 'System will be back soon', type: 'info', dur: 30000 }); } catch (e) {}
      }
    }
  }

  setInterval(checkScheduledMaintenance, 60000);

  const listeners = new Set();
  function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  function fire(m) { listeners.forEach(fn => { try { fn(m); } catch (e) {} }); }
  try { const bc = new BroadcastChannel(CHANNEL); bc.onmessage = async (e) => { if (e.data && e.data.type === 'update') fire(e.data.m || (await read())); }; } catch (e) {}
  window.addEventListener('sb-maintenance-changed', (e) => fire(e.detail));

  window.SB_Maintenance = {
    get, read, write, enabled: isEnabled, enable, disable, subscribe, broadcast,
    recordError, recordDbFailure, checkAutoTrigger,
    setAutoTriggers(config) { Object.assign(AUTO_TRIGGERS, config); },
    getAutoTriggers() { return { ...AUTO_TRIGGERS }; },
    guard() {
      return isEnabled().then(en => {
        if (!en) return false;
        let isPriv = false;
        try {
          if (window.Auth && ME && Auth.isPrivileged) isPriv = Auth.isPrivileged(ME.username);
          else if (window.AM_OWNER || window.AM_MOD) isPriv = true;
        } catch (e) {}
        if (!isPriv) { location.replace('maintenance.html'); return true; }
        return false;
      });
    },
    startWatcher() {
      subscribe(() => {
        isEnabled().then(en => {
          if (!en) return;
          let isPriv = false;
          try {
            if (window.Auth && ME && Auth.isPrivileged) isPriv = Auth.isPrivileged(ME.username);
          } catch (e) {}
          if (!isPriv) location.replace('maintenance.html');
        });
      });
    },
  };
})();