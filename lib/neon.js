/* ==========================================================================
   SafeBeef v84 — Neon Client (Data API + Auth + S3)
   Unified client for Neon Data API, Neon Auth, and S3 Storage
   ========================================================================== */
'use strict';

require('dotenv/config');

/* Neon Auth is a Better Auth server reached over plain HTTPS. We call its REST
   endpoints directly with the global fetch() instead of the ESM-only
   `@neondatabase/neon-js` SDK, which cannot be required inside Vercel's
   CommonJS serverless bundle (that mismatch is what made Auth report "not set
   up" in production while working locally). */

let s3 = null;
let s3Presigner = null;
try {
  s3 = require('@aws-sdk/client-s3');
} catch (e) {
  console.error('[neon] S3 SDK failed to load:', e.message);
}
try {
  s3Presigner = require('@aws-sdk/s3-request-presigner');
} catch (e) {
  console.error('[neon] S3 presigner failed to load:', e.message);
}
const S3Client = s3 && s3.S3Client;
const PutObjectCommand = s3 && s3.PutObjectCommand;
const GetObjectCommand = s3 && s3.GetObjectCommand;
const DeleteObjectCommand = s3 && s3.DeleteObjectCommand;
const HeadObjectCommand = s3 && s3.HeadObjectCommand;
const HeadBucketCommand = s3 && s3.HeadBucketCommand;
const CreateBucketCommand = s3 && s3.CreateBucketCommand;
const ListObjectsV2Command = s3 && s3.ListObjectsV2Command;
const getSignedUrl = s3Presigner && s3Presigner.getSignedUrl;

/* ---------- Neon Client (Data API + Auth) ---------- */
const databaseUrl = process.env.DATABASE_URL;

/* The Data API and Auth endpoints are not always exported as their own env
   vars (e.g. on hosts where only DATABASE_URL is configured). Both are a
   deterministic function of the database host, so derive them as a fallback:
     <id>-pooler.<tenant>  ->  https://<id>.apirest.<tenant>/<db>/rest/v1
                               https://<id>.neonauth.<tenant>/<db>/auth
   Explicit env vars always win, so local/CI behaviour is unchanged. */
function deriveNeonEndpoints(url) {
  if (!url) return {};
  let parsed;
  try {
    parsed = new URL(url);
  } catch (e) {
    return {};
  }
  const host = String(parsed.hostname || '').toLowerCase();
  const dot = host.indexOf('.');
  if (dot === -1 || !host.endsWith('.neon.tech')) return {};
  const firstLabel = host.slice(0, dot);
  const tenant = host.slice(dot + 1);
  if (!firstLabel.startsWith('ep-')) return {};
  const endpointId = firstLabel.replace(/-pooler$/, '');
  let db;
  try {
    db = decodeURIComponent(parsed.pathname).replace(/^\/+/, '').replace(/\/+$/, '');
  } catch (e) {
    db = '';
  }
  if (!db || /[/?#]/.test(db)) return {};
  return {
    dataApiUrl: `https://${endpointId}.apirest.${tenant}/${db}/rest/v1`,
    authUrl: `https://${endpointId}.neonauth.${tenant}/${db}/auth`,
  };
}

const derivedNeon = deriveNeonEndpoints(databaseUrl);
const neonDataApiUrl =
  process.env.VITE_NEON_DATA_API_URL || process.env.NEON_DATA_API_URL || derivedNeon.dataApiUrl;
const neonAuthUrl =
  process.env.VITE_NEON_AUTH_URL || process.env.NEON_AUTH_URL || derivedNeon.authUrl;

function normalizeOrigin(value) {
  if (!value) return null;
  const trimmed = String(value).trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}
// Neon Auth validates the Origin header, so derive the deployed origin when
// APP_ORIGIN is not configured explicitly.
const appOrigin =
  normalizeOrigin(process.env.APP_ORIGIN) ||
  normalizeOrigin(process.env.PUBLIC_ORIGIN) ||
  normalizeOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL) ||
  normalizeOrigin(process.env.VERCEL_URL) ||
  `http://localhost:${process.env.PORT || 5173}`;

if (!neonDataApiUrl) {
  console.warn('[neon] VITE_NEON_DATA_API_URL not set — Data API disabled');
}
if (!neonAuthUrl) {
  console.warn('[neon] VITE_NEON_AUTH_URL not set — Auth disabled');
}

/* ---------- Neon Auth (Better Auth REST via fetch) ---------- */
/* The neon-js Data API client is no longer used for auth; plain SQL via
   DATABASE_URL (getSql) covers all data access. Kept as a stub so the public
   export and transaction() keep working. */
async function getNeonClient() {
  return null;
}

async function authFetch(pathname, { method = 'GET', token, body } = {}) {
  if (!neonAuthUrl) throw new Error('Neon Auth not configured');
  const headers = { Origin: appOrigin };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(`${neonAuthUrl}${pathname}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    return { error: { status: 502, message: 'Auth network error: ' + (e && e.message) } };
  }
  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (e) {
      data = text;
    }
  }
  if (!res.ok) {
    const raw = data && (data.error || data.message || data.code);
    const message =
      typeof raw === 'string' ? raw : (raw && raw.message) || `Auth request failed (${res.status})`;
    return { error: { status: res.status, message }, data };
  }
  return { data, error: null };
}

/* ---------- Data API Query Helper ---------- */
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const READ_ONLY_SQL = /^\s*(?:select|with|show|explain)\b/i;

/* Neon's HTTP driver surfaces network blips as "fetch failed". Reads are
   safe to retry, so transient connection errors get a short backoff. */
function isTransientError(error) {
  if (!error) return false;
  const code = String(error.code || error.cause?.code || '');
  const message = `${error.message || ''} ${error.cause?.message || ''}`;
  return /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|socket hang up|network|connect timeout|UND_ERR/i.test(
    `${code} ${message}`,
  );
}

async function query(sqlText, params = []) {
  const sql = getSql();
  if (!sql) throw new Error('Neon database connection not configured');

  const attempts = READ_ONLY_SQL.test(sqlText) ? 3 : 1;
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await sql(sqlText, params);
    } catch (e) {
      lastError = e;
      if (attempt >= attempts - 1 || !isTransientError(e)) break;
      await sleep(140 * 2 ** attempt + Math.random() * 120);
    }
  }
  console.error('[neon] Query failed:', lastError.message, 'SQL:', sqlText);
  throw lastError;
}

async function queryOne(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

async function execute(sqlText, params = []) {
  const sql = getSql();
  if (!sql) throw new Error('Neon database connection not configured');

  try {
    return await sql(sqlText, params, { fullResults: true });
  } catch (e) {
    console.error('[neon] Execute failed:', e.message, 'SQL:', sqlText);
    throw e;
  }
}

/* ---------- Transaction Helper ---------- */
async function transaction(callback) {
  const client = await getNeonClient();
  if (!client) throw new Error('Neon Data API not configured');

  // Note: Data API doesn't support traditional transactions
  // For now, we execute sequentially and handle errors
  return await callback({
    query: (sql, params) => query(sql, params),
    queryOne: (sql, params) => queryOne(sql, params),
    execute: (sql, params) => execute(sql, params),
  });
}

/* ---------- Auth Helpers ---------- */
async function signUp(email, password, options = {}) {
  const name = options.name || (options.name === undefined ? undefined : options.name);
  const body = { email, password };
  if (name !== undefined) body.name = name;
  const result = await authFetch('/sign-up/email', { method: 'POST', body });
  if (result.error) console.error('[neon] Sign up failed:', result.error.message);
  // Match the { data, error } shape the server already expects.
  return { data: result.data, error: result.error };
}

async function signIn(email, password) {
  const result = await authFetch('/sign-in/email', { method: 'POST', body: { email, password } });
  if (result.error) console.error('[neon] Sign in failed:', result.error.message);
  return { data: result.data, error: result.error };
}

async function signOut(token) {
  const result = await authFetch('/sign-out', { method: 'POST', token });
  if (result.error) {
    console.error('[neon] Sign out failed:', result.error.message);
    throw result.error;
  }
  return result.data || { ok: true };
}

async function getSession(token) {
  if (!token) {
    const result = await authFetch('/get-session', { method: 'GET' });
    if (result.error || !result.data || !result.data.session) return null;
    return {
      user: result.data.user || result.data.session.user || null,
      session: result.data.session,
    };
  }
  const result = await authFetch('/get-session', { method: 'GET', token });
  if (result.error || !result.data || !result.data.session) return null;
  return {
    user: result.data.user || result.data.session.user || null,
    session: result.data.session,
  };
}

async function getUser(token) {
  const session = await getSession(token);
  return session?.user || null;
}

async function onAuthStateChange() {
  // No persistent auth instance with the REST approach; callers poll getSession.
  return () => {};
}

/* ---------- S3 Storage Client ---------- */
const s3Endpoint = process.env.AWS_ENDPOINT_URL_S3;
const s3AccessKey = process.env.AWS_ACCESS_KEY_ID;
const s3SecretKey = process.env.AWS_SECRET_ACCESS_KEY;
const s3Region = process.env.AWS_REGION || 'us-east-2';
const s3Bucket = process.env.S3_BUCKET || 'assets';

let s3Client = null;

function getS3Client() {
  if (!s3Client && S3Client && s3Endpoint && s3AccessKey && s3SecretKey) {
    s3Client = new S3Client({
      endpoint: s3Endpoint,
      region: s3Region,
      credentials: {
        accessKeyId: s3AccessKey,
        secretAccessKey: s3SecretKey,
      },
      forcePathStyle: true,
    });
  }
  return s3Client;
}

/* Neon object storage does not ship a bucket by default, and every storage call
   fails with "The specified bucket does not exist" until one exists. Ensure it
   once per process (lazily) so uploads/listings work out of the box. */
let s3BucketReady = null;
function ensureS3Bucket() {
  if (s3BucketReady) return s3BucketReady;
  s3BucketReady = (async () => {
    const client = getS3Client();
    if (!client) return false;
    try {
      await client.send(new HeadBucketCommand({ Bucket: s3Bucket }));
      return true;
    } catch (e) {
      const missing =
        e?.$metadata?.httpStatusCode === 404 ||
        e?.name === 'NotFound' ||
        e?.name === 'NoSuchBucket' ||
        /does not exist|not found/i.test(e?.message || '');
      if (!missing) {
        console.error('[s3] Bucket check failed:', e.message);
        return false;
      }
    }
    try {
      try {
        await client.send(new CreateBucketCommand({ Bucket: s3Bucket }));
      } catch (e) {
        if (/LocationConstraint|location constraint/i.test(e?.message || '')) {
          await client.send(
            new CreateBucketCommand({
              Bucket: s3Bucket,
              CreateBucketConfiguration: { LocationConstraint: s3Region },
            }),
          );
        } else {
          throw e;
        }
      }
      return true;
    } catch (e) {
      console.error('[s3] Could not create bucket "' + s3Bucket + '":', e.message);
      s3BucketReady = null; // allow a later retry
      return false;
    }
  })();
  return s3BucketReady;
}

async function s3Upload(key, body, contentType = 'application/octet-stream', metadata = {}) {
  const client = getS3Client();
  if (!client) throw new Error('S3 client not configured');
  if (!(await ensureS3Bucket())) throw new Error('S3 storage bucket is unavailable');

  try {
    await client.send(
      new PutObjectCommand({
        Bucket: s3Bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        Metadata: metadata,
      }),
    );
    return { key, bucket: s3Bucket };
  } catch (e) {
    console.error('[s3] Upload failed:', e.message);
    throw e;
  }
}

async function s3Download(key) {
  const client = getS3Client();
  if (!client) throw new Error('S3 client not configured');

  try {
    const result = await client.send(
      new GetObjectCommand({
        Bucket: s3Bucket,
        Key: key,
      }),
    );
    return result.Body;
  } catch (e) {
    console.error('[s3] Download failed:', e.message);
    throw e;
  }
}

async function s3Delete(key) {
  const client = getS3Client();
  if (!client) throw new Error('S3 client not configured');

  try {
    await client.send(
      new DeleteObjectCommand({
        Bucket: s3Bucket,
        Key: key,
      }),
    );
    return { deleted: true };
  } catch (e) {
    console.error('[s3] Delete failed:', e.message);
    throw e;
  }
}

async function s3GetSignedUrl(key, expiresIn = 3600, method = 'GET') {
  const client = getS3Client();
  if (!client) throw new Error('S3 client not configured');

  try {
    const command =
      method === 'PUT'
        ? new PutObjectCommand({ Bucket: s3Bucket, Key: key })
        : new GetObjectCommand({ Bucket: s3Bucket, Key: key });

    const url = await getSignedUrl(client, command, { expiresIn });
    return url;
  } catch (e) {
    console.error('[s3] Signed URL failed:', e.message);
    throw e;
  }
}

async function s3HeadObject(key) {
  const client = getS3Client();
  if (!client) throw new Error('S3 client not configured');

  try {
    const result = await client.send(
      new HeadObjectCommand({
        Bucket: s3Bucket,
        Key: key,
      }),
    );
    return result;
  } catch (e) {
    return null;
  }
}

async function s3ListObjects(prefix = '', maxKeys = 1000) {
  const client = getS3Client();
  if (!client) throw new Error('S3 client not configured');
  if (!(await ensureS3Bucket())) return [];

  try {
    const result = await client.send(
      new ListObjectsV2Command({
        Bucket: s3Bucket,
        Prefix: prefix,
        MaxKeys: maxKeys,
      }),
    );
    return result.Contents || [];
  } catch (e) {
    console.error('[s3] List failed:', e.message);
    return [];
  }
}

/* ---------- Serverless SQL Fallback (for complex queries) ---------- */
let sqlClient = null;

function getSql() {
  if (!sqlClient && databaseUrl) {
    try {
      const { neon } = require('@neondatabase/serverless');
      sqlClient = neon(databaseUrl);
    } catch (e) {
      console.error('[neon] SQL driver failed to load:', e.message);
    }
  }
  return sqlClient;
}

function isDbAvailable() {
  return !!databaseUrl;
}

/* ---------- Health Check ---------- */
async function healthCheck() {
  const checks = {
    dataApi: false,
    auth: false,
    s3: false,
    database: false,
  };

  // Check Data API (actual data access goes through the SQL driver)
  try {
    await query('SELECT 1');
    checks.dataApi = !!neonDataApiUrl;
  } catch (e) {}

  // Check Auth (Neon Auth REST reachable with the derived/explicit URL)
  try {
    if (neonAuthUrl) {
      await authFetch('/get-session', { method: 'GET' });
      checks.auth = true;
    }
  } catch (e) {}

  // Check S3
  try {
    const client = getS3Client();
    if (client) checks.s3 = await ensureS3Bucket();
  } catch (e) {
    checks.s3 = false;
  }

  // Check Database
  try {
    const sql = getSql();
    if (sql) {
      await sql`SELECT 1`;
      checks.database = true;
    }
  } catch (e) {}

  return checks;
}

/* ---------- Export ---------- */
module.exports = {
  // Neon Client
  getNeonClient,

  // Data API
  query,
  queryOne,
  execute,
  transaction,
  isTransientError,

  // Auth
  signUp,
  signIn,
  signOut,
  getSession,
  getUser,
  onAuthStateChange,

  // S3 Storage
  getS3Client,
  ensureS3Bucket,
  s3Upload,
  s3Download,
  s3Delete,
  s3GetSignedUrl,
  s3HeadObject,
  s3ListObjects,

  // Fallback SQL
  getSql,
  isDbAvailable,

  // Health
  healthCheck,

  // Config
  config: {
    dataApiUrl: neonDataApiUrl,
    authUrl: neonAuthUrl,
    databaseUrl,
    s3Endpoint,
    s3Bucket,
    s3Region,
  },
};
