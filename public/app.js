/* ==========================================================================
   SafeBeef v83 — Core app (fixed: direct-notify, demotion kick, profile sync)
   ========================================================================== */
'use strict';

const $ = id => document.getElementById(id);
const $$ = (sel, root = document) => root.querySelectorAll(sel);
const esc = s =>
  String(s == null ? '' : s).replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
window.$ = $;
window.$$ = $$;
window.esc = esc;

/* ---------- Safe stringification for notification payloads ---------- */
function safeString(v, fallback = '') {
  if (v == null) return fallback;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'object') {
    if (typeof v.text === 'string') return v.text;
    if (typeof v.value === 'string') return v.value;
    if (typeof v.reason === 'string') return v.reason;
    if (typeof v.msg === 'string') return v.msg;
    try {
      return JSON.stringify(v);
    } catch (e) {
      return fallback;
    }
  }
  return String(v);
}
window.__sbSafeString = safeString;

/* ---------- Mod UI cleanup helper ---------- */
function removeAllModUI() {
  try {
    document
      .querySelectorAll('.mod-panel, .mod-drill, .mod-dialog-overlay')
      .forEach(el => el.remove());
  } catch (e) {}
  try {
    document.body.style.overflow = '';
  } catch (e) {}
}
window.__sbRemoveAllModUI = removeAllModUI;

/* ---------- Show/hide mod entry points ---------- */
function setModEntryVisible(visible) {
  try {
    const m = document.getElementById('menuModItem');
    if (m) m.style.display = visible ? 'flex' : 'none';
    const s = document.getElementById('sheetModItem');
    if (s) s.style.display = visible ? 'flex' : 'none';
    const b = document.getElementById('btnMod');
    if (b) {
      b.style.display = visible ? 'grid' : 'none';
      if (visible) b.onclick = () => window.App?.openModPanel();
    }
  } catch (e) {}
}
window.__sbSetModEntryVisible = setModEntryVisible;

window.addEventListener('unhandledrejection', e => {
  console.warn('[app] unhandled promise rejection:', e.reason);
  try {
    window.SafeBeef?.log?.(
      `<span style="color:var(--amber-2)">⚠ ${esc(e.reason?.message || e.reason)}</span>`,
    );
  } catch (_) {}
});
window.addEventListener('error', e => {
  console.warn('[app] runtime error:', e.message);
  try {
    window.SafeBeef?.log?.(`<span style="color:var(--red-2)">✕ ${esc(e.message)}</span>`);
  } catch (_) {}
});

const me = window.Auth ? Auth.current() : null;
if (me) {
  if (!me.username) {
    location.replace('/auth');
  }
  if (!me.display) me.display = me.display_name || me.username || '';
}
let sessionToken = null;
try {
  sessionToken = localStorage.getItem('sb26_token') || sessionStorage.getItem('sb26_token');
} catch (e) {}
if (!me || !sessionToken) {
  location.replace('/auth');
}

let redirectingToAuth = false;
window.addEventListener('sb26:unauthorized', () => {
  if (redirectingToAuth) return;
  redirectingToAuth = true;
  location.replace('/auth');
});

window.__sbOnKicked = function (username) {
  document.querySelectorAll('.sb-kick-overlay').forEach(el => el.remove());
  const overlay = document.createElement('div');
  overlay.className = 'sb-overlay-fullscreen sb-kick-overlay';
  overlay.style.cssText = 'background:rgba(0,0,0,.9);z-index:999999;cursor:default';
  overlay.innerHTML = `
    <div style="max-width:400px;padding:32px;background:var(--surface);border:1px solid var(--border-2);border-radius:16px;text-align:center;color:var(--text);font-family:var(--sans)">
      <div style="font-size:48px;margin-bottom:12px">🔒</div>
      <h2 style="font-size:18px;font-weight:800;margin-bottom:8px">Signed in elsewhere</h2>
      <p style="font-size:13px;color:var(--text-2);line-height:1.6;margin-bottom:20px"><strong>@${esc(username)}</strong> was just signed in on another tab.<br>This tab has been signed out.</p>
      <button class="btn primary" style="width:100%" onclick="location.href='/auth'">Sign in again</button>
    </div>`;
  document.body.appendChild(overlay);
};

async function setPageTitle() {
  try {
    const display = (window.ME && window.ME.display) || me.display || me.username;
    const frozen = await isFrozen(me.username);
    document.title = frozen ? `Frozen — ${display} · SafeBeef` : `SafeBeef — ${display}`;
  } catch (e) {}
}
window.setPageTitle = setPageTitle;
setPageTitle();

let _frozenCache = null;
let _frozenCacheTime = 0;
async function getFrozenMap() {
  const now = Date.now();
  if (_frozenCache && now - _frozenCacheTime < 10000) return _frozenCache;
  try {
    const frozen =
      window.Auth && typeof Auth.getAllFrozen === 'function'
        ? await Auth.getAllFrozen()
        : (await API.getAllFrozen()).frozen || {};
    _frozenCache = frozen || {};
    _frozenCacheTime = now;
    return _frozenCache;
  } catch (e) {
    console.warn('[frozen] failed to load:', e);
    return _frozenCache || {};
  }
}
async function isFrozen(username) {
  const map = await getFrozenMap();
  return !!map[username];
}

// A write rejected because the account is frozen (403 code:'frozen') should
// immediately surface the freeze overlay instead of failing silently.
window.addEventListener('sb26:frozen', e => {
  try {
    sessionStorage.setItem('sb26_frozen', '1');
  } catch (_) {}
  _frozenCache = null;
  _frozenCacheTime = 0;
  const reason = e?.detail?.detail || e?.detail?.error;
  if (!document.querySelector('.sb-freeze-overlay')) showFreezeOverlay(reason);
});

function showFreezeOverlay(reason) {
  document.querySelectorAll('.sb-freeze-overlay').forEach(el => el.remove());
  getFrozenMap().then(map => {
    const info = map[me.username] || {};
    const frozenAt = info.frozenAt || info.at || info.atLocal || info.created_at || Date.now();
    const by = info.frozenBy || info.by || info.frozen_by || 'a moderator';
    const caseId =
      'FRZ-' +
      String(me.username || 'user')
        .slice(0, 3)
        .toUpperCase() +
      '-' +
      String(frozenAt).toString(36).slice(-6).toUpperCase();

    const ov = document.createElement('div');
    ov.className = 'sb-freeze-overlay sb-freeze-overlay-v83';
    ov.innerHTML = `
      <div class="sb-freeze-card">
        <div class="sb-freeze-hero">
          <div class="sb-freeze-hero-glow"></div>
          <div class="sb-freeze-icon">🧊</div>
        <div class="sb-freeze-badge">ACCOUNT FROZEN</div>
        <h1 class="sb-freeze-title">Your access is on hold</h1>
        <p class="sb-freeze-sub">A moderator has temporarily frozen your account. You can still read this message, but everything else is locked until your access is restored.</p>
        <div class="sb-freeze-timer"><span class="sb-freeze-timer-dot"></span>Frozen for <strong id="sbFreezeElapsed">just now</strong></div>
      </div>
      <div class="sb-freeze-info">
        <div class="sb-freeze-info-row">
          <div class="sb-freeze-info-ico">📝</div>
          <div class="sb-freeze-info-body"><div class="sb-freeze-info-label">Reason</div><div class="sb-freeze-info-value">${esc(reason || info.reason || 'No reason given')}</div></div>
        </div>
        <div class="sb-freeze-info-row">
          <div class="sb-freeze-info-ico">🕐</div>
          <div class="sb-freeze-info-body"><div class="sb-freeze-info-label">Frozen since</div><div class="sb-freeze-info-value">${esc(typeof frozenAt === 'number' ? new Date(frozenAt).toLocaleString() : frozenAt)}</div></div>
        </div>
        <div class="sb-freeze-info-row">
          <div class="sb-freeze-info-ico">🛡️</div>
          <div class="sb-freeze-info-body"><div class="sb-freeze-info-label">Frozen by</div><div class="sb-freeze-info-value">@${esc(by)}</div></div>
        </div>
        <div class="sb-freeze-info-row">
          <div class="sb-freeze-info-ico">🔖</div>
          <div class="sb-freeze-info-body"><div class="sb-freeze-info-label">Case reference</div><div class="sb-freeze-info-value sb-freeze-mono">${esc(caseId)}</div></div>
        </div>
      </div>
      <div class="sb-freeze-perm">
        <div class="sb-freeze-perm-col">
          <div class="sb-freeze-perm-head ok">✓ Still available</div>
          <ul class="sb-freeze-perm-list">
            <li>View this notice</li>
            <li>Sign out of your account</li>
            <li>Submit an appeal after signing in</li>
          </ul>
        </div>
        <div class="sb-freeze-perm-col">
          <div class="sb-freeze-perm-head no">✕ Locked</div>
          <ul class="sb-freeze-perm-list">
            <li>Chat &amp; messaging</li>
            <li>Modules &amp; tools</li>
            <li>Settings &amp; profile changes</li>
          </ul>
        </div>
      </div>
      <div class="sb-freeze-status">
        <div class="sb-freeze-status-dot"></div>
        <span>We're checking every 3 seconds — you'll be redirected automatically the moment your access is restored.</span>
      </div>
      <div class="sb-freeze-actions">
        <button class="sb-freeze-btn secondary" id="sbFreezeSignOutBtn" type="button"><span>🚪</span> Sign out</button>
        <button class="sb-freeze-btn primary" id="sbFreezeRetryBtn" type="button"><span>↻</span> Check now</button>
      </div>
      <div class="sb-freeze-foot"><span>Think this was a mistake? Sign out and sign back in, then submit an appeal — a moderator will review your case.</span></div>
    </div>`;
    document.body.appendChild(ov);
    document.body.classList.add('sb-frozen');
    setPageTitle();

    const elapsedEl = ov.querySelector('#sbFreezeElapsed');
    const fmtElapsed = ms => {
      if (ms < 0) ms = 0;
      const s = Math.floor(ms / 1000);
      const d = Math.floor(s / 86400),
        h = Math.floor((s % 86400) / 3600),
        m = Math.floor((s % 3600) / 60);
      if (d > 0) return `${d}d ${h}h`;
      if (h > 0) return `${h}h ${m}m`;
      if (m > 0) return `${m}m ${s % 60}s`;
      return `${s}s`;
    };
    const tickElapsed = () => {
      if (!elapsedEl) return;
      const start = typeof frozenAt === 'number' ? frozenAt : Date.now();
      const t = fmtElapsed(Date.now() - start);
      elapsedEl.textContent = t === '0s' ? 'just now' : t;
    };
    tickElapsed();
    if (window.__sbFreezeElapsed) clearInterval(window.__sbFreezeElapsed);
    window.__sbFreezeElapsed = setInterval(tickElapsed, 1000);

    const outBtn = ov.querySelector('#sbFreezeSignOutBtn');
    if (outBtn)
      outBtn.onclick = () => {
        try {
          Auth.logout();
        } catch (e) {}
        try {
          sessionStorage.removeItem('sb26_frozen');
        } catch (e) {}
        location.href = '/auth';
      };
    const retry = ov.querySelector('#sbFreezeRetryBtn');
    if (retry)
      retry.onclick = async () => {
        if (!(await isFrozen(me.username))) {
          hideFreezeOverlay();
          try {
            sessionStorage.removeItem('sb26_frozen');
          } catch (e) {}
          try {
            toast({ title: 'Unfrozen', msg: 'Welcome back!', type: 'success', dur: 3500 });
          } catch (e) {}
        } else {
          retry.innerHTML = '<span>⏳</span> Still frozen…';
          retry.disabled = true;
          setTimeout(() => {
            retry.innerHTML = '<span>↻</span> Check now';
            retry.disabled = false;
          }, 1500);
        }
      };

    if (window.__sbFreezePoller) clearInterval(window.__sbFreezePoller);
    window.__sbFreezePoller = setInterval(async () => {
      if (!document.querySelector('.sb-freeze-overlay')) {
        clearInterval(window.__sbFreezePoller);
        return;
      }
      if (!(await isFrozen(me.username))) {
        hideFreezeOverlay();
        try {
          sessionStorage.removeItem('sb26_frozen');
        } catch (e) {}
        try {
          toast({
            title: 'Unfrozen',
            msg: 'A moderator restored your access',
            type: 'success',
            dur: 4000,
          });
        } catch (e) {}
        clearInterval(window.__sbFreezePoller);
      }
    }, 3000);
  });
}

function hideFreezeOverlay() {
  document.querySelectorAll('.sb-freeze-overlay').forEach(el => el.remove());
  document.body.classList.remove('sb-frozen');
  if (window.__sbFreezeElapsed) {
    clearInterval(window.__sbFreezeElapsed);
    window.__sbFreezeElapsed = null;
  }
  if (window.__sbFreezePoller) {
    clearInterval(window.__sbFreezePoller);
    window.__sbFreezePoller = null;
  }
  setPageTitle();
}

// Exposed so the cross-device live poll (live.js) can freeze/unfreeze in real
// time when a moderator acts on another device.
window.showFreezeOverlay = showFreezeOverlay;
window.hideFreezeOverlay = hideFreezeOverlay;

try {
  Auth.startHeartbeat();
} catch (e) {
  console.warn('[app] heartbeat:', e);
}
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible') {
    try {
      Auth.startHeartbeat();
    } catch (_) {}
    setPageTitle();
    const frozen = await isFrozen(me.username);
    if (frozen && !document.querySelector('.sb-freeze-overlay')) {
      const info = (await getFrozenMap())[me.username];
      showFreezeOverlay(info?.reason);
      try {
        sessionStorage.setItem('sb26_frozen', '1');
      } catch (_) {}
    } else if (!frozen && document.querySelector('.sb-freeze-overlay')) {
      hideFreezeOverlay();
      try {
        sessionStorage.removeItem('sb26_frozen');
      } catch (_) {}
    }
  }
});

const state = {
  user: me,
  tabId: (Auth.getTabId && Auth.getTabId()) || 'tab-' + Math.random().toString(36).slice(2, 8),
  keys: 0,
  clicks: 0,
  modulesRun: 0,
  zombies: [],
  hooked: null,
  chatUser: null,
  unread: 0,
  typingTimeout: null,
  lastTypingSent: 0,
  pendingPreview: null,
  pendingEffect: null,
  pendingReply: null,
  digitalTool: 'draw',
  payAmount: '0',
  voiceRecorder: null,
  voiceChunks: [],
  voiceStream: null,
  voiceStartTime: 0,
  voiceTimerInt: null,
  voiceAudioCtx: null,
  voiceAnalyser: null,
  voiceData: null,
  voiceRafId: null,
  voiceBlobUrl: null,
  recentModules: [],
  moduleCat: null,
  mutedUsers: new Set(),
  pinnedUsers: new Set(),
  onlineUsers: new Set(),
  onlineProfiles: new Map(),
  settings: { theme: 'dark', sound: true, notifications: 'all' },
};
window.SafeBeef = window.SafeBeef || {};
Object.assign(window.SafeBeef, {
  state,
  refresh: () => {
    try {
      // A ban preview may be cached from a realtime event. Verify it against the
      // server before redirecting — a stale flag (e.g. after an unban) must not
      // keep bouncing the user to /banned when they save settings/profile.
      const bannedPreview = sessionStorage.getItem('sb26_banned_preview');
      if (
        bannedPreview &&
        bannedPreview === me.username &&
        !Auth.isOwner(me.username) &&
        !Auth.isMod(me.username)
      ) {
        API.getBan(me.username)
          .then(r => {
            if (r && r.ban && r.ban.is_active) {
              location.replace('/banned');
              return;
            }
            try {
              sessionStorage.removeItem('sb26_banned_preview');
              sessionStorage.removeItem('sb26_banned_info');
            } catch (e) {}
          })
          .catch(() => {});
      }
    } catch (_) {}
    window.refreshPrivilegeFlags?.();
    window.renderConversationList?.();
    window.renderHookListV28?.();
    window.updateChatBadge?.();
    window.updateMePanel?.();
  },
});
window.state = state;

let AM_OWNER = Auth.isOwner(me?.username);
let AM_MOD = Auth.isMod(me?.username);
let AM_PRIVILEGED = AM_OWNER || AM_MOD;
window.AM_OWNER = AM_OWNER;
window.AM_MOD = AM_MOD;
window.AM_PRIVILEGED = AM_PRIVILEGED;
window.ME = me;
window.refreshPrivilegeFlags = function () {
  AM_OWNER = Auth.isOwner(me.username);
  AM_MOD = Auth.isMod(me.username);
  AM_PRIVILEGED = AM_OWNER || AM_MOD;
  window.AM_OWNER = AM_OWNER;
  window.AM_MOD = AM_MOD;
  window.AM_PRIVILEGED = AM_PRIVILEGED;
  return { AM_OWNER, AM_MOD, AM_PRIVILEGED };
};

const SETTINGS_KEY = 'sb26_settings';
const DEFAULT_SETTINGS = {
  accent: '#4d9dff',
  motion: 'auto',
  theme: 'dark',
  sound: true,
  notifications: 'all',
  desktopNotif: false,
  pushNotif: false,
  enterToSend: true,
  typingIndicators: true,
  readReceipts: true,
  effects: true,
  showOnline: true,
  hideFromHooks: false,
  compact: false,
  volume: 1,
  notifMessages: true,
  notifHooks: true,
  notifWarns: true,
  notifBans: true,
  autoLogoutMin: 0,
  autoDeleteDays: 0,
  debugMode: false,
  fontSize: 13,
};
window.DEFAULT_SETTINGS = DEFAULT_SETTINGS;
window.__sbTabId = 'tab-' + Math.random().toString(36).slice(2, 10);
let settings = { ...DEFAULT_SETTINGS };
let settingsEpoch = 0;

async function loadSettingsFromServer() {
  if (!window.ME?.username) return;
  const epoch = settingsEpoch;
  try {
    const res = await API.getSettings(window.ME.username);
    if (epoch === settingsEpoch && res.settings && typeof res.settings === 'object') {
      settings = { ...DEFAULT_SETTINGS, ...res.settings };
      window.settings = settings;
      applySettingsNow(false);
    }
  } catch (e) {
    console.warn('[settings] failed to load from server:', e);
  }
}

try {
  const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
  settings = { ...DEFAULT_SETTINGS, ...stored };
} catch (e) {}
window.settings = settings;

async function saveSettingsToServer() {
  if (!window.ME?.username) return;
  try {
    await API.saveSettings(settings, window.ME.username);
  } catch (e) {
    console.warn('[settings] failed to save to server:', e);
  }
}

function applySettingsNow(persist = true) {
  document.documentElement.style.setProperty('--accent', settings.accent);
  document.documentElement.dataset.motion = settings.motion;
  let theme = settings.theme || 'dark';
  if (theme === 'auto')
    theme = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  document.body.classList.toggle('compact-mode', !!settings.compact);
  const fs = parseInt(settings.fontSize, 10);
  document.body.style.fontSize = (fs && fs >= 10 && fs <= 20 ? fs : 13) + 'px';
  state.settings = { ...settings };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (_) {}
  try {
    const bc = new BroadcastChannel('sb26_settings_sync');
    bc.postMessage({
      action: 'settings-changed',
      settings: { ...settings },
      tabId: window.__sbTabId,
    });
    bc.close();
  } catch (e) {}
  if (persist) saveSettingsToServer().catch(() => {});
}

function applySettings() {
  settingsEpoch++;
  applySettingsNow();
}

window.applySettings = applySettings;
window.updateSettings = function (patch, persist = true) {
  Object.assign(settings, patch || {});
  window.settings = settings;
  if (persist) applySettings();
  else applySettingsNow(false);
};
applySettingsNow(false);
loadSettingsFromServer();

try {
  const bc = new BroadcastChannel('sb26_settings_sync');
  bc.onmessage = e => {
    const m = e.data || {};
    if (m.action === 'settings-changed' && m.settings && m.tabId !== window.__sbTabId) {
      settingsEpoch++;
      settings = { ...DEFAULT_SETTINGS, ...m.settings };
      window.settings = settings;
      applySettingsNow(false);
    }
  };
} catch (e) {}

async function loadUserPrefs() {
  if (!window.ME?.username) return;
  try {
    const res = await API.getUserPrefs(window.ME.username);
    if (res.prefs) {
      if (res.prefs.mutedUsers) state.mutedUsers = new Set(res.prefs.mutedUsers);
      if (res.prefs.pinnedUsers) state.pinnedUsers = new Set(res.prefs.pinnedUsers);
      if (res.prefs.recentModules) state.recentModules = res.prefs.recentModules;
    }
  } catch (e) {
    console.warn('[prefs] failed to load from server:', e);
  }
}

async function saveUserPrefs() {
  if (!window.ME?.username) return;
  try {
    await API.saveUserPrefs(window.ME.username, {
      mutedUsers: [...state.mutedUsers],
      pinnedUsers: [...state.pinnedUsers],
      recentModules: state.recentModules.slice(0, 8),
    });
  } catch (e) {
    console.warn('[prefs] failed to save to server:', e);
  }
}
loadUserPrefs();
window.saveUserPrefs = saveUserPrefs;

const toast = window.showToast || function () {};
window.toast = toast;

let _audioCtx = null;
function beep(freq = 800, dur = 0.05, type = 'sine', vol = 0.05) {
  if (!settings.sound) return;
  const volumeMultiplier = typeof settings.volume === 'number' ? settings.volume : 0.6;
  try {
    if (!_audioCtx) _audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = _audioCtx.createOscillator();
    const gain = _audioCtx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(vol * volumeMultiplier, _audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, _audioCtx.currentTime + dur);
    osc.connect(gain);
    gain.connect(_audioCtx.destination);
    osc.start();
    osc.stop(_audioCtx.currentTime + dur);
  } catch (e) {}
}
window.beep = beep;

function log(html) {
  [$('consoleOut'), $('consoleOutM')].forEach(out => {
    if (!out) return;
    const line = document.createElement('div');
    line.className = 'line';
    line.innerHTML = html;
    out.appendChild(line);
    out.scrollTop = out.scrollHeight;
    while (out.children.length > 500) out.removeChild(out.firstChild);
  });
  if (settings.debugMode) console.log('[SafeBeef]', html.replace(/<[^>]+>/g, ''));
}
window.log = log;
window.SafeBeef.log = log;

function showDialog(opts) {
  const buttons = opts.buttons || [{ label: 'Close', action: 'close' }];
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  const card = document.createElement('div');
  card.className = 'modal';
  card.innerHTML = `
    <div class="modal-header">
      <div class="modal-icon">${opts.icon || '🐝'}</div>
      <div>
        <h3 class="modal-title">${esc(opts.title)}</h3>
        ${opts.subtitle ? `<div class="modal-subtitle">${esc(opts.subtitle)}</div>` : ''}
      </div>
      <button class="modal-close" type="button" aria-label="Close">×</button>
    </div>
    <div class="modal-body">${opts.bodyHtml || ''}</div>
    <div class="modal-footer">
      ${buttons.map((b, i) => `<button type="button" class="btn btn-${b.class || 'secondary'}" data-idx="${i}">${esc(b.label)}</button>`).join('')}
    </div>`;
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  card.querySelector('.modal-close').onclick = close;
  overlay.addEventListener('click', e => {
    if (e.target === overlay) close();
  });
  buttons.forEach((b, i) => {
    const btn = card.querySelector(`[data-idx="${i}"]`);
    if (btn)
      btn.onclick = () => {
        if (b.action === 'close') close();
        else if (typeof b.action === 'function') b.action();
      };
  });
  return { close, overlay, card };
}
window.showDialog = showDialog;

if (typeof window.reportUser !== 'function') {
  window.reportUser = async function (target, reason, reportedMessage) {
    if (!target) return { error: 'No target specified' };
    if (!reason) return { error: 'No reason specified' };
    if (target === me.username) return { error: 'You cannot report yourself' };
    try {
      await API.createReport({
        reported: target,
        reason,
        messageId: reportedMessage?.id || null,
      });
      try {
        window.appChannel?.postMessage({ type: 'report-created' });
      } catch (e) {}
      return { success: true };
    } catch (e) {
      return { error: e.message || 'Report failed' };
    }
  };
}

/* ---------- REPORT USER DIALOG ---------- */
function openReportDialog() {
  const users = window.Auth && Auth.getUsers ? Auth.getUsers() : {};
  const others = Object.values(users).filter(u => u && u.username && u.username !== me.username);
  if (!others.length) {
    toast({ title: 'No users to report', msg: 'There are no other users right now', type: 'warn' });
    return;
  }
  others.sort((a, b) => (a.username || '').localeCompare(b.username || ''));
  const optsHtml = others
    .map(
      u =>
        `<option value="${esc(u.username)}">${esc(u.display || u.username)} (@${esc(u.username)})</option>`,
    )
    .join('');
  const dlg = showDialog({
    icon: '🚩',
    title: 'Report a User',
    subtitle: 'Submit a report to the moderation team',
    bodyHtml: `
      <div style="display:flex;flex-direction:column;gap:14px">
        <div>
          <label style="font-size:10px;text-transform:uppercase;letter-spacing:1px;color:var(--text-3);font-weight:800;display:block;margin-bottom:6px">User to report</label>
          <select id="reportUserSel" style="width:100%;padding:11px 14px;background:var(--bg);border:1px solid var(--border-2);border-radius:10px;color:var(--text);font-size:13px;font-family:inherit;outline:none;cursor:pointer">${optsHtml}</select>
        </div>
        <div>
          <label style="font-size:10px;text-transform:uppercase;letter-spacing:1px;color:var(--text-3);font-weight:800;display:block;margin-bottom:6px">Reason</label>
          <textarea id="reportReason" placeholder="Describe what happened…" style="width:100%;padding:11px 14px;background:var(--bg);border:1px solid var(--border-2);border-radius:10px;color:var(--text);font-size:13px;font-family:inherit;outline:none;min-height:100px;resize:vertical;line-height:1.5;box-sizing:border-box"></textarea>
        </div>
        <div style="padding:10px 12px;background:var(--amber-bg);border:1px solid var(--amber-border);border-radius:9px;font-size:11.5px;color:var(--amber-2);line-height:1.5">⚠ False or abusive reports may result in action against your own account.</div>
      </div>`,
    buttons: [
      { label: 'Cancel', action: 'close' },
      {
        label: 'Submit Report',
        class: 'primary',
        action: async () => {
          const sel = dlg.card.querySelector('#reportUserSel');
          const reasonEl = dlg.card.querySelector('#reportReason');
          const target = sel ? sel.value : '';
          const reason = reasonEl ? reasonEl.value.trim() : '';
          if (!target) {
            toast({ title: 'No user', msg: 'Select a user to report', type: 'warn' });
            return;
          }
          if (!reason) {
            toast({ title: 'Reason required', msg: 'Describe the issue', type: 'warn' });
            return;
          }
          const res = window.reportUser
            ? await window.reportUser(target, reason, '')
            : { error: 'Reporting not available' };
          if (res && res.error) {
            toast({ title: 'Cannot report', msg: res.error, type: 'error' });
            return;
          }
          toast({
            title: 'Report submitted',
            msg: 'A moderator will review it shortly',
            type: 'success',
            dur: 5000,
          });
          try {
            window.appChannel?.postMessage({ type: 'report-created' });
          } catch (e) {}
          try {
            window.Live?.emit?.('modPanel');
          } catch (e) {}
          dlg.close();
        },
      },
    ],
  });
}
window.openReportDialog = openReportDialog;

function addZombie(profile, isMe) {
  if (!profile || !profile.username) return;
  const existing = state.zombies.find(z => z.tabId === profile.tabId);
  if (existing) {
    existing.lastSeen = Date.now();
    if (typeof profile.visible !== 'undefined') existing.visible = profile.visible;
    if (typeof profile.hookable !== 'undefined') existing.hookable = profile.hookable;
    if (profile.display) existing.display = profile.display;
    if (profile.avatar) existing.avatar = profile.avatar;
    if (profile.avatarImage !== undefined) existing.avatarImage = profile.avatarImage;
    if (profile.color) existing.color = profile.color;
  } else {
    state.zombies.push({
      username: profile.username,
      display: profile.display,
      avatar: profile.avatar,
      avatarImage: profile.avatarImage || '',
      color: profile.color,
      tabId: profile.tabId,
      isMe,
      lastSeen: Date.now(),
      visible: profile.visible !== false,
      hookable: profile.hookable !== false,
    });
  }
  window.renderHookListV28?.();
  window.renderConversationList?.();
  updateOnlineCount();
}
function removeZombie(tabId) {
  state.zombies = state.zombies.filter(z => z.tabId !== tabId);
  window.renderHookListV28?.();
  window.renderConversationList?.();
  updateOnlineCount();
}
function updateOnlineCount() {
  const el = $('onlineCount');
  if (!el) return;
  const meName = String((window.ME && window.ME.username) || '').toLowerCase();
  const names = new Set();
  for (const z of state.zombies) {
    if (!z.isMe && z.visible !== false && z.username) names.add(String(z.username).toLowerCase());
  }
  for (const n of state.onlineUsers || []) {
    if (n && n !== meName) names.add(n);
  }
  el.textContent = names.size;
}
async function refreshPresence() {
  try {
    if (!window.API || typeof API.getPresence !== 'function') return;
    const res = await API.getPresence();
    const set = new Set();
    const profiles = new Map();
    for (const u of (res && res.users) || []) {
      const name = String((u && u.username) || '').toLowerCase();
      if (!name) continue;
      set.add(name);
      profiles.set(name, {
        username: u.username,
        display: u.display_name || u.display || u.username,
        avatar: u.avatar || '',
        color: u.color || 'var(--accent, #3ddbd0)',
        hookable: true,
      });
    }
    state.onlineUsers = set;
    state.onlineProfiles = profiles;
  } catch (e) {}
  updateOnlineCount();
  window.renderHookListV28?.();
  window.renderConversationList?.();
}
window.refreshPresence = refreshPresence;
setInterval(refreshPresence, 3000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshPresence();
});
setInterval(() => {
  const now = Date.now();
  const before = state.zombies.length;
  state.zombies = state.zombies.filter(z => z.isMe || now - z.lastSeen < 10000);
  if (state.zombies.length !== before) {
    window.renderHookListV28?.();
    window.renderConversationList?.();
    updateOnlineCount();
  }
}, 3000);

function isUserOnline(username) {
  const u = String(username || '').toLowerCase();
  if (u && state.onlineUsers && state.onlineUsers.has(u)) return true;
  return !!state.zombies.find(z => z.username === username && !z.isMe && z.visible !== false);
}
window.isUserOnline = isUserOnline;

function roleBadgeFor(username) {
  if (Auth.isOwner(username)) return '<span class="role-tag owner">OWNER</span>';
  if (Auth.isMod(username)) return '<span class="role-tag mod">MOD</span>';
  return '';
}
window.roleBadgeFor = roleBadgeFor;

function trackRecentModule(id) {
  state.recentModules = [id, ...state.recentModules.filter(x => x !== id)].slice(0, 8);
  saveUserPrefs();
  renderRecentModules();
}
window.trackRecentModule = trackRecentModule;

function renderRecentModules() {
  ['recentModulesBar', 'recentModulesBarM'].forEach(barId => {
    const bar = $(barId);
    if (!bar) return;
    if (!state.recentModules.length) {
      bar.innerHTML = '';
      bar.style.display = 'none';
      return;
    }
    bar.style.display = 'flex';
    bar.innerHTML = state.recentModules
      .slice(0, 5)
      .map(id => {
        const mod = (window.MODULE_REGISTRY || []).find(x => x.id === id);
        if (!mod) return '';
        return `<button class="recent-module-chip" data-module-id="${esc(id)}"><span class="ico">${mod.ico}</span><span>${esc(mod.name)}</span></button>`;
      })
      .join('');
    bar.querySelectorAll('[data-module-id]').forEach(btn => {
      btn.onclick = () => window.runModule?.(btn.dataset.moduleId);
    });
  });
}
window.renderRecentModules = renderRecentModules;

function renderModuleFilters(cats, active) {
  const html = [
    `<button class="module-filter-chip${!active ? ' active' : ''}" data-module-cat="">All</button>`,
    ...cats.map(
      c =>
        `<button class="module-filter-chip${c === active ? ' active' : ''}" data-module-cat="${esc(c)}">${esc(c)}</button>`,
    ),
  ].join('');
  ['moduleFilters', 'moduleFiltersM'].forEach(id => {
    const el = $(id);
    if (el) {
      el.innerHTML = html;
      el.scrollLeft = 0;
    }
  });
}

function renderModules(filter = '') {
  const q = filter.trim().toLowerCase();
  const grouped = {};
  // Network / Live Data modules can't be sent to a target and just clutter the
  // picker, so they're always hidden (~19 modules). When a target is hooked we
  // also hide the remaining local-only modules (fetchable) that can't run there.
  const hooked = !!(window.SafeBeef && window.SafeBeef.state && window.SafeBeef.state.hooked);
  (window.MODULE_REGISTRY || []).forEach(m => {
    if (m.cat === 'Network' || m.cat === 'Live Data') return;
    if (hooked && typeof window.isModuleLocalOnly === 'function' && window.isModuleLocalOnly(m))
      return;
    (grouped[m.cat] = grouped[m.cat] || []).push(m);
  });
  const cats = Object.keys(grouped);
  const activeCat = cats.includes(state.moduleCat) ? state.moduleCat : null;
  renderModuleFilters(cats, activeCat);

  let html = '';
  for (const cat in grouped) {
    if (activeCat && cat !== activeCat) continue;
    const matches = grouped[cat].filter(
      m =>
        !q ||
        m.name.toLowerCase().includes(q) ||
        m.desc.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q),
    );
    if (!matches.length) continue;
    html += `<div class="m-cat-group" data-cat="${esc(cat)}"><div class="m-cat-head"><span class="m-cat-title">${esc(cat)}</span><span class="m-cat-count">${matches.length}</span><span class="m-cat-line" aria-hidden="true"></span></div><div class="modules">`;
    matches.forEach(m => {
      html += `<button class="module" type="button" title="${esc(m.name)}" data-module-id="${esc(m.id)}" data-cat="${esc(m.cat)}"><span class="m-ico">${m.ico}</span><span class="m-name">${esc(m.name)}</span><span class="m-desc">${esc(m.desc)}</span></button>`;
    });
    html += `</div></div>`;
  }
  const emptyHtml =
    '<div class="modules-empty"><div class="modules-empty-icon">🔍</div><p>No modules match that search.</p><small>Try a different name, or press <kbd>/</kbd> to clear.</small></div>';
  const d = $('modulesWrap');
  if (d) d.innerHTML = html || emptyHtml;
  const mm = $('modulesWrapMobile');
  if (mm) mm.innerHTML = html || emptyHtml;
}
window.renderModules = renderModules;

function wireConsole() {
  [
    ['consoleIn', 'consoleRun'],
    ['consoleInM', 'consoleRunM'],
  ].forEach(([i, b]) => {
    const input = $(i),
      btn = $(b);
    if (!input || !btn) return;
    const hist = [];
    let hi = -1;
    const run = () => {
      const v = input.value;
      input.value = '';
      hi = -1;
      if (v.trim()) {
        hist.push(v);
        runCommand(v);
      }
    };
    btn.addEventListener('click', run);
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        run();
      } else if (e.key === 'ArrowUp' && hist.length && hi < hist.length - 1) {
        hi++;
        input.value = hist[hist.length - 1 - hi];
        e.preventDefault();
      } else if (e.key === 'ArrowDown') {
        if (hi > 0) {
          hi--;
          input.value = hist[hist.length - 1 - hi];
        } else {
          hi = -1;
          input.value = '';
        }
        e.preventDefault();
      }
    });
  });
}

function runCommand(cmd) {
  log(`<span style="color:var(--accent)">❯</span> ${esc(cmd)}`);
  const parts = cmd.trim().split(/\s+/);
  const c = parts[0].toLowerCase();
  if (c === 'help')
    log(
      'Available: <code>help</code> <code>clear</code> <code>hook &lt;user&gt;</code> <code>unhook</code> <code>msg &lt;user&gt;</code> <code>modules</code> <code>ver</code> <code>stats</code> <code>settings</code> <code>report &lt;user&gt; &lt;reason&gt;</code>' +
        (window.AM_PRIVILEGED
          ? ' <code>mod</code> <code>freeze &lt;user&gt;</code> <code>unfreeze &lt;user&gt;</code>'
          : ''),
    );
  else if (c === 'clear')
    [$('consoleOut'), $('consoleOutM')].forEach(o => {
      if (o) o.innerHTML = '';
    });
  else if (c === 'hook' && parts[1]) window.hookTarget?.(parts[1]);
  else if (c === 'unhook') window.unhookTarget?.();
  else if (c === 'msg' && parts[1]) window.App?.chatWith(parts[1]);
  else if (c === 'report' && parts[1]) {
    const reason = parts.slice(2).join(' ') || 'Reported from console';
    if (!window.reportUser) {
      log('<span style="color:var(--red-2)">✕ Reporting is unavailable</span>');
      return;
    }
    window
      .reportUser(parts[1], reason, '')
      .then(res => {
        if (res && res.error) log(`<span style="color:var(--red-2)">✕ ${esc(res.error)}</span>`);
        else log(`<span style="color:var(--green-2)">✓</span> report filed on @${esc(parts[1])}`);
      })
      .catch(e => log(`<span style="color:var(--red-2)">✕ ${esc(e.message)}</span>`));
  } else if (c === 'freeze' && parts[1] && window.AM_PRIVILEGED) {
    API.freezeUser(parts[1], 'Frozen via console')
      .then(() => {
        _frozenCache = null;
        try {
          window.RT?.emit?.('freeze', { username: parts[1], reason: 'Frozen via console' });
        } catch (e) {}
        log(`<span style="color:var(--purple-2)">🧊 Frozen</span> @${esc(parts[1])}`);
      })
      .catch(e => log(`<span style="color:var(--red-2)">✕ ${esc(e.message)}</span>`));
  } else if (c === 'unfreeze' && parts[1] && window.AM_PRIVILEGED) {
    API.unfreezeUser(parts[1])
      .then(() => {
        _frozenCache = null;
        try {
          window.RT?.emit?.('unfreeze', { username: parts[1] });
        } catch (e) {}
        log(`<span style="color:var(--green-2)">☀ Unfrozen</span> @${esc(parts[1])}`);
      })
      .catch(e => log(`<span style="color:var(--red-2)">✕ ${esc(e.message)}</span>`));
  } else if (c === 'modules') log(`Loaded: ${(window.MODULE_REGISTRY || []).length} modules`);
  else if (c === 'stats') window.App?.openStats();
  else if (c === 'settings') window.App?.openSettings();
  else if (c === 'mod' && window.AM_PRIVILEGED) window.App?.openModPanel();
  else if (c === 'ver') log('SafeBeef v84 — Full upgrade');
  else log(`Unknown: <code>${esc(c)}</code>`);
}
window.runCommand = runCommand;

function initResizers() {
  const root = document.documentElement;
  const MIN_LEFT = 0,
    MAX_LEFT = 560;
  const MIN_RIGHT = 0,
    MAX_RIGHT = 800;
  const COLLAPSE_THRESHOLD = 40;
  const DEFAULT_LEFT = 220,
    DEFAULT_RIGHT = 360;
  const leftPane = document.getElementById('paneLeft');
  const rightPane = document.getElementById('paneRight');
  function applyCollapse(pane, width) {
    if (!pane) return;
    if (width < COLLAPSE_THRESHOLD) pane.classList.add('pane-collapsed');
    else pane.classList.remove('pane-collapsed');
  }
  function setLeft(w) {
    w = Math.max(MIN_LEFT, Math.min(MAX_LEFT, Math.round(w)));
    root.style.setProperty('--pane-left-w', w + 'px');
    applyCollapse(leftPane, w);
    return w;
  }
  function setRight(w) {
    w = Math.max(MIN_RIGHT, Math.min(MAX_RIGHT, Math.round(w)));
    root.style.setProperty('--pane-right-w', w + 'px');
    applyCollapse(rightPane, w);
    return w;
  }
  document.querySelectorAll('.pane-resizer').forEach(handle => {
    handle.addEventListener('mousedown', e => {
      e.preventDefault();
      const side = handle.dataset.resize;
      const startX = e.clientX;
      const startL =
        parseInt(getComputedStyle(root).getPropertyValue('--pane-left-w'), 10) || DEFAULT_LEFT;
      const startR =
        parseInt(getComputedStyle(root).getPropertyValue('--pane-right-w'), 10) || DEFAULT_RIGHT;
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'col-resize';
      const move = ev => {
        if (side === 'left') setLeft(startL + (ev.clientX - startX));
        else setRight(startR - (ev.clientX - startX));
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        document.body.style.userSelect = '';
        document.body.style.cursor = '';
        try {
          const lw = parseInt(getComputedStyle(root).getPropertyValue('--pane-left-w'), 10) || 0;
          const rw = parseInt(getComputedStyle(root).getPropertyValue('--pane-right-w'), 10) || 0;
          localStorage.setItem('sb26_leftW', lw);
          localStorage.setItem('sb26_rightW', rw);
        } catch (_) {}
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
    handle.addEventListener('dblclick', e => {
      e.preventDefault();
      const side = handle.dataset.resize;
      if (side === 'left') {
        const cur = parseInt(getComputedStyle(root).getPropertyValue('--pane-left-w'), 10) || 0;
        const target = cur < COLLAPSE_THRESHOLD ? DEFAULT_LEFT : 0;
        setLeft(target);
        try {
          localStorage.setItem('sb26_leftW', target);
        } catch (_) {}
      } else {
        const cur = parseInt(getComputedStyle(root).getPropertyValue('--pane-right-w'), 10) || 0;
        const target = cur < COLLAPSE_THRESHOLD ? DEFAULT_RIGHT : 0;
        setRight(target);
        try {
          localStorage.setItem('sb26_rightW', target);
        } catch (_) {}
      }
    });
  });
  try {
    const sl = localStorage.getItem('sb26_leftW');
    const sr = localStorage.getItem('sb26_rightW');
    if (sl !== null) setLeft(parseInt(sl, 10) || 0);
    if (sr !== null) setRight(parseInt(sr, 10) || 0);
  } catch (_) {}
  const cycleStyles = ['default', 'minimal', 'glow', 'glass'];
  const styleKeyFor = side => (side === 'left' ? 'sb26_pane_left_style' : 'sb26_pane_right_style');
  function applyPaneStyle(pane, key, style) {
    if (!pane) return;
    if (style && cycleStyles.includes(style)) pane.dataset.paneStyle = style;
    else delete pane.dataset.paneStyle;
    try {
      localStorage.setItem(key, pane.dataset.paneStyle || 'default');
    } catch (_) {}
  }
  function injectStyleCycler(pane, side) {
    if (!pane) return;
    const head = pane.querySelector('.pane-head');
    if (!head) return;
    if (head.querySelector('.pane-style-btn')) return;
    const btn = document.createElement('button');
    btn.className = 'pane-style-btn';
    btn.type = 'button';
    btn.title = 'Cycle pane style';
    btn.textContent = '✦';
    btn.onclick = e => {
      e.stopPropagation();
      const cur = pane.dataset.paneStyle || 'default';
      const idx = cycleStyles.indexOf(cur);
      const next = cycleStyles[(idx + 1) % cycleStyles.length];
      applyPaneStyle(pane, styleKeyFor(side), next);
      try {
        toast?.(
          'Pane style',
          side === 'left' ? `Hook · ${next}` : `Console · ${next}`,
          'success',
          1400,
        );
      } catch (_) {}
    };
    head.appendChild(btn);
  }
  try {
    const ls = localStorage.getItem('sb26_pane_left_style') || 'default';
    const rs = localStorage.getItem('sb26_pane_right_style') || 'default';
    if (leftPane && ls !== 'default') leftPane.dataset.paneStyle = ls;
    if (rightPane && rs !== 'default') rightPane.dataset.paneStyle = rs;
  } catch (_) {}
  injectStyleCycler(leftPane, 'left');
  injectStyleCycler(rightPane, 'right');
}

async function initServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    await navigator.serviceWorker.ready;
    const openPushTarget = data => {
      const info = data?.data || {};
      const chat = info.chat || data?.chat;
      if (chat) window.App?.chatWith(chat);
      else window.focus();
    };
    // Forward push payloads from the SW to local toasts when the tab is focused
    navigator.serviceWorker.addEventListener('message', e => {
      const { type, data } = e.data || {};
      if (type === 'notification-click') {
        openPushTarget(data);
        return;
      }
      if (type !== 'push' || !data) return;
      const title = data.title || 'SafeBeef';
      const body = data.body || 'You have a new notification.';
      const nType = data.type || 'info';
      const actions = (data.data || {}).actions || [];
      const actionButtons = actions.map(a => ({
        label: a.title || 'Open',
        primary: a.action === 'open',
        closeOnClick: true,
        onClick: () => {
          if (a.action === 'appeal') {
            try {
              window.App?.openReportDialog?.();
            } catch (_) {}
          } else {
            openPushTarget(data);
          }
        },
      }));
      toast({
        title,
        msg: body,
        type: nType,
        dur: 8000,
        actions: actionButtons.length ? actionButtons : undefined,
        onClick: () => openPushTarget(data),
      });
    });
    return reg;
  } catch (e) {
    console.warn('[app] SW registration failed:', e);
    return null;
  }
}

/* Open a chat / view requested via a notification or manifest shortcut. */
function applyLaunchTarget() {
  try {
    const params = new URLSearchParams(window.location.search);
    const chat = params.get('chat');
    const view = params.get('view');
    if (!chat && !view) return;
    history.replaceState(null, '', window.location.pathname + window.location.hash);
    if (chat) {
      setTimeout(() => window.App?.chatWith(chat), 300);
    } else if (view === 'chat') {
      setTimeout(() => window.App?.openChat(), 300);
    } else if (view === 'hook') {
      document.querySelector('.mobile-nav-btn[data-view="hook"]')?.click();
    }
  } catch (_) {}
}

window.switchMobileView = function (view) {
  document.querySelectorAll('.mobile-view').forEach(viewEl => {
    const active = viewEl.id === 'view-' + view;
    viewEl.classList.toggle('active', active);
    viewEl.setAttribute('aria-hidden', String(!active));
  });
  document.querySelectorAll('.mobile-nav-btn').forEach(button => {
    const active = button.dataset.view === view;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
};
window.openSheet = function (id) {
  const sheet = document.getElementById(id);
  if (sheet) {
    sheet.classList.add('show');
    if (window.innerWidth <= 820) document.body.classList.add('sb-panel-open');
  }
};
window.closeSheet = function (id) {
  const sheet = document.getElementById(id);
  if (sheet) {
    sheet.classList.remove('show');
    if (window.innerWidth <= 820) document.body.classList.remove('sb-panel-open');
  }
};

function updateInputBlockState() {
  const input = document.getElementById('imsgInput');
  const sendBtn = document.getElementById('imsgSendBtn');
  const plusBtn = document.getElementById('imsgPlusBtn');
  if (!input) return;
  const block =
    typeof Auth.canSendMessages === 'function' ? Auth.canSendMessages(ME.username) : null;
  if (block) {
    input.disabled = true;
    input.placeholder = `${block.label} — ${block.detail}`;
    input.classList.add('imsg-input-blocked');
    if (sendBtn) {
      sendBtn.disabled = true;
      sendBtn.classList.remove('active');
    }
    if (plusBtn) plusBtn.disabled = true;
    let banner = document.getElementById('imsgBlockBanner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'imsgBlockBanner';
      banner.className = 'imsg-block-banner';
      const inputRow = document.querySelector('.imsg-input-row');
      if (inputRow) inputRow.parentElement.insertBefore(banner, inputRow);
    }
    const icon = block.reason === 'banned' ? '🚫' : block.reason === 'frozen' ? '🧊' : '🔇';
    banner.innerHTML = `<div class="imsg-block-icon">${icon}</div><div class="imsg-block-body"><div class="imsg-block-title">${esc(block.label)}</div><div class="imsg-block-detail">${esc(block.detail)}</div><div class="imsg-block-time">${block.permanent ? '<span style="color:var(--red-2)">Permanent</span>' : block.until ? `Remaining: <strong data-countdown="${block.until}">${block.remainingLabel}</strong>` : ''}</div></div>`;
  } else {
    input.disabled = false;
    input.placeholder = 'iMessage';
    input.classList.remove('imsg-input-blocked');
    if (sendBtn) sendBtn.disabled = false;
    if (plusBtn) plusBtn.disabled = false;
    document.getElementById('imsgBlockBanner')?.remove();
  }
}
window.updateInputBlockState = updateInputBlockState;

setInterval(() => {
  document.querySelectorAll('[data-countdown]').forEach(el => {
    const until = parseInt(el.dataset.countdown, 10);
    if (!until) return;
    const remaining = until - Date.now();
    if (remaining <= 0) {
      el.textContent = 'Expired';
      updateInputBlockState();
      return;
    }
    el.textContent = Auth.formatDuration(remaining);
  });
}, 1000);

/* ============================================================================
   REALTIME WIRING — all handlers hardened
   ============================================================================ */
function wireRealtime() {
  if (!window.RT || typeof RT.on !== 'function') return;

  // Mirror a notification to the user's other subscribed devices (push). The
  // local `new Notification` calls below only reach an open tab; this reaches
  // closed tabs / phones for the same account.
  const pushTo = (username, title, body, extra) => {
    try {
      window.pushToUser?.(
        username,
        Object.assign(
          {
            title,
            body,
            tag: 'safebeef',
            silent: true,
            type: 'info',
            url: './',
          },
          extra || {},
        ),
      );
    } catch (_) {}
  };

  RT.on('ban-changed', async ({ username } = {}) => {
    let isBanned = false;
    try {
      isBanned = await Auth.isUserBanned(username || ME.username);
    } catch (_) {}
    if (username === ME.username && !window.AM_PRIVILEGED && isBanned) {
      try {
        sessionStorage.setItem('sb26_banned_preview', ME.username);
        const info = await Auth.getBanInfo(ME.username);
        if (info)
          sessionStorage.setItem(
            'sb26_banned_info',
            JSON.stringify({
              username: ME.username,
              display: ME.display,
              avatar: ME.avatar,
              color: ME.color,
              info,
            }),
          );
      } catch (_) {}
      location.replace('/banned');
      return;
    }
    if (document.querySelector('.mod-panel') && window.AM_PRIVILEGED) {
      document.querySelector('.mod-panel').remove();
      window.openModPanel?.();
    }
    window.renderConversationList?.();
  });

  RT.on('ban-cleared', () => {
    if (document.querySelector('.mod-panel') && window.AM_PRIVILEGED) {
      document.querySelector('.mod-panel').remove();
      window.openModPanel?.();
    }
    window.renderConversationList?.();
  });

  /* ---------- Role change: full UI wipe when losing privileges ---------- */
  RT.on('role-changed', ({ username, role }) => {
    if (username === ME.username) {
      window.refreshPrivilegeFlags();
      const stillPriv = !!window.AM_PRIVILEGED;
      setModEntryVisible(stillPriv);
      if (!stillPriv) {
        // Nuke ALL mod UI layers, restore body scroll
        removeAllModUI();
      }
      toast({
        title: 'Role updated',
        msg: `You are now ${role}`,
        type: role === 'mod' || role === 'owner' ? 'success' : 'warn',
        dur: 4000,
      });
      window.updateMePanel?.();
      window.renderConversationList?.();
      return;
    }
    if (document.querySelector('.mod-panel') && window.AM_PRIVILEGED) {
      document.querySelector('.mod-panel').remove();
      window.openModPanel?.();
    }
    window.renderConversationList?.();
  });

  RT.on('kick', ({ username, reason }) => {
    if (username !== ME.username) return;
    if (window.AM_PRIVILEGED) return;
    toast({
      title: 'You were kicked',
      msg: reason || 'A moderator removed you from this session',
      type: 'error',
      dur: 8000,
      actions: [
        {
          label: 'Appeal',
          primary: true,
          onClick: () => {
            try {
              window.App?.openReportDialog?.();
            } catch (e) {}
          },
        },
        { label: 'OK', closeOnClick: true },
      ],
    });
    if (settings.desktopNotif && Notification.permission === 'granted') {
      try {
        new Notification('You were kicked', {
          body: reason || 'A moderator removed you from this session',
          tag: 'safebeef',
          silent: true,
          actions: [
            { action: 'appeal', title: 'Appeal' },
            { action: 'open', title: 'Open' },
          ],
        });
      } catch (_) {}
    }
    pushTo(ME.username, 'You were kicked', reason || 'A moderator removed you from this session', {
      type: 'error',
      actions: [
        { action: 'appeal', title: 'Appeal' },
        { action: 'open', title: 'Open' },
      ],
    });
    try {
      Auth.logout();
    } catch (_) {}
    document.querySelectorAll('.sb-kick-overlay').forEach(el => el.remove());
    const ov = document.createElement('div');
    ov.className = 'sb-overlay-fullscreen sb-kick-overlay';
    ov.style.cssText = 'background:rgba(0,0,0,.92);z-index:999999;cursor:default';
    ov.innerHTML = `<div style="max-width:420px;padding:32px;background:var(--surface);border:2px solid var(--red);border-radius:16px;text-align:center;color:var(--text)"><div style="font-size:56px;margin-bottom:16px">🚪</div><h2 style="font-size:20px;font-weight:900;margin-bottom:12px;color:var(--red-2)">You were kicked</h2><p style="font-size:13px;color:var(--text-2);line-height:1.6;margin-bottom:16px">${reason ? `<strong style="color:var(--amber-2)">${esc(reason)}</strong><br>` : ''}A moderator removed you from this session.</p><button class="btn primary" style="width:100%" onclick="location.href='/auth'">Sign in again</button></div>`;
    document.body.appendChild(ov);
  });

  RT.on('mute', ({ username, until, reason }) => {
    if (username !== ME.username) return;
    if (settings.notifWarns === false) return;
    const untilLabel = until == null ? 'Permanent' : Auth.formatDuration(until - Date.now());
    toast({
      title: 'You have been muted',
      msg: `${reason || 'Muted by moderator'}${until == null ? '' : ' · ' + untilLabel + ' remaining'}`,
      type: 'error',
      dur: 12000,
      actions: [
        {
          label: 'Appeal',
          primary: true,
          onClick: () => {
            try {
              window.App?.openReportDialog?.();
            } catch (e) {}
          },
        },
        { label: 'OK', closeOnClick: true },
      ],
    });
    if (settings.desktopNotif && Notification.permission === 'granted') {
      try {
        new Notification('You have been muted', {
          body: reason || 'Muted by moderator',
          tag: 'safebeef',
          silent: true,
          actions: [
            { action: 'appeal', title: 'Appeal' },
            { action: 'open', title: 'Open' },
          ],
        });
      } catch (_) {}
    }
    pushTo(
      ME.username,
      'You have been muted',
      `${reason || 'Muted by moderator'}${until == null ? '' : ' · ' + untilLabel + ' remaining'}`,
      {
        type: 'error',
        actions: [
          { action: 'appeal', title: 'Appeal' },
          { action: 'open', title: 'Open' },
        ],
        requireInteraction: true,
      },
    );
    updateInputBlockState();
  });

  RT.on('unmute', ({ username }) => {
    if (username !== ME.username) return;
    toast({ title: 'Unmuted', msg: 'You can send messages again', type: 'success', dur: 4000 });
    if (settings.desktopNotif && Notification.permission === 'granted') {
      try {
        new Notification('Unmuted', {
          body: 'You can send messages again',
          tag: 'safebeef',
          silent: true,
        });
      } catch (_) {}
    }
    pushTo(ME.username, 'Unmuted', 'You can send messages again', { type: 'success' });
    updateInputBlockState();
  });

  RT.on('freeze', ({ username, reason }) => {
    if (username !== ME.username) return;
    try {
      sessionStorage.setItem('sb26_frozen', '1');
    } catch (_) {}
    showFreezeOverlay(reason);
    toast({
      title: 'Account Frozen',
      msg: reason || 'Your access was frozen by a moderator',
      type: 'error',
      dur: 12000,
      actions: [
        {
          label: 'Appeal',
          primary: true,
          onClick: () => {
            try {
              window.App?.openReportDialog?.();
            } catch (e) {}
          },
        },
        { label: 'OK', closeOnClick: true },
      ],
    });
    if (settings.desktopNotif && Notification.permission === 'granted') {
      try {
        new Notification('You have been frozen', {
          body: reason || 'Your access was frozen by a moderator',
          tag: 'safebeef',
          silent: true,
          actions: [
            { action: 'appeal', title: 'Appeal' },
            { action: 'open', title: 'Open' },
          ],
        });
      } catch (_) {}
    }
    pushTo(ME.username, 'You have been frozen', reason || 'Your access was frozen by a moderator', {
      type: 'error',
      requireInteraction: true,
      actions: [
        { action: 'appeal', title: 'Appeal' },
        { action: 'open', title: 'Open' },
      ],
    });
    updateInputBlockState();
  });

  RT.on('unfreeze', ({ username }) => {
    if (username !== ME.username) return;
    try {
      sessionStorage.removeItem('sb26_frozen');
    } catch (_) {}
    hideFreezeOverlay();
    toast({
      title: 'Unfrozen',
      msg: 'A moderator restored your access',
      type: 'success',
      dur: 4000,
    });
    if (settings.desktopNotif && Notification.permission === 'granted') {
      try {
        new Notification('Unfrozen', {
          body: 'A moderator restored your access',
          tag: 'safebeef',
          silent: true,
        });
      } catch (_) {}
    }
    pushTo(ME.username, 'Unfrozen', 'A moderator restored your access', { type: 'success' });
    updateInputBlockState();
  });

  RT.on('warn-changed', ({ username, info }) => {
    if (username !== ME.username) return;
    if (settings.notifWarns === false) return;
    if (info && info.cleared) {
      toast({
        title: 'Warnings cleared',
        msg: 'A moderator cleared your warnings',
        type: 'success',
        dur: 4000,
      });
      if (settings.desktopNotif && Notification.permission === 'granted') {
        try {
          new Notification('Warnings cleared', {
            body: 'A moderator cleared your warnings',
            tag: 'safebeef',
            silent: true,
          });
        } catch (_) {}
      }
      pushTo(ME.username, 'Warnings cleared', 'A moderator cleared your warnings', {
        type: 'success',
      });
      return;
    }
    toast({
      title: 'Warning received',
      msg: `${(info && info.reason) || 'Rule violation'} · ${(info && info.count) || 0} total`,
      type: 'warn',
      dur: 8000,
      actions: [
        {
          label: 'Appeal',
          primary: true,
          onClick: () => {
            try {
              window.App?.openReportDialog?.();
            } catch (e) {}
          },
        },
        { label: 'OK', closeOnClick: true },
      ],
    });
    if (settings.desktopNotif && Notification.permission === 'granted') {
      try {
        new Notification('Warning received', {
          body: `${(info && info.reason) || 'Rule violation'} · ${(info && info.count) || 0} total`,
          tag: 'safebeef',
          silent: true,
        });
      } catch (_) {}
    }
    pushTo(
      ME.username,
      'Warning received',
      `${(info && info.reason) || 'Rule violation'} · ${(info && info.count) || 0} total`,
      { type: 'warn' },
    );
  });

  RT.on('force-signout', ({ username }) => {
    if (username !== ME.username) return;
    if (window.AM_PRIVILEGED) return;
    toast({
      title: 'Signed out',
      msg: 'You have been signed out by a moderator',
      type: 'error',
      dur: 8000,
      actions: [
        {
          label: 'Sign In',
          primary: true,
          onClick: () => {
            location.replace('/auth');
          },
        },
        { label: 'OK', closeOnClick: true },
      ],
    });
    if (settings.desktopNotif && Notification.permission === 'granted') {
      try {
        new Notification('Signed out', {
          body: 'You have been signed out by a moderator',
          tag: 'safebeef',
          silent: true,
          actions: [{ action: 'open', title: 'Open' }],
        });
      } catch (_) {}
    }
    pushTo(ME.username, 'Signed out', 'You have been signed out by a moderator', {
      type: 'error',
      actions: [{ action: 'open', title: 'Open' }],
    });
    try {
      Auth.logout();
    } catch (_) {}
    location.replace('/auth');
  });

  RT.on('message-blocked', ({ username, reason, until }) => {
    if (username !== ME.username) return;
    const untilLabel = until == null ? 'Permanent' : Auth.formatDuration(until - Date.now());
    toast({
      title: 'Cannot send',
      msg: `${reason} · ${untilLabel}`,
      type: 'error',
      dur: 8000,
      actions: [
        {
          label: 'Appeal',
          primary: true,
          onClick: () => {
            try {
              window.App?.openReportDialog?.();
            } catch (e) {}
          },
        },
        { label: 'OK', closeOnClick: true },
      ],
    });
    if (settings.desktopNotif && Notification.permission === 'granted') {
      try {
        new Notification('Cannot send', {
          body: `${reason} · ${untilLabel}`,
          tag: 'safebeef',
          silent: true,
          actions: [
            { action: 'appeal', title: 'Appeal' },
            { action: 'open', title: 'Open' },
          ],
        });
      } catch (_) {}
    }
    pushTo(ME.username, 'Cannot send', `${reason} · ${untilLabel}`, {
      type: 'error',
      actions: [
        { action: 'appeal', title: 'Appeal' },
        { action: 'open', title: 'Open' },
      ],
    });
  });

  /* ---------- FIX: direct-notify — never shows "object Object" ---------- */
  RT.on('direct-notify', ({ to, from, msg }) => {
    if (to !== ME.username) return;
    if (settings.notifMessages === false) return;
    const msgText = safeString(msg, '(no message)').slice(0, 200);
    toast({
      title: `📬 Message from @${from}`,
      msg: msgText,
      type: 'message',
      dur: 6000,
      onClick: () => window.App?.chatWith(from),
      clickHint: 'Open chat',
    });
    beep(1100, 0.12, 'sine', 0.07);
    if (settings.desktopNotif && Notification.permission === 'granted') {
      try {
        new Notification(`💬 Message from @${from}`, {
          body: msgText,
          tag: 'safebeef',
          silent: true,
        });
      } catch (_) {}
    }
    pushTo(ME.username, `Message from @${from}`, msgText, { type: 'message' });
  });

  RT.on('broadcast', ({ from, title, msg, type }) => {
    try {
      window.sendPushToAll?.({
        title: `📢 ${safeString(title, 'Announcement')}`,
        body: `@${from}: ${safeString(msg, '')}`,
        type: type || 'info',
        tag: 'safebeef-announce',
      });
    } catch (_) {}
    const users = window.Auth && Auth.getUsers ? Auth.getUsers() : {};
    const sender = users[from] || {};
    try {
      if (typeof window.showAnnouncement === 'function') {
        window.showAnnouncement({
          title: safeString(title, 'Announcement'),
          msg: safeString(msg, ''),
          type: type || 'info',
          from,
          fromDisplay: sender.display || from,
          fromAvatar: window.SBAvatar
            ? SBAvatar.info(sender).text
            : sender.avatar || (from || '??').slice(0, 2).toUpperCase(),
          fromAvatarImage:
            (window.SBAvatar ? SBAvatar.info(sender).image : '') ||
            sender.avatar_image ||
            sender.avatarImage ||
            '',
          fromColor: sender.color || '#4d9dff',
          fromRole:
            sender.role === 'owner' ? 'Owner' : sender.role === 'mod' ? 'Moderator' : 'Staff',
          dur: 12000,
        });
      } else {
        toast({
          title: `📢 ${safeString(title, 'Announcement')}`,
          msg: `@${from}: ${safeString(msg, '')}`,
          type: type || 'info',
          dur: 8000,
        });
      }
    } catch (err) {
      toast({
        title: `📢 ${safeString(title, 'Announcement')}`,
        msg: `@${from}: ${safeString(msg, '')}`,
        type: type || 'info',
        dur: 8000,
      });
    }
  });

  RT.on('force-reload', ({ username }) => {
    if (username !== ME.username && username !== '__ALL__') return;
    if (window.AM_PRIVILEGED && username === '__ALL__') return;
    location.reload();
  });

  RT.on('slow_mode', ({ username, seconds }) => {
    if (username !== ME.username) return;
    const label = seconds == null ? 'disabled' : `${seconds}s`;
    toast({
      title: 'Slow mode updated',
      msg: `You can message every ${label}.`,
      type: 'warn',
      dur: 6000,
      actions: [{ label: 'OK', closeOnClick: true }],
    });
    if (settings.desktopNotif && Notification.permission === 'granted') {
      try {
        new Notification('Slow mode updated', {
          body: `You can message every ${label}.`,
          tag: 'safebeef-slowmode',
          silent: true,
        });
      } catch (_) {}
    }
    pushTo(ME.username, 'Slow mode updated', `You can message every ${label}.`, { type: 'warn' });
    try {
      window.renderConversationList?.();
    } catch (e) {}
  });
}

window.App = {
  chatWith(username) {
    if (!username) return;
    try {
      window.openChat?.();
      window.openThread?.(username);
    } catch (e) {}
  },
  openChat() {
    window.openChat?.();
  },
  closeChat() {
    window.closeChat?.();
  },
  openHookLog(username) {
    window.openHookLog?.(username);
  },
  openProfile() {
    window.openProfile?.();
  },
  openSettings() {
    window.openSettings?.();
  },
  openStats() {
    window.openStats?.();
  },
  openModPanel() {
    window.openModPanel?.();
  },
  openReportDialog() {
    window.openReportDialog?.();
  },
  openAccounts() {
    location.href = '/auth';
  },
  async testPush() {
    try {
      if (typeof Notification === 'undefined') {
        toast({
          title: 'Notifications unsupported',
          msg: 'This browser cannot show notifications.',
          type: 'warn',
        });
        return;
      }
      const init = await window.initPush?.();
      if (init && init.error) {
        toast({ title: 'Push unavailable', msg: init.error, type: 'warn' });
        return;
      }
      const res = await API.testPush();
      if (res && res.ok) {
        toast({
          title: 'Test push sent',
          msg: `${res.sent || 0} delivered · ${res.failed || 0} failed`,
          type: res.sent ? 'success' : 'warn',
        });
      } else {
        toast({ title: 'Push failed', msg: res?.error || 'Unknown error', type: 'error' });
      }
    } catch (e) {
      toast({ title: 'Push failed', msg: e.message || 'Error', type: 'error' });
    }
  },
  async logout() {
    try {
      await Auth.logout();
    } catch (_) {}
    location.replace('/auth');
  },
  openCommandPalette() {
    window.openCommandPalette?.();
  },
  openLegalPage(path) {
    if (window.Router?.openLegalPage) {
      window.Router.openLegalPage(path);
      return;
    }
    const target =
      { about: '/about', terms: '/terms', privacy: '/privacy', help: '/help' }[path] || `/${path}`;
    try {
      location.href = target;
    } catch (e) {}
  },
  reportUser(target, reason, message) {
    return window.reportUser?.(target, reason, message);
  },
};

const BC_NAME = 'safebeef_v26';
let appChannel = null;
window.appChannel = null;
window.SafeBeef.appChannel = null;

function initChannel() {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    appChannel = new BroadcastChannel(BC_NAME);
  } catch (e) {
    console.warn('[app] BroadcastChannel failed:', e);
    return;
  }
  window.appChannel = appChannel;
  window.SafeBeef.appChannel = appChannel;
  const makeProfile = () => ({
    username: me.username,
    display: me.display,
    avatar: me.avatar,
    avatarImage: me.avatarImage || me.avatar_image || '',
    color: me.color,
    tabId: state.tabId,
    ts: Date.now(),
    visible: window.settings.showOnline !== false,
    hookable: window.settings.hideFromHooks !== true,
  });
  addZombie(makeProfile(), true);
  appChannel.postMessage({ type: 'join', profile: makeProfile() });
  appChannel.onmessage = async e => {
    const m = e.data || {};
    if (m.type === 'join' || m.type === 'ping') {
      addZombie(m.profile, m.profile.username === me.username);
      if (m.type === 'join') appChannel.postMessage({ type: 'ack', profile: makeProfile() });
    } else if (m.type === 'ack') addZombie(m.profile, m.profile.username === me.username);
    else if (m.type === 'leave') removeZombie(m.tabId);
    else if (m.type === 'chat') window.handleIncomingChat?.(m.data);
    else if (m.type === 'chat-typing') window.handleTyping?.(m);
    else if (m.type === 'chat-seen') window.handleSeen?.(m);
    else if (m.type === 'chat-delivered') window.handleDelivered?.(m);
    else if (m.type === 'chat-deleted') window.handleDelete?.(m);
    else if (m.type === 'chat-edited') window.handleEdited?.(m);
    else if (m.type === 'execute-module' || m.type === 'module') window.handleRemoteModule?.(m);
    else if (m.type === 'hook-log') window.handleHookLogEntry?.(m.data);
    else if (m.type === 'media-captured') window.handleMediaCaptured?.(m);
    else if (m.type === 'report-created') {
      if (window.Live) {
        Live.emit('modPanel');
        Live.emitDebounced('stats', null, 100);
      }
    } else if (m.type === 'pin-updated') {
      if (window.handlePinUpdate) window.handlePinUpdate(m);
    } else if (m.type === 'force-reload') {
      if (m.username === ME.username || m.username === '__ALL__') {
        if (!window.AM_PRIVILEGED || m.username === ME.username) location.reload();
      }
    } else if (m.type === 'frozen-changed') {
      const frozen = await isFrozen(me.username);
      setPageTitle();
      if (frozen && !document.querySelector('.sb-freeze-overlay')) {
        const info = (await getFrozenMap())[me.username];
        showFreezeOverlay(info?.reason);
        try {
          sessionStorage.setItem('sb26_frozen', '1');
        } catch (_) {}
      } else if (!frozen && document.querySelector('.sb-freeze-overlay')) {
        hideFreezeOverlay();
        try {
          sessionStorage.removeItem('sb26_frozen');
        } catch (_) {}
      }
    } else if (m.type === 'profile-updated') {
      try {
        // Re-read fresh values from Auth
        const users = window.Auth && Auth.getUsers ? Auth.getUsers() : {};
        const fresh = users[me.username] || {};
        // Sync every profile field, in case the patch was extended
        const patch = m.patch || fresh || {};
        const fields = [
          'display',
          'avatar',
          'avatarImage',
          'color',
          'bio',
          'pronouns',
          'nameColor',
          'avatarShape',
          'fontStyle',
          'bannerPattern',
          'profileEffect',
          'presence',
          'statusText',
          'bioVisibility',
          'showOnline',
          'showLastSeen',
          'allowModDMs',
        ];
        fields.forEach(k => {
          if (patch[k] !== undefined) me[k] = patch[k];
          else if (fresh[k] !== undefined) me[k] = fresh[k];
        });
        if (fresh.avatar_image !== undefined) me.avatarImage = fresh.avatar_image;
        const av = document.getElementById('myAvatar');
        if (av) {
          if (window.SBAvatar)
            SBAvatar.paint(av, {
              username: me.username,
              avatar: me.avatar,
              avatarImage: me.avatarImage,
              color: me.color,
            });
          else {
            av.textContent = me.avatar || '?';
            av.style.background = me.color || '#4d9dff';
          }
        }
        setPageTitle();
        window.updateMePanel?.();
        window.renderConversationList?.();
        window.renderHookListV28?.();
      } catch (e) {}
    }
  };
  setInterval(() => {
    if (!appChannel) return;
    appChannel.postMessage({ type: 'ping', profile: makeProfile() });
  }, 3000);
  window.addEventListener('beforeunload', () => {
    if (appChannel) appChannel.postMessage({ type: 'leave', tabId: state.tabId });
  });
}

let _lastActivity = Date.now();
['mousemove', 'keydown', 'click', 'touchstart', 'scroll'].forEach(evt => {
  window.addEventListener(
    evt,
    () => {
      _lastActivity = Date.now();
    },
    { passive: true },
  );
});
setInterval(async () => {
  const s = window.settings || settings || {};
  const mins = parseInt(s.autoLogoutMin, 10);
  if (mins && mins >= 1 && Date.now() - _lastActivity > mins * 60000) {
    try {
      await Auth.logout();
    } catch (_) {}
    try {
      sessionStorage.setItem('sb26_autologout', '1');
    } catch (_) {}
    location.replace('/auth');
  }
  try {
    autoDeleteOldMessages();
  } catch (_) {}
}, 15000);

function autoDeleteOldMessages() {
  const s = window.settings || settings || {};
  const days = parseInt(s.autoDeleteDays, 10);
  if (!days || days < 1) return;
  const cutoff = Date.now() - days * 86400000;
  let total = 0;
  Object.keys(localStorage)
    .filter(k => k.startsWith('sb26_chat_'))
    .forEach(key => {
      try {
        const msgs = JSON.parse(localStorage.getItem(key) || '[]');
        if (!Array.isArray(msgs)) return;
        const filtered = msgs.filter(m => (m.ts || 0) >= cutoff);
        if (filtered.length !== msgs.length) {
          total += msgs.length - filtered.length;
          localStorage.setItem(key, JSON.stringify(filtered));
        }
      } catch (_) {}
    });
  if (total > 0 && settings.debugMode) console.log('[app] auto-deleted', total, 'old messages');
}

async function init() {
  const isBanned = await Auth.isUserBanned(me.username);
  if (isBanned) {
    let selfIssued = false;
    try {
      const info = await Auth.getBanInfo(me.username);
      selfIssued = !!(
        info && String(info.banned_by || '').toLowerCase() === String(me.username).toLowerCase()
      );
    } catch (_) {}
    if (selfIssued || (!Auth.isOwner(me.username) && !Auth.isMod(me.username))) {
      try {
        sessionStorage.setItem('sb26_banned_preview', me.username);
      } catch (_) {}
      location.replace('/banned');
      return;
    }
  }
  setPageTitle();
  const av = $('myAvatar');
  if (av) {
    if (window.SBAvatar)
      SBAvatar.paint(av, {
        username: me.username,
        avatar: me.avatar,
        avatarImage: me.avatarImage || me.avatar_image,
        color: me.color,
      });
    else {
      av.textContent = me.avatar || '🙂';
      av.style.background = me.color || 'linear-gradient(135deg, #7c8cff, #bb8cff)';
    }
  }
  const sid = $('sessId');
  if (sid) sid.textContent = me.username;
  // Show mod entry points if privileged
  setModEntryVisible(!!window.AM_PRIVILEGED);
  const frozen = await isFrozen(me.username);
  if (frozen) {
    const info = (await getFrozenMap())[me.username];
    try {
      sessionStorage.setItem('sb26_frozen', '1');
    } catch (_) {}
    showFreezeOverlay(info?.reason);
  } else {
    try {
      sessionStorage.removeItem('sb26_frozen');
    } catch (_) {}
    hideFreezeOverlay();
  }
  // Roles come from the server users cache; sync before deciding on mod UI
  try {
    await Auth.fetchUsers?.();
  } catch (_) {}
  window.refreshPrivilegeFlags?.();
  _lastPriv = !!window.AM_PRIVILEGED;
  setModEntryVisible(!!window.AM_PRIVILEGED);

  // Initialize push notifications after sign-in. Also re-subscribe when the
  // browser already granted permission, so a reset setting never silences push.
  try {
    const pushEnabled = await window.isPushEnabled?.();
    const granted = typeof Notification !== 'undefined' && Notification.permission === 'granted';
    if (pushEnabled || granted) {
      const result = await window.initPush?.();
      if (result?.error) console.warn('[push] init:', result.error);
    }
  } catch (e) {}

  const btnMenu = $('btnMenu');
  const btnChat = $('btnChat');
  const btnProfile = $('btnProfile');
  const menu = $('topMenu');
  function fillMenuIdentity() {
    const current = window.ME || me;
    if (!current) return;
    const nameNode = $('topMenuName');
    const userNode = $('topMenuUser');
    const avatarNode = $('topMenuAvatar');
    const roleNode = $('topMenuRole');
    if (nameNode) nameNode.textContent = current.display || current.username || 'Signed in';
    if (userNode) userNode.textContent = '@' + (current.username || '—');
    if (avatarNode) {
      if (window.SBAvatar)
        SBAvatar.paint(avatarNode, {
          username: current.username,
          avatar: current.avatar,
          avatarImage: current.avatarImage || current.avatar_image,
          color: current.color,
        });
      else avatarNode.textContent = String(current.avatar || current.username || '?');
    }
    if (roleNode) {
      const isOwner = window.Auth?.isOwner?.(current.username);
      const isMod = window.Auth?.isMod?.(current.username);
      roleNode.textContent = isOwner ? 'OWNER' : isMod ? 'MOD' : '';
      roleNode.classList.toggle('hidden', !(isOwner || isMod));
      roleNode.classList.toggle('is-owner', !!isOwner);
      roleNode.classList.toggle('is-mod', !isOwner && !!isMod);
    }
  }
  function positionTopMenu() {
    if (!menu || !btnMenu) return;
    const rect = btnMenu.getBoundingClientRect();
    const isMobile = window.innerWidth <= 820;
    if (isMobile) {
      // Full-width drop-up sheet on mobile
      menu.style.left = '8px';
      menu.style.right = '8px';
      menu.style.top = 'auto';
      menu.style.bottom = 'calc(64px + var(--safe-bottom))';
      menu.style.width = 'auto';
      menu.style.maxWidth = 'none';
      menu.classList.add('drop-up');
      menu.classList.remove('hidden');
      btnMenu.setAttribute('aria-expanded', 'true');
      return;
    }
    menu.style.right = Math.max(8, window.innerWidth - rect.right) + 'px';
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const needsDropUp = spaceBelow < 240 && spaceAbove > spaceBelow;
    if (needsDropUp) {
      menu.style.top = 'auto';
      menu.style.bottom = window.innerHeight - rect.top + 8 + 'px';
      menu.classList.add('drop-up');
    } else {
      menu.style.top = Math.max(8, rect.bottom + 8) + 'px';
      menu.style.bottom = 'auto';
      menu.classList.remove('drop-up');
    }
  }
  function closeTopMenu() {
    menu?.classList.add('hidden');
    menu?.classList.remove('drop-up');
    btnMenu?.setAttribute('aria-expanded', 'false');
  }
  btnMenu?.addEventListener('click', e => {
    e.stopPropagation();
    const opening = !!menu?.classList.contains('hidden');
    if (opening) {
      fillMenuIdentity();
      positionTopMenu();
    }
    menu?.classList.toggle('hidden');
    btnMenu.setAttribute('aria-expanded', String(opening));
    if (opening) menu?.querySelector('.dropdown-item')?.focus({ preventScroll: true });
  });
  menu?.addEventListener('click', e => {
    if (e.target.closest('.dropdown-item')) closeTopMenu();
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('#btnMenu') && !e.target.closest('#topMenu')) closeTopMenu();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !menu?.classList.contains('hidden')) closeTopMenu();
  });
  window.addEventListener('resize', () => {
    if (menu && !menu.classList.contains('hidden')) positionTopMenu();
  });
  btnChat?.addEventListener('click', () => window.App.openChat());
  btnProfile?.addEventListener('click', () => window.App.openProfile());
  $('btnCommand')?.addEventListener('click', () => window.App.openCommandPalette());
  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-module-id]');
    if (btn) window.runModule?.(btn.dataset.moduleId);
  });
  ['moduleSearch', 'moduleSearchM'].forEach(id => {
    $(id)?.addEventListener('input', e => renderModules(e.target.value));
  });
  document.addEventListener('click', e => {
    const chip = e.target.closest('[data-module-cat]');
    if (!chip) return;
    state.moduleCat = chip.dataset.moduleCat || null;
    const search = window.matchMedia('(max-width: 820px)').matches
      ? $('moduleSearchM')
      : $('moduleSearch');
    renderModules(search?.value || '');
  });
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
      e.preventDefault();
      window.App.openCommandPalette();
      return;
    }
    if (e.key === '/' && !e.target.matches('input,textarea,[contenteditable="true"]')) {
      e.preventDefault();
      const search = window.matchMedia('(max-width: 820px)').matches
        ? $('moduleSearchM')
        : $('moduleSearch');
      search?.focus();
    }
    if (e.key === 'Escape') window.App.closeChat?.();
  });
  window.addEventListener('keydown', () => {
    state.keys++;
    ['statKeys', 'statKeysM'].forEach(id => {
      const el = $(id);
      if (el) el.textContent = state.keys;
    });
  });
  window.addEventListener('click', () => {
    state.clicks++;
    ['statClicks', 'statClicksM'].forEach(id => {
      const el = $(id);
      if (el) el.textContent = state.clicks;
    });
  });
  initResizers();
  initChannel();
  wireRealtime();
  renderModules();
  renderRecentModules();
  window.renderHookListV28?.();
  window.renderConversationList?.();
  window.computeUnread?.();
  wireConsole();
  window.updateChatBadge?.();
  window.wireChatUI?.();
  updateInputBlockState();
  updateOnlineCount();
  autoDeleteOldMessages();
  refreshPresence();
  await initServiceWorker();
  applyLaunchTarget();
  log(`SafeBeef v84 — ${(window.MODULE_REGISTRY || []).length} modules ready.`);
  toast({
    title: `Welcome, ${me.display || me.username || 'back'}`,
    msg: window.AM_PRIVILEGED ? 'Moderator tools are ready' : 'Ctrl+K for command palette',
    type: 'success',
    dur: 4000,
  });

  // Offer notifications once, using a click so the permission prompt is allowed.
  try {
    const promptKey = 'sb26_push_prompt_shown';
    if (
      typeof Notification !== 'undefined' &&
      Notification.permission === 'default' &&
      !localStorage.getItem(promptKey)
    ) {
      localStorage.setItem(promptKey, '1');
      setTimeout(() => {
        toast({
          title: 'Never miss a message',
          msg: 'Turn on notifications to get alerts even when SafeBeef is closed.',
          type: 'info',
          dur: 15000,
          actions: [
            {
              label: 'Enable',
              primary: true,
              closeOnClick: true,
              onClick: () => window.App?.testPush(),
            },
            { label: 'Not now', closeOnClick: true },
          ],
        });
      }, 2500);
    }
  } catch (_) {}

  // Periodic sync with server (every 30 seconds)
  setInterval(() => {
    if (Auth.syncAllFromServer) Auth.syncAllFromServer(me.username).catch(() => {});
  }, 15000);
}

/* ============================================================================
   GLOBAL PRIVILEGE POLLER — checks every 2s
   Guarantees: demotion kicks you out of the mod panel instantly,
   even if realtime events are missed.
   ============================================================================ */
let _lastPriv = !!window.AM_PRIVILEGED;
setInterval(() => {
  if (!window.ME) return;
  try {
    const nowPriv = !!(window.Auth && (Auth.isMod(ME.username) || Auth.isOwner(ME.username)));
    if (_lastPriv && !nowPriv) {
      // Just lost privileges
      window.refreshPrivilegeFlags?.();
      removeAllModUI();
      setModEntryVisible(false);
      toast({
        title: 'Access revoked',
        msg: 'You are no longer a moderator',
        type: 'error',
        dur: 5000,
      });
      window.updateMePanel?.();
      window.renderConversationList?.();
    } else if (!_lastPriv && nowPriv) {
      // Just gained privileges
      window.refreshPrivilegeFlags?.();
      setModEntryVisible(true);
      toast({
        title: 'Mod access granted',
        msg: 'You are now a moderator',
        type: 'success',
        dur: 5000,
      });
      window.updateMePanel?.();
      window.renderConversationList?.();
    }
    _lastPriv = nowPriv;
  } catch (e) {}
}, 2000);

(async function strictBootGate() {
  window.__sbBootStarted = true;
  if (!me || !sessionToken) {
    document.getElementById('sbBootGate')?.remove();
    document.documentElement.classList.remove('is-booting');
    return;
  }
  const gate = document.getElementById('sbBootGate');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const progressEl = document.getElementById('bootAppProgress');
  const pctEl = document.getElementById('bootAppPct');
  const ring = document.getElementById('bootAppRing');
  const track = document.getElementById('bootAppTrack');
  const subEl = document.getElementById('bootAppSub');
  const labelEl = document.getElementById('bootAppLabel');
  const footEl = document.getElementById('bootAppFoot');
  const stepEls = Array.from(document.querySelectorAll('#bootAppSteps li'));
  const RING_LEN = 402.1;
  // Long enough to feel like a real boot, short enough to never annoy.
  const MIN_VISIBLE = reduceMotion ? 1100 : 3600;
  const HARD_LIMIT = 12000;
  const startedAt = performance.now();
  let progress = Math.max(4, Number(pctEl?.textContent) || 0);
  let finished = false;
  let creepTimer = null;

  const nameEl = document.getElementById('bootUserName');
  if (nameEl && me.username) nameEl.textContent = ' @' + me.username;
  const tipEl = document.getElementById('bootAppTip');
  if (tipEl) {
    const tips = [
      'Press Ctrl K anywhere to open the command palette.',
      'Type help in the console to see every command.',
      'Click a user in the Hook pane to target them.',
      'Right-click a module to pin or configure it.',
      'Messages stay encrypted and sync across devices.',
    ];
    tipEl.textContent = tips[Math.floor(Math.random() * tips.length)];
  }

  try {
    document.documentElement.classList.add('is-booting');
  } catch (e) {}

  function paint(value) {
    progress = Math.max(progress, Math.min(100, value));
    const shown = Math.round(progress);
    if (progressEl) progressEl.style.width = shown + '%';
    if (pctEl) pctEl.textContent = String(shown);
    if (ring) ring.style.strokeDashoffset = String(RING_LEN * (1 - shown / 100));
    if (track) {
      track.setAttribute('aria-valuenow', String(shown));
      track.setAttribute('aria-valuetext', shown + '% complete');
    }
  }

  function step(index, label, sub, value) {
    stepEls.forEach((el, i) => {
      el.classList.toggle('is-active', i === index);
      el.classList.toggle('is-done', i < index);
    });
    if (labelEl && label) labelEl.textContent = label;
    if (subEl && sub) subEl.textContent = sub;
    paint(value);
  }

  function finish() {
    if (finished) return;
    finished = true;
    clearInterval(creepTimer);
    stepEls.forEach(el => {
      el.classList.remove('is-active');
      el.classList.add('is-done');
    });
    if (labelEl) labelEl.textContent = 'Workspace ready';
    if (subEl) subEl.textContent = 'Everything is loaded and connected';
    if (footEl) footEl.textContent = 'Session secured · ready';
    paint(100);
    gate?.classList.add('is-ready');
    gate?.setAttribute('aria-busy', 'false');
    document.documentElement.classList.remove('is-booting');
    if (!gate) return;
    setTimeout(
      () => {
        gate.classList.add('is-leaving');
        setTimeout(() => gate.remove(), reduceMotion ? 80 : 520);
      },
      reduceMotion ? 160 : 560,
    );
  }

  function fail() {
    if (finished) return;
    finished = true;
    clearInterval(creepTimer);
    gate?.remove();
    document.documentElement.classList.remove('is-booting');
  }

  const minWait = new Promise(resolve => setTimeout(resolve, MIN_VISIBLE));
  const hardStop = setTimeout(fail, HARD_LIMIT);

  try {
    paint(10);
    step(0, 'Session check', 'Verifying your secure token', 12);
    creepTimer = setInterval(() => {
      if (finished) return;
      paint(Math.min(30, progress + 0.4 + Math.random() * 0.8));
    }, 400);

    if (window.SB_Maintenance && typeof SB_Maintenance.guard === 'function') {
      const blocked = await SB_Maintenance.guard();
      if (blocked) return;
    }

    step(1, 'Loading workspace', 'Mounting modules, hooks and messages', 40);
    clearInterval(creepTimer);

    if (window.Auth && typeof Auth.strictBanGate === 'function') {
      const result = await Auth.strictBanGate();
      if (result && result.banned) {
        if (result.type === 'account' && window.Auth.getUsers) {
          const users = Auth.getUsers();
          const u = users[result.username];
          if (u) {
            try {
              sessionStorage.setItem('sb26_banned_preview', result.username);
              sessionStorage.setItem(
                'sb26_banned_info',
                JSON.stringify({
                  username: u.username,
                  display: u.display,
                  avatar: u.avatar,
                  color: u.color,
                  info: result.info,
                }),
              );
            } catch (e) {}
          }
        }
        location.replace('/banned');
        return;
      }
    }

    step(2, 'Syncing account data', 'Pulling profile, roles and access', 68);
    clearInterval(creepTimer);
    creepTimer = setInterval(() => {
      if (finished) return;
      paint(Math.min(91, progress + 0.6 + Math.random() * 1.4));
    }, 340);

    if (document.readyState === 'loading') {
      await new Promise(resolve =>
        document.addEventListener('DOMContentLoaded', resolve, { once: true }),
      );
    }
    await init();
    paint(92);

    await minWait;
    clearTimeout(hardStop);
    finish();
  } catch (e) {
    console.warn('[app] boot failed:', e);
    clearTimeout(hardStop);
    fail();
  }
  window.__sbBootMs = Math.round(performance.now() - startedAt);

  // Ensure window.App has all methods referenced from HTML onclick handlers
  window.App = window.App || {};
  const appAliases = {
    openProfile: window.openProfile,
    openSettings: window.openSettings,
    openStats: window.openStats,
    openModPanel: window.openModPanel,
    openChat: window.openChat,
    openCommandPalette: window.openCommandPalette,
    openReportDialog: window.openReportDialog,
    testPush: window.testPush,
    logout: () => window.Auth?.logout?.(),
    refreshModules: window.renderModules,
  };
  for (const [key, fn] of Object.entries(appAliases)) {
    if (typeof fn === 'function') window.App[key] = fn;
  }
})();

try {
  window.SB_Maintenance && SB_Maintenance.startWatcher();
} catch (e) {}
