/* ==========================================================================
   SafeBeef v84 — Hook engine (Neon DB only, no localStorage)
   ========================================================================== */
(function () {
  'use strict';

  const state = () => window.SafeBeef?.state || {};
  const toast = (t, m, ty, d) => window.showToast?.(t, m, ty, d);
  const log = html => window.SafeBeef?.log?.(html);
  const esc = s =>
    String(s == null ? '' : s).replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const face = user => (window.SBAvatar ? SBAvatar.html(user) : esc(user.avatar || '?'));

  window.hookTarget = function (username) {
    const s = state();
    if (!s.zombies) return;
    const me = window.Auth?.current();
    if (!me) return;
    if (username === me.username) {
      toast('Cannot hook yourself', 'Pick another user', 'warn');
      return;
    }
    const key = String(username).toLowerCase();
    const zombie = s.zombies.find(z => z.username === username && !z.isMe && z.hookable !== false);
    const profile = (s.onlineProfiles || new Map()).get(key);
    const target = zombie || profile;
    if (!target || target.hookable === false) {
      toast('Not online', `@${username} is not connected`, 'warn');
      return;
    }
    const u = window.Auth.getUsers()[username];
    if (!u) return;

    s.hooked = {
      username: u.username,
      display: u.display || target.display,
      avatar: u.avatar,
      avatarImage: u.avatar_image || u.avatarImage || target.avatarImage || '',
      color: u.color || target.color,
      tabId: zombie ? zombie.tabId : null,
    };

    try {
      sessionStorage.setItem('sb26_hooked', JSON.stringify(s.hooked));
    } catch (e) {}
    log(`<span style="color:var(--amber-2)">HOOK</span> @${username}`);
    toast('Target hooked', '@' + username, 'success', 2200);
    // Flash the row and badge for instant feedback
    try {
      const row = document.querySelector(`.hook-user-row[data-username="${esc(username)}"]`);
      if (row) {
        row.classList.add('hooked');
        row.style.transform = 'scale(1.03)';
        setTimeout(() => {
          row.style.transform = '';
        }, 200);
      }
      const badge = document.getElementById('hookedBadge');
      if (badge) {
        badge.style.transform = 'scale(1.3)';
        badge.style.color = 'var(--color-amber-2)';
        setTimeout(() => {
          badge.style.transform = '';
        }, 300);
      }
    } catch (e) {}
    renderHookPanel();
    addHookLogEntry({
      type: 'hook',
      text: `Hooked @${username}`,
      target: username,
      from: me.username,
      to: username,
    });
  };

  window.unhookTarget = function () {
    const s = state();
    const prev = s.hooked?.username;
    const me = window.Auth?.current();
    s.hooked = null;
    try {
      sessionStorage.removeItem('sb26_hooked');
    } catch (e) {}
    log('<span style="color:var(--muted)">HOOK</span> target cleared');
    toast('Unhooked', 'No active target', 'warn', 1800);
    // Flash the badge for instant feedback
    try {
      const badge = document.getElementById('hookedBadge');
      if (badge) {
        badge.style.transform = 'scale(1.3)';
        setTimeout(() => {
          badge.style.transform = '';
        }, 300);
      }
      const chip = document.getElementById('hookedChip');
      if (chip) {
        chip.style.transform = 'scale(1.05)';
        setTimeout(() => {
          chip.style.transform = '';
        }, 300);
      }
    } catch (e) {}
    renderHookPanel();
    if (prev && me) {
      addHookLogEntry({
        type: 'unhook',
        text: `Unhooked @${prev}`,
        target: prev,
        from: me.username,
        to: prev,
      });
    }
  };

  let __lastHookedForModules;
  function renderHookPanel() {
    const s = state();
    buildTargetCard('hookPanel');
    buildTargetCard('hookPanelM');
    buildStickyChip();
    renderOnlineList();
    renderRecentAttacks();
    updateHookChrome();
    // Re-render the module picker only when the hooked target changes, so the
    // non-sendable modules appear/disappear as you hook or unhook someone.
    const hookedName = s.hooked ? s.hooked.username : null;
    if (hookedName !== __lastHookedForModules) {
      __lastHookedForModules = hookedName;
      try {
        window.renderModules?.();
      } catch (e) {}
    }
  }

  function updateHookChrome() {
    const s = state();
    const badge = document.getElementById('hookedBadge');
    if (badge) {
      badge.textContent = s.hooked ? '@' + s.hooked.username : 'none';
      badge.style.color = s.hooked ? 'var(--color-amber)' : 'var(--color-text-muted)';
    }
    const chip = document.getElementById('hookedChip');
    if (chip) chip.title = s.hooked ? `Hooked: @${s.hooked.username}` : 'Hooked target: none';
    const meName = String(window.Auth?.current()?.username || '').toLowerCase();
    const names = new Set();
    for (const z of s.zombies || []) {
      if (!z.isMe && z.hookable !== false && z.username)
        names.add(String(z.username).toLowerCase());
    }
    for (const key of (s.onlineProfiles || new Map()).keys()) {
      if (key !== meName) names.add(key);
    }
    const count = names.size;
    ['hookCount', 'hookCountM'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(count);
    });
  }

  window.renderHookListV28 = function () {
    renderHookPanel();
  };

  function moduleMatrixHTML(h) {
    const reg = window.MODULE_REGISTRY || [];
    const can = [];
    const cant = [];
    for (const m of reg) {
      if (window.isModuleLocalOnly && window.isModuleLocalOnly(m)) cant.push(m);
      else can.push(m);
    }
    const chip = (m, sendable) =>
      sendable
        ? `<button type="button" class="hook-mod-chip" data-mod="${esc(m.id)}" title="Send ${esc(m.name)} to @${esc(h.username)}"><span class="hook-mod-ico">${esc(m.ico || '🧩')}</span><span class="hook-mod-name">${esc(m.name)}</span></button>`
        : `<span class="hook-mod-chip is-local" title="${esc(m.name)} runs on your device only — it can't be sent"><span class="hook-mod-ico">${esc(m.ico || '🧩')}</span><span class="hook-mod-name">${esc(m.name)}</span></span>`;
    const group = (cls, title, dot, list) => `
      <div class="hook-mod-group ${cls}">
        <div class="hook-mod-head"><span class="hook-mod-dot"></span><span class="hook-mod-title">${title}</span><span class="hook-mod-count">${list.length}</span></div>
        ${list.length ? `<div class="hook-mod-grid">${list.map(m => chip(m, cls === 'can')).join('')}</div>` : `<div class="hook-mod-none">None</div>`}
      </div>`;
    return `
      <div class="hook-mod">
        ${group('can', 'Can send', '', can)}
        ${group('cant', "Can't send · runs on your device", '', cant)}
      </div>`;
  }

  function buildTargetCard(id) {
    const el = document.getElementById(id);
    if (!el) return;
    const s = state();
    if (!s.hooked) {
      el.innerHTML = `
        <div class="hook-empty">
          <div class="hook-empty-icon">🎯</div>
          <p>No target hooked</p>
          <small>Pick a user below</small>
        </div>`;
      return;
    }
    const h = s.hooked;
    el.innerHTML = `
      <div class="hook-mini-card" style="cursor:pointer" onclick="window.unhookTarget()">
        <div class="hook-mini-avatar" style="background:${esc(h.color)}">${face(h)}</div>
        <div class="hook-mini-info">
          <div class="hook-mini-name">${esc(h.display || h.username)}</div>
          <div class="hook-mini-user">@${esc(h.username)}</div>
        </div>
        <div class="hook-mini-actions">
          <button class="hook-mini-btn danger" title="Unhook" aria-label="Unhook ${esc(h.username)}">✕</button>
        </div>
      </div>
      ${moduleMatrixHTML(h)}`;
    el.querySelectorAll('.hook-mod-chip[data-mod]').forEach(btn => {
      btn.onclick = () => window.runModule?.(btn.dataset.mod);
    });
  }

  function buildStickyChip() {
    const chip = document.getElementById('stickyChip');
    if (!chip) return;
    const s = state();
    if (!s.hooked) {
      chip.style.display = 'none';
      return;
    }
    chip.style.display = 'inline-flex';
    chip.innerHTML = `<span class="hook-mini-avatar" style="width:24px;height:24px;font-size:12px;background:${esc(s.hooked.color)}">${face(s.hooked)}</span> <strong>${esc(s.hooked.display || s.hooked.username)}</strong> <span class="badge badge-amber">HOOKED</span> <button class="icon-btn" onclick="window.unhookTarget()" aria-label="Unhook">✕</button>`;
  }

  function renderOnlineList() {
    const lists = ['hookOnlineList', 'hookOnlineListM']
      .map(id => document.getElementById(id))
      .filter(Boolean);
    if (!lists.length) return;
    const s = state();
    const zombies = s.zombies || [];
    const me = window.Auth?.current();
    const meName = String(me?.username || '').toLowerCase();
    const hooked = s.hooked?.username;
    // Union of same-browser tabs (zombies) and real server presence so the
    // hooks tab shows everyone online, not just other tabs of this browser.
    const byName = new Map();
    for (const z of zombies) {
      if (z.isMe || z.hookable === false || !z.username) continue;
      byName.set(String(z.username).toLowerCase(), z);
    }
    for (const [key, p] of s.onlineProfiles || new Map()) {
      if (key === meName || byName.has(key)) continue;
      byName.set(key, p);
    }
    const hookable = Array.from(byName.values()).filter(
      z => String(z.username).toLowerCase() !== meName && z.hookable !== false,
    );
    const html = !hookable.length
      ? `<div class="hook-list-empty">No hookable users online</div>`
      : hookable
          .map(
            z => `
        <div class="hook-user-row ${z.username === hooked ? 'hooked' : ''}" data-username="${esc(z.username)}">
          <div class="hook-user-avatar online-ring" style="background:${esc(z.color)}">${face(z)}</div>
          <div class="hook-user-info">
            <div class="hook-user-name">${esc(z.display || z.username)}</div>
            <div class="hook-user-uname">@${esc(z.username)}</div>
          </div>
          ${z.username === hooked ? '<span class="hook-tag">HOOKED</span>' : '<span class="hook-target-hint">Click to hook</span>'}
        </div>`,
          )
          .join('');
    lists.forEach(list => {
      list.innerHTML = html;
      list.querySelectorAll('.hook-user-row').forEach(row => {
        row.onclick = () => window.hookTarget(row.dataset.username);
      });
    });
  }

  async function loadHookLog(target) {
    try {
      const res = await API.getHookLogs(target);
      return res.logs || [];
    } catch (e) {
      console.warn('[hook] loadHookLog failed:', e);
      return [];
    }
  }

  function renderRecentAttacks() {
    const el = document.getElementById('hookRecentAttacks');
    if (!el) return;
    const me = window.Auth?.current();
    if (!me) return;
    const h = state().hooked;
    if (!h) {
      el.innerHTML = '';
      el.style.display = 'none';
      return;
    }

    loadHookLog(h.username).then(all => {
      const attacks = all
        .filter(e => e.type === 'attack')
        .slice(-3)
        .reverse();
      if (!attacks.length) {
        el.innerHTML = '';
        el.style.display = 'none';
        return;
      }
      el.style.display = 'block';
      el.innerHTML =
        `<div class="hook-list-label">Recent attacks</div>` +
        attacks
          .map(
            a => `
          <div class="hook-recent-item">
            <span class="hook-recent-ico">⚡</span>
            <span class="hook-recent-name">${esc(a.moduleName || a.moduleId || 'Module')}</span>
            <span class="hook-recent-time">${new Date(a.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          </div>`,
          )
          .join('');
    });
  }

  /* Keep the hook sticky across reloads and drop targets that disconnect. */
  function recheckHook() {
    const s = state();
    const zs = s.zombies || [];
    const profiles = s.onlineProfiles || new Map();
    const stillOnline = username => {
      const key = String(username).toLowerCase();
      if (zs.some(z => z.username === username && !z.isMe && z.hookable !== false)) return true;
      const p = profiles.get(key);
      return !!(p && p.hookable !== false);
    };
    if (s.hooked) {
      if (!stillOnline(s.hooked.username)) {
        const name = s.hooked.username;
        s.hooked = null;
        try {
          sessionStorage.removeItem('sb26_hooked');
        } catch (e) {}
        toast('Target went offline', '@' + name + ' disconnected', 'warn', 2600);
        renderHookPanel();
      }
      return;
    }
    let stored = null;
    try {
      stored = JSON.parse(sessionStorage.getItem('sb26_hooked') || 'null');
    } catch (e) {}
    if (!stored || !stored.username) return;
    const z = zs.find(x => x.username === stored.username && !x.isMe && x.hookable !== false);
    const p = profiles.get(String(stored.username).toLowerCase());
    const src = z || p;
    if (src) {
      s.hooked = {
        username: src.username,
        display: src.display,
        avatar: src.avatar,
        avatarImage: src.avatarImage || '',
        color: src.color,
        tabId: z ? z.tabId : null,
      };
      renderHookPanel();
      toast('Hook restored', '@' + src.username, 'success', 2000);
    } else if (zs.length || profiles.size) {
      // We have presence data and the user is in neither list — truly gone.
      try {
        sessionStorage.removeItem('sb26_hooked');
      } catch (e) {}
    }
  }
  setTimeout(recheckHook, 1800);
  setInterval(recheckHook, 5000);

  async function addHookLogEntry(entry) {
    const me = window.Auth?.current();
    if (!me) return;
    const s = state();

    const from = entry.from || me.username;
    const to = entry.to || entry.target || s.hooked?.username;
    if (!to || !from) return;
    if (from === to) return;

    const logEntry = {
      id: 'hook-log-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      type: entry.type,
      text: entry.text || '',
      moduleId: entry.moduleId || null,
      moduleName: entry.moduleName || null,
      config: entry.config || null,
      mediaDataUrl: entry.mediaDataUrl || null,
      mediaType: entry.mediaType || null,
      from,
      to,
      ts: Date.now(),
    };

    try {
      await API.addHookLog(logEntry);
    } catch (e) {
      console.warn(e);
    }

    window.SafeBeef?.appChannel?.postMessage({ type: 'hook-log', data: logEntry });

    const chatUser = s.chatUser;
    if (chatUser && chatUser.startsWith('__hooklog__')) {
      const viewing = chatUser.replace('__hooklog__', '');
      if (viewing === from || viewing === to) {
        window.refreshHookLogThread?.();
      }
    }
    if (window.renderConversationList) window.renderConversationList();
    renderRecentAttacks();
  }

  window.dispatchModuleWithConfig = function (moduleId, config) {
    const s = state();
    if (!s.hooked) {
      toast('No target hooked', 'Hook a user first', 'warn');
      return false;
    }
    const mod = (window.MODULE_REGISTRY || []).find(m => m.id === moduleId);
    if (!mod) {
      toast('Module not found', moduleId, 'error');
      return false;
    }
    const sender = window.Auth.current();
    const localTarget = s.hooked.tabId
      ? (s.zombies || []).find(z => z.tabId === s.hooked.tabId && !z.isMe)
      : null;

    if (localTarget) {
      const channel = window.SafeBeef?.appChannel;
      if (!channel) {
        toast('No channel', 'BroadcastChannel unavailable', 'error');
        return false;
      }
      channel.postMessage({
        type: 'execute-module',
        moduleId,
        config: config || {},
        target: s.hooked.username,
        targetTabId: s.hooked.tabId,
        from: sender?.username || 'unknown',
      });
    } else {
      // No local tab for this target — it's online on another device. Queue the
      // command on the server; the target runs it on its next /changes poll.
      if (typeof API?.dispatchModule !== 'function') {
        toast('Unavailable', 'Cross-device dispatch not available', 'error');
        return false;
      }
      API.dispatchModule({
        target: s.hooked.username,
        moduleId,
        moduleName: mod.name,
        config: config || {},
      }).catch(err => toast('Dispatch failed', err.message || 'Could not reach target', 'error'));
    }

    toast('Module sent', mod.name + ' → @' + s.hooked.username, 'success', 2000);
    addHookLogEntry({
      type: 'attack',
      text: `Launched ${mod.name}`,
      target: s.hooked.username,
      moduleId,
      moduleName: mod.name,
      config,
      from: sender?.username,
      to: s.hooked.username,
    });
    return true;
  };

  window.addHookLogEntry = addHookLogEntry;
  window.refreshHookLogThread = async function () {
    const s = state();
    const me = window.Auth?.current();
    if (!s.hooked || !me) return;
    const msgs = await loadHookLog(s.hooked.username);
    const chat = document.getElementById('imsgMessages');
    if (!chat) return;
    chat.innerHTML = msgs
      .map(
        m => `
      <div class="imsg-msg them group-start group-end" data-id="${esc(m.id)}">
        <div class="imsg-msg-bubble">${esc(m.text || '')}</div>
        <div class="imsg-msg-meta"><span>${new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div>
      </div>`,
      )
      .join('');
  };
})();
