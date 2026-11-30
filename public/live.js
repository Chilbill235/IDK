/* SafeBeef v84 — Live reactive hub (server-polling, no localStorage hooks) */
'use strict';
(function () {
  const subscribers = {};
  function on(topic, fn) { subscribers[topic] = subscribers[topic] || new Set(); subscribers[topic].add(fn); return () => subscribers[topic]?.delete(fn); }
  function off(topic, fn) { subscribers[topic]?.delete(fn); }
  function emit(topic, payload) {
    const set = subscribers[topic];
    if (!set) return;
    for (const fn of set) { try { fn(payload); } catch (e) { console.warn('[live]', topic, e); } }
  }
  const pending = {};
  function emitDebounced(topic, payload, delayMs = 60) {
    if (pending[topic]) clearTimeout(pending[topic].timer);
    pending[topic] = pending[topic] || {};
    pending[topic].payload = payload;
    pending[topic].timer = setTimeout(() => { const p = pending[topic].payload; delete pending[topic]; emit(topic, p); }, delayMs);
  }
  function notifyModFull() {
    emit('userList'); emit('bans'); emit('mutes'); emit('warnings'); emit('appeals'); emit('auditLog'); emit('modPanel');
    emitDebounced('stats', null, 120);
  }

  // The Live topics above have no subscribers, so the poll also drives the
  // actual UI refresh directly. The mod panel reloads by reopening (which
  // re-fetches bans, IP bans, mutes, etc.).
  function refreshModPanel() {
    if (!window.AM_PRIVILEGED) return;
    const panel = document.querySelector('.mod-panel');
    if (panel) { panel.remove(); try { window.openModPanel?.(); } catch (e) {} }
  }

  let pollInterval = null;
  let lastChangeId = 0;

  function startLivePolling() {
    if (pollInterval) return;
    pollInterval = setInterval(async () => {
      if (!window.Auth?.current()) return;
      try {
        const res = await API.getChanges(lastChangeId, 50);
        if (res.changes && res.changes.length) {
          let modDirty = false;
          let selfBan = null;
          for (const change of res.changes) {
            lastChangeId = change.id;
            switch (change.table_name) {
              case 'users': emit('userList'); emit('modPanel'); emit('profile'); break;
              case 'bans': emit('bans'); emit('userList'); emit('modPanel'); emit('auditLog'); emitDebounced('stats', null, 100); break;
              case 'ip_bans': emit('ipbans'); emit('bans'); emit('modPanel'); emit('userList'); break;
              case 'mutes': emit('mutes'); emit('userList'); emit('modPanel'); break;
              case 'warnings': emit('warnings'); emit('userList'); emit('modPanel'); emitDebounced('stats', null, 100); break;
              case 'frozen_users': emit('frozen'); emit('userList'); emit('modPanel'); break;
              case 'chat_messages': emitDebounced('chat', null, 80); emitDebounced('stats', null, 150); break;
              case 'hook_logs': emit('hookPanel'); emitDebounced('stats', null, 150); break;
              case 'reports': emit('modPanel'); emitDebounced('stats', null, 100); break;
              case 'maintenance_state': emit('maintenance'); break;
              case 'slow_mode': emit('userList'); emit('modPanel'); break;
              case 'push_subscriptions': break;
              case 'blocks': emit('blocks'); emit('chat'); emit('userList'); break;
              case 'user_settings': emit('settings'); emit('userList'); break;
            }
            const t = change.table_name;
            if (['bans', 'ip_bans', 'mutes', 'warnings', 'frozen_users', 'slow_mode', 'reports'].includes(t)) modDirty = true;
            const uname = String(change.username || '').toLowerCase();
            const meName = String((window.ME && window.ME.username) || '').toLowerCase();
            if (t === 'bans' && change.op === 'create' && uname && uname === meName && !window.AM_PRIVILEGED) selfBan = change.username;
          }
          if (selfBan) {
            try { window.RT?.emit?.('ban-changed', { username: selfBan }); } catch (e) {}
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
    }, 3000);
  }

  function stopLivePolling() {
    if (pollInterval) { clearInterval(pollInterval); pollInterval = null; }
  }

  function wireRealtime() {
    if (!window.RT || typeof RT.on !== 'function') { setTimeout(wireRealtime, 200); return; }
    if (window.__sb_rt_hooked) return;
    window.__sb_rt_hooked = true;
    RT.on('ban-changed', () => { emit('bans'); emit('userList'); emit('modPanel'); emit('stats'); emit('auditLog'); });
    RT.on('ban-cleared', () => { emit('bans'); emit('userList'); emit('modPanel'); emit('stats'); emit('auditLog'); });
    RT.on('mute', () => { emit('mutes'); emit('userList'); emit('modPanel'); emit('stats'); });
    RT.on('unmute', () => { emit('mutes'); emit('userList'); emit('modPanel'); emit('stats'); });
    RT.on('freeze', () => { emit('userList'); emit('modPanel'); emit('frozen'); });
    RT.on('unfreeze', () => { emit('userList'); emit('modPanel'); emit('frozen'); });
    RT.on('warn-changed', () => { emit('warnings'); emit('userList'); emit('modPanel'); emit('stats'); });
    RT.on('role-changed', () => { emit('userList'); emit('modPanel'); emit('profile'); emit('stats'); });
    RT.on('kick', () => { emit('userList'); emit('modPanel'); });
    RT.on('force-signout', () => { emit('userList'); emit('modPanel'); });
    RT.on('message-blocked', () => { emit('userList'); emit('modPanel'); });
    RT.on('broadcast', () => { emit('broadcast'); });
    RT.on('settings-changed', () => { emit('settings'); emit('userList'); });
    RT.on('push-subscription', () => { emit('push'); });
  }

  window.Live = {
    on, off, emit, emitDebounced, notifyModFull,
    startLivePolling, stopLivePolling, wireRealtime,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { wireRealtime(); startLivePolling(); });
  } else {
    wireRealtime(); startLivePolling();
  }
})();