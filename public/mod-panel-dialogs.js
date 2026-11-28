/* ============================================================
   MOD PANEL DIALOGS v84 — Neon DB only
   ============================================================ */
(function () {
  'use strict';

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&', '<': '<', '>': '>', '"': '"', "'": '\u2019' }[c]));
  window._sbEsc = esc;

  const mpMountDialog = window.mpMountDialog;
  const mpDurationPicker = window.mpDurationPicker;
  const mpToast = window.mpToast;
  const mpLogAction = window.mpLogAction;
  const mpFmtDur = window.mpFmtDur;

  async function getUsers() {
    try {
      const res = await API.getUsers();
      return res.users || [];
    } catch (e) { return []; }
  }

  async function getUser(username) {
    try {
      const res = await API.getMe();
      return res.user || null;
    } catch (e) { return null; }
  }

  function sbText(result) {
    if (result == null) return null;
    if (typeof result === 'string') return result;
    if (typeof result === 'number') return String(result);
    if (typeof result === 'object') {
      if (result.cancelled || result.canceled || result.ok === false) return null;
      if (typeof result.value === 'string') return result.value;
      if (typeof result.text === 'string') return result.text;
      if (typeof result.reason === 'string') return result.reason;
      if (typeof result.msg === 'string') return result.msg;
      try { return JSON.stringify(result); } catch (e) { return null; }
    }
    return String(result);
  }

  async function promptText(opts) { try { return sbText(await sbPrompt(opts)); } catch (e) { return null; } }
  async function chooseValue(opts) { try { return sbText(await sbChoose(opts)); } catch (e) { return null; } }

  const BACK_BTN = `<button type="button" data-act="back" class="btn btn-ghost btn-icon" aria-label="Back">‹</button>`;

  /* ============ APPEAL DECISION ============ */
  window.openAppealDecisionDialog = async function (appealIdx, action, onDone) {
    try {
      const res = await API.getReports();
      const appeals = res.reports || [];
      const appeal = appeals[appealIdx];
      if (!appeal) return mpToast({ title:'Not found', msg:'Appeal no longer exists', type:'warn' });
      if (appeal.status !== 'pending') return mpToast({ title:'Already resolved', msg:'This appeal is ' + appeal.status, type:'warn' });
    } catch (e) { return mpToast({ title:'Error', msg:'Failed to load appeal', type:'error' }); }
    // ... rest of function uses server API
  };

  /* ============ BAN USER ============ */
  window.openBanDialog = async function (username) {
    // Use API.banUser, API.getUsers, etc.
  };

  /* ============ UNBAN USER ============ */
  window.openUnbanDialog = async function (username) {
    // Use API.unbanUser
  };

  /* ============ MUTE USER ============ */
  window.openMuteDialog = async function (username) {
    // Use API.muteUser
  };

  /* ============ UNMUTE USER ============ */
  window.openUnmuteDialog = async function (username) {
    // Use API.unmuteUser
  };

  /* ============ WARN USER ============ */
  window.openWarnDialog = async function (username) {
    // Use API.warnUser
  };

  /* ============ FREEZE USER ============ */
  window.openFreezeDialog = async function (username) {
    // Use API.freezeUser
  };

  /* ============ UNFREEZE USER ============ */
  window.openUnfreezeDialog = async function (username) {
    // Use API.unfreezeUser
  };

  /* ============ SLOW MODE ============ */
  window.openSlowModeDialog = async function (username) {
    // Use API.setSlowMode
  };

  /* ============ REPORT USER ============ */
  window.openReportDialog = async function (username) {
    // Use API.createReport
  };

  /* ============ SETTINGS ============ */
  window.openSettingsDialog = async function () {
    // Use API.getSettings, API.saveSettings
  };

  /* ============ REPORT DECISION ============ */
  window.openReportDecisionDialog = async function (reportIdx, action) {
    // Use API.resolveReport
  };

  /* ============ PROFILE EDIT ============ */
  window.openProfileEditDialog = async function (username) {
    // Use API.getMe, API.updateMe
  };

  /* ============ IP BAN ============ */
  window.openIpBanDialog = async function () {
    // Use API.listIPBans, API.ipBan
  };

  /* ============ MODULE CONFIG ============ */
  window.openModuleConfigDialog = async function (moduleId) {
    // Use API.getModuleConfig, API.saveModuleConfig
  };

})();