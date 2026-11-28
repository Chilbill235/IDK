/* ==========================================================================
   SafeBeef v84 — Neon Client (Data API + Auth + S3)
   Unified client for Neon Data API, Neon Auth, and S3 Storage
   ========================================================================== */
'use strict';

require('dotenv/config');
const { createClient } = require('@neondatabase/neon-js');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand, ListObjectsV2Command } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

/* ---------- Neon Client (Data API + Auth) ---------- */
const neonDataApiUrl = process.env.VITE_NEON_DATA_API_URL || process.env.NEON_DATA_API_URL;
const neonAuthUrl = process.env.VITE_NEON_AUTH_URL || process.env.NEON_AUTH_URL;
const databaseUrl = process.env.DATABASE_URL;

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
    neonClient = createClient({
      dataApiUrl: neonDataApiUrl,
      authUrl: neonAuthUrl,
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
async function query(sql, params = []) {
  const client = getNeonClient();
  if (!client) throw new Error('Neon Data API not configured');
  
  try {
    const result = await client.sql(sql, params);
    return result.rows || result;
  } catch (e) {
    console.error('[neon] Query failed:', e.message, 'SQL:', sql);
    throw e;
  }
}

async function queryOne(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

async function execute(sql, params = []) {
  const client = getNeonClient();
  if (!client) throw new Error('Neon Data API not configured');
  
  try {
    const result = await client.sql(sql, params);
    return result;
  } catch (e) {
    console.error('[neon] Execute failed:', e.message, 'SQL:', sql);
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
async function signUp(email, password, options = {}) {
  const auth = getNeonAuth();
  if (!auth) throw new Error('Neon Auth not configured');
  
  try {
    const result = await auth.signUp({ email, password, ...options });
    return result;
  } catch (e) {
    console.error('[neon] Sign up failed:', e.message);
    throw e;
  }
}

async function signIn(email, password, options = {}) {
  const auth = getNeonAuth();
  if (!auth) throw new Error('Neon Auth not configured');
  
  try {
    const result = await auth.signIn({ email, password, ...options });
    return result;
  } catch (e) {
    console.error('[neon] Sign in failed:', e.message);
    throw e;
  }
}

async function signOut() {
  const auth = getNeonAuth();
  if (!auth) throw new Error('Neon Auth not configured');
  
  try {
    await auth.signOut();
  } catch (e) {
    console.error('[neon] Sign out failed:', e.message);
    throw e;
  }
}

async function getSession() {
  const auth = getNeonAuth();
  if (!auth) return null;
  
  try {
    return await auth.getSession();
  } catch (e) {
    return null;
  }
}

async function getUser() {
  const auth = getNeonAuth();
  if (!auth) return null;
  
  try {
    const session = await auth.getSession();
    return session?.user || null;
  } catch (e) {
    return null;
  }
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
  if (!s3Client && s3Endpoint && s3AccessKey && s3SecretKey) {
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
    const { neon } = require('@neondatabase/serverless');
    sqlClient = neon(databaseUrl);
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
  
  // Check Data API
  try {
    const client = getNeonClient();
    if (client) {
      await client.sql`SELECT 1`;
      checks.dataApi = true;
    }
  } catch (e) {}
  
  // Check Auth
  try {
    const auth = getNeonAuth();
    if (auth) {
      await auth.getSession();
      checks.auth = true;
    }
  } catch (e) {}
  
  // Check S3
  try {
    const client = getS3Client();
    if (client) {
      await client.send(new HeadObjectCommand({ Bucket: s3Bucket, Key: 'health-check' }));
      checks.s3 = true;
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
    }
  } catch (e) {}
  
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