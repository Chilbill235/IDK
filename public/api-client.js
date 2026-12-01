/* ==========================================================================
   API Client — SafeBeef v84
   Unified server communication layer (Neon DB only, no localStorage)
   ========================================================================== */

(function () {
  'use strict';

  const API_BASE = '/__sb__';
  const TOKEN_KEY = 'sb26_token';
  const SESSION_KEY = 'sb26_session';

  function readStore(key) {
    try {
      const value = localStorage.getItem(key);
      if (value) return value;
    } catch (e) {}
    try {
      return sessionStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function writeStore(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (e) {}
    try {
      sessionStorage.setItem(key, value);
    } catch (e) {}
  }

  function dropStore(key) {
    try {
      localStorage.removeItem(key);
    } catch (e) {}
    try {
      sessionStorage.removeItem(key);
    } catch (e) {}
  }

  let authToken = readStore(TOKEN_KEY);
  let currentUsername = null;
  let redirectingToBanned = false;
  try {
    const raw = readStore(SESSION_KEY);
    if (raw) {
      try {
        const session = JSON.parse(raw);
        currentUsername = session && typeof session === 'object' ? session.username : raw;
      } catch (e) {
        currentUsername = raw;
      }
    }
  } catch (e) {}

  function setAuth(username, token) {
    currentUsername = username;
    authToken = token || null;
    if (token) writeStore(TOKEN_KEY, token);
    else dropStore(TOKEN_KEY);
  }

  function clearAuth() {
    currentUsername = null;
    authToken = null;
    dropStore(TOKEN_KEY);
  }

  function getAuthHeaders() {
    const h = { 'Content-Type': 'application/json' };
    if (authToken) h['Authorization'] = 'Bearer ' + authToken;
    if (window.SB_DEVICE_FP) h['X-SB-Fp'] = window.SB_DEVICE_FP;
    return h;
  }

  async function confirmSession() {
    if (!authToken) return false;
    try {
      const res = await fetch(API_BASE + '/auth/session', {
        headers: {
          Authorization: 'Bearer ' + authToken,
          ...(window.SB_DEVICE_FP ? { 'X-SB-Fp': window.SB_DEVICE_FP } : {}),
        },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      // A server hiccup must never be treated as an invalid session.
      if (!res.ok) return res.status >= 500 ? 'transient' : false;
      const data = await res.json().catch(() => null);
      return !!(data && data.session);
    } catch (e) {
      return 'transient';
    }
  }

  async function request(method, path, body, query, retried) {
    let url = API_BASE + path;
    if (query) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
      }
      const qs = params.toString();
      if (qs) url += '?' + qs;
    }
    const opts = {
      method,
      headers: getAuthHeaders(),
      credentials: 'same-origin',
    };
    const allowsBody = method !== 'GET' && method !== 'HEAD';
    if (allowsBody && body !== undefined && body !== null) opts.body = JSON.stringify(body);
    let res;
    try {
      res = await fetch(url, opts);
    } catch (networkError) {
      networkError.status = 0;
      throw networkError;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || 'Request failed');
      err.status = res.status;
      err.data = data;
      const isCredentialAttempt = /\/(login|signin|register|signup)$/.test(path);
      const onBannedPage = location.pathname === '/banned';
      const toBanned = () => {
        if (onBannedPage || redirectingToBanned) return;
        redirectingToBanned = true;
        location.replace('/banned');
      };
      if (res.status === 403) {
        if (data.code === 'ip_banned' || data.code === 'vpn_blocked') {
          try {
            sessionStorage.setItem('sb26_ip_banned_info', JSON.stringify(data.ban || data));
          } catch (e) {}
          toBanned();
        } else if (data.code === 'banned' && !isCredentialAttempt) {
          // The auth page handles a banned *login*; an already signed-in
          // session that is banned needs to land on the appeal page.
          try {
            sessionStorage.setItem('sb26_had_ban', '1');
          } catch (e) {}
          toBanned();
        } else if (data.code === 'frozen') {
          window.dispatchEvent(new CustomEvent('sb26:frozen', { detail: data }));
        }
      }
      const tokenAtRequest = opts.headers.Authorization;
      if (res.status === 401 && tokenAtRequest && !isCredentialAttempt) {
        // Confirm with the session endpoint before wiping a valid login. A
        // single failed proxy/CDN call must not sign the user out.
        const confirmed = await confirmSession();
        if (confirmed === true && !retried) {
          return request(method, path, body, query, true);
        }
        if (confirmed !== 'transient') {
          clearAuth();
          dropStore(SESSION_KEY);
          window.dispatchEvent(new CustomEvent('sb26:unauthorized'));
        }
      }
      throw err;
    }
    return data;
  }

  // ---- Auth ----
  async function register(data) {
    return request('POST', '/auth/register', data);
  }

  async function login(identifier, password, remember) {
    return request('POST', '/auth/login', { email: identifier, password, remember });
  }

  async function logout() {
    try {
      await request('POST', '/auth/logout');
    } catch (_) {}
    clearAuth();
  }

  async function getMe() {
    if (!currentUsername) return null;
    return request('GET', '/auth/me', null, { username: currentUsername });
  }

  async function updateMe(patch, username) {
    const u = username || currentUsername;
    if (!u) throw new Error('Not authenticated');
    return request('PATCH', '/auth/me', patch, { username: u });
  }

  async function getUser(username) {
    return request('GET', '/auth/users/' + encodeURIComponent(username));
  }

  async function getUsers() {
    return request('GET', '/auth/users');
  }

  // ---- Settings ----
  async function getSettings(username) {
    const u = username || currentUsername;
    if (!u) return {};
    return request('GET', '/auth/settings', null, { username: u });
  }

  async function saveSettings(settings, username) {
    const u = username || currentUsername;
    if (!u) throw new Error('Not authenticated');
    return request('PATCH', '/auth/settings', settings, { username: u });
  }

  // ---- Bans ----
  async function banUser(username, reason, durationKey, opts) {
    return request('POST', '/auth/ban', { username, reason, durationKey, ...opts });
  }

  async function unbanUser(username) {
    return request('POST', '/auth/unban', { username });
  }

  async function getBans() {
    return request('GET', '/auth/bans');
  }

  async function getBan(username) {
    return request('GET', '/auth/bans/' + encodeURIComponent(username));
  }

  // ---- Mutes ----
  async function muteUser(username, reason, durationKey) {
    return request('POST', '/auth/mute', { username, reason, durationKey });
  }

  async function unmuteUser(username) {
    return request('POST', '/auth/unmute', { username });
  }

  async function getMutes() {
    return request('GET', '/auth/mutes');
  }

  async function getAllMutes() {
    return request('GET', '/auth/mutes/all');
  }

  // ---- Frozen ----
  async function freezeUser(username, reason) {
    return request('POST', '/auth/freeze', { username, reason });
  }

  async function unfreezeUser(username) {
    return request('POST', '/auth/unfreeze', { username });
  }

  async function getAllFrozen() {
    return request('GET', '/auth/frozen/all');
  }

  async function getFrozen(username) {
    return request('GET', '/auth/frozen/' + encodeURIComponent(username));
  }

  // ---- Slowmode ----
  async function setSlowMode(username, seconds) {
    return request('POST', '/auth/slowmode', { username, seconds });
  }

  async function clearSlowMode(username) {
    return request('POST', '/auth/slowmode/clear', { username });
  }

  async function getAllSlowMode() {
    return request('GET', '/auth/slowmode/all');
  }

  async function getSlowMode(username) {
    return request('GET', '/auth/slowmode/' + encodeURIComponent(username));
  }

  // ---- Warnings ----
  async function warnUser(username, reason, opts) {
    return request('POST', '/auth/warn', { username, reason, ...opts });
  }

  async function getWarnings(username) {
    return request('GET', '/auth/warnings/' + encodeURIComponent(username));
  }

  async function getAllWarnings() {
    return request('GET', '/auth/warnings/all');
  }

  async function clearWarnings(username) {
    return request('POST', '/auth/warnings/' + encodeURIComponent(username) + '/clear');
  }

  // ---- IP Bans ----
  async function ipBan(data) {
    return request('POST', '/ip-ban/ban', data);
  }

  async function ipUnban(data) {
    return request('POST', '/ip-ban/unban', data);
  }

  async function listIPBans() {
    return request('GET', '/ip-ban/list');
  }

  async function checkSelfIP() {
    return request('GET', '/ip-ban/check-self');
  }

  // ---- Push ----
  async function getVapidKey() {
    return request('GET', '/push/vapid-public-key');
  }

  async function subscribePush(sub) {
    return request('POST', '/push/subscribe', sub);
  }

  async function unsubscribePush(endpoint) {
    return request('POST', '/push/unsubscribe', { endpoint });
  }

  async function testPush() {
    return request('POST', '/push/test');
  }

  async function sendPush(data) {
    return request('POST', '/push/send', data);
  }

  async function getSubscriptions() {
    return request('GET', '/push/subscriptions');
  }

  // ---- Maintenance ----
  async function getMaintenanceState() {
    return request('GET', '/auth/maintenance');
  }

  async function setMaintenanceState(state) {
    return request('PATCH', '/auth/maintenance', state);
  }

  // ---- Moderation info / cleanup ----
  async function getAdminInfo() {
    return request('GET', '/admin/info');
  }

  async function getUserDevice(username) {
    return request('GET', '/admin/user-device/' + encodeURIComponent(username));
  }

  async function purgeModeration(what) {
    return request('POST', '/admin/purge', { what });
  }

  // ---- Live Updates ----
  async function getChanges(since, limit) {
    return request('GET', '/changes', null, { since, limit });
  }

  async function getPresence() {
    return request('GET', '/presence');
  }

  async function touchPresence(username, opts) {
    return request('POST', '/presence/touch', { username, ...(opts || {}) });
  }

  // ---- Blocks ----
  async function getBlockedList(username) {
    const u = username || currentUsername;
    if (!u) return { blocked: [] };
    return request('GET', '/blocks', null, { username: u });
  }

  async function blockUser(blocked) {
    if (!currentUsername) throw new Error('Not authenticated');
    return request('POST', '/blocks', { username: currentUsername, blocked });
  }

  async function unblockUser(blocked) {
    if (!currentUsername) throw new Error('Not authenticated');
    return request('POST', '/blocks/unblock', { username: currentUsername, blocked });
  }

  // ---- Chat Messages ----
  async function getMessages(withUser, before, limit) {
    if (!currentUsername) throw new Error('Not authenticated');
    const q = { username: currentUsername, with: withUser };
    if (before) q.before = before;
    if (limit) q.limit = limit;
    return request('GET', '/chat/messages', null, q);
  }

  async function sendMessage(to, text, type, extra) {
    if (!currentUsername) throw new Error('Not authenticated');
    return request(
      'POST',
      '/chat/messages',
      { to, text, type, ...extra },
      { username: currentUsername },
    );
  }

  async function markRead(messageId) {
    return request('POST', '/chat/messages/' + messageId + '/read');
  }

  async function editMessage(messageId, text) {
    return request('PATCH', '/chat/messages/' + messageId, { text });
  }

  async function deleteMessage(messageId) {
    return request('DELETE', '/chat/messages/' + messageId);
  }

  // ---- Reports ----
  async function createReport(data) {
    return request('POST', '/reports', data);
  }

  async function getReports(status) {
    return request('GET', '/reports', null, { status });
  }

  async function resolveReport(id, action, decisionReason) {
    return request('POST', '/reports/' + id + '/resolve', { action, decisionReason });
  }

  // ---- Appeals (stored as marked reports) ----
  async function getAppeals(status) {
    return request('GET', '/appeals', null, { status });
  }

  async function createAppeal(data) {
    return request('POST', '/appeals', data);
  }

  // ---- Hook Logs (new endpoints needed) ----
  async function getHookLogs(username, before, limit) {
    const q = { username };
    if (before) q.before = before;
    if (limit) q.limit = limit;
    return request('GET', '/hooks/logs', null, q);
  }

  async function addHookLog(data) {
    return request('POST', '/hooks/logs', data);
  }

  async function dispatchModule(data) {
    return request('POST', '/hooks/dispatch', data);
  }

  // ---- User Preferences (new endpoints needed) ----
  async function getUserPrefs(username) {
    return request('GET', '/user/prefs', null, { username });
  }

  async function saveUserPrefs(username, prefs) {
    return request('PATCH', '/user/prefs', prefs, { username });
  }

  // ---- Pane Settings (new endpoints needed) ----
  async function getPaneSettings(username) {
    return request('GET', '/user/pane', null, { username });
  }

  async function savePaneSettings(username, settings) {
    return request('PATCH', '/user/pane', settings, { username });
  }

  // ---- Balance (new endpoints needed) ----
  async function getBalance(username) {
    return request('GET', '/user/balance', null, { username });
  }

  async function setBalance(username, amount) {
    return request('PATCH', '/user/balance', { username, amount });
  }

  // ---- Expose ----
  window.API = {
    setAuth,
    clearAuth,
    getAuth: () => currentUsername,
    getMaintenanceState,
    setMaintenanceState,
    getAdminInfo,
    getUserDevice,
    purgeModeration,
    register,
    login,
    logout,
    getMe,
    updateMe,
    getUser,
    getUsers,
    getSettings,
    saveSettings,
    banUser,
    unbanUser,
    getBans,
    getBan,
    muteUser,
    unmuteUser,
    getMutes,
    getAllMutes,
    freezeUser,
    unfreezeUser,
    getAllFrozen,
    getFrozen,
    setSlowMode,
    clearSlowMode,
    getAllSlowMode,
    getSlowMode,
    warnUser,
    getWarnings,
    getAllWarnings,
    clearWarnings,
    ipBan,
    ipUnban,
    listIPBans,
    checkSelfIP,
    getVapidKey,
    subscribePush,
    unsubscribePush,
    testPush,
    sendPush,
    getSubscriptions,
    getChanges,
    getPresence,
    touchPresence,
    getBlockedList,
    blockUser,
    unblockUser,
    getMessages,
    sendMessage,
    markRead,
    editMessage,
    deleteMessage,
    createReport,
    getReports,
    resolveReport,
    getAppeals,
    createAppeal,
    getHookLogs,
    addHookLog,
    dispatchModule,
    getUserPrefs,
    saveUserPrefs,
    getPaneSettings,
    savePaneSettings,
    getBalance,
    setBalance,
  };
})();
