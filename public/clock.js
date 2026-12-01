/* clock.js — SafeBeef v84 — Live time widget with sub-second smooth ticking */
(function () {
  'use strict';

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  function getPeriod(h) {
    if (h >= 5 && h < 12) return { key: 'morning', icon: '🌅', greet: 'Good morning' };
    if (h >= 12 && h < 17) return { key: 'afternoon', icon: '☀️', greet: 'Good afternoon' };
    if (h >= 17 && h < 21) return { key: 'evening', icon: '🌆', greet: 'Good evening' };
    return { key: 'night', icon: '🌙', greet: 'Good night' };
  }

  function tick(host) {
    const now = new Date();
    const h = now.getHours();
    const m = now.getMinutes();
    const s = now.getSeconds();
    const ms = now.getMilliseconds();
    const period = getPeriod(h);
    const h12 = h % 12 === 0 ? 12 : h % 12;
    const ampm = h < 12 ? 'AM' : 'PM';
    const timeStr = `${h12}:${pad(m)}:${pad(s)} ${ampm}`;
    const dateStr = now.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });

    host.dataset.period = period.key;
    host.innerHTML = `
      <span class="sb-clock-ico" aria-hidden="true">${period.icon}</span>
      <span class="sb-clock-text time">${timeStr}</span>
      <span class="sb-clock-sep" aria-hidden="true">·</span>
      <span class="sb-clock-date">${dateStr}</span>
      <span class="sb-clock-sep" aria-hidden="true">·</span>
      <span class="sb-clock-greet">${period.greet}</span>
    `;
    host.style.setProperty('--sb-clock-ms', String(ms));
  }

  function initClock(host) {
    if (!host || host.dataset.clockInit === '1') return;
    host.dataset.clockInit = '1';
    host.classList.add('sb-clock');
    host.setAttribute('title', 'Local time');
    tick(host);

    // Smooth sub-second ticking: update every 250ms for instant-feeling clock
    let rafId = null;
    const loop = () => {
      tick(host);
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);

    // Cleanup when removed from DOM
    const observer = new MutationObserver(mutations => {
      for (const m of mutations) {
        for (const node of m.removedNodes) {
          if (node === host || node.contains?.(host)) {
            cancelAnimationFrame(rafId);
            observer.disconnect();
            return;
          }
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function initAll() {
    // For each parent, keep only the FIRST [data-sb-clock] element
    const parentsSeen = new Set();
    document.querySelectorAll('[data-sb-clock]').forEach(el => {
      const parent = el.parentElement;
      if (parentsSeen.has(parent)) {
        el.remove();
        return;
      }
      parentsSeen.add(parent);
      initClock(el);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAll);
  } else {
    initAll();
  }

  // Re-run on dynamic additions
  const obs = new MutationObserver(() => {
    const parentsSeen = new Set();
    document.querySelectorAll('[data-sb-clock]').forEach(el => {
      const parent = el.parentElement;
      if (parentsSeen.has(parent)) {
        el.remove();
        return;
      }
      parentsSeen.add(parent);
      if (el.dataset.clockInit !== '1') initClock(el);
    });
  });
  obs.observe(document.body, { childList: true, subtree: true });

  window.SafeBeefClock = { init: initAll, initOne: initClock };
})();
