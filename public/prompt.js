/* SafeBeef v84 — Custom prompt/confirm/alert/choose modals using new design system */
'use strict';
(function () {
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  }

  function mount(opts) {
    return new Promise(resolve => {
      const overlay = document.createElement('div');
      overlay.className = 'modal-overlay';
      const buttons = opts.buttons || [
        {
          label: opts.confirmText || 'Confirm',
          class: opts.confirmClass || 'primary',
          action: 'confirm',
        },
        ...(opts.showCancel !== false
          ? [{ label: opts.cancelText || 'Cancel', class: 'secondary', action: 'cancel' }]
          : []),
      ];

      overlay.innerHTML = `
        <div class="modal" role="dialog" aria-modal="true" aria-labelledby="sbPromptTitle">
          <div class="modal-header">
            <div class="modal-icon">${opts.icon || '💬'}</div>
            <div>
              <h3 class="modal-title" id="sbPromptTitle">${escapeHtml(opts.title || 'Confirm')}</h3>
              ${opts.subtitle ? `<div class="modal-subtitle">${escapeHtml(opts.subtitle)}</div>` : ''}
            </div>
            <button class="modal-close" type="button" aria-label="Close">×</button>
          </div>
          <div class="modal-body">${opts.bodyHtml || ''}</div>
          <div class="modal-footer">
            ${buttons.map((b, i) => `<button type="button" class="btn btn-${b.class || 'secondary'}" data-prompt-btn="${i}">${escapeHtml(b.label)}</button>`).join('')}
          </div>
        </div>`;

      document.body.appendChild(overlay);

      const close = result => {
        overlay.remove();
        resolve(result);
      };

      overlay.querySelector('.modal-close').onclick = () => close(null);
      overlay.addEventListener('click', e => {
        if (e.target === overlay) close(null);
      });

      buttons.forEach((b, i) => {
        const btn = overlay.querySelector(`[data-prompt-btn="${i}"]`);
        if (!btn) return;
        btn.onclick = async () => {
          if (b.action === 'cancel') {
            close(null);
            return;
          }
          if (b.action === 'confirm') {
            if (typeof opts.onConfirm === 'function') {
              const r = await opts.onConfirm(overlay.querySelector('.modal'), close);
              if (r === false) return;
              close(r === true ? true : r == null ? true : r);
            } else {
              close(true);
            }
            return;
          }
          if (typeof b.action === 'function') {
            b.action(overlay.querySelector('.modal'), close);
          }
        };
      });

      const escHandler = e => {
        if (e.key === 'Escape') {
          document.removeEventListener('keydown', escHandler);
          close(null);
        }
      };
      document.addEventListener('keydown', escHandler);

      if (typeof opts.onMount === 'function') {
        try {
          opts.onMount(overlay.querySelector('.modal'), close);
        } catch (e) {
          console.warn('[prompt]', e);
        }
      }

      setTimeout(() => {
        const inp = overlay.querySelector('#sbPromptInput, .input:not(textarea), textarea');
        if (inp) {
          inp.focus();
          if (inp.select) inp.select();
        }
      }, 80);
    });
  }

  window.sbAlert = function (opts) {
    if (typeof opts === 'string') opts = { title: 'Notice', message: opts };
    return mount({
      icon: opts.icon || 'ℹ️',
      title: opts.title || 'Notice',
      subtitle: opts.subtitle,
      bodyHtml: `<div style="font-size:13px;color:var(--color-text-secondary);line-height:1.65;white-space:pre-wrap">${escapeHtml(opts.message || '')}</div>`,
      confirmText: opts.confirmText || 'Got it',
      confirmClass: opts.confirmClass || 'primary',
      showCancel: false,
    });
  };

  window.sbConfirm = function (opts) {
    if (typeof opts === 'string') opts = { title: 'Confirm', message: opts };
    return mount({
      icon: opts.icon || '❓',
      title: opts.title || 'Confirm',
      subtitle: opts.subtitle,
      bodyHtml: `<div style="font-size:13px;color:var(--color-text-secondary);line-height:1.65;white-space:pre-wrap">${escapeHtml(opts.message || '')}</div>`,
      confirmText: opts.confirmText || 'Confirm',
      cancelText: opts.cancelText || 'Cancel',
      confirmClass: opts.confirmClass || 'danger',
    });
  };

  window.sbPrompt = function (opts) {
    if (typeof opts === 'string') opts = { title: 'Input', label: opts, value: '' };
    const inputId = 'sbPromptInput' + Math.random().toString(36).slice(2, 8);
    return mount({
      icon: opts.icon || '✍️',
      title: opts.title || 'Input',
      subtitle: opts.subtitle,
      bodyHtml: `
        <div style="display:flex;flex-direction:column;gap:8px">
          ${opts.label ? `<label class="label" for="${inputId}">${escapeHtml(opts.label)}</label>` : ''}
          ${
            opts.multiline
              ? `<textarea id="${inputId}" class="textarea" placeholder="${escapeHtml(opts.placeholder || '')}" rows="${opts.rows || 4}">${escapeHtml(opts.value || '')}</textarea>`
              : `<input id="${inputId}" class="input" type="${escapeHtml(opts.type || 'text')}" value="${escapeHtml(opts.value || '')}" placeholder="${escapeHtml(opts.placeholder || '')}">`
          }
          ${opts.hint ? `<div class="hint">${escapeHtml(opts.hint)}</div>` : ''}
        </div>`,
      confirmText: opts.confirmText || 'OK',
      cancelText: opts.cancelText || 'Cancel',
      confirmClass: opts.confirmClass || 'primary',
      onMount: ov => {
        const el = ov.querySelector('#' + inputId);
        if (el && opts.type !== 'date')
          el.addEventListener('keydown', e => {
            if (e.key === 'Enter' && !opts.multiline && !e.shiftKey) {
              e.preventDefault();
              ov.querySelector('[data-prompt-btn="0"]').click();
            }
          });
      },
      onConfirm: ov => {
        const el = ov.querySelector('#' + inputId);
        const val = el ? el.value : '';
        if (opts.required && !val.trim()) {
          if (el) {
            el.style.borderColor = 'var(--color-danger)';
            el.focus();
          }
          return false;
        }
        return val;
      },
    });
  };

  window.sbChoose = function (opts) {
    const options = opts.options || [];
    const buttonsHtml = options
      .map(
        (o, i) => `
      <button type="button" class="list-item" data-idx="${i}" style="background:transparent;border:none;padding:var(--space-3) var(--space-4);cursor:pointer;text-align:left">
        <span class="list-item-icon" style="font-size:var(--font-size-lg)">${o.icon || '•'}</span>
        <div class="list-item-content">
          <div class="list-item-title">${escapeHtml(o.label)}</div>
          ${o.desc ? `<div class="list-item-subtitle">${escapeHtml(o.desc)}</div>` : ''}
        </div>
      </button>`,
      )
      .join('');
    return mount({
      icon: opts.icon || '📋',
      title: opts.title || 'Choose one',
      subtitle: opts.subtitle,
      bodyHtml: `<div class="list" style="max-height:40vh;overflow-y:auto">${buttonsHtml}</div>`,
      showCancel: true,
      cancelText: opts.cancelText || 'Cancel',
      confirmText: opts.confirmText || 'Select',
      confirmClass: opts.confirmClass || 'primary',
      onMount: (ov, close) => {
        ov.querySelectorAll('[data-idx]').forEach(btn => {
          btn.onclick = () => {
            const picked = options[parseInt(btn.dataset.idx, 10)];
            close(picked ? picked.value : null);
          };
        });
        const confirmBtn = ov.querySelector('[data-prompt-btn="0"]');
        if (confirmBtn) confirmBtn.style.display = 'none';
      },
    });
  };
})();
