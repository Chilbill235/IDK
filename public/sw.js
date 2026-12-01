/* ==========================================================================
   SafeBeef v85 — Service Worker (push notifications)
   Handles push events and notification clicks even when the tab is closed.
   ========================================================================== */

const ICON_SVG = '/favicon.ico';
const API_BASE = '/__sb__';
const IDB_NAME = 'safebeef';
const IDB_STORE = 'kv';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(self.clients.claim());
});

/* ---------- IndexedDB token mirror (page writes it, SW reads it) ---------- */
function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key) {
  try {
    const db = await idbOpen();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch (_) {
    return null;
  }
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/* Register a (possibly rotated) subscription with the server. Needs the
   auth token which the page mirrors into IndexedDB after sign-in. */
async function registerSubscription(sub) {
  const token = await idbGet('token');
  if (!token) return;
  try {
    await fetch(API_BASE + '/push/subscribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify({
        endpoint: sub.endpoint,
        keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
      }),
    });
  } catch (_) {}
}

self.addEventListener('push', e => {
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
  try {
    if (e.data) data = { ...data, ...e.data.json() };
  } catch (err) {}

  const notificationOptions = {
    body: data.body || '',
    icon: data.icon || ICON_SVG,
    badge: data.badge || ICON_SVG,
    vibrate: data.vibrate !== undefined ? data.vibrate : [200, 100, 200],
    tag: data.tag || 'safebeef',
    renotify: data.renotify !== false,
    requireInteraction: data.requireInteraction === true,
    silent: data.silent === true,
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
    (async () => {
      let clientList = [];
      try {
        clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      } catch (_) {}

      // Forward the payload so open windows can show an in-app toast.
      clientList.forEach(c => {
        try {
          c.postMessage({ type: 'push', data });
        } catch (_) {}
      });

      // If one of our windows is focused the user is already looking at the
      // app — the toast above covers it, so skip the system notification.
      if (clientList.some(c => c.focused)) return;

      await self.registration.showNotification(data.title || 'SafeBeef', notificationOptions);
    })(),
  );
});

self.addEventListener('notificationclick', e => {
  e.notification.close();

  const action = e.action;
  const notificationData = e.notification.data || {};
  const url = notificationData.url || './';

  if (action === 'close') return;

  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      // Focus an existing SafeBeef tab and let it deep-link to the target.
      for (const c of list) {
        if (c.url.includes(self.location.origin)) {
          try {
            c.postMessage({ type: 'notification-click', url, data: notificationData });
          } catch (_) {}
          return c.focus();
        }
      }
      // Otherwise open the app at the notification's URL.
      return clients.openWindow(url);
    }),
  );
});

self.addEventListener('notificationclose', () => {
  // Notification dismissed — no-op
});

/* The browser can rotate a push subscription; transparently re-subscribe and
   re-register it so notifications keep flowing without the tab being open. */
self.addEventListener('pushsubscriptionchange', e => {
  e.waitUntil(
    (async () => {
      try {
        const oldKey = e.oldSubscription?.options?.applicationServerKey;
        let applicationServerKey = oldKey;
        if (!applicationServerKey) {
          const resp = await fetch(API_BASE + '/push/vapid-public-key');
          if (!resp.ok) return;
          const json = await resp.json();
          if (!json?.publicKey) return;
          applicationServerKey = urlBase64ToUint8Array(json.publicKey);
        }
        const sub = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey,
        });
        await registerSubscription(sub);
      } catch (_) {}
    })(),
  );
});

self.addEventListener('message', () => {
  // Allow the page to send messages to the SW if needed
});
