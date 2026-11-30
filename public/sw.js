/* ==========================================================================
   SafeBeef v84 — Service Worker (push notifications)
   Handles push events and notification clicks even when the tab is closed.
   ========================================================================== */

const CACHE_NAME = 'safebeef-v84';
const ICON_SVG = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMDAgMTAwIj48dGV4dCB5PSIuOWVtIiBmb250LXNpemU9IjkwIj7wn5CxPC90ZXh0Pjwvc3ZnPg==';

self.addEventListener('install', (e) => {
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(self.clients.claim());
});

self.addEventListener('push', (e) => {
  let data = {
    title: 'SafeBeef',
    body: 'You have a new notification.',
    type: 'info',
    url: './',
    tag: 'safebeef',
    icon: ICON_SVG,
    badge: ICON_SVG,
    vibrate: [200, 100, 200],
    renotify: true,
    silent: false,
    requireInteraction: false,
  };
  try { if (e.data) data = e.data.json(); } catch (err) {}

  const notificationOptions = {
    body: data.body || '',
    icon: data.icon || ICON_SVG,
    badge: data.badge || ICON_SVG,
    vibrate: data.vibrate !== undefined ? data.vibrate : [200, 100, 200],
    tag: data.tag || 'safebeef',
    renotify: data.renotify !== false,
    requireInteraction: data.requireInteraction === true,
    silent: data.silent !== false,
    data: {
      url: data.url || './',
      type: data.type || 'info',
      ...(data.data || {}),
    },
    actions: data.actions || [
      { action: 'open', title: 'Open SafeBeef' },
      { action: 'close', title: 'Close' },
    ],
  };

  e.waitUntil(
    self.registration.showNotification(data.title || 'SafeBeef', notificationOptions)
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();

  const action = e.action;
  const notificationData = e.notification.data || {};
  const url = notificationData.url || './';

  if (action === 'close') {
    return;
  }

  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      // Focus an existing SafeBeef tab if one is open
      for (const c of list) {
        if (c.url.includes(self.location.origin) && (c.url.endsWith('/') || c.url.includes('index') || c.url.includes('?'))) {
          return c.focus();
        }
      }
      // Otherwise open the app
      return clients.openWindow(url);
    })
  );
});

self.addEventListener('notificationclose', (e) => {
  // Notification dismissed — no-op
});

self.addEventListener('message', (e) => {
  // Allow the page to send messages to the SW if needed
});
