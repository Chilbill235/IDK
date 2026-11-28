/* ==========================================================================
   SafeBeef v84 — Localhost development/production server
   Uses Neon Data API + Neon Auth + S3 Storage
   ========================================================================== */
'use strict';

const express = require('express');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');

// Neon client (Data API + Auth + S3)
const neon = require('./lib/neon.js');

// Load dotenv
require('dotenv/config');

const PUBLIC_ROOT = path.join(__dirname, 'public');
const PORT = process.env.PORT || 5173;
const HOST = process.env.HOST || 'localhost';
const NODE_ENV = process.env.NODE_ENV || 'production';
const IS_DEV = NODE_ENV !== 'production';

const app = express();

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

app.use(express.json({ limit: '1mb' }));

// Compression
try {
  const compression = require('compression');
  app.use(compression());
} catch (e) {}

// VAPID keys for push notifications
let vapidKeys = null;
try {
  const webpush = require('web-push');
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    vapidKeys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else {
    const webpush = require('web-push');
    vapidKeys = webpush.generateVAPIDKeys();
    if (IS_DEV) console.warn('[push] VAPID keys generated at runtime. Set VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY env vars for production.');
  }
} catch (e) {}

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
app.post('/__sb__/auth/signup', express.json(), async (req, res) => {
  const { email, password, ...options } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
  try {
    const result = await neon.signUp(email, password, options);
    res.json({ ok: true, user: result.user, session: result.session });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Sign up failed' });
  }
});

app.post('/__sb__/auth/signin', express.json(), async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
  try {
    const result = await neon.signIn(email, password);
    res.json({ ok: true, user: result.user, session: result.session });
  } catch (e) {
    res.status(401).json({ error: e.message || 'Invalid credentials' });
  }
});

app.post('/__sb__/auth/signout', async (req, res) => {
  try {
    await neon.signOut();
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Sign out failed' });
  }
});

// Auth aliases (frontend expects /register, /login, /logout)
app.post('/__sb__/auth/register', express.json(), async (req, res) => {
  const { email, password, ...options } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
  try {
    const result = await neon.signUp(email, password, options);
    res.json({ ok: true, user: result.user, session: result.session });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Sign up failed' });
  }
});

app.post('/__sb__/auth/login', express.json(), async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
  try {
    const result = await neon.signIn(email, password);
    res.json({ ok: true, user: result.user, session: result.session });
  } catch (e) {
    res.status(401).json({ error: e.message || 'Invalid credentials' });
  }
});

app.post('/__sb__/auth/logout', async (req, res) => {
  try {
    await neon.signOut();
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Sign out failed' });
  }
});

app.get('/__sb__/auth/session', async (req, res) => {
  try {
    const session = await neon.getSession();
    res.json({ ok: true, session });
  } catch (e) {
    res.json({ ok: true, session: null });
  }
});

app.get('/__sb__/auth/user', async (req, res) => {
  try {
    const user = await neon.getUser();
    res.json({ ok: true, user });
  } catch (e) {
    res.json({ ok: true, user: null });
  }
});

// Current user (me) — frontend expects /auth/me
app.get('/__sb__/auth/me', async (req, res) => {
  const { username } = req.query;
  if (!username) return res.status(400).json({ error: 'Username required' });
  try {
    const user = await neon.queryOne('SELECT * FROM users WHERE username = $1', [username]);
    res.json({ ok: true, user: user || null });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load user' });
  }
});

app.patch('/__sb__/auth/me', express.json(), async (req, res) => {
  const { username } = req.query;
  const updates = req.body || {};
  if (!username) return res.status(400).json({ error: 'Username required' });
  try {
    const user = await neon.queryOne(
      'UPDATE users SET display_name = COALESCE($1, display_name), avatar = COALESCE($2, avatar), color = COALESCE($3, color), bio = COALESCE($4, bio), pronouns = COALESCE($5, pronouns), bio_visibility = COALESCE($6, bio_visibility), show_online = COALESCE($7, show_online), show_last_seen = COALESCE($8, show_last_seen), allow_mod_dms = COALESCE($9, allow_mod_dms), updated_at = NOW() WHERE username = $10 RETURNING *',
      [updates.display_name, updates.avatar, updates.color, updates.bio, updates.pronouns, updates.bio_visibility, updates.show_online, updates.show_last_seen, updates.allow_mod_dms, username]
    );
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ ok: true, user });
  } catch (e) {
    res.status(500).json({ error: 'Failed to update user' });
  }
});

// ---------------------------------------------------------------------------
// User Management (via Data API)
// ---------------------------------------------------------------------------
app.get('/__sb__/auth/users', async (req, res) => {
  try {
    const users = await neon.query('SELECT * FROM users ORDER BY created_at DESC');
    res.json({ ok: true, users });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load users' });
  }
});

app.get('/__sb__/auth/users/:username', async (req, res) => {
  const { username } = req.params;
  try {
    const user = await neon.queryOne('SELECT * FROM users WHERE username = $1', [username]);
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ ok: true, user });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load user' });
  }
});

app.patch('/__sb__/auth/users/:username', express.json(), async (req, res) => {
  const { username } = req.params;
  const updates = req.body || {};
  try {
    const user = await neon.queryOne(
      'UPDATE users SET display_name = COALESCE($1, display_name), avatar = COALESCE($2, avatar), color = COALESCE($3, color), bio = COALESCE($4, bio), pronouns = COALESCE($5, pronouns), bio_visibility = COALESCE($6, bio_visibility), show_online = COALESCE($7, show_online), show_last_seen = COALESCE($8, show_last_seen), allow_mod_dms = COALESCE($9, allow_mod_dms), updated_at = NOW() WHERE username = $10 RETURNING *',
      [updates.display_name, updates.avatar, updates.color, updates.bio, updates.pronouns, updates.bio_visibility, updates.show_online, updates.show_last_seen, updates.allow_mod_dms, username]
    );
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ ok: true, user });
  } catch (e) {
    res.status(500).json({ error: 'Failed to update user' });
  }
});

// ---------------------------------------------------------------------------
// Settings (Data API)
// ---------------------------------------------------------------------------
app.get('/__sb__/auth/settings', async (req, res) => {
  const { username } = req.query;
  if (!username) return res.status(400).json({ error: 'Username required' });
  try {
    const user = await neon.queryOne('SELECT settings FROM users WHERE username = $1', [username]);
    res.json({ ok: true, settings: user?.settings || {} });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load settings' });
  }
});

app.patch('/__sb__/auth/settings', express.json(), async (req, res) => {
  const { username } = req.query;
  const settings = req.body || {};
  if (!username) return res.status(400).json({ error: 'Username required' });
  try {
    await neon.execute(
      'UPDATE users SET settings = $1, updated_at = NOW() WHERE username = $2',
      [JSON.stringify(settings), username]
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
    const bans = await neon.query('SELECT * FROM bans WHERE is_active = true ORDER BY created_at DESC');
    res.json({ ok: true, bans });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load bans' });
  }
});

app.get('/__sb__/auth/bans/:username', async (req, res) => {
  const { username } = req.params;
  try {
    const ban = await neon.queryOne('SELECT * FROM bans WHERE username = $1 AND is_active = true', [username]);
    res.json({ ok: true, ban: ban || null });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load ban' });
  }
});

app.post('/__sb__/auth/ban', express.json(), async (req, res) => {
  const { username, reason, durationKey, isPermanent, bannedBy } = req.body || {};
  if (!username || !reason) return res.status(400).json({ error: 'Username and reason required' });
  try {
    const ban = await neon.queryOne(
      `INSERT INTO bans (username, reason, is_permanent, expires_at, banned_by, is_active, created_at)
       VALUES ($1, $2, $3, $4, $5, true, NOW())
       ON CONFLICT (username) DO UPDATE SET reason = EXCLUDED.reason, is_permanent = EXCLUDED.is_permanent, expires_at = EXCLUDED.expires_at, banned_by = EXCLUDED.banned_by, is_active = true, updated_at = NOW()
       RETURNING *`,
      [username, reason, !!isPermanent, isPermanent ? null : new Date(Date.now() + (durationKey || 86400000)), bannedBy || 'system']
    );
    res.json({ ok: true, ban });
  } catch (e) {
    res.status(500).json({ error: 'Failed to ban user' });
  }
});

app.post('/__sb__/auth/unban', express.json(), async (req, res) => {
  const { username } = req.body || {};
  if (!username) return res.status(400).json({ error: 'Username required' });
  try {
    await neon.execute('UPDATE bans SET is_active = false, updated_at = NOW() WHERE username = $1', [username]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to unban user' });
  }
});

// ---------------------------------------------------------------------------
// Mutes
// ---------------------------------------------------------------------------
app.get('/__sb__/auth/mutes', async (req, res) => {
  try {
    const mutes = await neon.query('SELECT * FROM mutes WHERE is_active = true ORDER BY created_at DESC');
    res.json({ ok: true, mutes });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load mutes' });
  }
});

app.post('/__sb__/auth/mute', express.json(), async (req, res) => {
  const { username, reason, durationKey } = req.body || {};
  if (!username || !reason) return res.status(400).json({ error: 'Username and reason required' });
  try {
    const mute = await neon.queryOne(
      `INSERT INTO mutes (username, reason, expires_at, muted_by, is_active, created_at)
       VALUES ($1, $2, $3, $4, true, NOW())
       ON CONFLICT (username) DO UPDATE SET reason = EXCLUDED.reason, expires_at = EXCLUDED.expires_at, muted_by = EXCLUDED.muted_by, is_active = true, updated_at = NOW()
       RETURNING *`,
      [username, reason, new Date(Date.now() + (durationKey || 86400000)), 'system']
    );
    res.json({ ok: true, mute });
  } catch (e) {
    res.status(500).json({ error: 'Failed to mute user' });
  }
});

app.post('/__sb__/auth/unmute', express.json(), async (req, res) => {
  const { username } = req.body || {};
  if (!username) return res.status(400).json({ error: 'Username required' });
  try {
    await neon.execute('UPDATE mutes SET is_active = false, updated_at = NOW() WHERE username = $1', [username]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to unmute user' });
  }
});

// ---------------------------------------------------------------------------
// Warnings
// ---------------------------------------------------------------------------
app.get('/__sb__/auth/warnings/:username', async (req, res) => {
  const { username } = req.params;
  try {
    const warnings = await neon.query('SELECT * FROM warnings WHERE username = $1 ORDER BY created_at DESC', [username]);
    res.json({ ok: true, warnings });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load warnings' });
  }
});

app.post('/__sb__/auth/warn', express.json(), async (req, res) => {
  const { username, reason, warnedBy } = req.body || {};
  if (!username || !reason) return res.status(400).json({ error: 'Username and reason required' });
  try {
    const warning = await neon.queryOne(
      `INSERT INTO warnings (username, reason, warned_by, created_at)
       VALUES ($1, $2, $3, NOW())
       RETURNING *`,
      [username, reason, warnedBy || 'system']
    );
    res.json({ ok: true, warning });
  } catch (e) {
    res.status(500).json({ error: 'Failed to add warning' });
  }
});

app.post('/__sb__/auth/warnings/:username/clear', async (req, res) => {
  const { username } = req.params;
  try {
    await neon.execute('DELETE FROM warnings WHERE username = $1', [username]);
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
    const frozen = await neon.query('SELECT * FROM frozen_users WHERE is_active = true ORDER BY created_at DESC');
    res.json({ ok: true, frozen });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load frozen users' });
  }
});

app.get('/__sb__/auth/frozen/:username', async (req, res) => {
  const { username } = req.params;
  try {
    const frozen = await neon.queryOne('SELECT * FROM frozen_users WHERE username = $1 AND is_active = true', [username]);
    res.json({ ok: true, frozen: frozen || null });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load frozen user' });
  }
});

app.post('/__sb__/auth/freeze', express.json(), async (req, res) => {
  const { username, reason, frozenBy } = req.body || {};
  if (!username || !reason) return res.status(400).json({ error: 'Username and reason required' });
  try {
    const frozen = await neon.queryOne(
      `INSERT INTO frozen_users (username, reason, frozen_by, is_active, created_at)
       VALUES ($1, $2, $3, true, NOW())
       ON CONFLICT (username) DO UPDATE SET reason = EXCLUDED.reason, frozen_by = EXCLUDED.frozen_by, is_active = true, updated_at = NOW()
       RETURNING *`,
      [username, reason, frozenBy || 'system']
    );
    res.json({ ok: true, frozen });
  } catch (e) {
    res.status(500).json({ error: 'Failed to freeze user' });
  }
});

app.post('/__sb__/auth/unfreeze', express.json(), async (req, res) => {
  const { username } = req.body || {};
  if (!username) return res.status(400).json({ error: 'Username required' });
  try {
    await neon.execute('UPDATE frozen_users SET is_active = false, updated_at = NOW() WHERE username = $1', [username]);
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
    const slow = await neon.query('SELECT * FROM slow_mode WHERE is_active = true ORDER BY created_at DESC');
    res.json({ ok: true, slowmode: slow });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load slow mode' });
  }
});

app.post('/__sb__/auth/slowmode', express.json(), async (req, res) => {
  const { username, seconds, setBy } = req.body || {};
  if (!username || !seconds) return res.status(400).json({ error: 'Username and seconds required' });
  try {
    const slow = await neon.queryOne(
      `INSERT INTO slow_mode (username, seconds, set_by, is_active, created_at)
       VALUES ($1, $2, $3, true, NOW())
       ON CONFLICT (username) DO UPDATE SET seconds = EXCLUDED.seconds, set_by = EXCLUDED.set_by, is_active = true, updated_at = NOW()
       RETURNING *`,
      [username, seconds, setBy || 'system']
    );
    res.json({ ok: true, slowmode: slow });
  } catch (e) {
    res.status(500).json({ error: 'Failed to set slow mode' });
  }
});

app.post('/__sb__/auth/slowmode/clear', express.json(), async (req, res) => {
  const { username } = req.body || {};
  if (!username) return res.status(400).json({ error: 'Username required' });
  try {
    await neon.execute('UPDATE slow_mode SET is_active = false, updated_at = NOW() WHERE username = $1', [username]);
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
    const mutes = await neon.query('SELECT * FROM mutes ORDER BY created_at DESC');
    res.json({ ok: true, mutes: mutes || [] });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load all mutes' });
  }
});

// ---------------------------------------------------------------------------
// Slow Mode (single)
// ---------------------------------------------------------------------------
app.get('/__sb__/auth/slowmode/:username', async (req, res) => {
  const { username } = req.params;
  try {
    const slow = await neon.queryOne('SELECT * FROM slow_mode WHERE username = $1 AND is_active = true', [username]);
    res.json({ ok: true, slowmode: slow || null });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load slow mode' });
  }
});

// ---------------------------------------------------------------------------
// IP Bans
// ---------------------------------------------------------------------------
app.post('/__sb__/ip-ban/ban', express.json(), async (req, res) => {
  const { ip, reason, durationKey, bannedBy } = req.body || {};
  if (!ip || !reason) return res.status(400).json({ error: 'IP and reason required' });
  try {
    const ban = await neon.queryOne(
      `INSERT INTO ip_bans (ip, reason, is_permanent, expires_at, banned_by, is_active, created_at)
       VALUES ($1, $2, $3, $4, $5, true, NOW())
       ON CONFLICT (ip) DO UPDATE SET reason = EXCLUDED.reason, is_permanent = EXCLUDED.is_permanent, expires_at = EXCLUDED.expires_at, banned_by = EXCLUDED.banned_by, is_active = true, updated_at = NOW()
       RETURNING *`,
      [ip, reason, false, new Date(Date.now() + (durationKey || 86400000)), bannedBy || 'system']
    );
    res.json({ ok: true, ban });
  } catch (e) {
    res.status(500).json({ error: 'Failed to ban IP' });
  }
});

app.post('/__sb__/ip-ban/unban', express.json(), async (req, res) => {
  const { ip } = req.body || {};
  if (!ip) return res.status(400).json({ error: 'IP required' });
  try {
    await neon.execute('UPDATE ip_bans SET is_active = false, updated_at = NOW() WHERE ip = $1', [ip]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to unban IP' });
  }
});

app.get('/__sb__/ip-ban/list', async (req, res) => {
  try {
    const bans = await neon.query('SELECT * FROM ip_bans WHERE is_active = true ORDER BY created_at DESC');
    res.json({ ok: true, bans: bans || [] });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load IP bans' });
  }
});

app.get('/__sb__/ip-ban/check-self', async (req, res) => {
  const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
  try {
    const ban = await neon.queryOne('SELECT * FROM ip_bans WHERE ip = $1 AND is_active = true', [ip]);
    res.json({ ok: true, banned: !!ban, ban: ban || null });
  } catch (e) {
    res.status(500).json({ error: 'Failed to check IP ban' });
  }
});

// ---------------------------------------------------------------------------
// Push Notifications
// ---------------------------------------------------------------------------
app.post('/__sb__/push/unsubscribe', express.json(), async (req, res) => {
  const { endpoint } = req.body || {};
  if (!endpoint) return res.status(400).json({ error: 'Endpoint required' });
  try {
    await neon.execute('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to unsubscribe' });
  }
});

app.post('/__sb__/push/test', express.json(), async (req, res) => {
  try {
    res.json({ ok: true, sent: 0 });
  } catch (e) {
    res.status(500).json({ error: 'Test push failed' });
  }
});

app.post('/__sb__/push/send', express.json(), async (req, res) => {
  try {
    res.json({ ok: true, sent: 0 });
  } catch (e) {
    res.status(500).json({ error: 'Push send failed' });
  }
});

app.get('/__sb__/push/subscriptions', async (req, res) => {
  try {
    const subs = await neon.query('SELECT * FROM push_subscriptions ORDER BY created_at DESC');
    res.json({ ok: true, subscriptions: subs || [] });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load subscriptions' });
  }
});
app.get('/__sb__/chat/messages', async (req, res) => {
  const { username, with: withUser, before, limit } = req.query;
  if (!username || !withUser) return res.status(400).json({ error: 'Username and with required' });
  try {
    const beforeTs = before ? parseInt(before, 10) : Date.now();
    const lim = parseInt(limit, 10) || 100;
    const messages = await neon.query(
      `SELECT * FROM chat_messages
       WHERE ((from_username = $1 AND to_username = $2)
           OR (from_username = $2 AND to_username = $1))
       AND sent_at < $3
       ORDER BY sent_at DESC
       LIMIT $4`,
      [username, withUser, beforeTs, lim]
    );
    res.json({ ok: true, messages });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load messages' });
  }
});

app.post('/__sb__/chat/messages', express.json(), async (req, res) => {
  const { username } = req.query;
  const { to, text, type, ...extra } = req.body || {};
  if (!username || !to || !text) return res.status(400).json({ error: 'Username, to, and text required' });
  try {
    const msg = await neon.queryOne(
      `INSERT INTO chat_messages (from_username, to_username, text, message_type, extra, sent_at)
       VALUES ($1, $2, $3, $4, $5, NOW())
       RETURNING *`,
      [username, to, text, type || 'text', JSON.stringify(extra || {})]
    );
    res.json({ ok: true, message: msg });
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
    await neon.execute('UPDATE chat_messages SET read = true WHERE id = $1', [messageId]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to mark read' });
  }
});

app.patch('/__sb__/chat/messages/:messageId', express.json(), async (req, res) => {
  const { messageId } = req.params;
  const { text } = req.body || {};
  if (!text) return res.status(400).json({ error: 'Text required' });
  try {
    const msg = await neon.queryOne(
      'UPDATE chat_messages SET text = $1, edited = true, updated_at = NOW() WHERE id = $2 RETURNING *',
      [text, messageId]
    );
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    res.json({ ok: true, message: msg });
  } catch (e) {
    res.status(500).json({ error: 'Failed to edit message' });
  }
});

app.delete('/__sb__/chat/messages/:messageId', async (req, res) => {
  const { messageId } = req.params;
  try {
    await neon.execute('DELETE FROM chat_messages WHERE id = $1', [messageId]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to delete message' });
  }
});

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
app.get('/__sb__/reports', async (req, res) => {
  const { status } = req.query;
  try {
    if (status) {
      const reports = await neon.query('SELECT * FROM reports WHERE status = $1 ORDER BY created_at DESC', [status]);
      res.json({ ok: true, reports: reports || [] });
    } else {
      const reports = await neon.query('SELECT * FROM reports ORDER BY created_at DESC');
      res.json({ ok: true, reports: reports || [] });
    }
  } catch (e) {
    res.status(500).json({ error: 'Failed to load reports' });
  }
});

app.post('/__sb__/reports', express.json(), async (req, res) => {
  const { reporter, reported, reason, messageId } = req.body || {};
  if (!reporter || !reported || !reason) return res.status(400).json({ error: 'Reporter, reported, and reason required' });
  try {
    const report = await neon.queryOne(
      `INSERT INTO reports (reporter, reported, reason, message_id, status, created_at)
       VALUES ($1, $2, $3, $4, 'pending', $5)
       RETURNING *`,
      [reporter, reported, reason, messageId || null, Date.now()]
    );
    res.json({ ok: true, report });
  } catch (e) {
    res.status(500).json({ error: 'Failed to create report' });
  }
});

app.post('/__sb__/reports/:id/resolve', express.json(), async (req, res) => {
  const { id } = req.params;
  const { action } = req.body || {};
  if (!action) return res.status(400).json({ error: 'Action required' });
  try {
    const report = await neon.queryOne(
      'UPDATE reports SET status = $1, handled_at = $2 WHERE id = $3 RETURNING *',
      [action, Date.now(), id]
    );
    if (!report) return res.status(404).json({ error: 'Report not found' });
    res.json({ ok: true, report });
  } catch (e) {
    res.status(500).json({ error: 'Failed to resolve report' });
  }
});

// ---------------------------------------------------------------------------
// Hook Logs
// ---------------------------------------------------------------------------
app.get('/__sb__/hooks/logs', async (req, res) => {
  const { username, before, limit } = req.query;
  try {
    let q = 'SELECT * FROM hook_logs';
    const params = [];
    let i = 1;
    if (username) { q += ` WHERE username = $${i++}`; params.push(username); }
    q += ` ORDER BY ts DESC LIMIT $${i++}`; params.push(limit || 100);
    const logs = await neon.query(q, params);
    res.json({ ok: true, logs: logs || [] });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load hook logs' });
  }
});

app.post('/__sb__/hooks/logs', express.json(), async (req, res) => {
  const { username, event_type, target, data, ts } = req.body || {};
  if (!username || !event_type) return res.status(400).json({ error: 'Username and event_type required' });
  try {
    const log = await neon.queryOne(
      `INSERT INTO hook_logs (username, event_type, target, data, ts)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [username, event_type, target || null, data ? JSON.stringify(data) : null, ts || Date.now()]
    );
    res.json({ ok: true, log });
  } catch (e) {
    res.status(500).json({ error: 'Failed to add hook log' });
  }
});

// ---------------------------------------------------------------------------
// User Preferences
// ---------------------------------------------------------------------------
app.get('/__sb__/user/prefs', async (req, res) => {
  const { username } = req.query;
  if (!username) return res.status(400).json({ error: 'Username required' });
  try {
    const prefs = await neon.queryOne('SELECT prefs FROM user_prefs WHERE username = $1', [username]);
    res.json({ ok: true, prefs: prefs ? (typeof prefs.prefs === 'string' ? JSON.parse(prefs.prefs) : prefs.prefs) : {} });
  } catch (e) {
    res.json({ ok: true, prefs: {} });
  }
});

app.patch('/__sb__/user/prefs', express.json(), async (req, res) => {
  const { username } = req.query;
  const prefs = req.body || {};
  if (!username) return res.status(400).json({ error: 'Username required' });
  try {
    await neon.queryOne(
      `INSERT INTO user_prefs (username, prefs, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (username) DO UPDATE SET prefs = EXCLUDED.prefs, updated_at = NOW()
       RETURNING *`,
      [username, JSON.stringify(prefs)]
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
  const { username } = req.query;
  if (!username) return res.status(400).json({ error: 'Username required' });
  try {
    const pane = await neon.queryOne('SELECT pane_settings FROM pane_settings WHERE username = $1', [username]);
    res.json({ ok: true, settings: pane ? (typeof pane.pane_settings === 'string' ? JSON.parse(pane.pane_settings) : pane.pane_settings) : {} });
  } catch (e) {
    res.json({ ok: true, settings: {} });
  }
});

app.patch('/__sb__/user/pane', express.json(), async (req, res) => {
  const { username } = req.query;
  const settings = req.body || {};
  if (!username) return res.status(400).json({ error: 'Username required' });
  try {
    await neon.queryOne(
      `INSERT INTO pane_settings (username, pane_settings, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (username) DO UPDATE SET pane_settings = EXCLUDED.pane_settings, updated_at = NOW()
       RETURNING *`,
      [username, JSON.stringify(settings)]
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
  const { username } = req.query;
  if (!username) return res.status(400).json({ error: 'Username required' });
  try {
    const bal = await neon.queryOne('SELECT balance FROM user_balance WHERE username = $1', [username]);
    res.json({ ok: true, balance: bal ? bal.balance : 0 });
  } catch (e) {
    res.json({ ok: true, balance: 0 });
  }
});

app.patch('/__sb__/user/balance', express.json(), async (req, res) => {
  const { username } = req.query;
  const { amount } = req.body || {};
  if (!username) return res.status(400).json({ error: 'Username required' });
  if (amount === undefined) return res.status(400).json({ error: 'Amount required' });
  try {
    const bal = await neon.queryOne(
      `INSERT INTO user_balance (username, balance, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (username) DO UPDATE SET balance = EXCLUDED.balance, updated_at = NOW()
       RETURNING *`,
      [username, amount]
    );
    res.json({ ok: true, balance: bal.balance });
  } catch (e) {
    res.status(500).json({ error: 'Failed to set balance' });
  }
});

// ---------------------------------------------------------------------------
// S3 Storage Endpoints
// ---------------------------------------------------------------------------
app.get('/__sb__/storage/test', (req, res) => {
  res.json({ ok: true, message: 'Storage endpoint working' });
});

app.post('/__sb__/storage/upload', express.json(), async (req, res) => {
  const { key, contentType, body, metadata } = req.body || {};
  if (!key || !body) return res.status(400).json({ error: 'Key and body required' });
  try {
    // body can be base64 string or array
    const buffer = Buffer.from(body, body.startsWith('data:') ? 'base64' : 'utf8');
    await neon.s3Upload(key, buffer, contentType || 'application/octet-stream', metadata || {});
    res.json({ ok: true, key });
  } catch (e) {
    res.status(500).json({ error: 'Upload failed' });
  }
});

app.get('/__sb__/storage/download/:key', async (req, res) => {
  const { key } = req.params;
  try {
    const stream = await neon.s3Download(key);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(key)}"`);
    stream.pipe(res);
  } catch (e) {
    res.status(404).json({ error: 'File not found' });
  }
});

app.get('/__sb__/storage/url/:key', async (req, res) => {
  const { key } = req.params;
  const { expiresIn } = req.query;
  try {
    const url = await neon.s3GetSignedUrl(key, parseInt(expiresIn, 10) || 3600);
    res.json({ ok: true, url });
  } catch (e) {
    res.status(500).json({ error: 'Failed to generate URL' });
  }
});

app.delete('/__sb__/storage/:key', async (req, res) => {
  const { key } = req.params;
  try {
    await neon.s3Delete(key);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Delete failed' });
  }
});

app.get('/__sb__/storage/list', async (req, res) => {
  const { prefix } = req.query;
  try {
    const files = await neon.s3ListObjects(prefix || '');
    res.json({ ok: true, files });
  } catch (e) {
    res.status(500).json({ error: 'Failed to list files' });
  }
});

// ---------------------------------------------------------------------------
// Live Updates
// ---------------------------------------------------------------------------
app.get('/__sb__/changes', async (req, res) => {
  // For now, return empty - can be extended with change tracking
  res.json({ ok: true, changes: [] });
});

app.get('/__sb__/presence', async (req, res) => {
  res.json({ ok: true, users: [] });
});

app.post('/__sb__/presence/touch', express.json(), async (req, res) => {
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Push Notifications
// ---------------------------------------------------------------------------
app.post('/__sb__/push/subscribe', express.json(), async (req, res) => {
  const { subscription } = req.body;
  if (!subscription) return res.status(400).json({ error: 'Subscription required' });
  try {
    // Store in database or memory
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
  try {
    const state = await neon.queryOne('SELECT * FROM maintenance_state WHERE id = 1');
    res.json({ ok: true, state: state || { enabled: false } });
  } catch (e) {
    res.json({ ok: true, state: { enabled: false } });
  }
});

// ---------------------------------------------------------------------------
// Static assets (HTML, JS, CSS, images, manifest, sw)
// ---------------------------------------------------------------------------
app.use(express.static(PUBLIC_ROOT, {
  maxAge: IS_DEV ? 0 : '1y',
  etag: true,
  lastModified: true,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
  },
}));

// SPA fallback for client-side routing
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/__sb__/')) return next();
  res.sendFile(path.join(PUBLIC_ROOT, 'index.html'));
});

// ---------------------------------------------------------------------------
// Start Server
// ---------------------------------------------------------------------------
const server = http.createServer(app);
server.listen(PORT, HOST, () => {
  console.log(`[server] SafeBeef v84 running on http://${HOST}:${PORT}`);
  console.log(`[server] Environment: ${NODE_ENV}`);
  console.log(`[server] Neon Data API: ${process.env.VITE_NEON_DATA_API_URL ? 'configured' : 'NOT configured'}`);
  console.log(`[server] Neon Auth: ${process.env.VITE_NEON_AUTH_URL ? 'configured' : 'NOT configured'}`);
  console.log(`[server] S3 Storage: ${process.env.AWS_ENDPOINT_URL_S3 ? 'configured' : 'NOT configured'}`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('[server] SIGTERM received, shutting down gracefully');
  server.close(() => process.exit(0));
});

module.exports = app;