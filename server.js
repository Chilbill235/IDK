/* ==========================================================================
   SafeBeef v84 — Localhost development/production server
   Uses Neon Data API + Neon Auth + S3 Storage
   ========================================================================== */
'use strict';

const express = require('express');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

// Load dotenv before anything reads process.env
require('dotenv/config');

// Neon client (Data API + Auth + S3)
const neon = require('./lib/neon.js');

/* Best-effort change log so clients can live-update (bans, mutes, IP bans,
   etc.) by polling /__sb__/changes. Never blocks or fails the caller. */
async function recordChange(table, op, recordId, username, meta) {
  try {
    await neon.execute(
      'INSERT INTO db_changes (table_name, op, record_id, username, meta, created_at) VALUES ($1, $2, $3, $4, $5::jsonb, $6)',
      [
        table,
        op,
        recordId != null ? String(recordId) : null,
        username || null,
        meta ? JSON.stringify(meta) : null,
        Date.now(),
      ],
    );
  } catch (e) {
    console.error('[changes] recordChange failed:', e.message);
  }
}

/* Action buttons shown on the OS notification itself, chosen by event type.
   Keep to two — that is the limit on most push implementations — and always
   include a dismiss option so users can clear alerts without opening the app. */
function pushActionSet(type) {
  switch (type) {
    case 'chat':
      return [
        { action: 'reply', type: 'text', title: 'Reply', placeholder: 'Type a reply…' },
        { action: 'open', title: 'Open chat' },
      ];
    case 'banned':
    case 'muted':
    case 'frozen':
    case 'kicked':
      return [
        { action: 'appeal', title: 'Appeal' },
        { action: 'open', title: 'View details' },
      ];
    case 'warning':
      return [
        { action: 'open', title: 'View warning' },
        { action: 'dismiss', title: 'Dismiss' },
      ];
    default:
      return [
        { action: 'open', title: 'Open SafeBeef' },
        { action: 'dismiss', title: 'Dismiss' },
      ];
  }
}

/* Accept only well-formed, browser-legal actions (max 2, short strings). */
function normalizePushActions(actions) {
  if (!Array.isArray(actions)) return null;
  const clean = actions
    .filter(a => a && typeof a.action === 'string' && a.action.trim())
    .slice(0, 2)
    .map(a => {
      const out = {
        action: String(a.action).trim().slice(0, 64),
        title: String(a.title || 'Action').trim().slice(0, 40),
      };
      if (String(a.type).toLowerCase() === 'text') {
        out.type = 'text';
        out.placeholder = String(a.placeholder || 'Reply…').trim().slice(0, 64);
      }
      return out;
    });
  return clean.length ? clean : null;
}

/* Build the JSON payload every sender shares, so server-side events, moderator
   sends and the test button all carry the same fields (including actions). */
function buildPushPayload(payload = {}) {
  const type = payload.type || payload.data?.type || 'info';
  return JSON.stringify({
    title: payload.title || 'SafeBeef',
    body: payload.body || 'You have a new notification.',
    icon: payload.icon || '/favicon.ico',
    badge: payload.badge || '/favicon.ico',
    vibrate: payload.vibrate || [200, 100, 200],
    tag: payload.tag || 'safebeef',
    renotify: payload.renotify !== false,
    requireInteraction: payload.requireInteraction === true,
    silent: payload.silent === true,
    url: payload.url || './',
    type,
    data: payload.data || {},
    actions: normalizePushActions(payload.actions) || pushActionSet(type),
  });
}

/* 401/403 mean the subscription was minted against a different VAPID key (e.g.
   the server restarted with regenerated keys) and 404/410 that the endpoint is
   gone. None of those can ever deliver again, so drop them instead of retrying
   forever. The client re-subscribes on its next visit. */
function isDeadPushSubscription(statusCode) {
  return [401, 403, 404, 410].includes(statusCode);
}

/* Best-effort push notification to a user's subscriptions. Never blocks or
   fails the caller. Intended for moderation events (bans, mutes, warns,
   freezes) so users get notified even when the tab is closed. */
async function sendPushToUser(username, payload) {
  if (!vapidKeys || !username) return;
  try {
    const subs = await neon.query('SELECT * FROM push_subscriptions WHERE username = $1', [
      username,
    ]);
    if (!subs || !subs.length) return;
    const webpush = require('web-push');
    webpush.setVapidDetails(VAPID_SUBJECT, vapidKeys.publicKey, vapidKeys.privateKey);
    const notification = buildPushPayload(payload);
    // Chats are only useful for a day; moderation events stay queued a week so
    // a phone that was offline still sees them when it reconnects.
    const ttl = Number(payload.ttl) > 0 ? Number(payload.ttl) : payload.type === 'chat' ? 86400 : 604800;
    const results = await Promise.allSettled(
      subs.map(sub =>
        webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          notification,
          { timeout: 4000, TTL: ttl, urgency: payload.urgency || 'normal' },
        ),
      ),
    );
    await Promise.all(
      results.map((r, i) => {
        if (r.status === 'fulfilled') {
          return neon
            .execute('UPDATE push_subscriptions SET last_used_at = $2 WHERE endpoint = $1', [
              subs[i].endpoint,
              Date.now(),
            ])
            .catch(() => {});
        }
        if (isDeadPushSubscription(r.reason?.statusCode)) {
          return neon
            .execute('DELETE FROM push_subscriptions WHERE endpoint = $1', [subs[i].endpoint])
            .catch(() => {});
        }
        return null;
      }),
    );
  } catch (e) {
    console.error('[push] sendPushToUser failed:', e.message);
  }
}

/* Fan a notification out to every moderator/admin/owner who has push enabled.
   Used for new reports and appeals so staff hear about them with the app closed. */
async function notifyModerators(payload, excludeUsername) {
  if (!vapidKeys) return;
  try {
    const mods = await neon.query(
      `SELECT username FROM users
       WHERE lower(role) IN ('owner', 'admin', 'mod')
          OR lower(username) IN ('owner', 'admin', 'mod')`,
    );
    const target = String(excludeUsername || '').toLowerCase();
    await Promise.allSettled(
      (mods || [])
        .filter(m => String(m.username).toLowerCase() !== target)
        .map(m => sendPushToUser(m.username, payload)),
    );
  } catch (e) {
    console.error('[push] notifyModerators failed:', e.message);
  }
}

const PUBLIC_ROOT = path.join(__dirname, 'public');
const ON_VERCEL = Boolean(process.env.VERCEL);
// Vercel's Express runtime proxies to port 3000 when the app listens itself.
const PORT = process.env.PORT || (ON_VERCEL ? 3000 : 5173);
const HOST = process.env.HOST || (ON_VERCEL ? '0.0.0.0' : 'localhost');
const NODE_ENV = process.env.NODE_ENV || 'production';
const IS_DEV = NODE_ENV !== 'production';

const app = express();

// Never let a stray rejection kill the process (critical under Vercel Functions)
process.on('unhandledRejection', reason => {
  console.error('[server] unhandled rejection:', reason && reason.stack ? reason.stack : reason);
});
process.on('uncaughtException', err => {
  console.error('[server] uncaught exception:', err && err.stack ? err.stack : err);
});

app.set('trust proxy', 1);

// Security / CORS headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', IS_DEV ? 'unsafe-none' : 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', IS_DEV ? 'unsafe-none' : 'same-origin');
  next();
});

app.use(express.json({ limit: '10mb' }));

// Compression
try {
  const compression = require('compression');
  app.use(compression());
} catch (e) {}

// VAPID keys for push notifications
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:safe@beef.local';
let vapidKeys = null;
try {
  const webpush = require('web-push');
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (pub && priv) {
    // Fail fast on malformed keys instead of silently never delivering pushes.
    webpush.setVapidDetails(VAPID_SUBJECT, pub, priv);
    vapidKeys = { publicKey: pub, privateKey: priv };
  } else {
    vapidKeys = webpush.generateVAPIDKeys();
    console.warn(
      '[push] VAPID keys generated at runtime. Set VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY env vars for production and keep them stable across restarts.',
    );
  }
} catch (e) {
  console.error('[push] VAPID configuration invalid — push notifications disabled:', e.message);
  vapidKeys = null;
}

// ---------------------------------------------------------------------------
// Health Check
// ---------------------------------------------------------------------------
app.get('/__sb__/health', async (req, res) => {
  const checks = await neon.healthCheck();
  res.json({ ok: true, service: 'safebeef', version: '84.0.0', env: NODE_ENV, checks });
});

// ---------------------------------------------------------------------------
// Neon Auth Endpoints
// ---------------------------------------------------------------------------
const USER_COLUMNS = `username, display_name, email, role, avatar, avatar_image, color, name_color,
  avatar_shape, font_style, banner_pattern, profile_effect, presence, status_text,
  status_expires, status_expires_at, bio, pronouns, bio_visibility, show_online,
  show_last_seen, allow_mod_dms, last_seen_at, created_at, updated_at`;

function authPayload(result) {
  return result?.data || result || {};
}

function authError(result) {
  return result?.error || authPayload(result).error || null;
}

function publicUser(row, includeEmail = false) {
  if (!row) return null;
  const { password_hash: _password_hash, email, ...safe } = row;
  return includeEmail ? { ...safe, email } : safe;
}

async function authResponse(result, profile) {
  const payload = authPayload(result);
  const token = payload.token || payload.session?.token || payload.session?.access_token || null;
  if (!token) throw new Error('Authentication did not return a session token');
  const verified = await neon.getSession(token);
  const authUser = verified?.user || payload.user || payload.session?.user || null;
  const user = profile ? { ...authUser, ...publicUser(profile, true) } : publicUser(profile, true);
  return {
    ok: true,
    user,
    session: verified?.session || payload.session || { token },
    token,
  };
}

/* ---------------------------------------------------------------------------
   Durable app sessions

   Neon's session.token is an opaque, short-lived credential that cannot be
   re-validated later through get-session. We issue our own long-lived opaque
   token (stored only as a SHA-256 hash) so clients stay signed in across
   reloads, tabs and devices until they explicitly sign out.
--------------------------------------------------------------------------- */
const APP_TOKEN_PREFIX = 'sbs_';
const APP_SESSION_TTL = 30 * 24 * 60 * 60 * 1000;
const APP_SESSION_TOUCH = 60 * 60 * 1000;
let sessionTableReady = null;

function ensureSessionTable() {
  if (!sessionTableReady) {
    sessionTableReady = neon
      .query(
        `CREATE TABLE IF NOT EXISTS app_sessions (
         token_hash text PRIMARY KEY,
         username text NOT NULL,
         created_at bigint NOT NULL,
         last_seen_at bigint NOT NULL,
         expires_at bigint NOT NULL
       )`,
      )
      .then(() =>
        neon.query(
          'CREATE INDEX IF NOT EXISTS app_sessions_username_idx ON app_sessions (username)',
        ),
      )
      .catch(e => {
        sessionTableReady = null;
        console.error('[sessions] table bootstrap failed:', e.message);
        throw e;
      });
  }
  return sessionTableReady;
}

function appTokenHash(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

async function issueAppSession(username) {
  await ensureSessionTable();
  const token = APP_TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  await neon.query(
    `INSERT INTO app_sessions (token_hash, username, created_at, last_seen_at, expires_at)
     VALUES ($1, $2, $3, $3, $4)`,
    [appTokenHash(token), username, now, now + APP_SESSION_TTL],
  );
  neon.query('DELETE FROM app_sessions WHERE expires_at < $1', [now]).catch(() => {});
  return token;
}

async function resolveAppSession(token) {
  await ensureSessionTable();
  const row = await neon.queryOne(
    `SELECT username, last_seen_at FROM app_sessions
     WHERE token_hash = $1 AND expires_at > $2 LIMIT 1`,
    [appTokenHash(token), Date.now()],
  );
  if (!row) return null;
  const now = Date.now();
  if (now - Number(row.last_seen_at || 0) > APP_SESSION_TOUCH) {
    neon
      .query('UPDATE app_sessions SET last_seen_at = $2, expires_at = $3 WHERE token_hash = $1', [
        appTokenHash(token),
        now,
        now + APP_SESSION_TTL,
      ])
      .catch(() => {});
  }
  return String(row.username);
}

async function revokeAppSession(token) {
  await ensureSessionTable();
  await neon.query('DELETE FROM app_sessions WHERE token_hash = $1', [appTokenHash(token)]);
}

async function attachDurableSession(response, username) {
  try {
    const token = await issueAppSession(username);
    response.token = token;
    response.session = { ...(response.session || {}), token };
  } catch (e) {
    console.error('[sessions] issue failed:', e.message);
  }
  return response;
}

async function findProfile(authUser, fallbackIdentifier) {
  if (!authUser && !fallbackIdentifier) return null;
  await ensureAvatarColumn();
  return neon.queryOne(
    `SELECT ${USER_COLUMNS} FROM users
     WHERE ($1::text IS NOT NULL AND lower(email) = lower($1))
        OR ($2::text IS NOT NULL AND lower(username) = lower($2))
     ORDER BY updated_at DESC LIMIT 1`,
    [authUser?.email || null, authUser?.name || fallbackIdentifier || null],
  );
}

// A fresh deployment has nobody who can moderate; the first account created
// becomes the owner so the site is never locked out of its own admin tools.
let avatarColumnReady = null;
function ensureAvatarColumn() {
  if (!avatarColumnReady) {
    avatarColumnReady = neon
      .query('ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_image TEXT')
      .catch(e => {
        avatarColumnReady = null;
        console.warn('[schema] avatar_image column bootstrap failed:', e.message);
      });
  }
  return avatarColumnReady;
}

// Appeals are stored as marked reports and keyed by the specific restriction
// (ban_ref). Older databases predate that column, so add it on first use.
let reportsBanRefReady = null;
function ensureReportsBanRef() {
  if (!reportsBanRefReady) {
    reportsBanRefReady = neon
      .query('ALTER TABLE reports ADD COLUMN IF NOT EXISTS ban_ref TEXT')
      .catch(e => {
        reportsBanRefReady = null;
        console.warn('[schema] reports.ban_ref bootstrap failed:', e.message);
      });
  }
  return reportsBanRefReady;
}

async function roleForNewAccount() {
  const row = await neon.queryOne('SELECT COUNT(*)::int AS count FROM users');
  return row && Number(row.count) > 0 ? 'user' : 'owner';
}

// Names that grant staff authority by legacy name check (see moderator()).
// Nobody may self-register them — otherwise a new "admin" account would be
// treated as a moderator while its role is still 'user'.
const RESERVED_USERNAMES = new Set([
  'owner',
  'admin',
  'mod',
  'moderator',
  'system',
  'staff',
  'support',
  'safebeef',
]);
function isReservedUsername(name) {
  return RESERVED_USERNAMES.has(
    String(name || '')
      .trim()
      .toLowerCase(),
  );
}

// Pick a free, non-reserved username for an account auto-provisioned on first
// sign-in. Prevents failures when the provider's display name collides with an
// existing username (or with a reserved staff name).
async function deriveUniqueUsername(preferred, id) {
  const cleaned = String(preferred || '');
  const valid = /^[A-Za-z0-9_]{3,24}$/.test(cleaned) && !isReservedUsername(cleaned);
  const base = valid
    ? cleaned
    : (
        'user_' +
        String(id || '')
          .replace(/\W/g, '')
          .slice(0, 12)
      ).slice(0, 24);
  let candidate = base;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const taken = await neon.queryOne('SELECT 1 FROM users WHERE lower(username) = lower($1)', [
        candidate,
      ]);
      if (!taken) return candidate;
    } catch (e) {
      return candidate;
    }
    candidate = (base.slice(0, 16) + '_' + crypto.randomBytes(2).toString('hex')).slice(0, 24);
  }
  return ('user_' + crypto.randomBytes(6).toString('hex')).slice(0, 24);
}

// Existing deployments created before the bootstrap rule can also end up with
// no privileged account at all. Promote the earliest account once per instance.
let bootstrapOwnerChecked = false;
async function ensureBootstrapOwner() {
  if (bootstrapOwnerChecked) return;
  try {
    const row = await neon.queryOne(
      `SELECT COUNT(*)::int AS count FROM users
       WHERE role IN ('owner', 'admin', 'mod') OR lower(username) IN ('owner', 'admin', 'mod')`,
    );
    if (row && Number(row.count) === 0) {
      await neon.execute(
        `UPDATE users SET role = 'owner'
         WHERE username = (SELECT username FROM users ORDER BY created_at ASC, username ASC LIMIT 1)`,
      );
    }
    bootstrapOwnerChecked = true;
  } catch (e) {
    console.warn('[neon] bootstrap owner check failed:', e?.message || e);
  }
}

async function handleRegister(req, res) {
  const { email, password, username: requestedUsername } = req.body || {};
  const normalizedEmail = String(email || '')
    .trim()
    .toLowerCase();
  const emailName = normalizedEmail
    .split('@')[0]
    .replace(/[^A-Za-z0-9_]/g, '_')
    .slice(0, 24);
  const normalizedUsername = String(requestedUsername || emailName || '').trim();
  if (!normalizedEmail || !password)
    return res.status(400).json({ error: 'Email and password required' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail))
    return res.status(400).json({ error: 'Enter a valid email address' });
  if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
    return res.status(400).json({ error: 'Password must be 6–128 characters' });
  }
  if (!/^[A-Za-z0-9_]{3,24}$/.test(normalizedUsername)) {
    return res
      .status(400)
      .json({ error: 'Username must be 3–24 letters, numbers, or underscores' });
  }
  if (isReservedUsername(normalizedUsername)) {
    return res.status(400).json({ error: 'That username is reserved' });
  }
  try {
    const existing = await neon.queryOne(
      'SELECT username FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($2) LIMIT 1',
      [normalizedUsername, normalizedEmail],
    );
    if (existing) return res.status(409).json({ error: 'Username or email is already registered' });

    const result = await neon.signUp(normalizedEmail, password, { name: normalizedUsername });
    const error = authError(result);
    if (error)
      return res.status(error.status || 400).json({ error: error.message || 'Sign up failed' });
    const payload = authPayload(result);
    if (!payload.user) return res.status(502).json({ error: 'Sign up did not return a user' });

    const profile = await neon.queryOne(
      `INSERT INTO users (username, display_name, email, password_hash, role)
       VALUES ($1, $1, $2, 'neon-auth', $3) RETURNING ${USER_COLUMNS}`,
      [normalizedUsername, normalizedEmail, await roleForNewAccount()],
    );
    const response = await authResponse(result, profile);
    res.json(await attachDurableSession(response, profile.username));
  } catch (e) {
    if (neon.isTransientError(e)) {
      console.error('[auth] register unavailable:', e.message);
      return res.status(503).json({
        error: 'Account service is temporarily unavailable. Please try again in a moment.',
        retryable: true,
      });
    }
    res.status(400).json({ error: e.message || 'Sign up failed' });
  }
}

async function handleLogin(req, res) {
  const { email: identifier, password } = req.body || {};
  const value = String(identifier || '').trim();
  if (!value || !password)
    return res.status(400).json({ error: 'Username or email and password are required' });
  try {
    let profile = await neon.queryOne(
      `SELECT ${USER_COLUMNS} FROM users WHERE lower(email) = lower($1) OR lower(username) = lower($2)
       ORDER BY updated_at DESC LIMIT 1`,
      [value, value],
    );
    const email = profile?.email || value;
    const result = await neon.signIn(email, password);
    const error = authError(result);
    if (error) return res.status(401).json({ error: 'Invalid email or password' });
    const payload = authPayload(result);
    if (!payload.user) return res.status(502).json({ error: 'Sign in did not return a user' });

    if (!profile) {
      const fallbackName = String(payload.user.name || payload.user.email || value.split('@')[0])
        .replace(/[^A-Za-z0-9_]/g, '_')
        .slice(0, 24);
      const username = await deriveUniqueUsername(fallbackName, payload.user.id);
      profile = await neon.queryOne(
        `INSERT INTO users (username, display_name, email, password_hash, role)
         VALUES ($1, $1, $2, 'neon-auth', $3)
         ON CONFLICT (email) DO UPDATE SET updated_at = EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
         RETURNING ${USER_COLUMNS}`,
        [username, payload.user.email || email, await roleForNewAccount()],
      );
    }
    const response = await attachDurableSession(
      await authResponse(result, profile),
      profile.username,
    );
    let ban = null;
    try {
      ban = await activeBan(profile.username);
    } catch (_) {}
    if (ban) {
      return res.status(403).json({
        error: 'Your account is banned',
        code: 'banned',
        detail: ban.reason || '',
        ban,
        user: response.user,
        session: response.session,
        token: response.token,
      });
    }
    res.json(response);
  } catch (e) {
    if (neon.isTransientError(e)) {
      console.error('[auth] login unavailable:', e.message);
      return res.status(503).json({
        error: 'Sign in is temporarily unavailable. Please try again in a moment.',
        retryable: true,
      });
    }
    res.status(401).json({ error: 'Invalid email or password' });
  }
}

function requestToken(req) {
  const header = String(req.headers.authorization || '');
  return header.startsWith('Bearer ') ? header.slice(7).trim() : null;
}

app.post('/__sb__/auth/signup', express.json(), handleRegister);
app.post('/__sb__/auth/signin', express.json(), handleLogin);

async function destroySession(token) {
  if (!token) return;
  sessionCache.delete(token);
  if (token.startsWith(APP_TOKEN_PREFIX)) {
    try {
      await revokeAppSession(token);
    } catch (e) {
      console.error('[sessions] revoke failed:', e.message);
    }
    return;
  }
  try {
    await neon.signOut(token);
  } catch (e) {
    console.warn('[auth] sign out failed:', e.message);
  }
}

app.post('/__sb__/auth/signout', async (req, res) => {
  try {
    await destroySession(requestToken(req));
    res.json({ ok: true });
  } catch (e) {
    res.json({ ok: true });
  }
});

app.post('/__sb__/auth/register', express.json(), handleRegister);

app.post('/__sb__/auth/login', express.json(), handleLogin);

// Auth pages are POST-only APIs; a browser hitting these URLs directly should
// land on the real sign-in screen instead of a bare 404.
app.get(
  ['/__sb__/auth/login', '/__sb__/auth/signin', '/__sb__/auth/register', '/__sb__/auth/signup'],
  (req, res) => {
    res.redirect(302, '/auth');
  },
);

app.post('/__sb__/auth/logout', async (req, res) => {
  try {
    await destroySession(requestToken(req));
    res.json({ ok: true });
  } catch (e) {
    res.json({ ok: true });
  }
});

app.get('/__sb__/auth/session', async (req, res) => {
  const token = requestToken(req);
  if (!token) return res.json({ ok: true, session: null, user: null });
  try {
    const session = await verifiedSession(token);
    if (!session?.user) return res.json({ ok: true, session: null, user: null });
    let profile = null;
    try {
      profile = await findProfile(session.user);
    } catch (_) {}
    res.json({
      ok: true,
      session,
      user: profile ? { ...session.user, ...publicUser(profile, true) } : session.user,
    });
  } catch (e) {
    res.status(503).json({ error: 'Session check unavailable' });
  }
});

app.get('/__sb__/auth/user', async (req, res) => {
  const token = requestToken(req);
  if (!token) return res.json({ ok: true, user: null });
  try {
    const session = await verifiedSession(token);
    if (!session?.user) return res.json({ ok: true, user: null });
    let profile = null;
    try {
      profile = await findProfile(session.user);
    } catch (_) {}
    res.json({
      ok: true,
      user: profile ? { ...session.user, ...publicUser(profile, true) } : session.user,
    });
  } catch (e) {
    res.status(503).json({ error: 'Session check unavailable' });
  }
});

// ---------------------------------------------------------------------------
// Request authentication and authorization
// ---------------------------------------------------------------------------
const sessionCache = new Map();

async function verifiedSession(token) {
  if (!token) return null;
  if (token.startsWith(APP_TOKEN_PREFIX)) {
    try {
      const username = await resolveAppSession(token);
      return username ? { user: { name: username, username }, session: { token } } : null;
    } catch (e) {
      console.error('[sessions] lookup failed:', e.message);
      throw e;
    }
  }
  const cached = sessionCache.get(token);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const value = await neon.getSession(token);
  if (value) sessionCache.set(token, { value, expiresAt: Date.now() + 30000 });
  else sessionCache.delete(token);
  return value;
}

function moderator(user) {
  const role = String(user?.role || '').toLowerCase();
  const username = String(user?.username || '').toLowerCase();
  return (
    role === 'owner' ||
    role === 'mod' ||
    role === 'admin' ||
    username === 'owner' ||
    username === 'admin'
  );
}

// IP bans are enforced before any authenticated endpoint. Only the minimal
// self-service surface needed to sign in, view the ban and appeal stays open.
const IP_BAN_ALLOW = new Set([
  '/health',
  '/ip-ban/check-self',
  '/auth/maintenance',
  '/push/vapid-public-key',
  '/appeals',
  '/auth/login',
  '/auth/signin',
  '/auth/logout',
  '/auth/session',
  '/auth/user',
]);
function ipBanExempt(req) {
  if (IP_BAN_ALLOW.has(req.path)) return true;
  if (req.method === 'GET' && req.path === '/auth/me') return true;
  if (req.method === 'GET' && req.path.startsWith('/auth/bans/')) return true;
  return false;
}

// The minimal surface a banned-but-signed-in account still needs: read its own
// profile, view the ban, submit/list appeals, and sign out.
function banSelfServicePath(req) {
  if (IP_BAN_ALLOW.has(req.path)) return true;
  if (req.method === 'GET' && req.path === '/auth/me') return true;
  if (req.method === 'GET' && req.path.startsWith('/auth/bans')) return true;
  return false;
}

// ============================================================================
// Smart AI-style ban & VPN detection system
// ============================================================================

// Known VPN / proxy / tunnel / datacenter IP ranges (common public blocks).
// These are used for heuristic detection when no external IP intelligence
// service is configured. Entries are CIDR strings.
const VPN_NETWORKS = [
  // DigitalOcean
  '104.131.0.0/16',
  '104.236.0.0/16',
  '138.197.0.0/16',
  '146.148.0.0/16',
  '157.230.0.0/16',
  '159.203.0.0/16',
  '159.89.0.0/16',
  '161.35.0.0/16',
  '164.90.0.0/16',
  '164.92.0.0/16',
  '165.227.0.0/16',
  '167.172.0.0/16',
  '167.71.0.0/16',
  '167.86.0.0/16',
  '168.235.0.0/16',
  // AWS / EC2
  '13.0.0.0/8',
  '18.0.0.0/8',
  '34.0.0.0/8',
  '35.0.0.0/8',
  '44.0.0.0/8',
  '46.0.0.0/8',
  '52.0.0.0/8',
  '54.0.0.0/8',
  '100.64.0.0/10',
  '3.0.0.0/8',
  '5.0.0.0/8',
  // Google Cloud
  '34.0.0.0/8',
  '35.0.0.0/8',
  '104.154.0.0/16',
  '104.196.0.0/14',
  '130.211.0.0/16',
  '146.148.0.0/17',
  '35.192.0.0/12',
  '216.239.32.0/19',
  // Microsoft Azure
  '13.0.0.0/8',
  '20.0.0.0/8',
  '40.0.0.0/8',
  '52.0.0.0/8',
  '51.0.0.0/8',
  '23.96.0.0/13',
  '13.64.0.0/11',
  '13.96.0.0/11',
  // Common VPN / proxy provider blocks (heuristic)
  '185.0.0.0/7',
  '185.80.0.0/15',
  '185.100.0.0/16',
  '185.156.0.0/16',
  '185.161.0.0/16',
  '185.186.0.0/16',
  '185.195.0.0/16',
  '185.206.0.0/16',
  '185.220.0.0/16',
  '185.248.0.0/17',
  // TOR exit node heuristics (broad, not exhaustive)
  '185.220.100.0/24',
  '185.220.101.0/24',
  '46.29.0.0/16',
];

// IPv6 datacenter / VPN ranges (common prefixes)
const VPN_IPV6_NETWORKS = [
  '2400:',
  '2600:',
  '2604:',
  '2607:',
  '2620:',
  '2a00:',
  '2a01:',
  '2a02:',
  '2a03:',
  '2a04:',
  '2a05:',
  '2404:',
  '2406:',
  '2408:',
  '240a:',
  '240c:',
  '240e:',
  '240f:',
  '240d:',
  '2410:',
  '2412:',
];

function parseCidr(cidr) {
  const [ip, bits] = cidr.split('/');
  const prefix = bits ? Number(bits) : ip.includes(':') ? 128 : 32;
  if (ip.includes(':')) {
    const parts = ip.split(':').map(p => parseInt(p, 16) || 0);
    while (parts.length < 8) parts.push(0);
    const ipInt = BigInt(parts.reduce((acc, p) => (acc << 16n) + BigInt(p), 0n));
    const mask = prefix >= 128 ? ~0n : ~0n << BigInt(128 - prefix);
    return { ipInt, mask, prefix };
  }
  const octets = ip.split('.').map(Number);
  const ipInt = BigInt(octets[0] * 16777216 + octets[1] * 65536 + octets[2] * 256 + octets[3]);
  const mask = prefix >= 32 ? ~0n : ~0n << BigInt(32 - prefix);
  return { ipInt, mask, prefix };
}

function ipInCidr(ip, cidr) {
  const { ipInt, mask } = parseCidr(cidr);
  let target;
  if (ip.includes(':')) {
    const parts = ip.split(':').map(p => parseInt(p, 16) || 0);
    while (parts.length < 8) parts.push(0);
    target = BigInt(parts.reduce((acc, p) => (acc << 16n) + BigInt(p), 0n));
  } else {
    const octets = ip.split('.').map(Number);
    target = BigInt(octets[0] * 16777216 + octets[1] * 65536 + octets[2] * 256 + octets[3]);
  }
  return (target & mask) === (ipInt & mask);
}

function isVpnOrDatacenterIp(ip) {
  if (!ip || ip === 'unknown') return { vpn: false, datacenter: false, reason: null };
  if (ip.includes(':')) {
    for (const prefix of VPN_IPV6_NETWORKS) {
      if (ip.toLowerCase().startsWith(prefix.toLowerCase())) {
        return { vpn: true, datacenter: true, reason: 'IPv6 datacenter/VPS range' };
      }
    }
    return { vpn: false, datacenter: false, reason: null };
  }
  for (const cidr of VPN_NETWORKS) {
    try {
      if (ipInCidr(ip, cidr)) {
        return { vpn: true, datacenter: true, reason: 'Known VPN/datacenter IP range' };
      }
    } catch (e) {}
  }
  return { vpn: false, datacenter: false, reason: null };
}

// Common VPN/TOR/proxy headers and fingerprints
const VPN_HEADERS = [
  'x-forwarded-for',
  'x-real-ip',
  'x-original-forwarded-for',
  'x-client-ip',
  'x-remote-ip',
  'x-remote-addr',
  'via',
  'forwarded',
  'proxy-connection',
];

function detectVpnHeaders(req) {
  const headers = req.headers || {};
  const hits = [];
  for (const h of VPN_HEADERS) {
    if (headers[h]) hits.push(h);
  }
  if (headers['via']) hits.push('via');
  if (headers['x-tor']) hits.push('x-tor');
  return hits;
}

// ============================================================================
// AI risk scoring
// ============================================================================

async function getRiskScore(entityType, entityId) {
  try {
    const row = await neon.queryOne(
      'SELECT * FROM ai_risk_scores WHERE entity_type = $1 AND entity_id = $2',
      [entityType, entityId],
    );
    if (!row) return { score: 0, level: 'low', signals: {} };
    return {
      score: Number(row.score || 0),
      level: String(row.level || 'low'),
      signals: row.signals || {},
    };
  } catch (e) {
    return { score: 0, level: 'low', signals: {} };
  }
}

async function incrementRiskScore(entityType, entityId, delta, signal, signalValue) {
  // Atomic increment. The previous read-modify-write lost concurrent updates
  // (multiple requests scoring the same entity clobbered each other).
  const add = Math.max(0, Math.floor(Number(delta) || 0));
  const now = Date.now();
  try {
    const row = await neon.queryOne(
      `INSERT INTO ai_risk_scores (entity_type, entity_id, score, level, signals, updated_at)
       VALUES ($1, $2, LEAST(100, $3::int),
         CASE WHEN LEAST(100, $3::int) >= 90 THEN 'critical'
              WHEN LEAST(100, $3::int) >= 70 THEN 'high'
              WHEN LEAST(100, $3::int) >= 40 THEN 'medium'
              ELSE 'low' END,
         jsonb_build_object($4::text, $5::jsonb, 'updated_at', $6::bigint), $6)
       ON CONFLICT (entity_type, entity_id) DO UPDATE SET
         score = LEAST(100, ai_risk_scores.score + $3::int),
         level = CASE WHEN LEAST(100, ai_risk_scores.score + $3::int) >= 90 THEN 'critical'
                      WHEN LEAST(100, ai_risk_scores.score + $3::int) >= 70 THEN 'high'
                      WHEN LEAST(100, ai_risk_scores.score + $3::int) >= 40 THEN 'medium'
                      ELSE 'low' END,
         signals = COALESCE(ai_risk_scores.signals, '{}'::jsonb) || EXCLUDED.signals,
         updated_at = EXCLUDED.updated_at
       RETURNING score, level`,
      [
        entityType,
        entityId,
        add,
        String(signal),
        JSON.stringify(signalValue === undefined ? null : signalValue),
        now,
      ],
    );
    return { score: Number(row?.score || 0), level: String(row?.level || 'low') };
  } catch (e) {
    console.warn('[risk] incrementRiskScore failed:', e.message);
    return { score: 0, level: 'low' };
  }
}

async function trackIpReputation(ip, info = {}) {
  if (!ip || ip === 'unknown') return;
  try {
    const now = Date.now();
    const vpnHit = info.vpn ? 1 : 0;
    const dcHit = info.datacenter ? 1 : 0;
    // Single atomic upsert — a read-then-insert races when concurrent requests
    // arrive from a new address and both miss the row.
    await neon.execute(
      `INSERT INTO ip_reputation (ip, abuse_count, vpn_hits, datacenter_hits, first_seen, last_seen, last_country, last_asn, meta, updated_at)
       VALUES ($1, $2, $3, $4, $5, $5, $6, $7, $8::jsonb, $5)
       ON CONFLICT (ip) DO UPDATE SET
         abuse_count = ip_reputation.abuse_count + EXCLUDED.abuse_count,
         vpn_hits = ip_reputation.vpn_hits + EXCLUDED.vpn_hits,
         datacenter_hits = ip_reputation.datacenter_hits + EXCLUDED.datacenter_hits,
         last_seen = EXCLUDED.last_seen,
         last_country = COALESCE(EXCLUDED.last_country, ip_reputation.last_country),
         last_asn = COALESCE(EXCLUDED.last_asn, ip_reputation.last_asn),
         meta = COALESCE(ip_reputation.meta, '{}'::jsonb) || EXCLUDED.meta,
         updated_at = EXCLUDED.updated_at`,
      [
        ip,
        Number(info.abuse) || 0,
        vpnHit,
        dcHit,
        now,
        info.country || null,
        info.asn || null,
        JSON.stringify(info.meta || {}),
      ],
    );
  } catch (e) {
    console.warn('[risk] trackIpReputation failed:', e.message);
  }
}

async function trackDeviceHistory(fingerprint, ip, username) {
  if (!fingerprint || !ip) return;
  try {
    const now = Date.now();
    // Atomic upsert: concurrent first-time requests for the same device+IP
    // would otherwise both insert and collide on (fingerprint, ip).
    await neon.execute(
      `INSERT INTO device_history (fingerprint, ip, username, first_seen, last_seen, seen_count)
       VALUES ($1, $2, $3, $4, $4, 1)
       ON CONFLICT (fingerprint, ip) DO UPDATE SET
         last_seen = EXCLUDED.last_seen,
         seen_count = device_history.seen_count + 1,
         username = COALESCE(EXCLUDED.username, device_history.username)`,
      [fingerprint, ip, username || null, now],
    );
  } catch (e) {
    console.warn('[risk] trackDeviceHistory failed:', e.message);
  }
}

async function logBanEvent(username, ip, fingerprint, eventType, reason, meta) {
  try {
    await neon.execute(
      `INSERT INTO ban_events (username, ip, fingerprint, event_type, reason, meta, created_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
      [
        username || null,
        ip || null,
        fingerprint || null,
        eventType,
        reason || null,
        JSON.stringify(meta || {}),
        Date.now(),
      ],
    );
  } catch (e) {
    console.warn('[ban-events] logBanEvent failed:', e.message);
  }
}

async function addToNetworkCluster(clusterKey, member) {
  try {
    // Atomic upsert; the previous read-then-insert raced under concurrent
    // requests and hit the UNIQUE(cluster_key) constraint.
    await neon.execute(
      `INSERT INTO network_clusters (cluster_key, members, score, created_at, updated_at)
       VALUES ($1, jsonb_build_array($2::jsonb), 3, $3, $3)
       ON CONFLICT (cluster_key) DO UPDATE SET
         members = CASE
           WHEN network_clusters.members @> jsonb_build_array(EXCLUDED.members -> 0)
             THEN network_clusters.members
           ELSE network_clusters.members || (EXCLUDED.members -> 0)
         END,
         score = LEAST(100, network_clusters.score + 5),
         updated_at = EXCLUDED.updated_at`,
      [clusterKey, JSON.stringify(member), Date.now()],
    );
  } catch (e) {
    console.warn('[clusters] addToNetworkCluster failed:', e.message);
  }
}

// ============================================================================
// Stricter IP ban enforcement
// ============================================================================

const IP_BAN_CACHE_TTL = 5 * 1000;
const fpBanCache = new Map();
const ipBanCache = new Map();
const vpnBlockCache = new Map();
const VPn_BLOCK_CACHE_TTL = 30 * 1000;
let ipBanTableMissing = false;
let vpnBlockTableMissing = false;

// Account bans cannot be enforced in the pre-auth IP middleware (req.user is
// not populated yet), so the authenticated middleware checks them separately.
// A short cache keeps that to one query per account per few seconds.
const accountBanCache = new Map();
const ACCOUNT_BAN_CACHE_TTL = 5 * 1000;

function invalidateAccountBan(username) {
  const key = String(username || '')
    .trim()
    .toLowerCase();
  if (key) accountBanCache.delete(key);
}

async function activeBanCached(username) {
  const key = String(username || '')
    .trim()
    .toLowerCase();
  if (!key) return null;
  const cached = accountBanCache.get(key);
  if (cached && Date.now() - cached.at < ACCOUNT_BAN_CACHE_TTL) return cached.ban;
  const ban = await activeBan(key);
  if (accountBanCache.size > 2000) accountBanCache.clear();
  accountBanCache.set(key, { at: Date.now(), ban: ban || null });
  return ban || null;
}

// Tracking writes (IP reputation, device history) are valuable but must not run
// on every polled request — that inflates counters and hammers the database.
const trackingSeenAt = new Map();
function shouldTrack(key, ttl = 5 * 60 * 1000) {
  const now = Date.now();
  const last = trackingSeenAt.get(key);
  if (last && now - last < ttl) return false;
  if (trackingSeenAt.size > 5000) trackingSeenAt.clear();
  trackingSeenAt.set(key, now);
  return true;
}

// Blocked requests can arrive in a tight retry loop. Log and score the first
// hit in a window, not every repeated attempt.
const banHitSeenAt = new Map();
function shouldLogBanHit(key, ttl = 60 * 1000) {
  const now = Date.now();
  const last = banHitSeenAt.get(key);
  if (last && now - last < ttl) return false;
  if (banHitSeenAt.size > 2000) banHitSeenAt.clear();
  banHitSeenAt.set(key, now);
  return true;
}

// vpn_blocks historically had no uniqueness constraint, which made the manual
// block's "ON CONFLICT (ip)" fail outright and let auto-blocks duplicate. Add
// the partial unique index lazily so fresh databases work without a migration.
let vpnBlockIndexReady = null;
function ensureVpnBlockIndex() {
  if (vpnBlockIndexReady) return vpnBlockIndexReady;
  vpnBlockIndexReady = (async () => {
    try {
      await neon.query(
        `CREATE TABLE IF NOT EXISTS vpn_blocks (
           id BIGSERIAL PRIMARY KEY,
           ip TEXT NOT NULL,
           network_cidr TEXT,
           asn TEXT,
           asn_name TEXT,
           reason TEXT NOT NULL,
           type TEXT NOT NULL DEFAULT 'vpn',
           blocked_by TEXT DEFAULT 'system',
           blocked_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000,
           expires_at BIGINT,
           is_permanent BOOLEAN DEFAULT true,
           is_active BOOLEAN DEFAULT true
         )`,
      );
      await neon.query(
        `DELETE FROM vpn_blocks a USING vpn_blocks b
         WHERE a.id < b.id AND a.ip = b.ip AND a.is_active = true AND b.is_active = true`,
      );
      await neon.query(
        'CREATE UNIQUE INDEX IF NOT EXISTS uq_vpn_blocks_active_ip ON vpn_blocks (ip) WHERE is_active = true',
      );
    } catch (e) {
      vpnBlockIndexReady = null;
      console.warn('[schema] vpn_blocks index bootstrap failed:', e.message);
    }
  })();
  return vpnBlockIndexReady;
}

async function activeVpnBlock(ip) {
  if (!ip || ip === 'unknown' || vpnBlockTableMissing) return null;
  const cached = vpnBlockCache.get(ip);
  if (cached && Date.now() - cached.at < VPn_BLOCK_CACHE_TTL) return cached.ban;
  await ensureVpnBlockIndex();
  try {
    const ban = await neon.queryOne(
      'SELECT * FROM vpn_blocks WHERE ip = $1 AND is_active = true AND (expires_at IS NULL OR expires_at > $2) ORDER BY blocked_at DESC LIMIT 1',
      [ip, Date.now()],
    );
    if (vpnBlockCache.size > 1000) vpnBlockCache.clear();
    vpnBlockCache.set(ip, { at: Date.now(), ban: ban || null });
    return ban || null;
  } catch (e) {
    if (e?.code === '42P01') {
      vpnBlockTableMissing = true;
      return null;
    }
    return null;
  }
}

async function activeIpBan(ip) {
  if (!ip || ip === 'unknown' || ipBanTableMissing) return null;
  const cached = ipBanCache.get(ip);
  if (cached && Date.now() - cached.at < IP_BAN_CACHE_TTL) return cached.ban;
  try {
    const ban = await neon.queryOne(
      'SELECT * FROM ip_bans WHERE ip = $1 AND is_active = true AND (expires_at IS NULL OR expires_at > $2) ORDER BY created_at DESC LIMIT 1',
      [ip, Date.now()],
    );
    if (ipBanCache.size > 1000) ipBanCache.clear();
    ipBanCache.set(ip, { at: Date.now(), ban: ban || null });
    return ban || null;
  } catch (e) {
    if (e?.code === '42P01') {
      ipBanTableMissing = true;
      return null;
    }
    if (neon.isTransientError && neon.isTransientError(e)) return null;
    throw e;
  }
}

async function activeHardwareBan(fingerprint) {
  if (!fingerprint || ipBanTableMissing) return null;
  const cached = fpBanCache.get(fingerprint);
  if (cached && Date.now() - cached.at < IP_BAN_CACHE_TTL) return cached.ban;
  try {
    const ban = await neon.queryOne(
      'SELECT * FROM ip_bans WHERE fingerprint = $1 AND is_active = true AND (expires_at IS NULL OR expires_at > $2) ORDER BY created_at DESC LIMIT 1',
      [fingerprint, Date.now()],
    );
    if (fpBanCache.size > 1000) fpBanCache.clear();
    fpBanCache.set(fingerprint, { at: Date.now(), ban: ban || null });
    return ban || null;
  } catch (e) {
    if (e?.code === '42P01') {
      ipBanTableMissing = true;
      return null;
    }
    if (neon.isTransientError && neon.isTransientError(e)) return null;
    throw e;
  }
}

// ============================================================================
// Auto Moderation System
// ============================================================================

const AUTO_MOD_COOLDOWN = new Map(); // username -> last action timestamp
const AUTO_MOD_ACTION_TTL = 60 * 1000; // 1 minute cooldown between auto actions per user

async function getAutoModConfig() {
  try {
    const row = await neon.queryOne('SELECT * FROM auto_mod_config WHERE id = 1');
    return row || {};
  } catch (e) {
    return {};
  }
}

function hashStr(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 32);
}

async function trackAutoModMessage(username, ip, fingerprint, text) {
  const now = Date.now();
  const hash = hashStr(
    String(text || '')
      .trim()
      .toLowerCase()
      .slice(0, 200),
  );
  const mentionCount = (String(text || '').match(/@\w+/g) || []).length;
  const linkCount = (String(text || '').match(/https?:\/\/[^\s]+/g) || []).length;
  try {
    await neon.execute(
      `INSERT INTO auto_mod_messages (username, ip, fingerprint, message_hash, message_length, mention_count, link_count, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        username,
        ip || null,
        fingerprint || null,
        hash,
        String(text || '').length,
        mentionCount,
        linkCount,
        now,
      ],
    );
    // Clean old entries (older than 2 minutes)
    await neon.execute('DELETE FROM auto_mod_messages WHERE created_at < $1', [now - 120000]);
  } catch (e) {
    console.warn('[auto-mod] track message failed:', e.message);
  }
}

async function countRecentMessages(username, ip, fingerprint, windowMs = 60000) {
  const now = Date.now();
  const since = now - windowMs;
  try {
    const rows = await neon.query(
      `SELECT * FROM auto_mod_messages WHERE created_at >= $1
       AND (username = $2 OR ip = $3 OR fingerprint = $4)
       ORDER BY created_at DESC`,
      [since, username || null, ip || null, fingerprint || null],
    );
    return rows || [];
  } catch (e) {
    return [];
  }
}

async function countDuplicateMessages(messageHash, windowMs = 10000) {
  const now = Date.now();
  const since = now - windowMs;
  try {
    const rows = await neon.query(
      'SELECT * FROM auto_mod_messages WHERE message_hash = $1 AND created_at >= $2',
      [messageHash, since],
    );
    return (rows || []).length;
  } catch (e) {
    return 0;
  }
}

async function logAutoModAction(username, ip, fingerprint, actionType, reason, durationMs) {
  try {
    await neon.execute(
      `INSERT INTO auto_mod_actions (username, ip, fingerprint, action_type, reason, triggered_by, duration_ms, created_at)
       VALUES ($1, $2, $3, $4, $5, 'system', $6, $7)`,
      [
        username,
        ip || null,
        fingerprint || null,
        actionType,
        reason || null,
        durationMs || null,
        Date.now(),
      ],
    );
    await recordChange('auto_mod_actions', 'create', username, 'system', {
      actionType,
      reason,
      username,
      ip,
      fingerprint,
    });
  } catch (e) {
    console.warn('[auto-mod] log action failed:', e.message);
  }
}

async function canAutoAct(username) {
  const now = Date.now();
  const last = AUTO_MOD_COOLDOWN.get(username);
  if (last && now - last < AUTO_MOD_ACTION_TTL) return false;
  AUTO_MOD_COOLDOWN.set(username, now);
  if (AUTO_MOD_COOLDOWN.size > 5000) {
    for (const [k, v] of AUTO_MOD_COOLDOWN) {
      if (now - v > AUTO_MOD_ACTION_TTL * 2) AUTO_MOD_COOLDOWN.delete(k);
    }
  }
  return true;
}

async function runAutoModChecks(username, ip, fingerprint, text) {
  const config = await getAutoModConfig();
  if (config.enabled === false) return null;

  const now = Date.now();
  const msgLen = String(text || '').length;
  const mentionCount = (String(text || '').match(/@\w+/g) || []).length;
  const linkCount = (String(text || '').match(/https?:\/\/[^\s]+/g) || []).length;
  const hash = hashStr(
    String(text || '')
      .trim()
      .toLowerCase()
      .slice(0, 200),
  );

  // Track the message
  await trackAutoModMessage(username, ip, fingerprint, text);

  // Get recent messages for this user/IP/device
  const recent = await countRecentMessages(username, ip, fingerprint, 60000);
  const recentCount = recent.length;

  // Count duplicates in short window
  const dupCount = await countDuplicateMessages(hash, 10000);

  // Determine violations
  const violations = [];

  // Spam: too many messages in window
  const msgThreshold = Number(config.auto_mute_threshold || 5);
  if (recentCount >= msgThreshold) {
    violations.push({
      type: 'spam',
      severity: 'high',
      reason: `Sent ${recentCount} messages in 60s`,
    });
  }

  // Duplicate messages
  if (dupCount >= 3) {
    violations.push({
      type: 'duplicate',
      severity: 'high',
      reason: `Sent ${dupCount} duplicate messages`,
    });
  }

  // Too many mentions
  const maxMentions = Number(config.max_mentions_per_message || 10);
  if (mentionCount > maxMentions) {
    violations.push({
      type: 'mentions',
      severity: 'medium',
      reason: `${mentionCount} mentions in one message`,
    });
  }

  // Too many links
  const maxLinks = Number(config.max_links_per_message || 5);
  if (linkCount > maxLinks) {
    violations.push({
      type: 'links',
      severity: 'medium',
      reason: `${linkCount} links in one message`,
    });
  }

  // Very long message (possible paste spam)
  const maxLen = Number(config.spam_message_max_length || 4000);
  if (msgLen > maxLen) {
    violations.push({
      type: 'length',
      severity: 'medium',
      reason: `Message ${msgLen} chars (max ${maxLen})`,
    });
  }

  if (violations.length === 0) return null;

  // Determine auto-mod action based on severity and risk score
  const risk = await getRiskScore('account', username);
  const topSeverity = violations.reduce((max, v) => {
    const order = { low: 0, medium: 1, high: 2 };
    return order[v.severity] > order[max.severity] ? v : max;
  }, violations[0]);

  let action = null;
  const canAct = await canAutoAct(username);

  if (!canAct) return null; // Respect cooldown

  // Auto-mute: spam/duplicate/mention/length violations
  if (
    config.auto_mute_enabled !== false &&
    (topSeverity.type === 'spam' ||
      topSeverity.type === 'duplicate' ||
      topSeverity.type === 'mentions' ||
      topSeverity.type === 'links' ||
      topSeverity.type === 'length')
  ) {
    const muteDur = Number(config.auto_mute_duration_ms || 600000);
    action = {
      type: 'mute',
      duration: muteDur,
      reason: `Auto-muted: ${topSeverity.reason}`,
      violations,
    };
  }
  // Auto-ban: high severity spam or critical risk
  else if (
    config.auto_ban_enabled !== false &&
    topSeverity.severity === 'high' &&
    risk.score >= 70
  ) {
    const banDur = Number(config.auto_ban_duration_ms || 86400000);
    action = {
      type: 'ban',
      duration: banDur,
      reason: `Auto-banned: ${topSeverity.reason}`,
      violations,
    };
  }
  // Auto-kick: medium-high severity without critical risk
  else if (config.auto_kick_enabled !== false && topSeverity.severity === 'high') {
    action = {
      type: 'kick',
      duration: null,
      reason: `Auto-kicked: ${topSeverity.reason}`,
      violations,
    };
  }
  // Auto-freeze: extreme risk
  else if (config.auto_freeze_enabled === true && risk.score >= 90) {
    action = {
      type: 'freeze',
      duration: null,
      reason: `Auto-frozen: critical risk score (${risk.score})`,
      violations,
    };
  }

  if (!action) return { violations, action: null };

  // Execute the auto-mod action
  try {
    if (action.type === 'mute') {
      await neon.queryOne(
        `INSERT INTO mutes (username, reason, expires_at, muted_by, is_active, created_at, updated_at)
         VALUES ($1, $2, $3, 'system', true, $4, $4)
         ON CONFLICT (username) DO UPDATE SET reason = EXCLUDED.reason, expires_at = EXCLUDED.expires_at,
           muted_by = EXCLUDED.muted_by, is_active = true, created_at = EXCLUDED.created_at,
           updated_at = EXTRACT(EPOCH FROM NOW())::BIGINT * 1000`,
        [username, action.reason, action.duration ? now + action.duration : null, now],
      );
      await incrementRiskScore('account', username, 25, 'auto_mute', { reason: action.reason });
      await logAutoModAction(username, ip, fingerprint, 'mute', action.reason, action.duration);
    } else if (action.type === 'ban') {
      await neon.queryOne(
        `WITH cleared AS (UPDATE bans SET is_active = false WHERE username = $1 AND is_active = true)
         INSERT INTO bans (username, reason, is_permanent, expires_at, banned_by, is_active, created_at)
         VALUES ($1, $2, $3, $4, 'system', true, $5)
         RETURNING *`,
        [
          username,
          action.reason,
          !action.duration,
          action.duration ? now + action.duration : null,
          now,
        ],
      );
      await incrementRiskScore('account', username, 50, 'auto_ban', { reason: action.reason });
      await logAutoModAction(username, ip, fingerprint, 'ban', action.reason, action.duration);
      invalidateAccountBan(username);
    } else if (action.type === 'freeze') {
      await neon.queryOne(
        `INSERT INTO frozen_users (username, reason, frozen_by, created_at)
         VALUES ($1, $2, 'system', $3)
         ON CONFLICT (username) DO UPDATE SET reason = EXCLUDED.reason, frozen_by = EXCLUDED.frozen_by, created_at = EXCLUDED.created_at`,
        [username, action.reason, now],
      );
      await incrementRiskScore('account', username, 30, 'auto_freeze', { reason: action.reason });
      await logAutoModAction(username, ip, fingerprint, 'freeze', action.reason, null);
    }
    // Kick is handled client-side via RT.on('kick'); we log it here
    if (action.type === 'kick') {
      await incrementRiskScore('account', username, 20, 'auto_kick', { reason: action.reason });
      await logAutoModAction(username, ip, fingerprint, 'kick', action.reason, null);
    }

    await recordChange('auto_mod_actions', 'create', username, 'system', {
      action: action.type,
      reason: action.reason,
    });

    // Broadcast auto-mod action to clients
    try {
      const RT = globalThis.__sbRT || {};
      if (typeof RT.broadcast === 'function') {
        RT.broadcast('auto-mod-action', { username, action: action.type, reason: action.reason });
      }
    } catch (_) {}

    return { violations, action };
  } catch (e) {
    console.error('[auto-mod] execute action failed:', e.message);
    return { violations, action: null, error: e.message };
  }
}

async function enforceStrictIpBan(req) {
  const ip = req.clientIp;
  const fingerprint = req.clientFp;
  const username = (req.user && req.user.username) || null;

  // 1. VPN/datacenter IP automatic block (stricter)
  if (ip && ip !== 'unknown') {
    const vpnInfo = isVpnOrDatacenterIp(ip);
    const vpnBlock = await activeVpnBlock(ip);
    if (vpnInfo.vpn || vpnBlock) {
      if (!vpnBlock) {
        // Auto-block the VPN IP for banned users only — strict mode
        await neon.execute(
          `INSERT INTO vpn_blocks (ip, reason, type, blocked_by, is_permanent, is_active, blocked_at)
           VALUES ($1, $2, 'vpn', 'system', true, true, $3)
           ON CONFLICT DO NOTHING`,
          [
            ip,
            `Auto-blocked VPN/datacenter IP: ${vpnInfo.reason || 'datacenter range'}`,
            Date.now(),
          ],
        );
        invalidateVpnBlock(ip);
      }
      if (shouldLogBanHit('vpn:' + ip)) {
        await logBanEvent(username, ip, fingerprint, 'vpn_ip_block', 'VPN/datacenter IP blocked', {
          vpnInfo,
        });
        await trackIpReputation(ip, {
          vpn: true,
          datacenter: vpnInfo.datacenter,
          reason: vpnInfo.reason,
        });
        if (username) await incrementRiskScore('account', username, 20, 'vpn_ip', ip);
        if (fingerprint) await incrementRiskScore('device', fingerprint, 20, 'vpn_ip', ip);
      }
      return {
        blocked: true,
        scope: 'vpn_network',
        code: 'vpn_blocked',
        error: 'VPN or proxy access is not allowed from this network',
        detail:
          'Your IP address is identified as a VPN, proxy, or datacenter. Access is restricted.',
        ip,
        fingerprint: fingerprint || null,
      };
    }
    if (shouldTrack('ip:' + ip)) await trackIpReputation(ip, { vpn: false, datacenter: false });
  }

  // 2. Direct IP ban
  const ipBan = await activeIpBan(ip);
  if (ipBan) {
    if (shouldLogBanHit('ipban:' + ip)) {
      await logBanEvent(username, ip, fingerprint, 'ip_ban_hit', 'Banned IP attempted access', {
        banId: ipBan.id,
      });
      await trackIpReputation(ip, { abuse: 1 });
      if (username) await incrementRiskScore('account', username, 40, 'ip_ban_hit', ip);
      if (fingerprint) await incrementRiskScore('device', fingerprint, 40, 'ip_ban_hit', ip);
    }
    return {
      blocked: true,
      scope: 'network',
      code: 'ip_banned',
      error: 'Your IP address is banned',
      detail: ipBan.reason || '',
      ip,
      fingerprint: fingerprint || null,
      ban: ipBan,
    };
  }

  // 3. Device fingerprint ban
  if (fingerprint) {
    const fpBan = await activeHardwareBan(fingerprint);
    if (fpBan) {
      if (shouldLogBanHit('devban:' + fingerprint)) {
        await logBanEvent(
          username,
          ip,
          fingerprint,
          'device_ban_hit',
          'Banned device attempted access',
          { banId: fpBan.id },
        );
        if (username)
          await incrementRiskScore('account', username, 40, 'device_ban_hit', fingerprint);
      }
      return {
        blocked: true,
        scope: 'device',
        code: 'ip_banned',
        error: 'This device is banned',
        detail: fpBan.reason || '',
        ip,
        fingerprint: fingerprint || null,
        ban: fpBan,
      };
    }
  }

  return { blocked: false };
}

function invalidateVpnBlock(ip) {
  const key = normalizeIp(ip);
  if (key) vpnBlockCache.delete(key);
}

app.use('/__sb__', async (req, res, next) => {
  req.clientIp = clientIp(req);
  req.clientFp = normalizeFingerprint(req.headers['x-sb-fp']);
  if (req.method === 'OPTIONS' || ipBanExempt(req)) return next();
  try {
    const enforcement = await enforceStrictIpBan(req);
    if (enforcement.blocked) {
      res.set('Cache-Control', 'no-store');
      return res.status(403).json({
        error: enforcement.error,
        code: enforcement.code,
        scope: enforcement.scope,
        ip: enforcement.ip,
        fingerprint: enforcement.fingerprint,
        detail: enforcement.detail,
        ban: enforcement.ban || null,
      });
    }
  } catch (e) {
    console.warn('[ip-ban] enforcement check failed:', e.message);
  }
  next();
});

app.use('/__sb__', async (req, res, next) => {
  if (
    (req.method === 'GET' && req.path === '/auth/maintenance') ||
    req.path === '/push/vapid-public-key' ||
    req.path === '/ip-ban/check-self'
  )
    return next();
  const token = requestToken(req);
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  let session;
  try {
    session = await verifiedSession(token);
  } catch (e) {
    return res.status(503).json({ error: 'Session check unavailable' });
  }
  if (!session?.user) return res.status(401).json({ error: 'Authentication required' });
  try {
    const profile = await findProfile(session.user);
    if (!profile) return res.status(401).json({ error: 'Account profile not found' });
    req.authUser = session.user;
    req.user = profile;
    req.authToken = token;
    recordUserDevice(profile.username, req.clientIp, req.clientFp);
    // Account bans have to be enforced here — the IP middleware above runs
    // before the session is resolved, so it cannot see the username.
    let accountBan = null;
    try {
      accountBan = await activeBanCached(profile.username);
    } catch (_) {}
    if (accountBan && !banSelfServicePath(req)) {
      res.set('Cache-Control', 'no-store');
      return res.status(403).json({
        error: 'Your account is banned',
        code: 'banned',
        scope: 'account',
        detail: accountBan.reason || '',
        ban: accountBan,
      });
    }
    // Track IP reputation and device history, throttled so polling requests
    // don't rewrite these rows on every call.
    if (
      req.clientIp &&
      req.clientIp !== 'unknown' &&
      shouldTrack('track:' + String(profile.username).toLowerCase() + ':' + req.clientIp)
    ) {
      trackIpReputation(req.clientIp, { vpn: false, datacenter: false });
      if (req.clientFp) trackDeviceHistory(req.clientFp, req.clientIp, profile.username);
    }
    next();
  } catch (e) {
    res.status(503).json({ error: 'Failed to verify account' });
  }
});

function requireModerator(req, res, next) {
  if (!moderator(req.user)) return res.status(403).json({ error: 'Moderator permission required' });
  next();
}

function requireSelfOrModerator(req, res, next) {
  const target = String(req.params.username || req.query.username || req.body?.username || '');
  if (target !== req.user.username && !moderator(req.user)) {
    return res.status(403).json({ error: 'You cannot access another account' });
  }
  next();
}

const MOD_ROLE_RANK = { owner: 3, admin: 2, mod: 1, moderator: 1, user: 0 };

function moderationRank(role, username) {
  const name = String(username || '')
    .trim()
    .toLowerCase();
  if (name === 'owner') return 3;
  if (name === 'admin') return 2;
  const ranked = MOD_ROLE_RANK[String(role || '').toLowerCase()];
  return ranked === undefined ? 0 : ranked;
}

async function validateModerationTarget(req, res, username) {
  try {
    const target = await neon.queryOne('SELECT username, role FROM users WHERE username = $1', [
      username,
    ]);
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return null;
    }
    const actor = String(req.user.username).toLowerCase();
    const targetName = String(target.username).toLowerCase();
    const allowSelf = req.body?.allowSelf === true;
    if (actor === targetName) {
      if (!allowSelf) {
        res.status(403).json({ error: 'You cannot moderate your own account' });
        return null;
      }
      // A deliberate self-ban bypasses the staff protection below; it locks the
      // actor out until the row is cleared directly in the database.
      return target;
    }
    // Strict hierarchy: you may only act on accounts ranked below you. This
    // stops moderators from banning each other and non-owners from touching
    // owner/admin accounts (by role or by reserved username).
    const actorRank = moderationRank(req.user.role, req.user.username);
    const targetRank = moderationRank(target.role, target.username);
    if (targetRank > 0 && targetRank >= actorRank) {
      res.status(403).json({
        error:
          targetRank >= 3
            ? 'Only the owner can moderate this account'
            : 'You cannot moderate an equal or higher-ranked account',
      });
      return null;
    }
    return target;
  } catch (e) {
    res.status(500).json({ error: 'Failed to validate moderation target' });
    return null;
  }
}

async function activeBan(username) {
  // Pure lookup. Risk scoring belongs to enforcement actions, not to the dozens
  // of read-only "is this account banned?" checks made per session.
  return neon.queryOne(
    `SELECT * FROM bans WHERE username = $1 AND is_active = true
     AND (expires_at IS NULL OR expires_at > $2)
     ORDER BY created_at DESC LIMIT 1`,
    [username, Date.now()],
  );
}

async function activeFrozen(username) {
  return neon.queryOne('SELECT * FROM frozen_users WHERE username = $1', [username]);
}

async function activeMute(username) {
  try {
    return await neon.queryOne(
      'SELECT * FROM mutes WHERE username = $1 AND is_active = true AND (expires_at IS NULL OR expires_at > $2)',
      [username, Date.now()],
    );
  } catch (e) {
    if (e?.code === '42P01') return null;
    throw e;
  }
}

async function writeRestriction(username) {
  const ban = await activeBan(username);
  if (ban)
    return { status: 403, code: 'banned', error: 'Your account is banned', detail: ban.reason };
  const frozen = await activeFrozen(username);
  if (frozen)
    return { status: 403, code: 'frozen', error: 'Your account is frozen', detail: frozen.reason };
  return null;
}

async function requireWritable(req, res, next) {
  try {
    const restriction = await writeRestriction(req.user.username);
    if (restriction) return res.status(restriction.status).json(restriction);
    next();
  } catch (e) {
    res.status(500).json({ error: 'Failed to check account restrictions' });
  }
}

async function updateProfile(username, updates) {
  const textFields = {
    display_name: 60,
    avatar: 16,
    color: 32,
    name_color: 32,
    bio: 500,
    pronouns: 40,
    avatar_shape: 20,
    font_style: 20,
    banner_pattern: 20,
    profile_effect: 20,
    presence: 20,
    status_text: 60,
    status_expires: 20,
    bio_visibility: 20,
  };
  const enumFields = {
    avatar_shape: ['circle', 'rounded', 'square'],
    font_style: ['default', 'mono', 'serif', 'bold'],
    banner_pattern: ['gradient', 'solid', 'grid', 'dots', 'none'],
    profile_effect: ['none', 'glow', 'pulse', 'float'],
    presence: ['online', 'away', 'busy', 'invisible'],
    status_expires: ['never', '1h', '4h', '24h', 'session'],
    bio_visibility: ['everyone', 'mods', 'nobody'],
  };
  const assignments = [];
  const params = [];

  for (const [field, max] of Object.entries(textFields)) {
    if (updates[field] === undefined) continue;
    const value = updates[field];
    if (value !== null && typeof value !== 'string') throw new Error(`${field} must be text`);
    const clean = value == null ? null : value.trim().slice(0, max);
    if (field === 'display_name' && clean === '') throw new Error('Display name cannot be empty');
    if (
      (field === 'color' || field === 'name_color') &&
      clean &&
      !/^#[0-9a-f]{3,8}$/i.test(clean)
    ) {
      throw new Error('Color must be a hex value');
    }
    if (enumFields[field] && clean !== null && !enumFields[field].includes(clean)) {
      throw new Error(`Invalid ${field}`);
    }
    params.push(clean);
    assignments.push(`${field} = $${params.length}`);
  }

  for (const field of ['show_online', 'show_last_seen', 'allow_mod_dms']) {
    if (updates[field] === undefined) continue;
    if (typeof updates[field] !== 'boolean') throw new Error(`${field} must be boolean`);
    params.push(updates[field]);
    assignments.push(`${field} = $${params.length}`);
  }

  if (updates.avatar_image !== undefined) {
    const value = updates.avatar_image;
    if (value !== null && typeof value !== 'string') throw new Error('avatar_image must be text');
    const clean = value == null ? null : value.trim();
    if (clean && clean.length > 1600000) throw new Error('Avatar image is too large (max 1.5 MB)');
    if (clean && !/^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i.test(clean)) {
      throw new Error('Avatar image must be a base64 data URL');
    }
    params.push(clean || null);
    assignments.push(`avatar_image = $${params.length}`);
  }

  if (updates.status_expires_at !== undefined) {
    const value = updates.status_expires_at;
    if (value !== null && (!Number.isFinite(Number(value)) || Number(value) <= 0)) {
      throw new Error('Invalid status expiry');
    }
    params.push(value == null ? null : Number(value));
    assignments.push(`status_expires_at = $${params.length}`);
  }

  if (!assignments.length) {
    return neon.queryOne(`SELECT ${USER_COLUMNS} FROM users WHERE username = $1`, [username]);
  }

  params.push(Date.now(), username);
  assignments.push(`updated_at = $${params.length - 1}`);
  return neon.queryOne(
    `UPDATE users SET ${assignments.join(', ')} WHERE username = $${params.length} RETURNING ${USER_COLUMNS}`,
    params,
  );
}

// Moderators may edit other users' cosmetic fields; privacy preferences remain self-service.
const COSMETIC_PROFILE_FIELDS = [
  'display_name',
  'avatar',
  'avatar_image',
  'color',
  'name_color',
  'bio',
  'pronouns',
  'avatar_shape',
  'font_style',
  'banner_pattern',
  'profile_effect',
  'status_text',
  'bio_visibility',
];
async function prepareProfileUpdate(req, res, targetName, body) {
  const isSelf = String(targetName).toLowerCase() === String(req.user.username).toLowerCase();
  if (isSelf) return body || {};
  if (!moderator(req.user)) {
    res.status(403).json({ error: 'You can only edit your own profile' });
    return null;
  }
  const target = await validateModerationTarget(req, res, targetName);
  if (!target) return null;
  const targetRole = String(target.role || '').toLowerCase();
  if (
    (targetRole === 'mod' || targetRole === 'admin' || targetRole === 'owner') &&
    String(req.user.role || '').toLowerCase() !== 'owner'
  ) {
    res.status(403).json({ error: 'Only the owner can edit this profile' });
    return null;
  }
  return Object.fromEntries(
    Object.entries(body || {}).filter(([key]) => COSMETIC_PROFILE_FIELDS.includes(key)),
  );
}

// Current user (me) — frontend expects /auth/me
app.get('/__sb__/auth/me', async (req, res) => {
  await ensureBootstrapOwner();
  res.json({ ok: true, user: publicUser(req.user, true) });
});

app.patch('/__sb__/auth/me', express.json(), requireWritable, async (req, res) => {
  const target = String(req.query.username || req.user.username);
  const updates = await prepareProfileUpdate(req, res, target, req.body);
  if (!updates) return;
  try {
    const user = await updateProfile(target, updates);
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ ok: true, user: publicUser(user, target === req.user.username) });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Failed to update user' });
  }
});

// ---------------------------------------------------------------------------
// User Management (via Data API)
// ---------------------------------------------------------------------------
app.get('/__sb__/auth/users', async (req, res) => {
  try {
    const users = await neon.query(`SELECT ${USER_COLUMNS} FROM users ORDER BY created_at DESC`);
    res.json({ ok: true, users: users.map(user => publicUser(user)) });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load users' });
  }
});

app.get('/__sb__/auth/users/:username', async (req, res) => {
  const { username } = req.params;
  try {
    const user = await neon.queryOne(`SELECT ${USER_COLUMNS} FROM users WHERE username = $1`, [
      username,
    ]);
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ ok: true, user: publicUser(user, username === req.user.username) });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load user' });
  }
});

app.patch('/__sb__/auth/users/:username', express.json(), requireWritable, async (req, res) => {
  const { username } = req.params;
  const updates = await prepareProfileUpdate(req, res, username, req.body);
  if (!updates) return;
  try {
    const user = await updateProfile(username, updates);
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({
      ok: true,
      user: publicUser(
        user,
        String(username).toLowerCase() === String(req.user.username).toLowerCase(),
      ),
    });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Failed to update user' });
  }
});

// ---------------------------------------------------------------------------
// Settings (Data API)
// ---------------------------------------------------------------------------
app.get('/__sb__/auth/settings', async (req, res) => {
  try {
    const row = await neon.queryOne('SELECT settings FROM user_settings WHERE username = $1', [
      req.user.username,
    ]);
    res.json({ ok: true, settings: row?.settings || {} });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load settings' });
  }
});

app.patch('/__sb__/auth/settings', express.json(), requireWritable, async (req, res) => {
  const settings = req.body || {};
  if (JSON.stringify(settings).length > 100000)
    return res.status(413).json({ error: 'Settings are too large' });
  try {
    await neon.queryOne(
      `INSERT INTO user_settings (username, settings, updated_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (username) DO UPDATE SET settings = EXCLUDED.settings, updated_at = EXCLUDED.updated_at
       RETURNING username`,
      [req.user.username, JSON.stringify(settings), Date.now()],
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to save settings' });
  }
});

// ---------------------------------------------------------------------------
// Bans
// ---------------------------------------------------------------------------
app.get('/__sb__/auth/bans', async (req, res) => {
  try {
    const bans = moderator(req.user)
      ? await neon.query(
          'SELECT * FROM bans WHERE is_active = true AND (expires_at IS NULL OR expires_at > $1) ORDER BY created_at DESC',
          [Date.now()],
        )
      : await neon.query(
          'SELECT * FROM bans WHERE username = $1 AND is_active = true AND (expires_at IS NULL OR expires_at > $2) ORDER BY created_at DESC',
          [req.user.username, Date.now()],
        );
    res.json({ ok: true, bans });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load bans' });
  }
});

app.get('/__sb__/auth/bans/:username', requireSelfOrModerator, async (req, res) => {
  const { username } = req.params;
  try {
    const ban = await activeBan(username);
    res.json({ ok: true, ban: ban || null });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load ban' });
  }
});

app.post('/__sb__/auth/ban', express.json(), requireModerator, async (req, res) => {
  const { username, reason, durationKey, isPermanent } = req.body || {};
  const permanent = !!isPermanent || durationKey == null;
  const duration = Number(durationKey);
  if (!username || !String(reason || '').trim())
    return res.status(400).json({ error: 'Username and reason required' });
  if (!permanent && (!Number.isFinite(duration) || duration <= 0 || duration > 31536000000)) {
    return res.status(400).json({ error: 'Invalid ban duration' });
  }
  if (!(await validateModerationTarget(req, res, username))) return;
  try {
    const ban = await neon.queryOne(
      `WITH cleared AS (
         UPDATE bans SET is_active = false WHERE username = $1 AND is_active = true
       )
       INSERT INTO bans (username, reason, is_permanent, expires_at, banned_by, is_active, created_at)
       VALUES ($1, $2, $3, $4, $5, true, $6)
       RETURNING *`,
      [
        username,
        String(reason).trim().slice(0, 500),
        permanent,
        permanent ? null : Date.now() + duration,
        req.user.username,
        Date.now(),
      ],
    );
    await recordChange('bans', 'create', username, req.user.username, {
      reason: String(reason).trim().slice(0, 500),
      permanent,
    });
    invalidateAccountBan(username);
    try {
      await sendPushToUser(username, {
        title: 'Account Banned',
        body: `You have been banned from SafeBeef.${reason ? ' ' + String(reason).trim().slice(0, 200) : ''}`,
        tag: `safebeef-ban-${username}`,
        requireInteraction: true,
        url: './',
        data: { type: 'banned', username, reason: String(reason).trim().slice(0, 200), permanent },
      });
    } catch (e) {}
    res.json({ ok: true, ban });
  } catch (e) {
    res.status(500).json({ error: 'Failed to ban user' });
  }
});

app.post('/__sb__/auth/unban', express.json(), requireModerator, async (req, res) => {
  const { username } = req.body || {};
  if (!username) return res.status(400).json({ error: 'Username required' });
  if (!(await validateModerationTarget(req, res, username))) return;
  try {
    await neon.execute(
      'UPDATE bans SET is_active = false WHERE username = $1 AND is_active = true',
      [username],
    );
    await recordChange('bans', 'delete', username, req.user.username, { action: 'unban' });
    invalidateAccountBan(username);
    try {
      await sendPushToUser(username, {
        title: 'Account Unbanned',
        body: 'Your SafeBeef account ban has been lifted.',
        tag: `safebeef-unban-${username}`,
        url: './',
        data: { type: 'unbanned', username },
      });
    } catch (e) {}
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to unban user' });
  }
});

// ---------------------------------------------------------------------------
// Mutes
// ---------------------------------------------------------------------------
app.get('/__sb__/auth/mutes', requireModerator, async (req, res) => {
  try {
    const mutes = await neon.query(
      'SELECT * FROM mutes WHERE is_active = true AND (expires_at IS NULL OR expires_at > $1) ORDER BY created_at DESC',
      [Date.now()],
    );
    res.json({ ok: true, mutes });
  } catch (e) {
    if (e?.code === '42P01')
      return res.json({
        ok: true,
        mutes: [],
        warning: 'Run the mutes database migration to enable muting',
      });
    res.status(500).json({ error: 'Failed to load mutes' });
  }
});

app.post('/__sb__/auth/mute', express.json(), requireModerator, async (req, res) => {
  const { username, reason, durationKey, isPermanent } = req.body || {};
  const permanent = !!isPermanent || durationKey == null;
  const duration = Number(durationKey);
  if (!username || !String(reason || '').trim())
    return res.status(400).json({ error: 'Username and reason required' });
  if (!permanent && (!Number.isFinite(duration) || duration <= 0 || duration > 31536000000)) {
    return res.status(400).json({ error: 'Invalid mute duration' });
  }
  if (!(await validateModerationTarget(req, res, username))) return;
  try {
    const mute = await neon.queryOne(
      `INSERT INTO mutes (username, reason, expires_at, muted_by, is_active, created_at)
       VALUES ($1, $2, $3, $4, true, $5)
       ON CONFLICT (username) DO UPDATE SET reason = EXCLUDED.reason, expires_at = EXCLUDED.expires_at,
         muted_by = EXCLUDED.muted_by, is_active = true, created_at = EXCLUDED.created_at,
         updated_at = EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
       RETURNING *`,
      [
        username,
        String(reason).trim().slice(0, 500),
        permanent ? null : Date.now() + duration,
        req.user.username,
        Date.now(),
      ],
    );
    await recordChange('mutes', 'create', username, req.user.username, {
      reason: String(reason).trim().slice(0, 500),
      permanent,
      until: permanent ? null : Date.now() + duration,
    });
    try {
      await sendPushToUser(username, {
        title: 'Account Muted',
        body: `You have been muted from SafeBeef.${reason ? ' ' + String(reason).trim().slice(0, 200) : ''}`,
        tag: `safebeef-mute-${username}`,
        requireInteraction: true,
        url: './',
        data: {
          type: 'muted',
          username,
          reason: String(reason).trim().slice(0, 200),
          permanent,
          until: permanent ? null : Date.now() + duration,
        },
      });
    } catch (e) {}
    res.json({ ok: true, mute });
  } catch (e) {
    if (e?.code === '42P01')
      return res
        .status(503)
        .json({ error: 'Mute storage is not migrated yet. Run npm run db:migrate.' });
    res.status(500).json({ error: 'Failed to mute user' });
  }
});

app.post('/__sb__/auth/unmute', express.json(), requireModerator, async (req, res) => {
  const { username } = req.body || {};
  if (!username) return res.status(400).json({ error: 'Username required' });
  if (!(await validateModerationTarget(req, res, username))) return;
  try {
    await neon.execute(
      'UPDATE mutes SET is_active = false, updated_at = EXTRACT(EPOCH FROM NOW())::BIGINT * 1000 WHERE username = $1',
      [username],
    );
    await recordChange('mutes', 'delete', username, req.user.username, { action: 'unmute' });
    try {
      await sendPushToUser(username, {
        title: 'Account Unmuted',
        body: 'You can send messages in SafeBeef again.',
        tag: `safebeef-unmute-${username}`,
        url: './',
        data: { type: 'unmuted', username },
      });
    } catch (e) {}
    res.json({ ok: true });
  } catch (e) {
    if (e?.code === '42P01')
      return res
        .status(503)
        .json({ error: 'Mute storage is not migrated yet. Run npm run db:migrate.' });
    res.status(500).json({ error: 'Failed to unmute user' });
  }
});

// ---------------------------------------------------------------------------
// Warnings
// ---------------------------------------------------------------------------
app.get('/__sb__/auth/warnings/all', requireModerator, async (req, res) => {
  try {
    const warnings = await neon.query(
      'SELECT * FROM warnings WHERE expires_at IS NULL OR expires_at > $1 ORDER BY created_at DESC LIMIT 500',
      [Date.now()],
    );
    res.json({ ok: true, warnings: warnings || [] });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load warnings' });
  }
});

app.get('/__sb__/auth/warnings/:username', requireSelfOrModerator, async (req, res) => {
  const { username } = req.params;
  try {
    const warnings = await neon.query(
      'SELECT * FROM warnings WHERE username = $1 ORDER BY created_at DESC',
      [username],
    );
    res.json({ ok: true, warnings });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load warnings' });
  }
});

app.post('/__sb__/auth/warn', express.json(), requireModerator, async (req, res) => {
  const { username, reason, expiresAt } = req.body || {};
  if (!username || !String(reason || '').trim())
    return res.status(400).json({ error: 'Username and reason required' });
  if (
    expiresAt != null &&
    (!Number.isFinite(Number(expiresAt)) || Number(expiresAt) <= Date.now())
  ) {
    return res.status(400).json({ error: 'Invalid warning expiry' });
  }
  if (!(await validateModerationTarget(req, res, username))) return;
  try {
    const warning = await neon.queryOne(
      `INSERT INTO warnings (username, reason, warned_by, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [
        username,
        String(reason).trim().slice(0, 500),
        req.user.username,
        Date.now(),
        expiresAt ? Number(expiresAt) : null,
      ],
    );
    const _wc = await neon.queryOne(
      'SELECT COUNT(*)::int AS c FROM warnings WHERE username = $1 AND (expires_at IS NULL OR expires_at > $2)',
      [username, Date.now()],
    );
    await recordChange('warnings', 'create', username, req.user.username, {
      reason: String(reason).trim().slice(0, 500),
      count: Number(_wc?.c || 0),
    });
    try {
      await sendPushToUser(username, {
        title: 'Warning Received',
        body: `You received a warning from a moderator.${reason ? ' ' + String(reason).trim().slice(0, 200) : ''}`,
        tag: `safebeef-warn-${username}`,
        url: './',
        data: { type: 'warning', username, reason: String(reason).trim().slice(0, 200) },
      });
    } catch (e) {}
    res.json({ ok: true, warning });
  } catch (e) {
    res.status(500).json({ error: 'Failed to add warning' });
  }
});

app.post('/__sb__/auth/warnings/:username/clear', requireModerator, async (req, res) => {
  const { username } = req.params;
  if (!(await validateModerationTarget(req, res, username))) return;
  try {
    await neon.execute('DELETE FROM warnings WHERE username = $1', [username]);
    await recordChange('warnings', 'delete', username, req.user.username, {
      action: 'clear_warnings',
    });
    try {
      await sendPushToUser(username, {
        title: 'Warnings Cleared',
        body: 'Your warnings have been cleared by a moderator.',
        tag: `safebeef-warn-clear-${username}`,
        url: './',
        data: { type: 'warnings-cleared', username },
      });
    } catch (e) {}
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to clear warnings' });
  }
});

// ---------------------------------------------------------------------------
// Frozen Users
// ---------------------------------------------------------------------------
app.get('/__sb__/auth/frozen/all', async (req, res) => {
  try {
    const frozen = moderator(req.user)
      ? await neon.query('SELECT * FROM frozen_users ORDER BY created_at DESC')
      : await neon.query(
          'SELECT * FROM frozen_users WHERE username = $1 ORDER BY created_at DESC',
          [req.user.username],
        );
    res.json({ ok: true, frozen });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load frozen users' });
  }
});

app.get('/__sb__/auth/frozen/:username', requireSelfOrModerator, async (req, res) => {
  const { username } = req.params;
  try {
    const frozen = await activeFrozen(username);
    res.json({ ok: true, frozen: frozen || null });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load frozen user' });
  }
});

app.post('/__sb__/auth/freeze', express.json(), requireModerator, async (req, res) => {
  const { username, reason } = req.body || {};
  if (!username || !String(reason || '').trim())
    return res.status(400).json({ error: 'Username and reason required' });
  if (!(await validateModerationTarget(req, res, username))) return;
  try {
    const frozen = await neon.queryOne(
      `INSERT INTO frozen_users (username, reason, frozen_by, created_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (username) DO UPDATE SET reason = EXCLUDED.reason, frozen_by = EXCLUDED.frozen_by, created_at = EXCLUDED.created_at
       RETURNING *`,
      [username, String(reason).trim().slice(0, 500), req.user.username, Date.now()],
    );
    await recordChange('frozen_users', 'create', username, req.user.username, {
      reason: String(reason).trim().slice(0, 500),
    });
    try {
      await sendPushToUser(username, {
        title: 'Account Frozen',
        body: `Your SafeBeef account has been frozen.${reason ? ' ' + String(reason).trim().slice(0, 200) : ''}`,
        tag: `safebeef-freeze-${username}`,
        requireInteraction: true,
        url: './',
        data: { type: 'frozen', username, reason: String(reason).trim().slice(0, 200) },
      });
    } catch (e) {}
    res.json({ ok: true, frozen });
  } catch (e) {
    res.status(500).json({ error: 'Failed to freeze user' });
  }
});

app.post('/__sb__/auth/unfreeze', express.json(), requireModerator, async (req, res) => {
  const { username } = req.body || {};
  if (!username) return res.status(400).json({ error: 'Username required' });
  if (!(await validateModerationTarget(req, res, username))) return;
  try {
    await neon.execute('DELETE FROM frozen_users WHERE username = $1', [username]);
    await recordChange('frozen_users', 'delete', username, req.user.username, {
      action: 'unfreeze',
    });
    try {
      await sendPushToUser(username, {
        title: 'Account Unfrozen',
        body: 'Your SafeBeef account access has been restored.',
        tag: `safebeef-unfreeze-${username}`,
        url: './',
        data: { type: 'unfrozen', username },
      });
    } catch (e) {}
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to unfreeze user' });
  }
});

// ---------------------------------------------------------------------------
// Slow Mode
// ---------------------------------------------------------------------------
app.get('/__sb__/auth/slowmode/all', async (req, res) => {
  try {
    const slow = moderator(req.user)
      ? await neon.query('SELECT * FROM slow_mode ORDER BY created_at DESC')
      : await neon.query('SELECT * FROM slow_mode WHERE username = $1', [req.user.username]);
    res.json({ ok: true, slowmode: slow });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load slow mode' });
  }
});

app.post('/__sb__/auth/slowmode', express.json(), requireModerator, async (req, res) => {
  const { username, seconds } = req.body || {};
  const interval = Number(seconds);
  if (!username || !Number.isFinite(interval) || interval < 1 || interval > 86400) {
    return res.status(400).json({ error: 'Slow mode must be between 1 and 86400 seconds' });
  }
  if (!(await validateModerationTarget(req, res, username))) return;
  try {
    const slow = await neon.queryOne(
      `INSERT INTO slow_mode (username, seconds, since, set_by, created_at)
       VALUES ($1, $2, $4, $3, $4)
       ON CONFLICT (username) DO UPDATE SET seconds = EXCLUDED.seconds, since = EXCLUDED.since, set_by = EXCLUDED.set_by
       RETURNING *`,
      [username, Math.floor(interval), req.user.username, Date.now()],
    );
    await recordChange('slow_mode', 'create', username, req.user.username, {
      seconds: Math.floor(interval),
    });
    try {
      await sendPushToUser(username, {
        title: 'Slow mode enabled',
        body: `You can only send a message every ${Math.floor(interval)} seconds.`,
        tag: `safebeef-slowmode-${username}`,
        url: './',
        data: { type: 'slowmode', username, seconds: Math.floor(interval) },
      });
    } catch (e) {}
    res.json({ ok: true, slowmode: slow });
  } catch (e) {
    res.status(500).json({ error: 'Failed to set slow mode' });
  }
});

app.post('/__sb__/auth/slowmode/clear', express.json(), requireModerator, async (req, res) => {
  const { username } = req.body || {};
  if (!username) return res.status(400).json({ error: 'Username required' });
  if (!(await validateModerationTarget(req, res, username))) return;
  try {
    await neon.execute('DELETE FROM slow_mode WHERE username = $1', [username]);
    await recordChange('slow_mode', 'delete', username, req.user.username, {
      action: 'clear_slowmode',
    });
    try {
      await sendPushToUser(username, {
        title: 'Slow mode removed',
        body: 'You can send messages normally again.',
        tag: `safebeef-slowmode-clear-${username}`,
        url: './',
        data: { type: 'slowmode-clear', username },
      });
    } catch (e) {}
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to clear slow mode' });
  }
});

// ---------------------------------------------------------------------------
// Mutes (all)
// ---------------------------------------------------------------------------
app.get('/__sb__/auth/mutes/all', async (req, res) => {
  try {
    const mutes = moderator(req.user)
      ? await neon.query(
          'SELECT * FROM mutes WHERE is_active = true AND (expires_at IS NULL OR expires_at > $1) ORDER BY created_at DESC',
          [Date.now()],
        )
      : await neon.query(
          'SELECT * FROM mutes WHERE username = $2 AND is_active = true AND (expires_at IS NULL OR expires_at > $1)',
          [Date.now(), req.user.username],
        );
    res.json({ ok: true, mutes: mutes || [] });
  } catch (e) {
    if (e?.code === '42P01')
      return res.json({
        ok: true,
        mutes: [],
        warning: 'Run the mutes database migration to enable muting',
      });
    res.status(500).json({ error: 'Failed to load all mutes' });
  }
});

// ---------------------------------------------------------------------------
// Slow Mode (single)
// ---------------------------------------------------------------------------
app.get('/__sb__/auth/slowmode/:username', requireSelfOrModerator, async (req, res) => {
  const { username } = req.params;
  try {
    const slow = await neon.queryOne('SELECT * FROM slow_mode WHERE username = $1', [username]);
    res.json({ ok: true, slowmode: slow || null });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load slow mode' });
  }
});

// ---------------------------------------------------------------------------
// IP Bans
// ---------------------------------------------------------------------------
function validIp(value) {
  const ip = String(value || '').trim();
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip)) return ip.split('.').every(part => Number(part) <= 255);
  if (ip.includes(':')) {
    try {
      return !!new URL(`http://[${ip}]/`).hostname;
    } catch (e) {
      return false;
    }
  }
  return false;
}

app.post('/__sb__/ip-ban/ban', express.json(), requireModerator, async (req, res) => {
  const body = req.body || {};
  const reason = String(body.reason || '').trim();
  const permanent = !!body.isPermanent || body.durationKey == null;
  const duration = Number(body.durationKey);
  const mode = ['ip', 'device', 'both', 'vpn_cascade'].includes(body.mode) ? body.mode : null;
  let cleanIp = normalizeIp(body.ip);
  let cleanFp = normalizeFingerprint(body.fingerprint);
  const targetUser = String(body.username || '').trim();
  const allowSelf = body.allowSelf === true;
  const wantsNetwork =
    mode === 'ip' || mode === 'both' || mode === 'vpn_cascade' || (!mode && !!cleanIp);
  let wantsDevice = mode === 'device' || mode === 'both' || (!mode && !!cleanFp);

  // Auto-include the target account's last-known device signature (and IP) so a
  // Network-tab ban also pins their hardware. The device field is hidden in the
  // Network tab; the signature is attached here server-side only.
  if (targetUser && !cleanFp) {
    const device = await lookupUserDevice(targetUser);
    if (device) {
      if (!cleanFp) cleanFp = normalizeFingerprint(device.last_fingerprint);
      if (!cleanIp) cleanIp = normalizeIp(device.last_ip);
    }
  }
  if (cleanFp) wantsDevice = true;
  if (mode === 'device') cleanIp = '';
  if (!wantsNetwork) cleanIp = '';
  if (!wantsDevice) cleanFp = '';

  // VPN cascade: when enabled, also block the IP's network neighborhood and any
  // known VPN/datacenter IPs associated with the target account/device.
  if (mode === 'vpn_cascade' && cleanIp) {
    const vpnInfo = isVpnOrDatacenterIp(cleanIp);
    if (vpnInfo.vpn) {
      // Block the whole /24 (IPv4) or /48 (IPv6) neighborhood for VPN IPs
      const octets = cleanIp.split('.');
      if (octets.length === 4) {
        const cascadeIp = `${octets[0]}.${octets[1]}.${octets[2]}.0/24`;
        await addToNetworkCluster(`vpn_cascade:${cascadeIp}`, {
          type: 'ip_cidr',
          id: cascadeIp,
          ip: cleanIp,
        });
      }
    }
    // Also cascade-ban any other IPs this device/account has been seen on
    if (cleanFp) {
      const deviceIps = await neon.query(
        'SELECT DISTINCT ip FROM device_history WHERE fingerprint = $1',
        [cleanFp],
      );
      for (const d of deviceIps || []) {
        if (d.ip && d.ip !== cleanIp) {
          await addToNetworkCluster(`vpn_cascade:${cleanIp}`, { type: 'ip', id: d.ip, ip: d.ip });
        }
      }
    }
    if (targetUser) {
      const acctBans = await neon.query(
        'SELECT ip FROM ip_bans WHERE ip IS NOT NULL AND ip <> $1',
        [cleanIp],
      );
      for (const b of acctBans || []) {
        if (b.ip)
          await addToNetworkCluster(`vpn_cascade:${cleanIp}`, { type: 'ip', id: b.ip, ip: b.ip });
      }
    }
  }

  if (!cleanIp && !cleanFp)
    return res.status(400).json({ error: 'Provide an IP address or a device ID' });
  if (cleanIp && !validIp(cleanIp))
    return res.status(400).json({ error: 'Enter a valid IPv4 or IPv6 address' });
  if (cleanFp && !normalizeFingerprint(cleanFp))
    return res.status(400).json({ error: 'Enter a valid device ID' });
  if (!reason) return res.status(400).json({ error: 'A reason is required' });
  if (cleanIp && cleanIp === clientIp(req) && !allowSelf)
    return res.status(400).json({ error: 'You cannot ban your own IP address' });
  if (cleanFp && cleanFp === req.clientFp && !allowSelf)
    return res.status(400).json({ error: 'You cannot ban your own device' });
  if (!permanent && (!Number.isFinite(duration) || duration <= 0 || duration > 31536000000)) {
    return res.status(400).json({ error: 'Invalid ban duration' });
  }
  if (!cleanFp && (mode === 'device' || mode === 'both')) {
    return res.status(400).json({
      error:
        'No device ID is known for that account yet. Ask them to sign in once, or paste their device ID.',
    });
  }
  // Validate an account-sticky target up front, before any row is written, so a
  // protected target (owner/admin) rejects the whole request cleanly.
  const uname = targetUser.replace(/^@/, '').trim();
  let stickyTarget = null;
  if (uname && uname.toLowerCase() !== String(req.user.username).toLowerCase()) {
    stickyTarget = await validateModerationTarget(req, res, uname);
    if (!stickyTarget) return;
  }
  try {
    const ban = await neon.queryOne(
      `WITH cleared AS (
         UPDATE ip_bans SET is_active = false
         WHERE is_active = true
           AND (($1 <> '' AND ip = $1) OR ($2::text IS NOT NULL AND fingerprint = $2))
       )
       INSERT INTO ip_bans (ip, fingerprint, reason, duration_ms, is_permanent, expires_at, banned_by, is_active, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8)
       RETURNING *`,
      [
        cleanIp,
        cleanFp || null,
        reason.slice(0, 500),
        permanent ? null : duration,
        permanent,
        permanent ? null : Date.now() + duration,
        req.user.username,
        Date.now(),
      ],
    );
    ipBanTableMissing = false;
    if (cleanIp) ipBanCache.delete(cleanIp);
    if (cleanFp) fpBanCache.delete(cleanFp);
    if (cleanIp) invalidateVpnBlock(cleanIp);
    await recordChange('ip_bans', 'create', cleanIp || cleanFp, req.user.username, {
      ip: cleanIp || null,
      fingerprint: cleanFp || null,
      reason: reason.slice(0, 500),
    });
    await logBanEvent(
      stickyTarget ? stickyTarget.username : null,
      cleanIp,
      cleanFp,
      'ip_ban_created',
      reason.slice(0, 500),
      { bannedBy: req.user.username, mode },
    );

    // Risk-score the banned IP and device
    if (cleanIp)
      await incrementRiskScore('ip', cleanIp, 50, 'manual_ban', {
        reason: reason.slice(0, 100),
        bannedBy: req.user.username,
      });
    if (cleanFp)
      await incrementRiskScore('device', cleanFp, 50, 'manual_ban', {
        reason: reason.slice(0, 100),
        bannedBy: req.user.username,
      });

    // Account-sticky: when a target account is named, also ban that account with
    // the same scope, so the restriction follows the user even if their address
    // changes family (IPv4 <-> IPv6 rotation). Pure IP/device bans with no target
    // stay standalone. Self-bans are skipped (handled by allowSelf above).
    let accountBan = null;
    if (stickyTarget) {
      accountBan = await neon.queryOne(
        `WITH cleared AS (
           UPDATE bans SET is_active = false WHERE username = $1 AND is_active = true
         )
         INSERT INTO bans (username, reason, is_permanent, expires_at, banned_by, is_active, created_at)
         VALUES ($1, $2, $3, $4, $5, true, $6)
         RETURNING *`,
        [
          stickyTarget.username,
          reason.slice(0, 500),
          permanent,
          permanent ? null : Date.now() + duration,
          req.user.username,
          Date.now(),
        ],
      );
      await incrementRiskScore('account', stickyTarget.username, 50, 'manual_ban', {
        reason: reason.slice(0, 100),
        bannedBy: req.user.username,
      });
      await logBanEvent(
        stickyTarget.username,
        cleanIp,
        cleanFp,
        'account_ban_created',
        reason.slice(0, 500),
        { bannedBy: req.user.username, mode },
      );
      await recordChange('bans', 'create', stickyTarget.username, req.user.username, {
        reason: reason.slice(0, 500),
        permanent,
        via: 'ip-ban',
      });
      invalidateAccountBan(stickyTarget.username);
    }
    res.json({
      ok: true,
      ban,
      accountBan,
      riskScore: {
        ip: cleanIp ? await getRiskScore('ip', cleanIp) : null,
        device: cleanFp ? await getRiskScore('device', cleanFp) : null,
      },
    });
  } catch (e) {
    console.error('[ip-ban] ban failed:', e.message);
    res.status(500).json({ error: 'Failed to ban' });
  }
});

app.post('/__sb__/ip-ban/unban', express.json(), requireModerator, async (req, res) => {
  const body = req.body || {};
  const cleanIp = normalizeIp(body.ip);
  const cleanFp = normalizeFingerprint(body.fingerprint);
  const id = body.id;
  try {
    if (id != null && id !== '') {
      await neon.execute('UPDATE ip_bans SET is_active = false WHERE id = $1', [id]);
    } else if (cleanFp) {
      await neon.execute(
        'UPDATE ip_bans SET is_active = false WHERE fingerprint = $1 AND is_active = true',
        [cleanFp],
      );
    } else if (validIp(cleanIp)) {
      await neon.execute(
        'UPDATE ip_bans SET is_active = false WHERE ip = $1 AND is_active = true',
        [cleanIp],
      );
    } else {
      return res.status(400).json({ error: 'Provide a ban ID, IP, or device ID' });
    }
    ipBanCache.clear();
    fpBanCache.clear();
    vpnBlockCache.clear();
    await recordChange(
      'ip_bans',
      'delete',
      id != null && id !== '' ? id : cleanIp || cleanFp,
      req.user.username,
      { action: 'unban', ip: cleanIp || null, fingerprint: cleanFp || null },
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to unban' });
  }
});

app.get('/__sb__/ip-ban/list', requireModerator, async (req, res) => {
  try {
    const bans = await neon.query(
      'SELECT * FROM ip_bans WHERE is_active = true AND (expires_at IS NULL OR expires_at > $1) ORDER BY created_at DESC',
      [Date.now()],
    );
    res.json({ ok: true, bans: bans || [] });
  } catch (e) {
    console.error('[ip-ban] list failed:', e.message);
    res.status(500).json({ error: 'Failed to load bans' });
  }
});

app.get('/__sb__/admin/user-device/:username', requireModerator, async (req, res) => {
  try {
    const device = await lookupUserDevice(req.params.username);
    res.json({ ok: true, device: device || null });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load device info' });
  }
});

let userDeviceTableReady = null;
const deviceSeenAt = new Map();

function ensureUserDeviceTable() {
  if (!userDeviceTableReady) {
    userDeviceTableReady = neon
      .query(
        `CREATE TABLE IF NOT EXISTS user_devices (
         username text PRIMARY KEY,
         last_ip text,
         last_fingerprint text,
         updated_at bigint NOT NULL
       )`,
      )
      .catch(e => {
        userDeviceTableReady = null;
        console.warn('[device] table bootstrap failed:', e.message);
      });
  }
  return userDeviceTableReady;
}

async function lookupUserDevice(username) {
  const name = String(username || '').trim();
  if (!name) return null;
  try {
    await ensureUserDeviceTable();
    return await neon.queryOne('SELECT * FROM user_devices WHERE lower(username) = lower($1)', [
      name,
    ]);
  } catch (e) {
    return null;
  }
}

function recordUserDevice(username, ip, fingerprint) {
  const name = String(username || '').trim();
  if (!name) return;
  const key = name.toLowerCase();
  const last = deviceSeenAt.get(key);
  if (last && Date.now() - last < 5 * 60 * 1000) return;
  deviceSeenAt.set(key, Date.now());
  if (deviceSeenAt.size > 5000) deviceSeenAt.clear();
  ensureUserDeviceTable()
    .then(() =>
      neon.query(
        `INSERT INTO user_devices (username, last_ip, last_fingerprint, updated_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (username) DO UPDATE SET
         last_ip = COALESCE(EXCLUDED.last_ip, user_devices.last_ip),
         last_fingerprint = COALESCE(EXCLUDED.last_fingerprint, user_devices.last_fingerprint),
         updated_at = EXCLUDED.updated_at`,
        [name, ip && ip !== 'unknown' ? ip : null, fingerprint || null, Date.now()],
      ),
    )
    .catch(e => console.warn('[device] record failed:', e.message));
}

app.get('/__sb__/ip-ban/check-self', async (req, res) => {
  const ip = req.clientIp || clientIp(req);
  // Prefer the client's real device id (X-SB-Fp); fall back to a stable
  // server-derived signature so the field is never null for diagnostics.
  const fingerprint =
    req.clientFp || normalizeFingerprint(req.headers['x-sb-fp']) || deriveRequestFingerprint(req);
  res.set('Cache-Control', 'no-store');
  try {
    const vpnInfo =
      ip && ip !== 'unknown'
        ? isVpnOrDatacenterIp(ip)
        : { vpn: false, datacenter: false, reason: null };
    const vpnBlock = ip && ip !== 'unknown' ? await activeVpnBlock(ip) : null;
    const deviceBan = req.clientFp ? await activeHardwareBan(req.clientFp) : null;
    const ban = (await activeIpBan(ip)) || deviceBan;
    const ipRisk = ip && ip !== 'unknown' ? await getRiskScore('ip', ip) : null;
    const fpRisk = fingerprint ? await getRiskScore('device', fingerprint) : null;
    res.json({
      ok: true,
      ip,
      fingerprint: fingerprint || null,
      banned: !!ban,
      vpn: vpnInfo.vpn,
      datacenter: vpnInfo.datacenter,
      vpnReason: vpnInfo.reason,
      vpnBlocked: !!vpnBlock,
      vpnEntry: vpnBlock || null,
      ban: ban || null,
      entry: ban || null,
      riskScore: ipRisk || fpRisk || { score: 0, level: 'low', signals: {} },
    });
  } catch (e) {
    console.warn('[ip-ban] check failed:', e.message);
    res.json({
      ok: true,
      ip,
      fingerprint: fingerprint || null,
      banned: false,
      ban: null,
      entry: null,
      degraded: true,
    });
  }
});

// ---------------------------------------------------------------------------
// AI Ban Intelligence Endpoints
// ---------------------------------------------------------------------------

app.get('/__sb__/ban-intel/risk/:entityType/:entityId', requireModerator, async (req, res) => {
  const { entityType, entityId } = req.params;
  if (!['ip', 'device', 'account'].includes(entityType)) {
    return res.status(400).json({ error: 'Invalid entity type' });
  }
  try {
    const risk = await getRiskScore(entityType, entityId);
    res.json({ ok: true, entityType, entityId, ...risk });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load risk score' });
  }
});

app.get('/__sb__/ban-intel/ip-reputation/:ip', requireModerator, async (req, res) => {
  const { ip } = req.params;
  const cleanIp = normalizeIp(ip);
  if (!cleanIp) return res.status(400).json({ error: 'Invalid IP address' });
  try {
    const row = await neon.queryOne('SELECT * FROM ip_reputation WHERE ip = $1', [cleanIp]);
    const vpnInfo = isVpnOrDatacenterIp(cleanIp);
    res.json({ ok: true, ip: cleanIp, reputation: row || null, vpnInfo });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load IP reputation' });
  }
});

app.get('/__sb__/ban-intel/device-history/:fingerprint', requireModerator, async (req, res) => {
  const { fingerprint } = req.params;
  const cleanFp = normalizeFingerprint(fingerprint);
  if (!cleanFp) return res.status(400).json({ error: 'Invalid fingerprint' });
  try {
    const rows = await neon.query(
      'SELECT * FROM device_history WHERE fingerprint = $1 ORDER BY last_seen DESC',
      [cleanFp],
    );
    res.json({ ok: true, fingerprint: cleanFp, history: rows || [] });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load device history' });
  }
});

app.get('/__sb__/ban-intel/vpn-check', async (req, res) => {
  const ip = req.clientIp || clientIp(req);
  if (!ip || ip === 'unknown') return res.status(400).json({ error: 'Unable to determine IP' });
  try {
    const vpnInfo = isVpnOrDatacenterIp(ip);
    const vpnBlock = await activeVpnBlock(ip);
    const headerHits = detectVpnHeaders(req);
    res.json({
      ok: true,
      ip,
      vpn: vpnInfo.vpn,
      datacenter: vpnInfo.datacenter,
      reason: vpnInfo.reason,
      blocked: !!vpnBlock,
      vpnBlock: vpnBlock || null,
      headers: headerHits,
    });
  } catch (e) {
    res.status(500).json({ error: 'VPN check failed' });
  }
});

app.get('/__sb__/ban-intel/ban-events', requireModerator, async (req, res) => {
  const { username, ip, fingerprint, eventType, limit } = req.query;
  try {
    let sql = 'SELECT * FROM ban_events WHERE 1=1';
    const params = [];
    let i = 1;
    if (username) {
      sql += ` AND username = $${i++}`;
      params.push(username);
    }
    if (ip) {
      sql += ` AND ip = $${i++}`;
      params.push(ip);
    }
    if (fingerprint) {
      sql += ` AND fingerprint = $${i++}`;
      params.push(fingerprint);
    }
    if (eventType) {
      sql += ` AND event_type = $${i++}`;
      params.push(eventType);
    }
    sql += ` ORDER BY created_at DESC LIMIT $${i++}`;
    params.push(Math.min(Number(limit || 100), 500));
    const rows = await neon.query(sql, params);
    res.json({ ok: true, events: rows || [] });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load ban events' });
  }
});

app.get('/__sb__/ban-intel/network-clusters', requireModerator, async (req, res) => {
  try {
    const rows = await neon.query('SELECT * FROM network_clusters ORDER BY score DESC LIMIT 100');
    res.json({ ok: true, clusters: rows || [] });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load network clusters' });
  }
});

app.post('/__sb__/ban-intel/vpn-block', express.json(), requireModerator, async (req, res) => {
  const { ip, reason, isPermanent, durationKey } = req.body || {};
  const cleanIp = normalizeIp(ip);
  if (!cleanIp) return res.status(400).json({ error: 'Valid IP required' });
  const permanent = !!isPermanent || durationKey == null;
  const duration = Number(durationKey);
  if (!permanent && (!Number.isFinite(duration) || duration <= 0 || duration > 31536000000)) {
    return res.status(400).json({ error: 'Invalid duration' });
  }
  try {
    await ensureVpnBlockIndex();
    await neon.execute(
      `INSERT INTO vpn_blocks (ip, reason, type, blocked_by, is_permanent, expires_at, is_active, blocked_at)
       VALUES ($1, $2, 'manual_vpn', $3, $4, $5, true, $6)
       ON CONFLICT (ip) WHERE is_active = true DO UPDATE SET
         reason = EXCLUDED.reason,
         type = EXCLUDED.type,
         blocked_by = EXCLUDED.blocked_by,
         is_permanent = EXCLUDED.is_permanent,
         expires_at = EXCLUDED.expires_at,
         blocked_at = EXCLUDED.blocked_at`,
      [
        cleanIp,
        String(reason || 'Manual VPN block').slice(0, 500),
        req.user.username,
        permanent,
        permanent ? null : Date.now() + duration,
        Date.now(),
      ],
    );
    invalidateVpnBlock(cleanIp);
    vpnBlockCache.clear();
    await logBanEvent(
      null,
      cleanIp,
      null,
      'vpn_block_created',
      String(reason || 'Manual VPN block').slice(0, 500),
      { blockedBy: req.user.username },
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to block VPN IP' });
  }
});

app.post('/__sb__/ban-intel/vpn-unblock', express.json(), requireModerator, async (req, res) => {
  const { ip } = req.body || {};
  const cleanIp = normalizeIp(ip);
  if (!cleanIp) return res.status(400).json({ error: 'Valid IP required' });
  try {
    await neon.execute('UPDATE vpn_blocks SET is_active = false WHERE ip = $1', [cleanIp]);
    invalidateVpnBlock(cleanIp);
    vpnBlockCache.clear();
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to unblock VPN IP' });
  }
});

app.get('/__sb__/ban-intel/vpn-list', requireModerator, async (req, res) => {
  try {
    const rows = await neon.query(
      'SELECT * FROM vpn_blocks WHERE is_active = true ORDER BY blocked_at DESC',
    );
    res.json({ ok: true, blocks: rows || [] });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load VPN blocks' });
  }
});

// ---------------------------------------------------------------------------
// Auto Moderation API
// ---------------------------------------------------------------------------

app.get('/__sb__/auto-mod/config', requireModerator, async (req, res) => {
  try {
    const config = await getAutoModConfig();
    res.json({ ok: true, config });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load auto-mod config' });
  }
});

app.patch('/__sb__/auto-mod/config', express.json(), requireModerator, async (req, res) => {
  const updates = req.body || {};
  const allowed = [
    'enabled',
    'auto_mute_enabled',
    'auto_mute_threshold',
    'auto_mute_window_ms',
    'auto_mute_duration_ms',
    'auto_ban_enabled',
    'auto_ban_threshold',
    'auto_ban_window_ms',
    'auto_ban_duration_ms',
    'auto_kick_enabled',
    'auto_kick_threshold',
    'auto_kick_window_ms',
    'auto_freeze_enabled',
    'auto_freeze_threshold',
    'auto_freeze_window_ms',
    'spam_message_max_length',
    'spam_duplicate_window_ms',
    'max_mentions_per_message',
    'max_links_per_message',
  ];
  const sets = [];
  const params = [];
  for (const [key, value] of Object.entries(updates)) {
    if (!allowed.includes(key)) continue;
    params.push(value);
    sets.push(`${key} = $${params.length}`);
  }
  if (!sets.length) return res.status(400).json({ error: 'No valid fields to update' });
  params.push(Date.now());
  sets.push(`updated_at = $${params.length}`);
  try {
    await neon.queryOne(`UPDATE auto_mod_config SET ${sets.join(', ')} WHERE id = 1`, params);
    await recordChange('auto_mod_config', 'update', '1', req.user.username, updates);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to update auto-mod config' });
  }
});

app.get('/__sb__/auto-mod/actions', requireModerator, async (req, res) => {
  const { limit } = req.query;
  try {
    const rows = await neon.query(
      'SELECT * FROM auto_mod_actions ORDER BY created_at DESC LIMIT $1',
      [Math.min(Number(limit || 100), 500)],
    );
    res.json({ ok: true, actions: rows || [] });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load auto-mod actions' });
  }
});

app.get('/__sb__/auto-mod/messages', requireModerator, async (req, res) => {
  const { username, limit } = req.query;
  try {
    let sql = 'SELECT * FROM auto_mod_messages';
    const params = [];
    if (username) {
      sql += ' WHERE username = $1';
      params.push(username);
    }
    sql += ' ORDER BY created_at DESC LIMIT $' + (params.length + 1);
    params.push(Math.min(Number(limit || 100), 500));
    const rows = await neon.query(sql, params);
    res.json({ ok: true, messages: rows || [] });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load auto-mod messages' });
  }
});

// ---------------------------------------------------------------------------
// Push Notifications
// ---------------------------------------------------------------------------
async function sendPushToSubscriptions(subscriptions, payload) {
  if (!vapidKeys) return { sent: 0, failed: 0, error: 'VAPID keys not configured' };
  const webpush = require('web-push');
  webpush.setVapidDetails(VAPID_SUBJECT, vapidKeys.publicKey, vapidKeys.privateKey);
  const notification = buildPushPayload(payload);
  const ttl = Number(payload.ttl) > 0 ? Number(payload.ttl) : 604800;
  let sent = 0,
    failed = 0;
  for (const sub of subscriptions || []) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        notification,
        { timeout: 4000, TTL: ttl, urgency: payload.urgency || 'normal' },
      );
      sent++;
      try {
        await neon.execute('UPDATE push_subscriptions SET last_used_at = $2 WHERE endpoint = $1', [
          sub.endpoint,
          Date.now(),
        ]);
      } catch (_) {}
    } catch (e) {
      failed++;
      // Remove subscriptions that can never deliver again (expired or minted
      // against an old VAPID key).
      if (isDeadPushSubscription(e.statusCode)) {
        try {
          await neon.execute('DELETE FROM push_subscriptions WHERE endpoint = $1', [sub.endpoint]);
        } catch (_) {}
      }
    }
  }
  return { sent, failed };
}

app.post('/__sb__/push/unsubscribe', express.json(), async (req, res) => {
  const { endpoint } = req.body || {};
  if (!endpoint) return res.status(400).json({ error: 'Endpoint required' });
  try {
    await neon.execute('DELETE FROM push_subscriptions WHERE endpoint = $1 AND username = $2', [
      endpoint,
      req.user.username,
    ]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to unsubscribe' });
  }
});

/* Inline reply sent straight from a chat notification's text action while the
   app is closed. Mirrors the chat send route's restrictions so replying from a
   notification can't bypass mutes, blocks, slow mode or auto-moderation. */
app.post('/__sb__/push/reply', express.json(), requireWritable, async (req, res) => {
  const to = String(req.body?.to || '').trim();
  const text = String(req.body?.text || '')
    .trim()
    .slice(0, 2000);
  const from = req.user.username;
  if (!to || !text) return res.status(400).json({ error: 'Recipient and message required' });
  if (to === from) return res.status(400).json({ error: 'Choose another recipient' });
  try {
    const recipient = await neon.queryOne('SELECT username FROM users WHERE username = $1', [to]);
    if (!recipient) return res.status(404).json({ error: 'Recipient not found' });
    const blocked = await neon.queryOne(
      'SELECT 1 FROM blocks WHERE (blocker = $1 AND blocked = $2) OR (blocker = $2 AND blocked = $1) LIMIT 1',
      [from, to],
    );
    if (blocked) return res.status(403).json({ code: 'blocked', error: 'Contact is blocked' });
    const restriction = await chatRestriction(from);
    if (restriction) return res.status(restriction.status).json(restriction);
    const slow = await neon.queryOne('SELECT * FROM slow_mode WHERE username = $1', [from]);
    if (slow?.seconds) {
      const last = await neon.queryOne(
        'SELECT sent_at FROM chat_messages WHERE from_username = $1 ORDER BY sent_at DESC LIMIT 1',
        [from],
      );
      const lastAt = Math.max(Number(slow.since) || 0, Number(last?.sent_at) || 0);
      const remaining = lastAt + Number(slow.seconds) * 1000 - Date.now();
      if (remaining > 0) {
        return res.status(429).json({
          code: 'slowmode',
          error: 'Slow mode is active',
          retryAfter: Math.ceil(remaining / 1000),
        });
      }
    }
    const modResult = await runAutoModChecks(from, req.clientIp, req.clientFp, text);
    if (modResult && modResult.action) {
      return res.status(403).json({
        code: 'auto_' + modResult.action.type,
        error: 'Message blocked by automatic moderation',
        detail: modResult.action.reason,
      });
    }
    const now = Date.now();
    const messageId = crypto.randomUUID();
    const msg = await neon.queryOne(
      `INSERT INTO chat_messages
         (message_id, from_username, to_username, message_type, text, data, sent_at, delivered_at, created_at)
       VALUES ($1, $2, $3, 'text', $4, '{}', $5, $5, $5)
       RETURNING *`,
      [messageId, from, to, text, now],
    );
    await notifyChatRecipient(from, to, 'text', text, msg?.message_id || messageId);
    res.json({ ok: true, message: chatMessage(msg) });
  } catch (e) {
    res.status(500).json({ error: 'Failed to send reply' });
  }
});

app.post('/__sb__/push/test', async (req, res) => {
  const { username } = req.body || {};
  if (username && username !== req.user.username && !moderator(req.user))
    return res.status(403).json({ error: 'Moderator required' });
  const target = username || req.user.username;
  try {
    const subs = await neon.query('SELECT * FROM push_subscriptions WHERE username = $1', [target]);
    const result = await sendPushToSubscriptions(subs, {
      title: 'SafeBeef — Test Notification',
      body: 'Push notifications are working. The buttons below are live.',
      type: 'info',
      tag: 'safebeef-test',
      actions: pushActionSet('test'),
    });
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(500).json({ error: 'Failed to send test push: ' + e.message });
  }
});

app.post('/__sb__/push/send', express.json(), requireModerator, async (req, res) => {
  const body = req.body || {};
  const { username, title, body: text } = body;
  if (!username) return res.status(400).json({ error: 'Username required' });
  if (!title && !text) return res.status(400).json({ error: 'Title or body required' });
  try {
    const subs = await neon.query('SELECT * FROM push_subscriptions WHERE username = $1', [
      username,
    ]);
    const result = await sendPushToSubscriptions(subs, {
      title: title || 'SafeBeef',
      body: text || 'You have a new notification.',
      type: body.type || 'info',
      tag: body.tag || 'safebeef',
      url: body.url || './',
      data: body.data || {},
      icon: body.icon,
      badge: body.badge,
      vibrate: Array.isArray(body.vibrate) ? body.vibrate.slice(0, 3) : undefined,
      renotify: body.renotify,
      requireInteraction: body.requireInteraction,
      silent: body.silent,
      urgency: body.urgency,
      ttl: body.ttl,
      actions: normalizePushActions(body.actions) || undefined,
    });
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(500).json({ error: 'Failed to send push: ' + e.message });
  }
});

app.get('/__sb__/push/subscriptions', async (req, res) => {
  try {
    const subscriptions = moderator(req.user)
      ? await neon.query('SELECT * FROM push_subscriptions ORDER BY created_at DESC')
      : await neon.query(
          'SELECT * FROM push_subscriptions WHERE username = $1 ORDER BY created_at DESC',
          [req.user.username],
        );
    res.json({ ok: true, subscriptions: subscriptions || [] });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load subscriptions' });
  }
});
function chatMessage(row) {
  if (!row) return null;
  const data = row.data && typeof row.data === 'object' ? row.data : {};
  return {
    ...data,
    ...row,
    id: row.id,
    messageId: row.message_id,
    from: row.from_username,
    to: row.to_username,
    text: row.text || '',
    type: row.message_type || 'text',
    sentAt: Number(row.sent_at),
    deliveredAt: row.delivered_at == null ? null : Number(row.delivered_at),
    readAt: row.read_at == null ? null : Number(row.read_at),
    editedAt: row.edited_at == null ? null : Number(row.edited_at),
    deleted: !!row.deleted,
  };
}

async function chatRestriction(username) {
  const restriction = await writeRestriction(username);
  if (restriction) return restriction;
  const mute = await activeMute(username);
  if (mute) {
    return {
      status: 403,
      code: 'muted',
      error: 'Your account is muted',
      detail: mute.reason,
      until: mute.expires_at,
    };
  }
  return null;
}

const CHAT_PUSH_PREVIEW = {
  image: 'Sent you a photo',
  video: 'Sent you a video',
  audio: 'Sent you a voice message',
  location: 'Shared a location with you',
  pay: 'Sent you a payment',
  digital: 'Sent you a digital item',
  sticker: 'Sent you a sticker',
};

/* Push so the recipient is notified even when their tab or the app is fully
   closed. Awaited so serverless runtimes don't cancel it after responding. */
async function notifyChatRecipient(from, to, messageType, text, messageId) {
  let body = String(text || '').trim();
  if (!body) body = CHAT_PUSH_PREVIEW[messageType] || 'Sent you a message';
  if (body.length > 140) body = body.slice(0, 137) + '...';
  await sendPushToUser(to, {
    title: 'Message from @' + from,
    body,
    type: 'chat',
    tag: 'chat-' + from,
    renotify: true,
    silent: false,
    url: './?chat=' + encodeURIComponent(from),
    data: { type: 'chat', chat: from, from, messageId, kind: messageType },
  });
}

app.get('/__sb__/chat/messages', async (req, res) => {
  const { with: withUser, before, limit } = req.query;
  if (!withUser) return res.status(400).json({ error: 'Conversation user required' });
  const username = req.user.username;
  const beforeTs = before ? Number(before) : Date.now() + 1;
  const lim = Math.min(200, Math.max(1, parseInt(limit, 10) || 100));
  if (!Number.isFinite(beforeTs)) return res.status(400).json({ error: 'Invalid message cursor' });
  try {
    const messages = await neon.query(
      `SELECT * FROM chat_messages
       WHERE ((from_username = $1 AND to_username = $2)
           OR (from_username = $2 AND to_username = $1))
         AND sent_at < $3 AND deleted = false
       ORDER BY sent_at DESC
       LIMIT $4`,
      [username, withUser, beforeTs, lim],
    );
    res.json({ ok: true, messages: messages.map(chatMessage) });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load messages' });
  }
});

app.post('/__sb__/chat/messages', express.json(), requireWritable, async (req, res) => {
  const { to, text, type, ...extra } = req.body || {};
  const username = req.user.username;
  const messageType = String(type || 'text');
  const cleanText = String(text || '').trim();
  const allowedTypes = ['text', 'image', 'video', 'audio', 'location', 'pay', 'digital', 'sticker'];
  if (!to || to === username) return res.status(400).json({ error: 'Choose another recipient' });
  if (!allowedTypes.includes(messageType))
    return res.status(400).json({ error: 'Unsupported message type' });
  if (cleanText.length > 4000) return res.status(400).json({ error: 'Message is too long' });
  if (
    !cleanText &&
    !['image', 'video', 'audio', 'location', 'pay', 'digital', 'sticker'].includes(messageType)
  ) {
    return res.status(400).json({ error: 'Message content required' });
  }
  try {
    const recipient = await neon.queryOne('SELECT username FROM users WHERE username = $1', [to]);
    if (!recipient) return res.status(404).json({ error: 'Recipient not found' });
    const blocked = await neon.queryOne(
      'SELECT 1 FROM blocks WHERE (blocker = $1 AND blocked = $2) OR (blocker = $2 AND blocked = $1) LIMIT 1',
      [username, to],
    );
    if (blocked) return res.status(403).json({ code: 'blocked', error: 'Contact is blocked' });
    const restriction = await chatRestriction(username);
    if (restriction) return res.status(restriction.status).json(restriction);

    const slow = await neon.queryOne('SELECT * FROM slow_mode WHERE username = $1', [username]);
    if (slow?.seconds) {
      const last = await neon.queryOne(
        'SELECT sent_at FROM chat_messages WHERE from_username = $1 ORDER BY sent_at DESC LIMIT 1',
        [username],
      );
      const lastAt = Math.max(Number(slow.since) || 0, Number(last?.sent_at) || 0);
      const remaining = lastAt + Number(slow.seconds) * 1000 - Date.now();
      if (remaining > 0) {
        return res.status(429).json({
          code: 'slowmode',
          error: 'Slow mode is active',
          retryAfter: Math.ceil(remaining / 1000),
        });
      }
    }

    // Auto moderation checks
    if (messageType === 'text' && cleanText) {
      const modResult = await runAutoModChecks(username, req.clientIp, req.clientFp, cleanText);
      if (modResult && modResult.action) {
        const { action } = modResult;
        if (action.type === 'mute') {
          return res.status(403).json({
            code: 'auto_muted',
            error: 'You have been auto-muted for spam',
            detail: action.reason,
            duration: action.duration,
          });
        }
        if (action.type === 'ban') {
          return res.status(403).json({
            code: 'auto_banned',
            error: 'You have been auto-banned',
            detail: action.reason,
            duration: action.duration,
          });
        }
        if (action.type === 'freeze') {
          return res.status(403).json({
            code: 'auto_frozen',
            error: 'Your account has been auto-frozen',
            detail: action.reason,
          });
        }
        if (action.type === 'kick') {
          return res.status(403).json({
            code: 'auto_kicked',
            error: 'You have been auto-kicked',
            detail: action.reason,
          });
        }
      }
    }

    const {
      to: _to,
      text: _text,
      type: _type,
      username: _username,
      from: _from,
      id: _id,
      sentAt: _sentAt,
      deliveredAt: _deliveredAt,
      readAt: _readAt,
      editedAt: _editedAt,
      ...clientData
    } = extra;
    const data = JSON.stringify(clientData);
    const now = Date.now();
    const messageId = crypto.randomUUID();

    if (messageType === 'pay') {
      const amount = Number(clientData.amount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) {
        return res.status(400).json({ error: 'Invalid payment amount' });
      }
      const msg = await neon.queryOne(
        `WITH debited AS (
           UPDATE user_balance SET balance = balance - $7, updated_at = $8
           WHERE username = $1 AND balance >= $7 RETURNING balance
         ), credited AS (
           INSERT INTO user_balance (username, balance, updated_at)
           SELECT $2, 1250 + $7, $8 WHERE EXISTS (SELECT 1 FROM debited)
           ON CONFLICT (username) DO UPDATE
             SET balance = user_balance.balance + $7, updated_at = $8
           RETURNING balance
         ), inserted AS (
           INSERT INTO chat_messages
             (message_id, from_username, to_username, message_type, text, data, sent_at, delivered_at, created_at)
           SELECT $6, $1, $2, $3, $4, $5, $8, $8, $8
           WHERE EXISTS (SELECT 1 FROM debited) AND EXISTS (SELECT 1 FROM credited)
           RETURNING *
         )
         SELECT * FROM inserted`,
        [username, to, messageType, cleanText, data, messageId, amount, now],
      );
      if (!msg)
        return res
          .status(402)
          .json({ code: 'insufficient_balance', error: 'Insufficient balance' });
      await notifyChatRecipient(username, to, messageType, cleanText, msg.message_id);
      return res.json({ ok: true, message: chatMessage(msg) });
    }

    const msg = await neon.queryOne(
      `INSERT INTO chat_messages
         (message_id, from_username, to_username, message_type, text, data, sent_at, delivered_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $7)
       RETURNING *`,
      [messageId, username, to, messageType, cleanText, data, now],
    );
    await notifyChatRecipient(username, to, messageType, cleanText, msg?.message_id || messageId);
    res.json({ ok: true, message: chatMessage(msg) });
  } catch (e) {
    res.status(500).json({ error: 'Failed to send message' });
  }
});

// ---------------------------------------------------------------------------
// Chat Message Actions (read / edit / delete)
// ---------------------------------------------------------------------------
app.post('/__sb__/chat/messages/:messageId/read', async (req, res) => {
  const { messageId } = req.params;
  try {
    await neon.execute(
      'UPDATE chat_messages SET read_at = COALESCE(read_at, $2) WHERE id = $1 AND to_username = $3 AND deleted = false',
      [messageId, Date.now(), req.user.username],
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to mark read' });
  }
});

app.patch('/__sb__/chat/messages/:messageId', express.json(), requireWritable, async (req, res) => {
  const { messageId } = req.params;
  const { text } = req.body || {};
  const cleanText = String(text || '').trim();
  if (!cleanText) return res.status(400).json({ error: 'Text required' });
  if (cleanText.length > 4000) return res.status(400).json({ error: 'Message is too long' });
  try {
    const msg = await neon.queryOne(
      'UPDATE chat_messages SET text = $1, edited_at = $2 WHERE id = $3 AND from_username = $4 AND deleted = false RETURNING *',
      [cleanText, Date.now(), messageId, req.user.username],
    );
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    res.json({ ok: true, message: chatMessage(msg) });
  } catch (e) {
    res.status(500).json({ error: 'Failed to edit message' });
  }
});

app.delete('/__sb__/chat/messages/:messageId', requireWritable, async (req, res) => {
  const { messageId } = req.params;
  try {
    const msg = await neon.queryOne(
      'UPDATE chat_messages SET deleted = true WHERE id = $1 AND from_username = $2 RETURNING id',
      [messageId, req.user.username],
    );
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to delete message' });
  }
});

// ---------------------------------------------------------------------------
// Reports and Appeals
// ---------------------------------------------------------------------------
const APPEAL_PREFIX = '[Ban appeal] ';
const APPEAL_MARKER = 'appeal';
const REPORT_STATUSES = new Set(['pending', 'approved', 'denied', 'dismissed', 'resolved']);

function normalizeIp(value) {
  let ip = String(value || '').trim();
  if (!ip) return '';
  const bracketed = ip.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (bracketed) ip = bracketed[1];
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  const v4WithPort = ip.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/);
  if (v4WithPort) ip = v4WithPort[1];
  const zone = ip.indexOf('%');
  if (zone !== -1) ip = ip.slice(0, zone);
  // Canonicalise IPv6 to a single comparable form (8 groups, no leading zeros)
  // so a ban entered as "2607:fb91:...:7ab5" matches however the client/server
  // writes the same address (expanded, compressed, or with leading zeros).
  if (ip.includes(':')) {
    try {
      ip = ip.toLowerCase();
      const halves = ip.split('::');
      const head = halves[0] ? halves[0].split(':').filter(Boolean) : [];
      const tail = halves.length > 1 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
      const fill = Math.max(0, 8 - head.length - tail.length);
      const groups = halves.length > 1 ? head.concat(new Array(fill).fill('0'), tail) : head;
      ip = groups.map(g => g.replace(/^0+/, '') || '0').join(':');
    } catch (e) {
      /* leave as-is */
    }
  }
  return ip;
}

function normalizeFingerprint(value) {
  const fp = String(value || '')
    .trim()
    .toLowerCase();
  return /^[a-f0-9]{16,128}$/.test(fp) ? fp : '';
}

function clientIp(req) {
  // Vercel overwrites x-real-ip and appends the real address to x-forwarded-for.
  // Prefer those over client-controlled headers so bans cannot be evaded.
  const real = normalizeIp(req.headers['x-real-ip']);
  if (real && validIp(real)) return real;
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) {
    const chain = String(forwarded)
      .split(',')
      .map(part => part.trim())
      .filter(Boolean);
    // The left-most entry is the originating client; later entries are proxies.
    const ip = normalizeIp(chain[0]);
    if (ip && validIp(ip)) return ip;
  }
  const fallback = normalizeIp(req.ip || req.socket?.remoteAddress);
  return fallback && validIp(fallback) ? fallback : 'unknown';
}

// Server-side device fingerprint fallback for diagnostics (e.g. a raw
// /ip-ban/check-self hit with no X-SB-Fp header). This is NOT used for ban
// enforcement — only to keep the check-self response informative. It is stable
// for a given client's request headers.
function deriveRequestFingerprint(req) {
  const h = req.headers || {};
  const material = [
    String(h['user-agent'] || ''),
    String(h['accept-language'] || ''),
    String(h['sec-ch-ua'] || ''),
    String(h['sec-ch-ua-platform'] || ''),
    String(h['sec-ch-ua-mobile'] || ''),
    String(h['accept'] || ''),
  ].join('|');
  return crypto.createHash('sha256').update(material).digest('hex').slice(0, 32);
}

app.get('/__sb__/appeals', async (req, res) => {
  const { status } = req.query;
  if (status && !REPORT_STATUSES.has(status))
    return res.status(400).json({ error: 'Invalid appeal status' });
  try {
    await ensureReportsBanRef();
    const reports = moderator(req.user)
      ? await neon.query(
          "SELECT * FROM reports WHERE message_id = 'appeal' OR reason LIKE $1 ORDER BY created_at DESC",
          [APPEAL_PREFIX + '%'],
        )
      : await neon.query(
          "SELECT * FROM reports WHERE reporter = $1 AND (message_id = 'appeal' OR reason LIKE $2) ORDER BY created_at DESC",
          [req.user.username, APPEAL_PREFIX + '%'],
        );
    const appeals = reports.filter(report => !status || report.status === status);
    res.json({ ok: true, appeals });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load appeals' });
  }
});

app.post('/__sb__/appeals', express.json(), async (req, res) => {
  const { target, reason } = req.body || {};
  const cleanTarget = String(target || '')
    .trim()
    .replace(/^@/, '');
  const cleanReason = String(reason || '').trim();
  const banRef =
    String(req.body?.banRef || req.body?.ban_ref || '')
      .trim()
      .slice(0, 100) || null;
  if (!cleanTarget || cleanReason.length < 10 || cleanReason.length > 1000) {
    return res.status(400).json({ error: 'Appeal must be 10–1,000 characters' });
  }
  try {
    await ensureReportsBanRef();
    let ban;
    if (cleanTarget.startsWith('ip:')) {
      const ip = normalizeIp(cleanTarget.slice(3));
      if (ip !== clientIp(req))
        return res.status(403).json({ error: 'You can only appeal your own IP ban' });
      ban = await neon.queryOne(
        'SELECT * FROM ip_bans WHERE ip = $1 AND is_active = true AND (expires_at IS NULL OR expires_at > $2) ORDER BY created_at DESC LIMIT 1',
        [ip, Date.now()],
      );
    } else if (cleanTarget.startsWith('fp:')) {
      const fp = normalizeFingerprint(cleanTarget.slice(3));
      if (!fp || fp !== normalizeFingerprint(req.headers['x-sb-fp'])) {
        return res.status(403).json({ error: 'You can only appeal your own device ban' });
      }
      ban = await neon.queryOne(
        'SELECT * FROM ip_bans WHERE fingerprint = $1 AND is_active = true AND (expires_at IS NULL OR expires_at > $2) ORDER BY created_at DESC LIMIT 1',
        [fp, Date.now()],
      );
    } else {
      if (cleanTarget !== req.user.username)
        return res.status(403).json({ error: 'You can only appeal your own account ban' });
      ban = await activeBan(cleanTarget);
    }
    if (!ban) return res.status(400).json({ error: 'No active ban to appeal' });
    // One pending appeal per specific restriction (ban_ref), so a fresh ban gets
    // a fresh appeal slot and approvals never carry over to a different ban.
    const pending = await neon.queryOne(
      'SELECT id FROM reports WHERE reporter = $1 AND reported = $2 AND status = $3 AND reason LIKE $4 AND ban_ref IS NOT DISTINCT FROM $5 LIMIT 1',
      [req.user.username, cleanTarget, 'pending', APPEAL_PREFIX + '%', banRef],
    );
    if (pending) return res.status(409).json({ error: 'You already have a pending appeal' });
    const appeal = await neon.queryOne(
      `INSERT INTO reports (reporter, reported, reason, message_id, status, created_at, ban_ref)
       VALUES ($1, $2, $3, 'appeal', 'pending', $4, $5)
       RETURNING *`,
      [req.user.username, cleanTarget, APPEAL_PREFIX + cleanReason, Date.now(), banRef],
    );
    await notifyModerators(
      {
        title: 'New ban appeal',
        body: `@${req.user.username} appealed: ${cleanReason.slice(0, 140)}`,
        type: 'info',
        tag: 'safebeef-appeal',
        url: './?mod=appeals',
        data: { type: 'appeal', appealId: appeal?.id, reporter: req.user.username, target: cleanTarget },
      },
      req.user.username,
    );
    res.json({ ok: true, appeal });
  } catch (e) {
    res.status(500).json({ error: 'Failed to submit appeal' });
  }
});

app.get('/__sb__/reports', requireModerator, async (req, res) => {
  const { status } = req.query;
  if (status && !REPORT_STATUSES.has(status))
    return res.status(400).json({ error: 'Invalid report status' });
  try {
    const reports = status
      ? await neon.query('SELECT * FROM reports WHERE status = $1 ORDER BY created_at DESC', [
          status,
        ])
      : await neon.query('SELECT * FROM reports ORDER BY created_at DESC');
    res.json({ ok: true, reports: reports || [] });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load reports' });
  }
});

app.post('/__sb__/reports', express.json(), async (req, res) => {
  const { reported, reason, messageId } = req.body || {};
  const cleanReason = String(reason || '').trim();
  if (!reported || cleanReason.length < 3 || cleanReason.length > 1000) {
    return res.status(400).json({ error: 'Reported user and a valid reason are required' });
  }
  if (cleanReason.startsWith(APPEAL_PREFIX)) {
    return res.status(400).json({ error: 'Use the appeal form to appeal a restriction' });
  }
  try {
    const target = await neon.queryOne('SELECT username FROM users WHERE username = $1', [
      reported,
    ]);
    if (!target) return res.status(404).json({ error: 'Reported user not found' });
    if (messageId) {
      const message = await neon.queryOne(
        'SELECT from_username, to_username FROM chat_messages WHERE id = $1',
        [messageId],
      );
      if (
        !message ||
        (message.from_username !== req.user.username && message.to_username !== req.user.username)
      ) {
        return res.status(403).json({ error: 'Message not found in your conversations' });
      }
    }
    const recent = await neon.queryOne(
      'SELECT id FROM reports WHERE reporter = $1 AND reported = $2 AND created_at > $3 LIMIT 1',
      [req.user.username, reported, Date.now() - 60000],
    );
    if (recent) return res.status(429).json({ error: 'You already reported this user recently' });
    const report = await neon.queryOne(
      `INSERT INTO reports (reporter, reported, reason, message_id, status, created_at)
       VALUES ($1, $2, $3, $4, 'pending', $5)
       RETURNING *`,
      [req.user.username, reported, cleanReason, messageId || null, Date.now()],
    );
    await notifyModerators(
      {
        title: 'New report',
        body: `@${req.user.username} reported @${reported}: ${cleanReason.slice(0, 140)}`,
        type: 'info',
        tag: 'safebeef-report',
        url: './?mod=reports',
        data: { type: 'report', reportId: report?.id, reporter: req.user.username, reported },
      },
      req.user.username,
    );
    res.json({ ok: true, report });
  } catch (e) {
    res.status(500).json({ error: 'Failed to create report' });
  }
});

app.post('/__sb__/reports/:id/resolve', express.json(), requireModerator, async (req, res) => {
  const { id } = req.params;
  const requested = String(req.body?.action || '').toLowerCase();
  const status = ['approve', 'approved', 'accept', 'accepted'].includes(requested)
    ? 'approved'
    : ['deny', 'denied', 'reject', 'rejected'].includes(requested)
      ? 'denied'
      : REPORT_STATUSES.has(requested)
        ? requested
        : null;
  const decisionReason = String(req.body?.decisionReason || '')
    .trim()
    .slice(0, 1000);
  if (!status) return res.status(400).json({ error: 'Invalid report decision' });
  try {
    const existing = await neon.queryOne('SELECT * FROM reports WHERE id = $1', [id]);
    if (!existing) return res.status(404).json({ error: 'Report not found' });
    const alreadyResolved = existing.status !== 'pending';
    const finalReason = decisionReason
      ? `${existing.reason || ''}\n\nModerator response: ${decisionReason}`
      : existing.reason;
    const report = await neon.queryOne(
      'UPDATE reports SET status = $1, handled_by = $2, handled_at = $3, reason = $4 WHERE id = $5 RETURNING *',
      [status, req.user.username, Date.now(), finalReason, id],
    );
    // One-time application: only lift a restriction the first time an appeal is
    // approved. Re-resolving an already handled appeal never re-applies, so
    // approvals can't "mix up" and affect a different/later restriction.
    if (!alreadyResolved && status === 'approved' && existing.message_id === APPEAL_MARKER) {
      if (String(existing.reported).startsWith('ip:')) {
        await neon.execute(
          'UPDATE ip_bans SET is_active = false WHERE ip = $1 AND is_active = true',
          [normalizeIp(existing.reported.slice(3))],
        );
        ipBanCache.clear();
      } else if (String(existing.reported).startsWith('fp:')) {
        await neon.execute(
          'UPDATE ip_bans SET is_active = false WHERE fingerprint = $1 AND is_active = true',
          [normalizeFingerprint(existing.reported.slice(3))],
        );
        fpBanCache.clear();
      } else if (existing.reporter === existing.reported) {
        await neon.execute(
          'UPDATE bans SET is_active = false WHERE username = $1 AND is_active = true',
          [existing.reported],
        );
        invalidateAccountBan(existing.reported);
      }
    }
    res.json({ ok: true, report });
  } catch (e) {
    res.status(500).json({ error: 'Failed to resolve report' });
  }
});

// ---------------------------------------------------------------------------
// Hook Logs
// ---------------------------------------------------------------------------
function hookLogEntry(row) {
  if (!row) return null;
  const data = row.data && typeof row.data === 'object' ? row.data : {};
  return { ...data, ...row, id: row.id, type: row.event_type, ts: Number(row.ts) };
}

app.get('/__sb__/hooks/logs', async (req, res) => {
  const { username, before, limit } = req.query;
  const requested = username ? String(username) : req.user.username;
  const lim = Math.min(200, Math.max(1, parseInt(limit, 10) || 100));
  const beforeTs = before ? Number(before) : Date.now() + 1;
  if (!Number.isFinite(beforeTs)) return res.status(400).json({ error: 'Invalid log cursor' });
  try {
    const logs = moderator(req.user)
      ? await neon.query(
          'SELECT * FROM hook_logs WHERE (username = $1 OR target = $1) AND ts < $2 ORDER BY ts DESC LIMIT $3',
          [requested, beforeTs, lim],
        )
      : await neon.query(
          `SELECT * FROM hook_logs
           WHERE ((username = $1 AND target = $2) OR (username = $2 AND target = $1)) AND ts < $3
           ORDER BY ts DESC LIMIT $4`,
          [req.user.username, requested, beforeTs, lim],
        );
    res.json({ ok: true, logs: logs.map(hookLogEntry) });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load hook logs' });
  }
});

app.post('/__sb__/hooks/logs', express.json(), async (req, res) => {
  const body = req.body || {};
  const eventType = body.event_type || body.type;
  const incoming = body.explicitTo === req.user.username && body.explicitFrom;
  const from = incoming ? String(body.explicitFrom) : req.user.username;
  const to = incoming ? req.user.username : String(body.to || body.target || '');
  if (!eventType || !to || from === to)
    return res.status(400).json({ error: 'Type and target required' });
  const ts = Number(body.ts) || Date.now();
  if (!Number.isFinite(ts)) return res.status(400).json({ error: 'Invalid log timestamp' });
  try {
    const {
      username: _username,
      event_type: _eventType,
      target: _target,
      data: suppliedData,
      ts: _ts,
      ...fields
    } = body;
    const data =
      suppliedData && typeof suppliedData === 'object'
        ? { ...fields, ...suppliedData, from, to }
        : { ...fields, from, to };
    const log = await neon.queryOne(
      `INSERT INTO hook_logs (username, event_type, target, data, ts)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [from, String(eventType).slice(0, 40), to, JSON.stringify(data), ts],
    );
    res.json({ ok: true, log: hookLogEntry(log) });
  } catch (e) {
    res.status(500).json({ error: 'Failed to add hook log' });
  }
});

// Cross-device module dispatch: enqueue a command for a target user. The target
// picks it up on its next /changes poll (table_name = 'hook_commands') and runs
// it locally. This is what makes users on other devices hookable, not just
// other tabs of the same browser.
app.post('/__sb__/hooks/dispatch', express.json(), async (req, res) => {
  const body = req.body || {};
  const target = String(body.target || '')
    .toLowerCase()
    .trim();
  const moduleId = String(body.moduleId || '').trim();
  const from = req.user.username;
  if (!target || !moduleId)
    return res.status(400).json({ error: 'target and moduleId are required' });
  if (target === String(from).toLowerCase())
    return res.status(400).json({ error: 'You cannot target yourself' });
  const config = body.config && typeof body.config === 'object' ? body.config : {};
  const moduleName = String(body.moduleName || moduleId).slice(0, 80);
  try {
    const exists = await neon.queryOne('SELECT username FROM users WHERE username = $1', [target]);
    if (!exists) return res.status(404).json({ error: 'Target user not found' });
    await recordChange('hook_commands', 'create', target, from, { moduleId, moduleName, config });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to dispatch module' });
  }
});

// ---------------------------------------------------------------------------
// User Preferences
// ---------------------------------------------------------------------------
app.get('/__sb__/user/prefs', async (req, res) => {
  try {
    const prefs = await neon.queryOne('SELECT prefs FROM user_prefs WHERE username = $1', [
      req.user.username,
    ]);
    res.json({
      ok: true,
      prefs: prefs ? (typeof prefs.prefs === 'string' ? JSON.parse(prefs.prefs) : prefs.prefs) : {},
    });
  } catch (e) {
    res.json({ ok: true, prefs: {} });
  }
});

app.patch('/__sb__/user/prefs', express.json(), requireWritable, async (req, res) => {
  const prefs = req.body || {};
  if (JSON.stringify(prefs).length > 100000)
    return res.status(413).json({ error: 'Preferences are too large' });
  try {
    await neon.queryOne(
      `INSERT INTO user_prefs (username, prefs, updated_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (username) DO UPDATE SET prefs = EXCLUDED.prefs, updated_at = EXCLUDED.updated_at
       RETURNING *`,
      [req.user.username, JSON.stringify(prefs), Date.now()],
    );
    res.json({ ok: true, prefs });
  } catch (e) {
    res.status(500).json({ error: 'Failed to save prefs' });
  }
});

// ---------------------------------------------------------------------------
// Pane Settings
// ---------------------------------------------------------------------------
app.get('/__sb__/user/pane', async (req, res) => {
  try {
    const pane = await neon.queryOne('SELECT settings FROM pane_settings WHERE username = $1', [
      req.user.username,
    ]);
    res.json({
      ok: true,
      settings: pane
        ? typeof pane.settings === 'string'
          ? JSON.parse(pane.settings)
          : pane.settings
        : {},
    });
  } catch (e) {
    res.json({ ok: true, settings: {} });
  }
});

app.patch('/__sb__/user/pane', express.json(), requireWritable, async (req, res) => {
  const settings = req.body || {};
  if (JSON.stringify(settings).length > 100000)
    return res.status(413).json({ error: 'Pane settings are too large' });
  try {
    await neon.queryOne(
      `INSERT INTO pane_settings (username, settings, updated_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (username) DO UPDATE SET settings = EXCLUDED.settings, updated_at = EXCLUDED.updated_at
       RETURNING *`,
      [req.user.username, JSON.stringify(settings), Date.now()],
    );
    res.json({ ok: true, settings });
  } catch (e) {
    res.status(500).json({ error: 'Failed to save pane settings' });
  }
});

// ---------------------------------------------------------------------------
// Balance
// ---------------------------------------------------------------------------
app.get('/__sb__/user/balance', async (req, res) => {
  try {
    const bal = await neon.queryOne('SELECT balance FROM user_balance WHERE username = $1', [
      req.user.username,
    ]);
    res.json({ ok: true, balance: bal ? Number(bal.balance) : 1250 });
  } catch (e) {
    res.json({ ok: true, balance: 1250 });
  }
});

app.patch('/__sb__/user/balance', express.json(), requireModerator, async (req, res) => {
  const { username, amount } = req.body || {};
  const value = Number(amount);
  if (!username || !Number.isFinite(value) || value < 0 || value > 1000000000) {
    return res.status(400).json({ error: 'Valid username and amount required' });
  }
  try {
    const bal = await neon.queryOne(
      `INSERT INTO user_balance (username, balance, updated_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (username) DO UPDATE SET balance = EXCLUDED.balance, updated_at = EXCLUDED.updated_at
       RETURNING *`,
      [username, value, Date.now()],
    );
    res.json({ ok: true, balance: Number(bal.balance) });
  } catch (e) {
    res.status(500).json({ error: 'Failed to set balance' });
  }
});

// ---------------------------------------------------------------------------
// S3 Storage Endpoints
// ---------------------------------------------------------------------------
function cleanStorageKey(value) {
  const key = String(value || '').replace(/^\/+/, '');
  if (!key || key.length > 512 || /[\\\u0000-\u001f"]/.test(key)) return null; // eslint-disable-line no-control-regex -- rejects control chars in storage keys
  const parts = key.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) return null;
  return key;
}

function canAccessStorage(req, key) {
  if (key.startsWith(`users/${req.user.username}/`)) return true;
  return moderator(req.user) && key.startsWith('users/');
}

app.get('/__sb__/storage/test', async (req, res) => {
  const ok = await neon.ensureS3Bucket();
  res.json({ ok, message: ok ? 'Storage ready' : 'Storage bucket unavailable' });
});

app.post('/__sb__/storage/upload', express.json(), async (req, res) => {
  const key = cleanStorageKey(req.body?.key);
  const contentType = String(req.body?.contentType || 'application/octet-stream');
  const body = req.body?.body;
  if (!key || !body) return res.status(400).json({ error: 'Key and body required' });
  if (!canAccessStorage(req, key))
    return res.status(403).json({ error: 'You can only upload to your own storage' });
  if (!/^[A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+$/.test(contentType))
    return res.status(400).json({ error: 'Invalid content type' });
  let buffer;
  try {
    if (Array.isArray(body)) {
      if (!body.every(value => Number.isInteger(value) && value >= 0 && value <= 255))
        throw new Error('Invalid byte array');
      buffer = Buffer.from(body);
    } else if (typeof body === 'string') {
      const dataUrl = body.match(/^data:[^;,]+;base64,([\s\S]*)$/i);
      buffer = Buffer.from(dataUrl ? dataUrl[1] : body, 'base64');
    } else {
      return res.status(400).json({ error: 'Body must be base64 text or a byte array' });
    }
  } catch (_) {
    return res.status(400).json({ error: 'Invalid upload body' });
  }
  if (!buffer.length || buffer.length > 8 * 1024 * 1024)
    return res.status(413).json({ error: 'Uploads must be between 1 byte and 8 MB' });
  try {
    await neon.s3Upload(key, buffer, contentType, { username: req.user.username });
    res.json({ ok: true, key });
  } catch (e) {
    res.status(500).json({ error: 'Upload failed' });
  }
});

app.get(/^\/__sb__\/storage\/download\/(.+)$/, async (req, res) => {
  const key = cleanStorageKey(req.params[0]);
  if (!key) return res.status(400).json({ error: 'Invalid storage key' });
  if (!canAccessStorage(req, key))
    return res.status(403).json({ error: 'You cannot access this file' });
  try {
    const stream = await neon.s3Download(key);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(key)}"`);
    stream.pipe(res);
  } catch (e) {
    res.status(404).json({ error: 'File not found' });
  }
});

app.get(/^\/__sb__\/storage\/url\/(.+)$/, async (req, res) => {
  const key = cleanStorageKey(req.params[0]);
  if (!key) return res.status(400).json({ error: 'Invalid storage key' });
  if (!canAccessStorage(req, key))
    return res.status(403).json({ error: 'You cannot access this file' });
  const requested = Number(req.query.expiresIn);
  const expiresIn = Number.isFinite(requested) ? Math.max(60, Math.min(3600, requested)) : 3600;
  try {
    const url = await neon.s3GetSignedUrl(key, expiresIn);
    res.json({ ok: true, url });
  } catch (e) {
    res.status(500).json({ error: 'Failed to generate URL' });
  }
});

app.delete(/^\/__sb__\/storage\/(.+)$/, async (req, res) => {
  const key = cleanStorageKey(req.params[0]);
  if (!key) return res.status(400).json({ error: 'Invalid storage key' });
  if (!canAccessStorage(req, key))
    return res.status(403).json({ error: 'You cannot delete this file' });
  try {
    await neon.s3Delete(key);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Delete failed' });
  }
});

app.get('/__sb__/storage/list', async (req, res) => {
  const requestedPrefix = cleanStorageKey(req.query.prefix ? `${req.query.prefix}/` : '');
  const ownPrefix = `users/${req.user.username}/`;
  const prefix = moderator(req.user)
    ? requestedPrefix && requestedPrefix.startsWith('users/')
      ? requestedPrefix
      : 'users/'
    : ownPrefix;
  try {
    const files = await neon.s3ListObjects(prefix, 200);
    res.json({ ok: true, files });
  } catch (e) {
    res.status(500).json({ error: 'Failed to list files' });
  }
});

// ---------------------------------------------------------------------------
// Live Updates
// ---------------------------------------------------------------------------
app.get('/__sb__/changes', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const since = Number(req.query.since) || 0;
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const changes = await neon.query(
      'SELECT id, table_name, op, record_id, username, meta, created_at FROM db_changes WHERE id > $1 ORDER BY id ASC LIMIT $2',
      [since, limit],
    );
    res.json({ ok: true, changes: changes || [] });
  } catch (e) {
    // Never break the live poll if change tracking is unavailable.
    res.json({ ok: true, changes: [] });
  }
});

app.get('/__sb__/presence', async (req, res) => {
  try {
    const users = await neon.query(
      `SELECT username, display_name, avatar, color, presence, last_seen_at
       FROM users WHERE show_online = true AND presence <> 'invisible' AND last_seen_at > $1
       ORDER BY last_seen_at DESC LIMIT 200`,
      [Date.now() - 45000],
    );
    res.json({ ok: true, users });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load presence' });
  }
});

app.post('/__sb__/presence/touch', express.json(), async (req, res) => {
  try {
    // An explicit offline signal (sent when the tab/app is hidden or closed)
    // flips presence immediately instead of waiting for the freshness window.
    if (req.body?.offline === true || req.body?.state === 'offline') {
      await neon.execute(
        "UPDATE users SET presence = 'offline', last_seen_at = 0 WHERE username = $1",
        [req.user.username],
      );
      return res.json({ ok: true, offline: true });
    }
    await neon.execute(
      "UPDATE users SET presence = 'online', last_seen_at = $1 WHERE username = $2",
      [Date.now(), req.user.username],
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to update presence' });
  }
});

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------
app.get('/__sb__/blocks', async (req, res) => {
  try {
    const username = String(
      req.query.username || (req.user && req.user.username) || '',
    ).toLowerCase();
    if (!username) return res.status(400).json({ error: 'username required' });
    const rows = await neon.query(
      'SELECT blocked FROM blocks WHERE blocker = $1 ORDER BY created_at DESC',
      [username],
    );
    res.json({ ok: true, blocked: rows.map(r => r.blocked) });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load blocked list' });
  }
});

app.post('/__sb__/blocks', express.json(), async (req, res) => {
  try {
    const blocker = String(
      (req.body && req.body.username) || (req.user && req.user.username) || '',
    ).toLowerCase();
    const blocked = String((req.body && req.body.blocked) || '')
      .toLowerCase()
      .trim();
    if (!blocker || !blocked)
      return res.status(400).json({ error: 'username and blocked are required' });
    if (blocker === blocked) return res.status(400).json({ error: 'You cannot block yourself' });
    await neon.execute(
      'INSERT INTO blocks (blocker, blocked, created_at) VALUES ($1, $2, $3) ON CONFLICT (blocker, blocked) DO NOTHING',
      [blocker, blocked, Date.now()],
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to block user' });
  }
});

app.post('/__sb__/blocks/unblock', express.json(), async (req, res) => {
  try {
    const blocker = String(
      (req.body && req.body.username) || (req.user && req.user.username) || '',
    ).toLowerCase();
    const blocked = String((req.body && req.body.blocked) || '')
      .toLowerCase()
      .trim();
    if (!blocker || !blocked)
      return res.status(400).json({ error: 'username and blocked are required' });
    await neon.execute('DELETE FROM blocks WHERE blocker = $1 AND blocked = $2', [
      blocker,
      blocked,
    ]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to unblock user' });
  }
});

// ---------------------------------------------------------------------------
// Push Notifications
// ---------------------------------------------------------------------------
app.post('/__sb__/push/subscribe', express.json(), async (req, res) => {
  const subscription = req.body?.subscription || req.body;
  const endpoint = String(subscription?.endpoint || '');
  const p256dh = String(subscription?.keys?.p256dh || '');
  const auth = String(subscription?.keys?.auth || '');
  if (!endpoint || !p256dh || !auth)
    return res.status(400).json({ error: 'Subscription endpoint and keys required' });
  if (endpoint.length > 2000 || p256dh.length > 512 || auth.length > 512)
    return res.status(400).json({ error: 'Invalid subscription' });
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password)
      return res.status(400).json({ error: 'Invalid subscription endpoint' });
  } catch (_) {
    return res.status(400).json({ error: 'Invalid subscription endpoint' });
  }
  try {
    const existing = await neon.queryOne(
      'SELECT username FROM push_subscriptions WHERE endpoint = $1',
      [endpoint],
    );
    if (existing && existing.username !== req.user.username)
      return res
        .status(409)
        .json({ error: 'Subscription is already registered to another account' });
    const now = Date.now();
    await neon.queryOne(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth, username, created_at, last_used_at)
       VALUES ($1, $2, $3, $4, $5, $5)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
         username = EXCLUDED.username, last_used_at = EXCLUDED.last_used_at
       RETURNING endpoint`,
      [endpoint, p256dh, auth, req.user.username, now],
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to subscribe' });
  }
});

app.get('/__sb__/push/vapid-public-key', (req, res) => {
  if (vapidKeys) res.json({ publicKey: vapidKeys.publicKey });
  else res.status(500).json({ error: 'VAPID keys not configured' });
});

// ---------------------------------------------------------------------------
// Maintenance
// ---------------------------------------------------------------------------
app.get('/__sb__/auth/maintenance', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const now = Date.now();
  try {
    let state = await neon.queryOne('SELECT * FROM maintenance_state WHERE id = 1');
    if (state && state.enabled && state.until && Number(state.until) <= now) {
      state = await neon.queryOne(
        `UPDATE maintenance_state SET enabled = false, until = NULL, updated_at = $1 WHERE id = 1 RETURNING *`,
        [now],
      );
    }
    res.json({ ok: true, state: state || { enabled: false }, serverTime: now });
  } catch (e) {
    res.json({ ok: true, state: { enabled: false }, serverTime: now });
  }
});

app.patch('/__sb__/auth/maintenance', express.json(), requireModerator, async (req, res) => {
  const input = req.body || {};
  const enabled = input.enabled === true;
  const message = input.message == null ? null : String(input.message).trim().slice(0, 1000);
  const until = input.until == null || input.until === '' ? null : Number(input.until);
  if (until != null && (!Number.isFinite(until) || until <= 0))
    return res.status(400).json({ error: 'Invalid maintenance end time' });
  try {
    const previous = await neon.queryOne(
      'SELECT enabled, enabled_at FROM maintenance_state WHERE id = 1',
    );
    const now = Date.now();
    const updated = await neon.queryOne(
      `INSERT INTO maintenance_state (id, enabled, message, enabled_by, enabled_at, until, updated_at)
       VALUES (1, $1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET
         enabled = EXCLUDED.enabled,
         message = EXCLUDED.message,
         enabled_by = EXCLUDED.enabled_by,
         enabled_at = EXCLUDED.enabled_at,
         until = EXCLUDED.until,
         updated_at = EXCLUDED.updated_at
       RETURNING *`,
      [
        enabled,
        message,
        enabled ? req.user.username : null,
        enabled ? (previous?.enabled ? previous.enabled_at : now) : null,
        enabled ? until : null,
        now,
      ],
    );
    await recordChange('maintenance_state', enabled ? 'create' : 'delete', '1', req.user.username, {
      enabled,
      message,
    });
    res.json({ ok: true, state: updated });
  } catch (e) {
    res.status(500).json({ error: 'Failed to update maintenance state' });
  }
});

// ---------------------------------------------------------------------------
// Moderation info & cleanup
// ---------------------------------------------------------------------------
function affectedRows(result) {
  if (Array.isArray(result)) return result.length;
  if (result && Array.isArray(result.rows)) return result.rows.length;
  if (result && typeof result.rowCount === 'number') return result.rowCount;
  if (result && typeof result.length === 'number') return result.length;
  return 0;
}

app.get('/__sb__/admin/info', requireModerator, async (req, res) => {
  const now = Date.now();
  try {
    const rows = await neon.query(
      `SELECT 'users' AS key, COUNT(*)::int AS value FROM users
       UNION ALL SELECT 'moderators', COUNT(*)::int FROM users
         WHERE LOWER(COALESCE(role, 'user')) IN ('owner', 'admin', 'mod') OR LOWER(username) IN ('owner', 'admin')
       UNION ALL SELECT 'bans', COUNT(*)::int FROM bans
         WHERE is_active = true AND (expires_at IS NULL OR expires_at > $1)
       UNION ALL SELECT 'ipBans', COUNT(*)::int FROM ip_bans
         WHERE is_active = true AND (expires_at IS NULL OR expires_at > $1)
       UNION ALL SELECT 'mutes', COUNT(*)::int FROM mutes
         WHERE is_active = true AND (expires_at IS NULL OR expires_at > $1)
       UNION ALL SELECT 'warnings', COUNT(*)::int FROM warnings
         WHERE expires_at IS NULL OR expires_at > $1
       UNION ALL SELECT 'frozen', COUNT(*)::int FROM frozen_users
       UNION ALL SELECT 'reportsPending', COUNT(*)::int FROM reports
         WHERE status = 'pending' AND COALESCE(message_id, '') <> 'appeal'
       UNION ALL SELECT 'appealsPending', COUNT(*)::int FROM reports
         WHERE status = 'pending' AND message_id = 'appeal'
       UNION ALL SELECT 'reportsHandled', COUNT(*)::int FROM reports WHERE status <> 'pending'
       UNION ALL SELECT 'sessions', COUNT(*)::int FROM app_sessions WHERE expires_at > $1
       UNION ALL SELECT 'messages', COUNT(*)::int FROM chat_messages
       UNION ALL SELECT 'hookLogs', COUNT(*)::int FROM hook_logs
       UNION ALL SELECT 'changes', COUNT(*)::int FROM db_changes
       UNION ALL SELECT 'expiredBans', COUNT(*)::int FROM bans
         WHERE is_active = true AND expires_at IS NOT NULL AND expires_at <= $1
       UNION ALL SELECT 'expiredIpBans', COUNT(*)::int FROM ip_bans
         WHERE is_active = true AND expires_at IS NOT NULL AND expires_at <= $1
       UNION ALL SELECT 'expiredMutes', COUNT(*)::int FROM mutes
         WHERE is_active = true AND expires_at IS NOT NULL AND expires_at <= $1
       UNION ALL SELECT 'expiredWarnings', COUNT(*)::int FROM warnings
         WHERE expires_at IS NOT NULL AND expires_at <= $1
       UNION ALL SELECT 'staleReports', COUNT(*)::int FROM reports
         WHERE status <> 'pending' AND created_at <= $2
       UNION ALL SELECT 'expiredSessions', COUNT(*)::int FROM app_sessions WHERE expires_at <= $1
       UNION ALL SELECT 'staleHookLogs', COUNT(*)::int FROM hook_logs WHERE ts <= $2
       UNION ALL SELECT 'staleChanges', COUNT(*)::int FROM db_changes WHERE created_at <= $3`,
      [now, now - 30 * 86400000, now - 7 * 86400000],
    );
    const counts = {};
    for (const row of rows) counts[row.key] = Number(row.value) || 0;
    // Rows each `purge` target would actually remove, so the Cleanup tab can
    // show real numbers instead of "active/total" counts it will never touch.
    const purgeable = {
      restrictions:
        (counts.expiredBans || 0) +
        (counts.expiredIpBans || 0) +
        (counts.expiredMutes || 0) +
        (counts.expiredWarnings || 0),
      reports: counts.staleReports || 0,
      sessions: counts.expiredSessions || 0,
      logs: (counts.staleHookLogs || 0) + (counts.staleChanges || 0),
    };
    const maintenance = await neon.queryOne('SELECT * FROM maintenance_state WHERE id = 1');
    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true,
      serverTime: now,
      version: '84.0.0',
      environment: process.env.VERCEL_ENV || NODE_ENV,
      node: process.version,
      yourIp: req.clientIp || clientIp(req),
      maintenance: maintenance || { enabled: false },
      counts,
      purgeable,
    });
  } catch (e) {
    console.error('[admin] info failed:', e.message);
    res.status(500).json({ error: 'Failed to load moderation info' });
  }
});

const PURGE_TARGETS = new Set(['restrictions', 'reports', 'sessions', 'logs']);

app.post('/__sb__/admin/purge', express.json(), requireModerator, async (req, res) => {
  const what = String(req.body?.what || '');
  if (!PURGE_TARGETS.has(what)) return res.status(400).json({ error: 'Unknown cleanup target' });
  const now = Date.now();
  const DAY = 86400000;
  try {
    if (what === 'restrictions') {
      const [bans, ips, mutes, warnings] = await Promise.all([
        neon.execute(
          'UPDATE bans SET is_active = false WHERE is_active = true AND expires_at IS NOT NULL AND expires_at <= $1 RETURNING 1',
          [now],
        ),
        neon.execute(
          'UPDATE ip_bans SET is_active = false WHERE is_active = true AND expires_at IS NOT NULL AND expires_at <= $1 RETURNING 1',
          [now],
        ),
        neon.execute(
          'UPDATE mutes SET is_active = false, updated_at = $1 WHERE is_active = true AND expires_at IS NOT NULL AND expires_at <= $1 RETURNING 1',
          [now],
        ),
        neon.execute(
          'DELETE FROM warnings WHERE expires_at IS NOT NULL AND expires_at <= $1 RETURNING 1',
          [now],
        ),
      ]);
      return res.json({
        ok: true,
        cleared: {
          bans: affectedRows(bans),
          ipBans: affectedRows(ips),
          mutes: affectedRows(mutes),
          warnings: affectedRows(warnings),
        },
      });
    }
    if (what === 'reports') {
      const result = await neon.execute(
        "DELETE FROM reports WHERE status <> 'pending' AND created_at <= $1 RETURNING 1",
        [now - 30 * DAY],
      );
      return res.json({ ok: true, cleared: { reports: affectedRows(result) } });
    }
    if (what === 'sessions') {
      const result = await neon.execute(
        'DELETE FROM app_sessions WHERE expires_at <= $1 RETURNING 1',
        [now],
      );
      return res.json({ ok: true, cleared: { sessions: affectedRows(result) } });
    }
    const [logs, changes] = await Promise.all([
      neon.execute('DELETE FROM hook_logs WHERE ts <= $1 RETURNING 1', [now - 30 * DAY]),
      neon.execute('DELETE FROM db_changes WHERE created_at <= $1 RETURNING 1', [now - 7 * DAY]),
    ]);
    res.json({
      ok: true,
      cleared: { hookLogs: affectedRows(logs), changes: affectedRows(changes) },
    });
  } catch (e) {
    console.error('[admin] purge failed:', e.message);
    res.status(500).json({ error: 'Cleanup failed' });
  }
});

// ---------------------------------------------------------------------------
// Static assets (HTML, JS, CSS, images, manifest, sw)
// ---------------------------------------------------------------------------
const PAGE_FILES = new Map([
  ['/index.html', '/'],
  ['/auth.html', '/auth'],
  ['/about.html', '/about'],
  ['/help.html', '/help'],
  ['/terms.html', '/terms'],
  ['/privacy.html', '/privacy'],
  ['/banned.html', '/banned'],
  ['/maintenance.html', '/maintenance'],
]);

// Keep URLs extensionless: /auth.html -> /auth, /index.html -> /
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const clean = PAGE_FILES.get(req.path.toLowerCase());
  if (!clean) return next();
  const query = req.originalUrl.slice(req.path.length);
  res.redirect(301, clean + query);
});

app.use(
  express.static(PUBLIC_ROOT, {
    extensions: ['html'],
    maxAge: IS_DEV ? 0 : '1y',
    etag: true,
    lastModified: true,
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    },
  }),
);

// Client-side fallback for app routes. Missing assets must stay 404s so a
// typo in a script/style URL doesn't return the HTML shell.
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/__sb__/')) {
    return res.status(404).json({ error: 'Not found' });
  }
  if (path.extname(req.path)) return next();
  res.sendFile(path.join(PUBLIC_ROOT, 'index.html'), err => {
    if (!err) return;
    // On Vercel the static build serves HTML from the CDN; the function bundle
    // may not contain public/, so fail cleanly instead of returning a 500.
    res.status(404).type('text').send('Not found');
  });
});

// Uniform error handler so a thrown route never crashes the serverless function
app.use((err, req, res, next) => {
  console.error(
    '[server] request failed:',
    req.method,
    req.originalUrl,
    err && err.stack ? err.stack : err,
  );
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Internal server error' });
});

// ---------------------------------------------------------------------------
// Start Server (only for local execution — Vercel imports `app` as a handler)
// ---------------------------------------------------------------------------
if (require.main === module && !ON_VERCEL) {
  const server = http.createServer(app);
  server.on('error', err => {
    console.error('[server] failed to start:', err.message);
    process.exit(1);
  });
  server.listen(PORT, HOST, () => {
    console.log(`[server] SafeBeef v84 running on http://${HOST}:${PORT}`);
    console.log(`[server] Environment: ${NODE_ENV}`);
    console.log(
      `[server] Neon Data API: ${process.env.VITE_NEON_DATA_API_URL ? 'configured' : 'NOT configured'}`,
    );
    console.log(
      `[server] Neon Auth: ${process.env.VITE_NEON_AUTH_URL ? 'configured' : 'NOT configured'}`,
    );
    console.log(
      `[server] S3 Storage: ${process.env.AWS_ENDPOINT_URL_S3 ? 'configured' : 'NOT configured'}`,
    );
  });

  const shutdown = () => {
    console.log('[server] SIGTERM received, shutting down gracefully');
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

module.exports = app;
