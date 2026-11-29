/* ============================================================
   MOD PANEL v84 — Neon DB only
   ============================================================ */
(function () {
  'use strict';

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  window._sbEsc = esc;

  /* ---------- Helpers ---------- */
  function mpSafe(fn, fallback) { try { return fn(); } catch (e) { console.warn('[mod-panel]', e); return fallback; } }

  async function mpGetBans() {
    try { const res = await API.getBans(); return res.bans || { users: {}, ips: {}, history: [] }; } catch (e) { return { users: {}, ips: {}, history: [] }; }
  }
  async function mpGetMutes() {
    try { const res = await API.getMutes(); return res.mutes || {}; } catch (e) { return {}; }
  }
  async function mpGetUsers() {
    try { const res = await API.getUsers(); return res.users || []; } catch (e) { return []; }
  }
  async function mpGetWarnings() { try { const res = await API.getWarnings(); return res.warnings || {}; } catch (e) { return {}; } }
  async function mpGetAppeals() { try { const res = await API.getReports(); return res.reports || []; } catch (e) { return []; } }
  async function mpGetIPBans() { try { const res = await API.listIPBans(); return res.bans || []; } catch (e) { return []; } }
  async function mpGetReports() { try { const res = await API.getReports(); return res.reports || []; } catch (e) { return []; } }
  async function mpGetSlowMode() { try { const res = await API.getAllSlowMode(); return res.slowmode || {}; } catch (e) { return {}; } }
  async function mpGetFrozen() { try { const res = await API.getAllFrozen(); return res.frozen || {}; } catch (e) { return {}; } }

  function mpFmtDur(ms) {
    if (window.IPBan && window.IPBan.fmtDur) return window.IPBan.fmtDur(ms);
    if (ms == null) return 'Permanent';
    if (ms <= 0) return 'Expired';
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400); const h = Math.floor((s % 86400) / 3600); const m = Math.floor((s % 3600) / 60);
    const parts = [];
    if (d) parts.push(d + 'd'); if (h) parts.push(h + 'h'); if (m) parts.push(m + 'm');
    if (!d && !h) parts.push((s % 60) + 's');
    return parts.join(' ');
  }
  function mpToast(opts, msg, type) {
    if (typeof window.toast === 'function') {
      if (typeof opts === 'object') window.toast(opts);
      else window.toast(opts, msg, type || 'info');
    }
  }
  async function mpLogAction(action, username, extra) {
    try { await API.createReport({ reporter: window.ME?.username, reported: username, reason: action, ...extra }); } catch (e) {}
  }

  let _mpAudioCtx = null;
  function mpBeep(freq = 800, dur = 0.08, type = 'sine', vol = 0.06) {
    try {
      if (!_mpAudioCtx) _mpAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = _mpAudioCtx.createOscillator(); const gain = _mpAudioCtx.createGain();
      osc.type = type; osc.frequency.value = freq;
      gain.gain.setValueAtTime(vol, _mpAudioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, _mpAudioCtx.currentTime + dur);
      osc.connect(gain); gain.connect(_mpAudioCtx.destination);
      osc.start(); osc.stop(_mpAudioCtx.currentTime + dur);
    } catch (e) {}
  }

  /* ---------- Expose ---------- */
  window.mpSafe = mpSafe;
  window.mpRead = function(key, fallback) { return fallback; };
  window.mpWrite = function(key, val) { return true; };
  window.mpGetBans = mpGetBans;
  window.mpGetMutes = mpGetMutes;
  window.mpGetUsers = mpGetUsers;
  window.mpGetWarnings = mpGetWarnings;
  window.mpGetAppeals = mpGetAppeals;
  window.mpGetIPBans = mpGetIPBans;
  window.mpGetReports = mpGetReports;
  window.mpGetSlowMode = mpGetSlowMode;
  window.mpGetFrozen = mpGetFrozen;
  window.mpFmtDur = mpFmtDur;
  window.mpToast = mpToast;
  window.mpLogAction = mpLogAction;
  window.mpBeep = mpBeep;

  /* Mount point for dialogs */
  window.mpMountDialog = window.mpMountDialog || function (html) {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = html;
    document.body.appendChild(overlay);
    return { overlay, close: () => overlay.remove() };
  };

  window.mpDurationPicker = window.mpDurationPicker || function (defaultMs) {
    return Promise.resolve(defaultMs || 86400000);
  };

})();