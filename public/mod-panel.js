/* ============================================================
   MOD PANEL v84 — Neon DB only
   ============================================================ */
(function () {
  'use strict';

  const esc = s =>
    String(s == null ? '' : s).replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  window._sbEsc = esc;

  /* ---------- Helpers ---------- */
  function mpSafe(fn, fallback) {
    try {
      return fn();
    } catch (e) {
      console.warn('[mod-panel]', e);
      return fallback;
    }
  }

  async function mpList(fn, key) {
    try {
      const res = await fn();
      const list = res && res[key];
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }
  function mpGetBans() {
    return mpList(() => API.getBans(), 'bans');
  }
  function mpGetMutes() {
    return mpList(() => API.getMutes(), 'mutes');
  }
  function mpGetUsers() {
    return mpList(() => API.getUsers(), 'users');
  }
  async function mpGetWarnings(username) {
    if (!username) return [];
    return mpList(() => API.getWarnings(username), 'warnings');
  }
  function mpGetAppeals() {
    return mpList(() => API.getAppeals(), 'appeals');
  }
  function mpGetIPBans() {
    return mpList(() => API.listIPBans(), 'bans');
  }
  function mpGetReports() {
    return mpList(() => API.getReports(), 'reports');
  }
  function mpGetSlowMode() {
    return mpList(() => API.getAllSlowMode(), 'slowmode');
  }
  function mpGetFrozen() {
    return mpList(() => API.getAllFrozen(), 'frozen');
  }
  function mpGetAllWarnings() {
    return mpList(() => API.getAllWarnings(), 'warnings');
  }
  async function mpGetMaintenance() {
    try {
      const res = await API.getMaintenanceState();
      return (res && res.state) || { enabled: false };
    } catch (e) {
      return { enabled: false };
    }
  }
  async function mpGetAdminInfo() {
    try {
      if (typeof API.getAdminInfo !== 'function') return null;
      return (await API.getAdminInfo()) || null;
    } catch (e) {
      return null;
    }
  }

  function mpFmtDur(ms) {
    if (window.IPBan && window.IPBan.fmtDur) return window.IPBan.fmtDur(ms);
    if (ms == null) return 'Permanent';
    if (ms <= 0) return 'Expired';
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const parts = [];
    if (d) parts.push(d + 'd');
    if (h) parts.push(h + 'h');
    if (m) parts.push(m + 'm');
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
    try {
      await API.createReport({
        reporter: window.ME?.username,
        reported: username,
        reason: action,
        ...extra,
      });
    } catch (e) {}
  }

  let _mpAudioCtx = null;
  function mpBeep(freq = 800, dur = 0.08, type = 'sine', vol = 0.06) {
    try {
      if (!_mpAudioCtx) _mpAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = _mpAudioCtx.createOscillator();
      const gain = _mpAudioCtx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(vol, _mpAudioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, _mpAudioCtx.currentTime + dur);
      osc.connect(gain);
      gain.connect(_mpAudioCtx.destination);
      osc.start();
      osc.stop(_mpAudioCtx.currentTime + dur);
    } catch (e) {}
  }

  /* ---------- Expose ---------- */
  window.mpSafe = mpSafe;
  window.mpRead = function (key, fallback) {
    return fallback;
  };
  window.mpWrite = function (_key, _val) {
    return true;
  };
  window.mpGetBans = mpGetBans;
  window.mpGetMutes = mpGetMutes;
  window.mpGetUsers = mpGetUsers;
  window.mpGetWarnings = mpGetWarnings;
  window.mpGetAppeals = mpGetAppeals;
  window.mpGetIPBans = mpGetIPBans;
  window.mpGetReports = mpGetReports;
  window.mpGetSlowMode = mpGetSlowMode;
  window.mpGetFrozen = mpGetFrozen;
  window.mpGetAllWarnings = mpGetAllWarnings;
  window.mpGetMaintenance = mpGetMaintenance;
  window.mpFmtDur = mpFmtDur;
  window.mpToast = mpToast;
  window.mpLogAction = mpLogAction;
  window.mpBeep = mpBeep;

  /* Mount point for dialogs */
  window.mpMountDialog =
    window.mpMountDialog ||
    function (html) {
      const overlay = document.createElement('div');
      overlay.className = 'modal-overlay';
      overlay.innerHTML = html;
      document.body.appendChild(overlay);
      return { overlay, close: () => overlay.remove() };
    };

  window.mpDurationPicker =
    window.mpDurationPicker ||
    function (defaultMs) {
      return Promise.resolve(defaultMs || 86400000);
    };

  /* ============================================================
     MOD PANEL UI v85 — overview, users, reports, appeals, bans
     ============================================================ */
  const MP2_TABS = [
    ['overview', 'Overview', '◈'],
    ['info', 'Info', 'ℹ'],
    ['users', 'Users', '👥'],
    ['reports', 'Reports', '🚩'],
    ['appeals', 'Appeals', '✉'],
    ['history', 'History', '🕓'],
    ['bans', 'Bans', '⛔'],
    ['mutes', 'Mutes', '🔇'],
    ['frozen', 'Frozen', '❄'],
    ['slowmode', 'Slow mode', '🐢'],
    ['warnings', 'Warnings', '⚠'],
    ['ipbans', 'IP bans', '🌐'],
    ['cleanup', 'Cleanup', '🧹'],
    ['maintenance', 'Maintenance', '🛠'],
  ];

  const mp2State = {
    tab: 'overview',
    search: '',
    loading: true,
    openedAt: Date.now(),
    maintMessage: null,
    data: {
      users: [],
      bans: [],
      mutes: [],
      frozen: [],
      slow: [],
      reports: [],
      appeals: [],
      ips: [],
      warnings: [],
      maintenance: { enabled: false },
      info: null,
    },
    index: { bans: new Map(), mutes: new Map(), frozen: new Map(), slow: new Map() },
  };
  let mp2EscHandler = null;

  function mp2Allowed() {
    if (window.AM_PRIVILEGED) return true;
    const me = window.ME || {};
    if (window.Auth) {
      try {
        if (window.Auth.isOwner && window.Auth.isOwner(me.username)) return true;
        if (window.Auth.isMod && window.Auth.isMod(me.username)) return true;
      } catch (e) {}
    }
    return ['owner', 'mod', 'admin'].includes(String(me.role || '').toLowerCase());
  }

  function mp2Name(row) {
    if (row == null) return '';
    if (typeof row === 'string') return row;
    return String(row.username || row.user || '');
  }
  function mp2Display(row) {
    if (row == null) return '';
    if (typeof row === 'string') return row;
    return String(row.display_name || row.display || row.username || '');
  }
  function mp2ColorFor(row) {
    const name = mp2Name(row) || '?';
    const raw = typeof row === 'object' && row ? String(row.color || '').trim() : '';
    if (
      /^#[0-9a-f]{3,8}$/i.test(raw) ||
      /^rgba?\([\d\s.,%]+\)$/i.test(raw) ||
      /^hsla?\([\d\s.,%]+\)$/i.test(raw)
    ) {
      return raw;
    }
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) % 360;
    return `hsl(${hash} 58% 46%)`;
  }
  function mp2Initials(row) {
    const label = (mp2Display(row) || mp2Name(row) || '?').trim();
    const words = label.split(/\s+/).filter(Boolean);
    return (words.length > 1 ? words[0][0] + words[1][0] : label.slice(0, 2)).toUpperCase();
  }
  function mp2Avatar(row, extraClass) {
    const username = mp2Name(row);
    const cached = (window.Auth?.getUsers?.() || {})[username];
    const user = cached ? { ...cached, username: cached.username || username } : { username };
    const face = window.SBAvatar ? SBAvatar.html(user) : esc(mp2Initials(row));
    return `<span class="mp2-avatar ${extraClass || ''}" style="background:${esc(mp2ColorFor(row))}">${face}</span>`;
  }
  function mp2Ms(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n < 1e12 ? n * 1000 : n;
  }
  function mp2When(value) {
    const ms = mp2Ms(value);
    if (!ms) return '—';
    try {
      return new Date(ms).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch (e) {
      return '—';
    }
  }
  function mp2Remain(expires, permanent) {
    if (permanent) return 'Permanent';
    const ms = mp2Ms(expires);
    if (!ms) return 'Permanent';
    const diff = ms - Date.now();
    if (diff <= 0) return 'Expired';
    return `${mpFmtDur(diff)} left`;
  }
  function mp2IndexBy(list, key) {
    const map = new Map();
    for (const row of list) {
      const k = String(key(row) || '')
        .trim()
        .toLowerCase();
      if (k) map.set(k, row);
    }
    return map;
  }
  function mp2RoleRank(user) {
    const role = String((user && user.role) || '').toLowerCase();
    return role === 'owner' ? 0 : role === 'admin' ? 1 : role === 'mod' ? 2 : 3;
  }
  function mp2ChipRole(user) {
    const role = String((user && user.role) || '').toLowerCase();
    if (!['owner', 'admin', 'mod'].includes(role)) return '';
    return `<span class="mp2-chip mp2-chip-role mp2-chip-${esc(role)}">${esc(role)}</span>`;
  }
  function mp2Empty(icon, title, msg, action) {
    return `<div class="mp2-empty">
      <div class="mp2-empty-icon">${icon}</div>
      <h3>${esc(title)}</h3>
      <p>${esc(msg)}</p>
      ${action || ''}
    </div>`;
  }

  async function mp2Load() {
    mp2State.loading = true;
    const [users, bans, mutes, frozen, slow, reports, appeals, ips, warnings, maintenance, info] =
      await Promise.all([
        mpGetUsers(),
        mpGetBans(),
        mpGetMutes(),
        mpGetFrozen(),
        mpGetSlowMode(),
        mpGetReports(),
        mpGetAppeals(),
        mpGetIPBans(),
        mpGetAllWarnings(),
        mpGetMaintenance(),
        mpGetAdminInfo(),
      ]);
    mp2State.data = {
      users,
      bans,
      mutes,
      frozen,
      slow,
      reports,
      appeals,
      ips,
      warnings,
      maintenance,
      info,
    };
    mp2State.maintMessage = null;
    mp2State.index = {
      bans: mp2IndexBy(bans, r => r.username),
      mutes: mp2IndexBy(mutes, r => r.username),
      frozen: mp2IndexBy(frozen, r => r.username),
      slow: mp2IndexBy(slow, r => r.username),
    };
    mp2State.loading = false;
    mp2State.loadedAt = Date.now();
  }

  function mp2PendingReports() {
    return mp2State.data.reports.filter(r => String(r.status || 'pending') === 'pending');
  }
  function mp2PendingAppeals() {
    return mp2State.data.appeals.filter(r => String(r.status || 'pending') === 'pending');
  }

  function mp2CountFor(tab) {
    const d = mp2State.data;
    switch (tab) {
      case 'users':
        return d.users.length;
      case 'reports':
        return mp2PendingReports().length;
      case 'appeals':
        return mp2PendingAppeals().length;
      case 'bans':
        return d.bans.length;
      case 'mutes':
        return d.mutes.length;
      case 'frozen':
        return d.frozen.length;
      case 'slowmode':
        return d.slow.length;
      case 'warnings':
        return d.warnings.length;
      case 'ipbans':
        return d.ips.length;
      case 'maintenance':
        return d.maintenance && d.maintenance.enabled ? 1 : 0;
      default:
        return 0;
    }
  }

  /* ---------- Tabs ---------- */
  function mp2RenderOverview() {
    const d = mp2State.data;
    const pending = mp2PendingReports();
    const pendingAppeals = mp2PendingAppeals();
    const stats = [
      ['users', d.users.length, 'Accounts'],
      ['reports', pending.length, 'Open reports'],
      ['appeals', pendingAppeals.length, 'Open appeals'],
      ['bans', d.bans.length, 'Active bans'],
      ['mutes', d.mutes.length, 'Active mutes'],
      ['frozen', d.frozen.length, 'Frozen'],
      ['warnings', d.warnings.length, 'Warnings'],
      ['ipbans', d.ips.length, 'IP bans'],
      ['maintenance', d.maintenance && d.maintenance.enabled ? 1 : 0, 'Maintenance'],
    ];
    const recent = pending
      .slice(0, 5)
      .map(r => {
        const target = String(r.reported || r.target || 'unknown');
        return `<button class="mp2-recent" type="button" data-mp-tab="reports">
        ${mp2Avatar(target)}
        <span class="mp2-recent-body">
          <strong>@${esc(target)}</strong>
          <span>${esc(String(r.reason || 'No reason given').slice(0, 90))}</span>
        </span>
        <span class="mp2-recent-time">${esc(mp2When(r.created_at))}</span>
      </button>`;
      })
      .join('');

    return `
      <div class="mp2-stats">
        ${stats
          .map(
            ([tab, count, label]) => `
          <button class="mp2-stat" type="button" data-mp-tab="${tab}">
            <span class="mp2-stat-value">${count}</span>
            <span class="mp2-stat-label">${esc(label)}</span>
          </button>`,
          )
          .join('')}
      </div>
      <div class="mp2-columns">
        <section class="mp2-card">
          <header class="mp2-card-head">
            <h3>Quick actions</h3>
            <span>Applies to the account you enter</span>
          </header>
          <div class="mp2-quick">
            <label class="mp2-input-wrap">
              <span aria-hidden="true">@</span>
              <input id="mp2QuickUser" type="text" autocomplete="off" spellcheck="false" placeholder="username">
            </label>
            <div class="mp2-quick-grid">
              <button class="mp2-action danger" type="button" data-mp-act="quick-ban">Ban</button>
              <button class="mp2-action warn" type="button" data-mp-act="quick-mute">Mute</button>
              <button class="mp2-action" type="button" data-mp-act="quick-warn">Warn</button>
              <button class="mp2-action" type="button" data-mp-act="quick-freeze">Freeze</button>
              <button class="mp2-action" type="button" data-mp-act="quick-slow">Slow mode</button>
              <button class="mp2-action" type="button" data-mp-act="quick-profile">Edit profile</button>
            </div>
            <button class="mp2-wide-action" type="button" data-mp-act="quick-ipban">
              <span>🌐</span> Ban an IP address
            </button>
          </div>
        </section>
        <section class="mp2-card">
          <header class="mp2-card-head">
            <h3>Latest reports</h3>
            <span>${pending.length ? `${pending.length} awaiting review` : 'All caught up'}</span>
          </header>
          <div class="mp2-recent-list">
            ${recent || mp2Empty('🎉', 'No open reports', 'New reports from the community will appear here.')}
          </div>
        </section>
      </div>`;
  }

  function mp2RenderUsers() {
    const q = mp2State.search.trim().toLowerCase();
    const users = mp2State.data.users
      .filter(
        u =>
          !q ||
          String(u.username || '')
            .toLowerCase()
            .includes(q) ||
          String(u.display_name || '')
            .toLowerCase()
            .includes(q),
      )
      .slice()
      .sort((a, b) => mp2RoleRank(a) - mp2RoleRank(b) || mp2Name(a).localeCompare(mp2Name(b)));

    return `
      <div class="mp2-toolbar">
        <label class="mp2-search">
          <span aria-hidden="true">⌕</span>
          <input id="mp2UserSearch" type="search" autocomplete="off" placeholder="Search by name or @username" value="${esc(mp2State.search)}">
        </label>
        <span class="mp2-toolbar-note">${users.length} of ${mp2State.data.users.length}</span>
      </div>
      <div class="mp2-list" id="mp2UserList">${mp2UsersListHtml(users)}</div>`;
  }

  function mp2UsersListHtml(users) {
    if (!users.length) {
      return mp2State.data.users.length
        ? mp2Empty('🔍', 'No matches', 'Try a different name or username.')
        : mp2Empty('👥', 'No accounts yet', 'Registered accounts will show up here.');
    }
    return users
      .map(user => {
        const name = mp2Name(user);
        const key = name.toLowerCase();
        const ban = mp2State.index.bans.get(key);
        const mute = mp2State.index.mutes.get(key);
        const frozen = mp2State.index.frozen.get(key);
        const slow = mp2State.index.slow.get(key);
        const badges = [
          ban ? '<span class="mp2-chip mp2-chip-danger">Banned</span>' : '',
          mute ? '<span class="mp2-chip mp2-chip-warn">Muted</span>' : '',
          frozen ? '<span class="mp2-chip mp2-chip-info">Frozen</span>' : '',
          slow
            ? `<span class="mp2-chip mp2-chip-muted">Slow ${esc(slow.seconds || 0)}s</span>`
            : '',
        ].join('');
        return `<div class="mp2-user-row">
        <div class="mp2-user-main">
          ${mp2Avatar(user, 'mp2-avatar-lg')}
          <div class="mp2-user-id">
            <strong>${esc(mp2Display(user) || name)} ${mp2ChipRole(user)}</strong>
            <span>@${esc(name)}${user.created_at ? ` · joined ${esc(mp2When(user.created_at))}` : ''}</span>
          </div>
          <div class="mp2-badges">${badges}</div>
          <div class="mp2-user-actions">
            <button class="mp2-btn mp2-btn-ghost" type="button" data-mp-act="profile" data-user="${esc(name)}">Edit</button>
            <button class="mp2-btn" type="button" data-mp-menu>Manage <span aria-hidden="true">▾</span></button>
          </div>
        </div>
        <div class="mp2-menu">
          <button type="button" data-mp-act="profile" data-user="${esc(name)}">✎ Edit profile</button>
          ${
            ban
              ? `<button type="button" data-mp-act="unban" data-user="${esc(name)}">✓ Unban</button>`
              : `<button type="button" class="danger" data-mp-act="ban" data-user="${esc(name)}">⛔ Ban</button>`
          }
          ${
            mute
              ? `<button type="button" data-mp-act="unmute" data-user="${esc(name)}">🔊 Unmute</button>`
              : `<button type="button" data-mp-act="mute" data-user="${esc(name)}">🔇 Mute</button>`
          }
          <button type="button" data-mp-act="warn" data-user="${esc(name)}">⚠ Warn</button>
          ${
            frozen
              ? `<button type="button" data-mp-act="unfreeze" data-user="${esc(name)}">☀ Unfreeze</button>`
              : `<button type="button" data-mp-act="freeze" data-user="${esc(name)}">❄ Freeze</button>`
          }
          <button type="button" data-mp-act="slow" data-user="${esc(name)}">🐢 Slow mode</button>
          ${slow ? `<button type="button" data-mp-act="clear-slow" data-user="${esc(name)}">⌫ Clear slow mode</button>` : ''}
          <button type="button" data-mp-act="report-user" data-user="${esc(name)}">🚩 Report user</button>
        </div>
      </div>`;
      })
      .join('');
  }

  function mp2RenderReports() {
    const pending = mp2PendingReports();
    if (!pending.length) {
      return mp2Empty(
        '🎉',
        'No open reports',
        'Everything is reviewed. New reports will show up here.',
        '<button class="mp2-btn" type="button" data-mp-tab="overview">Back to overview</button>',
      );
    }
    const rows = pending
      .map(r => {
        const idx = mp2State.data.reports.indexOf(r);
        const target = String(r.reported || r.target || 'unknown');
        return `<div class="mp2-row">
        <div class="mp2-row-main">
          ${mp2Avatar(target, 'mp2-avatar-md')}
          <div class="mp2-row-id">
            <strong>@${esc(target)}</strong>
            <span>Reported by @${esc(r.reporter || 'unknown')} · ${esc(mp2When(r.created_at))}</span>
          </div>
          <span class="mp2-chip mp2-chip-warn">Pending</span>
        </div>
        <p class="mp2-row-reason">${esc(r.reason || 'No reason given')}</p>
        <div class="mp2-row-actions">
          <button class="mp2-btn mp2-btn-ghost" type="button" data-mp-act="dismiss-report" data-id="${idx}">Dismiss</button>
          <button class="mp2-btn mp2-btn-success" type="button" data-mp-act="resolve-report" data-id="${idx}">Mark resolved</button>
        </div>
      </div>`;
      })
      .join('');
    return `<div class="mp2-list">${rows}</div>`;
  }

  function mp2RenderAppeals() {
    const pending = mp2PendingAppeals();
    if (!pending.length) {
      return mp2Empty('📭', 'No open appeals', 'Ban appeals submitted by users will appear here.');
    }
    const rows = pending
      .map(r => {
        const target = String(r.reported || r.target || 'unknown');
        const isIp = target.startsWith('ip:');
        const shown = isIp ? target.slice(3) : target;
        const reason = String(r.reason || '').replace(/^\[Ban appeal\]\s*/i, '');
        return `<div class="mp2-row">
        <div class="mp2-row-main">
          ${mp2Avatar(isIp ? 'IP' : target, 'mp2-avatar-md')}
          <div class="mp2-row-id">
            <strong>${isIp ? esc(shown) : '@' + esc(shown)}</strong>
            <span>${isIp ? 'IP address' : 'Account'} appeal · ${esc(mp2When(r.created_at))}</span>
          </div>
          <span class="mp2-chip mp2-chip-info">Appeal</span>
        </div>
        <p class="mp2-row-reason">${esc(reason || 'No explanation given')}</p>
        <div class="mp2-row-actions">
          <button class="mp2-btn mp2-btn-ghost" type="button" data-mp-act="deny-appeal" data-id="${esc(r.id)}">Deny</button>
          <button class="mp2-btn mp2-btn-success" type="button" data-mp-act="approve-appeal" data-id="${esc(r.id)}">Approve &amp; unban</button>
        </div>
      </div>`;
      })
      .join('');
    return `<div class="mp2-list">${rows}</div>`;
  }

  function mp2RenderBans() {
    const bans = mp2State.data.bans;
    if (!bans.length)
      return mp2Empty('🕊', 'No active bans', 'Accounts you ban will be listed here.');
    return `<div class="mp2-list">${bans
      .map(
        (b, i) => `
      <div class="mp2-row">
        <div class="mp2-row-main">
          <span class="mp2-chip" title="Ban number">#${i}</span>
          ${mp2Avatar(b.username, 'mp2-avatar-md')}
          <div class="mp2-row-id">
            <strong>@${esc(b.username)}</strong>
            <span>By @${esc(b.banned_by || 'unknown')} · ${esc(mp2When(b.created_at))}</span>
          </div>
          <span class="mp2-chip mp2-chip-danger">${esc(mp2Remain(b.expires_at, b.is_permanent))}</span>
        </div>
        <p class="mp2-row-reason">${esc(b.reason || 'No reason recorded')}</p>
        <div class="mp2-row-actions">
          <button class="mp2-btn" type="button" data-mp-act="unban" data-user="${esc(b.username)}">✓ Unban</button>
        </div>
      </div>`,
      )
      .join('')}</div>`;
  }

  function mp2RenderMutes() {
    const mutes = mp2State.data.mutes;
    if (!mutes.length)
      return mp2Empty('🔊', 'No active mutes', 'Muted accounts will be listed here.');
    return `<div class="mp2-list">${mutes
      .map(
        m => `
      <div class="mp2-row">
        <div class="mp2-row-main">
          ${mp2Avatar(m.username, 'mp2-avatar-md')}
          <div class="mp2-row-id">
            <strong>@${esc(m.username)}</strong>
            <span>By @${esc(m.muted_by || 'unknown')} · ${esc(mp2When(m.created_at))}</span>
          </div>
          <span class="mp2-chip mp2-chip-warn">${esc(mp2Remain(m.expires_at, m.is_permanent))}</span>
        </div>
        <p class="mp2-row-reason">${esc(m.reason || 'No reason recorded')}</p>
        <div class="mp2-row-actions">
          <button class="mp2-btn" type="button" data-mp-act="unmute" data-user="${esc(m.username)}">🔊 Unmute</button>
        </div>
      </div>`,
      )
      .join('')}</div>`;
  }

  function mp2RenderFrozen() {
    const frozen = mp2State.data.frozen;
    if (!frozen.length)
      return mp2Empty(
        '☀',
        'Nobody is frozen',
        'Frozen accounts are paused until you unfreeze them.',
      );
    return `<div class="mp2-list">${frozen
      .map(
        f => `
      <div class="mp2-row">
        <div class="mp2-row-main">
          ${mp2Avatar(f.username, 'mp2-avatar-md')}
          <div class="mp2-row-id">
            <strong>@${esc(f.username)}</strong>
            <span>By @${esc(f.frozen_by || 'unknown')} · ${esc(mp2When(f.created_at))}</span>
          </div>
          <span class="mp2-chip mp2-chip-info">Frozen</span>
        </div>
        <p class="mp2-row-reason">${esc(f.reason || 'No reason recorded')}</p>
        <div class="mp2-row-actions">
          <button class="mp2-btn" type="button" data-mp-act="unfreeze" data-user="${esc(f.username)}">☀ Unfreeze</button>
        </div>
      </div>`,
      )
      .join('')}</div>`;
  }

  function mp2RenderSlow() {
    const slow = mp2State.data.slow;
    if (!slow.length)
      return mp2Empty(
        '🐢',
        'No slow mode',
        'Set a posting interval for any account from the Users tab.',
      );
    return `<div class="mp2-list">${slow
      .map(
        s => `
      <div class="mp2-row">
        <div class="mp2-row-main">
          ${mp2Avatar(s.username, 'mp2-avatar-md')}
          <div class="mp2-row-id">
            <strong>@${esc(s.username)}</strong>
            <span>Set by @${esc(s.set_by || 'unknown')} · ${esc(mp2When(s.created_at))}</span>
          </div>
          <span class="mp2-chip mp2-chip-muted">${esc(s.seconds || 0)}s between messages</span>
        </div>
        <div class="mp2-row-actions">
          <button class="mp2-btn" type="button" data-mp-act="clear-slow" data-user="${esc(s.username)}">Clear</button>
        </div>
      </div>`,
      )
      .join('')}</div>`;
  }

  function mp2RenderIpBans() {
    const ips = mp2State.data.ips;
    if (!ips.length)
      return mp2Empty('🌐', 'No IP bans', 'Use “Ban an IP address” from the overview to add one.');
    return `<div class="mp2-list">${ips
      .map(
        b => `
      <div class="mp2-row">
        <div class="mp2-row-main">
          <span class="mp2-avatar mp2-avatar-md mp2-avatar-ip">IP</span>
          <div class="mp2-row-id">
            <strong>${esc(b.ip)}</strong>
            <span>By @${esc(b.banned_by || 'unknown')} · ${esc(mp2When(b.created_at))}</span>
          </div>
          <span class="mp2-chip mp2-chip-danger">${esc(mp2Remain(b.expires_at, b.is_permanent))}</span>
        </div>
        <p class="mp2-row-reason">${esc(b.reason || 'No reason recorded')}</p>
        <div class="mp2-row-actions">
          <button class="mp2-btn" type="button" data-mp-act="unban-ip" data-id="${esc(b.ip)}">Unban IP</button>
        </div>
      </div>`,
      )
      .join('')}</div>`;
  }

  function mp2RenderWarnings() {
    const warnings = mp2State.data.warnings
      .slice()
      .sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
    if (!warnings.length) {
      return mp2Empty(
        '⚠',
        'No active warnings',
        'Warnings issued from the Users tab or quick actions will appear here.',
      );
    }
    return `<div class="mp2-list">${warnings
      .map(
        w => `
      <div class="mp2-row">
        <div class="mp2-row-main">
          ${mp2Avatar(w.username, 'mp2-avatar-md')}
          <div class="mp2-row-id">
            <strong>@${esc(w.username)}</strong>
            <span>By @${esc(w.warned_by || 'unknown')} · ${esc(mp2When(w.created_at))}</span>
          </div>
          <span class="mp2-chip mp2-chip-warn">${w.expires_at ? esc(mp2Remain(w.expires_at, false)) : 'No expiry'}</span>
        </div>
        <p class="mp2-row-reason">${esc(w.reason || 'No reason recorded')}</p>
        <div class="mp2-row-actions">
          <button class="mp2-btn" type="button" data-mp-act="clear-warnings" data-user="${esc(w.username)}">Clear @${esc(w.username)}</button>
        </div>
      </div>`,
      )
      .join('')}</div>`;
  }

  function mp2Countdown(until) {
    const diff = Number(until) - Date.now();
    if (!Number.isFinite(diff) || diff <= 0) return 'Ending now';
    return `${mpFmtDur(diff)} left`;
  }

  function mp2InfoCount(key) {
    const info = mp2State.data.info;
    const raw = info && info.counts ? info.counts[key] : undefined;
    return raw == null || !Number.isFinite(Number(raw)) ? null : Number(raw);
  }

  // Number of rows a given purge target would actually remove (from the server),
  // or null when the info payload is unavailable.
  function mp2PurgeCount(key) {
    const info = mp2State.data.info;
    const raw = info && info.purgeable ? info.purgeable[key] : undefined;
    return raw == null || !Number.isFinite(Number(raw)) ? null : Number(raw);
  }

  function mp2StatTile(value, label, tab) {
    const tag = tab ? 'button' : 'div';
    return `<${tag} class="mp2-stat"${tab ? ` type="button" data-mp-tab="${tab}"` : ''}>
      <span class="mp2-stat-value">${value == null ? '—' : esc(value)}</span>
      <span class="mp2-stat-label">${esc(label)}</span>
    </${tag}>`;
  }

  function mp2RenderInfo() {
    const info = mp2State.data.info;
    if (!info) {
      return mp2Empty(
        'ℹ',
        'Info unavailable',
        'The moderation info endpoint could not be reached. Try refreshing the panel.',
        '<button class="mp2-btn" type="button" data-mp-act="reload">Retry</button>',
      );
    }
    const m = info.maintenance || mp2State.data.maintenance || { enabled: false };
    const facts = [
      ['Version', info.version || '—'],
      ['Environment', info.environment || '—'],
      ['Node.js', info.node || '—'],
      ['Server time', mp2When(info.serverTime)],
      ['Your IP', info.yourIp || 'unknown'],
      ['Maintenance', m.enabled ? 'Active' : 'Off'],
    ];
    return `
      <div class="mp2-stats">
        ${mp2StatTile(mp2InfoCount('users'), 'Accounts', 'users')}
        ${mp2StatTile(mp2InfoCount('moderators'), 'Moderators', 'users')}
        ${mp2StatTile(mp2InfoCount('sessions'), 'Active sessions')}
        ${mp2StatTile(mp2InfoCount('messages'), 'Messages')}
        ${mp2StatTile(mp2InfoCount('reportsHandled'), 'Reports handled', 'history')}
        ${mp2StatTile(mp2InfoCount('hookLogs'), 'Activity log')}
      </div>
      <div class="mp2-columns">
        <section class="mp2-card">
          <header class="mp2-card-head"><h3>Runtime</h3><span>Server &amp; request details</span></header>
          <div class="mp2-facts">
            ${facts.map(([label, value]) => `<div class="mp2-fact"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('')}
          </div>
        </section>
        <section class="mp2-card">
          <header class="mp2-card-head"><h3>Live totals</h3><span>Currently in effect</span></header>
          <div class="mp2-facts">
            ${[
              ['Account bans', mp2InfoCount('bans'), 'bans'],
              ['IP bans', mp2InfoCount('ipBans'), 'ipbans'],
              ['Mutes', mp2InfoCount('mutes'), 'mutes'],
              ['Warnings', mp2InfoCount('warnings'), 'warnings'],
              ['Frozen accounts', mp2InfoCount('frozen'), 'frozen'],
              ['Open reports', mp2InfoCount('reportsPending'), 'reports'],
              ['Open appeals', mp2InfoCount('appealsPending'), 'appeals'],
            ]
              .map(
                ([
                  label,
                  value,
                  tab,
                ]) => `<button class="mp2-fact mp2-fact-link" type="button" data-mp-tab="${tab}">
              <span>${esc(label)}</span><strong>${value == null ? '—' : esc(value)}</strong>
            </button>`,
              )
              .join('')}
          </div>
        </section>
      </div>`;
  }

  function mp2RenderHistory() {
    const handled = mp2State.data.reports
      .filter(r => String(r.status || 'pending') !== 'pending')
      .sort(
        (a, b) =>
          Number(b.handled_at || b.created_at || 0) - Number(a.handled_at || a.created_at || 0),
      );
    if (!handled.length) {
      return mp2Empty(
        '🕓',
        'No moderation history',
        'Handled reports and appeals will be archived here after you resolve them.',
      );
    }
    const tone = { approved: 'success', denied: 'danger', dismissed: 'muted', resolved: 'info' };
    const rows = handled
      .slice(0, 150)
      .map(r => {
        const isAppeal = r.message_id === 'appeal';
        const target = String(r.reported || r.target || 'unknown');
        const isIp = target.startsWith('ip:');
        const shown = isIp ? target.slice(3) : target;
        const status = String(r.status || 'handled').toLowerCase();
        const reason = String(r.reason || '').replace(/^\[Ban appeal\]\s*/i, '');
        return `<div class="mp2-row">
        <div class="mp2-row-main">
          ${mp2Avatar(isIp ? 'IP' : target, 'mp2-avatar-md')}
          <div class="mp2-row-id">
            <strong>${isIp ? esc(shown) : '@' + esc(shown)}</strong>
            <span>${isAppeal ? 'Appeal' : 'Report'} · handled by @${esc(r.handled_by || 'unknown')} · ${esc(mp2When(r.handled_at || r.created_at))}</span>
          </div>
          <span class="mp2-chip mp2-chip-${tone[status] || 'muted'}">${esc(status)}</span>
        </div>
        <p class="mp2-row-reason">${esc(reason || 'No reason recorded')}</p>
      </div>`;
      })
      .join('');
    return `<div class="mp2-toolbar">
        <span class="mp2-toolbar-note">${handled.length} handled ${handled.length === 1 ? 'item' : 'items'} · newest first${handled.length > 150 ? ' · showing latest 150' : ''}</span>
      </div>
      <div class="mp2-list">${rows}</div>`;
  }

  function mp2RenderCleanup() {
    const cards = [
      {
        what: 'restrictions',
        title: 'Expired restrictions',
        desc: 'Deactivate lapsed account bans, IP bans and mutes, and delete expired warnings.',
        count: mp2PurgeCount('restrictions'),
        countLabel: 'eligible to purge',
      },
      {
        what: 'reports',
        title: 'Archived reports',
        desc: 'Delete resolved, denied and dismissed reports older than 30 days.',
        count: mp2PurgeCount('reports'),
        countLabel: 'older than 30 days',
      },
      {
        what: 'sessions',
        title: 'Expired sessions',
        desc: 'Remove login sessions whose 30-day lifetime has already ended.',
        count: mp2PurgeCount('sessions'),
        countLabel: 'expired',
      },
      {
        what: 'logs',
        title: 'Activity logs',
        desc: 'Trim hook logs older than 30 days and the change feed older than 7 days.',
        count: mp2PurgeCount('logs'),
        countLabel: 'eligible to trim',
      },
    ];
    return `
      <div class="mp2-toolbar"><span class="mp2-toolbar-note">Cleanup only removes expired or archived rows — active moderation records are never touched.</span></div>
      <div class="mp2-columns">
        ${cards
          .map(
            card => `<section class="mp2-card">
          <header class="mp2-card-head"><h3>${esc(card.title)}</h3><span>${card.count == null ? '—' : esc(card.count)} ${esc(card.countLabel)}</span></header>
          <p class="mp2-card-desc">${esc(card.desc)}</p>
          <div class="mp2-row-actions" style="margin-top:auto">
            <button class="mp2-btn mp2-btn-danger" type="button" data-mp-act="purge" data-what="${card.what}">Purge ${esc(card.title.toLowerCase())}</button>
          </div>
        </section>`,
          )
          .join('')}
      </div>`;
  }

  function mp2RenderMaintenance() {
    const d = mp2State.data;
    const m = d.maintenance || { enabled: false };
    const on = !!m.enabled;
    const until = Number(m.until) || 0;
    const message =
      mp2State.maintMessage != null
        ? mp2State.maintMessage
        : m.message || "SafeBeef is under maintenance. We'll be back soon.";
    const presets = [
      ['900000', '15 min'],
      ['1800000', '30 min'],
      ['3600000', '1 hour'],
      ['21600000', '6 hours'],
      ['86400000', '24 hours'],
      ['manual', 'Manual'],
    ];
    return `<div class="mp2-columns">
      <section class="mp2-card">
        <header class="mp2-card-head">
          <h3>Maintenance mode</h3>
          <span>${on ? 'Active — users see the maintenance page' : 'Site is live'}</span>
        </header>
        <div class="mp2-row-main" style="justify-content:space-between">
          <div class="mp2-row-id">
            <strong>Status</strong>
            <span>${on ? `Enabled by @${esc(m.enabled_by || 'system')} · ${esc(mp2When(m.enabled_at))}` : 'Disabled'}</span>
          </div>
          <span class="mp2-chip ${on ? 'mp2-chip-danger' : 'mp2-chip-info'}">${on ? 'ON' : 'OFF'}</span>
        </div>
        ${
          on
            ? `<div class="mp2-facts">
          <div class="mp2-fact"><span>Auto return</span><strong>${until ? `<span data-mp-remain="${until}">${esc(mp2Countdown(until))}</span> · ${esc(mp2When(until))}` : 'Manual — stays until disabled'}</strong></div>
        </div>`
            : ''
        }
        <label class="mp2-field">
          <span class="mp2-field-label">Message shown to users</span>
          <textarea id="mp2MaintMessage" class="mp2-textarea" rows="3" maxlength="1000" placeholder="SafeBeef is under maintenance. We'll be back soon.">${esc(message)}</textarea>
        </label>
        <div>
          <span class="mp2-field-label">Activate for</span>
          <div class="mp2-durations">
            ${presets.map(([dur, label]) => `<button class="mp2-duration" type="button" data-mp-act="maint-enable" data-dur="${dur}">${esc(label)}</button>`).join('')}
          </div>
        </div>
        <div class="mp2-row-actions" style="margin-top:auto">
          ${on ? '<button class="mp2-btn mp2-btn-success" type="button" data-mp-act="maint-disable">Disable maintenance</button>' : ''}
          <button class="mp2-btn" type="button" data-mp-act="maint-dialog">Advanced…</button>
        </div>
      </section>
      <section class="mp2-card">
        <header class="mp2-card-head"><h3>Live restrictions</h3><span>Current totals</span></header>
        <div class="mp2-facts">
          ${[
            ['IP bans', d.ips.length],
            ['Account bans', d.bans.length],
            ['Mutes', d.mutes.length],
            ['Warnings', d.warnings.length],
            ['Frozen accounts', d.frozen.length],
          ]
            .map(
              ([label, count]) =>
                `<div class="mp2-fact"><span>${esc(label)}</span><strong>${esc(count)}</strong></div>`,
            )
            .join('')}
        </div>
        <div class="mp2-row-actions" style="margin-top:auto">
          <button class="mp2-btn" type="button" data-mp-act="quick-ipban">Ban an IP address</button>
          <button class="mp2-btn" type="button" data-mp-act="maint-dialog">Open maintenance dialog</button>
        </div>
      </section>
    </div>`;
  }

  function mp2RenderPane() {
    if (mp2State.loading) {
      return `<div class="mp2-skeleton">
        <span></span><span></span><span></span><span></span>
      </div>`;
    }
    switch (mp2State.tab) {
      case 'info':
        return mp2RenderInfo();
      case 'users':
        return mp2RenderUsers();
      case 'reports':
        return mp2RenderReports();
      case 'appeals':
        return mp2RenderAppeals();
      case 'history':
        return mp2RenderHistory();
      case 'bans':
        return mp2RenderBans();
      case 'mutes':
        return mp2RenderMutes();
      case 'frozen':
        return mp2RenderFrozen();
      case 'slowmode':
        return mp2RenderSlow();
      case 'warnings':
        return mp2RenderWarnings();
      case 'ipbans':
        return mp2RenderIpBans();
      case 'cleanup':
        return mp2RenderCleanup();
      case 'maintenance':
        return mp2RenderMaintenance();
      default:
        return mp2RenderOverview();
    }
  }

  function mp2Paint(overlay) {
    const nav = overlay.querySelector('.mp2-nav');
    if (nav) {
      nav.querySelectorAll('[data-mp-tab]').forEach(btn => {
        btn.classList.toggle('is-active', btn.dataset.mpTab === mp2State.tab);
        const count = btn.querySelector('[data-mp-count]');
        if (count) {
          const n = mp2CountFor(btn.dataset.mpTab);
          count.textContent = n ? String(n) : '';
          count.hidden = !n;
          count.classList.toggle(
            'is-hot',
            (btn.dataset.mpTab === 'reports' || btn.dataset.mpTab === 'appeals') && n > 0,
          );
        }
      });
    }
    const pane = overlay.querySelector('.mp2-pane');
    if (pane) pane.innerHTML = mp2RenderPane();
    overlay.dataset.tab = mp2State.tab;
  }

  async function mp2Reload(overlay, showSkeleton) {
    if (!overlay || !overlay.isConnected) return;
    if (showSkeleton) {
      mp2State.loading = true;
      mp2Paint(overlay);
    }
    await mp2Load();
    if (!overlay.isConnected) return;
    mp2Paint(overlay);
  }

  function mp2Close(overlay) {
    if (overlay) {
      if (overlay._mp2Ticker) clearInterval(overlay._mp2Ticker);
      overlay.remove();
    }
    document.body.classList.remove('mp2-lock');
    if (mp2EscHandler) {
      document.removeEventListener('keydown', mp2EscHandler);
      mp2EscHandler = null;
    }
  }

  function mp2QuickTarget(overlay) {
    const input = overlay.querySelector('#mp2QuickUser');
    const value = String((input && input.value) || '')
      .trim()
      .replace(/^@+/, '');
    if (!value) {
      mpToast({
        title: 'Username required',
        msg: 'Enter the account you want to act on.',
        type: 'warn',
      });
      if (input) input.focus();
      return '';
    }
    const exists = mp2State.data.users.some(u => mp2Name(u).toLowerCase() === value.toLowerCase());
    if (!exists) {
      mpToast({
        title: 'User not found',
        msg: `@${value} is not in the account list.`,
        type: 'warn',
      });
      return '';
    }
    const found = mp2State.data.users.find(u => mp2Name(u).toLowerCase() === value.toLowerCase());
    return mp2Name(found);
  }

  async function mp2Action(overlay, act, user, id, data) {
    data = data || {};
    const call = async (fn, ...args) => {
      if (typeof fn !== 'function') {
        mpToast({
          title: 'Unavailable',
          msg: 'This action needs the moderation dialogs to be loaded.',
          type: 'error',
        });
        return null;
      }
      return fn(...args);
    };
    try {
      switch (act) {
        case 'quick-ban': {
          const target = mp2QuickTarget(overlay);
          if (!target) return;
          if ((await call(window.openBanDialog, target)) != null) await mp2Reload(overlay);
          return;
        }
        case 'quick-mute': {
          const target = mp2QuickTarget(overlay);
          if (!target) return;
          if ((await call(window.openMuteDialog, target)) != null) await mp2Reload(overlay);
          return;
        }
        case 'quick-warn': {
          const target = mp2QuickTarget(overlay);
          if (!target) return;
          if ((await call(window.openWarnDialog, target)) != null) await mp2Reload(overlay);
          return;
        }
        case 'quick-freeze': {
          const target = mp2QuickTarget(overlay);
          if (!target) return;
          if ((await call(window.openFreezeDialog, target)) != null) await mp2Reload(overlay);
          return;
        }
        case 'quick-slow': {
          const target = mp2QuickTarget(overlay);
          if (!target) return;
          if ((await call(window.openSlowModeDialog, target)) != null) await mp2Reload(overlay);
          return;
        }
        case 'quick-profile': {
          const target = mp2QuickTarget(overlay);
          if (!target) return;
          await call(window.openProfileEditDialog, target);
          return;
        }
        case 'quick-ipban':
          await call(window.openIpBanDialog);
          await mp2Reload(overlay);
          return;

        case 'profile':
          await call(window.openProfileEditDialog, user);
          return;
        case 'ban':
          if ((await call(window.openBanDialog, user)) != null) await mp2Reload(overlay);
          return;
        case 'unban':
          if ((await call(window.openUnbanDialog, user)) != null) await mp2Reload(overlay);
          return;
        case 'mute':
          if ((await call(window.openMuteDialog, user)) != null) await mp2Reload(overlay);
          return;
        case 'unmute':
          if ((await call(window.openUnmuteDialog, user)) != null) await mp2Reload(overlay);
          return;
        case 'warn':
          if ((await call(window.openWarnDialog, user)) != null) await mp2Reload(overlay);
          return;
        case 'freeze':
          if ((await call(window.openFreezeDialog, user)) != null) await mp2Reload(overlay);
          return;
        case 'unfreeze':
          if ((await call(window.openUnfreezeDialog, user)) != null) await mp2Reload(overlay);
          return;
        case 'slow':
          if ((await call(window.openSlowModeDialog, user)) != null) await mp2Reload(overlay);
          return;
        case 'report-user':
          await call(window.openReportDialog, user);
          return;

        case 'clear-slow': {
          const ok =
            typeof window.sbConfirm === 'function'
              ? await window.sbConfirm({
                  icon: '🐢',
                  title: 'Clear slow mode',
                  message: `Remove the posting delay for @${user}?`,
                  confirmText: 'Clear',
                  confirmClass: 'primary',
                })
              : window.confirm(`Clear slow mode for @${user}?`);
          if (!ok) return;
          await API.clearSlowMode(user);
          mpToast({ title: 'Slow mode cleared', msg: `@${user}`, type: 'success' });
          await mp2Reload(overlay);
          return;
        }

        case 'dismiss-report':
          if ((await call(window.openReportDecisionDialog, Number(id), 'dismiss')) != null)
            await mp2Reload(overlay);
          return;
        case 'resolve-report':
          if ((await call(window.openReportDecisionDialog, Number(id), 'resolve')) != null)
            await mp2Reload(overlay);
          return;
        case 'approve-appeal':
          if ((await call(window.openAppealDecisionDialog, id, 'approve')) != null)
            await mp2Reload(overlay);
          return;
        case 'deny-appeal':
          if ((await call(window.openAppealDecisionDialog, id, 'deny')) != null)
            await mp2Reload(overlay);
          return;

        case 'unban-ip': {
          const ok =
            typeof window.sbConfirm === 'function'
              ? await window.sbConfirm({
                  icon: '🌐',
                  title: 'Unban IP',
                  message: `Lift the ban on ${id}?`,
                  confirmText: 'Unban',
                  confirmClass: 'success',
                })
              : window.confirm(`Unban ${id}?`);
          if (!ok) return;
          await API.ipUnban({ ip: id });
          mpToast({ title: 'IP unbanned', msg: id, type: 'success' });
          await mp2Reload(overlay);
          return;
        }

        case 'clear-warnings': {
          const ok =
            typeof window.sbConfirm === 'function'
              ? await window.sbConfirm({
                  icon: '⚠',
                  title: 'Clear warnings',
                  message: `Remove every active warning from @${user}?`,
                  confirmText: 'Clear warnings',
                  confirmClass: 'primary',
                })
              : window.confirm(`Clear all warnings for @${user}?`);
          if (!ok) return;
          await API.clearWarnings(user);
          mpToast({ title: 'Warnings cleared', msg: `@${user}`, type: 'success' });
          await mp2Reload(overlay);
          return;
        }

        case 'reload':
          await mp2Reload(overlay, true);
          return;

        case 'maint-dialog':
        case 'maintenance': {
          if (typeof window.openMaintenanceDialog === 'function') {
            await window.openMaintenanceDialog();
          } else {
            const current = mp2State.data.maintenance || { enabled: false };
            await API.setMaintenanceState({
              enabled: !current.enabled,
              message: current.message || null,
              until: current.enabled ? null : Date.now() + 3600000,
            });
          }
          await mp2Reload(overlay);
          return;
        }

        case 'maint-enable': {
          const manual = data.dur === 'manual';
          const duration = manual ? 0 : Number(data.dur);
          if (!manual && (!Number.isFinite(duration) || duration <= 0)) return;
          const ok =
            typeof window.sbConfirm === 'function'
              ? await window.sbConfirm({
                  icon: '🛠',
                  title: 'Enable maintenance mode',
                  message: manual
                    ? 'Non-moderators will be sent to the maintenance page until you disable it.'
                    : `Non-moderators will be sent to the maintenance page for ${mpFmtDur(duration)}.`,
                  confirmText: 'Enable',
                  confirmClass: 'danger',
                })
              : window.confirm(
                  `Enable maintenance mode${manual ? '' : ` for ${mpFmtDur(duration)}`}?`,
                );
          if (!ok) return;
          const input = overlay.querySelector('#mp2MaintMessage');
          const message =
            String((input && input.value) || '')
              .trim()
              .slice(0, 1000) ||
            (mp2State.data.maintenance && mp2State.data.maintenance.message) ||
            "SafeBeef is under maintenance. We'll be back soon.";
          await API.setMaintenanceState({
            enabled: true,
            message,
            until: manual ? null : Date.now() + duration,
          });
          mpToast({
            title: 'Maintenance enabled',
            msg: manual
              ? 'Stays on until you disable it.'
              : `Auto-return in ${mpFmtDur(duration)}.`,
            type: 'warn',
          });
          await mp2Reload(overlay);
          return;
        }

        case 'maint-disable': {
          const ok =
            typeof window.sbConfirm === 'function'
              ? await window.sbConfirm({
                  icon: '✓',
                  title: 'Disable maintenance',
                  message: 'Take the site out of maintenance mode?',
                  confirmText: 'Disable',
                  confirmClass: 'success',
                })
              : window.confirm('Disable maintenance mode?');
          if (!ok) return;
          await API.setMaintenanceState({ enabled: false, message: null, until: null });
          mpToast({ title: 'Maintenance disabled', msg: 'Site is live again.', type: 'success' });
          await mp2Reload(overlay);
          return;
        }

        case 'purge': {
          const what = String(data.what || '');
          const labels = {
            restrictions:
              'Deactivate every expired ban, IP ban and mute, and delete expired warnings?',
            reports: 'Delete resolved, denied and dismissed reports older than 30 days?',
            sessions: 'Delete every expired login session?',
            logs: 'Delete hook logs older than 30 days and change-feed rows older than 7 days?',
          };
          if (!labels[what]) return;
          const ok =
            typeof window.sbConfirm === 'function'
              ? await window.sbConfirm({
                  icon: '🧹',
                  title: 'Run cleanup',
                  message: labels[what],
                  confirmText: 'Purge',
                  confirmClass: 'danger',
                })
              : window.confirm(labels[what]);
          if (!ok) return;
          const result = await API.purgeModeration(what);
          const cleared = (result && result.cleared) || {};
          const clearedLabels = {
            bans: 'account bans deactivated',
            ipBans: 'IP bans deactivated',
            mutes: 'mutes deactivated',
            warnings: 'warnings removed',
            reports: 'reports removed',
            sessions: 'sessions removed',
            hookLogs: 'hook logs trimmed',
            changes: 'change-feed rows trimmed',
          };
          const parts = Object.entries(cleared)
            .filter(([, count]) => Number(count) > 0)
            .map(([key, count]) => `${count} ${clearedLabels[key] || key}`);
          mpToast({
            title: parts.length ? 'Cleanup complete' : 'Nothing to clean up',
            msg: parts.length ? parts.join(' · ') : 'No expired or archived rows were found.',
            type: parts.length ? 'success' : 'info',
          });
          await mp2Reload(overlay);
          return;
        }

        default:
          return;
      }
    } catch (error) {
      mpToast({
        title: 'Action failed',
        msg: (error && (error.message || error.error)) || 'Something went wrong.',
        type: 'error',
      });
    }
  }

  function mp2Mount() {
    const overlay = document.createElement('div');
    overlay.className = 'mod-panel mp2-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Moderation panel');
    overlay.innerHTML = `
      <div class="mp2-shell">
        <header class="mp2-head">
          <div class="mp2-title">
            <span class="mp2-shield" aria-hidden="true">🛡</span>
            <div>
              <h2>Moderation</h2>
              <p>Accounts, reports, appeals and restrictions</p>
            </div>
          </div>
          <div class="mp2-head-actions">
            <button class="mp2-btn mp2-refresh" type="button"><span aria-hidden="true">↻</span> Refresh</button>
            <button class="mp2-btn mp2-close" type="button" aria-label="Close moderation panel">✕</button>
          </div>
        </header>
        <div class="mp2-body">
          <nav class="mp2-nav" aria-label="Moderation sections">
            ${MP2_TABS.map(
              ([id, label, icon]) => `
              <button class="mp2-tab${id === 'overview' ? ' is-active' : ''}" type="button" data-mp-tab="${id}">
                <span class="mp2-tab-icon" aria-hidden="true">${icon}</span>
                <span class="mp2-tab-label">${esc(label)}</span>
                <span class="mp2-count" data-mp-count hidden></span>
              </button>`,
            ).join('')}
          </nav>
          <div class="mp2-pane" role="region" aria-live="polite"></div>
        </div>
      </div>`;

    overlay.addEventListener('mousedown', e => {
      if (e.target === overlay) mp2Close(overlay);
    });
    overlay.querySelector('.mp2-close').addEventListener('click', () => mp2Close(overlay));
    overlay.querySelector('.mp2-refresh').addEventListener('click', async () => {
      const btn = overlay.querySelector('.mp2-refresh');
      btn.classList.add('is-busy');
      await mp2Reload(overlay, true);
      btn.classList.remove('is-busy');
      mpToast({ title: 'Refreshed', msg: 'Moderation data is up to date.', type: 'success' });
    });

    overlay.addEventListener('click', async e => {
      const tabBtn = e.target.closest('[data-mp-tab]');
      if (tabBtn && overlay.contains(tabBtn)) {
        mp2State.tab = tabBtn.dataset.mpTab;
        mp2State.search = '';
        mp2Paint(overlay);
        const pane = overlay.querySelector('.mp2-pane');
        if (pane) pane.scrollTop = 0;
        return;
      }
      const menuBtn = e.target.closest('[data-mp-menu]');
      if (menuBtn) {
        const row = menuBtn.closest('.mp2-user-row');
        if (row) row.classList.toggle('open');
        return;
      }
      const actionBtn = e.target.closest('[data-mp-act]');
      if (!actionBtn) return;
      await mp2Action(
        overlay,
        actionBtn.dataset.mpAct,
        actionBtn.dataset.user || '',
        actionBtn.dataset.id || '',
        actionBtn.dataset,
      );
    });

    overlay.addEventListener('input', e => {
      if (e.target && e.target.id === 'mp2MaintMessage') {
        mp2State.maintMessage = e.target.value;
        return;
      }
      if (e.target && e.target.id === 'mp2UserSearch') {
        mp2State.search = e.target.value;
        const list = overlay.querySelector('#mp2UserList');
        const q = mp2State.search.trim().toLowerCase();
        const users = mp2State.data.users
          .filter(
            u =>
              !q ||
              String(u.username || '')
                .toLowerCase()
                .includes(q) ||
              String(u.display_name || '')
                .toLowerCase()
                .includes(q),
          )
          .slice()
          .sort((a, b) => mp2RoleRank(a) - mp2RoleRank(b) || mp2Name(a).localeCompare(mp2Name(b)));
        if (list) list.innerHTML = mp2UsersListHtml(users);
        const note = overlay.querySelector('.mp2-toolbar-note');
        if (note) note.textContent = `${users.length} of ${mp2State.data.users.length}`;
      }
    });

    mp2EscHandler = e => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('.modal-overlay')) return;
      if (overlay.isConnected) mp2Close(overlay);
    };
    document.addEventListener('keydown', mp2EscHandler);

    overlay._mp2Ticker = setInterval(() => {
      if (!overlay.isConnected) {
        clearInterval(overlay._mp2Ticker);
        return;
      }
      const remainEl = overlay.querySelector('[data-mp-remain]');
      if (!remainEl) return;
      const until = Number(remainEl.dataset.mpRemain);
      if (!Number.isFinite(until)) return;
      remainEl.textContent = mp2Countdown(until);
      // The server disables timed maintenance on read; refresh once it lapses.
      if (until <= Date.now() && !overlay._mp2Expired) {
        overlay._mp2Expired = true;
        mp2Reload(overlay);
      }
    }, 1000);

    return overlay;
  }

  window.openModPanel = function openModPanel() {
    const existing = document.querySelector('.mod-panel.mp2-overlay');
    if (existing) {
      mp2Close(existing);
      return;
    }
    if (!mp2Allowed()) {
      mpToast({
        title: 'Moderator only',
        msg: 'Your account does not have moderation access.',
        type: 'error',
      });
      return;
    }
    mp2State.tab = 'overview';
    mp2State.search = '';
    const overlay = mp2Mount();
    document.body.appendChild(overlay);
    document.body.classList.add('mp2-lock');
    mp2Reload(overlay, true);
  };

  window.mp2RefreshModPanel = function () {
    const overlay = document.querySelector('.mod-panel.mp2-overlay');
    if (overlay) mp2Reload(overlay);
  };
})();
