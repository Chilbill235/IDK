/* realtime.js v84 — Neon DB only */
'use strict';
(function () {
  const subscribers = {};
  function on(topic, fn) {
    subscribers[topic] = subscribers[topic] || new Set();
    subscribers[topic].add(fn);
    return () => subscribers[topic]?.delete(fn);
  }
  function off(topic, fn) {
    subscribers[topic]?.delete(fn);
  }
  function emit(topic, payload) {
    const set = subscribers[topic];
    if (!set) return;
    for (const fn of set) {
      try {
        fn(payload);
      } catch (e) {
        console.warn('[realtime]', topic, e);
      }
    }
  }
  window.RT = { on, off, emit };
})();
