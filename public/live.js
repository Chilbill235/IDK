/* SafeBeef v84 — Live reactive hub (server-polling, no localStorage hooks) */
'use strict';
(function () {
  const subscribers = {};
  function on(topic, fn) {
    subscribers[topic] = subscribers[topic] || new Set();
    subscribers[topic].add(fn);
    return () => subscribers[topic]?.delete(fn);
  }
  function off(topic, fn) {
    subscribers[topic]?.delete(fn);
  }
  function emit(topic, payload) {
    const set = subscribers[topic];
    if (!set) return;
    for (const fn of set) {
      try {
        fn(payload);
      } catch (e) {
        console.warn('[live]', topic, e);
      }
    }
  }
  const pending = {};
  function emitDebounced(topic, payload, delayMs = 60) {
    if (pending[topic]) clearTimeout(pending[topic].timer);
    pending[topic] = pending[topic] || {};
    pending[topic].payload = payload;
    pending[topic].timer = setTimeout(() => {
      const p = pending[topic].payload;
      delete pending[topic];
      emit(topic, p);
    }, delayMs);
  }
  function notifyModFull() {
    emit('userList');
    emit('bans');
    emit('mutes');
    emit('warnings');
    emit('appeals');
    emit('auditLog');
    emit('modPanel');
    emitDebounced('stats', null, 120);
  }

  // The Live topics above have no subscribers, so the poll also drives the
  // actual UI refresh directly. The mod panel reloads by reopening (which
  // re-fetches bans, IP bans, mutes, etc.).
  function refreshModPanel() {
    if (!window.AM_PRIVILEGED) return;
    const panel = document.querySelector('.mod-panel');
    if (panel) {
      panel.remove();
      try {
        window.openModPanel?.();
      } catch (e) {}
    }
  }

  let pollInterval = null;
  let lastChangeId = 0;
  let primed = false;

  function startLivePolling() {
    if (pollInterval) return;
    pollInterval = setInterval(async () => {
      if (!window.Auth?.current()) return;
      try {
        const res = await API.getChanges(lastChangeId, primed ? 50 : 200);
        if (!primed) {
          // First poll establishes a baseline so historical moderation events
          // never replay as spurious toasts on load.
          const maxId = (res.changes || []).reduce(
            (m, c) => Math.max(m, Number(c.id) || 0),
            lastChangeId,
          );
          lastChangeId = Math.max(lastChangeId, maxId);
          primed = true;
        } else if (res.changes && res.changes.length) {
          let modDirty = false;
          let selfBan = null;
          for (const change of res.changes) {
            lastChangeId = change.id;
            switch (change.table_name) {
              case 'users':
                emit('userList');
                emit('modPanel');
                emit('profile');
                break;
              case 'bans':
                emit('bans');
                emit('userList');
                emit('modPanel');
                emit('auditLog');
                emitDebounced('stats', null, 100);
                break;
              case 'ip_bans':
                emit('ipbans');
                emit('bans');
                emit('modPanel');
                emit('userList');
                break;
              case 'mutes':
                emit('mutes');
                emit('userList');
                emit('modPanel');
                break;
              case 'warnings':
                emit('warnings');
                emit('userList');
                emit('modPanel');
                emitDebounced('stats', null, 100);
                break;
              case 'frozen_users':
                emit('frozen');
                emit('userList');
                emit('modPanel');
                break;
              case 'chat_messages':
                emitDebounced('chat', null, 80);
                emitDebounced('stats', null, 150);
                break;
              case 'hook_logs':
                emit('hookPanel');
                emitDebounced('stats', null, 150);
                break;
              case 'reports':
                emit('modPanel');
                emitDebounced('stats', null, 100);
                break;
              case 'appeals':
                emit('appeals');
                emit('modPanel');
                emitDebounced('stats', null, 100);
                break;
              case 'maintenance_state':
                emit('maintenance');
                // Real-time: if maintenance was just enabled, non-moderators are
                // redirected to the maintenance page immediately (guard() no-ops
                // for privileged users and when maintenance is off).
                try {
                  window.SB_Maintenance?.guard?.();
                } catch (e) {}
                break;
              case 'slow_mode':
                emit('userList');
                emit('modPanel');
                break;
              case 'push_subscriptions':
                break;
              case 'blocks':
                emit('blocks');
                emit('chat');
                emit('userList');
                break;
              case 'user_settings':
                emit('settings');
                emit('userList');
                break;
            }
            const t = change.table_name;
            if (
              [
                'bans',
                'ip_bans',
                'mutes',
                'warnings',
                'frozen_users',
                'slow_mode',
                'reports',
                'appeals',
              ].includes(t)
            )
              modDirty = true;
            // The affected user is the record target (record_id); change.username
            // is the moderator who acted. Fire real-time toasts for the target.
            const target = String(change.record_id || '').toLowerCase();
            const meName = String((window.ME && window.ME.username) || '').toLowerCase();
            const isMe = target && target === meName;
            const meta = change.meta && typeof change.meta === 'object' ? change.meta : {};
            if (isMe) {
              if (t === 'bans' && change.op === 'create' && !window.AM_PRIVILEGED)
                selfBan = change.username || change.record_id;
              else if (t === 'bans' && change.op === 'delete') {
                try {
                  window.RT?.emit?.('ban-cleared', {});
                } catch (e) {}
              } else if (t === 'mutes' && change.op === 'create') {
                try {
                  window.RT?.emit?.('mute', {
                    username: change.record_id,
                    until: meta.until ?? null,
                    reason: meta.reason || 'Muted by moderator',
                  });
                } catch (e) {}
              } else if (t === 'mutes' && change.op === 'delete') {
                try {
                  window.RT?.emit?.('unmute', { username: change.record_id });
                } catch (e) {}
              } else if (t === 'warnings' && change.op === 'create') {
                try {
                  const info = { reason: meta.reason || '', count: Number(meta.count || 0) };
                  window.RT?.emit?.('warn-changed', { username: change.record_id, info });
                  window.toast?.({
                    title: 'You received a warning',
                    msg: `${meta.reason || 'A moderator issued you a warning.'} · ${info.count} total`,
                    type: 'warn',
                    dur: 6000,
                  });
                } catch (e) {}
              } else if (t === 'frozen_users' && change.op === 'create') {
                try {
                  sessionStorage.setItem('sb26_frozen', '1');
                } catch (e) {}
                try {
                  window.showFreezeOverlay?.(meta.reason);
                } catch (e) {}
                try {
                  window.toast?.({
                    title: 'Account frozen',
                    msg: meta.reason || 'A moderator froze your account.',
                    type: 'error',
                    dur: 6000,
                  });
                } catch (e) {}
              } else if (t === 'frozen_users' && change.op === 'delete') {
                try {
                  sessionStorage.removeItem('sb26_frozen');
                } catch (e) {}
                try {
                  window.hideFreezeOverlay?.();
                } catch (e) {}
                try {
                  window.toast?.({
                    title: 'Unfrozen',
                    msg: 'A moderator restored your access.',
                    type: 'success',
                    dur: 4000,
                  });
                } catch (e) {}
              } else if (t === 'hook_commands' && change.op === 'create' && meta.moduleId) {
                // A module was dispatched to us from another device — run it.
                try {
                  window.handleRemoteModule?.({
                    moduleId: meta.moduleId,
                    config: meta.config || {},
                    target: change.record_id,
                    from: change.username,
                  });
                } catch (e) {}
              }
            }
          }
          if (selfBan) {
            try {
              window.RT?.emit?.('ban-changed', { username: selfBan });
            } catch (e) {}
          } else if (modDirty) {
            refreshModPanel();
          }
          if (modDirty || selfBan) {
            window.renderConversationList?.();
            window.renderHookListV28?.();
            window.updateOnlineCount?.();
          }
        }
      } catch (e) {
        console.warn('[live] polling failed:', e);
      }
    }, 2000);
  }

  function stopLivePolling() {
    if (pollInterval) {
      clearInterval(pollInterval);
      pollInterval = null;
    }
  }

  function wireRealtime() {
    if (!window.RT || typeof RT.on !== 'function') {
      setTimeout(wireRealtime, 200);
      return;
    }
    if (window.__sb_rt_hooked) return;
    window.__sb_rt_hooked = true;
    RT.on('ban-changed', () => {
      emit('bans');
      emit('userList');
      emit('modPanel');
      emit('stats');
      emit('auditLog');
    });
    RT.on('ban-cleared', () => {
      emit('bans');
      emit('userList');
      emit('modPanel');
      emit('stats');
      emit('auditLog');
    });
    RT.on('mute', () => {
      emit('mutes');
      emit('userList');
      emit('modPanel');
      emit('stats');
    });
    RT.on('unmute', () => {
      emit('mutes');
      emit('userList');
      emit('modPanel');
      emit('stats');
    });
    RT.on('freeze', () => {
      emit('userList');
      emit('modPanel');
      emit('frozen');
    });
    RT.on('unfreeze', () => {
      emit('userList');
      emit('modPanel');
      emit('frozen');
    });
    RT.on('warn-changed', () => {
      emit('warnings');
      emit('userList');
      emit('modPanel');
      emit('stats');
    });
    RT.on('role-changed', () => {
      emit('userList');
      emit('modPanel');
      emit('profile');
      emit('stats');
    });
    RT.on('kick', () => {
      emit('userList');
      emit('modPanel');
    });
    RT.on('force-signout', () => {
      emit('userList');
      emit('modPanel');
    });
    RT.on('message-blocked', () => {
      emit('userList');
      emit('modPanel');
    });
    RT.on('broadcast', () => {
      emit('broadcast');
    });
    RT.on('settings-changed', () => {
      emit('settings');
      emit('userList');
    });
    RT.on('appeals', () => {
      emit('appeals');
      emit('modPanel');
      emit('stats');
      if (window.AM_PRIVILEGED) {
        try {
          toast({
            title: 'New appeal',
            msg: 'A ban appeal awaits moderator review',
            type: 'warning',
            dur: 8000,
            onClick: () => {
              try {
                window.Live?.emit?.('modPanel');
              } catch (e) {}
            },
            clickHint: 'View appeals',
          });
        } catch (e) {}
      }
    });
    RT.on('push-subscription', () => {
      emit('push');
    });
  }

  window.Live = {
    on,
    off,
    emit,
    emitDebounced,
    notifyModFull,
    startLivePolling,
    stopLivePolling,
    wireRealtime,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      wireRealtime();
      startLivePolling();
    });
  } else {
    wireRealtime();
    startLivePolling();
  }
})();
