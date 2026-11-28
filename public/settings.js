/* settings.js v84 — Neon DB only */
'use strict';
(function () {
  const SETTINGS_KEY = 'sb26_settings';
  const USER_PREFS_KEY = 'sb26_user_prefs';

  async function loadSettings() {
    try { const res = await API.getSettings(window.ME?.username); return res.settings || {}; } catch (e) { return {}; }
  }

  async function saveSettings(settings) {
    if (!window.ME?.username) return;
    try { await API.saveSettings(settings, window.ME.username); } catch (e) {}
  }

  async function loadUserPrefs() {
    if (!window.ME?.username) return {};
    try { const res = await API.getUserPrefs(window.ME.username); return res.prefs || {}; } catch (e) { return {}; }
  }

  async function saveUserPrefs(prefs) {
    if (!window.ME?.username) return;
    try { await API.saveUserPrefs(window.ME.username, prefs); } catch (e) {}
  }

  window.loadSettings = loadSettings;
  window.saveSettings = saveSettings;
  window.loadUserPrefs = loadUserPrefs;
  window.saveUserPrefs = saveUserPrefs;
})();