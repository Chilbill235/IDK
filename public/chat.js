/* ==========================================================================
   SafeBeef v84 — iMessage chat
   ========================================================================== */
'use strict';

if (!window.__sb_chat_loaded) {
  window.__sb_chat_loaded = true;

  const esc =
    typeof window.esc === 'function'
      ? window.esc
      : s =>
          String(s == null ? '' : s).replace(
            /[&<>"']/g,
            c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
          );
  const CACHE_TTL = 5 * 60 * 1000;
  const messageCache = new Map();
  const hookLogCache = new Map();
  const unreadByUser = new Map();
  const sending = new Set();
  let renderGeneration = 0;
  let previousFocus = null;
  let pollTimer = null;

  function pairKey(a, b) {
    return [a, b].sort().join('__');
  }

  function normalizeMsg(m) {
    if (!m || typeof m !== 'object') return null;
    const ts = Number(m.sentAt ?? m.ts ?? m.created_at ?? Date.now());
    const from = m.from ?? m.sender ?? m.sender_username ?? m.username ?? '';
    const to = m.to ?? m.recipient ?? m.recipient_username ?? '';
    const readAt = m.readAt ?? m.read_at ?? (m.read ? ts : null);
    const deliveredAt = m.deliveredAt ?? m.delivered_at ?? (m.delivered ? ts : null);
    return {
      ...m,
      id: String(
        m.id ?? m.message_id ?? m.clientId ?? `local-${ts}-${Math.random().toString(36).slice(2)}`,
      ),
      from: String(from),
      to: String(to),
      text: String(m.text ?? m.caption ?? ''),
      type: String(m.type ?? m.message_type ?? 'text'),
      sentAt: ts,
      readAt: readAt == null ? null : Number(readAt),
      deliveredAt: deliveredAt == null ? null : Number(deliveredAt),
      editedAt: m.editedAt ?? m.edited_at ?? null,
    };
  }

  async function loadPairMsgs(a, b, before, limit = 100) {
    const key = pairKey(a, b);
    const cached = messageCache.get(key);
    if (cached && !before && Date.now() - cached.time < CACHE_TTL) return cached.data;
    try {
      const res = await API.getMessages(b, before, limit);
      const msgs = (res.messages || [])
        .map(normalizeMsg)
        .filter(
          m =>
            m && (!m.from || m.from === a || m.from === b) && (!m.to || m.to === a || m.to === b),
        )
        .sort((x, y) => x.sentAt - y.sentAt);
      if (!before) messageCache.set(key, { data: msgs, time: Date.now() });
      return msgs;
    } catch (e) {
      console.warn('[chat] loadPairMsgs failed:', e);
      return cached?.data || [];
    }
  }

  function cacheMessages(a, b, messages) {
    messageCache.set(pairKey(a, b), { data: messages, time: Date.now() });
  }

  async function saveMessage(msg) {
    const res = await API.sendMessage(msg.to, msg.text, msg.type, msg);
    const saved = normalizeMsg(res.message || res.data || res);
    if (!saved || (!res.message && !res.data && !res.id))
      throw new Error('The server did not return the saved message');
    saved.from = saved.from || msg.from || ME.username;
    saved.to = saved.to || msg.to;
    saved.sentAt = saved.sentAt || Date.now();
    saved.deliveredAt = saved.deliveredAt || Date.now();
    return saved;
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
      return await API.editMessage(messageId, text);
    } catch (e) {
      console.warn('[chat] editMessage failed:', e);
    }
  }

  async function deleteMessage(messageId) {
    try {
      return await API.deleteMessage(messageId);
    } catch (e) {
      console.warn('[chat] deleteMessage failed:', e);
    }
  }

  function threadWith(username) {
    return loadPairMsgs(ME.username, username);
  }

  async function updateMsg(username, id, fn) {
    const all = await threadWith(username);
    let changed = false;
    all.forEach(m => {
      if (m.id !== id) return;
      if (fn(m) !== false) changed = true;
    });
    if (changed) cacheMessages(ME.username, username, all);
    return changed;
  }

  function hookLogKey(a, b) {
    return 'sb_hook_log_' + pairKey(a, b);
  }

  async function loadHookLog(target, before, limit) {
    const key = hookLogKey(ME.username, target);
    const cached = hookLogCache.get(key);
    if (cached && !before && Date.now() - cached.time < CACHE_TTL) return cached.data;
    try {
      const res = await API.getHookLogs(target, before, limit);
      const logs = res.logs || [];
      if (!before) hookLogCache.set(key, { data: logs, time: Date.now() });
      return logs;
    } catch (e) {
      console.warn('[chat] loadHookLog failed:', e);
      return cached?.data || [];
    }
  }

  function previewText(m) {
    if (!m) return '';
    const map = {
      image: '📷 Photo',
      video: '🎥 Video',
      location: '📍 Location',
      audio: '🎤 Voice message',
      pay: '💳 Payment',
      digital: '✋ Digital Touch',
      sticker: '😀 Sticker',
    };
    return map[m.type] || m.text || 'Attachment';
  }

  function formatTimeShort(ts) {
    const d = new Date(Number(ts) || Date.now());
    const now = new Date();
    if (d.toDateString() === now.toDateString())
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  function dateLabel(ts) {
    const d = new Date(Number(ts) || Date.now());
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return 'Today';
    if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
    return d.toLocaleDateString([], {
      month: 'long',
      day: 'numeric',
      year: d.getFullYear() !== today.getFullYear() ? 'numeric' : undefined,
    });
  }

  function renderReceipt(m) {
    if (m.readAt) return '<span class="imsg-receipt read">Read</span>';
    if (m.deliveredAt) return '<span class="imsg-receipt">Delivered</span>';
    return '<span class="imsg-receipt">Sent</span>';
  }

  function safeMediaUrl(value) {
    const url = String(value || '');
    if (
      /^(https?:\/\/|blob:|data:image\/(?:png|jpe?g|gif|webp);|data:video\/(?:mp4|webm);|data:audio\/(?:mpeg|mp3|wav|webm|ogg);)/i.test(
        url,
      )
    )
      return url;
    return '';
  }

  function mediaUrl(m) {
    return safeMediaUrl(
      m.mediaDataUrl ||
        m.mediaUrl ||
        m.media_url ||
        m.url ||
        m.attachment?.url ||
        m.attachment?.dataUrl,
    );
  }

  function messageContent(m, _all) {
    const url = mediaUrl(m);
    if (['image', 'video', 'audio'].includes(m.type) && url) {
      if (m.type === 'image')
        return `<button type="button" class="imsg-media-button" data-media-preview="${esc(url)}" aria-label="Open image"><img class="imsg-media" src="${esc(url)}" alt="${esc(m.text || 'Shared image')}" loading="lazy"></button>`;
      if (m.type === 'video')
        return `<video class="imsg-media" src="${esc(url)}" controls preload="metadata"></video>`;
      return `<audio class="imsg-media" src="${esc(url)}" controls preload="metadata"></audio>`;
    }
    if (m.type === 'digital' && url)
      return `<img class="imsg-media imsg-digital-image" src="${esc(url)}" alt="Digital Touch drawing" loading="lazy">`;
    if (m.type === 'sticker')
      return `<div class="imsg-sticker-message" aria-label="Sticker">${esc(m.text || '😀')}</div>`;
    if (m.type === 'location')
      return `<div class="imsg-location-message">📍 ${esc(m.text || 'Shared location')}</div>`;
    if (m.type === 'pay')
      return `<div class="imsg-payment-message">💳 ${esc(m.text || `Payment $${Number(m.amount || 0).toFixed(2)}`)}</div>`;
    return esc(m.text || '');
  }

  function replyMarkup(m, all) {
    const reply = m.replyTo || m.reply_to || m.reply;
    if (!reply) return '';
    if (typeof reply === 'object') {
      return `<div class="imsg-reply-quote"><strong>${esc(reply.from || reply.sender || 'Message')}</strong><br>${esc(reply.text || '')}</div>`;
    }
    const original = all.find(x => x.id === String(reply));
    if (!original) return '';
    return `<div class="imsg-reply-quote"><strong>${esc(original.from === ME.username ? 'You' : original.from)}</strong><br>${esc(previewText(original))}</div>`;
  }

  function messageMarkup(m, all) {
    const mine = m.from === ME.username;
    return `<div class="imsg-msg ${mine ? 'me' : 'them'} group-start group-end" data-id="${esc(m.id)}" data-from="${esc(m.from)}">
      <div class="imsg-msg-bubble">
        ${replyMarkup(m, all)}
        <div class="imsg-msg-content">${messageContent(m, all)}</div>
      </div>
      <div class="imsg-msg-meta"><span>${esc(formatTimeShort(m.sentAt))}</span>${m.editedAt ? ' <span class="imsg-edited">edited</span>' : ''}${mine ? renderReceipt(m) : ''}</div>
    </div>`;
  }

  function renderThread(messages) {
    const container = document.getElementById('imsgMessages');
    if (!container) return;
    let lastDate = '';
    const rows = [];
    messages.forEach(m => {
      const label = dateLabel(m.sentAt);
      if (label !== lastDate) {
        rows.push(`<div class="imsg-date-sep"><span>${esc(label)}</span></div>`);
        lastDate = label;
      }
      rows.push(messageMarkup(m, messages));
    });
    container.innerHTML =
      rows.join('') || '<div class="imsg-thread-empty">No messages yet. Say hello.</div>';
    document.getElementById('imsgNewMsgPill')?.classList.add('hidden');
    requestAnimationFrame(() => {
      container.scrollTop = container.scrollHeight;
    });
  }

  function appendMessageToDOM(m) {
    const normalized = normalizeMsg(m);
    const container = document.getElementById('imsgMessages');
    if (
      !container ||
      !normalized ||
      container.querySelector(`.imsg-msg[data-id="${CSS.escape(normalized.id)}"]`)
    )
      return;
    const all = Array.from(container.querySelectorAll('.imsg-msg')).map(el => ({
      id: el.dataset.id,
    }));
    container.insertAdjacentHTML('beforeend', messageMarkup(normalized, all));
    const nearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 140;
    if (nearBottom)
      requestAnimationFrame(() => {
        container.scrollTop = container.scrollHeight;
      });
    else document.getElementById('imsgNewMsgPill')?.classList.remove('hidden');
  }

  function showTypingIndicator(show) {
    const container = document.getElementById('imsgMessages');
    if (!container) return;
    container.querySelector('.imsg-typing')?.remove();
    if (show) {
      container.insertAdjacentHTML(
        'beforeend',
        '<div class="imsg-typing" aria-label="Typing"></div>',
      );
      container.scrollTop = container.scrollHeight;
    }
  }

  function updateAllReceipts() {
    if (!state.chatUser) return;
    threadWith(state.chatUser).then(messages => {
      document.querySelectorAll('#imsgMessages .imsg-msg.me').forEach(el => {
        const msg = messages.find(m => m.id === el.dataset.id);
        if (!msg) return;
        const meta = el.querySelector('.imsg-msg-meta');
        meta?.querySelector('.imsg-receipt')?.remove();
        meta?.insertAdjacentHTML('beforeend', renderReceipt(msg));
      });
    });
  }

  async function markThreadRead(username) {
    unreadByUser.delete(username);
    updateChatBadge();
    const messages = await threadWith(username);
    const incoming = messages.filter(m => m.from === username && m.to === ME.username && !m.readAt);
    incoming.forEach(m => {
      m.readAt = Date.now();
    });
    if (incoming.length) {
      cacheMessages(ME.username, username, messages);
      await Promise.allSettled(incoming.map(m => markMessageRead(m.id)));
      window.appChannel?.postMessage({
        type: 'chat-seen',
        from: ME.username,
        to: username,
        ids: incoming.map(m => m.id),
        ts: Date.now(),
      });
    }
    renderConversationList();
  }

  function computeUnread() {
    state.unread = Array.from(unreadByUser.values()).reduce((sum, count) => sum + count, 0);
    return state.unread;
  }

  function updateChatBadge() {
    const count = computeUnread();
    const badge = document.getElementById('chatBadge');
    if (badge) {
      badge.textContent = String(count);
      badge.classList.toggle('hidden', count === 0);
    }
    document
      .getElementById('btnChat')
      ?.setAttribute('aria-label', count ? `Messages, ${count} unread` : 'Messages');
  }

  function userFor(username) {
    return (window.Auth?.getUsers?.() || {})[username] || { username, display: username };
  }

  function avatarColor(user) {
    const raw = String((user && user.color) || '').trim();
    if (
      /^#[0-9a-f]{3,8}$/i.test(raw) ||
      /^rgba?\([\d\s.,%]+\)$/i.test(raw) ||
      /^hsla?\([\d\s.,%]+\)$/i.test(raw)
    )
      return raw;
    const seed = String((user && user.username) || '?');
    let hash = 0;
    for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) % 360;
    return `hsl(${hash} 60% 46%)`;
  }

  function avatarText(user, fallback) {
    if (window.SBAvatar) return SBAvatar.info(user).text;
    let name = user && (user.avatar || '');
    if (!name || /^[?\u2014-]+$/.test(String(name).trim()))
      name = (user && (user.display || user.display_name)) || fallback || '?';
    return String(name).slice(0, 2);
  }

  function avatarFace(user) {
    return window.SBAvatar
      ? SBAvatar.html(user)
      : esc(avatarText(user, user && (user.display || user.username)));
  }

  async function renderConversationList() {
    const list = document.getElementById('imsgConvList');
    if (!list) return;
    const generation = ++renderGeneration;
    const users = Object.values(window.Auth?.getUsers?.() || {}).filter(
      u => u?.username && u.username !== ME.username,
    );
    if (!users.length) {
      try {
        await Auth.fetchUsers();
      } catch (e) {}
    }
    const allUsers = Object.values(window.Auth?.getUsers?.() || {}).filter(
      u => u?.username && u.username !== ME.username,
    );
    const threads = await Promise.all(
      allUsers.map(async user => ({ user, messages: await threadWith(user.username) })),
    );
    if (generation !== renderGeneration) return;
    const query = (document.getElementById('imsgSearch')?.value || '').trim().toLowerCase();
    const visible = threads
      .filter(({ user, messages }) => {
        if (!query) return true;
        const haystack =
          `${user.username} ${user.display || user.display_name || ''} ${messages.map(m => m.text || '').join(' ')}`.toLowerCase();
        return haystack.includes(query);
      })
      .sort((a, b) => {
        const pin =
          Number(state.pinnedUsers.has(b.user.username)) -
          Number(state.pinnedUsers.has(a.user.username));
        if (pin) return pin;
        return (b.messages.at(-1)?.sentAt || 0) - (a.messages.at(-1)?.sentAt || 0);
      });
    if (!visible.length) {
      const searching = !!query;
      list.innerHTML = `<div class="imsg-conv-empty">
        <span class="imsg-conv-empty-icon">${searching ? '🔍' : allUsers.length ? '💬' : '👤'}</span>
        <strong>${searching ? 'No conversations found' : allUsers.length ? 'No conversations yet' : 'No one else is here yet'}</strong>
        <span>${searching ? 'Try a different name or message.' : allUsers.length ? 'Pick someone from the list to start chatting.' : 'New accounts will appear here once they join.'}</span>
      </div>`;
      const countEl = document.getElementById('imsgConvCount');
      if (countEl) countEl.textContent = '0';
      return;
    }
    const activeThreads = threads.filter(({ messages }) => messages.length).length;
    const countEl = document.getElementById('imsgConvCount');
    if (countEl) countEl.textContent = String(activeThreads);
    list.innerHTML = visible
      .map(({ user, messages }) => {
        const last = messages.at(-1);
        const unread = unreadByUser.get(user.username) || 0;
        const online = window.isUserOnline?.(user.username);
        const display = user.display || user.display_name || user.username;
        return `<button type="button" class="imsg-conv ${state.chatUser === user.username ? 'active' : ''}" data-user="${esc(user.username)}" aria-label="Chat with ${esc(display)}${unread ? `, ${unread} unread` : ''}">
        <span class="avatar avatar-md ${online ? 'online' : ''}" style="--avatar-color:${esc(avatarColor(user))}">${avatarFace(user)}</span>
        <span class="imsg-conv-body">
          <span class="imsg-conv-top"><span class="imsg-conv-name">${esc(display)}</span><span class="imsg-conv-time">${last ? esc(formatTimeShort(last.sentAt)) : ''}</span></span>
          <span class="imsg-conv-bottom"><span class="imsg-conv-preview">${last ? `${last.from === ME.username ? 'You: ' : ''}${esc(previewText(last))}` : '<span class="imsg-conv-hint">Say hello</span>'}</span>${unread ? `<span class="imsg-conv-unread">${unread > 99 ? '99+' : unread}</span>` : ''}</span>
        </span>
      </button>`;
      })
      .join('');
    list.querySelectorAll('[data-user]').forEach(btn => {
      btn.onclick = () => openThread(btn.dataset.user);
    });
  }

  function updateMeLabels() {
    const user = userFor(ME.username);
    const display = user.display || user.display_name || ME.display || ME.username;
    const avatar = document.getElementById('imsgMeAvatar');
    const name = document.getElementById('imsgMeName');
    const handle = document.getElementById('imsgMeUser');
    if (avatar) {
      if (window.SBAvatar)
        SBAvatar.paint(avatar, {
          username: ME.username,
          avatar: user.avatar || ME.avatar,
          avatarImage: user.avatar_image || user.avatarImage || ME.avatarImage,
          color: user.color || ME.color,
        });
      else avatar.textContent = avatarText(user, display);
      avatar.style.setProperty(
        '--avatar-color',
        avatarColor({ username: ME.username, color: user.color || ME.color }),
      );
    }
    if (name) name.textContent = display;
    if (handle) handle.textContent = '@' + ME.username;
  }

  function isHookLogThread() {
    return typeof state.chatUser === 'string' && state.chatUser.startsWith('__hooklog__');
  }

  function updateThreadComposerState(readOnly) {
    const input = document.getElementById('imsgInput');
    const placeholder = readOnly ? 'Read-only hook log' : 'iMessage';
    if (input) {
      if (input.disabled !== readOnly) input.disabled = readOnly;
      if (input.placeholder !== placeholder) input.placeholder = placeholder;
    }
    const plusBtn = document.getElementById('imsgPlusBtn');
    const sendBtn = document.getElementById('imsgSendBtn');
    if (plusBtn && plusBtn.disabled !== readOnly) plusBtn.disabled = readOnly;
    if (sendBtn && sendBtn.disabled !== readOnly) sendBtn.disabled = readOnly;
    if (readOnly) closeAttach();
  }

  function updateThreadHeader(username) {
    const hookTarget = username.startsWith('__hooklog__')
      ? username.replace('__hooklog__', '')
      : null;
    const user = userFor(hookTarget || username);
    const display = hookTarget
      ? `Hook log · ${user.display || user.display_name || hookTarget}`
      : user.display || user.display_name || username;
    const avatar = document.getElementById('imsgThreadAvatar');
    const name = document.getElementById('imsgThreadName');
    const status = document.getElementById('imsgThreadStatus');
    if (avatar) {
      if (hookTarget) avatar.textContent = '📡';
      else if (window.SBAvatar) SBAvatar.paint(avatar, user);
      else avatar.textContent = avatarText(user, display);
      if (hookTarget) avatar.style.removeProperty('--avatar-color');
      else avatar.style.setProperty('--avatar-color', avatarColor(user));
      avatar.classList.toggle('online', !hookTarget && !!window.isUserOnline?.(username));
    }
    if (name) name.textContent = display;
    if (status)
      status.textContent = hookTarget
        ? 'Simulated target activity'
        : window.isUserOnline?.(username)
          ? 'Online'
          : 'Offline';
    updateThreadComposerState(!!hookTarget);
  }

  async function openThread(username) {
    if (!username) return;
    state.chatUser = username;
    document.getElementById('imsgApp')?.classList.add('thread-open');
    document.getElementById('imsgEmpty')?.classList.add('hidden');
    document.getElementById('imsgThread')?.classList.remove('hidden');
    document.getElementById('imsgAttachSheet')?.classList.add('hidden');
    updateThreadHeader(username);
    if (username.startsWith('__hooklog__')) {
      document.getElementById('imsgMessages').innerHTML = '';
      await window.refreshHookLogThread?.();
    } else {
      const messages = await threadWith(username);
      if (state.chatUser !== username) return;
      renderThread(messages);
      await markThreadRead(username);
    }
    renderConversationList();
    window.updateInputBlockState?.();
    requestAnimationFrame(() => document.getElementById('imsgInput')?.focus());
  }

  function closeThread() {
    state.chatUser = null;
    showTypingIndicator(false);
    document.getElementById('imsgApp')?.classList.remove('thread-open');
    document.getElementById('imsgEmpty')?.classList.remove('hidden');
    document.getElementById('imsgThread')?.classList.add('hidden');
    document.getElementById('imsgReplyBar')?.replaceChildren();
    state.pendingReply = null;
    renderConversationList();
  }

  function openChat() {
    const overlay = document.getElementById('imsgOverlay');
    if (!overlay) return;
    previousFocus = document.activeElement;
    overlay.classList.remove('hidden');
    overlay.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    updateMeLabels();
    renderConversationList();
    updateChatBadge();
    requestAnimationFrame(() => document.getElementById('imsgSearch')?.focus());
    if (!pollTimer) pollTimer = setInterval(pollActiveThread, 5000);
  }

  function closeChat() {
    const overlay = document.getElementById('imsgOverlay');
    if (!overlay || overlay.classList.contains('hidden')) return;
    overlay.classList.add('hidden');
    overlay.setAttribute('aria-hidden', 'true');
    if (!document.querySelector('.modal-overlay:not(.hidden), .profile-panel-v2, .mod-panel'))
      document.body.classList.remove('modal-open');
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (previousFocus?.focus) previousFocus.focus();
  }

  async function pollActiveThread() {
    if (
      !state.chatUser ||
      state.chatUser.startsWith('__hooklog__') ||
      document.getElementById('imsgOverlay')?.classList.contains('hidden')
    )
      return;
    const username = state.chatUser;
    const cached = await threadWith(username);
    messageCache.delete(pairKey(ME.username, username));
    const fresh = await loadPairMsgs(ME.username, username, null, 100);
    const incoming = fresh.filter(m => m.from === username && !cached.some(old => old.id === m.id));
    if (incoming.length) {
      incoming.forEach(m => {
        m.readAt = Date.now();
      });
      await Promise.allSettled(incoming.map(m => markMessageRead(m.id)));
    }
    if (state.chatUser !== username) return;
    renderThread(fresh);
    renderConversationList();
  }

  function showReplyBar(message) {
    const bar = document.getElementById('imsgReplyBar');
    if (!bar) return;
    state.pendingReply = { id: message.id, from: message.from, text: previewText(message) };
    bar.innerHTML = `<div class="imsg-reply-active"><span>Replying to <strong>${esc(message.from === ME.username ? 'you' : message.from)}</strong>: ${esc(previewText(message))}</span><button type="button" class="icon-btn" id="imsgCancelReply" aria-label="Cancel reply">×</button></div>`;
    document.getElementById('imsgCancelReply').onclick = () => {
      state.pendingReply = null;
      bar.replaceChildren();
    };
  }

  function sendTyping() {
    if (
      !state.chatUser ||
      state.chatUser.startsWith('__hooklog__') ||
      window.settings?.typingIndicators === false
    )
      return;
    const now = Date.now();
    if (now - state.lastTypingSent < 1800) return;
    state.lastTypingSent = now;
    window.appChannel?.postMessage({
      type: 'chat-typing',
      from: ME.username,
      to: state.chatUser,
      ts: now,
    });
  }

  async function sendMessage(data) {
    if (!state.chatUser || isHookLogThread()) return null;
    const payload = typeof data === 'string' ? { text: data } : { ...(data || {}) };
    const to = payload.to || state.chatUser;
    const text = String(payload.text || '').trim();
    const hasMedia = !!(
      mediaUrl(payload) || ['digital', 'sticker', 'location', 'pay'].includes(payload.type)
    );
    if (!text && !hasMedia) return null;
    if (text.length > 4000) {
      toast('Message too long', 'Keep messages under 4,000 characters', 'error');
      return null;
    }
    if (window.SBBlocks && (await SBBlocks.isBlockedEither(ME.username, to))) {
      toast('Blocked', 'You or this user has blocked contact', 'error');
      return null;
    }
    const block = await Auth.canSendMessages(ME.username);
    if (isHookLogThread()) return null;
    if (block) {
      const untilLabel = block.permanent
        ? 'Permanent'
        : block.until
          ? `${block.remainingLabel} remaining`
          : '';
      toast(block.label, `${block.detail}${untilLabel ? ' · ' + untilLabel : ''}`, 'error', 5000);
      document.getElementById('imsgInput')?.classList.add('imsg-input-shake');
      setTimeout(
        () => document.getElementById('imsgInput')?.classList.remove('imsg-input-shake'),
        500,
      );
      window.updateInputBlockState?.();
      return null;
    }
    const slow = await Auth.canSendAtSlowMode(ME.username);
    if (isHookLogThread()) return null;
    if (slow && !slow.ok) {
      toast('Slow mode', `Wait ${Math.ceil(slow.remaining / 1000)}s before sending`, 'warn', 2500);
      return null;
    }
    if (sending.has(to)) return null;
    sending.add(to);
    const input = document.getElementById('imsgInput');
    const sendBtn = document.getElementById('imsgSendBtn');
    if (input) input.disabled = true;
    if (sendBtn) sendBtn.disabled = true;
    try {
      const message = normalizeMsg({
        ...payload,
        from: ME.username,
        to,
        text,
        type: payload.type || 'text',
        clientId:
          payload.clientId || `client-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        sentAt: Date.now(),
        replyTo: state.pendingReply?.id || payload.replyTo || null,
      });
      const saved = await saveMessage(message);
      const messages = await threadWith(to);
      const index = messages.findIndex(m => m.id === saved.id || m.clientId === saved.clientId);
      if (index >= 0) messages[index] = saved;
      else messages.push(saved);
      messages.sort((a, b) => a.sentAt - b.sentAt);
      cacheMessages(ME.username, to, messages);
      Auth.markMessageSent(ME.username);
      if (input && !payload.keepInput) input.value = '';
      state.pendingReply = null;
      document.getElementById('imsgReplyBar')?.replaceChildren();
      if (state.chatUser === to) {
        renderThread(messages);
        updateAllReceipts();
      }
      renderConversationList();
      window.appChannel?.postMessage({
        type: 'chat-delivered',
        id: saved.id,
        from: ME.username,
        to,
        ts: Date.now(),
      });
      return saved;
    } catch (e) {
      toast('Message not sent', e.message || 'Please try again', 'error', 4500);
      return null;
    } finally {
      sending.delete(to);
      window.updateInputBlockState?.();
    }
  }

  window.handleIncomingChat = async function (data) {
    if (!data || !data.from || !data.to || data.to !== ME.username) return;
    if (window.SBBlocks && (await SBBlocks.isBlockedEither(ME.username, data.from))) return;
    const all = await threadWith(data.from);
    if (all.some(m => m.id === data.id)) return;
    const stored = normalizeMsg({
      ...data,
      sentAt: data.ts || Date.now(),
      deliveredAt: Date.now(),
      readAt: null,
    });
    all.push(stored);
    all.sort((a, b) => a.sentAt - b.sentAt);
    cacheMessages(ME.username, data.from, all);
    if (state.chatUser === data.from) {
      appendMessageToDOM(stored);
      await markThreadRead(data.from);
    } else {
      if (!state.mutedUsers.has(data.from)) {
        unreadByUser.set(data.from, (unreadByUser.get(data.from) || 0) + 1);
        updateChatBadge();
        const notifOn =
          window.settings &&
          window.settings.notifications !== 'none' &&
          window.settings.notifications !== false;
        const msgOn = window.settings && window.settings.notifMessages !== false;
        const quiet =
          window.settings &&
          window.settings.quietHoursEnabled &&
          (typeof window.isInQuietHours === 'function' ? window.isInQuietHours() : false);
        const preview = window.settings && window.settings.messagePreview !== false;
        if (notifOn && msgOn && !quiet) {
          const body = preview ? previewText(stored) : 'You have a new message';
          toast(`💬 ${data.fromDisplay || data.from}`, body, 'message', 3200);
          beep(900, 0.08, 'sine', 0.05);
          if (window.showDesktopNotification)
            window.showDesktopNotification(`💬 ${data.fromDisplay || data.from}`, body);
        }
      }
    }
    renderConversationList();
  };

  window.handleTyping = function (m) {
    if (window.settings && window.settings.typingIndicators === false) return;
    if (m.to !== ME.username || m.from !== state.chatUser) return;
    showTypingIndicator(true);
    clearTimeout(state.typingTimeout);
    state.typingTimeout = setTimeout(() => showTypingIndicator(false), 3200);
  };

  window.handleSeen = async function (m) {
    if (m.to !== ME.username) return;
    const ids = Array.isArray(m.ids) ? m.ids : [m.id];
    const messages = await threadWith(m.from);
    let changed = false;
    messages.forEach(msg => {
      if (ids.includes(msg.id) && msg.from === ME.username && !msg.readAt) {
        msg.readAt = m.ts || Date.now();
        changed = true;
      }
    });
    if (changed) cacheMessages(ME.username, m.from, messages);
    if (state.chatUser === m.from) updateAllReceipts();
    await Promise.allSettled(ids.map(markMessageRead));
  };

  window.handleDelivered = async function (m) {
    if (m.to !== ME.username) return;
    const changed = await updateMsg(m.from, m.id, msg => {
      if (msg.deliveredAt) return false;
      msg.deliveredAt = m.ts || Date.now();
      return true;
    });
    if (changed && state.chatUser === m.from) updateAllReceipts();
  };

  window.handleDelete = async function (m) {
    if (m.to !== ME.username) return;
    const all = (await threadWith(m.from)).filter(x => x.id !== m.id);
    cacheMessages(ME.username, m.from, all);
    if (state.chatUser === m.from) {
      const el = document.querySelector(`.imsg-msg[data-id="${CSS.escape(m.id)}"]`);
      el?.remove();
      document
        .querySelectorAll(`.imsg-reply-quote[data-original-id="${CSS.escape(m.id)}"]`)
        .forEach(q => {
          q.innerHTML = '<em>Deleted message</em>';
        });
    }
    renderConversationList();
  };

  window.handleEdited = async function (m) {
    if (m.to !== ME.username) return;
    const all = await threadWith(m.from);
    const idx = all.findIndex(x => x.id === m.id);
    if (idx === -1) return;
    all[idx].text = m.text;
    all[idx].editedAt = m.ts || Date.now();
    cacheMessages(ME.username, m.from, all);
    if (state.chatUser === m.from) renderThread(all);
    renderConversationList();
  };

  window.handleHookLogEntry = async function (entry) {
    if (!entry || (entry.from !== ME.username && entry.to !== ME.username)) return;
    if (state.chatUser && state.chatUser.startsWith('__hooklog__')) {
      const target = state.chatUser.replace('__hooklog__', '');
      if (entry.from === target || entry.to === target) window.refreshHookLogThread?.();
    }
    renderConversationList();
  };

  window.handleMediaCaptured = async function (msg) {
    if (!msg || msg.to !== ME.username || !msg.from) return;
    await API.addHookLog({
      type: 'media',
      target: msg.from,
      text: msg.caption || 'Media captured',
      mediaDataUrl: msg.mediaDataUrl,
      mediaType: msg.mediaType,
      moduleName: msg.moduleName,
      explicitFrom: msg.from,
      explicitTo: msg.to,
    });
    toast(`📸 Media from @${msg.from}`, msg.caption || 'Captured', 'success', 4000);
    beep(1000, 0.1, 'sine', 0.06);
    if (state.chatUser === '__hooklog__' + msg.from) window.refreshHookLogThread?.();
    renderConversationList();
  };

  function openModal(id) {
    document.getElementById(id)?.classList.remove('hidden');
    document.body.classList.add('modal-open');
  }

  function closeModal(id) {
    document.getElementById(id)?.classList.add('hidden');
    if (
      !document.querySelector(
        '.imsg-overlay:not(.hidden), .modal-overlay:not(.hidden), .profile-panel-v2, .mod-panel',
      )
    )
      document.body.classList.remove('modal-open');
  }

  function closeAttach() {
    document.getElementById('imsgAttachSheet')?.classList.add('hidden');
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error('No file selected'));
      if (file.size > 8 * 1024 * 1024) return reject(new Error('Choose a file smaller than 8 MB'));
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Could not read the selected file'));
      reader.readAsDataURL(file);
    });
  }

  function chooseFile(accept) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await fileToDataUrl(file);
        const type = file.type.startsWith('video/') ? 'video' : 'image';
        state.pendingPreview = {
          type,
          mediaDataUrl: dataUrl,
          mediaType: file.type,
          text: file.name,
        };
        document.getElementById('imsgPreviewTitle').textContent = 'Send attachment';
        document.getElementById('imsgPreviewSend').classList.remove('hidden');
        const body = document.getElementById('imsgPreviewBody');
        body.replaceChildren();
        const media = document.createElement(type === 'video' ? 'video' : 'img');
        media.className = 'imsg-media';
        media.src = dataUrl;
        if (type === 'video') media.controls = true;
        body.appendChild(media);
        openModal('imsgPreviewModal');
      } catch (e) {
        toast('Attachment unavailable', e.message, 'error');
      }
    };
    input.click();
  }

  function stopCamera() {
    const video = document.getElementById('imsgCamVideo');
    video?.srcObject?.getTracks?.().forEach(track => track.stop());
    if (video) video.srcObject = null;
  }

  async function openCamera(mode) {
    if (!navigator.mediaDevices?.getUserMedia) {
      toast('Camera unavailable', 'This browser does not support camera capture', 'error');
      return;
    }
    closeAttach();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: state.cameraFacing || 'user' },
        audio: false,
      });
      const video = document.getElementById('imsgCamVideo');
      video.srcObject = stream;
      document.getElementById('imsgCamMode').textContent = mode === 'video' ? 'Video' : 'Photo';
      openModal('imsgCameraModal');
      await video.play().catch(() => {});
    } catch (e) {
      toast('Camera permission needed', e.message || 'Allow camera access and try again', 'error');
    }
  }

  function captureCamera() {
    const video = document.getElementById('imsgCamVideo');
    const canvas = document.getElementById('imsgCamCanvas');
    if (!video?.videoWidth || !canvas) return;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    const mediaDataUrl = canvas.toDataURL('image/jpeg', 0.82);
    stopCamera();
    closeModal('imsgCameraModal');
    sendMessage({ type: 'image', mediaDataUrl, mediaType: 'image/jpeg', text: 'Camera photo' });
  }

  function stopVoice() {
    try {
      state.voiceRecorder?.state === 'recording' && state.voiceRecorder.stop();
    } catch (e) {}
    state.voiceStream?.getTracks?.().forEach(track => track.stop());
    if (state.voiceTimerInt) clearInterval(state.voiceTimerInt);
    state.voiceTimerInt = null;
    if (state.voiceRafId) cancelAnimationFrame(state.voiceRafId);
    state.voiceRafId = null;
  }

  async function startVoice() {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      toast('Recording unavailable', 'This browser does not support audio recording', 'error');
      return;
    }
    closeAttach();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      state.voiceStream = stream;
      state.voiceChunks = [];
      state.voiceRecorder = new MediaRecorder(stream);
      state.voiceRecorder.ondataavailable = e => {
        if (e.data.size) state.voiceChunks.push(e.data);
      };
      state.voiceRecorder.onstop = async () => {
        const blob = new Blob(state.voiceChunks, {
          type: state.voiceRecorder.mimeType || 'audio/webm',
        });
        const dataUrl = await new Promise(resolve => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.readAsDataURL(blob);
        });
        stopVoice();
        closeModal('imsgVoiceModal');
        if (dataUrl)
          sendMessage({
            type: 'audio',
            mediaDataUrl: dataUrl,
            mediaType: blob.type,
            text: 'Voice message',
          });
      };
      state.voiceRecorder.start();
      state.voiceStartTime = Date.now();
      document.getElementById('imsgVoiceRecordBtn').textContent = 'Stop Recording';
      const timer = document.getElementById('imsgVoiceTimer');
      state.voiceTimerInt = setInterval(() => {
        const seconds = Math.floor((Date.now() - state.voiceStartTime) / 1000);
        timer.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
      }, 250);
      openModal('imsgVoiceModal');
    } catch (e) {
      stopVoice();
      toast(
        'Microphone permission needed',
        e.message || 'Allow microphone access and try again',
        'error',
      );
    }
  }

  function sendLocation() {
    closeAttach();
    if (!navigator.geolocation) {
      toast('Location unavailable', 'Geolocation is not supported', 'error');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      pos => {
        sendMessage({
          type: 'location',
          text: `${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`,
        });
      },
      () => toast('Location unavailable', 'Location permission was not granted', 'error'),
      { enableHighAccuracy: false, timeout: 10000 },
    );
  }

  function openStickers() {
    closeAttach();
    const grid = document.getElementById('imsgStickerGrid');
    const stickers = [
      '😀',
      '😂',
      '😍',
      '😎',
      '🥳',
      '😭',
      '😡',
      '🤔',
      '👍',
      '👎',
      '❤️',
      '💙',
      '🔥',
      '✨',
      '🎉',
      '🐝',
      '🍯',
      '🚀',
      '👀',
      '🙏',
    ];
    grid.innerHTML = stickers
      .map(
        s =>
          `<button type="button" class="imsg-sticker" data-sticker="${s}" aria-label="Send ${s}">${s}</button>`,
      )
      .join('');
    grid.querySelectorAll('[data-sticker]').forEach(btn => {
      btn.onclick = () => {
        closeModal('imsgStickerModal');
        sendMessage({ type: 'sticker', text: btn.dataset.sticker });
      };
    });
    openModal('imsgStickerModal');
  }

  function openEffects() {
    closeAttach();
    const grid = document.getElementById('imsgEffectsGrid');
    const effects = [
      ['🎉', 'Confetti'],
      ['✨', 'Sparkles'],
      ['🔥', 'Fire'],
      ['💥', 'Boom'],
      ['❤️', 'Love'],
      ['⚡', 'Energy'],
    ];
    grid.innerHTML = effects
      .map(
        ([emoji, label]) =>
          `<button type="button" class="imsg-effect" data-effect="${emoji}" aria-label="${label}"><span>${emoji}</span><small>${label}</small></button>`,
      )
      .join('');
    grid.querySelectorAll('[data-effect]').forEach(btn => {
      btn.onclick = () => {
        closeModal('imsgEffectsModal');
        sendMessage({ type: 'text', text: btn.dataset.effect, effect: btn.dataset.effect });
      };
    });
    openModal('imsgEffectsModal');
  }

  function updatePayAmount() {
    const amount = Number(state.payAmount || 0);
    document.getElementById('imsgPayAmount').textContent = amount.toFixed(2);
    document.getElementById('imsgPayConfirmAmt').textContent = amount.toFixed(2);
    document.getElementById('imsgPayConfirm').disabled = amount <= 0;
  }

  async function openPay() {
    closeAttach();
    state.payAmount = '0';
    updatePayAmount();
    document.getElementById('imsgPayName').textContent = '@' + state.chatUser;
    try {
      const res = await API.getBalance(ME.username);
      document.getElementById('imsgPayBalance').textContent = Number(
        res.balance ?? res.amount ?? 0,
      ).toFixed(2);
    } catch (e) {
      document.getElementById('imsgPayBalance').textContent = 'Unavailable';
    }
    openModal('imsgPayModal');
  }

  async function confirmPay() {
    const amount = Math.round(Number(state.payAmount || 0) * 100) / 100;
    if (amount <= 0) return;
    const btn = document.getElementById('imsgPayConfirm');
    btn.disabled = true;
    try {
      const sent = await sendMessage({
        type: 'pay',
        amount,
        text: `Payment $${amount.toFixed(2)}`,
      });
      if (sent) closeModal('imsgPayModal');
    } finally {
      updatePayAmount();
    }
  }

  function openDigital() {
    closeAttach();
    const canvas = document.getElementById('imsgDigitalCanvas');
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.strokeStyle =
      getComputedStyle(document.documentElement).getPropertyValue('--color-brand').trim() ||
      '#4d9dff';
    let drawing = false;
    const point = e => {
      const r = canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - r.left) * canvas.width) / r.width,
        y: ((e.clientY - r.top) * canvas.height) / r.height,
      };
    };
    canvas.onpointerdown = e => {
      drawing = true;
      canvas.setPointerCapture(e.pointerId);
      const p = point(e);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
    };
    canvas.onpointermove = e => {
      if (!drawing) return;
      const p = point(e);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    };
    canvas.onpointerup = () => {
      drawing = false;
    };
    canvas.onpointercancel = () => {
      drawing = false;
    };
    openModal('imsgDigitalModal');
    document.getElementById('imsgDigitalSend').onclick = () => {
      closeModal('imsgDigitalModal');
      sendMessage({
        type: 'digital',
        mediaDataUrl: canvas.toDataURL('image/png'),
        mediaType: 'image/png',
        text: 'Digital Touch',
      });
    };
  }

  function handleAttach(kind) {
    if (isHookLogThread()) {
      closeAttach();
      return;
    }
    if (kind === 'photos') chooseFile('image/*');
    else if (kind === 'video') chooseFile('video/*');
    else if (kind === 'camera') openCamera('photo');
    else if (kind === 'location') sendLocation();
    else if (kind === 'audio') startVoice();
    else if (kind === 'sticker') openStickers();
    else if (kind === 'pay') openPay();
    else if (kind === 'digital') openDigital();
    else if (kind === 'effects') openEffects();
  }

  function showMessageActions(messageId, clientX, clientY) {
    document.querySelector('.imsg-message-menu')?.remove();
    const message = (messageCache.get(pairKey(ME.username, state.chatUser))?.data || []).find(
      m => m.id === messageId,
    );
    if (!message) return;
    const menu = document.createElement('div');
    menu.className = 'imsg-message-menu';
    menu.setAttribute('role', 'menu');
    const actions = [
      { label: 'Reply', action: 'reply' },
      { label: 'Copy text', action: 'copy' },
    ];
    if (message.from === ME.username)
      actions.push({ label: 'Edit', action: 'edit' }, { label: 'Delete', action: 'delete' });
    else actions.push({ label: 'Report', action: 'report' });
    menu.innerHTML = actions
      .map(
        a => `<button type="button" role="menuitem" data-action="${a.action}">${a.label}</button>`,
      )
      .join('');
    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(clientX, window.innerWidth - rect.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(clientY, window.innerHeight - rect.height - 8))}px`;
    menu.querySelectorAll('[data-action]').forEach(btn => {
      btn.onclick = async () => {
        const action = btn.dataset.action;
        menu.remove();
        if (action === 'reply') showReplyBar(message);
        if (action === 'copy') copyToClipboard(message.text || previewText(message));
        if (action === 'edit') {
          const text = await window.sbPrompt?.({
            title: 'Edit message',
            value: message.text,
            placeholder: 'Edit your message',
            confirmText: 'Save',
            maxlength: 4000,
          });
          if (text == null || !String(text).trim()) return;
          try {
            await API.editMessage(message.id, String(text).trim());
            window.appChannel?.postMessage({
              type: 'chat-edited',
              id: message.id,
              from: ME.username,
              to: state.chatUser,
              text: String(text).trim(),
              ts: Date.now(),
            });
            window.handleEdited({
              id: message.id,
              from: message.from,
              to: ME.username,
              text: String(text).trim(),
              ts: Date.now(),
            });
          } catch (e) {
            toast('Could not edit', e.message, 'error');
          }
        }
        if (action === 'delete') {
          if (!window.confirm('Delete this message?')) return;
          try {
            await API.deleteMessage(message.id);
            window.appChannel?.postMessage({
              type: 'chat-deleted',
              id: message.id,
              from: ME.username,
              to: state.chatUser,
              ts: Date.now(),
            });
            window.handleDelete({ id: message.id, from: message.from, to: ME.username });
          } catch (e) {
            toast('Could not delete', e.message, 'error');
          }
        }
        if (action === 'report') window.openReportDialog?.(message.from, message);
      };
    });
    setTimeout(
      () =>
        document.addEventListener(
          'pointerdown',
          e => {
            if (!menu.contains(e.target)) menu.remove();
          },
          { once: true },
        ),
      0,
    );
  }

  function copyToClipboard(text) {
    if (navigator.clipboard?.writeText)
      return navigator.clipboard
        .writeText(text)
        .then(() => toast('Copied', 'Message copied to clipboard', 'success', 1800))
        .catch(() => {});
    toast('Copy unavailable', 'Select the message text to copy it', 'warn');
  }

  function trapChatFocus(e) {
    const overlay = document.getElementById('imsgOverlay');
    if (e.key !== 'Tab' || overlay?.classList.contains('hidden')) return;
    const focusable = Array.from(
      overlay.querySelectorAll(
        'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), audio[controls], video[controls], [tabindex="0"]',
      ),
    ).filter(el => el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable.at(-1);
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  window.wireChatUI = function () {
    document.getElementById('imsgCloseBtn').onclick = closeChat;
    document.getElementById('imsgBackBtn').onclick = closeThread;
    document.getElementById('imsgSearch').oninput = renderConversationList;
    document
      .getElementById('imsgEmptyBtn')
      ?.addEventListener('click', () => document.getElementById('imsgSearch')?.focus());
    document.getElementById('imsgPlusBtn').onclick = () => {
      if (!isHookLogThread())
        document.getElementById('imsgAttachSheet')?.classList.toggle('hidden');
    };
    document.getElementById('imsgAttachClose').onclick = closeAttach;
    document.getElementById('imsgNewMsgPill').onclick = () => {
      const container = document.getElementById('imsgMessages');
      if (container) container.scrollTop = container.scrollHeight;
      document.getElementById('imsgNewMsgPill').classList.add('hidden');
    };
    document.querySelectorAll('[data-attach]').forEach(btn => {
      btn.onclick = () => handleAttach(btn.dataset.attach);
    });
    const input = document.getElementById('imsgInput');
    input.oninput = sendTyping;
    input.onkeydown = e => {
      if (isHookLogThread()) return;
      if (
        e.key === 'Enter' &&
        !e.shiftKey &&
        (window.settings?.enterToSend !== false || e.ctrlKey || e.metaKey)
      ) {
        e.preventDefault();
        sendMessage({ text: input.value });
      }
    };
    document.getElementById('imsgSendBtn').onclick = () => {
      if (!isHookLogThread()) sendMessage({ text: input.value });
    };
    document.getElementById('imsgPreviewClose').onclick = () => closeModal('imsgPreviewModal');
    document.getElementById('imsgPreviewSend').onclick = async () => {
      const preview = state.pendingPreview;
      closeModal('imsgPreviewModal');
      if (preview) await sendMessage(preview);
      state.pendingPreview = null;
    };
    document.getElementById('imsgCamClose').onclick = () => {
      stopCamera();
      closeModal('imsgCameraModal');
    };
    document.getElementById('imsgCamFlip').onclick = async () => {
      state.cameraFacing = state.cameraFacing === 'user' ? 'environment' : 'user';
      stopCamera();
      await openCamera(
        document.getElementById('imsgCamMode').textContent === 'Video' ? 'video' : 'photo',
      );
    };
    document.getElementById('imsgCamCapture').onclick = captureCamera;
    document.getElementById('imsgVoiceCancel').onclick = () => {
      stopVoice();
      closeModal('imsgVoiceModal');
    };
    document.getElementById('imsgVoiceCancelBtn').onclick = () => {
      stopVoice();
      closeModal('imsgVoiceModal');
    };
    document.getElementById('imsgVoiceRecordBtn').onclick = () => {
      if (state.voiceRecorder?.state === 'recording') state.voiceRecorder.stop();
      else startVoice();
    };
    document.getElementById('imsgPayCancel').onclick = () => closeModal('imsgPayModal');
    document.getElementById('imsgPayCancelBtn').onclick = () => closeModal('imsgPayModal');
    document.querySelectorAll('#imsgPayModal [data-key]').forEach(btn => {
      btn.onclick = () => {
        if (btn.dataset.key === 'del') state.payAmount = state.payAmount.slice(0, -1);
        else if (btn.dataset.key === '.' && !state.payAmount.includes('.')) state.payAmount += '.';
        else if (/^\d$/.test(btn.dataset.key) && state.payAmount.replace('.', '').length < 6)
          state.payAmount += btn.dataset.key;
        updatePayAmount();
      };
    });
    document.getElementById('imsgPayConfirm').onclick = confirmPay;
    document.getElementById('imsgDigitalCancel').onclick = () => closeModal('imsgDigitalModal');
    document.getElementById('imsgDigitalCancelBtn').onclick = () => closeModal('imsgDigitalModal');
    document.getElementById('imsgStickerCancel').onclick = () => closeModal('imsgStickerModal');
    document.getElementById('imsgEffectsCancel').onclick = () => closeModal('imsgEffectsModal');
    document.getElementById('imsgInfoBtn').onclick = async () => {
      if (!state.chatUser) return;
      const muted = state.mutedUsers.has(state.chatUser);
      const choice = await window.sbChoose?.({
        title: 'Conversation',
        message: '@' + state.chatUser,
        options: [
          { label: muted ? 'Unmute notifications' : 'Mute notifications', value: 'mute' },
          { label: 'Mark as unread', value: 'unread' },
          { label: 'Report user', value: 'report' },
        ],
      });
      if (choice === 'mute') {
        muted ? state.mutedUsers.delete(state.chatUser) : state.mutedUsers.add(state.chatUser);
        toast(
          muted ? 'Notifications unmuted' : 'Notifications muted',
          '@' + state.chatUser,
          'info',
        );
      }
      if (choice === 'unread') {
        unreadByUser.set(state.chatUser, 1);
        updateChatBadge();
        renderConversationList();
      }
      if (choice === 'report') window.openReportDialog?.(state.chatUser);
    };
    document.getElementById('imsgMessages').addEventListener('contextmenu', e => {
      const row = e.target.closest('.imsg-msg');
      if (!row) return;
      e.preventDefault();
      showMessageActions(row.dataset.id, e.clientX, e.clientY);
    });
    document.getElementById('imsgMessages').addEventListener('click', e => {
      const preview = e.target.closest('[data-media-preview]');
      if (!preview) return;
      state.pendingPreview = {
        type: 'image',
        mediaDataUrl: preview.dataset.mediaPreview,
        text: 'Shared image',
      };
      const body = document.getElementById('imsgPreviewBody');
      body.replaceChildren();
      const img = document.createElement('img');
      img.className = 'imsg-media';
      img.src = preview.dataset.mediaPreview;
      body.appendChild(img);
      document.getElementById('imsgPreviewTitle').textContent = 'Image preview';
      document.getElementById('imsgPreviewSend').classList.add('hidden');
      openModal('imsgPreviewModal');
      document.getElementById('imsgPreviewSend').onclick = () => closeModal('imsgPreviewModal');
    });
    document.addEventListener('keydown', trapChatFocus);
  };

  const baseUpdateInputBlockState = window.updateInputBlockState;
  window.updateInputBlockState = function () {
    baseUpdateInputBlockState?.();
    if (isHookLogThread()) updateThreadComposerState(true);
  };

  const composerRow = document.querySelector('.imsg-input-row');
  if (composerRow && window.MutationObserver) {
    new MutationObserver(() => {
      if (isHookLogThread()) updateThreadComposerState(true);
    }).observe(composerRow, {
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'placeholder'],
    });
  }

  window.openChat = openChat;
  window.closeChat = closeChat;
  window.openThread = openThread;
  window.closeThread = closeThread;
  window.renderConversationList = renderConversationList;
  window.appendMessageToDOM = appendMessageToDOM;
  window.showTypingIndicator = showTypingIndicator;
  window.updateAllReceipts = updateAllReceipts;
  window.markThreadRead = markThreadRead;
  window.computeUnread = computeUnread;
  window.updateChatBadge = updateChatBadge;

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
    normalizeMsg,
    openChat,
    closeChat,
    openThread,
  };
}
