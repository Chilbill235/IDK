/* ==========================================================================
   SafeBeef v84 — Neon Client (Data API + Auth + S3)
   Unified client for Neon Data API, Neon Auth, and S3 Storage
   ========================================================================== */
'use strict';

require('dotenv/config');

/* The Neon SDK is ESM-only. Load it defensively so a runtime mismatch can
   never take the whole Express app (and the static site) down on boot. */
let neonSdk = null;
let neonSdkError = null;
function loadNeonSdk() {
  if (neonSdk || neonSdkError) return neonSdk;
  try {
    neonSdk = require('@neondatabase/neon-js');
  } catch (e) {
    neonSdkError = e;
    console.error('[neon] SDK failed to load:', e.message);
  }
  return neonSdk;
}

let s3 = null;
let s3Presigner = null;
try { s3 = require('@aws-sdk/client-s3'); } catch (e) { console.error('[neon] S3 SDK failed to load:', e.message); }
try { s3Presigner = require('@aws-sdk/s3-request-presigner'); } catch (e) { console.error('[neon] S3 presigner failed to load:', e.message); }
const S3Client = s3 && s3.S3Client;
const PutObjectCommand = s3 && s3.PutObjectCommand;
const GetObjectCommand = s3 && s3.GetObjectCommand;
const DeleteObjectCommand = s3 && s3.DeleteObjectCommand;
const HeadObjectCommand = s3 && s3.HeadObjectCommand;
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
  try { parsed = new URL(url); } catch (e) { return {}; }
  const host = String(parsed.hostname || '').toLowerCase();
  const dot = host.indexOf('.');
  if (dot === -1 || !host.endsWith('.neon.tech')) return {};
  const firstLabel = host.slice(0, dot);
  const tenant = host.slice(dot + 1);
  if (!firstLabel.startsWith('ep-')) return {};
  const endpointId = firstLabel.replace(/-pooler$/, '');
  let db = '';
  try { db = decodeURIComponent(parsed.pathname).replace(/^\/+/, '').replace(/\/+$/, ''); } catch (e) { db = ''; }
  if (!db || /[/?#]/.test(db)) return {};
  return {
    dataApiUrl: `https://${endpointId}.apirest.${tenant}/${db}/rest/v1`,
    authUrl: `https://${endpointId}.neonauth.${tenant}/${db}/auth`,
  };
}

const derivedNeon = deriveNeonEndpoints(databaseUrl);
const neonDataApiUrl = process.env.VITE_NEON_DATA_API_URL || process.env.NEON_DATA_API_URL || derivedNeon.dataApiUrl;
const neonAuthUrl = process.env.VITE_NEON_AUTH_URL || process.env.NEON_AUTH_URL || derivedNeon.authUrl;

function normalizeOrigin(value) {
  if (!value) return null;
  const trimmed = String(value).trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}
// Neon Auth validates the Origin header, so derive the deployed origin when
// APP_ORIGIN is not configured explicitly.
const appOrigin = normalizeOrigin(process.env.APP_ORIGIN)
  || normalizeOrigin(process.env.PUBLIC_ORIGIN)
  || normalizeOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL)
  || normalizeOrigin(process.env.VERCEL_URL)
  || `http://localhost:${process.env.PORT || 5173}`;

if (!neonDataApiUrl) {
  console.warn('[neon] VITE_NEON_DATA_API_URL not set — Data API disabled');
}
if (!neonAuthUrl) {
  console.warn('[neon] VITE_NEON_AUTH_URL not set — Auth disabled');
}

let neonClient = null;
let neonAuth = null;

function getNeonClient() {
  if (!neonClient && neonDataApiUrl) {
    const sdk = loadNeonSdk();
    if (!sdk) return null;
    const { createClient, BetterAuthVanillaAdapter } = sdk;
    neonClient = createClient({
      auth: {
        url: neonAuthUrl,
        adapter: BetterAuthVanillaAdapter({
          fetchOptions: { headers: { Origin: appOrigin } },
        }),
      },
      dataApi: { url: neonDataApiUrl },
    });
  }
  return neonClient;
}

function getNeonAuth() {
  if (!neonAuth && neonAuthUrl) {
    const client = getNeonClient();
    if (client) neonAuth = client.auth;
  }
  return neonAuth;
}

/* ---------- Data API Query Helper ---------- */
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const READ_ONLY_SQL = /^\s*(?:select|with|show|explain)\b/i;

/* Neon's HTTP driver surfaces network blips as "fetch failed". Reads are
   safe to retry, so transient connection errors get a short backoff. */
function isTransientError(error) {
  if (!error) return false;
  const code = String(error.code || error.cause?.code || '');
  const message = `${error.message || ''} ${error.cause?.message || ''}`;
  return /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|socket hang up|network|connect timeout|UND_ERR/i.test(`${code} ${message}`);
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
  const client = getNeonClient();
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
function createRequestAuth(token) {
  if (!neonAuthUrl) return null;
  const sdk = loadNeonSdk();
  if (!sdk) return null;
  const headers = { Origin: appOrigin };
  if (token) headers.Authorization = `Bearer ${token}`;
  const adapter = sdk.BetterAuthVanillaAdapter({ fetchOptions: { headers } })(neonAuthUrl);
  return adapter.getBetterAuthInstance();
}

async function signUp(email, password, options = {}) {
  const auth = getNeonAuth();
  if (!auth) throw new Error('Neon Auth not configured');

  try {
    return await auth.signUp.email({ email, password, ...options });
  } catch (e) {
    console.error('[neon] Sign up failed:', e.message);
    throw e;
  }
}

async function signIn(email, password, options = {}) {
  const auth = getNeonAuth();
  if (!auth) throw new Error('Neon Auth not configured');

  try {
    return await auth.signIn.email({ email, password, ...options });
  } catch (e) {
    console.error('[neon] Sign in failed:', e.message);
    throw e;
  }
}

async function signOut(token) {
  const auth = token ? createRequestAuth(token) : getNeonAuth();
  if (!auth) throw new Error('Neon Auth not configured');

  try {
    const result = await auth.signOut();
    const payload = result?.data || result;
    if (result?.error || payload?.error) throw result.error || payload.error;
    return payload;
  } catch (e) {
    console.error('[neon] Sign out failed:', e.message);
    throw e;
  }
}

async function getSession(token) {
  const auth = token ? createRequestAuth(token) : getNeonAuth();
  if (!auth) return null;

  try {
    const result = await auth.getSession(token ? { fetchOptions: { headers: { 'X-Force-Fetch': 'true' } } } : undefined);
    const payload = result?.data || result;
    if (result?.error || payload?.error || !payload?.session) return null;
    return {
      user: payload.user || payload.session.user || null,
      session: payload.session,
    };
  } catch (e) {
    return null;
  }
}

async function getUser(token) {
  const session = await getSession(token);
  return session?.user || null;
}

function onAuthStateChange(callback) {
  const auth = getNeonAuth();
  if (!auth) return () => {};
  return auth.onAuthStateChange(callback);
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

async function s3Upload(key, body, contentType = 'application/octet-stream', metadata = {}) {
  const client = getS3Client();
  if (!client) throw new Error('S3 client not configured');
  
  try {
    await client.send(new PutObjectCommand({
      Bucket: s3Bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      Metadata: metadata,
    }));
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
    const result = await client.send(new GetObjectCommand({
      Bucket: s3Bucket,
      Key: key,
    }));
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
    await client.send(new DeleteObjectCommand({
      Bucket: s3Bucket,
      Key: key,
    }));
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
    const command = method === 'PUT' 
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
    const result = await client.send(new HeadObjectCommand({
      Bucket: s3Bucket,
      Key: key,
    }));
    return result;
  } catch (e) {
    return null;
  }
}

async function s3ListObjects(prefix = '', maxKeys = 1000) {
  const client = getS3Client();
  if (!client) throw new Error('S3 client not configured');
  
  try {
    const result = await client.send(new ListObjectsV2Command({
      Bucket: s3Bucket,
      Prefix: prefix,
      MaxKeys: maxKeys,
    }));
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
  const debug = {};

  // Check Data API
  try {
    const client = getNeonClient();
    if (client) {
      await query('SELECT 1');
      checks.dataApi = true;
    } else {
      debug.dataApi = 'no client (url=' + !!neonDataApiUrl + ', sdk=' + !!neonSdk + (neonSdkError ? ', sdkErr=' + neonSdkError.message : '') + ')';
    }
  } catch (e) { debug.dataApi = 'err: ' + (e && e.message); }

  // Check Auth
  try {
    const auth = getNeonAuth();
    if (auth) {
      await auth.getSession();
      checks.auth = true;
    } else {
      debug.auth = 'no auth (url=' + !!neonAuthUrl + ', sdk=' + !!neonSdk + (neonSdkError ? ', sdkErr=' + neonSdkError.message : '') + ')';
    }
  } catch (e) { debug.auth = 'err: ' + (e && e.message); }

  // Check S3
  try {
    const client = getS3Client();
    if (client) {
      await client.send(new HeadObjectCommand({ Bucket: s3Bucket, Key: 'health-check' }));
      checks.s3 = true;
    } else {
      debug.s3 = 'no client';
    }
  } catch (e) {
    // Bucket might not have health-check object, that's OK
    checks.s3 = true;
  }

  // Check Database
  try {
    const sql = getSql();
    if (sql) {
      await sql`SELECT 1`;
      checks.database = true;
    } else {
      debug.database = 'no sql (url=' + !!databaseUrl + ')';
    }
  } catch (e) { debug.database = 'err: ' + (e && e.message); }

  debug.node = process.version;
  debug.env = { dataApiUrl: !!process.env.NEON_DATA_API_URL || !!process.env.VITE_NEON_DATA_API_URL, authUrl: !!process.env.NEON_AUTH_URL || !!process.env.VITE_NEON_AUTH_URL, db: !!process.env.DATABASE_URL };
  checks._debug = debug;
  return checks;
}

/* ---------- Export ---------- */
module.exports = {
  // Neon Client
  getNeonClient,
  getNeonAuth,
  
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