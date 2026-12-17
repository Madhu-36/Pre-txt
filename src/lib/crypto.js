// Vault encryption: master password -> PBKDF2-SHA256 -> AES-256-GCM.
// Uses only the standard WebCrypto API (no dependencies).

const te = new TextEncoder();
const td = new TextDecoder();
const AAD = te.encode('pretxt:v1');

export const PBKDF2_ITERATIONS = 600_000; // OWASP guidance for PBKDF2-HMAC-SHA256

export class CryptoError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

export function bytesToB64(bytes) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(s);
}

export function b64ToBytes(b64) {
  const clean = String(b64 || '')
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const padded = clean.length % 4 ? clean + '='.repeat(4 - (clean.length % 4)) : clean;
  const s = atob(padded);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

export async function deriveKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );
}

export async function exportKey(key) {
  return bytesToB64(new Uint8Array(await crypto.subtle.exportKey('raw', key)));
}

export async function importKey(b64) {
  return crypto.subtle.importKey('raw', b64ToBytes(b64), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function seal(key, obj) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, te.encode(JSON.stringify(obj))),
  );
  return { iv: bytesToB64(iv), ct: bytesToB64(ct) };
}

export function isEnvelope(env) {
  return (
    !!env &&
    typeof env === 'object' &&
    env.v === 1 &&
    env.kdf === 'PBKDF2-SHA256' &&
    typeof env.salt === 'string' &&
    env.salt.length > 0 &&
    typeof env.iv === 'string' &&
    env.iv.length > 0 &&
    typeof env.ct === 'string' &&
    env.ct.length > 0 &&
    Number.isInteger(env.iter) &&
    env.iter >= 1 &&
    env.iter <= 10_000_000
  );
}

export async function createEnvelope(password, obj, iterations = PBKDF2_ITERATIONS) {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, iterations);
  const env = { v: 1, kdf: 'PBKDF2-SHA256', iter: iterations, salt: bytesToB64(salt), ...(await seal(key, obj)) };
  return { env, key };
}

// Re-encrypt with the same key (fresh IV every time).
export async function sealWithKey(key, env, obj) {
  return { v: env.v, kdf: env.kdf, iter: env.iter, salt: env.salt, ...(await seal(key, obj)) };
}

export async function openWithKey(key, env) {
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64ToBytes(env.iv), additionalData: AAD },
      key,
      b64ToBytes(env.ct),
    );
    return JSON.parse(td.decode(pt));
  } catch {
    throw new CryptoError('wrong-password', 'Wrong master password, or the data is damaged.');
  }
}

export async function openEnvelope(password, env) {
  if (!isEnvelope(env)) throw new CryptoError('bad-envelope', 'This is not a Pre-Txt vault.');
  const key = await deriveKey(password, b64ToBytes(env.salt), env.iter);
  const data = await openWithKey(key, env);
  return { data, key };
}
