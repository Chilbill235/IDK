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
// Chat Messages (Data API)
// ---------------------------------------------------------------------------
app.get('/__sb__/chat/messages', async (req, res) => {
  const { username, with: withUser, before, limit } = req.query;
  if (!username || !withUser) return res.status(400).json({ error: 'Username and with required' });
  try {
    const beforeTs = before ? parseInt(before, 10) : Date.now();
    const lim = parseInt(limit, 10) || 100;
    const messages = await neon.query(
      `SELECT * FROM chat_messages
       WHERE (from_username = $1 AND to_username = $2)
          OR (from_username = $2 AND to_username = $1)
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