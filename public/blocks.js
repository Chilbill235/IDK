/* blocks.js v84 — Neon DB only */
'use strict';
(function () {
  async function blockUser(blocked) {
    return API.blockUser(blocked);
  }

  async function unblockUser(blocked) {
    return API.unblockUser(blocked);
  }

  async function getBlockedList(blocker) {
    try {
      const res = await API.getBlockedList(blocker);
      return (res && res.blocked) || [];
    } catch (e) {
      return [];
    }
  }

  async function isBlocked(blocker, blocked) {
    const list = await getBlockedList(blocker);
    const b = String(blocked || '').toLowerCase();
    return list.some(x => String(x).toLowerCase() === b);
  }

  async function isBlockedEither(a, b) {
    if (!a || !b) return false;
    return (await isBlocked(a, b)) || (await isBlocked(b, a));
  }

  window.SBBlocks = { blockUser, unblockUser, isBlocked, getBlockedList, isBlockedEither };
})();
