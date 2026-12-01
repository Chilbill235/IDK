/* SafeBeef v84 — command palette */
'use strict';
(function () {
  const esc = value =>
    String(value == null ? '' : value).replace(
      /[&<>"']/g,
      char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
    );
  let activeOverlay = null;

  function buildActions() {
    const items = [];
    const privileged = !!window.AM_PRIVILEGED;
    items.push(
      {
        id: 'profile',
        group: 'Account',
        icon: '👤',
        title: 'My profile',
        desc: 'Avatar, bio, presence & privacy',
        run: () => window.openProfile?.(),
      },
      {
        id: 'settings',
        group: 'Account',
        icon: '⚙️',
        title: 'Preferences',
        desc: 'Appearance, alerts & behavior',
        run: () => window.openSettings?.(),
      },
      {
        id: 'stats',
        group: 'Account',
        icon: '📊',
        title: 'Your stats',
        desc: 'Activity & account insights',
        run: () => window.openStats?.(),
      },
      {
        id: 'messages',
        group: 'Workspace',
        icon: '💬',
        title: 'Messages',
        desc: 'Open your conversations',
        run: () => window.App?.openChat?.(),
      },
      {
        id: 'console',
        group: 'Workspace',
        icon: '⌨️',
        title: 'Console',
        desc: 'Focus the command console',
        run: () => {
          const input = document.getElementById('consoleIn');
          if (input) {
            input.focus();
            input.scrollIntoView({ block: 'center' });
          }
        },
      },
      {
        id: 'report',
        group: 'Workspace',
        icon: '🚩',
        title: 'Report a user',
        desc: 'Flag abusive behavior',
        run: () => window.App?.openReportDialog?.(),
      },
      {
        id: 'push',
        group: 'Workspace',
        icon: '🔔',
        title: 'Test notification',
        desc: 'Check push delivery',
        run: () => window.App?.testPush?.(),
      },
      {
        id: 'theme',
        group: 'Quick actions',
        icon: '🌗',
        title: 'Toggle theme',
        desc: 'Switch between dark and light',
        run: () => {
          const current = (window.settings && window.settings.theme) || 'dark';
          const next = current === 'light' ? 'dark' : 'light';
          window.updateSettings?.({ theme: next });
        },
      },
      {
        id: 'compact',
        group: 'Quick actions',
        icon: '📐',
        title: 'Toggle compact layout',
        desc: 'Reduce spacing across the interface',
        run: () => {
          const next = !(window.settings && window.settings.compact);
          window.updateSettings?.({ compact: next });
        },
      },
      {
        id: 'help',
        group: 'Quick actions',
        icon: '❓',
        title: 'Help & docs',
        desc: 'Open the help page',
        run: () => {
          window.location.href = '/help';
        },
      },
    );
    if (privileged)
      items.push({
        id: 'mod',
        group: 'Workspace',
        icon: '🛡',
        title: 'Moderation panel',
        desc: 'Users, reports & restrictions',
        run: () => window.openModPanel?.(),
      });

    const people = Array.isArray(window.state?.zombies) ? window.state.zombies : [];
    people
      .filter(z => !z.isMe)
      .slice(0, 20)
      .forEach(person => {
        const target = person.username;
        if (!target) return;
        items.push({
          id: 'msg:' + target,
          group: 'People',
          icon: '💬',
          title: `Message @${target}`,
          desc: person.display || 'Open conversation',
          keywords: target,
          run: () => window.App?.chatWith?.(target),
        });
      });

    (window.MODULE_REGISTRY || []).forEach(mod => {
      items.push({
        id: 'module:' + mod.id,
        group: 'Modules',
        icon: mod.ico || '🧩',
        title: mod.name,
        desc: `${mod.cat} · ${mod.desc || ''}`,
        keywords: `${mod.id} ${mod.cat}`,
        run: () => window.runModule?.(mod.id),
      });
    });

    items.push({
      id: 'signout',
      group: 'Account',
      icon: '🚪',
      title: 'Sign out',
      desc: 'End this session',
      run: () => window.App?.logout?.(),
    });
    return items;
  }

  window.openCommandPalette = function () {
    if (activeOverlay) {
      activeOverlay.querySelector('.cmd-input')?.focus();
      return;
    }
    document.getElementById('topMenu')?.classList.add('hidden');
    const actions = buildActions();
    const overlay = document.createElement('div');
    overlay.className = 'cmd-overlay';
    overlay.innerHTML = `
      <div class="cmd-panel" role="dialog" aria-modal="true" aria-label="Command palette">
        <div class="cmd-search">
          <span class="cmd-search-ico" aria-hidden="true">⌘</span>
          <input class="cmd-input" type="text" placeholder="Search actions, modules and people…" autocomplete="off" spellcheck="false" aria-label="Search commands">
          <span class="cmd-esc">esc</span>
        </div>
        <div class="cmd-results" data-cmd-results></div>
        <div class="cmd-foot">
          <span class="cmd-key"><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
          <span class="cmd-key"><kbd>↵</kbd> run</span>
          <span class="cmd-key"><kbd>esc</kbd> close</span>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    activeOverlay = overlay;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const input = overlay.querySelector('.cmd-input');
    const results = overlay.querySelector('[data-cmd-results]');
    let filtered = actions;
    let activeIndex = 0;

    function close() {
      if (!overlay.isConnected) return;
      overlay.remove();
      activeOverlay = null;
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKey, true);
    }

    function run(item) {
      if (!item) return;
      close();
      setTimeout(() => {
        try {
          item.run();
        } catch (e) {
          console.warn('[command-palette] action failed:', e);
        }
      }, 20);
    }

    function render() {
      if (!results) return;
      const limit = filtered.slice(0, 80);
      if (activeIndex >= limit.length) activeIndex = Math.max(0, limit.length - 1);
      if (!limit.length) {
        results.innerHTML =
          '<div class="cmd-empty"><strong>No matches</strong>Try a different word, or search a module by name.</div>';
        return;
      }
      let html = '';
      let lastGroup = '';
      limit.forEach((item, index) => {
        if (item.group !== lastGroup) {
          html += `<div class="cmd-group">${esc(item.group)}</div>`;
          lastGroup = item.group;
        }
        html += `<button type="button" class="cmd-item${index === activeIndex ? ' active' : ''}" data-cmd-index="${index}">
          <span class="cmd-ico">${esc(item.icon)}</span>
          <span class="cmd-item-copy"><span class="cmd-item-title">${esc(item.title)}</span>${item.desc ? `<span class="cmd-item-desc">${esc(item.desc)}</span>` : ''}</span>
        </button>`;
      });
      results.innerHTML = html;
      results.querySelectorAll('[data-cmd-index]').forEach(button => {
        button.addEventListener('mouseenter', () => {
          activeIndex = Number(button.dataset.cmdIndex);
          results
            .querySelectorAll('.cmd-item')
            .forEach((node, i) => node.classList.toggle('active', i === activeIndex));
        });
        button.addEventListener('click', () => run(limit[Number(button.dataset.cmdIndex)]));
      });
      const activeNode = results.querySelector('.cmd-item.active');
      if (activeNode) activeNode.scrollIntoView({ block: 'nearest' });
    }

    function filter(query) {
      const q = query.trim().toLowerCase();
      if (!q) {
        filtered = actions;
      } else {
        filtered = actions.filter(item => {
          const haystack = `${item.title} ${item.desc || ''} ${item.keywords || ''}`.toLowerCase();
          return q.split(/\s+/).every(part => haystack.includes(part));
        });
      }
      activeIndex = 0;
      render();
    }

    function onKey(event) {
      if (!overlay.isConnected) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        activeIndex = Math.min(filtered.slice(0, 80).length - 1, activeIndex + 1);
        render();
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        activeIndex = Math.max(0, activeIndex - 1);
        render();
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        run(filtered[activeIndex]);
      }
    }

    document.addEventListener('keydown', onKey, true);
    overlay.addEventListener('click', event => {
      if (event.target === overlay) close();
    });
    input.addEventListener('input', () => filter(input.value));
    filter('');
    setTimeout(() => input.focus(), 30);
    return close;
  };
})();
