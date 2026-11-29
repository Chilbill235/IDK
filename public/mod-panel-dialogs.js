/* ============================================================
   MOD PANEL DIALOGS v84 — Neon DB only
   ============================================================ */
(function () {
  'use strict';

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  window._sbEsc = esc;

  const mpMountDialog = window.mpMountDialog;
  const mpDurationPicker = window.mpDurationPicker;
  const mpToast = window.mpToast;
  const mpFmtDur = window.mpFmtDur;
  let dialogSeq = 0;

  // mpLogAction is intentionally not used for mutations: in this build it
  // creates user reports, not audit records, and would pollute the report queue.

  function notify(opts) {
    if (typeof mpToast === 'function') {
      const result = mpToast(opts);
      if (typeof window.toast === 'function') return result;
    }
    if (typeof window.toast === 'function') {
      if (typeof opts === 'object') return window.toast(opts);
      return window.toast(opts);
    }
    if (typeof window.sbAlert === 'function') {
      return window.sbAlert({ title: opts.title || 'Notice', message: opts.msg || '', icon: opts.type === 'error' ? '⚠' : 'ℹ️' });
    }
    if (typeof window.alert === 'function') window.alert([opts.title, opts.msg].filter(Boolean).join('\n'));
  }

  function errorText(error) {
    if (!error) return 'Unknown error';
    if (typeof error === 'string') return error;
    return error.message || error.error || 'Request failed';
  }

  function apiMethod(name) {
    const api = window.API;
    if (!api || typeof api[name] !== 'function') {
      notify({ title: 'Unavailable', msg: `This client does not provide API.${name}.`, type: 'error' });
      return null;
    }
    return api[name].bind(api);
  }

  function currentUsername() {
    if (window.ME && window.ME.username) return String(window.ME.username);
    if (window.API && typeof window.API.getAuth === 'function') {
      try { return String(window.API.getAuth() || ''); } catch (e) {}
    }
    return '';
  }

  function actorName() {
    return currentUsername() || 'system';
  }

  function actorIsOwner() {
    return currentUsername().toLowerCase() === 'owner';
  }

  async function complete(onDone, result) {
    try {
      if (window.Live && typeof window.Live.notifyModFull === 'function') window.Live.notifyModFull();
      else window.Live?.emit?.('modPanel');
    } catch (e) {}
    try { window.SafeBeef?.refresh?.(); } catch (e) {}
    if (typeof onDone === 'function') {
      try { await onDone(result); } catch (e) { console.warn('[mod-panel-dialogs] callback failed', e); }
    }
    return result;
  }

  function requireUsername(username) {
    const name = String(username == null ? '' : username).trim();
    if (!name) notify({ title: 'Username required', msg: 'Enter a username to continue.', type: 'warn' });
    return name;
  }

  async function loadUser(username) {
    const fn = apiMethod('getUser');
    if (!fn) return null;
    const res = await fn(username);
    return res && res.user ? res.user : null;
  }

  async function loadUsers() {
    const fn = apiMethod('getUsers');
    if (!fn) return [];
    const res = await fn();
    const users = Array.isArray(res && res.users) ? res.users : Object.values((res && res.users) || {});
    return users.filter(user => user && user.username);
  }

  async function loadReports() {
    const fn = apiMethod('getReports');
    if (!fn) return [];
    const res = await fn('');
    return Array.isArray(res && res.reports) ? res.reports : [];
  }

  async function loadAppeals(status) {
    const fn = apiMethod('getAppeals');
    if (!fn) return [];
    const res = await fn(status || 'pending');
    return Array.isArray(res && res.appeals) ? res.appeals : [];
  }

  async function appealAt(appealRef) {
    const appeals = await loadAppeals('pending');
    const report = appeals.find(item => String(item.id) === String(appealRef)) || appeals[Number(appealRef)];
    if (!report) {
      notify({ title: 'Not found', msg: 'This appeal is no longer pending. Refresh and try again.', type: 'warn' });
      return null;
    }
    if (report.message_id !== 'appeal') {
      notify({ title: 'Legacy appeal', msg: 'This older appeal requires a manual restriction review.', type: 'warn' });
      return null;
    }
    return report;
  }

  async function reportAt(reportIdx) {
    const idx = Number(reportIdx);
    if (!Number.isInteger(idx) || idx < 0) {
      notify({ title: 'Invalid report', msg: 'The selected report index is invalid.', type: 'warn' });
      return null;
    }
    const reports = await loadReports();
    const report = reports[idx];
    if (!report) {
      notify({ title: 'Not found', msg: 'This report no longer exists. Refresh and try again.', type: 'warn' });
      return null;
    }
    if (report.status && report.status !== 'pending') {
      notify({ title: 'Already resolved', msg: `This report is ${report.status}.`, type: 'warn' });
      return null;
    }
    return report;
  }

  async function validateActionTarget(username, action) {
    const name = requireUsername(username);
    if (!name) return null;
    const me = currentUsername();
    if (me && name.toLowerCase() === me.toLowerCase()) {
      notify({ title: 'Not allowed', msg: `You cannot ${action} yourself.`, type: 'warn' });
      return null;
    }
    const user = await loadUser(name);
    if (!user) {
      notify({ title: 'User not found', msg: `@${name} no longer exists. Refresh and try again.`, type: 'error' });
      return null;
    }
    const role = String(user.role || 'user').toLowerCase();
    const protectedTarget = role === 'owner' || role === 'admin' || name.toLowerCase() === 'owner' || name.toLowerCase() === 'admin';
    if (protectedTarget && !actorIsOwner()) {
      notify({ title: 'Forbidden', msg: 'Only the owner can take this action against this account.', type: 'error' });
      return null;
    }
    return user;
  }

  function sbText(result) {
    if (result == null) return null;
    if (typeof result === 'string') return result;
    if (typeof result === 'number' || typeof result === 'boolean') return String(result);
    if (typeof result === 'object') {
      if (result.cancelled || result.canceled || result.ok === false) return null;
      for (const key of ['value', 'text', 'reason', 'msg']) {
        if (typeof result[key] === 'string' || typeof result[key] === 'number') return String(result[key]);
      }
      try { return JSON.stringify(result); } catch (e) { return null; }
    }
    return String(result);
  }

  async function promptText(opts) {
    if (typeof window.sbPrompt !== 'function') {
      notify({ title: 'Unavailable', msg: 'The prompt helper is not loaded.', type: 'error' });
      return null;
    }
    try { return sbText(await window.sbPrompt(opts)); }
    catch (e) {
      notify({ title: 'Prompt failed', msg: errorText(e), type: 'error' });
      return null;
    }
  }

  async function chooseValue(opts) {
    if (typeof window.sbChoose !== 'function') {
      notify({ title: 'Unavailable', msg: 'The choice helper is not loaded.', type: 'error' });
      return null;
    }
    try { return sbText(await window.sbChoose(opts)); }
    catch (e) {
      notify({ title: 'Chooser failed', msg: errorText(e), type: 'error' });
      return null;
    }
  }

  async function confirmAction(opts) {
    if (typeof window.sbConfirm === 'function') return !!(await window.sbConfirm(opts));
    if (typeof window.confirm === 'function') return !!window.confirm(opts.message || opts.title || 'Confirm?');
    notify({ title: 'Unavailable', msg: 'The confirmation helper is not loaded.', type: 'error' });
    return false;
  }

  function formatWhen(value) {
    const ts = Number(value);
    if (!Number.isFinite(ts) || ts <= 0) return '—';
    try { return new Date(ts).toLocaleString(); } catch (e) { return '—'; }
  }

  function safeColor(value, fallback) {
    const color = String(value || '').trim();
    if (/^#[0-9a-f]{3,8}$/i.test(color)) return color.toLowerCase();
    const backup = String(fallback || '').trim();
    return /^#[0-9a-f]{3,8}$/i.test(backup) ? backup.toLowerCase() : '#4d9dff';
  }

  function colorInputValue(value) {
    const color = safeColor(value);
    if (/^#[0-9a-f]{3}$/i.test(color)) return '#' + color.slice(1).split('').map(char => char + char).join('');
    if (/^#[0-9a-f]{8}$/i.test(color)) return color.slice(0, 7);
    return color;
  }

  function colorFieldValue(card, name, original) {
    const input = card.querySelector(`[name="${name}"]`);
    const value = safeColor(input?.value, original);
    const saved = safeColor(original);
    return colorInputValue(value) === colorInputValue(saved) ? saved : value;
  }

  function durationLabel(ms, permanent) {
    if (permanent) return 'Permanent';
    if (typeof mpFmtDur === 'function') {
      try { return String(mpFmtDur(ms)); } catch (e) {}
    }
    return `${Math.round(Number(ms) / 60000)} minutes`;
  }

  const BAN_DURATIONS = [
    { value: '86400000', label: '1 day', ms: 86400000 },
    { value: '3600000', label: '1 hour', ms: 3600000 },
    { value: '21600000', label: '6 hours', ms: 21600000 },
    { value: '43200000', label: '12 hours', ms: 43200000 },
    { value: '259200000', label: '3 days', ms: 259200000 },
    { value: '604800000', label: '7 days', ms: 604800000 },
    { value: '2592000000', label: '30 days', ms: 2592000000 },
    { value: 'perm', label: 'Permanent', desc: 'Manual unban required', permanent: true },
  ];
  const MUTE_DURATIONS = [
    { value: '900000', label: '15 minutes', ms: 900000 },
    { value: '300000', label: '5 minutes', ms: 300000 },
    { value: '3600000', label: '1 hour', ms: 3600000 },
    { value: '21600000', label: '6 hours', ms: 21600000 },
    { value: '86400000', label: '1 day', ms: 86400000 },
    { value: '604800000', label: '7 days', ms: 604800000 },
    { value: '2592000000', label: '30 days', ms: 2592000000 },
  ];

  function normalizeDuration(value, allowPermanent) {
    if (allowPermanent && /^(perm|permanent)$/i.test(String(value).trim())) {
      return { ms: null, isPermanent: true, label: 'Permanent' };
    }
    const ms = Number(value);
    if (!Number.isFinite(ms) || !Number.isInteger(ms) || ms <= 0) {
      notify({ title: 'Invalid duration', msg: 'Choose a duration greater than zero.', type: 'warn' });
      return null;
    }
    return { ms, isPermanent: false, label: durationLabel(ms, false) };
  }

  async function pickDuration(kind, defaultMs) {
    const choices = kind === 'mute' ? MUTE_DURATIONS : BAN_DURATIONS;
    let picked;
    if (typeof window.sbChoose === 'function') {
      picked = await chooseValue({
        icon: '⏱',
        title: kind === 'mute' ? 'Mute duration' : 'Ban duration',
        subtitle: 'Choose how long the restriction should last',
        options: choices.map(choice => ({ label: choice.label, desc: choice.desc || '', value: choice.value })),
      });
    } else if (typeof mpDurationPicker === 'function') {
      // The current helper accepts a default and resolves to milliseconds.
      // It is only a fallback because it does not render duration choices.
      try { picked = await mpDurationPicker(defaultMs); }
      catch (e) {
        notify({ title: 'Duration picker failed', msg: errorText(e), type: 'error' });
        return null;
      }
    } else {
      notify({ title: 'Unavailable', msg: 'No duration picker is available.', type: 'error' });
      return null;
    }
    if (picked == null) return null;
    return normalizeDuration(picked, kind !== 'mute');
  }

  function mountFormDialog(opts) {
    if (typeof mpMountDialog !== 'function') {
      notify({ title: 'Unavailable', msg: 'The dialog mount helper is not loaded.', type: 'error' });
      return null;
    }
    const titleId = `mp-dialog-title-${++dialogSeq}`;
    const tone = { primary: 'primary', danger: 'danger', success: 'success', warning: 'warning' }[opts.tone] || 'primary';
    const mounted = mpMountDialog(`
      <div class="modal ${opts.wide ? 'modal-lg' : ''}" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
        <div class="modal-header">
          <div class="modal-icon">${esc(opts.icon || '⚙')}</div>
          <div>
            <h3 class="modal-title" id="${titleId}">${esc(opts.title || 'Dialog')}</h3>
            ${opts.subtitle ? `<div class="modal-subtitle">${esc(opts.subtitle)}</div>` : ''}
          </div>
          <button type="button" class="modal-close" aria-label="Close">×</button>
        </div>
        <div class="modal-body">
          <div class="alert alert-danger" data-mp-error role="alert" aria-live="assertive" style="display:none;margin-top:0"></div>
          ${opts.bodyHtml || ''}
        </div>
        <div class="modal-footer">
          ${opts.showCancel === false ? '' : '<button type="button" class="btn btn-secondary" data-mp-cancel>Cancel</button>'}
          <button type="button" class="btn btn-${tone}" data-mp-confirm>${esc(opts.confirmText || 'Confirm')}</button>
        </div>
      </div>`);
    if (!mounted || !mounted.overlay) return null;

    const overlay = mounted.overlay;
    const card = overlay.querySelector('.modal') || overlay;
    const confirmBtn = overlay.querySelector('[data-mp-confirm]');
    const cancelBtn = overlay.querySelector('[data-mp-cancel]');
    const closeBtn = overlay.querySelector('.modal-close');
    const errorNode = overlay.querySelector('[data-mp-error]');
    const previousFocus = document.activeElement;
    const background = Array.from(document.body.children).filter(element =>
      element !== overlay && !element.classList.contains('modal-overlay') && !element.contains(overlay)
    );
    const inertState = background.map(element => element.inert);
    background.forEach(element => { element.inert = true; });
    document.body.classList.add('modal-open');
    let closed = false;
    let busy = false;

    function close() {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey);
      try { mounted.close(); } catch (e) { overlay.remove(); }
      background.forEach((element, index) => { element.inert = inertState[index]; });
      if (!document.querySelector('.modal-overlay:not(.hidden)')) document.body.classList.remove('modal-open');
      if (previousFocus?.isConnected) previousFocus.focus();
    }
    function onKey(event) {
      if (event.key === 'Escape' && !busy) { event.preventDefault(); close(); return; }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(card.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex="0"]'))
        .filter(element => element.offsetParent !== null);
      if (!focusable.length) { event.preventDefault(); card.focus(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    function showError(message) {
      if (!errorNode) return;
      errorNode.textContent = message;
      errorNode.style.display = '';
    }
    function hideError() {
      if (errorNode) errorNode.style.display = 'none';
    }
    function setBusy(value) {
      busy = value;
      if (confirmBtn) {
        confirmBtn.disabled = value;
        confirmBtn.classList.toggle('loading', value);
      }
      if (cancelBtn) cancelBtn.disabled = value;
      if (closeBtn) closeBtn.disabled = value;
    }

    if (closeBtn) closeBtn.onclick = close;
    if (cancelBtn) cancelBtn.onclick = close;
    overlay.addEventListener('click', event => { if (event.target === overlay && !busy) close(); });
    document.addEventListener('keydown', onKey);

    if (confirmBtn) confirmBtn.onclick = async () => {
      if (busy) return;
      hideError();
      setBusy(true);
      try {
        const keepOpen = await opts.onConfirm({ overlay, card, close, showError, setBusy });
        if (keepOpen === true) setBusy(false);
        else close();
      } catch (error) {
        showError(errorText(error));
        setBusy(false);
      }
    };

    setTimeout(() => {
      const first = card.querySelector('input:not([type="checkbox"]):not([type="color"]), textarea, select') || closeBtn || confirmBtn;
      if (first && !closed) first.focus();
    }, 60);

    return { overlay, card, close, showError, setBusy, isClosed: () => closed };
  }

  function selectField(name, label, options, selected, hint) {
    return `<div class="pv2-group">
      <label class="label" for="${esc(name)}">${esc(label)}</label>
      <select id="${esc(name)}" name="${esc(name)}" class="input select">${options.map(option =>
        `<option value="${esc(option.value)}"${String(selected) === String(option.value) ? ' selected' : ''}>${esc(option.label)}</option>`
      ).join('')}</select>
      ${hint ? `<div class="hint">${esc(hint)}</div>` : ''}
    </div>`;
  }

  function numberField(name, label, value, min, max, step, hint) {
    return `<div class="pv2-group">
      <label class="label" for="${esc(name)}">${esc(label)}</label>
      <input id="${esc(name)}" name="${esc(name)}" class="input" type="number" value="${esc(value)}" min="${esc(min)}" max="${esc(max)}" step="${esc(step || 1)}">
      ${hint ? `<div class="hint">${esc(hint)}</div>` : ''}
    </div>`;
  }

  function checkboxField(name, label, checked, description) {
    return `<label class="pv2-row" for="${esc(name)}">
      <div class="pv2-row-body">
        <div class="pv2-row-title">${esc(label)}</div>
        ${description ? `<div class="pv2-row-desc">${esc(description)}</div>` : ''}
      </div>
      <input id="${esc(name)}" name="${esc(name)}" type="checkbox"${checked ? ' checked' : ''}>
    </label>`;
  }

  function fieldValue(card, name) {
    const el = card.querySelector(`[name="${name}"]`);
    return el ? el.value : '';
  }

  function checkboxValue(card, name, fallback) {
    const el = card.querySelector(`[name="${name}"]`);
    return el ? el.checked : !!fallback;
  }

  function boundedNumber(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, number));
  }

  function normalizeDecisionAction(action) {
    const value = String(action || '').trim().toLowerCase();
    if (['approve', 'approved', 'accept', 'accepted'].includes(value)) return { kind: 'approve', status: 'approved', unban: true };
    if (['deny', 'denied', 'reject', 'rejected'].includes(value)) return { kind: 'deny', status: 'denied', unban: false };
    if (['dismiss', 'dismissed', 'close', 'closed'].includes(value)) return { kind: 'dismiss', status: 'dismissed', unban: false };
    if (['resolve', 'resolved'].includes(value)) return { kind: 'resolve', status: 'resolved', unban: false };
    return null;
  }

  /* ============ APPEAL DECISION ============ */
  window.openAppealDecisionDialog = async function (appealIdx, action, onDone) {
    const decision = normalizeDecisionAction(action);
    if (!decision || !['approve', 'deny'].includes(decision.kind)) {
      notify({ title: 'Unsupported decision', msg: 'Use approve or deny for an appeal.', type: 'warn' });
      return null;
    }
    try {
      const report = await reportAt(appealIdx);
      if (!report) return null;
      const target = String(report.reported || report.target || '').trim();
      if (!target || report.id == null) {
        notify({ title: 'Incomplete report', msg: 'This record is missing its user or report ID.', type: 'error' });
        return null;
      }
      const approve = decision.kind === 'approve';
      const confirmed = await confirmAction({
        icon: approve ? '✓' : '✕',
        title: approve ? 'Approve appeal' : 'Deny appeal',
        message: [
          `Reported user: @${target}`,
          `Reporter: @${report.reporter || 'unknown'}`,
          `Reason: ${report.reason || '—'}`,
          `Submitted: ${formatWhen(report.created_at)}`,
          '',
          approve ? 'Approving also lifts any active account ban for this user.' : 'The active ban will not be changed.',
        ].join('\n'),
        confirmText: approve ? 'Approve & unban' : 'Deny appeal',
        confirmClass: approve ? 'success' : 'danger',
      });
      if (!confirmed) return null;

      const resolve = apiMethod('resolveReport');
      if (!resolve) return null;
      let resolution;
      try { resolution = await resolve(report.id, decision.status); }
      catch (error) {
        notify({ title: 'Decision failed', msg: errorText(error), type: 'error' });
        return null;
      }

      if (approve) {
        const unban = apiMethod('unbanUser');
        if (!unban) return null;
        try { await unban(target); }
        catch (error) {
          notify({ title: 'Partial success', msg: `The appeal was approved, but the unban failed: ${errorText(error)}`, type: 'error' });
          return complete(onDone, { ok: false, decisionSaved: true, error: errorText(error) });
        }
      }

      notify({ title: approve ? 'Appeal approved' : 'Appeal denied', msg: `@${target}`, type: approve ? 'success' : 'warn' });
      return complete(onDone, resolution);
    } catch (error) {
      notify({ title: 'Appeal error', msg: errorText(error), type: 'error' });
      return null;
    }
  };

  /* ============ BAN USER ============ */
  window.openBanDialog = async function (username) {
    const onDone = arguments[1];
    try {
      const target = requireUsername(username);
      if (!target) return null;
      const user = await validateActionTarget(target, 'ban');
      if (!user) return null;
      const duration = await pickDuration('ban', 86400000);
      if (!duration) return null;
      const reason = await promptText({
        icon: '🚫', title: 'Ban user', subtitle: `@${target}`,
        label: 'Reason (shown to the user)', value: 'Rule violation',
        placeholder: 'Explain why this user is being banned', multiline: true, rows: 4, required: true,
        confirmText: 'Ban user', confirmClass: 'danger',
      });
      if (reason == null) return null;
      const cleanReason = reason.trim();
      if (!cleanReason) {
        notify({ title: 'Reason required', msg: 'Enter a reason for the ban.', type: 'warn' });
        return null;
      }
      const ban = apiMethod('banUser');
      if (!ban) return null;
      const result = await ban(target, cleanReason, duration.isPermanent ? null : duration.ms, {
        isPermanent: duration.isPermanent,
        bannedBy: actorName(),
      });
      notify({ title: 'User banned', msg: `@${target} · ${duration.label}`, type: 'error' });
      return complete(onDone, result);
    } catch (error) {
      notify({ title: 'Ban failed', msg: errorText(error), type: 'error' });
      return null;
    }
  };

  /* ============ UNBAN USER ============ */
  window.openUnbanDialog = async function (username) {
    const onDone = arguments[1];
    const target = requireUsername(username);
    if (!target) return null;
    try {
      const confirmed = await confirmAction({
        icon: '✓', title: 'Unban user', message: `Lift the active ban on @${target}?`,
        confirmText: 'Unban', confirmClass: 'success',
      });
      if (!confirmed) return null;
      const unban = apiMethod('unbanUser');
      if (!unban) return null;
      const result = await unban(target);
      notify({ title: 'User unbanned', msg: `@${target}`, type: 'success' });
      return complete(onDone, result);
    } catch (error) {
      notify({ title: 'Unban failed', msg: errorText(error), type: 'error' });
      return null;
    }
  };

  /* ============ MUTE USER ============ */
  window.openMuteDialog = async function (username) {
    const onDone = arguments[1];
    try {
      const target = requireUsername(username);
      if (!target) return null;
      const user = await validateActionTarget(target, 'mute');
      if (!user) return null;
      const duration = await pickDuration('mute', 900000);
      if (!duration) return null;
      const reason = await promptText({
        icon: '🔇', title: 'Mute user', subtitle: `@${target}`,
        label: 'Reason (shown to the user)', value: 'Muted by moderator',
        placeholder: 'Explain why this user is being muted', multiline: true, rows: 3, required: true,
        confirmText: 'Mute user', confirmClass: 'primary',
      });
      if (reason == null) return null;
      const cleanReason = reason.trim();
      if (!cleanReason) {
        notify({ title: 'Reason required', msg: 'Enter a reason for the mute.', type: 'warn' });
        return null;
      }
      const mute = apiMethod('muteUser');
      if (!mute) return null;
      const result = await mute(target, cleanReason, duration.ms);
      notify({ title: 'User muted', msg: `@${target} · ${duration.label}`, type: 'success' });
      return complete(onDone, result);
    } catch (error) {
      notify({ title: 'Mute failed', msg: errorText(error), type: 'error' });
      return null;
    }
  };

  /* ============ UNMUTE USER ============ */
  window.openUnmuteDialog = async function (username) {
    const onDone = arguments[1];
    const target = requireUsername(username);
    if (!target) return null;
    try {
      const confirmed = await confirmAction({
        icon: '🔊', title: 'Unmute user', message: `Allow @${target} to send messages again?`,
        confirmText: 'Unmute', confirmClass: 'success',
      });
      if (!confirmed) return null;
      const unmute = apiMethod('unmuteUser');
      if (!unmute) return null;
      const result = await unmute(target);
      notify({ title: 'User unmuted', msg: `@${target}`, type: 'success' });
      return complete(onDone, result);
    } catch (error) {
      notify({ title: 'Unmute failed', msg: errorText(error), type: 'error' });
      return null;
    }
  };

  /* ============ WARN USER ============ */
  window.openWarnDialog = async function (username) {
    const onDone = arguments[1];
    try {
      const target = requireUsername(username);
      if (!target) return null;
      const user = await validateActionTarget(target, 'warn');
      if (!user) return null;
      const category = await chooseValue({
        icon: '⚠', title: 'Warning category', subtitle: `@${target}`,
        options: [
          { label: 'Spam', desc: 'Unsolicited or repetitive content', value: 'spam', icon: '📢' },
          { label: 'Harassment', desc: 'Abusive or targeted behavior', value: 'harassment', icon: '😠' },
          { label: 'NSFW', desc: 'Inappropriate adult content', value: 'nsfw', icon: '🔞' },
          { label: 'Other', desc: 'Another rule violation', value: 'other', icon: '⚠' },
        ],
      });
      if (category == null) return null;
      const reason = await promptText({
        icon: '⚠', title: 'Warn user', subtitle: `@${target} · ${category}`,
        label: 'Warning message', value: 'Rule violation',
        placeholder: 'Describe the behavior and expected correction', multiline: true, rows: 4, required: true,
        confirmText: 'Send warning', confirmClass: 'warning',
      });
      if (reason == null) return null;
      const cleanReason = reason.trim();
      if (!cleanReason) {
        notify({ title: 'Reason required', msg: 'Enter a warning message.', type: 'warn' });
        return null;
      }
      const warn = apiMethod('warnUser');
      if (!warn) return null;
      const result = await warn(target, `[${category}] ${cleanReason}`, { warnedBy: actorName() });
      notify({ title: 'Warning issued', msg: `@${target}`, type: 'warn' });
      return complete(onDone, result);
    } catch (error) {
      notify({ title: 'Warning failed', msg: errorText(error), type: 'error' });
      return null;
    }
  };

  /* ============ FREEZE USER ============ */
  window.openFreezeDialog = async function (username) {
    const onDone = arguments[1];
    try {
      const target = requireUsername(username);
      if (!target) return null;
      const user = await validateActionTarget(target, 'freeze');
      if (!user) return null;
      const reason = await promptText({
        icon: '🧊', title: 'Freeze user', subtitle: `@${target}`,
        label: 'Reason (shown to the user)', value: 'Under investigation',
        placeholder: 'Explain why this account is frozen', multiline: true, rows: 3, required: true,
        confirmText: 'Freeze user', confirmClass: 'danger',
        hint: 'A frozen user cannot send messages or interact until unfrozen.',
      });
      if (reason == null) return null;
      const cleanReason = reason.trim();
      if (!cleanReason) {
        notify({ title: 'Reason required', msg: 'Enter a reason for the freeze.', type: 'warn' });
        return null;
      }
      const freeze = apiMethod('freezeUser');
      if (!freeze) return null;
      const result = await freeze(target, cleanReason);
      notify({ title: 'User frozen', msg: `@${target}`, type: 'warn' });
      return complete(onDone, result);
    } catch (error) {
      notify({ title: 'Freeze failed', msg: errorText(error), type: 'error' });
      return null;
    }
  };

  /* ============ UNFREEZE USER ============ */
  window.openUnfreezeDialog = async function (username) {
    const onDone = arguments[1];
    const target = requireUsername(username);
    if (!target) return null;
    try {
      const confirmed = await confirmAction({
        icon: '☀', title: 'Unfreeze user', message: `Restore full access for @${target}?`,
        confirmText: 'Unfreeze', confirmClass: 'success',
      });
      if (!confirmed) return null;
      const unfreeze = apiMethod('unfreezeUser');
      if (!unfreeze) return null;
      const result = await unfreeze(target);
      notify({ title: 'User unfrozen', msg: `@${target}`, type: 'success' });
      return complete(onDone, result);
    } catch (error) {
      notify({ title: 'Unfreeze failed', msg: errorText(error), type: 'error' });
      return null;
    }
  };

  /* ============ SLOW MODE ============ */
  window.openSlowModeDialog = async function (username) {
    const onDone = arguments[1];
    try {
      const target = requireUsername(username);
      if (!target) return null;
      const user = await validateActionTarget(target, 'limit');
      if (!user) return null;
      const selected = await chooseValue({
        icon: '🐢', title: 'Slow mode', subtitle: `@${target}`,
        options: [
          { label: '5 seconds', value: '5' },
          { label: '10 seconds', value: '10' },
          { label: '15 seconds', value: '15' },
          { label: '30 seconds', value: '30' },
          { label: '1 minute', value: '60' },
          { label: '5 minutes', value: '300' },
          { label: 'Disable slow mode', desc: 'Remove the current restriction', value: 'off' },
        ],
      });
      if (selected == null) return null;
      let result;
      if (selected === 'off') {
        const clear = apiMethod('clearSlowMode');
        if (!clear) return null;
        result = await clear(target);
        notify({ title: 'Slow mode disabled', msg: `@${target}`, type: 'success' });
      } else {
        const seconds = Number(selected);
        if (!Number.isInteger(seconds) || seconds <= 0) {
          notify({ title: 'Invalid interval', msg: 'Choose a slow-mode interval greater than zero.', type: 'warn' });
          return null;
        }
        const set = apiMethod('setSlowMode');
        if (!set) return null;
        result = await set(target, seconds);
        notify({ title: 'Slow mode enabled', msg: `@${target} · ${seconds}s`, type: 'success' });
      }
      return complete(onDone, result);
    } catch (error) {
      notify({ title: 'Slow mode failed', msg: errorText(error), type: 'error' });
      return null;
    }
  };

  /* ============ REPORT USER ============ */
  window.openReportDialog = async function (username) {
    const onDone = arguments[1];
    try {
      const reporter = currentUsername();
      if (!reporter) {
        notify({ title: 'Not signed in', msg: 'Sign in again before submitting a report.', type: 'error' });
        return null;
      }
      let target = String(username == null ? '' : username).trim();
      if (!target) {
        const users = await loadUsers();
        const others = users.filter(user => user.username.toLowerCase() !== reporter.toLowerCase())
          .sort((a, b) => String(a.username).localeCompare(String(b.username)));
        if (!others.length) {
          notify({ title: 'No users to report', msg: 'There are no other users available.', type: 'warn' });
          return null;
        }
        target = await chooseValue({
          icon: '🚩', title: 'Report a user', subtitle: 'Choose the account you want to report',
          options: others.map(user => ({
            value: user.username,
            label: user.display_name || user.display || user.username,
            desc: `@${user.username}`,
          })),
        });
        if (target == null) return null;
      }
      target = String(target).trim();
      if (!target) return null;
      if (target.toLowerCase() === reporter.toLowerCase()) {
        notify({ title: 'Not allowed', msg: 'You cannot report yourself.', type: 'warn' });
        return null;
      }
      const user = await loadUser(target);
      if (!user) {
        notify({ title: 'User not found', msg: `@${target} no longer exists.`, type: 'error' });
        return null;
      }
      const reason = await promptText({
        icon: '🚩', title: 'Report user', subtitle: `@${target}`,
        label: 'What happened?', placeholder: 'Describe the behavior and include relevant context',
        multiline: true, rows: 5, required: true, confirmText: 'Submit report', confirmClass: 'danger',
        hint: 'False or abusive reports may lead to action against your own account.',
      });
      if (reason == null) return null;
      const cleanReason = reason.trim();
      if (!cleanReason) {
        notify({ title: 'Reason required', msg: 'Describe why you are reporting this user.', type: 'warn' });
        return null;
      }
      const create = apiMethod('createReport');
      if (!create) return null;
      const result = await create({ reporter, reported: target, reason: cleanReason });
      notify({ title: 'Report submitted', msg: `A moderator will review your report about @${target}.`, type: 'success' });
      try { window.SafeBeef?.appChannel?.postMessage({ type: 'report-created' }); } catch (e) {}
      return complete(onDone, result);
    } catch (error) {
      notify({ title: 'Report failed', msg: errorText(error), type: 'error' });
      return null;
    }
  };

  /* ============ SETTINGS ============ */
  window.openSettingsDialog = async function () {
    const onDone = arguments[0];
    const username = currentUsername();
    if (!username) {
      notify({ title: 'Not signed in', msg: 'Sign in again before changing settings.', type: 'error' });
      return null;
    }
    const get = apiMethod('getSettings');
    const save = apiMethod('saveSettings');
    if (!get || !save) return null;

    try {
      const res = await get(username);
      const defaults = window.DEFAULT_SETTINGS || {};
      const current = { ...defaults, ...(window.settings || {}), ...((res && res.settings) || {}) };
      const bodyHtml = `
        <div class="grid grid-2">
          ${selectField('mpTheme', 'Theme', [{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'auto', label: 'Use system' }], current.theme || 'dark')}
          ${selectField('mpMotion', 'Motion', [{ value: 'auto', label: 'Normal' }, { value: 'reduced', label: 'Reduced' }], current.motion || 'auto')}
          <div class="pv2-group">
            <label class="label" for="mpAccent">Accent color</label>
            <input id="mpAccent" name="mpAccent" class="input" type="color" value="${esc(safeColor(current.accent))}">
          </div>
          ${selectField('mpNotifications', 'Notifications', [{ value: 'all', label: 'All' }, { value: 'none', label: 'None' }], current.notifications || 'all')}
          ${numberField('mpFontSize', 'Font size', current.fontSize || 13, 10, 20, 1, 'Pixels')}
          ${numberField('mpVolume', 'Sound volume', current.volume == null ? 1 : current.volume, 0, 1, 0.1, '0 to 1')}
          ${numberField('mpAutoLogoutMin', 'Auto-logout', current.autoLogoutMin || 0, 0, 10080, 1, 'Minutes of inactivity; 0 disables')}
          ${numberField('mpAutoDeleteDays', 'Auto-delete local chats', current.autoDeleteDays || 0, 0, 365, 1, 'Days; 0 disables')}
        </div>
        <div class="divider"></div>
        <div class="settings-section-label">Behavior</div>
        ${checkboxField('mpSound', 'Sound alerts', current.sound !== false, 'Play notification sounds')}
        ${checkboxField('mpDesktopNotif', 'Desktop notifications', current.desktopNotif === true, 'Requires browser notification permission')}
        ${checkboxField('mpTypingIndicators', 'Typing indicators', current.typingIndicators !== false, 'Show when other users are typing')}
        ${checkboxField('mpMessagePreview', 'Message previews', current.messagePreview !== false, 'Show message text in notifications')}
        ${checkboxField('mpNotifMessages', 'Message notifications', current.notifMessages !== false, 'Notify for new direct messages')}
        ${checkboxField('mpNotifWarns', 'Moderation notifications', current.notifWarns !== false, 'Notify for warnings and bans')}
        ${checkboxField('mpShowOnline', 'Show online status', current.showOnline !== false, 'Let other users see when you are online')}
        ${checkboxField('mpHideFromHooks', 'Hide from hooks', current.hideFromHooks === true, 'Do not advertise hook availability')}
        ${checkboxField('mpCompact', 'Compact layout', current.compact === true, 'Reduce spacing in the interface')}
        ${checkboxField('mpDebugMode', 'Debug mode', current.debugMode === true, 'Log additional diagnostic messages')}
      `;

      const dlg = mountFormDialog({
        icon: '⚙', title: 'Settings', subtitle: `@${username}`, bodyHtml, wide: true,
        confirmText: 'Save settings', tone: 'primary',
        onConfirm: async ctx => {
          const next = {
            ...current,
            theme: fieldValue(ctx.card, 'mpTheme'),
            motion: fieldValue(ctx.card, 'mpMotion'),
            accent: safeColor(fieldValue(ctx.card, 'mpAccent'), current.accent),
            notifications: fieldValue(ctx.card, 'mpNotifications'),
            fontSize: boundedNumber(fieldValue(ctx.card, 'mpFontSize'), 10, 20, 13),
            volume: boundedNumber(fieldValue(ctx.card, 'mpVolume'), 0, 1, 1),
            autoLogoutMin: boundedNumber(fieldValue(ctx.card, 'mpAutoLogoutMin'), 0, 10080, 0),
            autoDeleteDays: boundedNumber(fieldValue(ctx.card, 'mpAutoDeleteDays'), 0, 365, 0),
            sound: checkboxValue(ctx.card, 'mpSound', current.sound),
            desktopNotif: checkboxValue(ctx.card, 'mpDesktopNotif', current.desktopNotif),
            typingIndicators: checkboxValue(ctx.card, 'mpTypingIndicators', current.typingIndicators),
            messagePreview: checkboxValue(ctx.card, 'mpMessagePreview', current.messagePreview),
            notifMessages: checkboxValue(ctx.card, 'mpNotifMessages', current.notifMessages),
            notifWarns: checkboxValue(ctx.card, 'mpNotifWarns', current.notifWarns),
            showOnline: checkboxValue(ctx.card, 'mpShowOnline', current.showOnline),
            hideFromHooks: checkboxValue(ctx.card, 'mpHideFromHooks', current.hideFromHooks),
            compact: checkboxValue(ctx.card, 'mpCompact', current.compact),
            debugMode: checkboxValue(ctx.card, 'mpDebugMode', current.debugMode),
          };
          const result = await save(next, username);
          window.settings = next;
          if (window.state) window.state.settings = { ...next };
          try { window.applySettings?.(); } catch (e) {}
          try { window.Live?.emit?.('settings'); } catch (e) {}
          notify({ title: 'Settings saved', msg: 'Your preferences were updated.', type: 'success' });
          await complete(onDone, result);
          return false;
        },
      });
      return dlg;
    } catch (error) {
      notify({ title: 'Settings unavailable', msg: errorText(error), type: 'error' });
      return null;
    }
  };

  /* ============ REPORT DECISION ============ */
  window.openReportDecisionDialog = async function (reportIdx, action) {
    const onDone = arguments[2];
    try {
      const report = await reportAt(reportIdx);
      if (!report) return null;
      const target = String(report.reported || report.target || '').trim();
      if (!target || report.id == null) {
        notify({ title: 'Incomplete report', msg: 'This record is missing its user or report ID.', type: 'error' });
        return null;
      }
      const requested = String(action || '').trim().toLowerCase();
      const decision = normalizeDecisionAction(requested);
      if (decision) {
        const confirmed = await confirmAction({
          icon: '🚩', title: 'Resolve report',
          message: `Mark the report about @${target} as ${decision.status}?\n\nReason: ${report.reason || '—'}`,
          confirmText: decision.kind === 'dismiss' ? 'Dismiss report' : 'Resolve report',
          confirmClass: decision.kind === 'deny' ? 'danger' : 'primary',
        });
        if (!confirmed) return null;
        const resolve = apiMethod('resolveReport');
        if (!resolve) return null;
        const result = await resolve(report.id, decision.status);
        notify({ title: 'Report resolved', msg: `@${target} · ${decision.status}`, type: 'success' });
        return complete(onDone, result);
      }

      const actions = {
        ban: () => window.openBanDialog(target),
        unban: () => window.openUnbanDialog(target),
        mute: () => window.openMuteDialog(target),
        unmute: () => window.openUnmuteDialog(target),
        warn: () => window.openWarnDialog(target),
        freeze: () => window.openFreezeDialog(target),
        unfreeze: () => window.openUnfreezeDialog(target),
        slowmode: () => window.openSlowModeDialog(target),
      };
      const runAction = actions[requested];
      if (!runAction) {
        notify({ title: 'Unsupported action', msg: 'Choose dismiss, resolve, ban, unban, mute, unmute, warn, freeze, unfreeze, or slowmode.', type: 'warn' });
        return null;
      }
      const actionResult = await runAction();
      if (actionResult == null) return null;
      const resolve = apiMethod('resolveReport');
      if (!resolve) return null;
      const result = await resolve(report.id, 'actioned');
      notify({ title: 'Report updated', msg: `@${target} · ${requested}`, type: 'success' });
      return complete(onDone, result);
    } catch (error) {
      notify({ title: 'Report decision failed', msg: errorText(error), type: 'error' });
      return null;
    }
  };

  /* ============ PROFILE EDIT ============ */
  window.openProfileEditDialog = async function (username) {
    const onDone = arguments[1];
    const target = String(username == null ? '' : username).trim() || currentUsername();
    if (!target) {
      notify({ title: 'Username required', msg: 'Choose a user whose profile you want to edit.', type: 'error' });
      return null;
    }
    const update = apiMethod('updateMe');
    if (!update) return null;
    try {
      const user = await loadUser(target);
      if (!user) {
        notify({ title: 'User not found', msg: `@${target} no longer exists.`, type: 'error' });
        return null;
      }
      const visibility = ['everyone', 'mods', 'nobody'].includes(user.bio_visibility) ? user.bio_visibility : 'everyone';
      const bodyHtml = `
        <div class="grid grid-2">
          <div class="pv2-group">
            <label class="label" for="mpDisplayName">Display name</label>
            <input id="mpDisplayName" name="mpDisplayName" class="input" type="text" maxlength="24" value="${esc(user.display_name || user.display || user.username)}">
          </div>
          <div class="pv2-group">
            <label class="label" for="mpAvatar">Avatar initials</label>
            <input id="mpAvatar" name="mpAvatar" class="input" type="text" maxlength="2" value="${esc(user.avatar || '')}" autocomplete="off">
            <div class="hint">Up to 2 characters</div>
          </div>
          <div class="pv2-group">
            <label class="label" for="mpColor">Profile color</label>
            <input id="mpColor" name="mpColor" class="input" type="color" value="${esc(safeColor(user.color))}">
          </div>
          <div class="pv2-group">
            <label class="label" for="mpPronouns">Pronouns</label>
            <input id="mpPronouns" name="mpPronouns" class="input" type="text" maxlength="20" value="${esc(user.pronouns || '')}">
          </div>
        </div>
        <div class="pv2-group" style="margin-top:var(--space-4)">
          <label class="label" for="mpBio">Bio</label>
          <textarea id="mpBio" name="mpBio" class="textarea" maxlength="160" rows="4">${esc(user.bio || '')}</textarea>
          <div class="hint">Up to 160 characters</div>
        </div>
        ${selectField('mpBioVisibility', 'Who can see the bio', [{ value: 'everyone', label: 'Everyone' }, { value: 'mods', label: 'Moderators only' }, { value: 'nobody', label: 'Nobody' }], visibility)}
        <div class="divider"></div>
        ${checkboxField('mpShowOnline', 'Show online status', user.show_online !== false, 'Let other users see when this user is online')}
        ${checkboxField('mpShowLastSeen', 'Show last seen', user.show_last_seen !== false, 'Expose the last-seen time')}
        ${checkboxField('mpAllowModDMs', 'Allow moderator DMs', user.allow_mod_dms !== false, 'Allow moderators to send direct messages')}
      `;
      const dlg = mountFormDialog({
        icon: '👤', title: 'Edit profile', subtitle: `@${target}`, bodyHtml, wide: true,
        confirmText: 'Save profile', tone: 'primary',
        onConfirm: async ctx => {
          const displayName = fieldValue(ctx.card, 'mpDisplayName').trim().slice(0, 24) || target;
          const avatar = fieldValue(ctx.card, 'mpAvatar').trim().toUpperCase().slice(0, 2) || target.slice(0, 2).toUpperCase();
          const patch = {
            display_name: displayName,
            avatar,
            color: safeColor(fieldValue(ctx.card, 'mpColor'), user.color),
            bio: fieldValue(ctx.card, 'mpBio').trim().slice(0, 160),
            pronouns: fieldValue(ctx.card, 'mpPronouns').trim().slice(0, 20),
            bio_visibility: fieldValue(ctx.card, 'mpBioVisibility'),
            show_online: checkboxValue(ctx.card, 'mpShowOnline', user.show_online),
            show_last_seen: checkboxValue(ctx.card, 'mpShowLastSeen', user.show_last_seen),
            allow_mod_dms: checkboxValue(ctx.card, 'mpAllowModDMs', user.allow_mod_dms),
          };
          const result = await update(patch, target);
          const saved = (result && result.user) || { ...user, ...patch };
          try {
            const users = window.Auth?.getUsers?.();
            if (users && users[target]) Object.assign(users[target], saved);
          } catch (e) {}
          if (currentUsername().toLowerCase() === target.toLowerCase() && window.ME) {
            Object.assign(window.ME, saved, {
              display: saved.display_name || saved.display || displayName,
              bioVisibility: saved.bio_visibility,
              showOnline: saved.show_online,
              showLastSeen: saved.show_last_seen,
              allowModDMs: saved.allow_mod_dms,
            });
          }
          try {
            window.SafeBeef?.appChannel?.postMessage({
              type: 'profile-updated', username: target,
              patch: {
                display: displayName, avatar, color: patch.color, bio: patch.bio, pronouns: patch.pronouns,
                bioVisibility: patch.bio_visibility, showOnline: patch.show_online,
                showLastSeen: patch.show_last_seen, allowModDMs: patch.allow_mod_dms,
              },
            });
          } catch (e) {}
          try { window.Live?.emit?.('profile'); } catch (e) {}
          notify({ title: 'Profile saved', msg: `@${target}`, type: 'success' });
          await complete(onDone, result);
          return false;
        },
      });
      return dlg;
    } catch (error) {
      notify({ title: 'Profile edit failed', msg: errorText(error), type: 'error' });
      return null;
    }
  };

  /* ============ IP BAN ============ */
  function isValidIp(value) {
    const ip = String(value || '').trim();
    if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip)) {
      return ip.split('.').every(part => Number(part) >= 0 && Number(part) <= 255);
    }
    if (ip.includes(':')) {
      try { return !!new URL(`http://[${ip}]/`).hostname; } catch (e) { return false; }
    }
    return false;
  }

  window.openIpBanDialog = async function () {
    const onDone = arguments[0];
    let bans = [];
    const bodyHtml = `
      <div class="card card-danger" style="margin-bottom:var(--space-5)">
        <div class="card-body">
          <div class="card-title">Ban an IP address</div>
          <div class="card-desc">Enter one IPv4 or IPv6 address. This client cannot resolve usernames to IP addresses.</div>
          <div class="grid grid-2" style="margin-top:var(--space-3)">
            <div class="pv2-group">
              <label class="label" for="mpIpAddress">IP address</label>
              <input id="mpIpAddress" name="mpIpAddress" class="input" type="text" placeholder="203.0.113.10" autocomplete="off">
            </div>
            ${selectField('mpIpDuration', 'Duration', BAN_DURATIONS.map(choice => ({ value: choice.value, label: choice.label })), '86400000')}
          </div>
          <div class="pv2-group" style="margin-top:var(--space-3)">
            <label class="label" for="mpIpReason">Reason</label>
            <textarea id="mpIpReason" name="mpIpReason" class="textarea" rows="2" placeholder="Why is this IP being banned?">Banned by moderator</textarea>
          </div>
        </div>
      </div>
      <div class="settings-section-label">Active IP bans</div>
      <div class="alert alert-danger" data-ip-list-error style="display:none;margin-top:var(--space-3)"></div>
      <div data-ip-list class="card-list" style="margin-top:var(--space-3)"><div class="card-desc">Loading IP bans…</div></div>
    `;
    const dlg = mountFormDialog({
      icon: '🌐', title: 'IP bans', subtitle: 'Manage address restrictions', bodyHtml, wide: true,
      confirmText: 'Ban IP', tone: 'danger',
      onConfirm: async ctx => {
        const ip = fieldValue(ctx.card, 'mpIpAddress').trim();
        const reason = fieldValue(ctx.card, 'mpIpReason').trim();
        if (!isValidIp(ip)) {
          ctx.showError('Enter a valid single IPv4 or IPv6 address.');
          return true;
        }
        if (!reason) {
          ctx.showError('Enter a reason for the IP ban.');
          return true;
        }
        const duration = normalizeDuration(fieldValue(ctx.card, 'mpIpDuration'), true);
        if (!duration) return true;
        const ban = apiMethod('ipBan');
        if (!ban) {
          ctx.showError('API.ipBan is not available.');
          return true;
        }
        const result = await ban({
          ip, reason,
          durationKey: duration.isPermanent ? null : duration.ms,
          isPermanent: duration.isPermanent,
          bannedBy: actorName(),
        });
        ctx.card.querySelector('[name="mpIpAddress"]').value = '';
        notify({ title: 'IP banned', msg: `${ip} · ${duration.label}`, type: 'error' });
        await loadList();
        await complete(onDone, result);
        return true;
      },
    });
    if (!dlg) return null;

    const listNode = dlg.card.querySelector('[data-ip-list]');
    const listError = dlg.card.querySelector('[data-ip-list-error]');

    function showListError(message) {
      if (!listError) return;
      listError.textContent = message;
      listError.style.display = '';
    }

    function renderList() {
      if (!listNode) return;
      if (!bans.length) {
        listNode.innerHTML = '<div class="card-desc">No active IP bans.</div>';
        return;
      }
      listNode.innerHTML = bans.map((ban, index) => {
        const permanent = ban.is_permanent === true;
        const expires = Number(ban.expires_at);
        const expired = !permanent && Number.isFinite(expires) && expires > 0 && expires <= Date.now();
        return `<div class="card card-body" data-ip-row="${index}">
          <div class="card-content">
            <div class="card-title" style="font-family:var(--font-mono)">${esc(ban.ip)}</div>
            <div class="card-desc" style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(ban.reason || '—')}</div>
            <div class="card-meta">By @${esc(ban.banned_by || 'system')} · ${esc(formatWhen(ban.created_at))} · ${permanent ? 'Permanent' : `Expires ${esc(formatWhen(ban.expires_at))}`}</div>
          </div>
          <div class="card-badges">
            ${expired ? '<span class="badge badge-warning">Expired</span>' : '<span class="badge badge-danger">Active</span>'}
            <button type="button" class="btn btn-secondary btn-sm" data-ip-unban-index="${index}">Unban</button>
          </div>
        </div>`;
      }).join('');
      listNode.querySelectorAll('[data-ip-unban-index]').forEach(button => {
        button.onclick = async () => {
          const ban = bans[Number(button.dataset.ipUnbanIndex)];
          if (!ban) return;
          const confirmed = await confirmAction({
            icon: '🌐', title: 'Unban IP', message: `Lift the ban on ${ban.ip}?`,
            confirmText: 'Unban IP', confirmClass: 'success',
          });
          if (!confirmed) return;
          button.disabled = true;
          try {
            const unban = apiMethod('ipUnban');
            if (!unban) {
              button.disabled = false;
              return;
            }
            const result = await unban({ ip: ban.ip });
            notify({ title: 'IP unbanned', msg: ban.ip, type: 'success' });
            await loadList();
            await complete(onDone, result);
          } catch (error) {
            button.disabled = false;
            showListError(errorText(error));
            notify({ title: 'IP unban failed', msg: errorText(error), type: 'error' });
          }
        };
      });
    }

    async function loadList() {
      if (!listNode || dlg.isClosed()) return;
      const list = apiMethod('listIPBans');
      if (!list) {
        showListError('API.listIPBans is not available.');
        return;
      }
      try {
        const res = await list();
        bans = Array.isArray(res && res.bans) ? res.bans : [];
        if (listError) listError.style.display = 'none';
        renderList();
      } catch (error) {
        showListError(errorText(error));
        if (listNode) listNode.innerHTML = '<div class="card-desc">The IP ban list could not be loaded. You can still submit a new ban.</div>';
        notify({ title: 'IP ban list failed', msg: errorText(error), type: 'error' });
      }
    }

    loadList();
    return dlg;
  };

  /* ============ MODULE CONFIG ============ */
  window.openModuleConfigDialog = async function (moduleId) {
    const id = String(moduleId == null ? '' : moduleId).trim() || 'unknown module';
    const message = `Module configuration for "${id}" is unavailable. This client does not provide API.getModuleConfig or API.saveModuleConfig, and the server has no module-configuration routes. No changes were made.`;
    if (typeof window.sbAlert === 'function') {
      try {
        await window.sbAlert({ icon: '⚙', title: 'Module configuration unavailable', message, confirmText: 'Close' });
      } catch (error) {
        notify({ title: 'Module configuration unavailable', msg: `${message} ${errorText(error)}`, type: 'error' });
      }
    } else {
      notify({ title: 'Module configuration unavailable', msg: message, type: 'error' });
    }
    return null;
  };

  // The main app calls window.openSettings(), while the moderation panel uses
  // openSettingsDialog(). Keep both entry points on the same implementation.
  if (typeof window.openSettings !== 'function') {
    window.openSettings = function () { return window.openSettingsDialog(); };
  }
})();
