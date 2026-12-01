/* ==========================================================================
   SafeBeef v84 — Database Reset
   Truncates all SQL tables (if DATABASE_URL is set) and clears the in-memory
   fallback store. Use this to wipe corrupted/auth state and start fresh.
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');

// Load .env
(function loadDotEnv() {
  try {
    const envPath = path.join(__dirname, '..', '.env');
    const text = fs.readFileSync(envPath, 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (key && process.env[key] === undefined) process.env[key] = val;
    }
  } catch (e) {
    /* .env absent or unreadable; rely on process environment */
  }
})();

const { reset, isDbAvailable } = require('./service.js');

(async () => {
  console.log(
    '[reset] DATABASE_URL:',
    isDbAvailable() ? 'set (truncating SQL tables)' : 'not set (clearing in-memory store only)',
  );
  try {
    const result = await reset();
    console.log('[reset] Done:', JSON.stringify(result));
    process.exit(0);
  } catch (e) {
    console.error('[reset] Failed:', e.message);
    process.exit(1);
  }
})();
