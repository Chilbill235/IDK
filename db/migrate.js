/* ==========================================================================
   SafeBeef v84 — Database Migration
   Creates all tables for persistent storage
   ========================================================================== */
'use strict';

// Load .env manually (same as server.js)
(function loadDotEnv() {
  const fs = require('fs');
  const path = require('path');
  const envPath = path.join(__dirname, '..', '.env');
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, 'utf8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed
        .slice(eq + 1)
        .trim()
        .replace(/^["']|["']$/g, '');
      if (!process.env[key]) process.env[key] = val;
    }
  }
})();

const { getSql, isDbAvailable } = require('./client.js');

async function migrate() {
  if (!isDbAvailable()) {
    console.log('[migrate] DATABASE_URL not set, skipping');
    return;
  }

  const sql = getSql();
  console.log('[migrate] Running database migration...');

  try {
    // Users table
    await sql`
      CREATE TABLE IF NOT EXISTS users (
        username TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        email TEXT UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT DEFAULT 'user',
        avatar TEXT DEFAULT '?',
        color TEXT DEFAULT '#4d9dff',
        name_color TEXT,
        avatar_shape TEXT DEFAULT 'circle',
        font_style TEXT DEFAULT 'default',
        banner_pattern TEXT DEFAULT 'gradient',
        profile_effect TEXT DEFAULT 'none',
        presence TEXT DEFAULT 'online',
        status_text TEXT,
        status_expires TEXT DEFAULT 'never',
        status_expires_at BIGINT,
        bio TEXT,
        pronouns TEXT,
        bio_visibility TEXT DEFAULT 'everyone',
        show_online BOOLEAN DEFAULT true,
        show_last_seen BOOLEAN DEFAULT true,
        allow_mod_dms BOOLEAN DEFAULT true,
        last_seen_at BIGINT,
        created_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000,
        updated_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;

    // ensure last_seen_at column exists on users
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at BIGINT`;
    // ensure role column exists
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'user'`;
    // profile picture uploaded from the device (base64 data URL)
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_image TEXT`;

    // Bans table
    await sql`
      CREATE TABLE IF NOT EXISTS bans (
        id BIGSERIAL PRIMARY KEY,
        username TEXT NOT NULL,
        reason TEXT,
        banned_by TEXT,
        duration_ms BIGINT,
        expires_at BIGINT,
        created_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000,
        is_permanent BOOLEAN DEFAULT false,
        is_active BOOLEAN DEFAULT true
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_bans_username ON bans(username)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_bans_active ON bans(is_active) WHERE is_active = true`;

    // IP Bans table
    await sql`
      CREATE TABLE IF NOT EXISTS ip_bans (
        id BIGSERIAL PRIMARY KEY,
        ip TEXT NOT NULL,
        fingerprint TEXT,
        reason TEXT,
        banned_by TEXT,
        duration_ms BIGINT,
        expires_at BIGINT,
        created_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000,
        is_permanent BOOLEAN DEFAULT false,
        is_active BOOLEAN DEFAULT true
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_ip_bans_ip ON ip_bans(ip)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_ip_bans_fingerprint ON ip_bans(fingerprint)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_ip_bans_active ON ip_bans(is_active) WHERE is_active = true`;

    // Push subscriptions table
    await sql`
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        endpoint TEXT PRIMARY KEY,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        username TEXT NOT NULL,
        created_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000,
        last_used_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_push_subs_username ON push_subscriptions(username)`;

    // Warnings table
    await sql`
      CREATE TABLE IF NOT EXISTS warnings (
        id BIGSERIAL PRIMARY KEY,
        username TEXT NOT NULL,
        reason TEXT,
        warned_by TEXT,
        created_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000,
        expires_at BIGINT
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_warnings_username ON warnings(username)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_warnings_expires ON warnings(expires_at)`;

    // Mutes table
    await sql`
      CREATE TABLE IF NOT EXISTS mutes (
        username TEXT PRIMARY KEY,
        reason TEXT,
        muted_by TEXT,
        expires_at BIGINT,
        is_active BOOLEAN DEFAULT true,
        created_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000,
        updated_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_mutes_username ON mutes(username)`;

    // Frozen users table
    await sql`
      CREATE TABLE IF NOT EXISTS frozen_users (
        username TEXT PRIMARY KEY,
        frozen_by TEXT,
        reason TEXT,
        created_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;

    // Maintenance state table
    await sql`
      CREATE TABLE IF NOT EXISTS maintenance_state (
        id INTEGER PRIMARY KEY DEFAULT 1,
        enabled BOOLEAN DEFAULT false,
        message TEXT,
        enabled_by TEXT,
        enabled_at BIGINT,
        until BIGINT,
        updated_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;
    // Insert default row
    await sql`INSERT INTO maintenance_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING`;

    // Slow mode table
    await sql`
      CREATE TABLE IF NOT EXISTS slow_mode (
        username TEXT PRIMARY KEY,
        seconds INTEGER NOT NULL,
        since BIGINT NOT NULL,
        set_by TEXT,
        created_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;

    // Chat messages table (for persistence across devices)
    await sql`
      CREATE TABLE IF NOT EXISTS chat_messages (
        id BIGSERIAL PRIMARY KEY,
        message_id TEXT UNIQUE NOT NULL,
        from_username TEXT NOT NULL,
        to_username TEXT NOT NULL,
        message_type TEXT DEFAULT 'text',
        text TEXT,
        data JSONB,
        sent_at BIGINT NOT NULL,
        delivered_at BIGINT,
        read_at BIGINT,
        edited_at BIGINT,
        deleted BOOLEAN DEFAULT false,
        created_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_chat_messages_pair ON chat_messages(from_username, to_username)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_chat_messages_to ON chat_messages(to_username)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_chat_messages_id ON chat_messages(message_id)`;

    // Blocks table
    await sql`
      CREATE TABLE IF NOT EXISTS blocks (
        blocker TEXT NOT NULL,
        blocked TEXT NOT NULL,
        created_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000,
        PRIMARY KEY (blocker, blocked)
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_blocks_blocker ON blocks(blocker)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON blocks(blocked)`;

    // Pinned messages table
    await sql`
      CREATE TABLE IF NOT EXISTS pinned_messages (
        id BIGSERIAL PRIMARY KEY,
        user1 TEXT NOT NULL,
        user2 TEXT NOT NULL,
        message_id TEXT NOT NULL,
        text TEXT,
        from_username TEXT NOT NULL,
        pinned_by TEXT NOT NULL,
        pinned_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_pinned_pair ON pinned_messages(user1, user2)`;

    // Settings table (for user preferences)
    await sql`
      CREATE TABLE IF NOT EXISTS user_settings (
        username TEXT PRIMARY KEY,
        settings JSONB DEFAULT '{}',
        updated_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;

    // User Preferences table
    await sql`
      CREATE TABLE IF NOT EXISTS user_prefs (
        username TEXT PRIMARY KEY,
        prefs JSONB DEFAULT '{}',
        updated_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;

    // Pane Settings table
    await sql`
      CREATE TABLE IF NOT EXISTS pane_settings (
        username TEXT PRIMARY KEY,
        settings JSONB DEFAULT '{}',
        updated_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;

    // Balance table
    await sql`
      CREATE TABLE IF NOT EXISTS user_balance (
        username TEXT PRIMARY KEY,
        balance NUMERIC(12,2) DEFAULT 1250.00,
        updated_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;

    // Hook Logs table
    await sql`
      CREATE TABLE IF NOT EXISTS hook_logs (
        id BIGSERIAL PRIMARY KEY,
        username TEXT NOT NULL,
        event_type TEXT NOT NULL,
        target TEXT,
        data JSONB,
        ts BIGINT NOT NULL,
        created_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_hook_logs_username ON hook_logs(username)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_hook_logs_ts ON hook_logs(ts)`;

    // Reports table
    await sql`
      CREATE TABLE IF NOT EXISTS reports (
        id BIGSERIAL PRIMARY KEY,
        reporter TEXT NOT NULL,
        reported TEXT NOT NULL,
        reason TEXT,
        message_id TEXT,
        ban_ref TEXT,
        status TEXT DEFAULT 'pending',
        handled_by TEXT,
        handled_at BIGINT,
        created_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;
    await sql`ALTER TABLE reports ADD COLUMN IF NOT EXISTS ban_ref TEXT`;
    await sql`CREATE INDEX IF NOT EXISTS idx_reports_reported ON reports(reported)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status)`;

    // Change tracking table (for live update polling)
    await sql`
      CREATE TABLE IF NOT EXISTS db_changes (
        id BIGSERIAL PRIMARY KEY,
        table_name TEXT NOT NULL,
        op TEXT NOT NULL,
        record_id TEXT,
        username TEXT,
        meta JSONB,
        created_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_db_changes_created ON db_changes(created_at)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_db_changes_table ON db_changes(table_name, created_at)`;

    // VPN / proxy detection blocks
    await sql`
      CREATE TABLE IF NOT EXISTS vpn_blocks (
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
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_vpn_blocks_ip ON vpn_blocks(ip)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_vpn_blocks_active ON vpn_blocks(is_active) WHERE is_active = true`;
    // One active block per IP. Without this the manual block's ON CONFLICT (ip)
    // had no arbiter constraint (threw 42P10) and auto-blocks duplicated rows.
    await sql`
      DELETE FROM vpn_blocks a USING vpn_blocks b
      WHERE a.id < b.id AND a.ip = b.ip AND a.is_active = true AND b.is_active = true
    `;
    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_vpn_blocks_active_ip
      ON vpn_blocks (ip) WHERE is_active = true
    `;

    // Ban event log — audits every ban-related action for evasion detection
    await sql`
      CREATE TABLE IF NOT EXISTS ban_events (
        id BIGSERIAL PRIMARY KEY,
        username TEXT,
        ip TEXT,
        fingerprint TEXT,
        event_type TEXT NOT NULL,
        reason TEXT,
        meta JSONB,
        created_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_ban_events_username ON ban_events(username)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_ban_events_ip ON ban_events(ip)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_ban_events_fingerprint ON ban_events(fingerprint)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_ban_events_created ON ban_events(created_at)`;

    // AI-style risk scores per account / IP / device
    await sql`
      CREATE TABLE IF NOT EXISTS ai_risk_scores (
        id BIGSERIAL PRIMARY KEY,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        score INTEGER NOT NULL DEFAULT 0,
        level TEXT NOT NULL DEFAULT 'low',
        signals JSONB,
        updated_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000,
        UNIQUE (entity_type, entity_id)
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_ai_risk_entity ON ai_risk_scores(entity_type, entity_id)`;

    // IP reputation tracking (abuse count, last seen, first seen, country hint)
    await sql`
      CREATE TABLE IF NOT EXISTS ip_reputation (
        ip TEXT PRIMARY KEY,
        abuse_count INTEGER NOT NULL DEFAULT 0,
        vpn_hits INTEGER NOT NULL DEFAULT 0,
        datacenter_hits INTEGER NOT NULL DEFAULT 0,
        first_seen BIGINT NOT NULL,
        last_seen BIGINT NOT NULL,
        last_country TEXT,
        last_asn TEXT,
        meta JSONB,
        updated_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_ip_reputation_last_seen ON ip_reputation(last_seen)`;

    // Device history — tracks every IP a device fingerprint has been seen from
    await sql`
      CREATE TABLE IF NOT EXISTS device_history (
        id BIGSERIAL PRIMARY KEY,
        fingerprint TEXT NOT NULL,
        ip TEXT NOT NULL,
        username TEXT,
        first_seen BIGINT NOT NULL,
        last_seen BIGINT NOT NULL,
        seen_count INTEGER NOT NULL DEFAULT 1,
        UNIQUE (fingerprint, ip)
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_device_history_fingerprint ON device_history(fingerprint)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_device_history_ip ON device_history(ip)`;

    // Network clusters — groups of IPs/devices/accounts that are likely the same operator
    await sql`
      CREATE TABLE IF NOT EXISTS network_clusters (
        id BIGSERIAL PRIMARY KEY,
        cluster_key TEXT NOT NULL UNIQUE,
        members JSONB NOT NULL DEFAULT '[]',
        score INTEGER NOT NULL DEFAULT 0,
        created_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000,
        updated_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_network_clusters_key ON network_clusters(cluster_key)`;

    // Auto moderation configuration
    await sql`
      CREATE TABLE IF NOT EXISTS auto_mod_config (
        id INTEGER PRIMARY KEY DEFAULT 1,
        enabled BOOLEAN DEFAULT true,
        auto_mute_enabled BOOLEAN DEFAULT true,
        auto_mute_threshold INTEGER DEFAULT 5,
        auto_mute_window_ms BIGINT DEFAULT 10000,
        auto_mute_duration_ms BIGINT DEFAULT 600000,
        auto_ban_enabled BOOLEAN DEFAULT true,
        auto_ban_threshold INTEGER DEFAULT 10,
        auto_ban_window_ms BIGINT DEFAULT 60000,
        auto_ban_duration_ms BIGINT DEFAULT 86400000,
        auto_kick_enabled BOOLEAN DEFAULT true,
        auto_kick_threshold INTEGER DEFAULT 7,
        auto_kick_window_ms BIGINT DEFAULT 30000,
        auto_freeze_enabled BOOLEAN DEFAULT false,
        auto_freeze_threshold INTEGER DEFAULT 15,
        auto_freeze_window_ms BIGINT DEFAULT 120000,
        spam_message_max_length INTEGER DEFAULT 4000,
        spam_duplicate_window_ms BIGINT DEFAULT 5000,
        max_mentions_per_message INTEGER DEFAULT 10,
        max_links_per_message INTEGER DEFAULT 5,
        updated_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;
    await sql`INSERT INTO auto_mod_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING`;

    // Auto mod message tracking (sliding window per user)
    await sql`
      CREATE TABLE IF NOT EXISTS auto_mod_messages (
        id BIGSERIAL PRIMARY KEY,
        username TEXT NOT NULL,
        ip TEXT,
        fingerprint TEXT,
        message_hash TEXT,
        message_length INTEGER,
        mention_count INTEGER,
        link_count INTEGER,
        created_at BIGINT NOT NULL
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_auto_mod_messages_user ON auto_mod_messages(username, created_at)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_auto_mod_messages_ip ON auto_mod_messages(ip, created_at)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_auto_mod_messages_hash ON auto_mod_messages(message_hash, created_at)`;

    // Auto mod actions log
    await sql`
      CREATE TABLE IF NOT EXISTS auto_mod_actions (
        id BIGSERIAL PRIMARY KEY,
        username TEXT NOT NULL,
        ip TEXT,
        fingerprint TEXT,
        action_type TEXT NOT NULL,
        reason TEXT,
        triggered_by TEXT DEFAULT 'system',
        duration_ms BIGINT,
        created_at BIGINT DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT * 1000
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_auto_mod_actions_user ON auto_mod_actions(username, created_at)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_auto_mod_actions_type ON auto_mod_actions(action_type, created_at)`;

    console.log('[migrate] Migration completed successfully');
  } catch (e) {
    console.error('[migrate] Migration failed:', e);
    throw e;
  }
}

if (require.main === module) {
  migrate()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}

module.exports = { migrate };
