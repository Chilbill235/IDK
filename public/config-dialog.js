/* config-dialog.js — SafeBeef v84 — Module config dialog with new design system */
(function () {
  'use strict';
  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&','<':'<','>':'>','"':'"',"'":''}[c]));

  function showModuleConfig(module, target, onConfirm) {
    if (!module || typeof onConfirm !== 'function') return;

    if (!target) {
      target = { username: 'self', display: 'You', avatar: '?', color: '#4d9dff' };
    }

    const cfg = (window.ModuleConfig && window.ModuleConfig.get(module.id)) || { options: [] };
    if (!cfg.options || cfg.options.length === 0) { onConfirm({}); return; }

    const isSelf = target.username === 'self';
    const isMedia = module.id.startsWith('media-') || module.id === 'fake-camera' || module.id === 'fake-mic';

    const fieldsHtml = cfg.options.map(opt => {
      const id = 'cfg_' + opt.id;
      let field = '';
      if (opt.type === 'text') {
        field = `<input type="text" id="${id}" data-opt="${opt.id}" value="${esc(opt.default || '')}" class="input" placeholder="${esc(opt.label || '')}" autocomplete="off">`;
      } else if (opt.type === 'select') {
        const opts = (opt.options || []).map((o, i) =>
          `<option value="${esc(o)}"${i === (opt.default || 0) ? ' selected' : ''}>${esc(o)}</option>`
        ).join('');
        field = `<select id="${id}" data-opt="${opt.id}" class="input select">${opts}</select>`;
      } else if (opt.type === 'checkbox') {
        field = `<label class="checkbox">
          <input type="checkbox" id="${id}" data-opt="${opt.id}"${opt.default ? ' checked' : ''}>
          <span class="checkbox-box"></span>
          <span class="checkbox-label">${esc(opt.label || '')}</span>
        </label>`;
      } else if (opt.type === 'number') {
        field = `<input type="number" id="${id}" data-opt="${opt.id}" value="${esc(opt.default || 0)}" class="input" min="${opt.min || 0}" max="${opt.max || 999}" autocomplete="off">`;
      }
      return `<div class="cfg-field">
        ${opt.type !== 'checkbox' ? `<label class="label" for="${id}">${esc(opt.label || opt.id)}</label>` : ''}
        ${field}
      </div>`;
    }).join('');

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal ${isMedia ? 'modal-fullscreen' : ''}" role="dialog" aria-modal="true" aria-labelledby="cfgTitle">
        <div class="modal-header">
          <div class="modal-icon">${module.ico || '⚙'}</div>
          <div>
            <h3 class="modal-title" id="cfgTitle">${esc(module.name || module.id)}</h3>
            <div class="modal-subtitle">
              ${isSelf
                ? '<span style="color:var(--color-brand)">▶ Running locally on your screen</span>'
                : `Target: <strong>@${esc(target.username)}</strong>${target.display && target.display !== target.username ? ' — ' + esc(target.display) : ''}`}
            </div>
          </div>
          <button class="modal-close" type="button" aria-label="Close">×</button>
        </div>
        <div class="modal-body">
          ${isMedia ? `
            <div style="display:flex;align-items:center;gap:var(--space-2);padding:var(--space-2) var(--space-3);background:var(--color-brand-bg);border:1px solid var(--color-brand-border);border-radius:var(--radius-lg);margin-bottom:var(--space-3);font-size:var(--font-size-sm);color:var(--color-brand)">
              <span style="width:8px;height:8px;border-radius:50%;background:var(--color-brand);animation:promptPulse 1.5s ease-in-out infinite"></span>
              <span>Auto-capture enabled — device will activate automatically</span>
              <style>@keyframes promptPulse{0%,100%{opacity:1}50%{opacity:0.5}}</style>
            </div>`
            : `<div style="padding:var(--space-3);background:${isSelf ? 'var(--color-success-bg)' : 'var(--color-warning-bg)'};border:1px solid ${isSelf ? 'var(--color-success-border)' : 'var(--color-warning-border)'};border-radius:var(--radius-lg);font-size:var(--font-size-sm);color:${isSelf ? 'var(--color-success)' : 'var(--color-warning)'}">
                ${isSelf ? '▶ Will run on your screen' : `⚠ Will fire on <strong>@${esc(target.username)}</strong>'s screen`}
              </div>`}
          <div class="cfg-fields" style="display:flex;flex-direction:column;gap:var(--space-4)">${fieldsHtml}</div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" type="button" id="cfgCancel">Cancel</button>
          <button class="btn btn-primary" type="button" id="cfgFire">
            <span>${isSelf ? '▶ Run' : (isMedia ? '📷 Capture & Send' : '🎯 Fire')}</span>
          </button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const close = () => { document.removeEventListener('keydown', onEsc); overlay.remove(); };
    function onEsc(ev) { if (ev.key === 'Escape') close(); }
    overlay.querySelector('.modal-close').onclick = close;
    overlay.querySelector('#cfgCancel').onclick = close;
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    document.addEventListener('keydown', onEsc);

    overlay.querySelector('#cfgFire').onclick = () => {
      const values = {};
      cfg.options.forEach(opt => {
        const el = overlay.querySelector(`[data-opt="${opt.id}"]`);
        if (!el) return;
        if (opt.type === 'checkbox') values[opt.id] = el.checked;
        else if (opt.type === 'number') values[opt.id] = Number(el.value) || 0;
        else values[opt.id] = el.value;
      });
      close();
      onConfirm(values);
    };

    const first = overlay.querySelector('.input');
    if (first) setTimeout(() => first.focus(), 80);
  }

  window.showModuleConfig = showModuleConfig;
})();