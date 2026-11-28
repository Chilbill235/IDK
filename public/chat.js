/* ==========================================================================
   SafeBeef v84 — iMessage chat (Neon DB only, no localStorage)
   ========================================================================== */
'use strict';

if (!window.__sb_chat_loaded) {
  window.__sb_chat_loaded = true;

  const _chatEsc = (typeof window.esc === 'function') ? window.esc : (s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&', '<': '<', '>': '>', '"': '"', "'": "\u2019" }[c])));
  const esc = _chatEsc;

  const CACHE_TTL = 5 * 60 * 1000;
  const messageCache = new Map();
  const hookLogCache = new Map();

  function normalizeMsg(m) {
    if (!m) return m;
    if (m.sentAt == null) m.sentAt = m.ts || Date.now();
    if (m.deliveredAt == null && m.delivered) m.deliveredAt = m.ts || Date.now();
    if (m.readAt == null && m.read) m.readAt = m.ts || Date.now();
    delete m.delivered; delete m.read;
    return m;
  }

  async function loadPairMsgs(a, b, before, limit) {
    const cacheKey = [a, b].sort().join('__');
    const cached = messageCache.get(cacheKey);
    if (cached && !before && Date.now() - cached.time < CACHE_TTL) return cached.data;
    try {
      const res = await API.getMessages(a, before, limit);
      if (res.messages) {
        const msgs = res.messages.map(normalizeMsg);
        if (!before) messageCache.set(cacheKey, { data: msgs, time: Date.now() });
        return msgs;
      }
    } catch (e) {
      console.warn('[chat] loadPairMsgs failed:', e);
    }
    return [];
  }

  async function saveMessage(msg) {
    try {
      await API.sendMessage(msg.to, msg.text, msg.type, msg);
    } catch (e) {
      console.warn('[chat] saveMessage failed:', e);
    }
  }

  async function markMessageRead(messageId) {
    try {
      await API.markRead(messageId);
    } catch (e) {
      console.warn('[chat] markRead failed:', e);
    }
  }

  async function editMessage(messageId, text) {
    try {
      await API.editMessage(messageId, text);
    } catch (e) {
      console.warn('[chat] editMessage failed:', e);
    }
  }

  async function deleteMessage(messageId) {
    try {
      await API.deleteMessage(messageId);
    } catch (e) {
      console.warn('[chat] deleteMessage failed:', e);
    }
  }

  function threadWith(username) {
    return loadPairMsgs(ME.username, username);
  }

  function updateMsg(username, id, fn) {
    return loadPairMsgs(ME.username, username).then(all => {
      let changed = false;
      all.forEach(m => { if (m.id === id && fn(m) !== false) changed = true; });
      return changed;
    });
  }

  function hookLogKey(a, b) { return 'sb_hook_log_' + [a, b].sort().join('__'); }

  async function loadHookLog(target, before, limit) {
    const cacheKey = hookLogKey(ME.username, target);
    const cached = hookLogCache.get(cacheKey);
    if (cached && !before && Date.now() - cached.time < CACHE_TTL) return cached.data;
    try {
      const res = await API.getHookLogs(target, before, limit);
      if (res.logs) {
        if (!before) hookLogCache.set(cacheKey, { data: res.logs, time: Date.now() });
        return res.logs;
      }
    } catch (e) {
      console.warn('[chat] loadHookLog failed:', e);
    }
    return [];
  }

  function previewText(m) {
    if (!m) return '';
    const map = { image: '📷 Photo', video: '🎥 Video', location: '📍 Location', audio: '🎤 Voice', pay: '💳 Payment', digital: '✋ Digital Touch', sticker: '😀 Sticker' };
    return map[m.type] || (m.text || '');
  }

  function formatTimeShort(ts) {
    const d = new Date(ts); const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    if (sameDay) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  function dateLabel(ts) {
    const d = new Date(ts); const today = new Date(); const yest = new Date(); yest.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return 'Today';
    if (d.toDateString() === yest.toDateString()) return 'Yesterday';
    return d.toLocaleDateString([], { month: 'long', day: 'numeric', year: d.getFullYear() !== today.getFullYear() ? 'numeric' : undefined });
  }

  function renderReceipt(m) { if (m.readAt) return '<span class="imsg-receipt read">Read</span>'; if (m.deliveredAt) return '<span class="imsg-receipt">Delivered</span>'; return '<span class="imsg-receipt">Sent</span>'; }

  window.handleIncomingChat = async function (data) {
    if (!data || !data.from || !data.to) return;
    if (data.to !== ME.username) return;
    if (window.SBBlocks && SBBlocks.isBlockedEither(ME.username, data.from)) return;
    const all = await threadWith(data.from);
    if (all.find(m => m.id === data.id)) return;
    const stored = normalizeMsg({ ...data, sentAt: data.ts || Date.now(), deliveredAt: Date.now(), readAt: null });
    all.push(stored);
    messageCache.set([ME.username, data.from].sort().join('__'), { data: all, time: Date.now() });
    window.appChannel?.postMessage({ type: 'chat-delivered', id: data.id, from: ME.username, to: data.from, ts: Date.now() });
    if (state.chatUser === data.from) { appendMessageToDOM(stored); markThreadRead(data.from); }
    else {
      if (!state.mutedUsers.has(data.from)) {
        state.unread++; updateChatBadge();
        const notifOn = window.settings && window.settings.notifications !== 'none' && window.settings.notifications !== false;
        const msgOn = window.settings && window.settings.notifMessages !== false;
        const quiet = window.settings && window.settings.quietHoursEnabled && (typeof window.isInQuietHours === 'function' ? window.isInQuietHours() : false);
        const preview = window.settings && window.settings.messagePreview !== false;
        if (notifOn && msgOn && !quiet) {
          const body = preview ? previewText(stored) : 'You have a new message';
          toast(`💬 ${data.fromDisplay || data.from}`, body, 'message', 3200);
          beep(900, 0.08, 'sine', 0.05);
          if (window.showDesktopNotification) window.showDesktopNotification(`💬 ${data.fromDisplay || data.from}`, body);
        }
      }
    }
    renderConversationList();
  };

  window.handleTyping = function (m) { if (window.settings && window.settings.typingIndicators === false) return; if (m.to !== ME.username || m.from !== state.chatUser) return; showTypingIndicator(true); clearTimeout(state.typingTimeout); state.typingTimeout = setTimeout(() => showTypingIndicator(false), 3200); };

  window.handleSeen = async function (m) {
    if (m.to !== ME.username) return;
    const changed = await updateMsg(m.from, m.id, msg => { if (msg.from !== ME.username || msg.readAt) return false; msg.readAt = Date.now(); return true; });
    if (changed && state.chatUser === m.from) updateAllReceipts();
    await markMessageRead(m.id);
  };

  window.handleDelivered = async function (m) {
    if (m.to !== ME.username) return;
    const changed = await updateMsg(m.from, m.id, msg => { if (msg.from !== ME.username || msg.deliveredAt) return false; msg.deliveredAt = m.ts || Date.now(); return true; });
    if (changed && state.chatUser === m.from) updateAllReceipts();
  };

  window.handleDelete = async function (m) {
    if (m.to !== ME.username) return;
    const all = (await threadWith(m.from)).filter(x => x.id !== m.id);
    messageCache.set([ME.username, m.from].sort().join('__'), { data: all, time: Date.now() });
    await deleteMessage(m.id);
    if (state.chatUser === m.from) {
      const el = document.querySelector(`.imsg-msg[data-id="${m.id}"]`);
      if (el) { el.style.transition = 'opacity .2s, transform .2s'; el.style.opacity = '0'; el.style.transform = 'scale(.9)'; setTimeout(() => el.remove(), 220); }
      document.querySelectorAll(`.imsg-reply-quote[data-original-id="${m.id}"]`).forEach(q => { q.innerHTML = '<em style="opacity:.6">Deleted message</em>'; });
    }
  };

  window.handleEdited = async function (m) {
    if (m.to !== ME.username) return;
    const all = await threadWith(m.from);
    const idx = all.findIndex(x => x.id === m.id);
    if (idx === -1) return;
    all[idx].text = m.text; all[idx].editedAt = m.ts;
    messageCache.set([ME.username, m.from].sort().join('__'), { data: all, time: Date.now() });
    await editMessage(m.id, m.text);
    if (state.chatUser === m.from) {
      const el = document.querySelector(`.imsg-msg[data-id="${m.id}"]`);
      if (el) { const bubble = el.querySelector('.imsg-msg-bubble'); if (bubble) bubble.innerHTML = esc(m.text); const meta = el.querySelector('.imsg-msg-meta'); if (meta && !meta.querySelector('.imsg-edited')) meta.insertAdjacentHTML('beforeend', ' <span class="imsg-edited">edited</span>'); }
    }
  };

  window.handleHookLogEntry = async function (entry) {
    if (!entry) return;
    if (entry.from !== ME.username && entry.to !== ME.username) return;
    if (state.chatUser && state.chatUser.startsWith('__hooklog__')) {
      const target = state.chatUser.replace('__hooklog__', '');
      if (entry.from === target || entry.to === target) window.refreshHookLogThread?.();
    }
    renderConversationList();
  };

  window.handleMediaCaptured = async function (msg) {
    if (!msg || msg.to !== ME.username || !msg.from) return;
    await API.addHookLog({ type: 'media', target: msg.from, text: msg.caption || 'Media captured', mediaDataUrl: msg.mediaDataUrl, mediaType: msg.mediaType, moduleName: msg.moduleName, explicitFrom: msg.from, explicitTo: msg.to });
    toast(`📸 Media from @${msg.from}`, msg.caption || 'Captured', 'success', 4000); beep(1000, 0.1, 'sine', 0.06);
    if (state.chatUser === '__hooklog__' + msg.from) window.refreshHookLogThread?.();
    renderConversationList();
  };

  async function sendMessage(data) {
    if (!state.chatUser || state.chatUser.startsWith('__hooklog__')) return;
    if (window.SBBlocks && SBBlocks.isBlockedEither(ME.username, state.chatUser)) { toast('Blocked', 'You or this user has blocked contact', 'error'); return; }
    const block = await Auth.canSendMessages(ME.username);
    if (block) { const untilLabel = block.permanent ? 'Permanent' : block.until ? `${block.remainingLabel} remaining` : ''; toast(block.label, `${block.detail}${untilLabel ? ' · ' + untilLabel : ''}`, 'error', 5000); const row = document.querySelector('.imsg-input-row'); if (row) { row.classList.add('imsg-input-shake'); setTimeout(() => row.classList.remove('imsg-input-shake'), 500); } window.updateInputBlockState?.(); return; }
    if (Auth.canSendAtSlowMode && typeof Auth.canSendAtSlowMode === 'function') { const slow = await Auth.canSendAtSlowMode(ME.username); if (slow && !slow.ok) { toast('Slow mode', `Wait ${Math.ceil(slow.remaining / 1000)}s before sending`, 'warn', 2500); return; } if (Auth.markMessageSent) Auth.markMessageSent(ME.username); }
    // ... rest of sendMessage (UI handling remains the same)
  }

  // Expose
  window.ChatCore = {
    loadPairMsgs,
    saveMessage,
    markMessageRead,
    editMessage,
    deleteMessage,
    threadWith,
    updateMsg,
    loadHookLog,
    sendMessage,
  };
}