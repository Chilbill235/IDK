/* SafeBeef v84 — stats dialog */
'use strict';
(function () {
  const esc = value =>
    String(value == null ? '' : value).replace(
      /[&<>"']/g,
      char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
    );

  function fmtBytes(bytes) {
    const value = Number(bytes);
    if (!Number.isFinite(value) || value <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
    return `${(value / Math.pow(1024, index)).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
  }

  function fmtDuration(ms) {
    const total = Math.max(0, Math.floor(Number(ms) / 1000));
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    if (days) return `${days}d ${hours}h`;
    if (hours) return `${hours}h ${minutes}m`;
    if (minutes) return `${minutes}m ${seconds}s`;
    return `${seconds}s`;
  }

  function localMessageStats() {
    let messages = 0;
    let chats = 0;
    try {
      Object.keys(localStorage)
        .filter(key => key.startsWith('sb26_chat_'))
        .forEach(key => {
          try {
            const list = JSON.parse(localStorage.getItem(key) || '[]');
            if (Array.isArray(list)) {
              messages += list.length;
              chats += 1;
            }
          } catch (e) {}
        });
    } catch (e) {}
    return { messages, chats };
  }

  function tile(label, value, extra, tone) {
    return `<div class="stx-tile${tone ? ' is-' + tone : ''}"><div class="stx-tile-val">${esc(value)}${extra ? `<small>${esc(extra)}</small>` : ''}</div><div class="stx-tile-label">${esc(label)}</div></div>`;
  }

  function line(label, value) {
    return `<div class="stx-line"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;
  }

  window.openStats = async function () {
    if (document.querySelector('[data-stats-overlay]')) return;
    const me = window.ME || {};
    const username = me.username || '';
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.dataset.statsOverlay = '1';
    overlay.innerHTML = `
      <div class="modal stats-modal" role="dialog" aria-modal="true" aria-labelledby="statsTitle">
        <div class="modal-header">
          <div class="modal-icon">📊</div>
          <div><h3 class="modal-title" id="statsTitle">Your stats</h3><div class="modal-subtitle">@${esc(username)} · live account insights</div></div>
          <button class="modal-close" type="button" aria-label="Close stats">×</button>
        </div>
        <div class="modal-body stats-body" data-stats-body>
          <div class="stx-hero">
            <div class="avatar">${window.SBAvatar ? SBAvatar.html({ username, avatar: me.avatar, avatarImage: me.avatar_image || me.avatarImage }) : esc(me.avatar || '🙂')}</div>
            <div class="stx-id">
              <h3>${esc(me.display || username)}</h3>
              <p>@${esc(username)}</p>
              <div class="stx-id-badges" data-stats-badges><span class="badge badge-success">✓ Signed in</span></div>
            </div>
            <span class="stx-freshness" data-stats-clock>live</span>
          </div>
          <div class="stx-sec"><div class="stx-sec-head"><span class="stx-sec-title">Account</span><span class="stx-sec-hint">All time</span></div><div class="stx-grid" data-stats-account>${tile('Account age', '—')}${tile('Local messages', '—')}${tile('Hook events', '—')}${tile('Warnings', '—')}</div></div>
          <div class="stx-sec"><div class="stx-sec-head"><span class="stx-sec-title">This session</span><span class="stx-sec-hint">Since page load</span></div><div class="stx-grid" data-stats-session>${tile('Keys pressed', '—')}${tile('Clicks', '—')}${tile('Modules used', '—')}${tile('Uptime', '—')}</div></div>
          <div class="stx-sec"><div class="stx-sec-head"><span class="stx-sec-title">Workspace</span><span class="stx-sec-hint">v84</span></div><div class="stx-list" data-stats-workspace>${line('Loading…', '—')}</div></div>
          <div class="stx-sec"><div class="stx-sec-head"><span class="stx-sec-title">Device &amp; connection</span><span class="stx-sec-hint">Hardware signature</span></div><div class="stx-list" data-stats-device>${line('Device ID', '—')}</div></div>
          <div class="stx-sec"><div class="stx-sec-head"><span class="stx-sec-title">Local storage</span><span class="stx-sec-hint" data-stats-storage-label>—</span></div><div class="stx-meter-row"><span data-stats-storage-used>0 B used</span><span data-stats-storage-quota>—</span></div><div class="stx-meter"><i data-stats-meter style="width:0%"></i></div><div class="stx-chips" style="margin-top:10px" data-stats-chips></div></div>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const close = () => {
      overlay.remove();
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKey);
      clearInterval(clockTimer);
    };
    const onKey = event => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('click', event => {
      if (event.target === overlay) close();
    });
    overlay.querySelector('.modal-close').onclick = close;

    const clock = overlay.querySelector('[data-stats-clock]');
    const clockTimer = setInterval(() => {
      if (!clock || !clock.isConnected) {
        clearInterval(clockTimer);
        return;
      }
      clock.textContent = new Date().toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    }, 1000);
    clock.textContent = new Date().toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    });

    const state = window.state || {};
    const users = window.Auth && Auth.getUsers ? Auth.getUsers() : {};
    const fresh = users[username] || me;
    const joinedRaw = fresh.created_at || fresh.createdAt || me.createdAt || 0;
    const joined = Number(joinedRaw) || null;
    const ageDays = joined ? Math.max(0, Math.floor((Date.now() - joined) / 86400000)) : null;

    const local = localMessageStats();
    const sessionKeys = Number(state.keys) || 0;
    const sessionClicks = Number(state.clicks) || 0;
    const recentModules = Array.isArray(state.recentModules) ? state.recentModules : [];
    const startAt = Date.now() - (window.performance?.now?.() || 0);

    const accountGrid = overlay.querySelector('[data-stats-account]');
    if (accountGrid) {
      accountGrid.innerHTML = [
        tile(
          'Account age',
          ageDays == null ? '—' : `${ageDays}`,
          ageDays == null ? '' : 'days',
          ageDays != null && ageDays < 7 ? 'accent' : '',
        ),
        tile(
          'Local messages',
          String(local.messages),
          `${local.chats} chat${local.chats === 1 ? '' : 's'}`,
        ),
        tile('Hook events', '…'),
        tile('Warnings', '…'),
      ].join('');
    }
    const sessionGrid = overlay.querySelector('[data-stats-session]');
    if (sessionGrid) {
      sessionGrid.innerHTML = [
        tile('Keys pressed', String(sessionKeys), '', 'accent'),
        tile('Clicks', String(sessionClicks)),
        tile(
          'Modules used',
          String(recentModules.length),
          `of ${(window.MODULE_REGISTRY || []).length}`,
        ),
        tile('Uptime', fmtDuration(Date.now() - startAt)),
      ].join('');
    }

    const accountRole =
      window.Auth && Auth.isOwner && Auth.isOwner(username)
        ? 'Owner'
        : window.Auth && Auth.isMod && Auth.isMod(username)
          ? 'Moderator'
          : 'Member';
    const online = Array.isArray(state.zombies)
      ? state.zombies.filter(z => !z.isMe && z.visible !== false).length
      : 0;
    const workspace = overlay.querySelector('[data-stats-workspace]');
    if (workspace) {
      workspace.innerHTML = [
        line('Role', accountRole),
        line('Online now', `${online} user${online === 1 ? '' : 's'}`),
        line('Modules available', String((window.MODULE_REGISTRY || []).length)),
        line(
          'Joined',
          joined
            ? new Date(joined).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })
            : '—',
        ),
      ].join('');
    }

    const fp = String(window.SB_DEVICE_FP || '');
    const device = overlay.querySelector('[data-stats-device]');
    if (device) {
      const conn =
        navigator.connection || navigator.mozConnection || navigator.webkitConnection || {};
      device.innerHTML = [
        `<div class="stx-line"><span>Device ID</span><strong><span class="dev-chip"><code title="${esc(fp)}">${esc(fp ? fp.slice(0, 12) + '…' : 'unavailable')}</code><button type="button" class="btn btn-secondary btn-sm" data-stats-copy style="padding:1px 6px">Copy</button></span></strong></div>`,
        line('Platform', navigator.platform || '—'),
        line(
          'Screen',
          `${window.screen?.width || 0}×${window.screen?.height || 0} @${window.devicePixelRatio || 1}x`,
        ),
        line('Timezone', Intl.DateTimeFormat().resolvedOptions().timeZone || '—'),
        line(
          'Network',
          conn.effectiveType
            ? `${conn.effectiveType}${conn.downlink ? ` · ${conn.downlink} Mbps` : ''}`
            : navigator.onLine
              ? 'online'
              : 'offline',
        ),
        line('Language', navigator.language || '—'),
      ].join('');
      const copyBtn = device.querySelector('[data-stats-copy]');
      if (copyBtn)
        copyBtn.onclick = async () => {
          try {
            if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(fp);
            else {
              const area = document.createElement('textarea');
              area.value = fp;
              document.body.appendChild(area);
              area.select();
              document.execCommand('copy');
              area.remove();
            }
            copyBtn.textContent = 'Copied';
            setTimeout(() => {
              if (copyBtn.isConnected) copyBtn.textContent = 'Copy';
            }, 1400);
          } catch (e) {
            copyBtn.textContent = 'Failed';
          }
        };
    }

    const chips = overlay.querySelector('[data-stats-chips]');
    if (chips) {
      chips.innerHTML = [
        `<span class="stx-chip">💬 <b>${local.chats}</b> cached chats</span>`,
        `<span class="stx-chip">🎣 <b>${recentModules.length}</b> recent modules</span>`,
        `<span class="stx-chip">⚡ <b>${window.performance?.now ? Math.round(window.performance.now() / 1000) : 0}s</b> page age</span>`,
      ].join('');
    }

    try {
      const estimate = await navigator.storage?.estimate?.();
      if (estimate) {
        const used = Number(estimate.usage) || 0;
        const quota = Number(estimate.quota) || 0;
        const percent = quota ? Math.min(100, (used / quota) * 100) : 0;
        const usedEl = overlay.querySelector('[data-stats-storage-used]');
        const quotaEl = overlay.querySelector('[data-stats-storage-quota]');
        const meter = overlay.querySelector('[data-stats-meter]');
        const label = overlay.querySelector('[data-stats-storage-label]');
        if (usedEl) usedEl.textContent = `${fmtBytes(used)} used`;
        if (quotaEl) quotaEl.textContent = `of ${fmtBytes(quota)}`;
        if (meter) meter.style.width = `${percent.toFixed(1)}%`;
        if (label) label.textContent = `${percent.toFixed(percent < 1 ? 2 : 1)}%`;
      }
    } catch (e) {}

    Promise.all([
      window.API?.getWarnings ? API.getWarnings(username).catch(() => null) : Promise.resolve(null),
      window.API?.getHookLogs
        ? API.getHookLogs(username, null, 200).catch(() => null)
        : Promise.resolve(null),
      window.API?.getPresence ? API.getPresence().catch(() => null) : Promise.resolve(null),
      window.API?.getUsers ? API.getUsers().catch(() => null) : Promise.resolve(null),
    ]).then(([warnRes, hookRes, presenceRes, usersRes]) => {
      if (!overlay.isConnected) return;
      const warnings = Array.isArray(warnRes?.warnings)
        ? warnRes.warnings.filter(w => !w.expires_at || Number(w.expires_at) > Date.now())
        : [];
      const hooks = Array.isArray(hookRes?.logs) ? hookRes.logs.length : 0;
      if (accountGrid) {
        accountGrid.innerHTML = [
          tile(
            'Account age',
            ageDays == null ? '—' : `${ageDays}`,
            ageDays == null ? '' : 'days',
            ageDays != null && ageDays < 7 ? 'accent' : '',
          ),
          tile(
            'Local messages',
            String(local.messages),
            `${local.chats} chat${local.chats === 1 ? '' : 's'}`,
          ),
          tile('Hook events', hooks >= 200 ? '200+' : String(hooks)),
          tile(
            'Warnings',
            String(warnings.length),
            warnings.length ? 'active' : 'clean',
            warnings.length ? 'warn' : 'success',
          ),
        ].join('');
      }
      const badges = overlay.querySelector('[data-stats-badges]');
      if (badges) {
        badges.innerHTML = [
          accountRole === 'Owner'
            ? '<span class="badge badge-warning">OWNER</span>'
            : accountRole === 'Moderator'
              ? '<span class="badge badge-purple">MOD</span>'
              : '<span class="badge">MEMBER</span>',
          warnings.length
            ? `<span class="badge badge-warning">⚠ ${warnings.length} warning${warnings.length === 1 ? '' : 's'}</span>`
            : '<span class="badge badge-success">✓ Good standing</span>',
          navigator.onLine === false
            ? '<span class="badge badge-danger">Offline</span>'
            : '<span class="badge badge-success">Online</span>',
        ].join('');
      }
      if (workspace) {
        const onlineNow = Array.isArray(presenceRes?.users)
          ? presenceRes.users.filter(
              u => String(u.username).toLowerCase() !== username.toLowerCase(),
            ).length
          : online;
        const totalAccounts = Array.isArray(usersRes?.users)
          ? usersRes.users.length
          : Object.keys(users || {}).length;
        workspace.innerHTML = [
          line('Role', accountRole),
          line('Online now', `${onlineNow} user${onlineNow === 1 ? '' : 's'}`),
          line('Total accounts', String(totalAccounts || 0)),
          line('Modules available', String((window.MODULE_REGISTRY || []).length)),
          line(
            'Joined',
            joined
              ? new Date(joined).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                })
              : '—',
          ),
        ].join('');
      }
    });

    setTimeout(() => overlay.querySelector('.modal-close')?.focus(), 60);
  };

  window.openStatsDialog = window.openStats;
})();
