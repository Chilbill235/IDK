/* SafeBeef v84 — deterministic device fingerprint
   Works on desktop, phones (iOS/Android) and Safari. Built from stable device
   traits only, so it survives reloads, storage clears and private tabs. */
'use strict';
(function () {
  function canvasSignature() {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 220;
      canvas.height = 60;
      const ctx = canvas.getContext('2d');
      if (!ctx) return 'no-canvas';
      ctx.textBaseline = 'top';
      ctx.font = '15px "Arial"';
      ctx.fillStyle = '#f60';
      ctx.fillRect(4, 4, 120, 28);
      ctx.fillStyle = '#069';
      ctx.fillText('SafeBeef device 84', 8, 8);
      ctx.fillStyle = 'rgba(102, 204, 0, 0.7)';
      ctx.fillText('SafeBeef device 84', 10, 12);
      const gradient = ctx.createLinearGradient(0, 0, 220, 0);
      gradient.addColorStop(0, '#a78bfa');
      gradient.addColorStop(1, '#3ddbd0');
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(170, 30, 22, 0, Math.PI * 2);
      ctx.fill();
      return canvas.toDataURL();
    } catch (e) {
      return 'canvas-error';
    }
  }

  function webglSignature() {
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
      if (!gl) return 'no-webgl';
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const vendor = ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
      const renderer = ext
        ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
        : gl.getParameter(gl.RENDERER);
      return String(vendor) + '|' + String(renderer);
    } catch (e) {
      return 'webgl-error';
    }
  }

  function safe(fn) {
    try {
      return String(fn());
    } catch (e) {
      return '';
    }
  }

  function buildComponents() {
    const nav = window.navigator || {};
    const screenInfo = window.screen || {};
    const tz = safe(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    const langs = Array.isArray(nav.languages) ? nav.languages.join(',') : nav.language || '';
    const uaData = nav.userAgentData || {};
    return [
      nav.userAgent || '',
      nav.appVersion || '',
      nav.platform || '',
      uaData.platform || '',
      uaData.mobile === true ? 'mobile' : 'desktop',
      nav.vendor || '',
      nav.hardwareConcurrency || 0,
      nav.deviceMemory || 0,
      nav.maxTouchPoints || 0,
      nav.language || '',
      langs,
      screenInfo.width || 0,
      screenInfo.height || 0,
      screenInfo.availWidth || 0,
      screenInfo.availHeight || 0,
      screenInfo.colorDepth || 0,
      screenInfo.pixelDepth || 0,
      window.devicePixelRatio || 1,
      tz,
      safe(() => new Date().getTimezoneOffset()),
      canvasSignature(),
      webglSignature(),
    ].join('||');
  }

  // cyrb128 — fast, deterministic 128-bit string hash.
  function hash128(input) {
    let h1 = 1779033703;
    let h2 = 3144134277;
    let h3 = 1013904242;
    let h4 = 2773480762;
    for (let i = 0; i < input.length; i++) {
      const k = input.charCodeAt(i);
      h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
      h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
      h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
      h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
    }
    h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
    h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
    h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
    h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
    const part = value => (value >>> 0).toString(16).padStart(8, '0');
    return part(h1) + part(h2) + part(h3) + part(h4);
  }

  let id = '';
  // Persist a stable id so device bans keep matching across reloads, app
  // restarts and minor trait drift (iOS Safari canvas/WebGL/screen can vary a
  // little between sessions). localStorage is primary; a cookie is the fallback
  // so the id survives a storage clear. Only recompute from traits if we have
  // never issued an id before.
  const KEY = 'sb26_device_id';
  function readLocal() {
    try {
      return (localStorage.getItem(KEY) || '').trim();
    } catch (e) {
      return '';
    }
  }
  function readCookie() {
    try {
      const m = document.cookie.match(
        new RegExp('(?:^|; )' + KEY.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '=([^;]+)'),
      );
      return m ? decodeURIComponent(m[1]).trim() : '';
    } catch (e) {
      return '';
    }
  }
  function persist(v) {
    try {
      localStorage.setItem(KEY, v);
    } catch (e) {}
    try {
      document.cookie =
        KEY + '=' + encodeURIComponent(v) + '; max-age=31536000; path=/; SameSite=Lax';
    } catch (e) {}
  }
  try {
    id = readLocal() || readCookie();
  } catch (e) {
    id = '';
  }
  if (!id) {
    try {
      id = hash128(buildComponents());
    } catch (e) {
      id = '';
    }
  }
  if (id) persist(id);

  window.SB_DEVICE_FP = id;
  window.getDeviceFingerprint = function () {
    return id;
  };
  window.getDeviceFingerprintShort = function () {
    if (!id) return 'unknown';
    return id.slice(0, 4) + '-' + id.slice(4, 8) + '-' + id.slice(8, 12);
  };
})();
