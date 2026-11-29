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
  const usersCache = new Map();
  const moderationCache = { bans: {}, frozen: {}, mutes: {}, slowmode: {} };
  const lastMessageSent = new Map();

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
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      try {
        const value = JSON.parse(raw);
        return value && typeof value === 'object' ? value : { username: raw };
      } catch (e) {
        return { username: raw };
      }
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
      const users = res.users || [];
      usersCache.clear();
      users.forEach(user => { if (user?.username) usersCache.set(user.username, user); });
      return users;
    } catch (e) {
      console.error('[auth] fetchUsers failed:', e);
      return Array.from(usersCache.values());
    }
  }

  function getUsers() { return Object.fromEntries(usersCache); }

  async function saveUsers(users) {
    const list = Array.isArray(users) ? users : Object.values(users || {});
    const saved = [];
    for (const user of list) {
      if (!user?.username) continue;
      try {
        const res = await API.updateMe({
          display_name: user.display_name || user.display,
          avatar: user.avatar,
          color: user.color,
          bio: user.bio,
          pronouns: user.pronouns,
          bio_visibility: user.bio_visibility,
          show_online: user.show_online,
          show_last_seen: user.show_last_seen,
          allow_mod_dms: user.allow_mod_dms,
        }, user.username);
        if (res.user) { usersCache.set(user.username, res.user); saved.push(res.user); }
      } catch (e) { console.error('[auth] saveUsers failed:', e); }
    }
    return saved;
  }

  async function getUser(username) {
    try {
      const res = username ? await API.getUser(username) : await API.getMe();
      return res.user || null;
    } catch (e) {
      console.error('[auth] getUser failed:', e);
      return null;
    }
  }

  function isOwner(username) {
    if (!username) return false;
    const u = username.toLowerCase();
    return u === 'owner' || u === 'admin' || usersCache.get(username)?.role === ROLES.OWNER;
  }

  function isMod(username) {
    if (!username) return false;
    const u = username.toLowerCase();
    return u === 'owner' || u === 'mod' || u === 'admin' || [ROLES.OWNER, ROLES.MOD].includes(usersCache.get(username)?.role);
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
      moderationCache.bans = bans.users;
      return bans;
    } catch (e) {
      console.error('[auth] getBans failed:', e);
      return { users: {} };
    }
  }

  async function getBanInfo(username) {
    try {
      const res = await API.getBan(username);
      const ban = res.ban || null;
      if (ban) {
        moderationCache.bans[username] = {
          username,
          reason: ban.reason,
          bannedBy: ban.banned_by,
          bannedAt: ban.created_at,
          expiresAt: ban.expires_at,
          isPermanent: ban.is_permanent,
          isActive: ban.is_active,
        };
      }
      return ban;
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
      moderationCache.mutes = mutes;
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
      moderationCache.mutes = mutes;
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
      moderationCache.frozen = frozen;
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
      moderationCache.slowmode = slow;
      return slow;
    } catch (e) {
      console.error('[auth] getAllSlowMode failed:', e);
      return {};
    }
  }

  /* ---------- Permissions and session gates ---------- */
  function formatDuration(ms) {
    const value = Math.max(0, Number(ms) || 0);
    const seconds = Math.ceil(value / 1000);
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ${minutes % 60}m`;
    return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  }

  function canSendMessages(username) {
    const ban = moderationCache.bans[username];
    if (ban && ban.isActive !== false && (!ban.expiresAt || Number(ban.expiresAt) > Date.now())) {
      return { reason: 'banned', label: 'Account banned', detail: ban?.reason || 'Your account cannot send messages', permanent: ban?.isPermanent, until: ban?.expiresAt || null, remainingLabel: ban?.expiresAt ? formatDuration(Number(ban.expiresAt) - Date.now()) : '' };
    }
    const frozen = moderationCache.frozen[username];
    if (frozen) {
      return { reason: 'frozen', label: 'Account frozen', detail: frozen.reason || 'A moderator froze your account', permanent: true };
    }
    const mute = moderationCache.mutes[username];
    if (mute && (!mute.until || Number(mute.until) > Date.now())) {
      return { reason: 'muted', label: 'Muted', detail: mute.reason || 'A moderator muted your account', permanent: !mute.until, until: mute.until || null, remainingLabel: mute.until ? formatDuration(Number(mute.until) - Date.now()) : '' };
    }
    return null;
  }

  async function syncAllFromServer(username) {
    await Promise.allSettled([
      fetchUsers(),
      getBans(),
      getAllFrozen(),
      getAllMutes(),
      getAllSlowMode(),
      username ? getUser(username) : Promise.resolve(),
    ]);
    return { users: getUsers(), ...moderationCache };
  }

  async function strictBanGate(username = sessionUser()?.username) {
    if (!username) return { banned: false };
    const info = await getBanInfo(username);
    if (info && (!info.expires_at || Number(info.expires_at) > Date.now())) {
      moderationCache.bans[username] = { ...info, expiresAt: info.expires_at, isPermanent: info.is_permanent, isActive: info.is_active };
      return { banned: true, type: 'account', username, info };
    }
    try {
      const ip = await API.checkSelfIP();
      if (ip?.banned && ip.ban) return { banned: true, type: 'ip', username, info: ip.ban };
    } catch (e) {}
    return { banned: false };
  }

  async function canSendAtSlowMode(username) {
    try {
      const slow = await getSlowMode(username);
      if (!slow || !slow.seconds) return { ok: true };
      const interval = Number(slow.seconds) * 1000;
      const last = lastMessageSent.get(username) || 0;
      const remaining = Math.max(0, interval - (Date.now() - last));
      return { ok: remaining <= 0, remaining, seconds: slow.seconds };
    } catch (e) { return { ok: true }; }
  }

  function markMessageSent(username) { lastMessageSent.set(username, Date.now()); }

  /* ---------- Locks (sessionStorage only) ---------- */
  function getLock(username) {
    try { const raw = sessionStorage.getItem(LOCK_PREFIX + username); if (!raw) return null; return JSON.parse(raw); } catch (e) { return null; }
  }
  function setLock(username, tabId) {
    const payload = { tabId, ts: Date.now() };
    try { sessionStorage.setItem(LOCK_PREFIX + username, JSON.stringify(payload)); } catch (e) {}
    return payload;
  }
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
    if (res.user) {
      const user = { ...res.user, username: res.user.username || data.username, display: res.user.display_name || res.user.display || data.username };
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(user));
      sessionStorage.setItem(SESSION_KEY + '_ts', String(Date.now()));
      API.setAuth(user.username, res.token || res.session?.token || res.session?.access_token || '');
      if (data.remember) localStorage.setItem(REMEMBER_KEY, user.username);
      return { user };
    }
    return { error: res.error || 'Registration failed' };
  }

  async function login(identifier, password, remember) {
    const res = await API.login(identifier, password, remember);
    if (res.user) {
      const user = { ...res.user, username: res.user.username || identifier, display: res.user.display_name || res.user.display || identifier };
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(user));
      sessionStorage.setItem(SESSION_KEY + '_ts', String(Date.now()));
      API.setAuth(user.username, res.token || res.session?.token || res.session?.access_token || '');
      if (remember) localStorage.setItem(REMEMBER_KEY, user.username);
      else localStorage.removeItem(REMEMBER_KEY);
      return { user };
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

  /* ---------- Auth page initialization ---------- */
  async function initAuthPage() {
    try {
      const remembered = rememberedUsername();
      const loginUser = document.getElementById('loginUser');
      if (remembered && loginUser && !loginUser.value) loginUser.value = remembered;
      const rememberCb = document.getElementById('rememberMe');
      if (rememberCb && remembered) rememberCb.checked = true;
    } catch (e) { console.warn('[auth] prefill failed:', e); }

    const tabs = Array.from(document.querySelectorAll('.auth-tab'));
    const tablist = document.querySelector('.auth-tabs');

    function resetPasswordToggles() {
      document.querySelectorAll('.auth-pass-toggle').forEach(btn => {
        const input = document.getElementById(btn.dataset.target);
        if (input) input.type = 'password';
        btn.setAttribute('aria-pressed', 'false');
        btn.setAttribute('aria-label', 'Show password');
      });
    }

    function activateTab(tab, focus = false) {
      if (!tab) return;
      const isLogin = tab.dataset.tab === 'login';
      tabs.forEach(item => {
        const selected = item === tab;
        item.classList.toggle('on', selected);
        item.setAttribute('aria-selected', String(selected));
        item.tabIndex = selected ? 0 : -1;
      });
      if (tablist) tablist.dataset.active = isLogin ? 'login' : 'register';
      const loginForm = document.getElementById('loginForm');
      const registerForm = document.getElementById('registerForm');
      loginForm?.classList.toggle('hidden', !isLogin);
      registerForm?.classList.toggle('hidden', isLogin);
      loginForm?.setAttribute('aria-hidden', String(!isLogin));
      registerForm?.setAttribute('aria-hidden', String(isLogin));
      clearFieldError(document.getElementById('loginError'));
      clearFieldError(document.getElementById('registerError'));
      resetPasswordToggles();
      if (focus) tab.focus();
    }
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => activateTab(tab));
      tab.addEventListener('keydown', event => {
        let next = null;
        if (event.key === 'ArrowRight') next = tabs[(index + 1) % tabs.length];
        else if (event.key === 'ArrowLeft') next = tabs[(index - 1 + tabs.length) % tabs.length];
        else if (event.key === 'Home') next = tabs[0];
        else if (event.key === 'End') next = tabs[tabs.length - 1];
        if (next) { event.preventDefault(); activateTab(next, true); }
      });
    });

    document.querySelectorAll('.auth-pass-toggle').forEach(btn => {
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', () => {
        const inp = document.getElementById(btn.dataset.target);
        if (!inp) return;
        const show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        btn.setAttribute('aria-pressed', String(show));
        btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      });
    });

    const loginForm = document.getElementById('loginForm');
    if (loginForm) {
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('loginBtn');
        const errorEl = document.getElementById('loginError');
        const loginInput = document.getElementById('loginUser');
        const passInput = document.getElementById('loginPass');
        const username = loginInput.value.trim();
        const password = passInput.value;
        const remember = document.getElementById('rememberMe')?.checked || false;
        loginInput.setAttribute('aria-invalid', 'false');
        passInput.setAttribute('aria-invalid', 'false');
        if (!username || !password) {
          if (!username) loginInput.setAttribute('aria-invalid', 'true');
          if (!password) passInput.setAttribute('aria-invalid', 'true');
          showFieldError(errorEl, 'Username or email and password are required');
          return;
        }
        setLoading(btn, true);
        clearFieldError(errorEl);
        try {
          const res = await login(username, password, remember);
          if (res.user) {
            window.showToast?.({ title: 'Welcome back', msg: `Signed in as @${res.user.username || username}`, type: 'success', dur: 2500 });
            setTimeout(() => { location.replace('index.html'); }, 600);
          } else { showFieldError(errorEl, res.error || 'Login failed'); setLoading(btn, false); }
        } catch (err) { showFieldError(errorEl, err.message || 'Login failed'); setLoading(btn, false); }
      });
    }

    const registerForm = document.getElementById('registerForm');
    if (registerForm) {
      registerForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('registerBtn');
        const errorEl = document.getElementById('registerError');
        const userInput = document.getElementById('regUser');
        const emailInput = document.getElementById('regEmail');
        const passInput = document.getElementById('regPass');
        const username = userInput.value.trim();
        const email = emailInput.value.trim();
        const password = passInput.value;
        if (window.LegalConsent && !window.LegalConsent.isComplete()) {
          showFieldError(errorEl, 'Read the Terms of Service and Privacy Policy in full, then accept them to continue');
          window.LegalConsent.prompt();
          return;
        }
        [userInput, emailInput, passInput].forEach(input => input.setAttribute('aria-invalid', 'false'));
        if (!username || !email || !password) {
          if (!username) userInput.setAttribute('aria-invalid', 'true');
          if (!email) emailInput.setAttribute('aria-invalid', 'true');
          if (!password) passInput.setAttribute('aria-invalid', 'true');
          showFieldError(errorEl, 'Username, email, and password are required');
          return;
        }
        if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) {
          userInput.setAttribute('aria-invalid', 'true');
          showFieldError(errorEl, 'Username must be 3–24 letters, numbers, or underscores');
          return;
        }
        if (!emailInput.validity.valid) {
          emailInput.setAttribute('aria-invalid', 'true');
          showFieldError(errorEl, 'Enter a valid email address');
          return;
        }
        if (password.length < 6) {
          passInput.setAttribute('aria-invalid', 'true');
          showFieldError(errorEl, 'Password must be at least 6 characters');
          return;
        }
        setLoading(btn, true);
        clearFieldError(errorEl);
        try {
          const res = await register({ username, email, password, remember: false });
          if (res.user) {
            window.showToast?.({ title: 'Account created', msg: `Welcome, @${res.user.username || username}!`, type: 'success', dur: 2500 });
            setTimeout(() => { location.replace('index.html'); }, 800);
          } else { showFieldError(errorEl, res.error || 'Registration failed'); setLoading(btn, false); }
        } catch (err) { showFieldError(errorEl, err.message || 'Registration failed'); setLoading(btn, false); }
      });
    }

    document.querySelectorAll('#loginForm .auth-input').forEach(input => {
      input.addEventListener('input', () => {
        input.setAttribute('aria-invalid', 'false');
        clearFieldError(document.getElementById('loginError'));
      });
    });
    document.querySelectorAll('#registerForm .auth-input').forEach(input => {
      input.addEventListener('input', () => {
        input.setAttribute('aria-invalid', 'false');
        clearFieldError(document.getElementById('registerError'));
      });
    });
    initPasswordStrength();

    try { startHeartbeat(); } catch (e) { console.warn('[auth] heartbeat start failed:', e); }
  }

  function initPasswordStrength() {
    const pass = document.getElementById('regPass');
    const meter = document.getElementById('regPassStrength');
    const text = document.getElementById('passStrengthText');
    if (!pass || !meter || !text) return;
    const segments = Array.from(meter.querySelectorAll('.pass-strength-segment'));
    const labels = Array.from(meter.querySelectorAll('.pass-strength-labels span'));
    const LEVELS = [
      { label: 'Too short', color: 'var(--color-danger)' },
      { label: 'Weak', color: 'var(--color-danger)' },
      { label: 'Fair', color: 'var(--color-warning)' },
      { label: 'Good', color: 'var(--color-success)' },
      { label: 'Strong', color: 'var(--color-brand)' },
    ];

    function scorePassword(value) {
      let score = 0;
      if (value.length >= 6) score++;
      if (value.length >= 10) score++;
      if (/[A-Z]/.test(value)) score++;
      if (/[a-z]/.test(value)) score++;
      if (/[0-9]/.test(value)) score++;
      if (/[^A-Za-z0-9]/.test(value)) score++;
      return Math.min(4, score);
    }

    pass.addEventListener('input', () => {
      const value = pass.value;
      meter.hidden = !value;
      const score = value ? scorePassword(value) : 0;
      if (!value) {
        text.textContent = '';
        meter.style.removeProperty('--strength-color');
      } else {
        meter.style.setProperty('--strength-color', LEVELS[score].color);
        text.textContent = LEVELS[score].label;
      }
      segments.forEach((seg, i) => seg.classList.toggle('on', i < score));
      labels.forEach((label, i) => label.classList.toggle('active', i < score));
    });
  }

  /* ---------- UI helpers ---------- */
  function clearFieldError(el) {
    if (!el) return;
    el.textContent = '';
    el.hidden = true;
    el.classList.add('hidden');
    el.setAttribute('aria-hidden', 'true');
  }

  function showFieldError(el, msg) {
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    el.classList.remove('hidden');
    el.setAttribute('aria-hidden', 'false');
    const form = el.closest('form');
    if (!form) return;
    form.classList.remove('shake');
    void form.offsetWidth;
    form.classList.add('shake');
    setTimeout(() => form.classList.remove('shake'), 420);
  }

  function setLoading(btn, loading) {
    if (!btn) return;
    if (loading) {
      btn.classList.add('loading');
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
    } else {
      btn.classList.remove('loading');
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }
  }

  /* ---------- Heartbeat ---------- */
  function startHeartbeat() {
    if (window.__sb_heartbeat_started) return;
    window.__sb_heartbeat_started = true;
    setInterval(async () => {
      const u = sessionUser()?.username;
      if (!u) return;
      if (await isUserBanned(u)) {
        const banInfo = await getBanInfo(u);
        try { sessionStorage.setItem('sb26_banned_preview', u); sessionStorage.setItem('sb26_banned_info', JSON.stringify({ username: u, info: banInfo })); } catch (e) {}
        sessionStorage.removeItem(SESSION_KEY);
        sessionStorage.removeItem('sb26_token');
        location.replace('banned.html');
        return;
      }
      if (isSessionInvalidated(u)) {
        sessionStorage.removeItem(SESSION_KEY);
        sessionStorage.removeItem('sb26_token');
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
    getLock,
    setLock,
    clearLock,
    isSessionInvalidated,
    invalidateSession,
    clearInvalidation,
    rememberedUsername,
    startHeartbeat,
    fetchUsers,
    getUsers,
    saveUsers,
    getUser,
    formatDuration,
    canSendMessages,
    syncAllFromServer,
    strictBanGate,
    canSendAtSlowMode,
    markMessageSent,
    banUser,
    unbanUser,
    muteUser,
    unmuteUser,
    initAuthPage,
    showFieldError,
    setLoading,
  };
})();