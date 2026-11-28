/* push.js v84 — Neon DB only */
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

  window.getPushSubscription = getSubscription;
  window.subscribePush = subscribePush;
  window.unsubscribePush = unsubscribePush;
  window.sendPush = sendPush;
})();