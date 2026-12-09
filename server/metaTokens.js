// Encrypts the access tokens OMARI holds for agents' Facebook Pages (and,
// from phase 2, their WhatsApp Business numbers). These tokens are keys to
// another business's accounts, so they are never stored in plain text.
//
// AES-256-GCM with its own key, META_TOKEN_KEY (32 bytes, hex or base64),
// kept separate from the Paybill credential key (server/mpesaCredentials.js)
// so one leaked key never exposes the other kind of secret. With no key set,
// connecting is refused with a clear "not set up" message (see
// metaTokensConfigured) instead of saving a token we couldn't protect.

import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const VERSION = 1;

function tokenKey() {
  const raw = process.env.META_TOKEN_KEY;
  if (!raw) return null;
  const key = /^[\da-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  return key.length === 32 ? key : null;
}

export function metaTokensConfigured() {
  return !!tokenKey();
}

export function encryptToken(plaintext) {
  const key = tokenKey();
  if (!key) throw new Error('META_TOKEN_KEY is not configured');
  if (typeof plaintext !== 'string' || !plaintext) throw new TypeError('Token must be a non-empty string');
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return JSON.stringify({
    v: VERSION,
    n: nonce.toString('base64'),
    t: cipher.getAuthTag().toString('base64'),
    c: ciphertext.toString('base64'),
  });
}

export function decryptToken(stored) {
  const key = tokenKey();
  if (!key) throw new Error('META_TOKEN_KEY is not configured');
  const env = typeof stored === 'string' ? JSON.parse(stored) : stored;
  if (!env || env.v !== VERSION) throw new Error('Unsupported token envelope');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(env.n, 'base64'));
  decipher.setAuthTag(Buffer.from(env.t, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(env.c, 'base64')), decipher.final()]).toString('utf8');
}
