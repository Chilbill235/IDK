/* blocks.js v84 — Neon DB only */
'use strict';
(function () {
  async function blockUser(blocked) {
    return API.blockUser(blocked);
  }

  async function unblockUser(blocked) {
    return API.unblockUser(blocked);
  }

  async function isBlocked(blocker, blocked) {
    try { const res = await API.getBlockedList(blocker); return res.blocked?.includes(blocked); } catch (e) { return false; }
  }

  async function getBlockedList(blocker) {
    try { const res = await API.getBlockedList(blocker); return res.blocked || []; } catch (e) { return []; }
  }

  window.SBBlocks = { blockUser, unblockUser, isBlocked, getBlockedList, isBlockedEither: isBlocked };
})();