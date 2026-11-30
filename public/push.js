/* push.js v84 — Push notifications client (Neon DB + VAPID) */
'use strict';
(function () {
  const PUSH_SETTING_KEY = 'sb26_push_enabled';
  const PUSH_SUB_ENDPOINT_KEY = 'sb26_push_endpoint';

  async function getSubscription() {
    try { return await API.getSubscriptions(); } catch (e) { return []; }
  }

  async function subscribePush(sub) {
    return API.subscribePush(sub);
  }

  async function unsubscribePush(endpoint) {
    return API.unsubscribePush(endpoint);
  }

  async function sendPush(data) {
    return API.sendPush(data);
  }

  async function getVapidKey() {
    return API.getVapidKey();
  }

  async function testPush() {
    return API.testPush();
  }

  /* Send a push notification to a specific user via the server.
     Moderators can send to any user; non-moderators will get a 403 which is
     fine because the server already sends push for moderation events. */
  async function pushToUser(username, payload = {}) {
    return API.sendPush({
      username,
      title: payload.title || 'SafeBeef',
      body: payload.body || 'You have a new notification.',
      type: payload.type || 'info',
      tag: payload.tag || 'safebeef',
      url: payload.url || './',
      icon: payload.icon || '/favicon.ico',
      badge: payload.badge || '/favicon.ico',
      data: payload.data || {},
      requireInteraction: payload.requireInteraction === true,
      silent: payload.silent === true,
      vibrate: payload.vibrate || [200, 100, 200],
    });
  }

  /* Convert VAPID public key base64 to Uint8Array for subscribe() */
  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  }

  /* Initialize push notifications for the current user.
     Call after sign-in. Returns { subscribed, enabled, error }. */
  async function initPush() {
    if (!window.ME?.username) return { subscribed: false, enabled: false, error: 'Not signed in' };
    if (!('PushManager' in window)) return { subscribed: false, enabled: false, error: 'Push not supported' };
    if (!('serviceWorker' in navigator)) return { subscribed: false, enabled: false, error: 'ServiceWorker not supported' };

    try {
      const keyRes = await getVapidKey();
      if (!keyRes || !keyRes.publicKey) {
        return { subscribed: false, enabled: false, error: 'VAPID key unavailable' };
      }

      const swReg = await navigator.serviceWorker.ready;
      const existing = await swReg.pushManager.getSubscription();
      if (existing) {
        try { await subscribePush({ endpoint: existing.endpoint, keys: { p256dh: existing.keys.p256dh, auth: existing.keys.auth } }); } catch (e) {}
        return { subscribed: true, enabled: true };
      }

      const applicationServerKey = urlBase64ToUint8Array(keyRes.publicKey);
      const subscription = await swReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
      try { await subscribePush({ endpoint: subscription.endpoint, keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth } }); } catch (e) {}
      try { localStorage.setItem(PUSH_SETTING_KEY, '1'); } catch (_) {}
      return { subscribed: true, enabled: true };
    } catch (e) {
      const msg = e.message || e.name || 'Push init failed';
      if (msg.includes('NotAllowed') || msg.includes('denied')) {
        try { localStorage.setItem(PUSH_SETTING_KEY, '0'); } catch (_) {}
        return { subscribed: false, enabled: false, error: 'Push permission denied' };
      }
      return { subscribed: false, enabled: false, error: msg };
    }
  }

  async function enablePush() {
    return initPush();
  }

  async function disablePush(endpoint) {
    try { await unsubscribePush(endpoint); } catch (e) {}
    try {
      const swReg = await navigator.serviceWorker.ready;
      const sub = await swReg.pushManager.getSubscription();
      if (sub) await sub.unsubscribe();
    } catch (e) {}
    try { localStorage.setItem(PUSH_SETTING_KEY, '0'); } catch (_) {}
  }

  async function isPushEnabled() {
    try { return localStorage.getItem(PUSH_SETTING_KEY) === '1'; } catch (_) { return false; }
  }

  window.pushToUser = pushToUser;
  window.getPushSubscription = getSubscription;
  window.subscribePush = subscribePush;
  window.unsubscribePush = unsubscribePush;
  window.sendPush = sendPush;
  window.getVapidKey = getVapidKey;
  window.testPush = testPush;
  window.initPush = initPush;
  window.enablePush = enablePush;
  window.disablePush = disablePush;
  window.isPushEnabled = isPushEnabled;
})();
