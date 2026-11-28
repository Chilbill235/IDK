/* ==========================================================================
   SafeBeef v84 — Database Service Layer
   All persistent data operations (SQL-only via Neon/PostgreSQL)
   ========================================================================== */
'use strict';

const { getSql, isDbAvailable } = require('./client.js');
const crypto = require('crypto');

function hashPassword(password) {
  return crypto.createHash('sha256').update(password + 'safebeef-salt').digest('hex');
}

function verifyPassword(password, hash) {
  return hashPassword(password) === hash;
}

function now() {
  return Date.now();
}

function requireDb() {
  if (!isDbAvailable()) {
    throw new Error('Database not available - SQL-only persistence required');
  }
  return getSql();
}

async function query(sql, params) {
  const db = getSql();
  if (!db) return null;
  try {
    return await db(sql, params);
  } catch (e) {
    console.error('[db] Query failed:', e.message);
    return null;
  }
}

// ==================== USERS ====================
async function createUser({ username, displayName, email, password, avatar, color, nameColor, avatarShape, fontStyle, bannerPattern, profileEffect, presence, statusText, statusExpires, bio, pronouns, bioVisibility, showOnline, showLastSeen, allowModDms }) {
  const passwordHash = hashPassword(password);
  let role = 'user';
  const db = requireDb();
  try {
    const rows = await db`SELECT COUNT(*)::int AS c FROM users`;
    if (!rows[0] || rows[0].c === 0) role = 'owner';
  } catch (e) {}
  const user = {
    username: username.toLowerCase(),
    display_name: displayName || username,
    email: email?.toLowerCase(),
    password_hash: passwordHash,
    role,
    avatar: avatar || username.slice(0, 2).toUpperCase(),
    color: color || '#4d9dff',
    name_color: nameColor || '',
    avatar_shape: avatarShape || 'circle',
    font_style: fontStyle || 'default',
    banner_pattern: bannerPattern || 'gradient',
    profile_effect: profileEffect || 'none',
    presence: presence || 'online',
    status_text: statusText || '',
    status_expires: statusExpires || 'never',
    status_expires_at: null,
    bio: bio || '',
    pronouns: pronouns || '',
    bio_visibility: bioVisibility || 'everyone',
    show_online: showOnline !== false,
    show_last_seen: showLastSeen !== false,
    allow_mod_dms: allowModDms !== false,
    created_at: now(),
    updated_at: now()
  };

  try {
    await db`
      INSERT INTO users (username, display_name, email, password_hash, role, avatar, color, name_color, avatar_shape, font_style, banner_pattern, profile_effect, presence, status_text, status_expires, status_expires_at, bio, pronouns, bio_visibility, show_online, show_last_seen, allow_mod_dms, created_at, updated_at)
      VALUES (${user.username}, ${user.display_name}, ${user.email}, ${user.password_hash}, ${user.role}, ${user.avatar}, ${user.color}, ${user.name_color}, ${user.avatar_shape}, ${user.font_style}, ${user.banner_pattern}, ${user.profile_effect}, ${user.presence}, ${user.status_text}, ${user.status_expires}, ${user.status_expires_at}, ${user.bio}, ${user.pronouns}, ${user.bio_visibility}, ${user.show_online}, ${user.show_last_seen}, ${user.allow_mod_dms}, ${user.created_at}, ${user.updated_at})
      ON CONFLICT (username) DO UPDATE SET
        display_name = EXCLUDED.display_name,
        email = EXCLUDED.email,
        password_hash = EXCLUDED.password_hash,
        role = COALESCE(users.role, EXCLUDED.role),
        avatar = EXCLUDED.avatar,
        color = EXCLUDED.color,
        name_color = EXCLUDED.name_color,
        avatar_shape = EXCLUDED.avatar_shape,
        font_style = EXCLUDED.font_style,
        banner_pattern = EXCLUDED.banner_pattern,
        profile_effect = EXCLUDED.profile_effect,
        presence = EXCLUDED.presence,
        status_text = EXCLUDED.status_text,
        status_expires = EXCLUDED.status_expires,
        status_expires_at = EXCLUDED.status_expires_at,
        bio = EXCLUDED.bio,
        pronouns = EXCLUDED.pronouns,
        bio_visibility = EXCLUDED.bio_visibility,
        show_online = EXCLUDED.show_online,
        show_last_seen = EXCLUDED.show_last_seen,
        allow_mod_dms = EXCLUDED.allow_mod_dms,
        updated_at = EXCLUDED.updated_at
    `;
  } catch (e) {
    console.error('[db] createUser failed:', e.message);
    throw e;
  }
  await recordChange({ table: 'users', op: 'create', recordId: user.username, username: user.username, meta: { role: user.role, display_name: user.display_name } });
  return user;
}

async function getUser(username) {
  const key = username.toLowerCase();
  const db = requireDb();
  try {
    const rows = await db`SELECT * FROM users WHERE username = ${key}`;
    return rows[0] || null;
  } catch (e) {
    console.error('[db] getUser failed:', e.message);
    throw e;
  }
}

async function getUserByEmail(email) {
  const key = email.toLowerCase();
  const db = requireDb();
  try {
    const rows = await db`SELECT * FROM users WHERE email = ${key}`;
    return rows[0] || null;
  } catch (e) {
    console.error('[db] getUserByEmail failed:', e.message);
    throw e;
  }
}

async function verifyUser(username, password) {
  const user = await getUser(username);
  if (!user) return null;
  return verifyPassword(password, user.password_hash) ? user : null;
}

async function updateUser(username, updates) {
  const key = username.toLowerCase();
  const allowed = [
    'display_name',
    'email',
    'avatar',
    'color',
    'name_color',
    'avatar_shape',
    'font_style',
    'banner_pattern',
    'profile_effect',
    'presence',
    'status_text',
    'status_expires',
    'status_expires_at',
    'bio',
    'pronouns',
    'bio_visibility',
    'show_online',
    'show_last_seen',
    'allow_mod_dms',
  ];

  const existing = await getUser(key);
  if (!existing) return null;

  const merged = { ...existing };
  let changed = false;
  for (const [k, v] of Object.entries(updates)) {
    if (allowed.includes(k) && merged[k] !== v) {
      merged[k] = v;
      changed = true;
    }
  }
  if (!changed) return existing;
  merged.updated_at = now();

  const db = requireDb();
  try {
    await db`INSERT INTO users (username, display_name, email, password_hash, role, avatar, color, name_color, avatar_shape, font_style, banner_pattern, profile_effect, presence, status_text, status_expires, status_expires_at, bio, pronouns, bio_visibility, show_online, show_last_seen, allow_mod_dms, created_at, updated_at)
      VALUES (${merged.username}, ${merged.display_name}, ${merged.email}, ${merged.password_hash}, ${merged.role}, ${merged.avatar}, ${merged.color}, ${merged.name_color}, ${merged.avatar_shape}, ${merged.font_style}, ${merged.banner_pattern}, ${merged.profile_effect}, ${merged.presence}, ${merged.status_text}, ${merged.status_expires}, ${merged.status_expires_at}, ${merged.bio}, ${merged.pronouns}, ${merged.bio_visibility}, ${merged.show_online}, ${merged.show_last_seen}, ${merged.allow_mod_dms}, ${merged.created_at}, ${merged.updated_at})
      ON CONFLICT (username) DO UPDATE SET
        display_name = EXCLUDED.display_name,
        email = EXCLUDED.email,
        avatar = EXCLUDED.avatar,
        color = EXCLUDED.color,
        name_color = EXCLUDED.name_color,
        avatar_shape = EXCLUDED.avatar_shape,
        font_style = EXCLUDED.font_style,
        banner_pattern = EXCLUDED.banner_pattern,
        profile_effect = EXCLUDED.profile_effect,
        presence = EXCLUDED.presence,
        status_text = EXCLUDED.status_text,
        status_expires = EXCLUDED.status_expires,
        status_expires_at = EXCLUDED.status_expires_at,
        bio = EXCLUDED.bio,
        pronouns = EXCLUDED.pronouns,
        bio_visibility = EXCLUDED.bio_visibility,
        show_online = EXCLUDED.show_online,
        show_last_seen = EXCLUDED.show_last_seen,
        allow_mod_dms = EXCLUDED.allow_mod_dms,
        updated_at = EXCLUDED.updated_at`;
  } catch (e) {
    console.error('[db] updateUser failed:', e.message);
    throw e;
  }
  await recordChange({ table: 'users', op: 'update', recordId: key, username: key, meta: updates });
  return await getUser(key);
}

async function getAllUsers() {
  const db = requireDb();
  try {
    return await db`SELECT * FROM users`;
  } catch (e) {
    console.error('[db] getAllUsers failed:', e.message);
    throw e;
  }
}

// ==================== BANS ====================
async function banUser({ username, reason, bannedBy, durationMs, isPermanent }) {
  const expiresAt = isPermanent ? null : (now() + (durationMs || 0));
  const ban = {
    username: username.toLowerCase(),
    reason,
    banned_by: bannedBy,
    duration_ms: durationMs,
    expires_at: expiresAt,
    created_at: now(),
    is_permanent: isPermanent || false,
    is_active: true
  };

  const db = requireDb();
  try {
    await db`
      INSERT INTO bans (username, reason, banned_by, duration_ms, expires_at, created_at, is_permanent, is_active)
      VALUES (${ban.username}, ${ban.reason}, ${ban.banned_by}, ${ban.duration_ms}, ${ban.expires_at}, ${ban.created_at}, ${ban.is_permanent}, ${ban.is_active})
    `;
  } catch (e) {
    console.error('[db] banUser failed:', e.message);
    throw e;
  }
  await recordChange({ table: 'bans', op: 'create', recordId: ban.username, username: ban.username, meta: { reason: ban.reason, banned_by: ban.banned_by, is_permanent: ban.is_permanent } });
  return ban;
}

async function unbanUser(username) {
  const key = username.toLowerCase();
  const db = requireDb();
  try {
    await db`UPDATE bans SET is_active = false WHERE username = ${key} AND is_active = true`;
  } catch (e) {
    console.error('[db] unbanUser failed:', e.message);
    throw e;
  }
  await recordChange({ table: 'bans', op: 'delete', recordId: key, username: key, meta: { action: 'unban' } });
}

async function getActiveBan(username) {
  const key = username.toLowerCase();
  const db = requireDb();
  try {
    const rows = await db`SELECT * FROM bans WHERE username = ${key} AND is_active = true AND (is_permanent = true OR expires_at > ${now()}) ORDER BY created_at DESC LIMIT 1`;
    return rows[0] || null;
  } catch (e) {
    console.error('[db] getActiveBan failed:', e.message);
    throw e;
  }
}

async function getAllBans() {
  const db = requireDb();
  try {
    return await db`SELECT * FROM bans WHERE is_active = true ORDER BY created_at DESC`;
  } catch (e) {
    console.error('[db] getAllBans failed:', e.message);
    throw e;
  }
}

// ==================== IP BANS ====================
async function banIP({ ip, fingerprint, reason, bannedBy, durationMs, isPermanent }) {
  const expiresAt = isPermanent ? null : (now() + (durationMs || 0));
  const ban = {
    ip,
    fingerprint,
    reason,
    banned_by: bannedBy,
    duration_ms: durationMs,
    expires_at: expiresAt,
    created_at: now(),
    is_permanent: isPermanent || false,
    is_active: true
  };

  const db = requireDb();
  try {
    await db`
      INSERT INTO ip_bans (ip, fingerprint, reason, banned_by, duration_ms, expires_at, created_at, is_permanent, is_active)
      VALUES (${ban.ip}, ${ban.fingerprint}, ${ban.reason}, ${ban.banned_by}, ${ban.duration_ms}, ${ban.expires_at}, ${ban.created_at}, ${ban.is_permanent}, ${ban.is_active})
    `;
  } catch (e) {
    console.error('[db] banIP failed:', e.message);
    throw e;
  }
  return ban;
}

async function unbanIP(ip) {
  const db = requireDb();
  try {
    await db`UPDATE ip_bans SET is_active = false WHERE ip = ${ip} AND is_active = true`;
  } catch (e) {
    console.error('[db] unbanIP failed:', e.message);
    throw e;
  }
}

async function checkIPBan(ip, fingerprint) {
  const db = requireDb();
  try {
    const rows = await db`SELECT * FROM ip_bans WHERE (ip = ${ip} OR fingerprint = ${fingerprint}) AND is_active = true AND (is_permanent = true OR expires_at > ${now()}) ORDER BY created_at DESC LIMIT 1`;
    return rows[0] || null;
  } catch (e) {
    console.error('[db] checkIPBan failed:', e.message);
    throw e;
  }
}

async function getAllIPBans() {
  const db = requireDb();
  try {
    return await db`SELECT * FROM ip_bans WHERE is_active = true ORDER BY created_at DESC`;
  } catch (e) {
    console.error('[db] getAllIPBans failed:', e.message);
    throw e;
  }
}

// ==================== PUSH SUBSCRIPTIONS ====================
async function savePushSubscription({ endpoint, keys, username }) {
  const sub = {
    endpoint,
    p256dh: keys.p256dh,
    auth: keys.auth,
    username: username.toLowerCase(),
    created_at: now(),
    last_used_at: now()
  };

  const db = requireDb();
  try {
    await db`
      INSERT INTO push_subscriptions (endpoint, p256dh, auth, username, created_at, last_used_at)
      VALUES (${sub.endpoint}, ${sub.p256dh}, ${sub.auth}, ${sub.username}, ${sub.created_at}, ${sub.last_used_at})
      ON CONFLICT (endpoint) DO UPDATE SET
        p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth,
        username = EXCLUDED.username,
        last_used_at = EXCLUDED.last_used_at
    `;
  } catch (e) {
    console.error('[db] savePushSubscription failed:', e.message);
    throw e;
  }
  return sub;
}

async function removePushSubscription(endpoint) {
  const db = requireDb();
  try {
    await db`DELETE FROM push_subscriptions WHERE endpoint = ${endpoint}`;
  } catch (e) {
    console.error('[db] removePushSubscription failed:', e.message);
    throw e;
  }
}

async function getPushSubscriptions(username = null) {
  const db = requireDb();
  try {
    if (username) {
      return await db`SELECT * FROM push_subscriptions WHERE username = ${username.toLowerCase()}`;
    }
    return await db`SELECT * FROM push_subscriptions`;
  } catch (e) {
    console.error('[db] getPushSubscriptions failed:', e.message);
    throw e;
  }
}

async function updatePushSubscriptionLastUsed(endpoint) {
  const db = requireDb();
  try {
    await db`UPDATE push_subscriptions SET last_used_at = ${now()} WHERE endpoint = ${endpoint}`;
  } catch (e) {
    console.error('[db] updatePushSubscriptionLastUsed failed:', e.message);
    throw e;
  }
}

// ==================== WARNINGS ====================
async function addWarning({ username, reason, warnedBy, expiresAt }) {
  const warning = {
    username: username.toLowerCase(),
    reason,
    warned_by: warnedBy,
    created_at: now(),
    expires_at: expiresAt
  };

  const db = requireDb();
  try {
    await db`
      INSERT INTO warnings (username, reason, warned_by, created_at, expires_at)
      VALUES (${warning.username}, ${warning.reason}, ${warning.warned_by}, ${warning.created_at}, ${warning.expires_at})
    `;
  } catch (e) {
    console.error('[db] addWarning failed:', e.message);
    throw e;
  }
  await recordChange({ table: 'warnings', op: 'create', recordId: warning.username, username: warning.username, meta: { reason: warning.reason, warned_by: warning.warned_by } });
  return warning;
}

async function getWarnings(username) {
  const key = username.toLowerCase();
  const db = requireDb();
  try {
    return await db`SELECT * FROM warnings WHERE username = ${key} AND (expires_at IS NULL OR expires_at > ${now()}) ORDER BY created_at DESC`;
  } catch (e) {
    console.error('[db] getWarnings failed:', e.message);
    throw e;
  }
}

async function clearWarnings(username) {
  const key = username.toLowerCase();
  const db = requireDb();
  try {
    await db`DELETE FROM warnings WHERE username = ${key}`;
  } catch (e) {
    console.error('[db] clearWarnings failed:', e.message);
    throw e;
  }
  await recordChange({ table: 'warnings', op: 'delete', recordId: key, username: key, meta: { action: 'clear_warnings' } });
}

// ==================== FROZEN USERS ====================
async function freezeUser({ username, frozenBy, reason }) {
  const frozen = {
    username: username.toLowerCase(),
    frozen_by: frozenBy,
    reason,
    created_at: now()
  };

  const db = requireDb();
  try {
    await db`
      INSERT INTO frozen_users (username, frozen_by, reason, created_at)
      VALUES (${frozen.username}, ${frozen.frozen_by}, ${frozen.reason}, ${frozen.created_at})
      ON CONFLICT (username) DO UPDATE SET frozen_by = EXCLUDED.frozen_by, reason = EXCLUDED.reason, created_at = EXCLUDED.created_at
    `;
  } catch (e) {
    console.error('[db] freezeUser failed:', e.message);
    throw e;
  }
  await recordChange({ table: 'frozen_users', op: 'create', recordId: frozen.username, username: frozen.username, meta: { reason: frozen.reason, frozen_by: frozen.frozen_by } });
  return frozen;
}

async function unfreezeUser(username) {
  const key = username.toLowerCase();
  const db = requireDb();
  try {
    await db`DELETE FROM frozen_users WHERE username = ${key}`;
  } catch (e) {
    console.error('[db] unfreezeUser failed:', e.message);
    throw e;
  }
  await recordChange({ table: 'frozen_users', op: 'delete', recordId: key, username: key, meta: { action: 'unfreeze' } });
}

async function isFrozen(username) {
  const key = username.toLowerCase();
  const db = requireDb();
  try {
    const rows = await db`SELECT * FROM frozen_users WHERE username = ${key}`;
    return !!rows[0];
  } catch (e) {
    console.error('[db] isFrozen failed:', e.message);
    throw e;
  }
}

async function getFrozenUser(username) {
  const key = username.toLowerCase();
  const db = requireDb();
  try {
    const rows = await db`SELECT * FROM frozen_users WHERE username = ${key}`;
    return rows[0] || null;
  } catch (e) {
    console.error('[db] getFrozenUser failed:', e.message);
    throw e;
  }
}

// ==================== MAINTENANCE ====================
async function getMaintenanceState() {
  const db = requireDb();
  try {
    const rows = await db`SELECT * FROM maintenance_state WHERE id = 1`;
    if (rows[0]) {
      return {
        enabled: rows[0].enabled,
        message: rows[0].message || '',
        enabled_by: rows[0].enabled_by || '',
        enabled_at: rows[0].enabled_at || 0,
        until: rows[0].until || 0
      };
    }
  } catch (e) {
    console.error('[db] getMaintenanceState failed:', e.message);
    throw e;
  }
  return { enabled: false, message: '', enabled_by: '', enabled_at: 0, until: 0 };
}

async function setMaintenanceState({ enabled, message, enabledBy, until }) {
  const state = {
    enabled,
    message: message || '',
    enabled_by: enabledBy || '',
    enabled_at: enabled ? now() : 0,
    until: until || 0
  };

  const db = requireDb();
  try {
    await db`
      UPDATE maintenance_state SET
        enabled = ${state.enabled},
        message = ${state.message},
        enabled_by = ${state.enabled_by},
        enabled_at = ${state.enabled_at},
        until = ${state.until},
        updated_at = ${now()}
      WHERE id = 1
    `;
  } catch (e) {
    console.error('[db] setMaintenanceState failed:', e.message);
    throw e;
  }
  await recordChange({ table: 'maintenance_state', op: 'update', recordId: '1', username: state.enabled_by, meta: { enabled: state.enabled, message: state.message } });
  return state;
}

// ==================== SLOW MODE ====================
async function setSlowMode({ username, seconds, setBy }) {
  const key = username.toLowerCase();
  const slow = {
    username: key,
    seconds,
    since: now(),
    set_by: setBy,
    created_at: now()
  };

  const db = requireDb();
  try {
    await db`
      INSERT INTO slow_mode (username, seconds, since, set_by, created_at)
      VALUES (${slow.username}, ${slow.seconds}, ${slow.since}, ${slow.set_by}, ${slow.created_at})
      ON CONFLICT (username) DO UPDATE SET seconds = EXCLUDED.seconds, since = EXCLUDED.since, set_by = EXCLUDED.set_by, created_at = EXCLUDED.created_at
    `;
  } catch (e) {
    console.error('[db] setSlowMode failed:', e.message);
    throw e;
  }
  await recordChange({ table: 'slow_mode', op: 'create', recordId: slow.username, username: slow.username, meta: { seconds: slow.seconds, set_by: slow.set_by } });
  return slow;
}

async function getSlowMode(username) {
  const key = username.toLowerCase();
  const db = requireDb();
  try {
    const rows = await db`SELECT * FROM slow_mode WHERE username = ${key}`;
    return rows[0] || null;
  } catch (e) {
    console.error('[db] getSlowMode failed:', e.message);
    throw e;
  }
}

async function clearSlowMode(username) {
  const key = username.toLowerCase();
  const db = requireDb();
  try {
    await db`DELETE FROM slow_mode WHERE username = ${key}`;
  } catch (e) {
    console.error('[db] clearSlowMode failed:', e.message);
    throw e;
  }
}

async function getAllFrozenUsers() {
  const db = requireDb();
  try {
    const rows = await db`SELECT * FROM frozen_users`;
    return rows;
  } catch (e) {
    console.error('[db] getAllFrozenUsers failed:', e.message);
    throw e;
  }
}

async function getAllSlowMode() {
  const db = requireDb();
  try {
    const rows = await db`SELECT * FROM slow_mode`;
    return rows;
  } catch (e) {
    console.error('[db] getAllSlowMode failed:', e.message);
    throw e;
  }
}

async function getAllMutes() {
  // Mutes are stored as warnings with [MUTE] prefix in the warnings table
  const db = requireDb();
  try {
    const rows = await db`SELECT * FROM warnings WHERE reason LIKE '[MUTE]%'`;
    return rows;
  } catch (e) {
    console.error('[db] getAllMutes failed:', e.message);
    throw e;
  }
}

// ==================== CHAT MESSAGES ====================
async function saveChatMessage({ messageId, fromUsername, toUsername, messageType, text, data, sentAt }) {
  const msg = {
    message_id: messageId,
    from_username: fromUsername.toLowerCase(),
    to_username: toUsername.toLowerCase(),
    message_type: messageType || 'text',
    text,
    data: data ? JSON.stringify(data) : null,
    sent_at: sentAt || now(),
    delivered_at: null,
    read_at: null,
    edited_at: null,
    deleted: false
  };

  const db = requireDb();
  try {
    await db`
      INSERT INTO chat_messages (message_id, from_username, to_username, message_type, text, data, sent_at, delivered_at, read_at, edited_at, deleted)
      VALUES (${msg.message_id}, ${msg.from_username}, ${msg.to_username}, ${msg.message_type}, ${msg.text}, ${msg.data}, ${msg.sent_at}, ${msg.delivered_at}, ${msg.read_at}, ${msg.edited_at}, ${msg.deleted})
      ON CONFLICT (message_id) DO UPDATE SET
        text = EXCLUDED.text,
        data = EXCLUDED.data,
        delivered_at = EXCLUDED.delivered_at,
        read_at = EXCLUDED.read_at,
        edited_at = EXCLUDED.edited_at,
        deleted = EXCLUDED.deleted
    `;
  } catch (e) {
    console.error('[db] saveChatMessage failed:', e.message);
    throw e;
  }
  await recordChange({ table: 'chat_messages', op: 'create', recordId: msg.message_id, username: msg.from_username, meta: { to_username: msg.to_username, message_type: msg.message_type } });
  return msg;
}

async function getChatMessages(user1, user2, before, limit = 100) {
  const u1 = user1.toLowerCase();
  const u2 = user2.toLowerCase();
  const db = requireDb();
  try {
    let query;
    const beforeNum = parseInt(before, 10);
    const hasBefore = !isNaN(beforeNum);
    if (hasBefore) {
      query = db`
        SELECT * FROM chat_messages
        WHERE ((from_username = ${u1} AND to_username = ${u2})
            OR (from_username = ${u2} AND to_username = ${u1}))
          AND sent_at < ${beforeNum}
        ORDER BY sent_at DESC
        LIMIT ${limit}
      `;
    } else {
      query = db`
        SELECT * FROM chat_messages
        WHERE (from_username = ${u1} AND to_username = ${u2})
           OR (from_username = ${u2} AND to_username = ${u1})
        ORDER BY sent_at DESC
        LIMIT ${limit}
      `;
    }
    return await query;
  } catch (e) {
    console.error('[db] getChatMessages failed:', e.message);
    throw e;
  }
}

async function updateChatMessage(messageId, updates) {
  const db = requireDb();
  try {
    for (const [k, v] of Object.entries(updates)) {
      if (k === 'text') {
        await db`UPDATE chat_messages SET text = ${v} WHERE message_id = ${messageId}`;
      } else if (k === 'data') {
        await db`UPDATE chat_messages SET data = ${JSON.stringify(v)} WHERE message_id = ${messageId}`;
      } else if (k === 'delivered_at') {
        await db`UPDATE chat_messages SET delivered_at = ${v} WHERE message_id = ${messageId}`;
      } else if (k === 'read_at') {
        await db`UPDATE chat_messages SET read_at = ${v} WHERE message_id = ${messageId}`;
      } else if (k === 'edited_at') {
        await db`UPDATE chat_messages SET edited_at = ${v} WHERE message_id = ${messageId}`;
      } else if (k === 'deleted') {
        await db`UPDATE chat_messages SET deleted = ${v} WHERE message_id = ${messageId}`;
      }
    }
  } catch (e) {
    console.error('[db] updateChatMessage failed:', e.message);
    throw e;
  }
}

// ==================== BLOCKS ====================
async function blockUser({ blocker, blocked }) {
  const b1 = blocker.toLowerCase();
  const b2 = blocked.toLowerCase();

  const db = requireDb();
  try {
    await db`
      INSERT INTO blocks (blocker, blocked, created_at)
      VALUES (${b1}, ${b2}, ${now()})
      ON CONFLICT (blocker, blocked) DO NOTHING
    `;
  } catch (e) {
    console.error('[db] blockUser failed:', e.message);
    throw e;
  }
}

async function unblockUser({ blocker, blocked }) {
  const b1 = blocker.toLowerCase();
  const b2 = blocked.toLowerCase();

  const db = requireDb();
  try {
    await db`DELETE FROM blocks WHERE blocker = ${b1} AND blocked = ${b2}`;
  } catch (e) {
    console.error('[db] unblockUser failed:', e.message);
    throw e;
  }
}

async function isBlocked(blocker, blocked) {
  const b1 = blocker.toLowerCase();
  const b2 = blocked.toLowerCase();

  const db = requireDb();
  try {
    const rows = await db`SELECT 1 FROM blocks WHERE blocker = ${b1} AND blocked = ${b2}`;
    return rows.length > 0;
  } catch (e) {
    console.error('[db] isBlocked failed:', e.message);
    throw e;
  }
}

async function isBlockedEither(user1, user2) {
  return await isBlocked(user1, user2) || await isBlocked(user2, user1);
}

// ==================== PINNED MESSAGES ====================
async function pinMessage({ user1, user2, messageId, text, fromUsername, pinnedBy }) {
  const u1 = user1.toLowerCase();
  const u2 = user2.toLowerCase();
  const key = [u1, u2].sort().join('|');

  const pin = {
    user1: u1,
    user2: u2,
    message_id: messageId,
    text,
    from_username: fromUsername.toLowerCase(),
    pinned_by: pinnedBy.toLowerCase(),
    pinned_at: now()
  };

  const db = requireDb();
  try {
    await db`
      INSERT INTO pinned_messages (user1, user2, message_id, text, from_username, pinned_by, pinned_at)
      VALUES (${pin.user1}, ${pin.user2}, ${pin.message_id}, ${pin.text}, ${pin.from_username}, ${pin.pinned_by}, ${pin.pinned_at})
    `;
  } catch (e) {
    console.error('[db] pinMessage failed:', e.message);
    throw e;
  }
  return pin;
}

async function getPinnedMessages(user1, user2) {
  const u1 = user1.toLowerCase();
  const u2 = user2.toLowerCase();

  const db = requireDb();
  try {
    return await db`SELECT * FROM pinned_messages WHERE (user1 = ${u1} AND user2 = ${u2}) OR (user1 = ${u2} AND user2 = ${u1}) ORDER BY pinned_at DESC`;
  } catch (e) {
    console.error('[db] getPinnedMessages failed:', e.message);
    throw e;
  }
}

async function unpinMessage(user1, user2, messageId) {
  const u1 = user1.toLowerCase();
  const u2 = user2.toLowerCase();

  const db = requireDb();
  try {
    await db`DELETE FROM pinned_messages WHERE ((user1 = ${u1} AND user2 = ${u2}) OR (user1 = ${u2} AND user2 = ${u1})) AND message_id = ${messageId}`;
  } catch (e) {
    console.error('[db] unpinMessage failed:', e.message);
    throw e;
  }
}

// ==================== USER SETTINGS ====================
async function getUserSettings(username) {
  const key = username.toLowerCase();
  const db = requireDb();
  try {
    const rows = await db`SELECT settings FROM user_settings WHERE username = ${key}`;
    return rows[0]?.settings || {};
  } catch (e) {
    console.error('[db] getUserSettings failed:', e.message);
    throw e;
  }
}

async function saveUserSettings(username, settings) {
  const key = username.toLowerCase();

  const db = requireDb();
  try {
    await db`
      INSERT INTO user_settings (username, settings, updated_at)
      VALUES (${key}, ${JSON.stringify(settings)}, ${now()})
      ON CONFLICT (username) DO UPDATE SET settings = EXCLUDED.settings, updated_at = EXCLUDED.updated_at
    `;
  } catch (e) {
    console.error('[db] saveUserSettings failed:', e.message);
    throw e;
  }
}

// ==================== REPORTS ====================
async function createReport({ reporter, reported, reason, messageId }) {
  const report = {
    reporter: reporter.toLowerCase(),
    reported: reported.toLowerCase(),
    reason,
    message_id: messageId,
    status: 'pending',
    handled_by: null,
    handled_at: null,
    created_at: now()
  };

  const db = requireDb();
  try {
    await db`
      INSERT INTO reports (reporter, reported, reason, message_id, status, created_at)
      VALUES (${report.reporter}, ${report.reported}, ${report.reason}, ${report.message_id}, ${report.status}, ${report.created_at})
    `;
  } catch (e) {
    console.error('[db] createReport failed:', e.message);
    throw e;
  }
  return report;
}

async function getReports(status = null) {
  const db = requireDb();
  try {
    if (status) {
      return await db`SELECT * FROM reports WHERE status = ${status} ORDER BY created_at DESC`;
    }
    return await db`SELECT * FROM reports ORDER BY created_at DESC`;
  } catch (e) {
    console.error('[db] getReports failed:', e.message);
    throw e;
  }
}

async function updateReport(reportId, updates) {
  const db = requireDb();
  try {
    for (const [k, v] of Object.entries(updates)) {
      if (k === 'status') {
        await db`UPDATE reports SET status = ${v} WHERE id = ${reportId}`;
      } else if (k === 'handled_by') {
        await db`UPDATE reports SET handled_by = ${v} WHERE id = ${reportId}`;
      } else if (k === 'handled_at') {
        await db`UPDATE reports SET handled_at = ${v} WHERE id = ${reportId}`;
      }
    }
  } catch (e) {
    console.error('[db] updateReport failed:', e.message);
    throw e;
  }
}

// ==================== RESET (dev only) ====================
async function reset() {
  const db = requireDb();
  try {
    await db`TRUNCATE TABLE users, bans, ip_bans, push_subscriptions, warnings, frozen_users, maintenance_state, slow_mode, chat_messages, blocks, pinned_messages, user_settings, reports RESTART IDENTITY CASCADE`;
    await db`INSERT INTO maintenance_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING`;
  } catch (e) {
    console.error('[db] reset failed:', e.message);
    throw e;
  }
  return { ok: true };
}

// ==================== CHANGE TRACKING (live updates) ====================
async function recordChange({ table, op, recordId, username, meta }) {
  const db = requireDb();
  try {
    await db`
      INSERT INTO db_changes (table_name, op, record_id, username, meta, created_at)
      VALUES (${table}, ${op}, ${recordId}, ${username || null}, ${meta ? JSON.stringify(meta) : null}, ${now()})
    `;
  } catch (e) {
    // Best-effort audit trail; never block the caller
    console.error('[db] recordChange failed:', e.message);
  }
}

async function getChanges(since, limit = 100) {
  const db = requireDb();
  try {
    return await db`
      SELECT * FROM db_changes
      WHERE created_at > ${since || 0}
      ORDER BY created_at ASC
      LIMIT ${limit}
    `;
  } catch (e) {
    console.error('[db] getChanges failed:', e.message);
    return [];
  }
}

// ==================== PRESENCE / ONLINE STATUS ====================
async function touchPresence(username) {
  const key = username.toLowerCase();
  const db = requireDb();
  try {
    await db`
      UPDATE users
      SET last_seen_at = ${now()},
          presence = COALESCE(presence, 'online'),
          updated_at = ${now()}
      WHERE username = ${key}
    `;
    await recordChange({ table: 'users', op: 'presence', recordId: key, username: key, meta: { at: now() } });
  } catch (e) {
    console.error('[db] touchPresence failed:', e.message);
  }
}

async function getPresenceSnapshot() {
  const db = requireDb();
  try {
    return await db`
      SELECT username, display_name, avatar, color, presence, status_text, last_seen_at, updated_at
      FROM users
      ORDER BY updated_at DESC
    `;
  } catch (e) {
    console.error('[db] getPresenceSnapshot failed:', e.message);
    return [];
  }
}

async function getPresenceSnapshot() {
  const db = requireDb();
  try {
    return await db`
      SELECT username, display_name, avatar, color, presence, status_text, last_seen_at, updated_at
      FROM users
      ORDER BY updated_at DESC
    `;
  } catch (e) {
    console.error('[db] getPresenceSnapshot failed:', e.message);
    return [];
  }
}

// ==================== CHAT MESSAGE EXTENSIONS ====================
async function markMessageRead(messageId, username) {
  const db = requireDb();
  try {
    await db`UPDATE chat_messages SET read_at = ${now()} WHERE message_id = ${messageId} AND to_username = ${username.toLowerCase()}`;
  } catch (e) {
    console.error('[db] markMessageRead failed:', e.message);
  }
}

async function editChatMessage(messageId, username, text) {
  const db = requireDb();
  try {
    const rows = await db`UPDATE chat_messages SET text = ${text}, edited_at = ${now()} WHERE message_id = ${messageId} AND from_username = ${username.toLowerCase()} RETURNING *`;
    return rows[0];
  } catch (e) {
    console.error('[db] editChatMessage failed:', e.message);
    throw e;
  }
}

async function deleteChatMessage(messageId, username) {
  const db = requireDb();
  try {
    await db`DELETE FROM chat_messages WHERE message_id = ${messageId} AND from_username = ${username.toLowerCase()}`;
  } catch (e) {
    console.error('[db] deleteChatMessage failed:', e.message);
  }
}

// ==================== REPORTS ====================
async function resolveReport(reportId, action) {
  const db = requireDb();
  try {
    const rows = await db`UPDATE reports SET status = ${action}, resolved_at = ${now()} WHERE report_id = ${reportId} RETURNING *`;
    return rows[0];
  } catch (e) {
    console.error('[db] resolveReport failed:', e.message);
    throw e;
  }
}

// ==================== HOOK LOGS ====================
async function getHookLogs(username, before, limit = 100) {
  const db = requireDb();
  try {
    let query = db`SELECT * FROM hook_logs WHERE username = ${username.toLowerCase()} AND (${before || 0} = 0 OR ts < ${before || 0}) ORDER BY ts DESC LIMIT ${limit}`;
    return await query;
  } catch (e) {
    console.error('[db] getHookLogs failed:', e.message);
    return [];
  }
}

async function addHookLog(data) {
  const db = requireDb();
  try {
    const rows = await db`
      INSERT INTO hook_logs (username, event_type, target, data, ts)
      VALUES (${data.username?.toLowerCase()}, ${data.event_type}, ${data.target}, ${data.data ? JSON.stringify(data.data) : null}, ${data.ts || now()})
      RETURNING *
    `;
    return rows[0];
  } catch (e) {
    console.error('[db] addHookLog failed:', e.message);
    throw e;
  }
}

// ==================== USER PREFERENCES ====================
async function getUserPrefs(username) {
  const db = requireDb();
  try {
    const rows = await db`SELECT prefs FROM user_prefs WHERE username = ${username.toLowerCase()}`;
    return rows[0]?.prefs || {};
  } catch (e) {
    console.error('[db] getUserPrefs failed:', e.message);
    return {};
  }
}

async function saveUserPrefs(username, prefs) {
  const db = requireDb();
  try {
    await db`
      INSERT INTO user_prefs (username, prefs, updated_at)
      VALUES (${username.toLowerCase()}, ${JSON.stringify(prefs)}, ${now()})
      ON CONFLICT (username) DO UPDATE SET prefs = EXCLUDED.prefs, updated_at = ${now()}
    `;
  } catch (e) {
    console.error('[db] saveUserPrefs failed:', e.message);
  }
}

// ==================== PANE SETTINGS ====================
async function getPaneSettings(username) {
  const db = requireDb();
  try {
    const rows = await db`SELECT settings FROM pane_settings WHERE username = ${username.toLowerCase()}`;
    return rows[0]?.settings || {};
  } catch (e) {
    console.error('[db] getPaneSettings failed:', e.message);
    return {};
  }
}

async function savePaneSettings(username, settings) {
  const db = requireDb();
  try {
    await db`
      INSERT INTO pane_settings (username, settings, updated_at)
      VALUES (${username.toLowerCase()}, ${JSON.stringify(settings)}, ${now()})
      ON CONFLICT (username) DO UPDATE SET settings = EXCLUDED.settings, updated_at = ${now()}
    `;
  } catch (e) {
    console.error('[db] savePaneSettings failed:', e.message);
  }
}

// ==================== BALANCE ====================
async function getBalance(username) {
  const db = requireDb();
  try {
    const rows = await db`SELECT balance FROM user_balance WHERE username = ${username.toLowerCase()}`;
    return rows[0]?.balance ?? 1250.00;
  } catch (e) {
    console.error('[db] getBalance failed:', e.message);
    return 1250.00;
  }
}

async function setBalance(username, amount) {
  const db = requireDb();
  try {
    await db`
      INSERT INTO user_balance (username, balance, updated_at)
      VALUES (${username.toLowerCase()}, ${amount}, ${now()})
      ON CONFLICT (username) DO UPDATE SET balance = EXCLUDED.balance, updated_at = ${now()}
    `;
    return amount;
  } catch (e) {
    console.error('[db] setBalance failed:', e.message);
    throw e;
  }
}

// ==================== HELPERS ====================
async function isOwner(username) {
  const user = await getUser(username);
  return user && user.username === 'owner'; // First user or specific logic
}

async function isMod(username) {
  const user = await getUser(username);
  // Could add mod flag to users table
  return user && (user.username === 'owner' || user.username === 'mod');
}

module.exports = {
  // Users
  createUser,
  getUser,
  getUserByEmail,
  verifyUser,
  updateUser,
  getAllUsers,
  // Bans
  banUser,
  unbanUser,
  getActiveBan,
  getAllBans,
  // IP Bans
  banIP,
  unbanIP,
  checkIPBan,
  getAllIPBans,
  // Push
  savePushSubscription,
  removePushSubscription,
  getPushSubscriptions,
  updatePushSubscriptionLastUsed,
  // Warnings
  addWarning,
  getWarnings,
  clearWarnings,
  // Frozen
  freezeUser,
  unfreezeUser,
  isFrozen,
  getFrozenUser,
  // Maintenance
  getMaintenanceState,
  setMaintenanceState,
  // Slow mode
  setSlowMode,
  getSlowMode,
  clearSlowMode,
  getAllSlowMode,
  getAllFrozenUsers,
  getAllMutes,
  // Chat
  saveChatMessage,
  getChatMessages,
  updateChatMessage,
  // Blocks
  blockUser,
  unblockUser,
  isBlocked,
  isBlockedEither,
  // Pinned
  pinMessage,
  getPinnedMessages,
  unpinMessage,
  // Settings
  getUserSettings,
  saveUserSettings,
  // Reports
  createReport,
  getReports,
  resolveReport,
  // Hook Logs
  getHookLogs,
  addHookLog,
  // User Preferences
  getUserPrefs,
  saveUserPrefs,
  // Pane Settings
  getPaneSettings,
  savePaneSettings,
  // Balance
  getBalance,
  setBalance,
  // Chat
  markMessageRead,
  editChatMessage,
  deleteChatMessage,
  // Auth helpers
  isOwner,
  isMod,
  hashPassword,
  verifyPassword,
  isDbAvailable,
  now,
  reset,
  // Live updates
  recordChange,
  getChanges,
  touchPresence,
  getPresenceSnapshot,
};