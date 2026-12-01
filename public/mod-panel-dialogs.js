/* ============================================================
   MOD PANEL DIALOGS v84 — Neon DB only
   ============================================================ */
(function () {
  'use strict';

  const esc = s =>
    String(s == null ? '' : s).replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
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
      return window.sbAlert({
        title: opts.title || 'Notice',
        message: opts.msg || '',
        icon: opts.type === 'error' ? '⚠' : 'ℹ️',
      });
    }
    if (typeof window.alert === 'function')
      window.alert([opts.title, opts.msg].filter(Boolean).join('\n'));
  }

  function errorText(error) {
    if (!error) return 'Unknown error';
    if (typeof error === 'string') return error;
    const message = error.message || error.error || '';
    if (
      error.status === 0 ||
      /failed to fetch|networkerror|load failed|network request failed/i.test(message)
    ) {
      return 'The server did not respond. Check your connection and try again.';
    }
    return message || 'Request failed';
  }

  function apiMethod(name) {
    const api = window.API;
    if (!api || typeof api[name] !== 'function') {
      notify({
        title: 'Unavailable',
        msg: `This client does not provide API.${name}.`,
        type: 'error',
      });
      return null;
    }
    return api[name].bind(api);
  }

  function currentUsername() {
    if (window.ME && window.ME.username) return String(window.ME.username);
    if (window.API && typeof window.API.getAuth === 'function') {
      try {
        return String(window.API.getAuth() || '');
      } catch (e) {}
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
      if (window.Live && typeof window.Live.notifyModFull === 'function')
        window.Live.notifyModFull();
      else window.Live?.emit?.('modPanel');
    } catch (e) {}
    try {
      window.SafeBeef?.refresh?.();
    } catch (e) {}
    if (typeof onDone === 'function') {
      try {
        await onDone(result);
      } catch (e) {
        console.warn('[mod-panel-dialogs] callback failed', e);
      }
    }
    return result;
  }

  function requireUsername(username) {
    const name = String(username == null ? '' : username).trim();
    if (!name)
      notify({ title: 'Username required', msg: 'Enter a username to continue.', type: 'warn' });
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
    const users = Array.isArray(res && res.users)
      ? res.users
      : Object.values((res && res.users) || {});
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
    const report =
      appeals.find(item => String(item.id) === String(appealRef)) || appeals[Number(appealRef)];
    if (!report) {
      notify({
        title: 'Not found',
        msg: 'This appeal is no longer pending. Refresh and try again.',
        type: 'warn',
      });
      return null;
    }
    if (report.message_id !== 'appeal') {
      notify({
        title: 'Legacy appeal',
        msg: 'This older appeal requires a manual restriction review.',
        type: 'warn',
      });
      return null;
    }
    return report;
  }

  async function reportAt(reportIdx) {
    const idx = Number(reportIdx);
    if (!Number.isInteger(idx) || idx < 0) {
      notify({
        title: 'Invalid report',
        msg: 'The selected report index is invalid.',
        type: 'warn',
      });
      return null;
    }
    const reports = await loadReports();
    const report = reports[idx];
    if (!report) {
      notify({
        title: 'Not found',
        msg: 'This report no longer exists. Refresh and try again.',
        type: 'warn',
      });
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
      notify({
        title: 'User not found',
        msg: `@${name} no longer exists. Refresh and try again.`,
        type: 'error',
      });
      return null;
    }
    const role = String(user.role || 'user').toLowerCase();
    const protectedTarget =
      role === 'owner' ||
      role === 'admin' ||
      name.toLowerCase() === 'owner' ||
      name.toLowerCase() === 'admin';
    if (protectedTarget && !actorIsOwner()) {
      notify({
        title: 'Forbidden',
        msg: 'Only the owner can take this action against this account.',
        type: 'error',
      });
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
        if (typeof result[key] === 'string' || typeof result[key] === 'number')
          return String(result[key]);
      }
      try {
        return JSON.stringify(result);
      } catch (e) {
        return null;
      }
    }
    return String(result);
  }

  async function promptText(opts) {
    if (typeof window.sbPrompt !== 'function') {
      notify({ title: 'Unavailable', msg: 'The prompt helper is not loaded.', type: 'error' });
      return null;
    }
    try {
      return sbText(await window.sbPrompt(opts));
    } catch (e) {
      notify({ title: 'Prompt failed', msg: errorText(e), type: 'error' });
      return null;
    }
  }

  async function chooseValue(opts) {
    if (typeof window.sbChoose !== 'function') {
      notify({ title: 'Unavailable', msg: 'The choice helper is not loaded.', type: 'error' });
      return null;
    }
    try {
      return sbText(await window.sbChoose(opts));
    } catch (e) {
      notify({ title: 'Chooser failed', msg: errorText(e), type: 'error' });
      return null;
    }
  }

  async function confirmAction(opts) {
    if (typeof window.sbConfirm === 'function') return !!(await window.sbConfirm(opts));
    if (typeof window.confirm === 'function')
      return !!window.confirm(opts.message || opts.title || 'Confirm?');
    notify({ title: 'Unavailable', msg: 'The confirmation helper is not loaded.', type: 'error' });
    return false;
  }

  function formatWhen(value) {
    const ts = Number(value);
    if (!Number.isFinite(ts) || ts <= 0) return '—';
    try {
      return new Date(ts).toLocaleString();
    } catch (e) {
      return '—';
    }
  }

  function safeColor(value, fallback) {
    const color = String(value || '').trim();
    if (/^#[0-9a-f]{3,8}$/i.test(color)) return color.toLowerCase();
    const backup = String(fallback || '').trim();
    return /^#[0-9a-f]{3,8}$/i.test(backup) ? backup.toLowerCase() : '#4d9dff';
  }

  function durationLabel(ms, permanent) {
    if (permanent) return 'Permanent';
    if (typeof mpFmtDur === 'function') {
      try {
        return String(mpFmtDur(ms));
      } catch (e) {}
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
      notify({
        title: 'Invalid duration',
        msg: 'Choose a duration greater than zero.',
        type: 'warn',
      });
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
        options: choices.map(choice => ({
          label: choice.label,
          desc: choice.desc || '',
          value: choice.value,
        })),
      });
    } else if (typeof mpDurationPicker === 'function') {
      // The current helper accepts a default and resolves to milliseconds.
      // It is only a fallback because it does not render duration choices.
      try {
        picked = await mpDurationPicker(defaultMs);
      } catch (e) {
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
      notify({
        title: 'Unavailable',
        msg: 'The dialog mount helper is not loaded.',
        type: 'error',
      });
      return null;
    }
    const titleId = `mp-dialog-title-${++dialogSeq}`;
    const tone =
      { primary: 'primary', danger: 'danger', success: 'success', warning: 'warning' }[opts.tone] ||
      'primary';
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
    const background = Array.from(document.body.children).filter(
      element =>
        element !== overlay &&
        !element.classList.contains('modal-overlay') &&
        !element.contains(overlay),
    );
    const inertState = background.map(element => element.inert);
    background.forEach(element => {
      element.inert = true;
    });
    document.body.classList.add('modal-open');
    if (window.innerWidth <= 820) document.body.classList.add('sb-panel-open');
    let closed = false;
    let busy = false;

    function close() {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey);
      try {
        mounted.close();
      } catch (e) {
        overlay.remove();
      }
      background.forEach((element, index) => {
        element.inert = inertState[index];
      });
      if (!document.querySelector('.modal-overlay:not(.hidden)')) {
        document.body.classList.remove('modal-open');
        document.body.classList.remove('sb-panel-open');
      }
      if (previousFocus?.isConnected) previousFocus.focus();
    }
    function onKey(event) {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(
        card.querySelectorAll(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex="0"]',
        ),
      ).filter(element => element.offsetParent !== null);
      if (!focusable.length) {
        event.preventDefault();
        card.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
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
    overlay.addEventListener('click', event => {
      if (event.target === overlay && !busy) close();
    });
    document.addEventListener('keydown', onKey);

    if (confirmBtn)
      confirmBtn.onclick = async () => {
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
      const first =
        card.querySelector('input:not([type="checkbox"]):not([type="color"]), textarea, select') ||
        closeBtn ||
        confirmBtn;
      if (first && !closed) first.focus();
    }, 60);

    return { overlay, card, close, showError, setBusy, isClosed: () => closed };
  }

  function selectField(name, label, options, selected, hint) {
    return `<div class="pv2-group">
      <label class="label" for="${esc(name)}">${esc(label)}</label>
      <select id="${esc(name)}" name="${esc(name)}" class="input select">${options
        .map(
          option =>
            `<option value="${esc(option.value)}"${String(selected) === String(option.value) ? ' selected' : ''}>${esc(option.label)}</option>`,
        )
        .join('')}</select>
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
    const value = String(action || '')
      .trim()
      .toLowerCase();
    if (['approve', 'approved', 'accept', 'accepted'].includes(value))
      return { kind: 'approve', status: 'approved', unban: true };
    if (['deny', 'denied', 'reject', 'rejected'].includes(value))
      return { kind: 'deny', status: 'denied', unban: false };
    if (['dismiss', 'dismissed', 'close', 'closed'].includes(value))
      return { kind: 'dismiss', status: 'dismissed', unban: false };
    if (['resolve', 'resolved'].includes(value))
      return { kind: 'resolve', status: 'resolved', unban: false };
    return null;
  }

  /* ============ APPEAL DECISION ============ */
  window.openAppealDecisionDialog = async function (appealIdx, action, onDone) {
    const decision = normalizeDecisionAction(action);
    if (!decision || !['approve', 'deny'].includes(decision.kind)) {
      notify({
        title: 'Unsupported decision',
        msg: 'Use approve or deny for an appeal.',
        type: 'warn',
      });
      return null;
    }
    try {
      const report = await appealAt(appealIdx);
      if (!report) return null;
      const target = String(report.reported || report.target || '').trim();
      if (!target || report.id == null) {
        notify({
          title: 'Incomplete report',
          msg: 'This record is missing its user or report ID.',
          type: 'error',
        });
        return null;
      }
      const isIp = target.startsWith('ip:');
      const approve = decision.kind === 'approve';
      const confirmed = await confirmAction({
        icon: approve ? '✓' : '✕',
        title: approve ? 'Approve appeal' : 'Deny appeal',
        message: [
          `${isIp ? 'IP address' : 'Reported user'}: ${isIp ? target.slice(3) : '@' + target}`,
          `Reporter: @${report.reporter || 'unknown'}`,
          `Reason: ${String(report.reason || '').replace(/^\[Ban appeal\]\s*/i, '')}`,
          `Submitted: ${formatWhen(report.created_at)}`,
          '',
          approve ? 'Approving also lifts the active ban.' : 'The active ban will not be changed.',
        ].join('\n'),
        confirmText: approve ? 'Approve & unban' : 'Deny appeal',
        confirmClass: approve ? 'success' : 'danger',
      });
      if (!confirmed) return null;

      const resolve = apiMethod('resolveReport');
      if (!resolve) return null;
      let resolution;
      try {
        resolution = await resolve(report.id, decision.status);
      } catch (error) {
        notify({ title: 'Decision failed', msg: errorText(error), type: 'error' });
        return null;
      }

      notify({
        title: approve ? 'Appeal approved' : 'Appeal denied',
        msg: `@${target}`,
        type: approve ? 'success' : 'warn',
      });
      return complete(onDone, resolution);
    } catch (error) {
      notify({ title: 'Appeal error', msg: errorText(error), type: 'error' });
      return null;
    }
  };

  /* ============ BAN USER ============ */
  // Promise-based chooser that actually closes the dialog when a button is
  // clicked (showDialog does not auto-close for function actions).
  function mp2Choice(opts) {
    return new Promise(resolve => {
      let handle = null;
      const buttons = (opts.options || []).map(o => ({
        label: o.label,
        class: o.class || 'secondary',
        action: () => {
          try {
            if (handle && handle.close) handle.close();
          } catch (e) {}
          resolve(o.value);
        },
      }));
      try {
        handle = window.showDialog({
          title: opts.title,
          icon: opts.icon,
          subtitle: opts.subtitle,
          bodyHtml: opts.bodyHtml,
          buttons,
        });
      } catch (e) {
        resolve(null);
      }
    });
  }

  window.openBanDialog = async function (username) {
    const onDone = arguments[1];
    try {
      const target = requireUsername(username);
      if (!target) return null;
      const me = currentUsername();
      const isSelf = !!(me && target.toLowerCase() === me.toLowerCase());
      let user;
      if (isSelf) {
        user = await loadUser(target).catch(() => null);
      } else {
        user = await validateActionTarget(target, 'ban');
      }
      if (!user) return null;

      // If the target is already banned, don't stack another ban — offer to undo
      // it or change its duration instead (the previous quick-action behaviour).
      if (!isSelf) {
        let existingBan = null;
        try {
          const getBan = apiMethod('getBan');
          if (getBan) existingBan = (await getBan(target))?.ban || null;
        } catch (e) {}
        if (existingBan) {
          const choice = await mp2Choice({
            title: 'Already banned',
            icon: '⛔',
            subtitle: '@' + target,
            bodyHtml: `<div class="api-result">@${esc(target)} is already banned${existingBan.reason ? ': ' + esc(existingBan.reason) : ''}. What do you want to do?</div>`,
            options: [
              { label: 'Unban', class: 'success', value: 'unban' },
              { label: 'Change duration', class: 'primary', value: 'modify' },
              { label: 'Cancel', class: 'secondary', value: 'cancel' },
            ],
          });
          if (choice === 'cancel' || choice == null) return null;
          if (choice === 'unban') {
            const unban = apiMethod('unbanUser');
            if (!unban) return null;
            const result = await unban(target);
            notify({ title: 'User unbanned', msg: '@' + target, type: 'success' });
            return complete(onDone, result);
          }
          // 'modify' → fall through and re-ban with a new duration (replaces the old one).
        }
      }

      if (isSelf) {
        const understood = await confirmAction({
          icon: '⚠️',
          title: 'Ban yourself?',
          subtitle: `@${target}`,
          message: [
            `This will immediately lock @${target} out of the site. You will be signed out and sent to the banned page.`,
            '',
            'What happens:',
            '• Your account cannot sign in or use the site.',
            '• Existing sessions are cut off; hooks and messages stop working.',
            '• If you are the only owner/mod, nobody can undo this from the site.',
            '',
            'This cannot be removed from the UI. You must clear it in the Neon database:',
            "UPDATE bans SET is_active = false WHERE username = '" + target + "';",
            "DELETE FROM app_sessions WHERE username = '" + target + "';",
            '',
            'Hardware/IP bans are worse: they block this device or network from every account, including new sign-ups, until deleted from ip_bans.',
            '',
            'Do you understand you will have to clear this manually in Neon?',
          ].join('\n'),
          confirmText: 'I understand',
          confirmClass: 'danger',
        });
        if (!understood) return null;
        const typed = await promptText({
          icon: '🚫',
          title: 'Confirm self-ban',
          subtitle: `@${target}`,
          label: `Type your username to confirm`,
          value: '',
          placeholder: target,
          required: true,
          hint: 'Exact username, case does not matter',
          confirmText: 'Continue',
          confirmClass: 'danger',
        });
        if (typed == null) return null;
        if (typed.trim().toLowerCase() !== target.toLowerCase()) {
          notify({
            title: 'Confirmation failed',
            msg: 'The username did not match. Self-ban cancelled.',
            type: 'warn',
          });
          return null;
        }
      }

      const duration = await pickDuration('ban', 86400000);
      if (!duration) return null;
      const reason = await promptText({
        icon: '🚫',
        title: isSelf ? 'Ban yourself' : 'Ban user',
        subtitle: `@${target}`,
        label: 'Reason (shown to the user)',
        value: isSelf ? 'Self-ban requested by owner' : 'Rule violation',
        placeholder: isSelf
          ? 'Why are you banning your own account?'
          : 'Explain why this user is being banned',
        multiline: true,
        rows: 4,
        required: true,
        confirmText: isSelf ? 'Ban myself' : 'Ban user',
        confirmClass: 'danger',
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
        ...(isSelf ? { allowSelf: true } : {}),
      });
      notify({
        title: isSelf ? 'Account banned' : 'User banned',
        msg: isSelf
          ? 'Clear bans in the Neon database to undo this.'
          : `@${target} · ${duration.label}`,
        type: 'error',
        dur: isSelf ? 6000 : undefined,
      });
      if (isSelf) {
        try {
          sessionStorage.setItem('sb26_banned_preview', target);
        } catch (e) {}
        setTimeout(() => {
          try {
            location.replace('/banned');
          } catch (e) {}
        }, 1200);
      }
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
        icon: '✓',
        title: 'Unban user',
        message: `Lift the active ban on @${target}?`,
        confirmText: 'Unban',
        confirmClass: 'success',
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
      // Already muted? Offer to undo or change the duration instead of stacking.
      let existingMute = null;
      try {
        const allMutes = apiMethod('getAllMutes');
        if (allMutes) {
          const r = await allMutes();
          const list = Array.isArray(r?.mutes) ? r.mutes : [];
          const low = target.toLowerCase();
          existingMute =
            list.find(
              m =>
                String(m.username || '').toLowerCase() === low &&
                m.is_active !== false &&
                (!m.expires_at || Number(m.expires_at) > Date.now()),
            ) || null;
        }
      } catch (e) {}
      if (existingMute) {
        const choice = await mp2Choice({
          title: 'Already muted',
          icon: '🔇',
          subtitle: '@' + target,
          bodyHtml: `<div class="api-result">@${esc(target)} is already muted${existingMute.reason ? ': ' + esc(existingMute.reason) : ''}. What do you want to do?</div>`,
          options: [
            { label: 'Unmute', class: 'success', value: 'unmute' },
            { label: 'Change duration', class: 'primary', value: 'modify' },
            { label: 'Cancel', class: 'secondary', value: 'cancel' },
          ],
        });
        if (choice === 'cancel' || choice == null) return null;
        if (choice === 'unmute') {
          const unmute = apiMethod('unmuteUser');
          if (!unmute) return null;
          const result = await unmute(target);
          notify({ title: 'User unmuted', msg: '@' + target, type: 'success' });
          return complete(onDone, result);
        }
      }
      const duration = await pickDuration('mute', 900000);
      if (!duration) return null;
      const reason = await promptText({
        icon: '🔇',
        title: 'Mute user',
        subtitle: `@${target}`,
        label: 'Reason (shown to the user)',
        value: 'Muted by moderator',
        placeholder: 'Explain why this user is being muted',
        multiline: true,
        rows: 3,
        required: true,
        confirmText: 'Mute user',
        confirmClass: 'primary',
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
        icon: '🔊',
        title: 'Unmute user',
        message: `Allow @${target} to send messages again?`,
        confirmText: 'Unmute',
        confirmClass: 'success',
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
        icon: '⚠',
        title: 'Warning category',
        subtitle: `@${target}`,
        options: [
          { label: 'Spam', desc: 'Unsolicited or repetitive content', value: 'spam', icon: '📢' },
          {
            label: 'Harassment',
            desc: 'Abusive or targeted behavior',
            value: 'harassment',
            icon: '😠',
          },
          { label: 'NSFW', desc: 'Inappropriate adult content', value: 'nsfw', icon: '🔞' },
          { label: 'Other', desc: 'Another rule violation', value: 'other', icon: '⚠' },
        ],
      });
      if (category == null) return null;
      const reason = await promptText({
        icon: '⚠',
        title: 'Warn user',
        subtitle: `@${target} · ${category}`,
        label: 'Warning message',
        value: 'Rule violation',
        placeholder: 'Describe the behavior and expected correction',
        multiline: true,
        rows: 4,
        required: true,
        confirmText: 'Send warning',
        confirmClass: 'warning',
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
      // Already frozen? Offer to unfreeze instead of re-freezing.
      let alreadyFrozen = false;
      try {
        const allFrozen = apiMethod('getAllFrozen');
        if (allFrozen) {
          const r = await allFrozen();
          const list = Array.isArray(r?.frozen) ? r.frozen : Object.values(r?.frozen || {});
          const low = target.toLowerCase();
          alreadyFrozen = list.some(f => String(f.username || f.user || '').toLowerCase() === low);
        }
      } catch (e) {}
      if (alreadyFrozen) {
        const choice = await mp2Choice({
          title: 'Already frozen',
          icon: '🧊',
          subtitle: '@' + target,
          bodyHtml: `<div class="api-result">@${esc(target)} is already frozen. Unfreeze this account?</div>`,
          options: [
            { label: 'Unfreeze', class: 'success', value: 'unfreeze' },
            { label: 'Cancel', class: 'secondary', value: 'cancel' },
          ],
        });
        if (choice === 'cancel' || choice == null) return null;
        if (choice === 'unfreeze') {
          const unfreeze = apiMethod('unfreezeUser');
          if (!unfreeze) return null;
          const result = await unfreeze(target);
          notify({ title: 'User unfrozen', msg: '@' + target, type: 'success' });
          return complete(onDone, result);
        }
      }
      const reason = await promptText({
        icon: '🧊',
        title: 'Freeze user',
        subtitle: `@${target}`,
        label: 'Reason (shown to the user)',
        value: 'Under investigation',
        placeholder: 'Explain why this account is frozen',
        multiline: true,
        rows: 3,
        required: true,
        confirmText: 'Freeze user',
        confirmClass: 'danger',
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
        icon: '☀',
        title: 'Unfreeze user',
        message: `Restore full access for @${target}?`,
        confirmText: 'Unfreeze',
        confirmClass: 'success',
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
        icon: '🐢',
        title: 'Slow mode',
        subtitle: `@${target}`,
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
          notify({
            title: 'Invalid interval',
            msg: 'Choose a slow-mode interval greater than zero.',
            type: 'warn',
          });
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
        notify({
          title: 'Not signed in',
          msg: 'Sign in again before submitting a report.',
          type: 'error',
        });
        return null;
      }
      let target = String(username == null ? '' : username).trim();
      if (!target) {
        const users = await loadUsers();
        const others = users
          .filter(user => user.username.toLowerCase() !== reporter.toLowerCase())
          .sort((a, b) => String(a.username).localeCompare(String(b.username)));
        if (!others.length) {
          notify({
            title: 'No users to report',
            msg: 'There are no other users available.',
            type: 'warn',
          });
          return null;
        }
        target = await chooseValue({
          icon: '🚩',
          title: 'Report a user',
          subtitle: 'Choose the account you want to report',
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
        icon: '🚩',
        title: 'Report user',
        subtitle: `@${target}`,
        label: 'What happened?',
        placeholder: 'Describe the behavior and include relevant context',
        multiline: true,
        rows: 5,
        required: true,
        confirmText: 'Submit report',
        confirmClass: 'danger',
        hint: 'False or abusive reports may lead to action against your own account.',
      });
      if (reason == null) return null;
      const cleanReason = reason.trim();
      if (!cleanReason) {
        notify({
          title: 'Reason required',
          msg: 'Describe why you are reporting this user.',
          type: 'warn',
        });
        return null;
      }
      const create = apiMethod('createReport');
      if (!create) return null;
      const result = await create({ reporter, reported: target, reason: cleanReason });
      notify({
        title: 'Report submitted',
        msg: `A moderator will review your report about @${target}.`,
        type: 'success',
      });
      try {
        window.SafeBeef?.appChannel?.postMessage({ type: 'report-created' });
      } catch (e) {}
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
      notify({
        title: 'Not signed in',
        msg: 'Sign in again before changing settings.',
        type: 'error',
      });
      return null;
    }
    const get = apiMethod('getSettings');
    const save = apiMethod('saveSettings');
    if (!get || !save) return null;

    const ACCENTS = [
      { value: '#4d9dff', label: 'Ocean' },
      { value: '#a78bfa', label: 'Violet' },
      { value: '#48d98b', label: 'Mint' },
      { value: '#f5b342', label: 'Amber' },
      { value: '#ff5a6e', label: 'Rose' },
      { value: '#3ddbd0', label: 'Teal' },
    ];

    try {
      const res = await get(username);
      const defaults = window.DEFAULT_SETTINGS || {};
      const current = { ...defaults, ...(window.settings || {}), ...((res && res.settings) || {}) };

      const toggleRow = (name, title, desc, checked) => `<div class="stg-row">
        <div class="stg-row-text"><strong>${esc(title)}</strong><span>${esc(desc)}</span></div>
        <label class="stg-toggle">
          <input class="stg-switch-input" type="checkbox" name="${esc(name)}"${checked ? ' checked' : ''}>
          <span class="stg-switch" aria-hidden="true"></span>
        </label>
      </div>`;

      const segmented = (
        name,
        value,
        options,
      ) => `<div class="stg-seg" data-stg-seg="${esc(name)}" role="group">
        ${options.map(option => `<button type="button" data-stg-value="${esc(option.value)}" class="${String(value) === String(option.value) ? 'active' : ''}">${esc(option.label)}</button>`).join('')}
      </div>
      <input type="hidden" name="${esc(name)}" value="${esc(value)}">`;

      const accent = safeColor(current.accent);
      const bodyHtml = `
        <div class="stg-wrap">
          <div class="stg-intro">
            <div class="stg-intro-ico">⚙️</div>
            <div class="stg-intro-text"><strong>Preferences for @${esc(username)}</strong><span>Appearance and alerts sync to your account across devices. Profile details like bio, presence and privacy live in My Profile.</span></div>
          </div>

          <div class="stg-section">
            <div class="stg-sec-head"><div class="stg-sec-ico">🎨</div><div><h4>Appearance</h4><p>Theme, accent and density.</p></div></div>
            <div class="stg-body">
              <div class="stg-grid">
                <div class="stg-field"><span class="stg-field-label">Theme</span>${segmented(
                  'mpTheme',
                  current.theme || 'dark',
                  [
                    { value: 'dark', label: 'Dark' },
                    { value: 'light', label: 'Light' },
                    { value: 'auto', label: 'System' },
                  ],
                )}</div>
                <div class="stg-field"><span class="stg-field-label">Motion</span>${segmented(
                  'mpMotion',
                  current.motion || 'auto',
                  [
                    { value: 'auto', label: 'Normal' },
                    { value: 'reduced', label: 'Reduced' },
                  ],
                )}</div>
                <div class="stg-field">
                  <span class="stg-field-label">Accent color</span>
                  <div class="stg-swatches" data-stg-swatches>
                    ${ACCENTS.map(item => `<button type="button" class="stg-swatch${accent.toLowerCase() === item.value ? ' active' : ''}" data-stg-accent="${item.value}" title="${item.label}" style="background:${item.value}" aria-label="${item.label}"></button>`).join('')}
                    <input type="color" class="stg-accent-custom" data-stg-accent-custom value="${esc(accent)}" title="Custom accent color" aria-label="Custom accent color">
                  </div>
                  <input type="hidden" name="mpAccent" value="${esc(accent)}">
                </div>
                <div class="stg-field">
                  <span class="stg-field-label">Font size</span>
                  <div class="stg-range-wrap"><input class="stg-range" type="range" name="mpFontSize" min="10" max="20" step="1" value="${esc(current.fontSize || 13)}"><output class="stg-range-val" data-stg-out="mpFontSize">${esc(current.fontSize || 13)}px</output></div>
                </div>
              </div>
              ${toggleRow('mpCompact', 'Compact layout', 'Reduce spacing across panes and cards.', current.compact === true)}
            </div>
          </div>

          <div class="stg-section">
            <div class="stg-sec-head"><div class="stg-sec-ico">🔔</div><div><h4>Sound &amp; notifications</h4><p>Controls what alerts you receive.</p></div></div>
            <div class="stg-body">
              <div class="stg-grid">
                <div class="stg-field"><span class="stg-field-label">Notification level</span>${segmented(
                  'mpNotifications',
                  current.notifications || 'all',
                  [
                    { value: 'all', label: 'All alerts' },
                    { value: 'none', label: 'Silent' },
                  ],
                )}</div>
                <div class="stg-field">
                  <span class="stg-field-label">Alert volume</span>
                  <div class="stg-range-wrap"><input class="stg-range" type="range" name="mpVolume" min="0" max="1" step="0.05" value="${esc(current.volume == null ? 1 : current.volume)}"><output class="stg-range-val" data-stg-out="mpVolume">${Math.round(Number(current.volume == null ? 1 : current.volume) * 100)}%</output></div>
                </div>
              </div>
              ${toggleRow('mpSound', 'Sound effects', 'Play a chime for new alerts.', current.sound !== false)}
              ${toggleRow('mpDesktopNotif', 'Desktop notifications', 'Show OS notifications — requires browser permission.', current.desktopNotif === true)}
              ${toggleRow('mpMessagePreview', 'Message previews', 'Include message text in notifications.', current.messagePreview !== false)}
              ${toggleRow('mpNotifMessages', 'Direct messages', 'Notify when someone messages you.', current.notifMessages !== false)}
              ${toggleRow('mpNotifHooks', 'Hook activity', 'Notify when a target is hooked or a hook event fires.', current.notifHooks !== false)}
              ${toggleRow('mpNotifWarns', 'Moderation alerts', 'Notify for warnings, bans and mutes.', current.notifWarns !== false)}
            </div>
          </div>

          <div class="stg-section">
            <div class="stg-sec-head"><div class="stg-sec-ico">💬</div><div><h4>Chat behavior</h4><p>How messages and presence behave.</p></div></div>
            <div class="stg-body">
              ${toggleRow('mpEnterToSend', 'Enter to send', 'Press Enter to send; Shift+Enter for a new line.', current.enterToSend !== false)}
              ${toggleRow('mpTypingIndicators', 'Typing indicators', 'Show and share typing activity in chats.', current.typingIndicators !== false)}
              ${toggleRow('mpReadReceipts', 'Read receipts', 'Mark conversations as read for other users.', current.readReceipts !== false)}
              ${toggleRow('mpEffects', 'Visual effects', 'Enable prank and celebration effects.', current.effects !== false)}
              ${toggleRow('mpHideFromHooks', 'Hide from hook lists', 'Do not advertise yourself as hookable.', current.hideFromHooks === true)}
            </div>
          </div>

          <div class="stg-section">
            <div class="stg-sec-head"><div class="stg-sec-ico">🔒</div><div><h4>Privacy &amp; data</h4><p>Session limits and local cleanup.</p></div></div>
            <div class="stg-body">
              <div class="stg-grid">
                <div class="stg-field"><label for="mpAutoLogoutMin">Auto-logout (minutes)</label><input id="mpAutoLogoutMin" name="mpAutoLogoutMin" class="input stg-input" type="number" min="0" max="10080" step="1" value="${esc(current.autoLogoutMin || 0)}"><div class="hint">0 keeps you signed in.</div></div>
                <div class="stg-field"><label for="mpAutoDeleteDays">Auto-delete local chats (days)</label><input id="mpAutoDeleteDays" name="mpAutoDeleteDays" class="input stg-input" type="number" min="0" max="365" step="1" value="${esc(current.autoDeleteDays || 0)}"><div class="hint">0 keeps history forever.</div></div>
              </div>
              ${toggleRow('mpDebugMode', 'Debug mode', 'Log extra diagnostics to the console.', current.debugMode === true)}
              <div class="stg-note"><span>👤</span><span>Online status, last seen, bio visibility and moderator DMs are profile settings. <button type="button" class="stg-link" data-stg-profile>Open profile settings</button></span></div>
            </div>
          </div>

          <div class="stg-foot-row">
            <button type="button" class="btn btn-secondary btn-sm" data-stg-reset>Reset to defaults</button>
            <span class="hint">Saved to your account.</span>
          </div>
        </div>
      `;

      const dlg = mountFormDialog({
        icon: '⚙️',
        title: 'Preferences',
        subtitle: `@${username}`,
        bodyHtml,
        wide: true,
        confirmText: 'Save preferences',
        tone: 'primary',
        onConfirm: async ctx => {
          const next = {
            ...current,
            theme: fieldValue(ctx.card, 'mpTheme') || 'dark',
            motion: fieldValue(ctx.card, 'mpMotion') || 'auto',
            accent: safeColor(fieldValue(ctx.card, 'mpAccent'), current.accent),
            notifications: fieldValue(ctx.card, 'mpNotifications') || 'all',
            fontSize: boundedNumber(fieldValue(ctx.card, 'mpFontSize'), 10, 20, 13),
            volume: boundedNumber(fieldValue(ctx.card, 'mpVolume'), 0, 1, 1),
            autoLogoutMin: boundedNumber(fieldValue(ctx.card, 'mpAutoLogoutMin'), 0, 10080, 0),
            autoDeleteDays: boundedNumber(fieldValue(ctx.card, 'mpAutoDeleteDays'), 0, 365, 0),
            sound: checkboxValue(ctx.card, 'mpSound', current.sound),
            desktopNotif: checkboxValue(ctx.card, 'mpDesktopNotif', current.desktopNotif),
            messagePreview: checkboxValue(ctx.card, 'mpMessagePreview', current.messagePreview),
            notifMessages: checkboxValue(ctx.card, 'mpNotifMessages', current.notifMessages),
            notifHooks: checkboxValue(ctx.card, 'mpNotifHooks', current.notifHooks),
            notifWarns: checkboxValue(ctx.card, 'mpNotifWarns', current.notifWarns),
            enterToSend: checkboxValue(ctx.card, 'mpEnterToSend', current.enterToSend),
            typingIndicators: checkboxValue(
              ctx.card,
              'mpTypingIndicators',
              current.typingIndicators,
            ),
            readReceipts: checkboxValue(ctx.card, 'mpReadReceipts', current.readReceipts),
            effects: checkboxValue(ctx.card, 'mpEffects', current.effects),
            hideFromHooks: checkboxValue(ctx.card, 'mpHideFromHooks', current.hideFromHooks),
            compact: checkboxValue(ctx.card, 'mpCompact', current.compact),
            debugMode: checkboxValue(ctx.card, 'mpDebugMode', current.debugMode),
          };
          if (
            next.desktopNotif &&
            'Notification' in window &&
            Notification.permission === 'default'
          ) {
            try {
              await Notification.requestPermission();
            } catch (e) {}
          }
          const result = await save(next, username);
          window.settings = next;
          if (window.state) window.state.settings = { ...next };
          try {
            if (typeof window.updateSettings === 'function') window.updateSettings(next, false);
            else window.applySettings?.();
          } catch (e) {}
          try {
            window.Live?.emit?.('settings');
          } catch (e) {}
          notify({
            title: 'Preferences saved',
            msg: 'Your settings were updated.',
            type: 'success',
          });
          await complete(onDone, result);
          return false;
        },
      });
      if (!dlg) return null;
      const card = dlg.card;

      function setSegmented(name, value) {
        const seg = card.querySelector(`[data-stg-seg="${name}"]`);
        const hidden = card.querySelector(`input[name="${name}"]`);
        if (hidden) hidden.value = value;
        if (seg)
          seg
            .querySelectorAll('[data-stg-value]')
            .forEach(btn => btn.classList.toggle('active', btn.dataset.stgValue === String(value)));
      }

      card.querySelectorAll('[data-stg-seg]').forEach(seg => {
        seg.querySelectorAll('[data-stg-value]').forEach(btn => {
          btn.onclick = () => setSegmented(seg.dataset.stgSeg, btn.dataset.stgValue);
        });
      });

      const accentInput = card.querySelector('input[name="mpAccent"]');
      const customAccent = card.querySelector('[data-stg-accent-custom]');
      const swatches = Array.from(card.querySelectorAll('[data-stg-accent]'));
      function setAccent(value) {
        const color = safeColor(value, '#4d9dff');
        if (accentInput) accentInput.value = color;
        if (customAccent) customAccent.value = safeColor(color).slice(0, 7);
        swatches.forEach(swatch =>
          swatch.classList.toggle(
            'active',
            swatch.dataset.stgAccent.toLowerCase() === color.toLowerCase(),
          ),
        );
      }
      swatches.forEach(swatch => {
        swatch.onclick = () => setAccent(swatch.dataset.stgAccent);
      });
      if (customAccent) customAccent.oninput = () => setAccent(customAccent.value);

      card.querySelectorAll('input[type="range"]').forEach(range => {
        const out = card.querySelector(`[data-stg-out="${range.name}"]`);
        const sync = () => {
          if (!out) return;
          out.textContent =
            range.name === 'mpVolume'
              ? `${Math.round(Number(range.value) * 100)}%`
              : `${range.value}px`;
        };
        range.addEventListener('input', sync);
      });

      const profileBtn = card.querySelector('[data-stg-profile]');
      if (profileBtn)
        profileBtn.onclick = () => {
          dlg.close();
          setTimeout(() => {
            try {
              window.openProfile?.();
            } catch (e) {}
          }, 40);
        };

      const resetBtn = card.querySelector('[data-stg-reset]');
      if (resetBtn)
        resetBtn.onclick = () => {
          const reset = { ...defaults, messagePreview: true, notifHooks: true };
          const fieldMap = {
            mpTheme: reset.theme,
            mpMotion: reset.motion,
            mpNotifications: reset.notifications,
            mpFontSize: reset.fontSize,
            mpVolume: reset.volume,
            mpAutoLogoutMin: reset.autoLogoutMin,
            mpAutoDeleteDays: reset.autoDeleteDays,
          };
          Object.entries(fieldMap).forEach(([name, value]) => {
            if (name === 'mpTheme' || name === 'mpMotion' || name === 'mpNotifications')
              setSegmented(name, value);
            else {
              const input = card.querySelector(`[name="${name}"]`);
              if (input) input.value = value;
              const out = card.querySelector(`[data-stg-out="${name}"]`);
              if (out)
                out.textContent =
                  name === 'mpVolume' ? `${Math.round(Number(value) * 100)}%` : `${value}px`;
            }
          });
          const bools = {
            mpCompact: reset.compact,
            mpSound: reset.sound,
            mpDesktopNotif: reset.desktopNotif,
            mpMessagePreview: true,
            mpNotifMessages: reset.notifMessages,
            mpNotifHooks: true,
            mpNotifWarns: reset.notifWarns,
            mpEnterToSend: reset.enterToSend,
            mpTypingIndicators: reset.typingIndicators,
            mpReadReceipts: reset.readReceipts,
            mpEffects: reset.effects,
            mpHideFromHooks: reset.hideFromHooks,
            mpDebugMode: reset.debugMode,
          };
          Object.entries(bools).forEach(([name, checked]) => {
            const input = card.querySelector(`input[type="checkbox"][name="${name}"]`);
            if (input) input.checked = !!checked;
          });
          setAccent(reset.accent);
          notify({
            title: 'Defaults restored',
            msg: 'Review the values, then save.',
            type: 'info',
          });
        };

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
        notify({
          title: 'Incomplete report',
          msg: 'This record is missing its user or report ID.',
          type: 'error',
        });
        return null;
      }
      const requested = String(action || '')
        .trim()
        .toLowerCase();
      const decision = normalizeDecisionAction(requested);
      if (decision) {
        const confirmed = await confirmAction({
          icon: '🚩',
          title: 'Resolve report',
          message: `Mark the report about @${target} as ${decision.status}?\n\nReason: ${report.reason || '—'}`,
          confirmText: decision.kind === 'dismiss' ? 'Dismiss report' : 'Resolve report',
          confirmClass: decision.kind === 'deny' ? 'danger' : 'primary',
        });
        if (!confirmed) return null;
        const resolve = apiMethod('resolveReport');
        if (!resolve) return null;
        const result = await resolve(report.id, decision.status);
        notify({
          title: 'Report resolved',
          msg: `@${target} · ${decision.status}`,
          type: 'success',
        });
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
        notify({
          title: 'Unsupported action',
          msg: 'Choose dismiss, resolve, ban, unban, mute, unmute, warn, freeze, unfreeze, or slowmode.',
          type: 'warn',
        });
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
      notify({
        title: 'Username required',
        msg: 'Choose a user whose profile you want to edit.',
        type: 'error',
      });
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
      const visibility = ['everyone', 'mods', 'nobody'].includes(user.bio_visibility)
        ? user.bio_visibility
        : 'everyone';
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
        ${selectField(
          'mpBioVisibility',
          'Who can see the bio',
          [
            { value: 'everyone', label: 'Everyone' },
            { value: 'mods', label: 'Moderators only' },
            { value: 'nobody', label: 'Nobody' },
          ],
          visibility,
        )}
        <div class="divider"></div>
        ${checkboxField('mpShowOnline', 'Show online status', user.show_online !== false, 'Let other users see when this user is online')}
        ${checkboxField('mpShowLastSeen', 'Show last seen', user.show_last_seen !== false, 'Expose the last-seen time')}
        ${checkboxField('mpAllowModDMs', 'Allow moderator DMs', user.allow_mod_dms !== false, 'Allow moderators to send direct messages')}
      `;
      const dlg = mountFormDialog({
        icon: '👤',
        title: 'Edit profile',
        subtitle: `@${target}`,
        bodyHtml,
        wide: true,
        confirmText: 'Save profile',
        tone: 'primary',
        onConfirm: async ctx => {
          const displayName = fieldValue(ctx.card, 'mpDisplayName').trim().slice(0, 24) || target;
          const avatar =
            fieldValue(ctx.card, 'mpAvatar').trim().toUpperCase().slice(0, 2) ||
            target.slice(0, 2).toUpperCase();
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
              type: 'profile-updated',
              username: target,
              patch: {
                display: displayName,
                avatar,
                color: patch.color,
                bio: patch.bio,
                pronouns: patch.pronouns,
                bioVisibility: patch.bio_visibility,
                showOnline: patch.show_online,
                showLastSeen: patch.show_last_seen,
                allowModDMs: patch.allow_mod_dms,
              },
            });
          } catch (e) {}
          try {
            window.Live?.emit?.('profile');
          } catch (e) {}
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
      try {
        return !!new URL(`http://[${ip}]/`).hostname;
      } catch (e) {
        return false;
      }
    }
    return false;
  }

  function isValidDeviceId(value) {
    return /^[a-f0-9]{16,128}$/i.test(String(value || '').trim());
  }

  window.openIpBanDialog = async function () {
    const onDone = arguments[0];
    let bans = [];
    let selfIp = '';
    let selfFp = String(window.SB_DEVICE_FP || '');
    try {
      if (typeof apiMethod('checkSelfIP') === 'function') {
        const self = await apiMethod('checkSelfIP')();
        selfIp = String((self && self.ip) || '');
        selfFp = String((self && self.fingerprint) || selfFp || '');
      }
    } catch (e) {}
    const selfFpLabel = selfFp
      ? `${selfFp.slice(0, 4)}-${selfFp.slice(4, 8)}-${selfFp.slice(8, 12)}…`
      : 'unavailable';
    const bodyHtml = `
      <div class="stg-wrap">
        <div class="stg-intro">
          <div class="stg-intro-ico">🛡</div>
          <div class="stg-intro-text">
            <strong>Network &amp; hardware bans</strong>
            <span>Network bans match every IPv4 / IPv6 address, including mobile carrier NAT. Device bans match the browser + hardware signature and follow phones and Safari devices even when the IP changes.</span>
          </div>
        </div>
        <div class="alert alert-warning" role="note" style="margin:0 13px 10px;font-size:11px;line-height:1.5">Banning your own IP or device locks you out of every account on this hardware/network. It can only be removed by editing <code>ip_bans</code> in the Neon database.</div>
        <div class="stg-section">
          <div class="stg-sec-head"><div class="stg-sec-ico">🎯</div><div><h4>New restriction</h4><p>Enforced before every authenticated request.</p></div></div>
          <div class="stg-body">
            <div class="stg-row">
              <div class="stg-row-text"><strong>Ban type</strong><span>Choose network, hardware, or both.</span></div>
              <div class="stg-seg" data-ip-mode role="group" aria-label="Ban type">
                <button type="button" data-ip-mode-btn="ip">Network</button>
                <button type="button" data-ip-mode-btn="device">Device</button>
                <button type="button" data-ip-mode-btn="both">Both</button>
              </div>
              <input type="hidden" name="mpBanMode" value="ip">
            </div>
            <div class="stg-row">
              <div class="stg-row-text"><strong>Target account <em style="font-style:normal;color:var(--color-text-muted);font-weight:400">optional</em></strong><span>Loads the last IP and device signature recorded for that user.</span></div>
              <div class="stg-row-control">
                <input name="mpTargetUser" class="input stg-input" style="width:132px" placeholder="username" autocomplete="off">
                <button type="button" class="btn btn-secondary btn-sm" data-ip-load-device>Load</button>
              </div>
            </div>
            <div class="stg-grid">
              <div class="stg-field" data-ip-field="ip">
                <label for="mpIpAddress">IP address</label>
                <input id="mpIpAddress" name="mpIpAddress" class="input" type="text" placeholder="203.0.113.10" autocomplete="off" spellcheck="false">
                <div class="hint" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                  <span>Your IP: <span class="mono">${esc(selfIp || 'unknown')}</span></span>
                  ${selfIp ? `<button type="button" class="btn btn-secondary btn-sm" data-ip-use-self>Use mine</button>` : ''}
                </div>
              </div>
              <div class="stg-field" data-ip-field="device">
                <label for="mpIpDevice">Device ID</label>
                <input id="mpIpDevice" name="mpIpDevice" class="input mono" type="text" placeholder="32-character hex signature" autocomplete="off" spellcheck="false">
                <div class="hint">This device: <span class="mono">${esc(selfFpLabel)}</span></div>
              </div>
              <div class="stg-field">
                <label for="mpIpDuration">Duration</label>
                <select id="mpIpDuration" name="mpIpDuration" class="input select">${BAN_DURATIONS.map(choice => `<option value="${esc(choice.value)}"${choice.value === '86400000' ? ' selected' : ''}>${esc(choice.label)}</option>`).join('')}</select>
                <div class="hint">Applies to every ban type.</div>
              </div>
            </div>
            <div class="stg-field" style="padding:0 13px 13px">
              <label for="mpIpReason">Reason</label>
              <textarea id="mpIpReason" name="mpIpReason" class="textarea" rows="2" maxlength="500" placeholder="Why is this target being banned?">Banned by moderator</textarea>
            </div>
          </div>
        </div>
        <div class="stg-foot-row">
          <div class="settings-section-label" style="margin:0">Active restrictions</div>
          <button type="button" class="btn btn-secondary btn-sm" data-ip-refresh>Refresh</button>
        </div>
        <div class="alert alert-danger" data-ip-list-error role="alert" style="display:none;margin:0"><span data-ip-list-error-text></span><button type="button" class="btn btn-secondary btn-sm" data-ip-retry style="margin-left:auto">Retry</button></div>
        <div data-ip-list class="card-list ipban-list"><div class="card-desc">Loading restrictions…</div></div>
      </div>
    `;
    const dlg = mountFormDialog({
      icon: '🌐',
      title: 'IP & device bans',
      subtitle: 'Network and hardware restrictions',
      bodyHtml,
      wide: true,
      confirmText: 'Apply ban',
      tone: 'danger',
      onConfirm: async ctx => {
        const mode = fieldValue(ctx.card, 'mpBanMode') || 'ip';
        const ip = fieldValue(ctx.card, 'mpIpAddress').trim();
        const fingerprint = fieldValue(ctx.card, 'mpIpDevice').trim().toLowerCase();
        const username = fieldValue(ctx.card, 'mpTargetUser').trim().replace(/^@/, '');
        const reason = fieldValue(ctx.card, 'mpIpReason').trim();
        if ((mode === 'ip' || mode === 'both') && ip && !isValidIp(ip)) {
          ctx.showError('Enter a valid IPv4 or IPv6 address.');
          return true;
        }
        if ((mode === 'ip' || mode === 'both') && !ip && !username) {
          ctx.showError('Enter an IP address or choose a target account.');
          return true;
        }
        if (fingerprint && !isValidDeviceId(fingerprint)) {
          ctx.showError(
            'Device IDs are 16–128 hex characters. Use “Load” to pull a user’s device signature.',
          );
          return true;
        }
        if ((mode === 'device' || mode === 'both') && !fingerprint && !username) {
          ctx.showError('Enter a device ID or choose a target account.');
          return true;
        }
        if (!reason) {
          ctx.showError('Enter a reason for the ban.');
          return true;
        }
        const duration = normalizeDuration(fieldValue(ctx.card, 'mpIpDuration'), true);
        if (!duration) return true;
        const me = currentUsername();
        const ipActive = mode === 'ip' || mode === 'both';
        const deviceActive = mode === 'device' || mode === 'both';
        const selfIpMatch = !!(ipActive && ip && selfIp && ip === selfIp);
        const selfFpMatch = !!(
          deviceActive &&
          fingerprint &&
          selfFp &&
          fingerprint === selfFp.toLowerCase()
        );
        const selfUserMatch = !!(username && me && username.toLowerCase() === me.toLowerCase());
        const isSelf = selfIpMatch || selfFpMatch || selfUserMatch;
        if (isSelf) {
          const what =
            selfFpMatch && !selfIpMatch
              ? 'this device'
              : selfIpMatch && !selfFpMatch
                ? 'this IP address'
                : 'this device and network';
          const understood = await confirmAction({
            icon: '⚠️',
            title: 'Ban your own device?',
            subtitle: `@${me || 'you'}`,
            message: [
              `This bans ${what} immediately.`,
              '',
              'What happens:',
              '• Every account using this IP / hardware signature is blocked before requests reach the app.',
              '• You will lose access even after signing out or creating a new account.',
              '• If you are the only owner/mod, nobody can lift it from the site.',
              '',
              'This cannot be removed from the UI. You must clear it in the Neon database:',
              "UPDATE ip_bans SET is_active = false WHERE ip = '" + (ip || '…') + "';",
              "DELETE FROM ip_bans WHERE fingerprint = '" + (fingerprint || '…') + "';",
              '',
              'Do you understand you will have to clear this manually in Neon?',
            ].join('\n'),
            confirmText: 'I understand',
            confirmClass: 'danger',
          });
          if (!understood) return true;
          const typed = await promptText({
            icon: '🌐',
            title: 'Confirm self IP ban',
            subtitle: what,
            label: 'Type your username to confirm',
            value: '',
            placeholder: me || 'username',
            required: true,
            hint: 'Exact username, case does not matter',
            confirmText: 'Continue',
            confirmClass: 'danger',
          });
          if (typed == null) return true;
          if (!me || typed.trim().toLowerCase() !== me.toLowerCase()) {
            ctx.showError('The username did not match. Ban cancelled.');
            return true;
          }
        }
        const ban = apiMethod('ipBan');
        if (!ban) {
          ctx.showError('API.ipBan is not available.');
          return true;
        }
        const result = await ban({
          mode,
          ip: mode === 'device' ? '' : ip,
          fingerprint: mode === 'ip' ? '' : fingerprint,
          username: username || '',
          reason,
          durationKey: duration.isPermanent ? null : duration.ms,
          isPermanent: duration.isPermanent,
          ...(isSelf ? { allowSelf: true } : {}),
        });
        const target =
          mode === 'device'
            ? `device ${fingerprint.slice(0, 8)}…`
            : mode === 'both'
              ? `${ip} + device`
              : ip;
        const acctNote =
          result && result.accountBan
            ? ` · @${result.accountBan.username} account also banned`
            : '';
        notify({
          title: 'Ban applied',
          msg: isSelf
            ? 'Clear ip_bans in the Neon database to undo this.'
            : `${target} · ${duration.label}${acctNote}`,
          type: 'error',
          dur: isSelf ? 6000 : undefined,
        });
        if (isSelf) {
          try {
            sessionStorage.setItem('sb26_banned_preview', me || '');
          } catch (e) {}
          setTimeout(() => {
            try {
              location.replace('/banned');
            } catch (e) {}
          }, 1200);
          await complete(onDone, result);
          return false;
        }
        const ipInput = ctx.card.querySelector('[name="mpIpAddress"]');
        const fpInput = ctx.card.querySelector('[name="mpIpDevice"]');
        if (ipInput) ipInput.value = '';
        if (fpInput) fpInput.value = '';
        await loadList();
        await complete(onDone, result);
        return true;
      },
    });
    if (!dlg) return null;

    const card = dlg.card;
    const modeInput = card.querySelector('[name="mpBanMode"]');
    const modeBtns = Array.from(card.querySelectorAll('[data-ip-mode-btn]'));

    function syncFields() {
      const mode = modeInput ? modeInput.value : 'ip';
      modeBtns.forEach(btn => btn.classList.toggle('active', btn.dataset.ipModeBtn === mode));
      card.querySelectorAll('[data-ip-field]').forEach(field => {
        const kind = field.dataset.ipField;
        field.style.display = kind === mode || mode === 'both' ? '' : 'none';
      });
    }
    modeBtns.forEach(btn => {
      btn.onclick = () => {
        if (modeInput) modeInput.value = btn.dataset.ipModeBtn;
        syncFields();
      };
    });
    syncFields();

    // Prefill with the exact values the server sees for this client so a
    // standalone Network or Device ban matches on the first try (the common
    // failure was a hand-typed/rotated IP that never equalled x-real-ip).
    const selfIpInput = card.querySelector('[name="mpIpAddress"]');
    if (selfIpInput && !selfIpInput.value && selfIp) selfIpInput.value = selfIp;
    const selfFpInput = card.querySelector('[name="mpIpDevice"]');
    if (selfFpInput && !selfFpInput.value && selfFp) selfFpInput.value = selfFp;

    const useSelfBtn = card.querySelector('[data-ip-use-self]');
    if (useSelfBtn)
      useSelfBtn.onclick = () => {
        const input = card.querySelector('[name="mpIpAddress"]');
        if (input) {
          input.value = selfIp;
          input.focus();
        }
      };

    const loadDeviceBtn = card.querySelector('[data-ip-load-device]');
    if (loadDeviceBtn)
      loadDeviceBtn.onclick = async () => {
        const username = fieldValue(card, 'mpTargetUser').trim().replace(/^@/, '');
        if (!username) {
          notify({
            title: 'Target required',
            msg: 'Type a username to load their device.',
            type: 'warn',
          });
          return;
        }
        const lookup = apiMethod('getUserDevice');
        if (!lookup) return;
        loadDeviceBtn.disabled = true;
        const original = loadDeviceBtn.textContent;
        loadDeviceBtn.textContent = 'Loading…';
        try {
          const res = await lookup(username);
          const device = res && res.device;
          if (!device || (!device.last_ip && !device.last_fingerprint)) {
            notify({
              title: 'No device yet',
              msg: `@${username} has not signed in since device tracking started.`,
              type: 'warn',
            });
            return;
          }
          if (device.last_ip) {
            const ipInput = card.querySelector('[name="mpIpAddress"]');
            if (ipInput) ipInput.value = device.last_ip;
          }
          if (device.last_fingerprint) {
            const fpInput = card.querySelector('[name="mpIpDevice"]');
            if (fpInput) fpInput.value = device.last_fingerprint;
          }
          if (modeInput && device.last_ip && device.last_fingerprint) modeInput.value = 'both';
          else if (modeInput && device.last_fingerprint && !device.last_ip)
            modeInput.value = 'device';
          syncFields();
          notify({
            title: 'Device loaded',
            msg: `@${username} · ${device.last_fingerprint ? device.last_fingerprint.slice(0, 12) + '…' : device.last_ip}`,
            type: 'success',
          });
        } catch (error) {
          notify({ title: 'Device lookup failed', msg: errorText(error), type: 'error' });
        } finally {
          loadDeviceBtn.disabled = false;
          loadDeviceBtn.textContent = original;
        }
      };

    const listNode = card.querySelector('[data-ip-list]');
    const listError = card.querySelector('[data-ip-list-error]');
    const listErrorText = card.querySelector('[data-ip-list-error-text]');
    const retryBtn = card.querySelector('[data-ip-retry]');
    const refreshBtn = card.querySelector('[data-ip-refresh]');

    function showListError(message) {
      if (!listError) return;
      if (listErrorText) listErrorText.textContent = message;
      listError.style.display = '';
    }

    function scopeMeta(ban) {
      const hasIp = !!(ban.ip && isValidIp(ban.ip));
      const hasFp = !!ban.fingerprint;
      if (hasIp && hasFp) return { key: 'both', label: 'Network + device' };
      if (hasFp) return { key: 'device', label: 'Device' };
      return { key: 'network', label: 'Network' };
    }

    function fpShort(fp) {
      const value = String(fp || '');
      return value.length > 16 ? `${value.slice(0, 10)}…${value.slice(-4)}` : value;
    }

    function renderList() {
      if (!listNode) return;
      if (!bans.length) {
        listNode.innerHTML = `<div class="ipban-empty"><span class="ipban-empty-ico">🛡</span><div><strong>No active restrictions</strong><span>Network and device bans will appear here.</span></div></div>`;
        return;
      }
      listNode.innerHTML = bans
        .map((ban, index) => {
          const permanent = ban.is_permanent === true;
          const scope = scopeMeta(ban);
          const icon = scope.key === 'device' ? '📱' : scope.key === 'both' ? '🛡' : '🌐';
          const target = scope.key === 'device' ? fpShort(ban.fingerprint) : ban.ip;
          const copyBtn = ban.fingerprint
            ? `<button type="button" class="ipban-copy" data-ip-copy="${index}" title="Copy device ID" aria-label="Copy device ID">⧉</button>`
            : '';
          const deviceLine =
            scope.key === 'both' && ban.fingerprint
              ? `<div class="card-meta">Device ${esc(fpShort(ban.fingerprint))}</div>`
              : '';
          return `<div class="card card-body ipban-card is-${scope.key}" data-ip-row="${index}">
          <div class="ipban-main">
            <div class="ipban-title-row">
              <span class="ipban-target" title="${esc(ban.fingerprint || ban.ip || '')}">${esc(target || '—')}</span>
              <span class="ipban-id is-${scope.key}">${icon} ${scope.label}</span>
              ${copyBtn}
            </div>
            <div class="card-desc">${esc(ban.reason || '—')}</div>
            ${deviceLine}
            <div class="card-meta">By @${esc(ban.banned_by || 'system')} · ${esc(formatWhen(ban.created_at))} · ${permanent ? 'Permanent' : `Expires ${esc(formatWhen(ban.expires_at))}`}</div>
          </div>
          <div class="ipban-actions">
            <span class="badge badge-danger">Active</span>
            <button type="button" class="btn btn-secondary btn-sm" data-ip-unban-index="${index}">Unban</button>
          </div>
        </div>`;
        })
        .join('');
      listNode.querySelectorAll('[data-ip-copy]').forEach(button => {
        button.onclick = async () => {
          const ban = bans[Number(button.dataset.ipCopy)];
          if (!ban || !ban.fingerprint) return;
          try {
            await navigator.clipboard.writeText(ban.fingerprint);
            button.textContent = '✓';
            setTimeout(() => {
              button.textContent = '⧉';
            }, 1200);
          } catch (e) {
            notify({ title: 'Copy failed', msg: 'Clipboard is unavailable.', type: 'error' });
          }
        };
      });
      listNode.querySelectorAll('[data-ip-unban-index]').forEach(button => {
        button.onclick = async () => {
          const ban = bans[Number(button.dataset.ipUnbanIndex)];
          if (!ban) return;
          const scope = scopeMeta(ban);
          const target =
            scope.key === 'device' ? `device ${String(ban.fingerprint).slice(0, 10)}…` : ban.ip;
          const confirmed = await confirmAction({
            icon: '🌐',
            title: 'Lift ban',
            message: `Remove the ${scope.label.toLowerCase()} ban on ${target}?`,
            confirmText: 'Unban',
            confirmClass: 'success',
          });
          if (!confirmed) return;
          button.disabled = true;
          try {
            const unban = apiMethod('ipUnban');
            if (!unban) {
              button.disabled = false;
              return;
            }
            const result = await unban({
              id: ban.id,
              ip: ban.ip || undefined,
              fingerprint: ban.fingerprint || undefined,
            });
            notify({ title: 'Ban lifted', msg: target, type: 'success' });
            await loadList();
            await complete(onDone, result);
          } catch (error) {
            button.disabled = false;
            showListError(errorText(error));
            notify({ title: 'Unban failed', msg: errorText(error), type: 'error' });
          }
        };
      });
    }

    async function loadList(attempt = 0) {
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
        if (attempt === 0) {
          await new Promise(resolve => setTimeout(resolve, 700));
          if (!dlg.isClosed()) return loadList(1);
          return;
        }
        showListError(errorText(error));
        if (listNode)
          listNode.innerHTML =
            '<div class="card-desc">The ban list could not be loaded. You can still submit a new ban.</div>';
      }
    }

    if (retryBtn)
      retryBtn.onclick = () => {
        if (listError) listError.style.display = 'none';
        if (listNode) listNode.innerHTML = '<div class="card-desc">Loading restrictions…</div>';
        loadList();
      };
    if (refreshBtn)
      refreshBtn.onclick = () => {
        refreshBtn.disabled = true;
        loadList().finally(() => {
          refreshBtn.disabled = false;
        });
      };

    loadList();
    return dlg;
  };

  /* ============ MAINTENANCE ============ */
  const MAINTENANCE_DURATIONS = [
    { value: '900000', label: '15 minutes' },
    { value: '1800000', label: '30 minutes' },
    { value: '3600000', label: '1 hour' },
    { value: '7200000', label: '2 hours' },
    { value: '21600000', label: '6 hours' },
    { value: '86400000', label: '24 hours' },
    { value: 'manual', label: 'Until I disable it' },
  ];

  window.openMaintenanceDialog = async function () {
    const onDone = arguments[0];
    let state = { enabled: false };
    try {
      const get = apiMethod('getMaintenanceState');
      if (get) {
        const res = await get();
        state = (res && res.state) || state;
      }
    } catch (e) {}
    const enabled = !!state.enabled;
    const bodyHtml = `
      <div class="alert alert-${enabled ? 'danger' : 'success'}" style="margin-top:0">
        <span class="alert-icon" aria-hidden="true">${enabled ? '🛠' : '✓'}</span>
        <div>${
          enabled
            ? `Maintenance is <strong>active</strong>${state.enabled_by ? ` — enabled by @${esc(state.enabled_by)}` : ''}. Non-moderators are redirected to the maintenance page.`
            : 'The site is <strong>live</strong>. Enabling maintenance redirects non-moderators to the maintenance page.'
        }</div>
      </div>
      <div class="pv2-group">
        <label class="label" for="mpMaintMessage">Message shown to users</label>
        <textarea id="mpMaintMessage" name="mpMaintMessage" class="textarea" rows="3" maxlength="1000" placeholder="SafeBeef is under maintenance. We'll be back soon.">${esc(state.message || "SafeBeef is under maintenance. We'll be back soon.")}</textarea>
      </div>
      ${selectField('mpMaintDuration', 'Auto-return', MAINTENANCE_DURATIONS, '3600000', 'Choose “Until I disable it” for manual control.')}
      ${enabled && state.until ? `<div class="hint">Currently scheduled to end ${esc(formatWhen(state.until))}.</div>` : ''}`;
    const dlg = mountFormDialog({
      icon: '🛠',
      title: 'Maintenance mode',
      subtitle: enabled ? 'Currently active' : 'Site is live',
      bodyHtml,
      confirmText: enabled ? 'Disable maintenance' : 'Enable maintenance',
      tone: enabled ? 'success' : 'danger',
      onConfirm: async ctx => {
        const set = apiMethod('setMaintenanceState');
        if (!set) {
          ctx.showError('API.setMaintenanceState is not available.');
          return true;
        }
        const next = !enabled;
        const message = fieldValue(ctx.card, 'mpMaintMessage').trim().slice(0, 1000);
        const duration = fieldValue(ctx.card, 'mpMaintDuration');
        const until = next && duration !== 'manual' ? Date.now() + Number(duration) : null;
        const result = await set({ enabled: next, message: next ? message || null : null, until });
        notify({
          title: next ? 'Maintenance enabled' : 'Maintenance disabled',
          msg: next
            ? until
              ? `Auto-return ${formatWhen(until)}`
              : 'Manual return — disable when ready'
            : 'Site is live again',
          type: next ? 'warn' : 'success',
        });
        await complete(onDone, result);
        return false;
      },
    });
    return dlg;
  };

  /* ============ MODULE CONFIG ============ */
  window.openModuleConfigDialog = async function (moduleId) {
    const id = String(moduleId == null ? '' : moduleId).trim() || 'unknown module';
    const message = `Module configuration for "${id}" is unavailable. This client does not provide API.getModuleConfig or API.saveModuleConfig, and the server has no module-configuration routes. No changes were made.`;
    if (typeof window.sbAlert === 'function') {
      try {
        await window.sbAlert({
          icon: '⚙',
          title: 'Module configuration unavailable',
          message,
          confirmText: 'Close',
        });
      } catch (error) {
        notify({
          title: 'Module configuration unavailable',
          msg: `${message} ${errorText(error)}`,
          type: 'error',
        });
      }
    } else {
      notify({ title: 'Module configuration unavailable', msg: message, type: 'error' });
    }
    return null;
  };

  // The main app calls window.openSettings(), while the moderation panel uses
  // openSettingsDialog(). Keep both entry points on the same implementation.
  if (typeof window.openSettings !== 'function') {
    window.openSettings = function () {
      return window.openSettingsDialog();
    };
  }
})();
