/* ip-ban.js v84 — Neon DB only */
'use strict';
(function () {
  async function list() {
    try {
      const res = await API.listIPBans();
      return res.bans || [];
    } catch (e) {
      return [];
    }
  }

  async function ban(data) {
    return API.ipBan(data);
  }

  async function unban(data) {
    return API.ipUnban(data);
  }

  async function checkSelf(_fingerprint) {
    try {
      const res = await API.checkSelfIP();
      // `entry` covers IP/device bans; `vpnEntry` covers VPN/datacenter blocks.
      return res.entry || res.vpnEntry || res.ban || null;
    } catch (e) {
      return null;
    }
  }

  window.IPBan = { list, ban, unban, checkSelf, listHardwareBans: () => [] };
})();
