/* ip-ban.js v84 — Neon DB only */
'use strict';
(function () {
  async function list() {
    try { const res = await API.listIPBans(); return res.bans || []; } catch (e) { return []; }
  }

  async function ban(data) {
    return API.ipBan(data);
  }

  async function unban(data) {
    return API.ipUnban(data);
  }

  async function checkSelf(fingerprint) {
    try { const res = await API.checkSelfIP(); return res; } catch (e) { return { banned: false }; }
  }

  window.IPBan = { list, ban, unban, checkSelf, listHardwareBans: () => [] };
})();