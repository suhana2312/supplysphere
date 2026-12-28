/**
 * Lightweight JWT (HS256) and scrypt password hashing using Node.js built-in node:crypto.
 * Zero external dependencies required, constant-time signature & hash verification.
 */
import crypto from 'node:crypto';
import { config } from '../config/index.mjs';
import { errors } from './http.mjs';

function b64urlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function b64urlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return Buffer.from(padded, 'base64');
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.startsWith('scrypt$')) return false;
  const [, salt, hex] = storedHash.split('$');
  if (!salt || !hex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function signJwt(payload, secret, ttlSeconds) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64urlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64urlEncode(JSON.stringify({ ...payload, iat: now, exp: now + ttlSeconds, jti: crypto.randomUUID() }));
  const data = `${header}.${body}`;
  const sig = b64urlEncode(crypto.createHmac('sha256', secret).update(data).digest());
  return `${data}.${sig}`;
}

export function verifyJwt(token, secret) {
  if (!token || typeof token !== 'string') throw errors.unauthorized('Missing token');
  const parts = token.split('.');
  if (parts.length !== 3) throw errors.unauthorized('Malformed token');
  const [header, body, sig] = parts;
  const expected = b64urlEncode(crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest());
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw errors.unauthorized('Invalid token signature');
  }
  const decoded = JSON.parse(b64urlDecode(body).toString('utf8'));
  const now = Math.floor(Date.now() / 1000);
  if (typeof decoded.exp !== 'number' || decoded.exp <= now) {
    throw errors.unauthorized('Token expired');
  }
  return decoded;
}

export function createTokenPair(user) {
  const accessToken = signJwt(
    {
      sub: user.id,
      email: user.email,
      role: user.role_code,
      plantId: user.plant_id,
      supplierId: user.supplier_id,
      type: 'access',
    },
    config.jwtAccessSecret,
    config.accessTtlSeconds
  );
  const familyId = crypto.randomUUID();
  const refreshRaw = crypto.randomBytes(40).toString('hex');
  return {
    accessToken,
    refreshToken: refreshRaw,
    refreshTokenHash: sha256Hex(refreshRaw),
    familyId,
    expiresIn: config.accessTtlSeconds,
    refreshExpiresAt: new Date(Date.now() + config.refreshTtlSeconds * 1000).toISOString(),
  };
}

export function verifyHmacSignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader || !secret) return false;
  const cleanSig = String(signatureHeader).replace(/^sha256=/, '').trim();
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(cleanSig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function computeHmacSignature(rawBody, secret) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}
