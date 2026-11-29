/* ==========================================================================
   API Client — SafeBeef v84
   Unified server communication layer (Neon DB only, no localStorage)
   ========================================================================== */

(function () {
  'use strict';

  const API_BASE = '/__sb__';
  let authToken = null;
  try { authToken = sessionStorage.getItem('sb26_token'); } catch (e) {}
  let currentUsername = null;
  try {
    const raw = sessionStorage.getItem('sb26_session');
    if (raw) {
      try {
        const session = JSON.parse(raw);
        currentUsername = session && typeof session === 'object' ? session.username : raw;
      } catch (e) { currentUsername = raw; }
    }
  } catch (e) {}

  function setAuth(username, token) {
    currentUsername = username;
    authToken = token || null;
    try {
      if (token) sessionStorage.setItem('sb26_token', token);
      else sessionStorage.removeItem('sb26_token');
    } catch (e) {}
  }

  function clearAuth() {
    currentUsername = null;
    authToken = null;
    try { sessionStorage.removeItem('sb26_token'); } catch (e) {}
  }

  function getAuthHeaders() {
    const h = { 'Content-Type': 'application/json' };
    if (authToken) h['Authorization'] = 'Bearer ' + authToken;
    return h;
  }

  async function request(method, path, body, query) {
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
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || 'Request failed');
      err.status = res.status;
      err.data = data;
      const isCredentialAttempt = /\/(login|signin|register|signup)$/.test(path);
      if (res.status === 401 && authToken && !isCredentialAttempt) {
        clearAuth();
        try { sessionStorage.removeItem('sb26_session'); } catch (e) {}
        window.dispatchEvent(new CustomEvent('sb26:unauthorized'));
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
    try { await request('POST', '/auth/logout'); } catch (_) {}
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

  // ---- Live Updates ----
  async function getChanges(since, limit) {
    return request('GET', '/changes', null, { since, limit });
  }

  async function getPresence() {
    return request('GET', '/presence');
  }

  async function touchPresence(username) {
    return request('POST', '/presence/touch', { username });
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
    return request('POST', '/chat/messages', { to, text, type, ...extra }, { username: currentUsername });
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
    getUserPrefs,
    saveUserPrefs,
    getPaneSettings,
    savePaneSettings,
    getBalance,
    setBalance,
  };
})();