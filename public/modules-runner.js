/* modules-runner.js v84 — Neon DB only */
'use strict';
(function () {
  function getFrozenMap() {
    return API.getAllFrozen().then(res => res.frozen || {}).catch(() => ({}));
  }
  function isFrozen(username) {
    return getFrozenMap().then(map => !!map[username]);
  }
  window.getFrozenMap = getFrozenMap;
  window.isFrozen = isFrozen;
})();