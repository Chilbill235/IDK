/* ==========================================================================
   toast.js — SafeBeef v84 Enhanced
   - Responsive positioning: below topbar on desktop/tablet, full-width on mobile
   - Modern polished toast UI with progress, badges, actions, swipe-to-dismiss
   - Cross-tab dedup via localStorage
   - Sound support with user preference
   - Full-screen announcement modal for mod broadcasts
   - Queue management with priority
   ========================================================================== */
(function () {
  'use strict';

  /* ---------- Inject CSS ---------- */
  if (!document.getElementById('sb-toast-v84-css')) {
    const s = document.createElement('style');
    s.id = 'sb-toast-v84-css';
    s.textContent = `
      .toast-container {
        position: fixed !important;
        display: flex !important;
        flex-direction: column !important;
        gap: var(--space-2) !important;
        pointer-events: none !important;
        z-index: var(--z-toast) !important;
        top: calc(var(--topbar-height) + var(--safe-top) + var(--space-4)) !important;
        right: var(--space-4) !important;
        left: auto !important;
        bottom: auto !important;
        max-width: 400px !important;
        width: calc(100vw - var(--space-8)) !important;
      }
      .toast-container .toast { pointer-events: auto !important; }
      .toast-container:empty { display: none !important; }

      html.is-standalone-page .toast-container,
      body.auth-body .toast-container,
      body.banned-body .toast-container {
        top: calc(var(--safe-top) + var(--space-4)) !important;
      }

      @media (max-width: 768px) {
        .toast-container {
          top: calc(var(--safe-top) + var(--topbar-height) + var(--space-2)) !important;
          right: var(--space-3) !important;
          left: var(--space-3) !important;
          max-width: none !important;
          width: auto !important;
        }
      }
      @media (max-width: 640px) {
        .toast-container {
          top: calc(var(--safe-top) + var(--topbar-height) + var(--space-2)) !important;
        }
        html.is-standalone-page .toast-container,
        body.auth-body .toast-container,
        body.banned-body .toast-container {
          top: calc(var(--safe-top) + var(--space-4)) !important;
        }
      }

      .toast {
        position: relative;
        pointer-events: auto;
        display: flex;
        align-items: flex-start;
        gap: var(--space-3);
        padding: var(--space-3) var(--space-4);
        background: var(--color-surface);
        border: 1px solid var(--color-border);
        border-radius: var(--radius-lg);
        min-width: 0;
        box-shadow: var(--shadow-lg);
        overflow: hidden;
        animation: sbToastSlideIn var(--duration-slow) var(--ease-spring);
        backdrop-filter: blur(22px);
        -webkit-backdrop-filter: blur(22px);
      }
      .toast::before {
        content: '';
        position: absolute;
        top: 0; bottom: 0; left: 0;
        width: 4px;
        background: var(--color-brand);
      }
      .toast.success::before { background: var(--color-success); }
      .toast.danger::before   { background: var(--color-danger); }
      .toast.warning::before    { background: var(--color-warning); }
      .toast.purple::before  { background: var(--color-purple); }
      .toast.info::before { background: var(--color-cyan); }
      .toast.loading::before {
        background: linear-gradient(90deg, var(--color-brand), var(--color-purple), var(--color-brand));
        background-size: 200% 100%;
        animation: sbToastLoadBar 1.6s linear infinite;
      }
      @keyframes sbToastLoadBar { from { background-position: 0 0; } to { background-position: 200% 0; } }

      .toast-icon {
        flex-shrink: 0;
        width: 32px; height: 32px;
        border-radius: var(--radius-md);
        display: grid; place-items: center;
        font-size: var(--font-size-base); font-weight: var(--font-weight-bold);
        background: var(--color-brand-bg);
        color: var(--color-brand);
        border: 1px solid var(--color-brand-border);
      }
      .toast.success .toast-icon { background: var(--color-success-bg); color: var(--color-success); border-color: var(--color-success-border); }
      .toast.danger   .toast-icon { background: var(--color-danger-bg); color: var(--color-danger); border-color: var(--color-danger-border); }
      .toast.warning    .toast-icon { background: var(--color-warning-bg); color: var(--color-warning); border-color: var(--color-warning-border); }
      .toast.purple  .toast-icon { background: var(--color-purple-bg); color: var(--color-purple); border-color: var(--color-purple-border); }
      .toast.info .toast-icon { background: var(--color-cyan-bg); color: var(--color-cyan); border-color: var(--color-cyan-border); }

      .toast-content { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--space-1); }
      .toast-title { font-size: var(--font-size-sm); font-weight: var(--font-weight-bold); color: var(--color-text-primary); line-height: 1.3; word-break: break-word; }
      .toast-message { font-size: var(--font-size-xs); color: var(--color-text-secondary); line-height: 1.45; word-wrap: break-word; }
      .toast-action-hint { font-size: var(--font-size-xs); color: var(--color-brand); font-weight: var(--font-weight-semibold); margin-top: var(--space-1); }

      .toast-actions { margin-top: var(--space-2); display: flex; gap: var(--space-2); flex-wrap: wrap; }
      .toast-action {
        padding: var(--space-1) var(--space-3);
        border-radius: var(--radius-md);
        background: var(--color-brand-bg);
        border: 1px solid var(--color-brand-border);
        color: var(--color-brand);
        font-size: var(--font-size-xs);
        font-weight: var(--font-weight-semibold);
        font-family: inherit;
        cursor: pointer;
        transition: all var(--duration-fast) var(--ease-out);
      }
      .toast-action:hover { background: var(--color-brand); color: white; }

      .toast-badge {
        position: absolute; top: var(--space-2); right: 44px;
        background: var(--color-brand); color: white;
        font-size: 9px; font-weight: var(--font-weight-bold);
        padding: 2px 8px; border-radius: var(--radius-full);
        font-family: var(--font-mono);
      }

      .toast-close {
        position: absolute; top: var(--space-2); right: var(--space-2);
        width: 28px; height: 28px; border-radius: var(--radius-md);
        background: transparent; border: none;
        color: var(--color-text-muted);
        display: grid; place-items: center;
        font-size: var(--font-size-lg); opacity: 0;
        transition: all var(--duration-fast) var(--ease-out);
        cursor: pointer; font-family: inherit;
      }
      .toast:hover .toast-close { opacity: 1; }
      .toast-close:hover { background: var(--color-danger-bg); color: var(--color-danger-hover); transform: rotate(90deg); }

      .toast-progress {
        position: absolute; bottom: 0; left: 0;
        height: 3px; width: 100%;
        background: linear-gradient(90deg, var(--color-brand), var(--color-brand-hover));
        transform-origin: left center;
        animation: sbToastProgress linear forwards;
      }
      .toast.success .toast-progress { background: linear-gradient(90deg, var(--color-success), var(--color-success-hover)); }
      .toast.danger .toast-progress   { background: linear-gradient(90deg, var(--color-danger), var(--color-danger-hover)); }
      .toast.warning .toast-progress    { background: linear-gradient(90deg, var(--color-warning), var(--color-warning-hover)); }
      .toast.purple .toast-progress  { background: linear-gradient(90deg, var(--color-purple), var(--color-purple-hover)); }
      @keyframes sbToastProgress { from { transform: scaleX(1); } to { transform: scaleX(0); } }

      @keyframes sbToastSlideIn {
        from { transform: translateX(calc(100% + var(--space-4))) scale(0.92); opacity: 0; }
        60%  { transform: translateX(-8px) scale(1.02); opacity: 1; }
        to   { transform: none; opacity: 1; }
      }
      @media (max-width: 768px) {
        @keyframes sbToastSlideIn {
          from { transform: translateY(-40px) scale(0.92); opacity: 0; }
          60%  { transform: translateY(4px) scale(1.01); opacity: 1; }
          to   { transform: none; opacity: 1; }
        }
      }
      .toast.removing { animation: sbToastRemove var(--duration-normal) var(--ease-in) forwards; pointer-events: none; }
      .toast.removing * { pointer-events: none !important; }
      @keyframes sbToastRemove { to { transform: translateX(48px) scale(0.95); opacity: 0; height: 0; margin: 0; padding: 0; } }

      /* ===== ANNOUNCEMENT MODAL ===== */
      .sb-announce-overlay {
        position: fixed; inset: 0;
        z-index: calc(var(--z-modal) + 100);
        background: rgba(4, 6, 10, 0.88);
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        display: flex; align-items: center; justify-content: center;
        padding: var(--space-4); overflow-y: auto;
        animation: sbAnnounceFadeIn var(--duration-normal) var(--ease-out);
      }
      @keyframes sbAnnounceFadeIn { from { opacity: 0; } to { opacity: 1; } }
      .sb-announce-overlay.sb-announce-leaving { animation: sbAnnounceFadeOut var(--duration-fast) var(--ease-in) forwards; }
      @keyframes sbAnnounceFadeOut { to { opacity: 0; } }

      .sb-announce-card {
        position: relative;
        background: var(--color-surface);
        border: 1px solid var(--color-border);
        border-radius: var(--radius-2xl);
        max-width: 560px; width: 100%;
        margin: auto;
        box-shadow: var(--shadow-xl);
        overflow: hidden;
        animation: sbAnnouncePopIn var(--duration-slow) var(--ease-spring);
      }
      @keyframes sbAnnouncePopIn {
        from { transform: scale(0.92) translateY(24px); opacity: 0; }
        to   { transform: none; opacity: 1; }
      }

      .sb-announce-card::before {
        content: ''; position: absolute;
        top: 0; left: 0; right: 0; height: 4px;
        background: linear-gradient(90deg, var(--color-brand), var(--color-purple), var(--color-cyan), var(--color-brand));
        background-size: 300% 100%;
        animation: sbAnnounceBarFlow 4s linear infinite;
      }
      @keyframes sbAnnounceBarFlow { from { background-position: 0 0; } to { background-position: 300% 0; } }
      .sb-announce-card.type-success::before { background: linear-gradient(90deg, var(--color-success), var(--color-success-hover), var(--color-success)); background-size: 200% 100%; }
      .sb-announce-card.type-warning::before    { background: linear-gradient(90deg, var(--color-warning), var(--color-warning-hover), var(--color-warning)); background-size: 200% 100%; }
      .sb-announce-card.type-danger::before   { background: linear-gradient(90deg, var(--color-danger), var(--color-danger-hover), var(--color-danger)); background-size: 200% 100%; }

      .sb-announce-head {
        padding: var(--space-5);
        display: flex; align-items: flex-start; gap: var(--space-4);
        border-bottom: 1px solid var(--color-border);
        background: var(--color-bg-elevated);
      }

      .sb-announce-ico {
        width: 56px; height: 56px; border-radius: var(--radius-xl);
        display: grid; place-items: center;
        font-size: var(--font-size-2xl); flex-shrink: 0;
        background: linear-gradient(135deg, var(--color-brand), var(--color-purple));
        box-shadow: 0 8px 24px var(--color-brand-glow);
      }
      .sb-announce-card.type-success .sb-announce-ico { background: linear-gradient(135deg, var(--color-success), var(--color-success-hover)); box-shadow: 0 8px 24px rgba(52,217,127,0.5); }
      .sb-announce-card.type-warning    .sb-announce-ico { background: linear-gradient(135deg, var(--color-warning), var(--color-warning-hover)); box-shadow: 0 8px 24px rgba(255,179,64,0.5); }
      .sb-announce-card.type-danger   .sb-announce-ico { background: linear-gradient(135deg, var(--color-danger), var(--color-danger-hover)); box-shadow: 0 8px 24px rgba(255,90,110,0.5); }

      .sb-announce-head-text { flex: 1; min-width: 0; }
      .sb-announce-kicker {
        font-size: var(--font-size-xs); font-weight: var(--font-weight-bold);
        text-transform: uppercase; letter-spacing: 0.15em;
        color: var(--color-brand); margin-bottom: var(--space-1);
        display: flex; align-items: center; gap: var(--space-2);
      }
      .sb-announce-kicker .live-dot {
        width: 6px; height: 6px; border-radius: 50%;
        background: var(--color-success);
        box-shadow: 0 0 8px var(--color-success);
        animation: sbAnnouncePulse 1.5s ease-in-out infinite;
      }
      @keyframes sbAnnouncePulse { 50% { opacity: 0.4; transform: scale(0.85); } }

      .sb-announce-title {
        font-size: var(--font-size-xl); font-weight: var(--font-weight-bold);
        color: var(--color-text-primary); line-height: 1.2;
        letter-spacing: -0.5px; margin: 0;
        word-break: break-word;
      }

      .sb-announce-close {
        width: 38px; height: 38px; border-radius: var(--radius-md);
        background: transparent; border: 1px solid transparent;
        color: var(--color-text-muted); font-size: var(--font-size-xl);
        display: grid; place-items: center;
        cursor: pointer; flex-shrink: 0;
        font-family: inherit;
        transition: all var(--duration-fast) var(--ease-out);
      }
      .sb-announce-close:hover { background: var(--color-danger-bg); border-color: var(--color-danger-border); color: var(--color-danger-hover); transform: rotate(90deg); }

      .sb-announce-body {
        padding: var(--space-5);
        color: var(--color-text-secondary); font-size: var(--font-size-base);
        line-height: var(--line-height-relaxed);
        max-height: 50vh; overflow-y: auto;
        word-break: break-word; white-space: pre-wrap;
      }
      .sb-announce-body::-webkit-scrollbar { width: 6px; }
      .sb-announce-body::-webkit-scrollbar-thumb { background: var(--color-border-hover); border-radius: 3px; }

      .sb-announce-foot {
        padding: var(--space-4) var(--space-5);
        display: flex; align-items: center; gap: var(--space-3);
        border-top: 1px solid var(--color-border);
        background: var(--color-bg-elevated);
        flex-wrap: wrap;
      }

      .sb-announce-sender {
        display: flex; align-items: center; gap: var(--space-3);
        flex: 1; min-width: 0;
      }
      .sb-announce-sender-avatar {
        width: 36px; height: 36px; border-radius: var(--radius-full);
        display: grid; place-items: center;
        font-weight: var(--font-weight-extrabold); font-size: var(--font-size-sm);
        color: white; flex-shrink: 0;
        border: 2px solid var(--color-border);
      }
      .sb-announce-sender-info { min-width: 0; }
      .sb-announce-sender-name { font-size: var(--font-size-sm); font-weight: var(--font-weight-bold); color: var(--color-text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .sb-announce-sender-role { font-size: var(--font-size-xs); color: var(--color-text-muted); font-weight: var(--font-weight-semibold); text-transform: uppercase; letter-spacing: 0.08em; }

      .sb-announce-dismiss {
        padding: var(--space-2) var(--space-5); border-radius: var(--radius-lg);
        background: linear-gradient(180deg, var(--color-brand-hover), var(--color-brand));
        border: none; color: white;
        font-size: var(--font-size-sm); font-weight: var(--font-weight-bold);
        cursor: pointer; font-family: inherit;
        box-shadow: 0 4px 16px var(--color-brand-glow);
        transition: all var(--duration-fast) var(--ease-out);
        white-space: nowrap;
      }
      .sb-announce-dismiss:hover { transform: translateY(-1px); box-shadow: 0 8px 24px var(--color-brand-glow); background: linear-gradient(180deg, var(--color-brand), var(--color-brand-active)); }
      .sb-announce-dismiss:active { transform: scale(0.97); }

      .sb-announce-countdown {
        position: absolute; bottom: 0; left: 0;
        height: 3px;
        background: linear-gradient(90deg, var(--color-brand), var(--color-brand-hover));
        transform-origin: left;
        animation: sbAnnounceCount linear forwards;
        box-shadow: 0 0 12px var(--color-brand-glow);
      }
      .sb-announce-card.type-success .sb-announce-countdown { background: linear-gradient(90deg, var(--color-success), var(--color-success-hover)); }
      .sb-announce-card.type-warning    .sb-announce-countdown { background: linear-gradient(90deg, var(--color-warning), var(--color-warning-hover)); }
      .sb-announce-card.type-danger   .sb-announce-countdown { background: linear-gradient(90deg, var(--color-danger), var(--color-danger-hover)); }
      @keyframes sbAnnounceCount { from { transform: scaleX(1); } to { transform: scaleX(0); } }

      @media (max-width: 640px) {
        .sb-announce-overlay { padding: var(--space-3); }
        .sb-announce-card { border-radius: var(--radius-xl); }
        .sb-announce-head { padding: var(--space-4); gap: var(--space-3); }
        .sb-announce-ico { width: 48px; height: 48px; border-radius: var(--radius-lg); font-size: var(--font-size-xl); }
        .sb-announce-title { font-size: var(--font-size-lg); }
        .sb-announce-body { padding: var(--space-4); font-size: var(--font-size-sm); }
        .sb-announce-foot { padding: var(--space-3) var(--space-4); }
        .sb-announce-dismiss { flex: 1; padding: var(--space-3) var(--space-4); }
      }
    `;
    document.head.appendChild(s);
  }

  const ICONS = { info: 'ℹ', success: '✓', warning: '⚠', danger: '✕', purple: '★', message: '💬', loading: '○' };
  const MAX_VISIBLE_DESKTOP = 3;
  const MAX_VISIBLE_MOBILE = 2;
  const MAX_QUEUE = 30;
  const DEDUP_WINDOW_MS = 1500;
  const CROSSTAB_TTL_MS = 2500;
  const CROSSTAB_LOG_KEY = 'sb26_toast_log';
  const PRIORITY = { danger: 3, warning: 2, message: 2, success: 1, purple: 1, loading: 1, info: 0 };

  let container = null;
  const queue = [];
  const activeToasts = [];
  const dedupRegistry = new Map();

  const prefersReducedMotion = () =>
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isMobile = () => window.innerWidth <= 640;
  const maxVisible = () => isMobile() ? MAX_VISIBLE_MOBILE : MAX_VISIBLE_DESKTOP;

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => {
    const map = { '&': '&', '<': '<', '>': '>', '"': '"', "'": '' };
    return map[c];
  });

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
      try { log = JSON.parse(localStorage.getItem(CROSSTAB_LOG_KEY) || '[]'); } catch (e) {}
      if (!Array.isArray(log)) log = [];
      log = log.filter(e => e && typeof e.t === 'number' && now - e.t < CROSSTAB_TTL_MS);
      if (log.some(e => e.k === key)) return true;
      log.push({ k: key, t: now });
      try { localStorage.setItem(CROSSTAB_LOG_KEY, JSON.stringify(log.slice(-80))); } catch (e) {}
      return false;
    } catch (e) { return false; }
  }

  function getContainer() {
    if (container && document.body.contains(container)) return container;
    container = document.getElementById('toastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toastContainer';
      container.className = 'toast-container';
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
        if (p < dropPrio) { dropIdx = i; dropPrio = p; }
      }
      queue.splice(dropIdx, 1);
    }
    queue.push(pending);
  }

  function buildDedupKey(pending) {
    return `${pending.type || 'info'}|${pending.title || ''}|${pending.msg || ''}`;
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
      if (type === 'danger') {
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
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(); osc.stop(ctx.currentTime + 0.4);
    } catch (e) {}
  }

  function mountToast(pending) {
    const c = getContainer();
    const el = document.createElement('div');
    el.className = 'toast ' + (pending.type || 'info');
    if (pending.onClick) el.classList.add('clickable');
    if (pending.action) el.classList.add('has-action');
    el.setAttribute('role', pending.type === 'danger' ? 'alert' : 'status');
    el.setAttribute('aria-live', pending.type === 'danger' ? 'assertive' : 'polite');

    el.innerHTML = `
      <div class="toast-icon" aria-hidden="true">${ICONS[pending.type] || ICONS.info}</div>
      <div class="toast-content">
        <div class="toast-title">${esc(pending.title || '')}</div>
        ${pending.msg ? `<div class="toast-message">${esc(pending.msg)}</div>` : ''}
        ${pending.action
          ? `<div class="toast-actions"><button class="toast-action" type="button">${esc(pending.action.label || 'Action')}</button></div>`
          : (pending.onClick ? `<div class="toast-action-hint">${esc(pending.clickHint || 'Tap to open')}</div>` : '')}
      </div>
      <span class="toast-badge" hidden>×1</span>
      <button class="toast-close" aria-label="Dismiss notification" type="button">×</button>
      ${pending.dur > 0 ? `<div class="toast-progress" style="animation-duration:${pending.dur}ms"></div>` : ''}
    `;

    c.appendChild(el);

    const handle = {
      el, title: pending.title, msg: pending.msg, type: pending.type,
      dur: pending.dur, onClick: pending.onClick, action: pending.action,
      clickHint: pending.clickHint, autoTimer: null, closed: false,
      count: 1, _createdAt: Date.now(), close: null, update: null,
    };

    handle.close = () => removeToast(handle);
    el.querySelector('.toast-close').onclick = e => { e.stopPropagation(); handle.close(); };

    if (pending.onClick) {
      el.addEventListener('click', e => {
        if (e.target.closest('.toast-close') || e.target.closest('.toast-action')) return;
        if (handle._swiping) return;
        try { pending.onClick(); } catch (err) {}
        handle.close();
      });
    }

    if (pending.action) {
      const btn = el.querySelector('.toast-action');
      if (btn) btn.addEventListener('click', e => {
        e.stopPropagation();
        try { pending.action.onClick?.(); } catch (err) {}
        if (pending.action.closeOnClick !== false) handle.close();
      });
    }

    if (pending.dur > 0) {
      handle.autoTimer = setTimeout(handle.close, pending.dur);
      el.addEventListener('mouseenter', () => {
        const bar = el.querySelector('.toast-progress');
        if (bar) bar.style.animationPlayState = 'paused';
        if (handle.autoTimer) { clearTimeout(handle.autoTimer); handle.autoTimer = null; }
      });
      el.addEventListener('mouseleave', () => {
        const bar = el.querySelector('.toast-progress');
        if (bar) bar.style.animationPlayState = 'running';
        if (!handle.closed) handle.autoTimer = setTimeout(handle.close, Math.max(1200, pending.dur * 0.5));
      });
    }

    // Swipe to dismiss
    let startX = 0, startY = 0, curX = 0, dragging = false;
    el.addEventListener('pointerdown', e => {
      if (e.target.closest('.toast-close') || e.target.closest('.toast-action')) return;
      dragging = true; handle._swiping = false;
      startX = e.clientX; startY = e.clientY; curX = 0;
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
    });
    el.addEventListener('pointermove', e => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        handle._swiping = true; curX = dx;
        el.style.transform = `translateX(${dx}px)`;
        el.style.opacity = String(Math.max(0, 1 - Math.abs(dx) / 240));
      }
    });
    el.addEventListener('pointerup', e => {
      if (!dragging) return;
      dragging = false;
      try { el.releasePointerCapture(e.pointerId); } catch (_) {}
      if (Math.abs(curX) > 90) {
        el.style.transform = `translateX(${curX > 0 ? 360 : -360}px) scale(.9)`;
        el.style.opacity = '0';
        setTimeout(() => handle.close(), 150);
      } else {
        el.style.transform = '';
        el.style.opacity = '';
      }
      setTimeout(() => { handle._swiping = false; }, 60);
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
      if (newType && ICONS[newType]) {
        handle.type = newType;
        el.className = 'toast ' + newType + (pending.onClick ? ' clickable' : '') + (pending.action ? ' has-action' : '');
        const ic = el.querySelector('.toast-icon');
        if (ic) ic.textContent = ICONS[newType] || ICONS.info;
      }
      if (handle.autoTimer) { clearTimeout(handle.autoTimer); handle.autoTimer = null; }
      const bar = el.querySelector('.toast-progress');
      if (bar && pending.dur > 0) {
        bar.style.animation = 'none';
        void bar.offsetWidth;
        bar.style.animation = `sbToastProgress ${pending.dur}ms linear forwards`;
        handle.autoTimer = setTimeout(handle.close, pending.dur);
      }
    };

    // Play sound
    playToastSound(pending.type);

    dedupRegistry.set(buildDedupKey(pending), handle);
    activeToasts.push(handle);
    if (pending._onMount) pending._onMount(handle);
    return handle;
  }

  function bumpBadge(handle) {
    const badge = handle.el.querySelector('.toast-badge');
    if (!badge) return;
    handle.count = (handle.count || 1) + 1;
    badge.textContent = '×' + handle.count;
    badge.hidden = false;
    const bar = handle.el.querySelector('.toast-progress');
    if (bar && handle.dur > 0) {
      bar.style.animation = 'none';
      void bar.offsetWidth;
      bar.style.animation = `sbToastProgress ${handle.dur}ms linear forwards`;
    }
    if (handle.autoTimer) { clearTimeout(handle.autoTimer); handle.autoTimer = null; }
    if (handle.dur > 0) handle.autoTimer = setTimeout(handle.close, handle.dur);
  }

  function removeToast(handle) {
    if (!handle || handle.closed) return;
    handle.closed = true;
    if (handle.autoTimer) { clearTimeout(handle.autoTimer); handle.autoTimer = null; }
    const idx = activeToasts.indexOf(handle);
    if (idx !== -1) activeToasts.splice(idx, 1);
    const key = buildDedupKey(handle);
    if (dedupRegistry.get(key) === handle) dedupRegistry.delete(key);
    const el = handle.el;
    if (!el || !el.parentElement) { setTimeout(drainQueue, 60); return; }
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
        title: titleOrOpts.title, msg: titleOrOpts.msg,
        type: titleOrOpts.type || 'info',
        dur: titleOrOpts.dur != null ? titleOrOpts.dur : 3800,
        onClick: titleOrOpts.onClick, clickHint: titleOrOpts.clickHint,
        action: titleOrOpts.action,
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
    const queued = { ...pending, _onMount: h => { mountedHandle = h; pending._onMount?.(h); } };
    enqueue(queued);

    return {
      get el() { return mountedHandle?.el || null; },
      close() {
        const qi = queue.indexOf(queued);
        if (qi !== -1) { queue.splice(qi, 1); return; }
        mountedHandle?.close?.();
      },
      update(t, m, ty) {
        if (mountedHandle) { mountedHandle.update(t, m, ty); return; }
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
          <button class="sb-announce-close" type="button" aria-label="Dismiss">×</button>
        </div>
        ${msg ? `<div class="sb-announce-body">${esc(msg)}</div>` : ''}
        <div class="sb-announce-foot">
          ${from ? `
            <div class="sb-announce-sender">
              <div class="sb-announce-sender-avatar" style="background:${esc(fromColor)}">${esc(fromAvatar)}</div>
              <div class="sb-announce-sender-info">
                <div class="sb-announce-sender-name">@${esc(fromDisplay)}</div>
                <div class="sb-announce-sender-role">${esc(fromRole || 'Moderator')}</div>
              </div>
            </div>
          ` : '<div style="flex:1"></div>'}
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
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });

    const escHandler = (e) => {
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
          osc.connect(gain); gain.connect(ctx.destination);
          osc.start(); osc.stop(ctx.currentTime + 0.4);
        }
      }
    } catch (e) {}

    return { close, overlay };
  }
  window.showAnnouncement = showAnnouncement;

  toast.promise = function (promise, opts = {}) {
    const { loading = 'Loading…', success = 'Done', error = 'Something went wrong', dur = 3200 } = opts;
    const loadingObj = typeof loading === 'object' ? loading : { title: loading };
    const handle = toast({ title: loadingObj.title, msg: loadingObj.msg, type: 'loading', dur: 0, dedupe: false, crossTabDedup: false });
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
      }
    );
    return handle;
  };

  toast.undo = function (message, onUndo, opts = {}) {
    const { dur = 5000, title = 'Action performed' } = opts;
    let undone = false;
    return toast({
      title, msg: message, type: 'info', dur,
      action: {
        label: 'Undo', closeOnClick: true,
        onClick: () => {
          if (undone) return;
          undone = true;
          try { onUndo(); } catch (err) {}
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
      try { log = JSON.parse(localStorage.getItem(CROSSTAB_LOG_KEY) || '[]'); } catch (e) {}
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
})();