/* ==========================================================================
   toast.js — SafeBeef v84 Enhanced
   - Responsive positioning: top-right on desktop, full-width bottom on mobile
   - Modern polished toast UI with progress, badges, actions, swipe-to-dismiss
   - Cross-tab dedup via localStorage
   - Sound support with user preference
   - Full-screen announcement modal for mod broadcasts
   - Queue management with priority
   - Uses favicon.ico as toast icon for all types
   ========================================================================== */
(function () {
  'use strict';

  const FAVICON_URL = '/favicon.ico';
  const TYPE_ICON = {
    info: 'info',
    success: 'success',
    warning: 'warning',
    warn: 'warning',
    danger: 'danger',
    error: 'danger',
    purple: 'purple',
    message: 'message',
    loading: 'loading',
  };
  const MAX_VISIBLE_DESKTOP = 4;
  const MAX_VISIBLE_MOBILE = 2;
  const MAX_QUEUE = 30;
  const DEDUP_WINDOW_MS = 1500;
  const CROSSTAB_TTL_MS = 2500;
  const CROSSTAB_LOG_KEY = 'sb26_toast_log';
  const PRIORITY = {
    danger: 3,
    error: 3,
    warning: 2,
    warn: 2,
    message: 2,
    success: 1,
    purple: 1,
    loading: 1,
    info: 0,
  };

  let container = null;
  const queue = [];
  const activeToasts = [];
  const dedupRegistry = new Map();

  const prefersReducedMotion = () =>
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isMobile = () => window.innerWidth <= 820;
  const maxVisible = () => (isMobile() ? MAX_VISIBLE_MOBILE : MAX_VISIBLE_DESKTOP);

  /* Smart adaptive positioning: picks the best corner based on screen size
     and available viewport space. Desktop gets top-right, mobile gets bottom-center
     (thumb zone), very small screens get full-width bottom. */
  function bestToastPosition() {
    const w = window.innerWidth;
    if (w <= 480) return 'full-bottom';
    if (w <= 820) return 'bottom-center';
    return 'top-right';
  }

  function positionContainer() {
    const c = getContainer();
    if (!container) return;
    const pos = bestToastPosition();
    c.className = 'toast-container ' + pos;
    if (
      pos === 'full-bottom' ||
      pos === 'bottom-center' ||
      pos === 'bottom-left' ||
      pos === 'bottom-right'
    ) {
      document.documentElement.style.setProperty('--toast-dir', '1');
    } else {
      document.documentElement.style.setProperty('--toast-dir', '-1');
    }
  }

  const esc = s =>
    String(s == null ? '' : s).replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );

  function hashStr(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  function crossTabDedupCheck(key) {
    if (!key) return false;
    try {
      const now = Date.now();
      let log = [];
      try {
        log = JSON.parse(localStorage.getItem(CROSSTAB_LOG_KEY) || '[]');
      } catch (e) {}
      if (!Array.isArray(log)) log = [];
      log = log.filter(e => e && typeof e.t === 'number' && now - e.t < CROSSTAB_TTL_MS);
      if (log.some(e => e.k === key)) return true;
      log.push({ k: key, t: now });
      try {
        localStorage.setItem(CROSSTAB_LOG_KEY, JSON.stringify(log.slice(-80)));
      } catch (e) {}
      return false;
    } catch (e) {
      return false;
    }
  }

  function getContainer() {
    if (container && document.body.contains(container)) return container;
    container = document.getElementById('toastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toastContainer';
      container.className = 'toast-container ' + bestToastPosition();
      container.setAttribute('role', 'region');
      container.setAttribute('aria-label', 'Notifications');
      document.body.appendChild(container);
    }
    return container;
  }

  function drainQueue() {
    while (activeToasts.length < maxVisible() && queue.length > 0) {
      queue.sort((a, b) => (PRIORITY[b.type] || 0) - (PRIORITY[a.type] || 0));
      const pending = queue.shift();
      if (pending) mountToast(pending);
    }
  }

  function enqueue(pending) {
    if (queue.length >= MAX_QUEUE) {
      let dropIdx = queue.length - 1;
      let dropPrio = PRIORITY[queue[dropIdx].type] || 0;
      for (let i = queue.length - 1; i >= 0; i--) {
        const p = PRIORITY[queue[i].type] || 0;
        if (p < dropPrio) {
          dropIdx = i;
          dropPrio = p;
        }
      }
      queue.splice(dropIdx, 1);
    }
    queue.push(pending);
  }

  function buildDedupKey(pending) {
    const type = TYPE_ICON[pending.type] || 'info';
    return `${type}|${pending.title || ''}|${pending.msg || ''}`;
  }

  function tryDedup(pending) {
    const key = buildDedupKey(pending);
    const existing = dedupRegistry.get(key);
    if (existing && !existing.closed && Date.now() - existing._createdAt < DEDUP_WINDOW_MS) {
      return { type: 'in-tab', handle: existing };
    }
    if (pending.crossTabDedup !== false) {
      if (crossTabDedupCheck(hashStr(key))) return { type: 'cross-tab' };
    }
    return null;
  }

  function playToastSound(type) {
    try {
      if (window.settings?.sound === false) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const vol = window.settings?.volume ?? 0.5;
      if (type === 'danger' || type === 'error') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(440, ctx.currentTime);
        osc.frequency.setValueAtTime(330, ctx.currentTime + 0.1);
        osc.frequency.setValueAtTime(220, ctx.currentTime + 0.2);
        gain.gain.setValueAtTime(0.08 * vol, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
      } else if (type === 'success') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(660, ctx.currentTime);
        osc.frequency.setValueAtTime(880, ctx.currentTime + 0.1);
        osc.frequency.setValueAtTime(1320, ctx.currentTime + 0.2);
        gain.gain.setValueAtTime(0.06 * vol, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      } else if (type === 'warning') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(520, ctx.currentTime);
        osc.frequency.setValueAtTime(440, ctx.currentTime + 0.15);
        gain.gain.setValueAtTime(0.07 * vol, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
      } else if (type === 'message') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, ctx.currentTime);
        osc.frequency.setValueAtTime(1100, ctx.currentTime + 0.1);
        osc.frequency.setValueAtTime(1320, ctx.currentTime + 0.2);
        gain.gain.setValueAtTime(0.05 * vol, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
      } else {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(660, ctx.currentTime);
        osc.frequency.setValueAtTime(880, ctx.currentTime + 0.1);
        gain.gain.setValueAtTime(0.05 * vol, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
      }
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.4);
    } catch (e) {}
  }

  function mountToast(pending) {
    const c = getContainer();
    const el = document.createElement('div');
    const type = TYPE_ICON[pending.type] || 'info';
    el.className = 'toast ' + type;
    if (pending.onClick) el.classList.add('clickable');
    if (pending.action) el.classList.add('has-action');
    const dir = bestToastPosition();
    el.style.animation =
      dir === 'full-bottom' ||
      dir === 'bottom-center' ||
      dir === 'bottom-left' ||
      dir === 'bottom-right'
        ? `toastInUp var(--duration-slow) var(--ease-spring) both`
        : `toastIn var(--duration-slow) var(--ease-spring) both`;
    el.setAttribute('role', type === 'danger' || type === 'error' ? 'alert' : 'status');
    el.setAttribute('aria-live', type === 'danger' || type === 'error' ? 'assertive' : 'polite');

    el.innerHTML = `
      <div class="toast-icon" aria-hidden="true"><img src="${FAVICON_URL}" alt="" decoding="async"></div>
      <div class="toast-content">
        <div class="toast-title">${esc(pending.title || '')}</div>
        ${pending.msg ? `<div class="toast-message">${esc(pending.msg)}</div>` : ''}
        ${
          pending.actions && pending.actions.length
            ? `<div class="toast-actions">${pending.actions.map(a => `<button class="toast-action${a.primary ? ' primary' : ''}${a.danger ? ' danger' : ''}${a.success ? ' success' : ''}" type="button" data-act="${esc(a.label || '')}">${esc(a.label || 'Action')}</button>`).join('')}</div>`
            : pending.action
              ? `<div class="toast-actions"><button class="toast-action primary" type="button">${esc(pending.action.label || 'Action')}</button></div>`
              : pending.onClick
                ? `<div class="toast-action-hint">${esc(pending.clickHint || 'Tap to open')}</div>`
                : ''
        }
      </div>
      <span class="toast-badge" hidden>1</span>
      <button class="toast-close" aria-label="Dismiss notification" type="button">✕</button>
      ${pending.dur > 0 ? `<div class="toast-progress" style="animation-duration:${pending.dur}ms"></div>` : ''}
    `;

    c.appendChild(el);

    const handle = {
      el,
      title: pending.title,
      msg: pending.msg,
      type: type,
      dur: pending.dur,
      onClick: pending.onClick,
      action: pending.action,
      actions: pending.actions,
      clickHint: pending.clickHint,
      autoTimer: null,
      closed: false,
      count: 1,
      _createdAt: Date.now(),
      close: null,
      update: null,
    };

    handle.close = () => removeToast(handle);
    const closeBtn = el.querySelector('.toast-close');
    if (closeBtn)
      closeBtn.onclick = e => {
        e.stopPropagation();
        handle.close();
      };

    if (pending.actions && pending.actions.length) {
      el.querySelectorAll('.toast-action').forEach((btn, i) => {
        const act = pending.actions[i];
        btn.addEventListener('click', e => {
          e.stopPropagation();
          try {
            act.onClick?.();
          } catch (err) {}
          if (act.closeOnClick !== false) handle.close();
        });
      });
    } else if (pending.onClick) {
      el.addEventListener('click', e => {
        if (e.target.closest('.toast-close') || e.target.closest('.toast-action')) return;
        if (handle._swiping) return;
        try {
          pending.onClick();
        } catch (err) {}
        handle.close();
      });
    }

    if (pending.action) {
      const btn = el.querySelector('.toast-action');
      if (btn)
        btn.addEventListener('click', e => {
          e.stopPropagation();
          try {
            pending.action.onClick?.();
          } catch (err) {}
          if (pending.action.closeOnClick !== false) handle.close();
        });
    }

    if (pending.dur > 0) {
      handle.autoTimer = setTimeout(handle.close, pending.dur);
      el.addEventListener('mouseenter', () => {
        const bar = el.querySelector('.toast-progress');
        if (bar) bar.style.animationPlayState = 'paused';
        if (handle.autoTimer) {
          clearTimeout(handle.autoTimer);
          handle.autoTimer = null;
        }
      });
      el.addEventListener('mouseleave', () => {
        const bar = el.querySelector('.toast-progress');
        if (bar) bar.style.animationPlayState = 'running';
        if (!handle.closed)
          handle.autoTimer = setTimeout(handle.close, Math.max(1200, pending.dur * 0.5));
      });
    }

    // Swipe to dismiss
    let startX = 0,
      startY = 0,
      curX = 0,
      dragging = false;
    el.addEventListener('pointerdown', e => {
      if (e.target.closest('.toast-close') || e.target.closest('.toast-action')) return;
      dragging = true;
      handle._swiping = false;
      startX = e.clientX;
      startY = e.clientY;
      curX = 0;
      try {
        el.setPointerCapture(e.pointerId);
      } catch (_) {}
    });
    el.addEventListener('pointermove', e => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        handle._swiping = true;
        curX = dx;
        el.style.transform = `translateX(${dx}px)`;
        el.style.opacity = String(Math.max(0, 1 - Math.abs(dx) / 240));
      }
    });
    el.addEventListener('pointerup', e => {
      if (!dragging) return;
      dragging = false;
      try {
        el.releasePointerCapture(e.pointerId);
      } catch (_) {}
      if (Math.abs(curX) > 90) {
        el.style.transform = `translateX(${curX > 0 ? 360 : -360}px) scale(.9)`;
        el.style.opacity = '0';
        setTimeout(() => handle.close(), 150);
      } else {
        el.style.transform = '';
        el.style.opacity = '';
      }
      setTimeout(() => {
        handle._swiping = false;
      }, 60);
    });

    handle.update = (newTitle, newMsg, newType) => {
      if (handle.closed) return;
      if (newTitle != null) {
        handle.title = newTitle;
        const t = el.querySelector('.toast-title');
        if (t) t.textContent = newTitle;
      }
      if (newMsg != null) {
        handle.msg = newMsg;
        const m = el.querySelector('.toast-message');
        if (m) m.textContent = newMsg;
        else {
          const div = document.createElement('div');
          div.className = 'toast-message';
          div.textContent = newMsg;
          el.querySelector('.toast-content').appendChild(div);
        }
      }
      if (newType && TYPE_ICON[newType]) {
        const nt = TYPE_ICON[newType];
        handle.type = nt;
        const dir = bestToastPosition();
        el.style.animation =
          dir === 'full-bottom' ||
          dir === 'bottom-center' ||
          dir === 'bottom-left' ||
          dir === 'bottom-right'
            ? `toastInUp var(--duration-slow) var(--ease-spring) both`
            : `toastIn var(--duration-slow) var(--ease-spring) both`;
        el.className =
          'toast ' +
          nt +
          (pending.onClick ? ' clickable' : '') +
          (pending.action ? ' has-action' : '');
        el.setAttribute('role', nt === 'danger' || nt === 'error' ? 'alert' : 'status');
        el.setAttribute('aria-live', nt === 'danger' || nt === 'error' ? 'assertive' : 'polite');
      }
      if (handle.autoTimer) {
        clearTimeout(handle.autoTimer);
        handle.autoTimer = null;
      }
      const bar = el.querySelector('.toast-progress');
      if (bar && pending.dur > 0) {
        bar.style.animation = 'none';
        void bar.offsetWidth;
        bar.style.animation = `sbToastProgress ${pending.dur}ms linear forwards`;
        handle.autoTimer = setTimeout(handle.close, pending.dur);
      }
    };

    // Play sound
    playToastSound(handle.type);

    dedupRegistry.set(buildDedupKey(pending), handle);
    activeToasts.push(handle);
    if (pending._onMount) pending._onMount(handle);
    return handle;
  }

  function bumpBadge(handle) {
    const badge = handle.el.querySelector('.toast-badge');
    if (!badge) return;
    handle.count = (handle.count || 1) + 1;
    badge.textContent = String(handle.count);
    badge.hidden = false;
    const bar = handle.el.querySelector('.toast-progress');
    if (bar && handle.dur > 0) {
      bar.style.animation = 'none';
      void bar.offsetWidth;
      bar.style.animation = `sbToastProgress ${handle.dur}ms linear forwards`;
    }
    if (handle.autoTimer) {
      clearTimeout(handle.autoTimer);
      handle.autoTimer = null;
    }
    if (handle.dur > 0) handle.autoTimer = setTimeout(handle.close, handle.dur);
  }

  function removeToast(handle) {
    if (!handle || handle.closed) return;
    handle.closed = true;
    if (handle.autoTimer) {
      clearTimeout(handle.autoTimer);
      handle.autoTimer = null;
    }
    const idx = activeToasts.indexOf(handle);
    if (idx !== -1) activeToasts.splice(idx, 1);
    const key = buildDedupKey({ type: handle.type, title: handle.title, msg: handle.msg });
    if (dedupRegistry.get(key) === handle) dedupRegistry.delete(key);
    const el = handle.el;
    if (!el || !el.parentElement) {
      setTimeout(drainQueue, 60);
      return;
    }
    if (prefersReducedMotion()) {
      el.remove();
      setTimeout(drainQueue, 60);
      return;
    }
    const h = el.offsetHeight;
    el.style.height = h + 'px';
    el.classList.add('removing');
    requestAnimationFrame(() => {
      el.style.height = '0px';
      el.style.marginTop = '0px';
      el.style.marginBottom = '0px';
      el.style.paddingTop = '0px';
      el.style.paddingBottom = '0px';
      el.style.opacity = '0';
      el.style.transform = 'translateX(48px) scale(.95)';
    });
    setTimeout(() => {
      if (el.parentElement) el.remove();
      drainQueue();
    }, 320);
  }

  function toast(titleOrOpts, msg, type = 'info', dur = 3800) {
    let pending;
    if (typeof titleOrOpts === 'object' && titleOrOpts !== null) {
      pending = {
        title: titleOrOpts.title,
        msg: titleOrOpts.msg,
        type: titleOrOpts.type || 'info',
        dur: titleOrOpts.dur != null ? titleOrOpts.dur : 3800,
        onClick: titleOrOpts.onClick,
        clickHint: titleOrOpts.clickHint,
        action: titleOrOpts.action,
        actions: titleOrOpts.actions,
        dedupe: titleOrOpts.dedupe !== false,
        crossTabDedup: titleOrOpts.crossTabDedup !== false,
        _onMount: titleOrOpts._onMount,
      };
    } else {
      pending = { title: titleOrOpts, msg, type, dur, dedupe: true, crossTabDedup: true };
    }

    if (pending.dedupe) {
      const dup = tryDedup(pending);
      if (dup && dup.type === 'cross-tab') return { el: null, close: () => {}, update: () => {} };
      if (dup && dup.type === 'in-tab' && dup.handle && !dup.handle.closed) {
        bumpBadge(dup.handle);
        return { el: dup.handle.el, close: dup.handle.close, update: dup.handle.update };
      }
    }

    if (activeToasts.length < maxVisible()) {
      const handle = mountToast(pending);
      return { el: handle.el, close: handle.close, update: handle.update };
    }

    let mountedHandle = null;
    const queued = {
      ...pending,
      _onMount: h => {
        mountedHandle = h;
        pending._onMount?.(h);
      },
    };
    enqueue(queued);

    return {
      get el() {
        return mountedHandle?.el || null;
      },
      close() {
        const qi = queue.indexOf(queued);
        if (qi !== -1) {
          queue.splice(qi, 1);
          return;
        }
        mountedHandle?.close?.();
      },
      update(t, m, ty) {
        if (mountedHandle) {
          mountedHandle.update(t, m, ty);
          return;
        }
        if (t != null) queued.title = t;
        if (m != null) queued.msg = m;
        if (ty != null) queued.type = ty;
      },
    };
  }

  /* ===== ANNOUNCEMENT — full-screen modal ===== */
  function showAnnouncement(opts = {}) {
    const {
      title = 'Announcement',
      msg = '',
      type = 'info',
      from = '',
      fromDisplay = from,
      fromAvatar = (from || '??').slice(0, 2).toUpperCase(),
      fromAvatarImage = '',
      fromColor = '#4d9dff',
      fromRole = '',
      dur = 12000,
      icon = null,
    } = opts;

    document.querySelectorAll('.sb-announce-overlay').forEach(el => el.remove());

    const typeIcons = { info: '📢', success: '✓', warning: '⚠', danger: '🚫' };
    const finalIcon = icon || typeIcons[type] || '📢';

    const overlay = document.createElement('div');
    overlay.className = 'sb-announce-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'sbAnnounceTitle');

    overlay.innerHTML = `
      <div class="sb-announce-card type-${type}" role="document">
        <div class="sb-announce-head">
          <div class="sb-announce-ico">${finalIcon}</div>
          <div class="sb-announce-head-text">
            <div class="sb-announce-kicker">
              <span class="live-dot"></span>
              <span>Announcement</span>
            </div>
            <h2 class="sb-announce-title" id="sbAnnounceTitle">${esc(title)}</h2>
          </div>
          <button class="sb-announce-close" type="button" aria-label="Dismiss">✕</button>
        </div>
        ${msg ? `<div class="sb-announce-body">${esc(msg)}</div>` : ''}
        <div class="sb-announce-foot">
          ${
            from
              ? `
            <div class="sb-announce-sender">
              <div class="sb-announce-sender-avatar" style="background:${esc(fromColor)}">${window.SBAvatar ? SBAvatar.html({ username: from, avatar: fromAvatar, avatarImage: fromAvatarImage }) : esc(fromAvatar)}</div>
              <div class="sb-announce-sender-info">
                <div class="sb-announce-sender-name">@${esc(fromDisplay)}</div>
                <div class="sb-announce-sender-role">${esc(fromRole || 'Moderator')}</div>
              </div>
            </div>
          `
              : '<div style="flex:1"></div>'
          }
          <button class="sb-announce-dismiss" type="button">Got it</button>
        </div>
        ${dur > 0 ? `<div class="sb-announce-countdown" style="animation-duration:${dur}ms"></div>` : ''}
      </div>
    `;

    document.body.appendChild(overlay);

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const close = () => {
      overlay.classList.add('sb-announce-leaving');
      document.body.style.overflow = prevOverflow;
      setTimeout(() => overlay.remove(), 260);
    };

    overlay.querySelector('.sb-announce-close').onclick = close;
    overlay.querySelector('.sb-announce-dismiss').onclick = close;
    overlay.addEventListener('click', e => {
      if (e.target === overlay) close();
    });

    const escHandler = e => {
      if (e.key === 'Escape') {
        document.removeEventListener('keydown', escHandler);
        close();
      }
    };
    document.addEventListener('keydown', escHandler);

    if (dur > 0) {
      setTimeout(() => {
        document.removeEventListener('keydown', escHandler);
        if (document.body.contains(overlay)) close();
      }, dur);
    }

    // Play announcement sound
    try {
      if (window.settings?.sound !== false) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          const ctx = new AC();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(880, ctx.currentTime);
          osc.frequency.setValueAtTime(1100, ctx.currentTime + 0.1);
          osc.frequency.setValueAtTime(1320, ctx.currentTime + 0.2);
          gain.gain.setValueAtTime(0.08 * (window.settings?.volume ?? 0.6), ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.4);
        }
      }
    } catch (e) {}

    return { close, overlay };
  }
  window.showAnnouncement = showAnnouncement;

  toast.promise = function (promise, opts = {}) {
    const {
      loading = 'Loading…',
      success = 'Done',
      error = 'Something went wrong',
      dur = 3200,
    } = opts;
    const loadingObj = typeof loading === 'object' ? loading : { title: loading };
    const handle = toast({
      title: loadingObj.title,
      msg: loadingObj.msg,
      type: 'loading',
      dur: 0,
      dedupe: false,
      crossTabDedup: false,
    });
    promise.then(
      result => {
        const s = typeof success === 'function' ? success(result) : success;
        const obj = typeof s === 'object' ? s : { title: s };
        handle.update(obj.title, obj.msg, obj.type || 'success');
        const h = activeToasts.find(t => t.el === handle.el);
        if (h && h.dur === 0) {
          h.dur = dur;
          const bar = h.el.querySelector('.toast-progress');
          if (!bar) {
            const newBar = document.createElement('div');
            newBar.className = 'toast-progress';
            newBar.style.animationDuration = dur + 'ms';
            h.el.appendChild(newBar);
          } else {
            bar.style.animation = 'none';
            void bar.offsetWidth;
            bar.style.animation = `sbToastProgress ${dur}ms linear forwards`;
          }
          h.autoTimer = setTimeout(h.close, dur);
        }
      },
      err => {
        const e = typeof error === 'function' ? error(err) : error;
        const obj = typeof e === 'object' ? e : { title: e };
        handle.update(obj.title, obj.msg, obj.type || 'danger');
      },
    );
    return handle;
  };

  toast.undo = function (message, onUndo, opts = {}) {
    const { dur = 5000, title = 'Action performed' } = opts;
    let undone = false;
    return toast({
      title,
      msg: message,
      type: 'info',
      dur,
      action: {
        label: 'Undo',
        closeOnClick: true,
        onClick: () => {
          if (undone) return;
          undone = true;
          try {
            onUndo();
          } catch (err) {}
          toast({ title: 'Undone', msg: message, type: 'success', dur: 2000 });
        },
      },
    });
  };

  toast.suppressNext = function (title, msg, ttlMs = 2500) {
    const key = hashStr(`info|${title}|${msg}`);
    try {
      const now = Date.now();
      let log = [];
      try {
        log = JSON.parse(localStorage.getItem(CROSSTAB_LOG_KEY) || '[]');
      } catch (e) {}
      if (!Array.isArray(log)) log = [];
      log = log.filter(e => e && now - e.t < ttlMs);
      log.push({ k: key, t: now });
      localStorage.setItem(CROSSTAB_LOG_KEY, JSON.stringify(log.slice(-80)));
    } catch (e) {}
  };

  window.showToast = toast;
  window.toast = toast;
  window.flushToasts = function () {
    queue.length = 0;
    [...activeToasts].forEach(h => h.close());
    dedupRegistry.clear();
  };
  window.dismissAllToasts = window.flushToasts;
  toast.count = () => activeToasts.length + queue.length;
  toast.dismissAll = window.flushToasts;

  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && activeToasts.length) activeToasts[activeToasts.length - 1].close();
  });

  /* Ban-focused toast with appeal + OK actions */
  toast.ban = function (opts = {}) {
    const {
      title = 'Account Restricted',
      msg = 'Your account access has been restricted.',
      reason = '',
      banId = '',
      expiresAt = null,
      permanent = false,
      onAppeal,
      dur = 0,
    } = opts;
    const actions = [
      {
        label: 'Appeal',
        primary: true,
        onClick: () => {
          try {
            onAppeal?.();
          } catch (_) {}
        },
      },
    ];
    if (banId)
      actions.push({
        label: 'Copy Ref',
        onClick: () => {
          try {
            navigator.clipboard?.writeText(banId);
            toast({ title: 'Copied', msg: 'Ban reference copied', type: 'success', dur: 2000 });
          } catch (_) {}
        },
      });
    actions.push({ label: 'OK', closeOnClick: true });
    const detailLines = [];
    if (reason) detailLines.push(reason);
    if (!permanent && expiresAt)
      detailLines.push(`Expires: ${new Date(Number(expiresAt)).toLocaleString()}`);
    if (permanent) detailLines.push('Permanent restriction');
    return toast({
      title,
      msg: detailLines.length ? `${msg}\n${detailLines.join(' · ')}` : msg,
      type: 'danger',
      dur,
      actions,
    });
  };

  // Reposition container on resize so toasts always appear in the best spot
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      positionContainer();
      drainQueue();
    }, 150);
  });
  // Initialize position on mount
  positionContainer();
})();
