/* auth.js — SafeBeef v84 — Neon DB only, no localStorage */
'use strict';

window.Auth = (function () {
  const SESSION_KEY = 'sb26_session';
  const REMEMBER_KEY = 'sb26_remember';
  const LOCK_PREFIX = 'sb26_lock_';
  const INVALIDATED_KEY = 'sb26_session_invalidated';
  const HEARTBEAT_MS = 3000;
  const ROLES = { OWNER: 'owner', MOD: 'mod', USER: 'user' };
  const usersCache = new Map();
  const moderationCache = { bans: {}, frozen: {}, mutes: {}, slowmode: {} };
  const lastMessageSent = new Map();

  /* ---------- Helpers ---------- */

  /* ---------- Session (persisted so reloads and new tabs stay signed in) ---------- */
  function getStored(key) {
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

  function setStored(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (e) {}
    try {
      sessionStorage.setItem(key, value);
    } catch (e) {}
  }

  function removeStored(key) {
    try {
      localStorage.removeItem(key);
    } catch (e) {}
    try {
      sessionStorage.removeItem(key);
    } catch (e) {}
  }

  function sessionUser() {
    try {
      const raw = getStored(SESSION_KEY);
      if (!raw) return null;
      try {
        const value = JSON.parse(raw);
        if (value && typeof value === 'object') {
          // Always expose a display name so the UI never renders "undefined"
          // after a ban is lifted or a partial session was persisted.
          if (!value.display) value.display = value.display_name || value.username || '';
          if (!value.username && value.display) value.username = value.display;
          return value;
        }
        return { username: raw, display: raw };
      } catch (e) {
        return { username: raw, display: raw };
      }
    } catch (e) {
      return null;
    }
  }

  function rememberSession(user) {
    setStored(SESSION_KEY, JSON.stringify(user));
    setStored(SESSION_KEY + '_ts', String(Date.now()));
  }

  function forgetSession() {
    removeStored(SESSION_KEY);
    removeStored(SESSION_KEY + '_ts');
    removeStored('sb26_token');
  }

  function current() {
    return sessionUser();
  }

  function getTabId() {
    let tid = sessionStorage.getItem('sb26_tabid');
    if (!tid) {
      tid = 'TAB-' + Math.random().toString(36).slice(2, 10).toUpperCase();
      sessionStorage.setItem('sb26_tabid', tid);
    }
    return tid;
  }

  /* ---------- Server API calls ---------- */
  async function fetchUsers() {
    try {
      const res = await API.getUsers();
      const users = res.users || [];
      usersCache.clear();
      users.forEach(user => {
        if (user?.username) usersCache.set(user.username, user);
      });
      return users;
    } catch (e) {
      console.error('[auth] fetchUsers failed:', e);
      return Array.from(usersCache.values());
    }
  }

  function getUsers() {
    return Object.fromEntries(usersCache);
  }

  async function saveUsers(users) {
    const list = Array.isArray(users) ? users : Object.values(users || {});
    const saved = [];
    for (const user of list) {
      if (!user?.username) continue;
      try {
        const res = await API.updateMe(
          {
            display_name: user.display_name || user.display,
            avatar: user.avatar,
            avatar_image: user.avatar_image || user.avatarImage || null,
            color: user.color,
            bio: user.bio,
            pronouns: user.pronouns,
            bio_visibility: user.bio_visibility,
            show_online: user.show_online,
            show_last_seen: user.show_last_seen,
            allow_mod_dms: user.allow_mod_dms,
          },
          user.username,
        );
        if (res.user) {
          usersCache.set(user.username, res.user);
          saved.push(res.user);
        }
      } catch (e) {
        console.error('[auth] saveUsers failed:', e);
      }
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
    return (
      u === 'owner' ||
      u === 'mod' ||
      u === 'admin' ||
      [ROLES.OWNER, ROLES.MOD].includes(usersCache.get(username)?.role)
    );
  }

  function isPrivileged(username) {
    return isOwner(username) || isMod(username);
  }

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
  async function freezeUser(username, reason, _frozenBy) {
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
          frozen[f.username] = {
            username: f.username,
            reason: f.reason,
            frozenBy: f.frozen_by,
            frozenAt: f.created_at,
          };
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
          slow[s.username] = {
            username: s.username,
            seconds: s.seconds,
            since: s.since,
            setBy: s.set_by,
          };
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
      return {
        reason: 'banned',
        label: 'Account banned',
        detail: ban?.reason || 'Your account cannot send messages',
        permanent: ban?.isPermanent,
        until: ban?.expiresAt || null,
        remainingLabel: ban?.expiresAt ? formatDuration(Number(ban.expiresAt) - Date.now()) : '',
      };
    }
    const frozen = moderationCache.frozen[username];
    if (frozen) {
      return {
        reason: 'frozen',
        label: 'Account frozen',
        detail: frozen.reason || 'A moderator froze your account',
        permanent: true,
      };
    }
    const mute = moderationCache.mutes[username];
    if (mute && (!mute.until || Number(mute.until) > Date.now())) {
      return {
        reason: 'muted',
        label: 'Muted',
        detail: mute.reason || 'A moderator muted your account',
        permanent: !mute.until,
        until: mute.until || null,
        remainingLabel: mute.until ? formatDuration(Number(mute.until) - Date.now()) : '',
      };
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
      moderationCache.bans[username] = {
        ...info,
        expiresAt: info.expires_at,
        isPermanent: info.is_permanent,
        isActive: info.is_active,
      };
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
    } catch (e) {
      return { ok: true };
    }
  }

  function markMessageSent(username) {
    lastMessageSent.set(username, Date.now());
  }

  /* ---------- Locks (sessionStorage only) ---------- */
  function getLock(username) {
    try {
      const raw = sessionStorage.getItem(LOCK_PREFIX + username);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }
  function setLock(username, tabId) {
    const payload = { tabId, ts: Date.now() };
    try {
      sessionStorage.setItem(LOCK_PREFIX + username, JSON.stringify(payload));
    } catch (e) {}
    return payload;
  }
  function clearLock(username) {
    sessionStorage.removeItem(LOCK_PREFIX + username);
  }

  /* ---------- Session invalidation (sessionStorage only) ---------- */
  function isSessionInvalidated(username) {
    try {
      const inv = JSON.parse(sessionStorage.getItem(INVALIDATED_KEY) || '{}');
      return !!inv[username];
    } catch (e) {
      return false;
    }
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
  function rememberedUsername() {
    try {
      return localStorage.getItem(REMEMBER_KEY);
    } catch (e) {
      return null;
    }
  }

  /* ---------- User registration/login ---------- */
  async function register(data) {
    const res = await API.register(data);
    if (res.user) {
      const user = {
        ...res.user,
        username: res.user.username || data.username,
        display: res.user.display_name || res.user.display || data.username,
      };
      rememberSession(user);
      API.setAuth(
        user.username,
        res.token || res.session?.token || res.session?.access_token || '',
      );
      if (data.remember) localStorage.setItem(REMEMBER_KEY, user.username);
      return { user };
    }
    return { error: res.error || 'Registration failed' };
  }

  async function login(identifier, password, remember) {
    const res = await API.login(identifier, password, remember);
    if (res.user) {
      const user = {
        ...res.user,
        username: res.user.username || identifier,
        display: res.user.display_name || res.user.display || identifier,
      };
      rememberSession(user);
      API.setAuth(
        user.username,
        res.token || res.session?.token || res.session?.access_token || '',
      );
      if (remember) localStorage.setItem(REMEMBER_KEY, user.username);
      else localStorage.removeItem(REMEMBER_KEY);
      return { user };
    }
    return { error: res.error || 'Login failed' };
  }

  function routeToBanned(data, fallbackName) {
    const ban = data?.ban || null;
    const user = data?.user || null;
    const name = user?.username || fallbackName || '';
    try {
      if (data?.token || data?.session) {
        const session = { ...(user || {}), username: name };
        rememberSession(session);
        API.setAuth(name, data.token || data.session?.token || data.session?.access_token || '');
      }
      sessionStorage.setItem('sb26_banned_preview', name);
      if (ban) {
        sessionStorage.setItem(
          'sb26_banned_info',
          JSON.stringify({
            username: name,
            display: user?.display_name || user?.display || name,
            avatar: user?.avatar,
            color: user?.color,
            info: ban,
          }),
        );
      }
    } catch (_) {}
    window.showToast?.({
      title: 'Account restricted',
      msg: 'Taking you to your restriction details…',
      type: 'error',
      dur: 2600,
    });
    setTimeout(() => location.replace('/banned'), 220);
  }

  async function logout() {
    try {
      await API.logout();
    } catch (_) {}
    forgetSession();
    localStorage.removeItem(REMEMBER_KEY);
    window.location.replace('/auth');
  }

  /* ---------- Auth page initialization ---------- */
  async function initAuthPage() {
    try {
      const remembered = rememberedUsername();
      const loginUser = document.getElementById('loginUser');
      if (remembered && loginUser && !loginUser.value) loginUser.value = remembered;
      const rememberCb = document.getElementById('rememberMe');
      if (rememberCb && remembered) rememberCb.checked = true;
    } catch (e) {
      console.warn('[auth] prefill failed:', e);
    }

    const tabs = Array.from(document.querySelectorAll('.auth-tab'));
    const tablist = document.querySelector('.auth-tabs');
    const authCard = document.getElementById('authCard');
    const formsWrap = document.getElementById('authForms');
    const heroSub = document.getElementById('heroSub');
    const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function setHeroSub(isLogin) {
      if (!heroSub) return;
      const text = isLogin
        ? 'Sign in to continue to the pentest simulator.'
        : 'Create your operator account to enter the simulator.';
      if (heroSub.textContent === text) return;
      if (reduceMotion()) {
        heroSub.textContent = text;
        return;
      }
      heroSub.classList.add('is-swap');
      setTimeout(() => {
        heroSub.textContent = text;
        heroSub.classList.remove('is-swap');
      }, 150);
    }

    function morphForms(nextForm, from) {
      if (!formsWrap || !nextForm || !from) return;
      formsWrap.style.height = from + 'px';
      formsWrap.classList.add('is-morphing');
      const to = nextForm.offsetHeight;
      void formsWrap.offsetHeight;
      formsWrap.style.height = to + 'px';
      const end = () => {
        formsWrap.style.height = '';
        formsWrap.classList.remove('is-morphing');
        formsWrap.removeEventListener('transitionend', onEnd);
        clearTimeout(formsWrap._morphTimer);
      };
      const onEnd = event => {
        if (event.target === formsWrap && event.propertyName === 'height') end();
      };
      formsWrap.addEventListener('transitionend', onEnd);
      clearTimeout(formsWrap._morphTimer);
      formsWrap._morphTimer = setTimeout(end, 560);
    }

    function markSuccess(btn, label) {
      if (!btn) return;
      btn.classList.remove('loading');
      btn.classList.add('success');
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'false');
      const text = btn.querySelector('.btn-text');
      if (text) text.textContent = label;
      authCard?.classList.add('success');
    }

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
      const nextForm = isLogin ? loginForm : registerForm;
      const morph = Boolean(formsWrap && nextForm && formsWrap.offsetHeight > 0 && !reduceMotion());
      const fromHeight = morph ? formsWrap.offsetHeight : 0;
      loginForm?.classList.toggle('hidden', !isLogin);
      registerForm?.classList.toggle('hidden', isLogin);
      loginForm?.setAttribute('aria-hidden', String(!isLogin));
      registerForm?.setAttribute('aria-hidden', String(isLogin));
      authCard?.classList.toggle('mode-register', !isLogin);
      setHeroSub(isLogin);
      clearFieldErrors(loginForm);
      clearFieldErrors(registerForm);
      clearFieldError(document.getElementById('loginError'));
      clearFieldError(document.getElementById('registerError'));
      resetPasswordToggles();
      if (morph) morphForms(nextForm, fromHeight);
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
        if (next) {
          event.preventDefault();
          activateTab(next, true);
        }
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
      loginForm.addEventListener('submit', async e => {
        e.preventDefault();
        const btn = document.getElementById('loginBtn');
        const errorEl = document.getElementById('loginError');
        const loginInput = document.getElementById('loginUser');
        const passInput = document.getElementById('loginPass');
        if (!btn || btn.classList.contains('loading') || btn.classList.contains('success')) return;
        const username = loginInput.value.trim();
        const password = passInput.value;
        const remember = document.getElementById('rememberMe')?.checked || false;
        clearFieldErrors(loginForm);
        clearFieldError(errorEl);
        let firstInvalid = null;
        if (!username) {
          setFieldError(loginInput, 'Enter your username or email');
          firstInvalid = firstInvalid || loginInput;
        }
        if (!password) {
          setFieldError(passInput, 'Enter your password');
          firstInvalid = firstInvalid || passInput;
        }
        if (firstInvalid) {
          shakeForm(loginForm);
          firstInvalid.focus();
          return;
        }
        setLoading(btn, true);
        try {
          const res = await login(username, password, remember);
          if (res.user) {
            markSuccess(btn, 'Signed in');
            window.showToast?.({
              title: 'Welcome back',
              msg: `Signed in as @${res.user.username || username}`,
              type: 'success',
              dur: 2500,
            });
            setTimeout(() => {
              location.replace('/');
            }, 1050);
          } else {
            showFieldError(errorEl, res.error || 'Login failed');
            setLoading(btn, false);
            passInput.focus();
            passInput.select?.();
          }
        } catch (err) {
          if (err && err.status === 403 && err.data?.code === 'banned') {
            btn.classList.remove('loading');
            btn.classList.add('restricted');
            btn.disabled = true;
            btn.setAttribute('aria-busy', 'false');
            const text = btn.querySelector('.btn-text');
            if (text) text.textContent = 'Restricted';
            routeToBanned(err.data, username);
            return;
          }
          showFieldError(errorEl, describeError(err, 'Login failed'));
          setLoading(btn, false);
          if (err && (err.status === 401 || err.status === 400)) {
            passInput.focus();
            passInput.select?.();
          }
        }
      });
    }

    const registerForm = document.getElementById('registerForm');
    if (registerForm) {
      registerForm.addEventListener('submit', async e => {
        e.preventDefault();
        const btn = document.getElementById('registerBtn');
        const errorEl = document.getElementById('registerError');
        const userInput = document.getElementById('regUser');
        const emailInput = document.getElementById('regEmail');
        const passInput = document.getElementById('regPass');
        if (!btn || btn.classList.contains('loading') || btn.classList.contains('success')) return;
        const username = userInput.value.trim();
        const email = emailInput.value.trim();
        const password = passInput.value;
        clearFieldErrors(registerForm);
        clearFieldError(errorEl);
        let firstInvalid = null;
        if (!username) {
          setFieldError(userInput, 'Choose a username');
          firstInvalid = firstInvalid || userInput;
        } else if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) {
          setFieldError(userInput, 'Use 3–24 letters, numbers, or underscores');
          firstInvalid = firstInvalid || userInput;
        }
        if (!email) {
          setFieldError(emailInput, 'Enter your email address');
          firstInvalid = firstInvalid || emailInput;
        } else if (!emailInput.validity.valid) {
          setFieldError(emailInput, 'Enter a valid email address');
          firstInvalid = firstInvalid || emailInput;
        }
        if (!password) {
          setFieldError(passInput, 'Create a password');
          firstInvalid = firstInvalid || passInput;
        } else if (password.length < 6) {
          setFieldError(passInput, 'Use at least 6 characters');
          firstInvalid = firstInvalid || passInput;
        }
        if (firstInvalid) {
          shakeForm(registerForm);
          firstInvalid.focus();
          return;
        }
        if (window.LegalConsent && !window.LegalConsent.isComplete()) {
          const readBoth = window.LegalConsent.allRead();
          showFieldError(
            errorEl,
            readBoth
              ? 'Tick the box to accept the Terms of Service and Privacy Policy.'
              : 'Read both the Terms of Service and Privacy Policy, then tick the box to accept.',
          );
          window.LegalConsent.prompt();
          return;
        }
        setLoading(btn, true);
        try {
          const res = await register({ username, email, password, remember: false });
          if (res.user) {
            markSuccess(btn, 'Account created');
            window.showToast?.({
              title: 'Account created',
              msg: `Welcome, @${res.user.username || username}!`,
              type: 'success',
              dur: 2500,
            });
            setTimeout(() => {
              location.replace('/');
            }, 1150);
          } else {
            showFieldError(errorEl, res.error || 'Registration failed');
            setLoading(btn, false);
          }
        } catch (err) {
          showFieldError(errorEl, describeError(err, 'Registration failed'));
          setLoading(btn, false);
          if (err && err.status === 409) userInput.focus();
        }
      });
    }

    document.querySelectorAll('#loginForm .auth-input').forEach(input => {
      input.addEventListener('input', () => {
        clearFieldErrorFor(input);
        clearFieldError(document.getElementById('loginError'));
      });
    });
    document.querySelectorAll('#registerForm .auth-input').forEach(input => {
      input.addEventListener('input', () => {
        clearFieldErrorFor(input);
        clearFieldError(document.getElementById('registerError'));
      });
    });
    initPasswordStrength();
    initCapsLock();
    initCardSpotlight(authCard);

    try {
      startHeartbeat();
    } catch (e) {
      console.warn('[auth] heartbeat start failed:', e);
    }
  }

  function initCapsLock() {
    [
      ['loginPass', 'loginCaps'],
      ['regPass', 'regCaps'],
    ].forEach(([passId, hintId]) => {
      const input = document.getElementById(passId);
      const hint = document.getElementById(hintId);
      if (!input || !hint) return;
      const sync = event => {
        if (typeof event.getModifierState === 'function')
          hint.hidden = !event.getModifierState('CapsLock');
      };
      input.addEventListener('keydown', sync);
      input.addEventListener('keyup', sync);
      input.addEventListener('blur', () => {
        hint.hidden = true;
      });
    });
  }

  function initPasswordStrength() {
    const pass = document.getElementById('regPass');
    const meter = document.getElementById('regPassStrength');
    const text = document.getElementById('passStrengthText');
    if (!pass || !meter || !text) return;
    meter.removeAttribute('hidden');
    meter.classList.remove('is-on');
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
      meter.classList.toggle('is-on', !!value);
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
  let fieldErrorSeq = 0;
  function setFieldError(input, msg) {
    if (!input) return;
    input.setAttribute('aria-invalid', 'true');
    const wrap = input.closest('.auth-input-wrap');
    if (!wrap) return;
    let el = wrap.parentElement.querySelector('.auth-field-error');
    if (!el) {
      el = document.createElement('p');
      el.className = 'auth-field-error';
      el.id = 'field-err-' + (input.id || ++fieldErrorSeq);
      el.setAttribute('role', 'alert');
      wrap.insertAdjacentElement('afterend', el);
    }
    el.textContent = msg;
    el.hidden = false;
    const described = new Set(
      (input.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean),
    );
    described.add(el.id);
    input.setAttribute('aria-describedby', Array.from(described).join(' '));
  }

  function clearFieldErrorFor(input) {
    if (!input) return;
    input.setAttribute('aria-invalid', 'false');
    const el = input.closest('.auth-input-wrap')?.parentElement.querySelector('.auth-field-error');
    if (el) {
      el.hidden = true;
      el.textContent = '';
    }
  }

  function clearFieldErrors(form) {
    if (!form) return;
    form.querySelectorAll('.auth-input').forEach(input => {
      input.setAttribute('aria-invalid', 'false');
      const el = input
        .closest('.auth-input-wrap')
        ?.parentElement.querySelector('.auth-field-error');
      if (el) {
        el.hidden = true;
        el.textContent = '';
      }
    });
  }

  function shakeForm(form) {
    if (!form) return;
    form.classList.remove('shake');
    void form.offsetWidth;
    form.classList.add('shake');
    setTimeout(() => form.classList.remove('shake'), 420);
  }

  function describeError(err, fallback) {
    if (!err) return fallback;
    if (!err.status) return 'Couldn’t reach the server. Check your connection and try again.';
    return err.message || fallback;
  }

  function initCardSpotlight(card) {
    if (!card) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    card.addEventListener('pointermove', event => {
      const rect = card.getBoundingClientRect();
      const x = ((event.clientX - rect.left) / rect.width) * 100;
      const y = ((event.clientY - rect.top) / rect.height) * 100;
      card.style.setProperty('--mx', x.toFixed(2) + '%');
      card.style.setProperty('--my', y.toFixed(2) + '%');
    });
    card.addEventListener('pointerleave', () => {
      card.style.removeProperty('--mx');
      card.style.removeProperty('--my');
    });
  }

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
    if (el.classList.contains('auth-error')) {
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      requestAnimationFrame(() => {
        const rect = el.getBoundingClientRect();
        if (rect.top < 12 || rect.bottom > window.innerHeight - 12) {
          el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
        }
      });
    }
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
  function touchOnline(u) {
    try {
      API.touchPresence(u);
    } catch (_) {}
  }
  function touchOffline(u) {
    if (!u) return;
    // Best-effort beacon so it still sends while the page is unloading.
    try {
      const body = JSON.stringify({ offline: true });
      if (navigator.sendBeacon) {
        navigator.sendBeacon(
          '/__sb__/presence/touch',
          new Blob([body], { type: 'application/json' }),
        );
        return;
      }
    } catch (_) {}
    try {
      API.touchPresence(u, { offline: true });
    } catch (_) {}
  }

  function startHeartbeat() {
    if (window.__sb_heartbeat_started) return;
    window.__sb_heartbeat_started = true;
    const meName = () => sessionUser()?.username;
    // Mark online immediately on load and whenever the tab becomes visible again.
    touchOnline(meName());
    document.addEventListener('visibilitychange', () => {
      const u = meName();
      if (!u) return;
      if (document.hidden) touchOffline(u);
      else touchOnline(u);
    });
    window.addEventListener('pagehide', () => touchOffline(meName()));
    window.addEventListener('beforeunload', () => touchOffline(meName()));
    setInterval(async () => {
      const u = meName();
      if (!u) return;
      // Don't re-mark online while hidden — we already sent an offline signal.
      if (document.hidden) return;
      if (await isUserBanned(u)) {
        const banInfo = await getBanInfo(u);
        try {
          sessionStorage.setItem('sb26_banned_preview', u);
          sessionStorage.setItem(
            'sb26_banned_info',
            JSON.stringify({ username: u, info: banInfo }),
          );
        } catch (e) {}
        // Keep the session: /banned needs it to identify the user and show the
        // actual restriction. Clearing it here made the page lose the username
        // and falsely render "Restriction lifted" (and log the user out).
        location.replace('/banned');
        return;
      }
      if (isSessionInvalidated(u)) {
        forgetSession();
        if (typeof window.__sbOnKicked === 'function') window.__sbOnKicked(u);
        return;
      }
      if (!isPrivileged(u)) {
        const mutes = await getMutes();
        if (mutes[u] && mutes[u].until != null && Date.now() >= mutes[u].until) {
          await unmuteUser(u);
        }
      }
      touchOnline(u);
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
