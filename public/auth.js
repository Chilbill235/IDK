/* auth.js — SafeBeef v84 — Neon DB only, no localStorage */
'use strict';

window.Auth = (function () {
  const SESSION_KEY = 'sb26_session';
  const REMEMBER_KEY = 'sb26_remember';
  const LOCK_PREFIX = 'sb26_lock_';
  const INVALIDATED_KEY = 'sb26_session_invalidated';
  const HEARTBEAT_MS = 3000;
  const STALE_MS = 8000;
  const ROLES = { OWNER: 'owner', MOD: 'mod', USER: 'user' };

  /* ---------- Helpers ---------- */
  function hashPassword(password, salt) { return hash(salt + '::' + password + '::sb44'); }
  async function hash(s) {
    const enc = new TextEncoder().encode(s);
    const buf = await crypto.subtle.digest('SHA-256', enc);
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  /* ---------- Session (localStorage only for active session token) ---------- */
  function sessionUser() {
    try {
      const sid = sessionStorage.getItem(SESSION_KEY);
      if (!sid) return null;
      return sid;
    } catch (e) { return null; }
  }

  function current() { return sessionUser(); }

  function getTabId() {
    let tid = sessionStorage.getItem('sb26_tabid');
    if (!tid) { tid = 'TAB-' + Math.random().toString(36).slice(2, 10).toUpperCase(); sessionStorage.setItem('sb26_tabid', tid); }
    return tid;
  }

  /* ---------- Server API calls ---------- */
  async function fetchUsers() {
    try {
      const res = await API.getUsers();
      return res.users || [];
    } catch (e) {
      console.error('[auth] fetchUsers failed:', e);
      return [];
    }
  }

  async function getUser(username) {
    try {
      const res = await API.getMe();
      return res.user || null;
    } catch (e) {
      console.error('[auth] getUser failed:', e);
      return null;
    }
  }

  function isOwner(username) {
    if (!username) return false;
    const u = username.toLowerCase();
    return u === 'owner' || u === 'admin';
  }

  function isMod(username) {
    if (!username) return false;
    const u = username.toLowerCase();
    return u === 'owner' || u === 'mod' || u === 'admin';
  }

  function isPrivileged(username) { return isOwner(username) || isMod(username); }

  /* ---------- Bans (server only) ---------- */
  async function banUser(username, reason, durationKey, opts) {
    return API.banUser(username, reason, durationKey, opts);
  }

  async function unbanUser(username) {
    return API.unbanUser(username);
  }

  async function getBans() {
    try {
      const res = await API.getBans();
      const bans = { users: {} };
      if (res.bans) {
        for (const b of res.bans) {
          if (b.username && !b.username.startsWith('FP:') && !b.username.startsWith('ip:')) {
            bans.users[b.username] = {
              username: b.username,
              reason: b.reason,
              bannedBy: b.banned_by,
              bannedAt: b.created_at,
              expiresAt: b.expires_at,
              isPermanent: b.is_permanent,
              isActive: b.is_active,
            };
          }
        }
      }
      return bans;
    } catch (e) {
      console.error('[auth] getBans failed:', e);
      return { users: {} };
    }
  }

  async function getBanInfo(username) {
    try {
      const res = await API.getBan(username);
      return res.ban || null;
    } catch (e) {
      console.error('[auth] getBanInfo failed:', e);
      return null;
    }
  }

  /* ---------- Mutes (server only) ---------- */
  async function muteUser(username, reason, durationKey) {
    return API.muteUser(username, reason, durationKey);
  }

  async function unmuteUser(username) {
    return API.unmuteUser(username);
  }

  async function getMutes() {
    try {
      const res = await API.getMutes();
      const mutes = {};
      if (res.mutes) {
        for (const m of res.mutes) {
          mutes[m.username] = {
            username: m.username,
            reason: m.reason,
            mutedBy: m.muted_by,
            mutedAt: m.created_at,
            until: m.expires_at,
          };
        }
      }
      return mutes;
    } catch (e) {
      console.error('[auth] getMutes failed:', e);
      return {};
    }
  }

  async function getAllMutes() {
    try {
      const res = await API.getAllMutes();
      const mutes = {};
      if (res.mutes) {
        for (const m of res.mutes) {
          mutes[m.username] = {
            username: m.username,
            reason: m.reason,
            mutedBy: m.muted_by,
            mutedAt: m.created_at,
            until: m.expires_at,
          };
        }
      }
      return mutes;
    } catch (e) {
      console.error('[auth] getAllMutes failed:', e);
      return {};
    }
  }

  /* ---------- Warnings (server only) ---------- */
  async function addWarning(username, reason, warnedBy, expiresAt) {
    return API.warnUser(username, reason, { warnedBy, expiresAt });
  }

  async function getWarnings(username) {
    try {
      const res = await API.getWarnings(username);
      return res.warnings || [];
    } catch (e) {
      console.error('[auth] getWarnings failed:', e);
      return [];
    }
  }

  async function clearWarnings(username) {
    return API.clearWarnings(username);
  }

  /* ---------- Frozen (server only) ---------- */
  async function freezeUser(username, reason, frozenBy) {
    return API.freezeUser(username, reason);
  }

  async function unfreezeUser(username) {
    return API.unfreezeUser(username);
  }

  async function isFrozen(username) {
    try {
      const res = await API.getFrozen(username);
      return !!res.frozen;
    } catch (e) {
      console.error('[auth] isFrozen failed:', e);
      return false;
    }
  }

  async function getAllFrozen() {
    try {
      const res = await API.getAllFrozen();
      const frozen = {};
      if (res.frozen) {
        for (const f of res.frozen) {
          frozen[f.username] = { username: f.username, reason: f.reason, frozenBy: f.frozen_by, frozenAt: f.created_at };
        }
      }
      return frozen;
    } catch (e) {
      console.error('[auth] getAllFrozen failed:', e);
      return {};
    }
  }

  /* ---------- Slow mode (server only) ---------- */
  async function setSlowMode(username, seconds) {
    return API.setSlowMode(username, seconds);
  }

  async function clearSlowMode(username) {
    return API.clearSlowMode(username);
  }

  async function getSlowMode(username) {
    try {
      const res = await API.getSlowMode(username);
      return res.slowmode || null;
    } catch (e) {
      console.error('[auth] getSlowMode failed:', e);
      return null;
    }
  }

  async function getAllSlowMode() {
    try {
      const res = await API.getAllSlowMode();
      const slow = {};
      if (res.slowmode) {
        for (const s of res.slowmode) {
          slow[s.username] = { username: s.username, seconds: s.seconds, since: s.since, setBy: s.set_by };
        }
      }
      return slow;
    } catch (e) {
      console.error('[auth] getAllSlowMode failed:', e);
      return {};
    }
  }

  /* ---------- Anti-cheat (server only - simplified) ---------- */
  async function getAntiCheatState() { return {}; }
  async function saveAntiCheatState(s) { return {}; }

  /* ---------- Whitelist (server only) ---------- */
  async function getWhitelist() { return []; }

  /* ---------- Locks (sessionStorage only) ---------- */
  function getLock(username) {
    try { const raw = sessionStorage.getItem(LOCK_PREFIX + username); if (!raw) return null; return JSON.parse(raw); } catch (e) { return null; }
  }
  function setLock(username, tabId) { const payload = { tabId, ts: Date.now() }; sessionStorage.setItem(LOCK_PREFIX + username, JSON.stringify(payload)); return payload; }
  function clearLock(username) { sessionStorage.removeItem(LOCK_PREFIX + username); }

  /* ---------- Session invalidation (sessionStorage only) ---------- */
  function isSessionInvalidated(username) {
    try {
      const inv = JSON.parse(sessionStorage.getItem(INVALIDATED_KEY) || '{}');
      return !!inv[username];
    } catch (e) { return false; }
  }

  function invalidateSession(username) {
    try {
      const inv = JSON.parse(sessionStorage.getItem(INVALIDATED_KEY) || '{}');
      inv[username] = true;
      sessionStorage.setItem(INVALIDATED_KEY, JSON.stringify(inv));
    } catch (e) {}
  }

  function clearInvalidation(username) {
    try {
      const inv = JSON.parse(sessionStorage.getItem(INVALIDATED_KEY) || '{}');
      delete inv[username];
      sessionStorage.setItem(INVALIDATED_KEY, JSON.stringify(inv));
    } catch (e) {}
  }

  /* ---------- Remember me (localStorage) ---------- */
  function rememberedUsername() { try { return localStorage.getItem(REMEMBER_KEY); } catch (e) { return null; } }

  /* ---------- User registration/login ---------- */
  async function register(data) {
    const res = await API.register(data);
    return res;
  }

  async function login(username, password, remember) {
    const res = await API.login(username, password, remember);
    if (res.user) {
      sessionStorage.setItem(SESSION_KEY, res.user.username);
      sessionStorage.setItem(SESSION_KEY + '_ts', String(Date.now()));
      if (remember) localStorage.setItem(REMEMBER_KEY, res.user.username);
      else localStorage.removeItem(REMEMBER_KEY);
      return { user: res.user };
    }
    return { error: res.error || 'Login failed' };
  }

  async function logout() {
    try { await API.logout(); } catch (_) {}
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SESSION_KEY + '_ts');
    localStorage.removeItem(REMEMBER_KEY);
    window.location.replace('auth.html');
  }

  /* ---------- Heartbeat ---------- */
  function startHeartbeat() {
    if (window.__sb_heartbeat_started) return;
    window.__sb_heartbeat_started = true;
    setInterval(async () => {
      const u = sessionStorage.getItem(SESSION_KEY);
      if (!u) return;
      if (await isUserBanned(u)) {
        const banInfo = await getBanInfo(u);
        try { sessionStorage.setItem('sb26_banned_preview', u); sessionStorage.setItem('sb26_banned_info', JSON.stringify({ username: u, info: banInfo })); } catch (e) {}
        sessionStorage.removeItem(SESSION_KEY);
        location.replace('banned.html');
        return;
      }
      if (isSessionInvalidated(u)) {
        sessionStorage.removeItem(SESSION_KEY);
        if (typeof window.__sbOnKicked === 'function') window.__sbOnKicked(u);
        return;
      }
      if (!isPrivileged(u)) {
        const mutes = await getMutes();
        if (mutes[u] && mutes[u].until != null && Date.now() >= mutes[u].until) {
          await unmuteUser(u);
        }
      }
      try { await API.touchPresence(u); } catch (_) {}
    }, HEARTBEAT_MS);
  }

  async function isUserBanned(username) {
    try {
      const res = await API.getBan(username);
      return res.ban && res.ban.is_active;
    } catch (e) {
      return false;
    }
  }

  async function getBanInfo(username) {
    try {
      const res = await API.getBan(username);
      return res.ban || null;
    } catch (e) {
      console.error('[auth] getBanInfo failed:', e);
      return null;
    }
  }

  /* ---------- Expose ---------- */
  return {
    ROLES,
    current,
    getTabId,
    register,
    login,
    logout,
    isOwner,
    isMod,
    isPrivileged,
    isUserBanned,
    getBanInfo,
    getBans,
    getMutes,
    getAllMutes,
    addWarning,
    getWarnings,
    clearWarnings,
    freezeUser,
    unfreezeUser,
    isFrozen,
    getAllFrozen,
    setSlowMode,
    clearSlowMode,
    getSlowMode,
    getAllSlowMode,
    getWhitelist,
    getAntiCheatState,
    saveAntiCheatState,
    getLock,
    setLock,
    clearLock,
    isSessionInvalidated,
    invalidateSession,
    clearInvalidation,
    rememberedUsername,
    startHeartbeat,
    fetchUsers,
    getUser,
    banUser,
    unbanUser,
    muteUser,
    unmuteUser,
  };
})();